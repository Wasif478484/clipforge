// Pure audio-analysis helpers: no DOM, no Web Audio. Callers decode media to
// a Float32Array first, so every function here is unit-testable and shared by
// the editor's beat/silence/normalize features.

import type { KeyframePoint } from '../types';
import { interpolateKeyframes } from './render';

export interface RmsEnvelope {
  values: number[];
  hopSeconds: number;
}

export interface SilenceRegion {
  start: number;
  end: number;
}

export interface SilenceOptions {
  /** dBFS cutoff; regions quieter than this count as silence (e.g. -40). */
  thresholdDb: number;
  /** Only report silent regions at least this long, seconds. */
  minGapSeconds: number;
}

export interface SplitClipSpan {
  start: number;
  duration: number;
  trimStart: number;
  speed: number;
}

export interface KeptSpan {
  start: number;
  duration: number;
  trimStart: number;
}

const DEFAULT_HOP_SECONDS = 0.02;
const GAIN_MIN = 1;
const GAIN_MAX = 8;

const safeHop = (hopSeconds: number): number =>
  Number.isFinite(hopSeconds) && hopSeconds > 0 ? hopSeconds : DEFAULT_HOP_SECONDS;

/** Linear RMS to dBFS; digital silence is -Infinity so any threshold catches it. */
const toDb = (rms: number): number => (rms > 0 ? 20 * Math.log10(rms) : -Infinity);

const clampGain = (gain: number): number => Math.min(GAIN_MAX, Math.max(GAIN_MIN, gain));

const dbToLinear = (db: number, fallbackDb: number): number =>
  Math.pow(10, (Number.isFinite(db) ? db : fallbackDb) / 20);

/** RMS per hop window. Non-finite samples count as 0; a partial tail window is kept. */
export function rmsEnvelope(samples: Float32Array, sampleRate: number, hopSeconds = DEFAULT_HOP_SECONDS): RmsEnvelope {
  const hop = safeHop(hopSeconds);
  if (!(sampleRate > 0) || samples.length === 0) return { values: [], hopSeconds: hop };
  const hopSamples = Math.max(1, Math.round(sampleRate * hop));
  const values: number[] = [];
  for (let i = 0; i < samples.length; i += hopSamples) {
    const end = Math.min(samples.length, i + hopSamples);
    let sum = 0;
    for (let j = i; j < end; j++) {
      const v = samples[j] ?? 0;
      if (Number.isFinite(v)) sum += v * v;
    }
    values.push(Math.sqrt(sum / (end - i)));
  }
  return { values, hopSeconds: hop };
}

/** Silent regions (RMS below `thresholdDb`) at least `minGapSeconds` long. */
export function detectSilence(samples: Float32Array, sampleRate: number, opts: SilenceOptions): SilenceRegion[] {
  const envelope = rmsEnvelope(samples, sampleRate);
  if (envelope.values.length === 0) return [];
  // A NaN threshold means "nothing is silent"; a NaN gap means "no minimum".
  const threshold = Number.isFinite(opts.thresholdDb) ? opts.thresholdDb : -Infinity;
  const minGap = Number.isFinite(opts.minGapSeconds) ? Math.max(0, opts.minGapSeconds) : 0;
  const duration = samples.length / sampleRate;
  const regions: SilenceRegion[] = [];
  const flush = (fromHop: number, toHop: number): void => {
    const start = fromHop * envelope.hopSeconds;
    const end = Math.min(duration, toHop * envelope.hopSeconds);
    if (end - start >= minGap) regions.push({ start, end });
  };
  let silentFrom = -1;
  envelope.values.forEach((rms, index) => {
    const silent = toDb(rms) < threshold;
    if (silent && silentFrom < 0) silentFrom = index;
    if (!silent && silentFrom >= 0) {
      flush(silentFrom, index);
      silentFrom = -1;
    }
  });
  if (silentFrom >= 0) flush(silentFrom, envelope.values.length);
  return regions;
}

/**
 * Onset times (seconds) from a short-time energy envelope: local maxima that
 * clear 1.35x the local mean, with a 0.25 s refractory gap. Same idea as the
 * editor's ad-hoc detector, shared and tested.
 */
