import { useCallback, useEffect, useRef, useState } from 'react';
import type { Clip, MediaAsset } from '../types';
import { DEFAULT_CHROMA, DEFAULT_FILTER, DEFAULT_MASK, DEFAULT_TRANSFORM } from '../types';
import { probeAsset } from '../media';
import { formatTime, pickSupportedMime, uid } from '../util';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

type Source = 'screen' | 'webcam' | 'both';
type Phase = 'picking' | 'ready' | 'recording' | 'saving';

/** Timeline clip for a finished recording: v1 for video, a1 for audio only. */
function createRecordingClip(asset: MediaAsset, kind: 'video' | 'audio', start: number): Clip {
  return {
    id: uid(), assetId: asset.id, trackId: kind === 'audio' ? 'a1' : 'v1', name: asset.name,
    start, duration: Math.max(0.1, asset.duration), trimStart: 0, trimEnd: 0, volume: 1, muted: false,
    fit: 'cover', filter: { ...DEFAULT_FILTER }, transform: { ...DEFAULT_TRANSFORM }, blendMode: 'normal',
    mask: { ...DEFAULT_MASK }, chroma: { ...DEFAULT_CHROMA }, speed: 1,
    transitionIn: 'none', transitionOut: 'none', fadeIn: 0, fadeOut: 0, volumeFadeIn: 0, volumeFadeOut: 0,
  };
}

/** Off-DOM <video> used as a draw source for the PiP composite. */
async function hiddenVideo(stream: MediaStream): Promise<HTMLVideoElement> {
  const el = document.createElement('video');
  el.muted = true;
  el.playsInline = true;
  el.srcObject = stream;
  await el.play().catch(() => undefined);
  return el;
}

interface Session {
  recorder: MediaRecorder;
  chunks: Blob[];
  startedAt: number;
  hasVideo: boolean;
}

interface Props {
  onClose: () => void;
  /** The finished take; the caller adds it to the library and the clip to the timeline. */
  onRecorded: (asset: MediaAsset, clip: Clip) => void;
  /** Timeline playhead at the moment the take finishes. */
  playhead: () => number;
  showToast: (message: string) => void;
}

/**
 * Screen / webcam recorder. Webcam in "Both" mode is composited as a circular
 * picture-in-picture over the screen onto a canvas draw loop, and the canvas is
 * what gets recorded.
 */
