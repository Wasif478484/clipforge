export type Aspect = '16:9' | '9:16' | '1:1';
export type TrackKind = 'video' | 'audio' | 'text';
export type MediaKind = 'video' | 'audio' | 'image';

export interface Track {
  id: string;
  name: string;
  kind: TrackKind;
}

export interface TrackSettings {
  locked: boolean;
  muted: boolean;
  hidden: boolean;
}

export type TrackSettingsMap = Record<string, TrackSettings>;

export interface MediaAsset {
  id: string;
  name: string;
  kind: MediaKind;
  url: string;
  duration: number;
  width?: number | undefined;
  height?: number | undefined;
}

export interface ClipFilter {
  brightness: number; // 1.0 = normal
  contrast: number;
  saturation: number;
  hue: number; // degrees 0..360
  blur: number; // px
  sepia: number; // 0..1
  grayscale: number; // 0..1
}

export type KeyframeEasing = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut';

export interface KeyframePoint {
  t: number;
  value: number;
  /** Easing for the segment that starts at this keyframe. Absent = linear. */
  easing?: KeyframeEasing;
}

export interface ClipKeyframes {
  volume?: KeyframePoint[] | undefined;
  opacity?: KeyframePoint[] | undefined;
  scale?: KeyframePoint[] | undefined;
  /** Pan on the frame, -1..1 like transform.x (auto-reframe writes this). */
  x?: KeyframePoint[] | undefined;
}

/** Picture-in-picture style transform, fractions of the canvas. */
export interface ClipTransform {
  scale: number;    // 1 = fill frame per `fit`
  x: number;        // -1..1, 0 = centered
  y: number;        // -1..1, 0 = centered
  rotation: number; // degrees
  flipH: boolean;
}

export type BlendMode =
  | 'normal' | 'multiply' | 'screen' | 'overlay' | 'lighten' | 'darken'
  | 'color-dodge' | 'soft-light' | 'hard-light' | 'difference' | 'exclusion'
  | 'hue' | 'saturation' | 'color' | 'luminosity';

export type MaskType = 'none' | 'circle' | 'rect' | 'linear' | 'split-left' | 'split-right';

export interface ClipMask {
  type: MaskType;
  /** 0 = hard edge, 1 = very soft edge */
  feather: number;
  /** Keep the area outside the shape instead. */
  invert: boolean;
  /** Linear mask angle in degrees (0 = horizontal split from bottom). */
  angle: number;
}

export interface ChromaKey {
  enabled: boolean;
  /** Key color, hex (#00ff00 style). */
  color: string;
  /** 0..1 — how different a pixel must be before it is kept. */
  similarity: number;
  /** 0..1 — edge softness band. */
  smoothness: number;
  /** Reduce color spill on semi-keyed edges. */
  despill: boolean;
}

export const DEFAULT_TRANSFORM: ClipTransform = { scale: 1, x: 0, y: 0, rotation: 0, flipH: false };

export const DEFAULT_MASK: ClipMask = { type: 'none', feather: 0.25, invert: false, angle: 0 };

// Similarity floor: pixels closer than this to the key color are fully keyed
// out. 0.20 keeps white/skin foregrounds fully opaque (their YCbCr distance
// from chroma green is ~0.33); users keying spill-heavy footage can raise it.
export const DEFAULT_CHROMA: ChromaKey = { enabled: false, color: '#00b140', similarity: 0.20, smoothness: 0.12, despill: true };

export const DEFAULT_FILTER: ClipFilter = {
  brightness: 1, contrast: 1, saturation: 1, hue: 0, blur: 0, sepia: 0, grayscale: 0,
};

export interface Clip {
  id: string;
  assetId: string;
  trackId: string;
  name: string;
  /** position on the timeline, seconds */
  start: number;
  /** how long the clip runs on the timeline, seconds */
  duration: number;
  /** offset into the source media, seconds */
  trimStart: number;
  /** unused tail of the source media, seconds (limits right-trim extension) */
  trimEnd: number;
  volume: number;
  muted: boolean;
  fit: 'cover' | 'contain';
  filter: ClipFilter;
  transform: ClipTransform;
  blendMode: BlendMode;
  mask: ClipMask;
  chroma: ChromaKey;
  speed: number; // 1.0 = normal
  transitionIn: 'none' | 'fade' | 'crossfade' | 'slide' | 'wipe-left' | 'push-up' | 'dissolve' | 'zoom-in';
  transitionOut: 'none' | 'fade';
  fadeIn: number;   // seconds
  fadeOut: number;  // seconds
  volumeFadeIn: number;   // seconds
  volumeFadeOut: number;  // seconds
  keyframes?: ClipKeyframes;
  /** Adjustment layer: its filter grades everything composited below it. */
  isAdjustment?: boolean;
  /** Play the source backwards (video seeks backwards per frame). */
  reversed?: boolean;
}

export interface TextOverlay {
  id: string;
  text: string;
  /** position as fraction of canvas width/height (0..1) */
  x: number;
  y: number;
  /** font size in px at 720p canvas height */
  size: number;
  color: string;
  start: number;
  duration: number;
  animation: 'none' | 'fade' | 'slide-up' | 'slide-left' | 'typewriter' | 'pop' | 'bounce' | 'scale-in' | 'glitch' | 'word-reveal' | 'neon-flicker';
}

export interface TimelineMarker {
  id: string;
  time: number;
  label: string;
  color?: string;
}

export type CaptionPreset = 'plain' | 'highlight' | 'pop' | 'pill' | 'outline';

export interface Caption {
  id: string;
  text: string;
  start: number;
  duration: number;
  /** Viral caption style; renderers treat it as 'plain' when absent. */
  preset?: CaptionPreset;
}

export type Selection = { type: 'clip' | 'text'; id: string } | null;

export const TRACKS: Track[] = [
  { id: 'v2', name: 'V2', kind: 'video' },
  { id: 'v1', name: 'V1', kind: 'video' },
  { id: 'a1', name: 'A1', kind: 'audio' },
  { id: 't1', name: 'T1', kind: 'text' },
];

export const CANVAS_SIZE: Record<Aspect, { w: number; h: number }> = {
  '16:9': { w: 1280, h: 720 },
  '9:16': { w: 720, h: 1280 },
  '1:1': { w: 720, h: 720 },
};
