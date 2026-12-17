// Offline (faster-than-real-time) MP4 export via WebCodecs, driven by
// Mediabunny (https://mediabunny.dev). The editor keeps decoding frames by
// seeking its <video> elements (same math as live playback); this module
// composites + encodes them as fast as the machine allows, instead of
// recording in real time and re-transcoding with ffmpeg.wasm.
// It also hosts the small side exports: stage PNG, timeline audio (WAV/MP3)
// and the animated GIF via ffmpeg.wasm.
import {
  AudioBufferSource,
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  Quality,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
} from 'mediabunny';
import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile, toBlobURL } from '@ffmpeg/util';
import type { RefObject } from 'react';
import type { EditorSnapshot, MediaElements } from './editorSession';
import type { RenderFrameOptions } from './frameRenderer';
import { renderFrame } from './frameRenderer';
import { clipVolumeAt } from './render';
import { downloadBlob } from '../util';

export type OfflineMp4Result =
  | { status: 'done'; blob: Blob }
  | { status: 'unsupported' }
  | { status: 'cancelled' };

export interface OfflineMp4Options {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  /** Timeline duration in seconds. */
  duration: number;
  fps: number;
  bitrate: number;
  /** Seek media elements to `t` and draw the composited frame onto `canvas`. */
  seekAndDraw: (t: number) => Promise<void>;
  /** Mix all timeline audio offline; null = no audible audio. */
  renderAudio: () => Promise<AudioBuffer | null>;
  isCancelled: () => boolean;
  /** 0..1 progress of the video frame loop. */
  onProgress: (progress: number) => void;
}

/** Export the timeline straight to MP4 (H.264 + AAC) without real-time capture. */
export async function exportTimelineMp4(opts: OfflineMp4Options): Promise<OfflineMp4Result> {
  if (typeof VideoEncoder === 'undefined') return { status: 'unsupported' };

  const frameDur = 1 / opts.fps;
  const totalFrames = Math.max(1, Math.ceil(opts.duration * opts.fps));
  let encodedFrames = 0;
  let lastProgress = 0;
  const reportProgress = (value: number) => {
    const next = Math.max(lastProgress, Math.min(1, value));
    if (next === lastProgress) return;
    lastProgress = next;
    opts.onProgress(next);
  };

  // H.264 first for player compatibility; VP9-in-MP4 as the software fallback.
  const videoCodec = await getFirstEncodableVideoCodec(['avc', 'vp9'], {
    width: opts.width,
    height: opts.height,
    frameRate: opts.fps,
  });
  if (!videoCodec) return { status: 'unsupported' };

  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
    target: new BufferTarget(),
  });

  const videoSource = new CanvasSource(opts.canvas, {
    codec: videoCodec,
    quality: new Quality({ bitrate: opts.bitrate }),
    // Let the UA pick: hardware when the platform has it, software otherwise
    // (headless/CI has no GPU encoder and rejects forced hardware).
    hardwareAcceleration: 'no-preference',
    // Progress comes from packets the encoder actually produced, so it can
    // never outrun encoding (unlike a frame-index or timer estimate).
    onEncodedPacket: () => {
      encodedFrames += 1;
      // Hold the last percent back until the muxer has finalized the file.
      if (!opts.isCancelled()) reportProgress(Math.min(0.99, encodedFrames / totalFrames));
    },
  });
  output.addVideoTrack(videoSource, { frameRate: opts.fps });

  // Audio is mixed/decoded first; the buffer is appended at the track's tail.
  const audioBuffer = await opts.renderAudio().catch(() => null);
  let audioSource: AudioBufferSource | null = null;
  if (audioBuffer) {
    const audioCodec = await getFirstEncodableAudioCodec(['aac', 'opus'], {
      numberOfChannels: audioBuffer.numberOfChannels,
      sampleRate: audioBuffer.sampleRate,
    });
    if (audioCodec) {
      audioSource = new AudioBufferSource({
        codec: audioCodec,
        quality: new Quality({ bitrate: 160_000 }),
      });
      output.addAudioTrack(audioSource);
    }
  }

  await output.start();

  if (audioSource && audioBuffer) {
    await audioSource.add(audioBuffer);
    audioSource.close();
  }

  try {
    for (let i = 0; i < totalFrames; i++) {
      if (opts.isCancelled()) {
        await output.cancel();
        return { status: 'cancelled' };
      }
      const t = Math.min(i * frameDur, Math.max(0, opts.duration - 1e-3));
      await opts.seekAndDraw(t);
      await videoSource.add(t, frameDur);
    }
    videoSource.close();
    if (opts.isCancelled()) {
      await output.cancel();
      return { status: 'cancelled' };
    }
    await output.finalize();
    if (opts.isCancelled()) return { status: 'cancelled' };
    reportProgress(1);
  } catch (err) {
    if (output.state === 'started') await output.cancel().catch(() => undefined);
    throw err;
  }

  const buffer = output.target.buffer;
  if (!buffer) throw new Error('MP4 output produced no data.');
  return { status: 'done', blob: new Blob([buffer], { type: 'video/mp4' }) };
}