export default function RecorderModal({ onClose, onRecorded, playhead, showToast }: Props) {
  const [source, setSource] = useState<Source>('screen');
  const [phase, setPhase] = useState<Phase>('picking');
  const [elapsed, setElapsed] = useState(0);
  const streamsRef = useRef<{ display?: MediaStream; cam?: MediaStream }>({});
  const sessionRef = useRef<Session | null>(null);
  const cancelledRef = useRef(false);
  const rafRef = useRef(0);
  const startedAtRef = useRef(0);
  const previewRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const camVideoRef = useRef<HTMLVideoElement | null>(null);

  const releaseStreams = useCallback(() => {
    const { display, cam } = streamsRef.current;
    for (const track of [...(display?.getTracks() ?? []), ...(cam?.getTracks() ?? [])]) track.stop();
    streamsRef.current = {};
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
    screenVideoRef.current = null;
    camVideoRef.current = null;
    if (previewRef.current) previewRef.current.srcObject = null;
  }, []);

  // Leaving the modal mid-recording must release the camera/mic and the loop.
  useEffect(() => () => {
    cancelledRef.current = true;
    const session = sessionRef.current;
    sessionRef.current = null;
    if (session && session.recorder.state !== 'inactive') { try { session.recorder.stop(); } catch { /* already stopped */ } }
    if (session) for (const track of session.recorder.stream.getTracks()) track.stop();
    releaseStreams();
  }, [releaseStreams]);

  // Elapsed timer while recording.
  useEffect(() => {
    if (phase !== 'recording') return;
    const id = window.setInterval(() => setElapsed((performance.now() - startedAtRef.current) / 1000), 200);
    return () => window.clearInterval(id);
  }, [phase]);

  /** Draw the screen with the webcam as a circular PiP; runs from acquisition to stop. */
  const drawLoop = useCallback(function loop() {
    const canvas = canvasRef.current;
    const screen = screenVideoRef.current;
    const cam = camVideoRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx && screen && cam) {
      const sw = screen.videoWidth || 1280;
      const sh = screen.videoHeight || 720;
      if (canvas.width !== sw || canvas.height !== sh) { canvas.width = sw; canvas.height = sh; }
      ctx.drawImage(screen, 0, 0, sw, sh);
      const size = Math.round(Math.min(sw, sh) * 0.3);
      const pad = Math.round(size * 0.08);
      const x = sw - size - pad;
      const y = sh - size - pad;
      ctx.save();
      ctx.beginPath();
      ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
      ctx.clip();
      const cw = cam.videoWidth || size;
      const ch = cam.videoHeight || size;
      const scale = Math.max(size / cw, size / ch); // cover-fit inside the circle
      const dw = cw * scale;
      const dh = ch * scale;
      ctx.drawImage(cam, x + (size - dw) / 2, y + (size - dh) / 2, dw, dh);
      ctx.restore();
    }
    rafRef.current = requestAnimationFrame(loop);
  }, []);

  const acquire = useCallback(async (next: Source) => {
    releaseStreams();
    setPhase('picking');
    setElapsed(0);
    if (!navigator.mediaDevices?.getUserMedia || (next !== 'webcam' && !navigator.mediaDevices.getDisplayMedia)) {
      showToast('Recording is not supported in this browser.');
      onClose();
      return;
    }
    try {
      if (next !== 'webcam') {
        streamsRef.current.display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      }
      if (next !== 'screen') {
        streamsRef.current.cam = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      }
      const main = streamsRef.current.display ?? streamsRef.current.cam;
      if (previewRef.current && main) {
        previewRef.current.srcObject = main;
        void previewRef.current.play().catch(() => undefined);
      }
      const { display, cam } = streamsRef.current;
      if (next === 'both' && display && cam) {
        screenVideoRef.current = await hiddenVideo(display);
        camVideoRef.current = await hiddenVideo(cam);
        rafRef.current = requestAnimationFrame(drawLoop);
      }
      setPhase('ready');
    } catch {
      releaseStreams();
      showToast(next === 'screen' ? 'Screen recording permission was denied.' : 'Camera or microphone permission was denied.');
      onClose();
    }
  }, [releaseStreams, drawLoop, showToast, onClose]);

  const finish = useCallback(async (session: Session) => {
    if (cancelledRef.current || sessionRef.current !== session) return;
    sessionRef.current = null;
    const elapsedSec = (performance.now() - session.startedAt) / 1000;
    releaseStreams();
    for (const track of session.recorder.stream.getTracks()) track.stop();
    setPhase('saving');
    const blob = new Blob(session.chunks, { type: session.recorder.mimeType || 'video/webm' });
    if (!blob.size) {
      showToast('Nothing was recorded.');
      onClose();
      return;
    }
    const extension = blob.type.includes('mp4') ? 'mp4' : 'webm';
    const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const file = new File([blob], `Recording ${stamp}.${extension}`, { type: blob.type });
    const asset = await probeAsset(file);
    if (cancelledRef.current) return;
    if (!asset) {
      showToast('Could not read the recording.');
      onClose();
      return;
    }
    // MediaRecorder WebM often reports Infinity duration; the measured time is the truth.
    asset.duration = Math.max(0.1, elapsedSec);
    asset.name = `Recording ${stamp}`;
    onRecorded(asset, createRecordingClip(asset, session.hasVideo ? 'video' : 'audio', Math.max(0, playhead())));
    onClose();
  }, [releaseStreams, showToast, onRecorded, playhead, onClose]);

  const start = useCallback(() => {
    const { display, cam } = streamsRef.current;
    if (!display && !cam) return;
    if (typeof MediaRecorder === 'undefined') {
      showToast('Recording is not supported in this browser.');
      return;
    }
    let stream: MediaStream;
    if (source === 'both' && display && cam && canvasRef.current) {
      // Composite: canvas frames + the screen's audio (system sound), else the mic.
      const video = canvasRef.current.captureStream(30).getVideoTracks();
      const audio = display.getAudioTracks().length > 0 ? display.getAudioTracks() : cam.getAudioTracks();
      stream = new MediaStream([...video, ...audio]);
    } else {
      stream = new MediaStream([...(display ?? cam)!.getTracks()]);
    }
    const mime = pickSupportedMime(['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']);
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    } catch {
      showToast('Recording is not supported in this browser.');
      return;
    }
    const session: Session = { recorder, chunks: [], startedAt: performance.now(), hasVideo: stream.getVideoTracks().length > 0 };
    sessionRef.current = session;
    startedAtRef.current = session.startedAt;
    recorder.ondataavailable = (e) => { if (e.data.size) session.chunks.push(e.data); };
    recorder.onstop = () => void finish(session);
    recorder.start(250);
    setElapsed(0);
    setPhase('recording');
  }, [source, finish, showToast]);

  const stop = useCallback(() => {
    const session = sessionRef.current;
    if (!session) return;
    setPhase('saving');
    if (session.recorder.state !== 'inactive') session.recorder.stop();
  }, []);

  const cancel = useCallback(() => {
    cancelledRef.current = true;
    const session = sessionRef.current;
    sessionRef.current = null;
    if (session && session.recorder.state !== 'inactive') { try { session.recorder.stop(); } catch { /* already stopped */ } }
    if (session) for (const track of session.recorder.stream.getTracks()) track.stop();
    releaseStreams();
    onClose();
  }, [releaseStreams, onClose]);

  const busy = phase === 'recording' || phase === 'saving';

  return (
    <Dialog open onOpenChange={(open) => { if (!open) cancel(); }}>
      <DialogContent className="max-w-[560px]" aria-labelledby="recorder-title">
        <DialogHeader>
          <div className="grid gap-1">
            <DialogTitle id="recorder-title">Record screen</DialogTitle>
            <DialogDescription>Screen, webcam, or both as a picture-in-picture.</DialogDescription>
          </div>
          <Button variant="ghost" size="sm" onClick={cancel}>Close</Button>
        </DialogHeader>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Recording source">
          {(['screen', 'webcam', 'both'] as const).map((option) => (
            <button
              key={option}
              aria-pressed={source === option}
              disabled={busy}
              onClick={() => { setSource(option); void acquire(option); }}
              className={source === option
                ? 'rounded-full border border-accent bg-accent px-3 py-1 text-[11px] font-bold text-on-accent'
                : 'rounded-full border border-hairline-strong bg-surface-2 px-3 py-1 text-[11px] font-bold text-ink-muted transition-colors hover:border-accent hover:text-ink disabled:opacity-50'}
            >
              {option === 'screen' ? 'Screen' : option === 'webcam' ? 'Webcam' : 'Both'}
            </button>
          ))}
        </div>
        {source === 'both'
          ? <canvas ref={canvasRef} className="aspect-video w-full rounded-md border border-hairline bg-black object-contain" aria-label="Composite recording preview" />
          : <video ref={previewRef} className="aspect-video w-full rounded-md border border-hairline bg-black object-contain" muted playsInline aria-label="Recording preview" />}
        <div className="flex items-center justify-between gap-3 text-[12px] text-ink-muted tabular-nums">
          <span className="inline-flex items-center gap-1.5 font-mono text-[13px] text-ink">
            {phase === 'recording' && <span className="size-2 animate-pulse rounded-full bg-destructive" aria-hidden="true" />}
            {formatTime(elapsed)}
          </span>
          <span>
            {phase === 'picking' ? 'Pick a source to request access.'
              : phase === 'ready' ? 'Ready to record.'
                : phase === 'recording' ? 'Recording…'
                  : 'Saving…'}
          </span>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={cancel}>Cancel</Button>
          {phase === 'recording'
            ? <Button variant="destructive" onClick={stop}>Stop</Button>
            : <Button onClick={start} disabled={phase !== 'ready'}>Start recording</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
