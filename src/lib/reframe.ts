// Auto-reframe 16:9 → 9:16: find the subject in sampled frames, smooth its
// horizontal track and emit pan keyframes on clip.transform.x. Subject
// detection prefers the vendored MediaPipe selfie segmenter
// (@mediapipe/tasks-vision + public/models/selfie_segmenter.tflite); when the
// model or wasm is unavailable a deterministic center-weighted saliency
// heuristic takes over, so the feature never hard-fails.
import type { ImageSegmenter } from '@mediapipe/tasks-vision';
import type { Aspect, Clip, KeyframePoint, MediaAsset } from '../types';

const SAMPLE_COUNT = 8;
const SAMPLE_WIDTH = 320;

/* ------------------------------------------------ pure math (unit tested) ------------------------------------------------ */

/** Moving-average smoothing with clamped edges. Radius in samples. */
export function smoothTrack(values: number[], radius = 2): number[] {
  if (radius <= 0 || values.length === 0) return [...values];
  return values.map((_, i) => {
    let sum = 0;
    let count = 0;
    for (let j = Math.max(0, i - radius); j <= Math.min(values.length - 1, i + radius); j++) {
      sum += values[j] ?? 0;
      count += 1;
    }
    return sum / count;
  });
}

/**
 * Weighted horizontal centroid (0..1) of a frame's luma: edge energy finds the
 * subject, a center prior keeps flat backgrounds from dragging it around.
 */
export function saliencyCentroidX(luma: ArrayLike<number>, width: number, height: number): number {
  if (width <= 1 || height <= 1 || luma.length < width * height) return 0.5;
  let sum = 0;
  let weighted = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const l = luma[i] ?? 0;
      const gradient = Math.abs(l - (luma[i + 1] ?? l)) + Math.abs(l - (luma[i + width] ?? l));
      const centerWeight = 1 - Math.min(1, Math.abs(x / (width - 1) - 0.5) * 1.2);
      const weight = (0.15 + gradient / 255) * (0.25 + centerWeight);
      sum += weight;
      weighted += weight * (x / (width - 1));
    }
  }
  return sum > 0 ? weighted / sum : 0.5;
}

/**
 * Subject centroid (0..1 of the source width) → pan (-1..1 like transform.x).
 * Under `cover` the source can be wider than the frame, so the shift needed to
 * center the subject scales with how much of the source is visible.
 */
export function centroidToPan(centroid: number, sourceAspect = 16 / 9, frameAspect = 9 / 16): number {
  const sourceW = Math.max(0.01, sourceAspect);
  const frameW = Math.max(0.01, frameAspect);
  const fitScale = Math.max(frameW / sourceW, 1); // sourceH = frameH = 1
  const displayedWidth = sourceW * fitScale;
  const pan = 2 * (0.5 - centroid) * (displayedWidth / frameW);
  return Math.max(-1, Math.min(1, pan));
}

/** Evenly spaced, smoothed pan keyframes across the clip. */
export function panKeyframes(pans: number[], duration: number, radius = 2): KeyframePoint[] {
  if (pans.length === 0 || duration <= 0) return [];
  const smoothed = smoothTrack(pans, radius).map((v) => Math.round(Math.max(-1, Math.min(1, v)) * 1000) / 1000);
  const step = duration / Math.max(1, smoothed.length - 1);
  return smoothed.map((value, i) => ({ t: Math.min(duration, i * step), value, easing: 'easeInOut' }));
}

/* ------------------------------------------------ DOM / model plumbing ------------------------------------------------ */

interface FrameSample {
  canvas: HTMLCanvasElement;
  luma: Float32Array;
}

let segmenterPromise: Promise<ImageSegmenter | null> | null = null;

function getSegmenter(): Promise<ImageSegmenter | null> {
  segmenterPromise ??= loadSegmenter();
  return segmenterPromise;
}

/** Load the vendored model; any failure resolves null and saliency takes over. */
async function loadSegmenter(): Promise<ImageSegmenter | null> {
  try {
    const vision = await import('@mediapipe/tasks-vision');
    const base = new URL(import.meta.env.BASE_URL, window.location.href);
    const wasmDir = new URL('wasm', base).href.replace(/\/$/, '');
    const modelPath = new URL('models/selfie_segmenter.tflite', base).href;
    const fileset = await vision.FilesetResolver.forVisionTasks(wasmDir);
    return await vision.ImageSegmenter.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: modelPath, delegate: 'GPU' },
      runningMode: 'IMAGE',
      outputConfidenceMasks: true,
    });
  } catch {
    return null;
  }
}

