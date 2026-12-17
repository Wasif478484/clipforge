// Pure render-pipeline helpers extracted from App.tsx so they can be unit
// tested without a real canvas. Canvas-dependent parts stay here too; tests
// cover the pure math (see render.test.ts).
import type { Clip, ClipFilter, ClipMask, ChromaKey, KeyframeEasing, KeyframePoint, MediaAsset } from '../types';
import { DEFAULT_CHROMA, DEFAULT_FILTER, DEFAULT_MASK, DEFAULT_TRANSFORM } from '../types';
import { uid } from '../util';

/** Fill in fields added after a project was saved, so old files stay loadable. */
export const hydrateClip = (raw: Partial<Clip>): Clip => {
  const base: Clip = {
    id: '', assetId: '', trackId: 'v1', name: '', start: 0, duration: 0.1,
    trimStart: 0, trimEnd: 0, volume: 1, muted: false, fit: 'cover',
    filter: { ...DEFAULT_FILTER }, transform: { ...DEFAULT_TRANSFORM },
    blendMode: 'normal', mask: { ...DEFAULT_MASK }, chroma: { ...DEFAULT_CHROMA },
    speed: 1, transitionIn: 'none', transitionOut: 'none',
    fadeIn: 0, fadeOut: 0, volumeFadeIn: 0, volumeFadeOut: 0,
  };
  return {
    ...base, ...raw,
    filter: raw.filter ?? base.filter,
    transform: raw.transform ?? base.transform,
    mask: raw.mask ?? base.mask,
    chroma: raw.chroma ?? base.chroma,
  };
};

/**
 * Map 0..1 segment progress through an easing curve. Absent/linear returns
 * `p` untouched, so pre-easing projects interpolate exactly as before.
 */
export function easeProgress(p: number, easing?: KeyframeEasing): number {
  if (!easing || easing === 'linear') return p;
  const x = Math.max(0, Math.min(1, p));
  if (easing === 'easeIn') return x * x;
  if (easing === 'easeOut') return 1 - (1 - x) * (1 - x);
  return x < 0.5 ? 2 * x * x : 1 - ((-2 * x + 2) * (-2 * x + 2)) / 2;
}

/** Interpolation over `{ t, value }` keyframes; clamps outside the range. */
export function interpolateKeyframes(
  frames: KeyframePoint[] | undefined,
  t: number,
  fallback: number,
): number {
  if (!frames?.length) return fallback;
  const sorted = [...frames].sort((a, b) => a.t - b.t);
  if (t <= sorted[0].t) return sorted[0].value;
  const last = sorted[sorted.length - 1];
  if (t >= last.t) return last.value;
  const nextIndex = sorted.findIndex((frame) => frame.t >= t);
  const next = sorted[nextIndex];
  const prev = sorted[nextIndex - 1];
  const p = (t - prev.t) / Math.max(0.0001, next.t - prev.t);
  // Segment easing lives on the keyframe the segment starts from.
  return prev.value + (next.value - prev.value) * easeProgress(p, prev.easing);
}

// Reused offscreen canvases for the chroma-key / mask render path
// (per-frame allocation would thrash the GC).
let sharedClipCanvas: HTMLCanvasElement | null = null;
let sharedMaskCanvas: HTMLCanvasElement | null = null;