export function detectBeatTimes(samples: Float32Array, sampleRate: number): number[] {
  const envelope = rmsEnvelope(samples, sampleRate, 0.01);
  const values = envelope.values;
  const n = values.length;
  if (n < 5) return [];
  const peak = values.reduce((max, v) => Math.max(max, v), 0);
  if (!(peak > 0)) return [];
  const floor = peak * 0.01;
  const window = Math.max(1, Math.round(0.25 / envelope.hopSeconds));
  const refractory = Math.max(1, Math.round(0.25 / envelope.hopSeconds));
  const beats: number[] = [];
  let last = -Infinity;
  for (let i = 2; i < n - 2; i++) {
    const e = values[i] ?? 0;
    if (e < floor) continue;
    // First index of a local-maximum plateau, so a wide click counts once.
    if (e <= (values[i - 1] ?? 0) || e <= (values[i - 2] ?? 0) || e < (values[i + 2] ?? 0)) continue;
    let sum = 0;
    let count = 0;
    for (let j = Math.max(0, i - window); j < Math.min(n, i + window); j++) {
      sum += values[j] ?? 0;
      count += 1;
    }
    if (count === 0 || e < 1.35 * (sum / count)) continue;
    if (i - last < refractory) continue;
    last = i;
    beats.push(i * envelope.hopSeconds);
  }
  return beats;
}

/** Boost-only peak normalization gain, clamped to [1, 8]. Silence returns 1. */
export function peakNormalizeGain(samples: Float32Array, targetPeakDb = -1): number {
  let peak = 0;
  for (const v of samples) if (Number.isFinite(v)) peak = Math.max(peak, Math.abs(v));
  if (peak <= 0) return 1;
  return clampGain(dbToLinear(targetPeakDb, -1) / peak);
}

/** Boost-only RMS normalization gain, clamped to [1, 8]. Silence returns 1. */
export function rmsNormalizeGain(samples: Float32Array, targetRmsDb = -18): number {
  let sum = 0;
  let count = 0;
  for (const v of samples) {
    if (!Number.isFinite(v)) continue;
    sum += v * v;
    count += 1;
  }
  const rms = count > 0 ? Math.sqrt(sum / count) : 0;
  if (rms <= 0) return 1;
  return clampGain(dbToLinear(targetRmsDb, -18) / rms);
}

/**
 * Linear ducking gain for music under speech: 1 below the threshold, and
 * `10^(-attenuationDb/20)` above it. `attenuationDb` is a positive amount.
 */
export function duckGain(speechLevelDb: number, thresholdDb: number, attenuationDb: number): number {
  if (!Number.isFinite(speechLevelDb) || !Number.isFinite(thresholdDb)) return 1;
  if (speechLevelDb <= thresholdDb) return 1;
  const attenuation = Number.isFinite(attenuationDb) ? Math.max(0, attenuationDb) : 0;
  return Math.max(0, Math.min(1, Math.pow(10, -attenuation / 20)));
}

/**
 * Cut a clip into the spans that survive `silences` (timeline seconds).
 * `trimStart` of each kept span walks the source at `speed`x, so slow clips
 * advance the source offset more slowly. `removed` is timeline seconds cut.
 */
export function splitAtSilences(
  clip: SplitClipSpan,
  silences: SilenceRegion[],
): { keep: KeptSpan[]; removed: number } {
  const speed = Number.isFinite(clip.speed) && clip.speed > 0 ? clip.speed : 1;
  const start = Number.isFinite(clip.start) ? clip.start : 0;
  const duration = Number.isFinite(clip.duration) ? Math.max(0, clip.duration) : 0;
  const trimStart = Number.isFinite(clip.trimStart) ? clip.trimStart : 0;
  if (duration <= 0) return { keep: [], removed: 0 };
  const end = start + duration;
  const ranges = silences
    .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start)
    .map((s) => ({ start: Math.max(start, s.start), end: Math.min(end, s.end) }))
    .filter((s) => s.end > s.start)
    .sort((a, b) => a.start - b.start);
  const keep: KeptSpan[] = [];
  let cursor = start;
  const push = (from: number, to: number): void => {
    keep.push({ start: from, duration: to - from, trimStart: trimStart + (from - start) * speed });
  };
  for (const range of ranges) {
    if (range.start > cursor) push(cursor, range.start);
    cursor = Math.max(cursor, range.end);
  }
  if (cursor < end) push(cursor, end);
  const kept = keep.reduce((sum, span) => sum + span.duration, 0);
  return { keep, removed: duration - kept };
}

/**
 * Multiply a duck envelope into existing volume keyframes at the union of
 * their times, so auto-duck lowers the music without discarding hand-set keys.
 */
export function mergeDuckKeyframes(existing: KeyframePoint[] | undefined, duck: KeyframePoint[], fallback: number): KeyframePoint[] {
  if (!existing?.length) return duck;
  const times = [...new Set([...existing.map((f) => f.t), ...duck.map((f) => f.t)])].sort((a, b) => a - b);
  return times.map((t) => ({
    t,
    value: Math.max(0, Math.min(1, interpolateKeyframes(existing, t, fallback) * interpolateKeyframes(duck, t, 1))),
  }));
}
