import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile, toBlobURL } from '@ffmpeg/util';
import type { ExportQuality } from '../components/TopBar';
import type { Aspect } from '../types';
import { CANVAS_SIZE } from '../types';
import type { EditorSnapshot, MediaElements } from '../lib/editorSession';
import type { RenderFrameOptions } from '../lib/frameRenderer';
import { renderFrame } from '../lib/frameRenderer';
import { exportStagePng, exportTimelineMp4 } from '../lib/exporter';
import { clipVolumeAt } from '../lib/render';
import { sourceTimeAt } from '../lib/timelineUtils';
import { downloadBlob, pickSupportedMime } from '../util';
import { publishShare } from '../lib/share';
import { supabase } from '../lib/supabase';
import { cloudProjectsEnabled } from '../lib/cloudProjects';

interface Options {
  /** False when the video workspace is not the active mode. */
  active: boolean;
  aspect: Aspect;
  projectName: string;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  exportCanvasRef: RefObject<HTMLCanvasElement | null>;
  exportRecorderRef: RefObject<MediaRecorder | null>;
  exportDestRef: RefObject<MediaStreamAudioDestinationNode | null>;
  exportCancelledRef: RefObject<boolean>;
  mediaEls: RefObject<MediaElements>;
  stateRef: RefObject<EditorSnapshot>;
  currentTimeRef: RefObject<number>;
  setCurrentTime: (t: number) => void;
  setExportProgress: Dispatch<SetStateAction<number | null>>;
  drawAndSync: (t: number, playing: boolean) => void;
  frameOptions: (canvas: HTMLCanvasElement, t: number) => RenderFrameOptions;
  play: () => void;
  stop: () => void;
  ensureAudioGraph: () => AudioContext;
  syncAudioGraph: () => void;
  masterGainRef: RefObject<GainNode | null>;
  showToast: (message: string) => void;
}

/**
 * Export orchestration: the offline WebCodecs MP4 path with the real-time
 * MediaRecorder + ffmpeg fallback, the share-link render/publish path, and
 * their busy/progress/cancel state.
 */