export function getSharedCanvas(which: 'clip' | 'mask', w: number, h: number): HTMLCanvasElement {
  let canvas = which === 'clip' ? sharedClipCanvas : sharedMaskCanvas;
  if (!canvas) {
    canvas = document.createElement('canvas');
    if (which === 'clip') sharedClipCanvas = canvas;
    else sharedMaskCanvas = canvas;
  }
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  return canvas;
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const n = Number.parseInt((hex.replace('#', '') + '000000').slice(0, 6), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

/**
 * Key alpha for one pixel: 0 = fully keyed out, 1 = fully kept. YCbCr
 * chroma distance against the key color, normalized to 0..1 with a
 * similarity floor and a smoothness ramp. `kcb`/`kcr` are the key color's
 * precomputed chroma values (see applyChromaKey).
 */
export function chromaKeyAlpha(
  r: number, g: number, b: number,
  kcb: number, kcr: number,
  similarity: number, smoothness: number,
): number {
  const sim = Math.max(0.01, similarity);
  const smooth = Math.max(0.02, smoothness);
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const dist = Math.hypot(0.564 * (b - y) - kcb, 0.713 * (r - y) - kcr) / 255;
  return Math.max(0, Math.min(1, (dist - sim) / smooth));
}

/** Reduce green spill on a keyed pixel's edge; returns unchanged rgb when clean. */export function despillPixel(r: number, g: number, b: number, alpha: number): [number, number, number] {
  const spill = Math.min(g, Math.max(r, b));
  const excess = g - spill;
  if (excess <= 0) return [r, g, b];
  // pull green toward the nearest other channel on keyed edges
  return [
    Math.min(255, r + excess * (1 - alpha) * 0.5),
    g - excess * (1 - alpha),
    Math.min(255, b + excess * (1 - alpha) * 0.5),
  ];
}

/**
 * Per-clip volume envelope `elapsed` seconds into the clip — same math as the
 * live playback path (applyGains): clip volume × volume keyframes × in/out
 * volume fades. Mute/track-mute filtering is the caller's job.
 */
export function clipVolumeAt(clip: Clip, elapsed: number): number {
  // A reversed clip plays its source backwards, so its envelope runs backwards too.
  const e = clip.reversed ? Math.max(0, clip.duration - elapsed) : elapsed;
  let vol = clip.volume;
  vol *= interpolateKeyframes(clip.keyframes?.volume, e, 1);
  if (clip.volumeFadeIn > 0 && e < clip.volumeFadeIn) {
    vol *= Math.max(0, e / clip.volumeFadeIn);
  }
  const remaining = clip.duration - e;
  if (clip.volumeFadeOut > 0 && remaining < clip.volumeFadeOut) {
    vol *= Math.max(0, remaining / clip.volumeFadeOut);
  }
  return vol;
}

/** Chroma-key the pixels of `ctx`'s canvas in place against `chroma.color` (YCbCr distance). */
export function applyChromaKey(ctx: CanvasRenderingContext2D, chroma: ChromaKey): void {
  const { width: w, height: h } = ctx.canvas;
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const key = hexToRgb(chroma.color);
  const ky = 0.299 * key.r + 0.587 * key.g + 0.114 * key.b;
  const kcb = 0.564 * (key.b - ky);
  const kcr = 0.713 * (key.r - ky);
  for (let i = 0; i < d.length; i += 4) {
    const a0 = d[i + 3];
    if (a0 === 0) continue;
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    const a = chromaKeyAlpha(r, g, b, kcb, kcr, chroma.similarity, chroma.smoothness);
    if (a >= 1) continue;
    if (chroma.despill) {
      const [nr, ng, nb] = despillPixel(r, g, b, a);
      d[i] = nr;
      d[i + 1] = ng;
      d[i + 2] = nb;
    }
    d[i + 3] = Math.round(a0 * a);
  }
  ctx.putImageData(img, 0, 0);
}

export interface MaskGradientGeometry {
  x0: number; y0: number; x1: number; y1: number;
  /** [offset 0..1, alpha 0..1] stops, in order. */
  stops: [number, number][];
}

/**
 * Gradient geometry for the feathered mask shapes, in canvas pixels.
 * `linear` keeps its angle-driven diagonal; `split-left`/`split-right` are
 * horizontal halves (left half kept, or right half kept). Circle/rect return
 * null — they feather with the blur filter instead.
 */
export function maskGradientGeometry(
  mask: Pick<ClipMask, 'type' | 'feather' | 'angle'>,
  w: number,
  h: number,
): MaskGradientGeometry | null {
  const e = Math.min(0.96, Math.max(0.04, mask.feather));
  const stops: [number, number][] = [[0, 1], [0.5 - e / 2, 1], [0.5 + e / 2, 0], [1, 0]];
  if (mask.type === 'split-left' || mask.type === 'split-right') {
    const left = mask.type === 'split-left';
    return { x0: left ? 0 : w, y0: h / 2, x1: left ? w : 0, y1: h / 2, stops };
  }
  if (mask.type !== 'linear') return null;
  const rad = (mask.angle * Math.PI) / 180;
  const len = Math.hypot(w, h);
  return {
    x0: w / 2 - (Math.cos(rad) * len) / 2,
    y0: h / 2 - (Math.sin(rad) * len) / 2,
    x1: w / 2 + (Math.cos(rad) * len) / 2,
    y1: h / 2 + (Math.sin(rad) * len) / 2,
    stops,
  };
}

/** Apply `mask` to `buf` in place: destination-in/out against a feathered shape. */
export function applyClipMask(buf: HTMLCanvasElement, mask: ClipMask): void {
  const w = buf.width;
  const h = buf.height;
  const m = getSharedCanvas('mask', w, h);
  const mctx = m.getContext('2d');
  const bctx = buf.getContext('2d');
  if (!mctx || !bctx) return;
  mctx.clearRect(0, 0, w, h);
  const gradientMask = mask.type === 'linear' || mask.type === 'split-left' || mask.type === 'split-right';
  mctx.filter = mask.feather > 0 && !gradientMask ? `blur(${Math.max(1, mask.feather * Math.min(w, h) * 0.12)}px)` : 'none';
  mctx.fillStyle = '#fff';
  if (mask.type === 'circle') {
    mctx.beginPath();
    mctx.arc(w / 2, h / 2, Math.min(w, h) * 0.42, 0, Math.PI * 2);
    mctx.fill();
  } else if (mask.type === 'rect') {
    const iw = w * 0.7;
    const ih = h * 0.7;
    mctx.fillRect((w - iw) / 2, (h - ih) / 2, iw, ih);
  } else if (gradientMask) {
    // Gradient masks feather through the gradient itself, angle-controlled.
    const geo = maskGradientGeometry(mask, w, h);
    if (geo) {
      const grad = mctx.createLinearGradient(geo.x0, geo.y0, geo.x1, geo.y1);
      for (const [offset, alpha] of geo.stops) grad.addColorStop(offset, `rgba(255,255,255,${alpha})`);
      mctx.fillStyle = grad;
      mctx.fillRect(0, 0, w, h);
    }
  }
  mctx.filter = 'none';
  bctx.save();
  bctx.globalCompositeOperation = mask.invert ? 'destination-out' : 'destination-in';
  bctx.drawImage(m, 0, 0);
  bctx.restore();
}

/** A filter-only overlay clip: frameRenderer grades everything under it. */
export function createAdjustmentClip(opts: {
  start: number;
  duration: number;
  trackId?: string;
  filter?: Partial<ClipFilter>;
}): Clip {
  return hydrateClip({
    id: uid(),
    name: 'Adjustment',
    trackId: opts.trackId ?? 'v2',
    start: Math.max(0, opts.start),
    duration: Math.max(0.1, opts.duration),
    isAdjustment: true,
    filter: { ...DEFAULT_FILTER, ...opts.filter },
  });
}

/** Capture the stage canvas as an image asset + clip at `time` (freeze frame). */
export async function freezeFrameClip(
  canvas: HTMLCanvasElement | null,
  time: number,
): Promise<{ asset: MediaAsset; clip: Clip } | null> {
  if (!canvas || canvas.width === 0 || canvas.height === 0) return null;
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return null;
  const asset: MediaAsset = {
    id: uid(), name: `Freeze ${time.toFixed(2)}s`, kind: 'image',
    url: URL.createObjectURL(blob), duration: 5, width: canvas.width, height: canvas.height,
  };
  const clip = hydrateClip({
    id: uid(), assetId: asset.id, trackId: 'v2', name: asset.name,
    start: Math.max(0, time), duration: 5, trimEnd: 0,
  });
  return { asset, clip };
}