/* ------------------------------------------------ side exports ------------------------------------------------ */

/** Filename-safe project stem, e.g. `My project` → `My project`. */
function fileBase(projectName: string): string {
  return projectName.trim().replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80) || 'clipforge';
}

/** Compact local timestamp for download names: 2026-12-17T16-44-28. */
function timestamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

/** Save the current stage frame as a PNG. Instant: no re-render, just encode. */
export function exportStagePng(canvas: HTMLCanvasElement | null, projectName: string): void {
  canvas?.toBlob((blob) => {
    if (blob) downloadBlob(blob, `${fileBase(projectName)}-frame-${timestamp()}.png`);
  }, 'image/png');
}

/** The slice of AudioBuffer the WAV encoder needs (a plain object in tests). */
export interface PcmSource {
  numberOfChannels: number;
  sampleRate: number;
  length: number;
  getChannelData(channel: number): Float32Array;
}

/** Encode audio as a 16-bit PCM WAV (RIFF) blob. */
export function encodeWav(buffer: PcmSource): Blob {
  const channels = Math.max(1, buffer.numberOfChannels);
  const frames = buffer.length;
  const dataSize = frames * channels * 2;
  const view = new DataView(new ArrayBuffer(44 + dataSize));
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  text(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);                                  // fmt chunk size
  view.setUint16(20, 1, true);                                   // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * channels * 2, true);    // byte rate
  view.setUint16(32, channels * 2, true);                        // block align
  view.setUint16(34, 16, true);                                  // bits per sample
  text(36, 'data');
  view.setUint32(40, dataSize, true);
  const data = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c));
  let offset = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const sample = Math.max(-1, Math.min(1, data[c]?.[i] ?? 0));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([view.buffer], { type: 'audio/wav' });
}

/**
 * Mix the timeline audio offline. Mirrors useExport's renderAudioOffline,
 * which is private to that hook and cannot be reused from here.
 */
export async function renderTimelineAudio(stateRef: RefObject<EditorSnapshot>): Promise<AudioBuffer | null> {
  const { clips, assets, trackSettings, duration } = stateRef.current;
  const audible = clips.filter((c) => !c.muted && !trackSettings[c.trackId]?.muted);
  if (audible.length === 0) return null;
  const decodeCtx = new AudioContext({ sampleRate: 48000 });
  try {
    const buffers = new Map<string, AudioBuffer | null>();
    await Promise.all(audible.map(async (clip) => {
      if (buffers.has(clip.assetId)) return;
      const asset = assets.find((a) => a.id === clip.assetId);
      if (!asset) { buffers.set(clip.assetId, null); return; }
      try {
        const res = await fetch(asset.url);
        buffers.set(clip.assetId, await decodeCtx.decodeAudioData(await res.arrayBuffer()));
      } catch {
        buffers.set(clip.assetId, null); // video with no audio track, or unsupported codec
      }
    }));
    if (!audible.some((c) => buffers.get(c.assetId))) return null;

    const off = new OfflineAudioContext(2, Math.ceil(Math.max(duration, 0.1) * 48000), 48000);
    for (const clip of audible) {
      const buffer = buffers.get(clip.assetId);
      if (!buffer) continue;
      const src = off.createBufferSource();
      src.buffer = buffer;
      // shortcut: speed ≠ 1 resamples the audio (pitch shifts), same as the MP4 path
      src.playbackRate.value = clip.speed;
      const gain = off.createGain();
      const envelope = (elapsed: number) => Math.max(0, clipVolumeAt(clip, elapsed));
      gain.gain.setValueAtTime(envelope(0), clip.start);
      if (clip.volumeFadeIn > 0 || clip.volumeFadeOut > 0 || clip.keyframes?.volume?.length) {
        for (let s = 0.1; s < clip.duration; s += 0.1) gain.gain.linearRampToValueAtTime(envelope(s), clip.start + s);
        gain.gain.linearRampToValueAtTime(envelope(clip.duration), clip.start + clip.duration);
      }
      src.connect(gain).connect(off.destination);
      src.start(clip.start, Math.min(clip.trimStart, Math.max(0, buffer.duration - 0.05)), clip.duration * clip.speed);
    }
    return await off.startRendering();
  } finally {
    void decodeCtx.close().catch(() => undefined);
  }
}

