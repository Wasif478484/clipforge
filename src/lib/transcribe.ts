// Whisper transcription → timeline captions. Runs the model locally via
// @xenova/transformers (dynamic import, WASM) and keeps the timestamp math
// pure so it can be unit tested without a model.
import { clamp, uid } from '../util';
import type { Caption } from '../types';

export interface WhisperChunk {
  text?: string;
  /** [startSeconds, endSecondsOrNull] in source-media time. */
  timestamp?: [number, number | null];
}

export interface CaptionSourceClip {
  start: number;
  duration: number;
  trimStart: number;
  speed: number;
}

/**
 * Map Whisper's source-media timestamps onto the timeline for `clip`.
 * Chunks that END before the clip's trim-in are dropped; chunks straddling
 * the trim-in keep their text and start at clip.start; times past the clip's
 * end are clamped; sub-0.4 s captions are stretched a little so they remain
 * readable. Output is sorted by timeline start.
 */
export function whisperChunksToCaptions(
  chunks: WhisperChunk[],
  fallbackText: string,
  clip: CaptionSourceClip,
): Caption[] {
  const clipEnd = clip.start + clip.duration;
  const toTimeline = (sourceT: number): number =>
    clip.start + (sourceT - clip.trimStart) / Math.max(0.01, clip.speed);

  const out: Caption[] = [];
  for (const chunk of chunks) {
    const text = (chunk.text ?? '').trim();
    if (!text) continue;
    const [rawStart, rawEnd] = chunk.timestamp ?? [];
    if (rawStart == null) continue;
    // Drop chunks fully before the trim-in; keep straddlers clamped to clip.start.
    if (rawEnd != null && rawEnd <= clip.trimStart) continue;
    const start = clamp(toTimeline(Math.max(rawStart, clip.trimStart)), clip.start, Math.max(clip.start, clipEnd - 0.05));
    const end = rawEnd == null
      ? clipEnd
      : clamp(toTimeline(rawEnd), start + 0.4, clipEnd);
    out.push({ id: uid(), text, start, duration: end - start });
  }

  if (out.length === 0) {
    // Audio shorter than the model's minimum window yields a bare transcript
    // without chunks — caption the whole clip with it.
    const text = fallbackText.trim();
    if (text) out.push({ id: uid(), text, start: clip.start, duration: clip.duration });
  }

  return out.sort((a, b) => a.start - b.start);
}

/** Progress of a local transcription run; `progress` is 0..1 within `stage`. */
export interface TranscriptionProgress {
  stage: 'audio' | 'model' | 'transcribe';
  progress: number;
  /** Human-readable detail for the current stage (e.g. the model file being fetched). */
  detail?: string | undefined;
}

const SAMPLE_RATE = 16000;
// Whisper windows: 30 s with 5 s of overlap on each side, like the old call.
const CHUNK_LENGTH_S = 30;
const STRIDE_LENGTH_S = 5;

const cancelled = (): Error => Object.assign(new Error('Transcription cancelled.'), { name: 'AbortError' });

const throwIfAborted = (signal?: AbortSignal): void => {
  if (signal?.aborted) throw cancelled();
};

/**
 * Decode `assetUrl` and resample the source span covered by `clip` (trim-in
 * through duration × speed) to the 16 kHz mono samples Whisper expects.
 */