/** Person-mask horizontal centroid from the segmenter, or null if unusable. */
function modelCentroid(segmenter: ImageSegmenter, canvas: HTMLCanvasElement): number | null {
  let result: ReturnType<ImageSegmenter['segment']> | null = null;
  try {
    result = segmenter.segment(canvas);
    const masks = result.confidenceMasks ?? [];
    // Selfie segmenter emits [background, person]; the last mask is the subject.
    const mask = masks[masks.length - 1];
    if (!mask) return null;
    const data = mask.getAsFloat32Array();
    const w = mask.width || canvas.width;
    const h = mask.height || canvas.height;
    let sum = 0;
    let weighted = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const v = data[y * w + x] ?? 0;
        sum += v;
        weighted += v * x;
      }
    }
    return sum > 0.001 ? weighted / sum / Math.max(1, w - 1) : null;
  } catch {
    return null;
  } finally {
    result?.close();
  }
}

async function centroidFor(sample: FrameSample): Promise<number> {
  const segmenter = await getSegmenter();
  if (segmenter) {
    const model = modelCentroid(segmenter, sample.canvas);
    if (model !== null) return model;
  }
  return saliencyCentroidX(sample.luma, sample.canvas.width, sample.canvas.height);
}

/** Draw a source frame at SAMPLE_WIDTH and read its luma. */
function frameSample(source: CanvasImageSource, sourceW: number, sourceH: number): FrameSample | null {
  if (!(sourceW > 0) || !(sourceH > 0)) return null;
  const canvas = document.createElement('canvas');
  canvas.width = SAMPLE_WIDTH;
  canvas.height = Math.max(1, Math.round((SAMPLE_WIDTH * sourceH) / sourceW));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const luma = new Float32Array(canvas.width * canvas.height);
  for (let i = 0; i < luma.length; i++) {
    luma[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  }
  return { canvas, luma };
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function loadVideo(url: string): Promise<HTMLVideoElement | null> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    const timer = window.setTimeout(() => resolve(null), 15_000);
    video.onloadeddata = () => { window.clearTimeout(timer); resolve(video); };
    video.onerror = () => { window.clearTimeout(timer); resolve(null); };
    video.src = url;
    video.load();
  });
}

function seekVideo(video: HTMLVideoElement, time: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => { video.removeEventListener('seeked', done); window.clearTimeout(timer); resolve(); };
    const timer = window.setTimeout(done, 2000);
    video.addEventListener('seeked', done);
    video.currentTime = Math.max(0, time);
  });
}

async function sampleCentroids(asset: MediaAsset, clip: Clip): Promise<number[]> {
  if (asset.kind === 'image') {
    const img = await loadImage(asset.url);
    if (!img) return [];
    const sample = frameSample(img, img.naturalWidth, img.naturalHeight);
    return sample ? [await centroidFor(sample)] : [];
  }
  const video = await loadVideo(asset.url);
  if (!video) return [];
  try {
    const sourceStart = Math.max(0, clip.trimStart);
    const sourceEnd = sourceStart + clip.duration * Math.max(0.25, clip.speed);
    const sourceDuration = video.duration || asset.duration;
    const usableEnd = Math.min(sourceEnd, Math.max(sourceStart + 0.05, sourceDuration - 0.05));
    const centroids: number[] = [];
    for (let i = 0; i < SAMPLE_COUNT; i++) {
      const at = usableEnd <= sourceStart ? sourceStart : sourceStart + ((usableEnd - sourceStart) * i) / (SAMPLE_COUNT - 1);
      await seekVideo(video, at);
      const sample = frameSample(video, video.videoWidth, video.videoHeight);
      if (sample) centroids.push(await centroidFor(sample));
    }
    return centroids;
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}

export interface ReframeOptions {
  clip: Clip | null;
  assets: MediaAsset[];
  setAspect: (aspect: Aspect) => void;
  onChangeClip: (id: string, patch: Partial<Clip>) => void;
  showToast: (message: string) => void;
}

/** Reframe the selected clip to 9:16 and switch the project aspect. */
export async function reframeSelectedClip({ clip, assets, setAspect, onChangeClip, showToast }: ReframeOptions): Promise<void> {
  if (!clip) { showToast('Select a clip to reframe.'); return; }
  const asset = assets.find((a) => a.id === clip.assetId);
  if (!asset || asset.kind === 'audio') { showToast('Select a video or image clip to reframe.'); return; }
  showToast('Reframing to 9:16…');
  const centroids = await sampleCentroids(asset, clip);
  if (centroids.length === 0) { showToast('Could not sample that clip for reframing.'); return; }
  const sourceAspect = asset.width && asset.height ? asset.width / asset.height : 16 / 9;
  const pans = centroids.map((centroid) => centroidToPan(centroid, sourceAspect));
  if (asset.kind === 'image' || pans.length === 1) {
    onChangeClip(clip.id, { transform: { ...clip.transform, x: Math.round((pans[0] ?? 0) * 1000) / 1000 } });
  } else {
    onChangeClip(clip.id, { keyframes: { ...clip.keyframes, x: panKeyframes(pans, clip.duration) } });
  }
  setAspect('9:16');
  showToast(`Reframed to 9:16${pans.length > 1 ? ` with ${pans.length} smoothed pan keyframes` : ''}.`);
}