/* ---- ffmpeg.wasm: one shared core for GIF + MP3 ---- */

let ffmpegInstance: FFmpeg | null = null;
let ffmpegLoading: Promise<FFmpeg> | null = null;

/** True once the FFmpeg core finished loading in this session. */
export function isFfmpegLoaded(): boolean {
  return ffmpegInstance !== null;
}

/** Load (once) the wasm core shipped in public/ffmpeg. */
async function loadFfmpeg(): Promise<FFmpeg> {
  if (ffmpegInstance) return ffmpegInstance;
  ffmpegLoading ??= (async () => {
    const ffmpeg = new FFmpeg();
    // BASE_URL is './' in this app (Electron-friendly), so resolve against the
    // document instead of concatenating origin + base.
    const baseURL = new URL(`${import.meta.env.BASE_URL}ffmpeg`, window.location.href).href.replace(/\/$/, '');
    await ffmpeg.load({
      coreURL: await toBlobURL(`${baseURL}/ffmpeg-core.js`, 'text/javascript'),
      wasmURL: await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, 'application/wasm'),
    });
    ffmpegInstance = ffmpeg;
    return ffmpeg;
  })().finally(() => { ffmpegLoading = null; });
  return ffmpegLoading;
}

/** Export the timeline audio as WAV, or MP3 when the FFmpeg core is already loaded. */
export async function exportTimelineAudio(opts: {
  stateRef: RefObject<EditorSnapshot>;
  projectName: string;
  format: 'wav' | 'mp3';
  showToast: (message: string) => void;
}): Promise<void> {
  const { stateRef, projectName, showToast } = opts;
  const base = fileBase(projectName);
  let buffer: AudioBuffer | null = null;
  try {
    buffer = await renderTimelineAudio(stateRef);
  } catch {
    showToast('Could not decode the timeline audio.');
    return;
  }
  if (!buffer) {
    showToast('No audible audio on the timeline.');
    return;
  }
  const wav = encodeWav(buffer);
  const wavName = `${base}-audio-${timestamp()}.wav`;
  if (opts.format === 'wav' || !isFfmpegLoaded()) {
    if (opts.format === 'mp3') showToast('MP3 needs the FFmpeg core (run a GIF export once) — exported WAV instead.');
    downloadBlob(wav, wavName);
    return;
  }
  showToast('Encoding MP3…');
  try {
    const ffmpeg = await loadFfmpeg();
    await ffmpeg.writeFile('input.wav', await fetchFile(wav));
    await ffmpeg.exec(['-i', 'input.wav', '-codec:a', 'libmp3lame', '-q:a', '2', 'output.mp3']);
    const data = await ffmpeg.readFile('output.mp3') as Uint8Array;
    downloadBlob(new Blob([data.buffer as ArrayBuffer], { type: 'audio/mpeg' }), `${base}-audio-${timestamp()}.mp3`);
  } catch (err) {
    console.error(err);
    showToast('MP3 encoding failed — exported WAV instead.');
    downloadBlob(wav, wavName);
  } finally {
    for (const file of ['input.wav', 'output.mp3']) await ffmpegDeleteLazy(file);
  }
}

const ffmpegDeleteLazy = async (file: string): Promise<void> => {
  try { await ffmpegInstance?.deleteFile(file); } catch { /* not written */ }
};

/* ---- animated GIF ---- */

export const GIF_FPS = 12;
export const GIF_MAX_SECONDS = 10;
export const GIF_MAX_WIDTH = 480;

/** Frame times for a GIF: `fps` samples over the first `maxSeconds` of the timeline. */
export function gifSampleTimes(duration: number, fps = GIF_FPS, maxSeconds = GIF_MAX_SECONDS): number[] {
  const span = Math.min(Math.max(0, Number.isFinite(duration) ? duration : 0), maxSeconds);
  const count = Math.floor(span * fps);
  return Array.from({ length: count }, (_, i) => i / fps);
}