export async function extractClipAudio(
  assetUrl: string,
  clip: CaptionSourceClip,
  signal?: AbortSignal,
  onProgress?: (progress: TranscriptionProgress) => void,
): Promise<Float32Array> {
  throwIfAborted(signal);
  const response = await fetch(assetUrl);
  if (!response.ok) throw new Error(`Could not read the clip's audio (HTTP ${response.status}).`);
  const raw = await response.arrayBuffer();
  throwIfAborted(signal);
  const AudioCtx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) throw new Error('This browser has no Web Audio support.');
  const decodeCtx = new AudioCtx();
  try {
    const audio = await decodeCtx.decodeAudioData(raw);
    throwIfAborted(signal);
    const start = Math.min(Math.max(0, clip.trimStart), Math.max(0, audio.duration - 0.05));
    const span = Math.min(
      Math.max(0.05, clip.duration * Math.max(0.01, clip.speed)),
      Math.max(0.05, audio.duration - start),
    );
    const resample = new OfflineAudioContext(1, Math.max(1, Math.ceil(span * SAMPLE_RATE)), SAMPLE_RATE);
    const source = resample.createBufferSource();
    source.buffer = audio;
    source.connect(resample.destination);
    source.start(0, start, span);
    const mono = await resample.startRendering();
    throwIfAborted(signal);
    onProgress?.({ stage: 'audio', progress: 1 });
    return mono.getChannelData(0);
  } finally {
    void decodeCtx.close().catch(() => undefined);
  }
}

/**
 * Run local Whisper (transformers.js) over 16 kHz mono samples and map the
 * result onto `clip`'s timeline. The ONNX runtime wasm is served from the
 * vendored `public/whisper/` assets; the model weights are fetched once from
 * the Hugging Face hub and cached by the browser.
 */
export async function transcribeAudioToCaptions(
  samples: Float32Array,
  clip: CaptionSourceClip,
  signal?: AbortSignal,
  onProgress?: (progress: TranscriptionProgress) => void,
): Promise<Caption[]> {
  throwIfAborted(signal);
  const { pipeline, env } = await import('@xenova/transformers');
  env.allowLocalModels = false;
  // public/whisper/ ships only the ONNX runtime wasm binaries; the whisper-tiny
  // weights and tokenizer are not vendored, so the model itself comes from the hub.
  env.backends.onnx.wasm.wasmPaths = `${import.meta.env.BASE_URL}whisper/`;

  const files = new Map<string, { loaded: number; total: number }>();
  let modelProgress = 0;
  const reportModel = (event: { status?: string; file?: string; loaded?: number; total?: number }) => {
    if (signal?.aborted) throw cancelled();
    if (event.status === 'progress' && event.file && event.total) {
      files.set(event.file, { loaded: event.loaded ?? 0, total: event.total });
      let loaded = 0;
      let total = 0;
      for (const file of files.values()) { loaded += file.loaded; total += file.total; }
      modelProgress = Math.max(modelProgress, total > 0 ? Math.min(0.99, loaded / total) : 0);
      onProgress?.({ stage: 'model', progress: modelProgress, detail: event.file?.split('/').pop() });
    } else if (event.status === 'ready') {
      modelProgress = 1;
      onProgress?.({ stage: 'model', progress: 1 });
    }
  };
  const asr = await pipeline('automatic-speech-recognition', 'Xenova/whisper-tiny', { progress_callback: reportModel });
  throwIfAborted(signal);

  // One callback per processed window → real inference progress.
  const jump = (CHUNK_LENGTH_S - 2 * STRIDE_LENGTH_S) * SAMPLE_RATE;
  const expectedChunks = Math.max(1, Math.ceil(samples.length / jump));
  let chunksDone = 0;
  const output = await asr(samples, {
    return_timestamps: true,
    chunk_length_s: CHUNK_LENGTH_S,
    stride_length_s: STRIDE_LENGTH_S,
    chunk_callback: () => {
      if (signal?.aborted) throw cancelled();
      chunksDone += 1;
      onProgress?.({ stage: 'transcribe', progress: Math.min(0.99, chunksDone / expectedChunks) });
    },
  });
  const result = Array.isArray(output) ? output[0] : output;
  throwIfAborted(signal);
  onProgress?.({ stage: 'transcribe', progress: 1 });
  // Segment timestamps are relative to the extracted span, which starts at
  // the clip's trim-in; shift them back into source-media time.
  const chunks = (result.chunks ?? []).map((chunk) => ({
    text: chunk.text,
    timestamp: [chunk.timestamp[0] + clip.trimStart, chunk.timestamp[1] + clip.trimStart] as [number, number | null],
  }));
  return whisperChunksToCaptions(chunks, result.text, clip);
}