export function useExport({
  active, aspect, projectName, canvasRef, exportCanvasRef, exportRecorderRef, exportDestRef,
  exportCancelledRef, mediaEls, stateRef, currentTimeRef, setCurrentTime, setExportProgress,
  drawAndSync, frameOptions, play, stop, ensureAudioGraph, syncAudioGraph, masterGainRef, showToast,
}: Options) {
  const [mp4Busy, setMp4Busy] = useState(false);
  const [sharing, setSharing] = useState(false);
  const ffmpegRef = useRef<FFmpeg | null>(null);

  const stopRecorder = useCallback(() => {
    const rec = exportRecorderRef.current;
    if (rec && rec.state !== 'inactive') { try { rec.stop(); } catch { /* already stopped */ } }
  }, [exportRecorderRef]);

  // Abort a running export when the editor unmounts (mode change away from video).
  useEffect(() => {
    if (active) return;
    stopRecorder();
    exportRecorderRef.current = null;
    exportDestRef.current = null;
    stop();
  }, [active, stopRecorder, exportRecorderRef, exportDestRef, stop]);

  useEffect(() => () => stopRecorder(), [stopRecorder]);

  const prepareExportCanvas = useCallback((quality: ExportQuality) => {
    const base = CANVAS_SIZE[aspect];
    const height = quality === '720p' ? base.h : quality === '4K' ? 2160 : 1080;
    const canvas = document.createElement('canvas');
    canvas.height = height;
    canvas.width = Math.round(height * base.w / base.h);
    exportCanvasRef.current = canvas;
    return canvas;
  }, [aspect, exportCanvasRef]);

  /* ---------------------------------------- offline (WebCodecs) MP4 export ---------------------------------------- */

  /** Seek every active video element to its exact source time for `t`, then composite. */
  const seekAndDraw = useCallback(async (t: number) => {
    const { clips: clipList, assets: assetList } = stateRef.current;
    const seeks: Promise<void>[] = [];
    for (const clip of clipList) {
      if (t < clip.start || t >= clip.start + clip.duration) continue;
      const asset = assetList.find((a) => a.id === clip.assetId);
      if (!asset || asset.kind === 'image') continue;
      const el = mediaEls.current.get(clip.assetId);
      if (!(el instanceof HTMLVideoElement)) continue;
      if (!el.paused) el.pause();
      const target = sourceTimeAt(clip, t, asset.duration);
      if (Math.abs(el.currentTime - target) < 0.002) continue;
      seeks.push(new Promise<void>((resolve) => {
        const done = () => { el.removeEventListener('seeked', done); clearTimeout(timer); resolve(); };
        // A stuck element must not hang the export; draw whatever it shows.
        const timer = setTimeout(done, 2000);
        el.addEventListener('seeked', done);
        el.currentTime = target;
      }));
    }
    await Promise.all(seeks);
    const canvas = exportCanvasRef.current ?? canvasRef.current;
    if (canvas) renderFrame(frameOptions(canvas, t));
  }, [stateRef, mediaEls, exportCanvasRef, canvasRef, frameOptions]);

  /** Render the full timeline audio offline (decode + mix + envelopes). */
  const renderAudioOffline = useCallback(async (): Promise<AudioBuffer | null> => {
    const { clips: clipList, assets: assetList, trackSettings } = stateRef.current;
    const audible = clipList.filter((c) => !c.muted && !trackSettings[c.trackId]?.muted);
    if (audible.length === 0) return null;
    const decodeCtx = new AudioContext({ sampleRate: 48000 });
    try {
      const buffers = new Map<string, AudioBuffer | null>();
      await Promise.all(audible.map(async (clip) => {
        if (buffers.has(clip.assetId)) return;
        const asset = assetList.find((a) => a.id === clip.assetId);
        if (!asset) { buffers.set(clip.assetId, null); return; }
        try {
          const res = await fetch(asset.url);
          buffers.set(clip.assetId, await decodeCtx.decodeAudioData(await res.arrayBuffer()));
        } catch {
          buffers.set(clip.assetId, null); // video with no audio track, or unsupported codec
        }
      }));
      if (!audible.some((c) => buffers.get(c.assetId))) return null;

      const dur = stateRef.current.duration;
      const off = new OfflineAudioContext(2, Math.ceil(Math.max(dur, 0.1) * 48000), 48000);
      for (const clip of audible) {
        const buffer = buffers.get(clip.assetId);
        if (!buffer) continue;
        const src = off.createBufferSource();
        src.buffer = buffer;
        // shortcut: speed ≠ 1 resamples the audio (pitch shifts); live preview scrubs instead — only differs for retimed clips
        src.playbackRate.value = clip.speed;
        const gain = off.createGain();
        const envelope = (elapsed: number) => Math.max(0, clipVolumeAt(clip, elapsed));
        // 100 ms linear ramps approximate the keyframe/fade envelope; a constant
        // clip gets a single point (no staircase, no per-sample events).
        gain.gain.setValueAtTime(envelope(0), clip.start);
        if (clip.volumeFadeIn > 0 || clip.volumeFadeOut > 0 || clip.keyframes?.volume?.length) {
          for (let s = 0.1; s < clip.duration; s += 0.1) {
            gain.gain.linearRampToValueAtTime(envelope(s), clip.start + s);
          }
          gain.gain.linearRampToValueAtTime(envelope(clip.duration), clip.start + clip.duration);
        }
        src.connect(gain).connect(off.destination);
        src.start(clip.start, Math.min(clip.trimStart, Math.max(0, buffer.duration - 0.05)), clip.duration * clip.speed);
      }
      return await off.startRendering();
    } finally {
      void decodeCtx.close().catch(() => undefined);
    }
  }, [stateRef]);

  /** Render the timeline to an MP4 Blob via the offline WebCodecs path (no download). */
  const renderOfflineMp4 = useCallback(async (quality: ExportQuality, bitrate: number) => {
    const dur = stateRef.current.duration;
    const canvas = prepareExportCanvas(quality);
    if (!canvas) return { status: 'unsupported' as const };
    try {
      setExportProgress(0);
      const result = await exportTimelineMp4({
        canvas,
        width: canvas.width,
        height: canvas.height,
        duration: dur,
        fps: 30,
        bitrate,
        seekAndDraw,
        renderAudio: renderAudioOffline,
        isCancelled: () => exportCancelledRef.current,
        onProgress: (p) => setExportProgress(p),
      });
      setExportProgress(null);
      exportCanvasRef.current = null;
      drawAndSync(currentTimeRef.current, false);
      if (result.status === 'done') return { status: 'done' as const, blob: result.blob };
      return result; // 'unsupported' | 'cancelled'
    } catch (err) {
      if (exportCancelledRef.current) return { status: 'cancelled' as const };
      console.error(err);
      setExportProgress(null);
      exportCanvasRef.current = null;
      drawAndSync(currentTimeRef.current, false);
      return { status: 'failed' as const };
    }
  }, [stateRef, prepareExportCanvas, exportCanvasRef, setExportProgress, drawAndSync, currentTimeRef, seekAndDraw, renderAudioOffline, exportCancelledRef]);

  /** Try the offline WebCodecs MP4 export. true = handled (done/cancelled), false = unsupported/failed → fallback. */
  const tryOfflineMp4Export = useCallback(async (quality: ExportQuality, bitrate: number): Promise<boolean> => {
    showToast('Rendering MP4 as fast as your machine allows…');
    const result = await renderOfflineMp4(quality, bitrate);
    if (result.status === 'done') {
      const base = projectName.trim().replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80) || 'clipforge';
      downloadBlob(result.blob, `${base}.mp4`);
      showToast(`Exported MP4 ${(result.blob.size / 1_000_000).toFixed(1)} MB — check your downloads.`);
      return true;
    }
    if (result.status === 'cancelled') return true; // cancelExport already toasted
    if (result.status === 'failed') {
      showToast('Fast MP4 export failed — falling back to the classic recorder…');
      return false;
    }
    return false; // unsupported → caller falls back to the recorder + ffmpeg path
  }, [renderOfflineMp4, projectName, showToast]);

  /** Share link: render 720p MP4 via the offline path and publish to the public bucket. */
  const handleShare = useCallback(async () => {
    if (sharing) return;
    if (!cloudProjectsEnabled || !supabase) {
      showToast('Share links need a Supabase-backed deployment with cloud projects enabled.');
      return;
    }
    if (stateRef.current.duration <= 0) { showToast('Add something to the timeline first.'); return; }
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) { showToast('Sign in from the gate to create a share link — local-mode projects stay on this device.'); return; }
    setSharing(true);
    exportCancelledRef.current = false;
    stop();
    for (const [, el] of mediaEls.current) { if (!(el instanceof HTMLImageElement) && !el.paused) el.pause(); }
    showToast('Rendering the share video (MP4, 720p)…');
    const render = await renderOfflineMp4('720p', 8_000_000);
    if (render.status === 'cancelled') { setSharing(false); return; } // cancelExport already toasted
    if (render.status !== 'done') {
      setSharing(false);
      showToast('Could not render the share video — export an MP4 instead and upload it manually.');
      return;
    }
    showToast('Publishing the share video…');
    const result = await publishShare(render.blob);
    setSharing(false);
    if (result.status === 'unsupported') { showToast('Sign in from the gate to create a share link.'); return; }
    if (result.status === 'failed') { showToast(result.message); return; }
    try {
      await navigator.clipboard.writeText(result.url);
      showToast('Share link copied to clipboard.');
    } catch {
      showToast(`Share link ready: ${result.url}`);
    }
  }, [sharing, stateRef, showToast, exportCancelledRef, stop, mediaEls, renderOfflineMp4]);

  const handleExport = useCallback((quality: ExportQuality, bitrate: number) => {
    const dur = stateRef.current.duration;
    if (dur <= 0) {
      showToast('Nothing to export yet.');
      return;
    }
    if (typeof MediaRecorder === 'undefined' || typeof HTMLCanvasElement.prototype.captureStream !== 'function') {
      showToast('This browser does not support video export. Try the desktop app or a Chromium-based browser.');
      return;
    }
    const ctx = ensureAudioGraph();
    exportCancelledRef.current = false;
    syncAudioGraph();
    stop();
    currentTimeRef.current = 0;
    setCurrentTime(0);
    const canvas = prepareExportCanvas(quality);
    if (!canvas) return;
    renderFrame(frameOptions(canvas, 0));
    const videoStream = canvas.captureStream(30);
    const dest = ctx.createMediaStreamDestination();
    masterGainRef.current?.connect(dest);
    exportDestRef.current = dest;

    const combined = new MediaStream([...videoStream.getVideoTracks(), ...dest.stream.getAudioTracks()]);
    const mime = pickSupportedMime(['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4']);
    const recorder = new MediaRecorder(
      combined,
      mime ? { mimeType: mime, videoBitsPerSecond: bitrate } : undefined,
    );
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = () => {
      masterGainRef.current?.disconnect(dest);
      exportDestRef.current = null;
      setExportProgress(null);
      if (exportCancelledRef.current) {
        showToast('Export cancelled.');
        return;
      }
      const type = recorder.mimeType || 'video/webm';
      const extension = type.includes('mp4') ? 'mp4' : 'webm';
      const blob = new Blob(chunks, { type });
      const base = projectName.trim().replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80) || 'clipforge';
      downloadBlob(blob, `${base}.${extension}`);
      showToast(`Exported ${(blob.size / 1_000_000).toFixed(1)} MB — check your downloads folder.`);
    };

    exportRecorderRef.current = recorder;
    recorder.start(250);
    setExportProgress(0);
    showToast('Exporting in real time — the preview will play through once.');
    play();
  }, [stateRef, showToast, ensureAudioGraph, exportCancelledRef, syncAudioGraph, stop, currentTimeRef, setCurrentTime, prepareExportCanvas, frameOptions, masterGainRef, exportDestRef, exportRecorderRef, projectName, setExportProgress, play]);

  const handleExportMp4 = useCallback(async (quality: ExportQuality, bitrate: number) => {
    const dur = stateRef.current.duration;
    if (dur <= 0) { showToast('Nothing to export yet.'); return; }
    if (typeof MediaRecorder === 'undefined' || typeof HTMLCanvasElement.prototype.captureStream !== 'function') {
      showToast('This browser does not support video export. Try the desktop app or a Chromium-based browser.');
      return;
    }
    setMp4Busy(true);
    exportCancelledRef.current = false;
    // Freeze preview playback: the offline path drives the same media elements.
    stop();
    for (const [, el] of mediaEls.current) { if (!(el instanceof HTMLImageElement) && !el.paused) el.pause(); }
    try {
      if (await tryOfflineMp4Export(quality, bitrate)) { setMp4Busy(false); return; }
    } catch (err) {
      console.error(err);
      if (exportCancelledRef.current) { setMp4Busy(false); return; }
      showToast('Fast export failed — falling back to the classic recorder…');
    }
    setExportProgress(null);
    const ctx = ensureAudioGraph();
    syncAudioGraph();
    currentTimeRef.current = 0;
    setCurrentTime(0);
    const canvas = prepareExportCanvas(quality);
    if (!canvas) { setMp4Busy(false); return; }
    renderFrame(frameOptions(canvas, 0));
    showToast('Recording timeline…');
    const videoStream = canvas.captureStream(30);
    const dest = ctx.createMediaStreamDestination();
    masterGainRef.current?.connect(dest);
    // progress plumbing — finishPlayback sets exportProgress via the tick loop
    exportDestRef.current = dest;
    const combined = new MediaStream([...videoStream.getVideoTracks(), ...dest.stream.getAudioTracks()]);
    const mime = pickSupportedMime(['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']) ?? 'video/webm';
    const recorder = new MediaRecorder(combined, { mimeType: mime, videoBitsPerSecond: bitrate });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    const webmBlob: Blob = await new Promise((resolve) => {
      recorder.onstop = () => {
        masterGainRef.current?.disconnect(dest);
        exportDestRef.current = null;
        exportCanvasRef.current = null;
        resolve(new Blob(chunks, { type: mime }));
      };
      exportRecorderRef.current = recorder;
      recorder.start(250);
      setExportProgress(0);
      // No manual wait loop: the playback tick calls finishPlayback() at the
      // end of the timeline, which stops exportRecorderRef exactly once.
      play();
    });
    setExportProgress(null);
    if (exportCancelledRef.current) {
      setMp4Busy(false);
      showToast('Export cancelled.');
      return;
    }
    showToast('Transcoding to MP4 (this may take a moment)…');
    try {
      if (!ffmpegRef.current) {
        const ffmpeg = new FFmpeg();
        ffmpegRef.current = ffmpeg;
        // BASE_URL is './' in this app (Electron-friendly), so resolve against the
      // document instead of concatenating origin + base.
      const baseURL = new URL(`${import.meta.env.BASE_URL}ffmpeg`, window.location.href).href.replace(/\/$/, '');
        await ffmpeg.load({
          coreURL: await toBlobURL(`${baseURL}/ffmpeg-core.js`, 'text/javascript'),
          wasmURL: await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, 'application/wasm'),
        });
      }
      const ffmpeg = ffmpegRef.current;
      await ffmpeg.writeFile('input.webm', await fetchFile(webmBlob));
      await ffmpeg.exec(['-i', 'input.webm', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-c:a', 'aac', '-movflags', '+faststart', 'output.mp4']);
      if (exportCancelledRef.current) return;
      const data = await ffmpeg.readFile('output.mp4') as Uint8Array;
      const mp4Blob = new Blob([data.buffer as ArrayBuffer], { type: 'video/mp4' });
      const base = projectName.trim().replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80) || 'clipforge';
      downloadBlob(mp4Blob, `${base}.mp4`);
      showToast(`Exported MP4 ${(mp4Blob.size / 1_000_000).toFixed(1)} MB — check your downloads.`);
    } catch (err) {
      console.error(err);
      showToast('MP4 transcode failed — try WebM export instead.');
    } finally {
      setExportProgress(null);
      setMp4Busy(false);
    }
  }, [stateRef, showToast, exportCancelledRef, stop, mediaEls, tryOfflineMp4Export, setExportProgress, ensureAudioGraph, syncAudioGraph, currentTimeRef, setCurrentTime, prepareExportCanvas, frameOptions, masterGainRef, exportDestRef, exportRecorderRef, exportCanvasRef, projectName, play]);

  /** Render the current frame at full project resolution, ignoring the preview scale. */
  const captureCurrentFrame = useCallback((): HTMLCanvasElement | null => {
    const base = CANVAS_SIZE[aspect];
    const canvas = document.createElement('canvas');
    canvas.width = base.w;
    canvas.height = base.h;
    renderFrame(frameOptions(canvas, currentTimeRef.current));
    return canvas;
  }, [aspect, frameOptions, currentTimeRef]);

  const exportFramePng = useCallback((projectName: string) => {
    const canvas = captureCurrentFrame();
    if (canvas) exportStagePng(canvas, projectName);
  }, [captureCurrentFrame]);

  const cancelExport = useCallback(() => {
    exportCancelledRef.current = true;
    stop();
    const recorder = exportRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    exportRecorderRef.current = null;
    setExportProgress(null);
    setMp4Busy(false);
    showToast('Export cancelled.');
  }, [exportCancelledRef, stop, exportRecorderRef, setExportProgress, showToast]);

  return { mp4Busy, sharing, handleExport, handleExportMp4, cancelExport, handleShare, stopRecorder, captureCurrentFrame, exportFramePng };
}