/** Output size for a GIF frame: capped width, aspect preserved. */
export function gifFrameSize(width: number, height: number, maxWidth = GIF_MAX_WIDTH): { width: number; height: number } {
  const w = Math.max(1, Math.min(maxWidth, Math.round(width) || 1));
  const h = Math.max(1, Math.round(((Math.round(height) || 1) / (Math.round(width) || 1)) * w));
  return { width: w, height: h };
}

/** Seek every active media element to its exact source time for `t`, like the MP4 path. */
async function seekMediaForFrame(mediaEls: MediaElements, snapshot: EditorSnapshot, t: number): Promise<void> {
  const seeks: Promise<void>[] = [];
  for (const clip of snapshot.clips) {
    if (t < clip.start || t >= clip.start + clip.duration) continue;
    const asset = snapshot.assets.find((a) => a.id === clip.assetId);
    if (!asset || asset.kind === 'image') continue;
    const el = mediaEls.get(clip.assetId);
    if (!(el instanceof HTMLVideoElement)) continue;
    if (!el.paused) el.pause();
    const target = Math.min(clip.trimStart + (t - clip.start) * clip.speed, Math.max(0, asset.duration - 0.05));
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
}

export interface TimelineGifOptions {
  /** Stage canvas size, so sampled frames keep the project aspect. */
  width: number;
  height: number;
  mediaEls: MediaElements;
  stateRef: RefObject<EditorSnapshot>;
  frameOptions: (canvas: HTMLCanvasElement, t: number) => RenderFrameOptions;
  projectName: string;
  showToast: (message: string) => void;
  onProgress: (progress: number | null) => void;
  cancelledRef?: RefObject<boolean>;
  /** Restore the stage after the media elements were seeked. */
  onDone?: () => void;
}

/** Render sampled frames to PNG, then palette-encode them into a looping GIF with ffmpeg.wasm. */
export async function exportTimelineGif(opts: TimelineGifOptions): Promise<void> {
  const { stateRef, showToast, onProgress } = opts;
  const duration = stateRef.current.duration;
  const times = gifSampleTimes(duration);
  if (times.length === 0) {
    showToast('Nothing to export yet.');
    return;
  }
  if (opts.cancelledRef) opts.cancelledRef.current = false;
  const cancelled = () => opts.cancelledRef?.current === true;
  const size = gifFrameSize(opts.width, opts.height);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const frames: Uint8Array[] = [];
  const written: string[] = [];
  try {
    showToast(duration > GIF_MAX_SECONDS ? `Rendering GIF (first ${GIF_MAX_SECONDS} s)…` : 'Rendering GIF…');
    onProgress(0);
    for (let i = 0; i < times.length; i++) {
      if (cancelled()) return;
      await seekMediaForFrame(opts.mediaEls, stateRef.current, times[i]!);
      renderFrame(opts.frameOptions(canvas, times[i]!));
      const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!png) throw new Error('PNG frame capture failed.');
      frames.push(new Uint8Array(await png.arrayBuffer()));
      onProgress(((i + 1) / times.length) * 0.5);
    }
    if (cancelled()) return;
    const ffmpeg = await loadFfmpeg();
    const names = frames.map((_, i) => `frame${String(i).padStart(4, '0')}.png`);
    for (let i = 0; i < frames.length; i++) await ffmpeg.writeFile(names[i]!, frames[i]!);
    written.push(...names, 'palette.png', 'output.gif');
    const onFfmpegProgress = ({ progress }: { progress: number }) => {
      onProgress(0.5 + Math.max(0, Math.min(1, progress)) * 0.5);
    };
    ffmpeg.on('progress', onFfmpegProgress);
    try {
      const fps = String(GIF_FPS);
      await ffmpeg.exec(['-framerate', fps, '-i', 'frame%04d.png', '-vf', 'palettegen', 'palette.png']);
      await ffmpeg.exec(['-framerate', fps, '-i', 'frame%04d.png', '-i', 'palette.png', '-lavfi', 'paletteuse', '-loop', '0', 'output.gif']);
    } finally {
      ffmpeg.off('progress', onFfmpegProgress);
    }
    if (cancelled()) return;
    const data = await ffmpeg.readFile('output.gif') as Uint8Array;
    downloadBlob(new Blob([data.buffer as ArrayBuffer], { type: 'image/gif' }), `${fileBase(opts.projectName)}-${timestamp()}.gif`);
    showToast('Exported animated GIF.');
  } catch (err) {
    console.error(err);
    showToast('GIF export failed.');
  } finally {
    // Best effort: keep the wasm FS from growing across exports.
    for (const file of written) await ffmpegDeleteLazy(file);
    onProgress(null);
    opts.onDone?.();
  }
}
