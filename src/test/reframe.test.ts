import { describe, expect, it } from 'vitest';
import { centroidToPan, panKeyframes, saliencyCentroidX, smoothTrack } from '../lib/reframe';

const frame = (w: number, h: number, value: (x: number, y: number) => number): number[] =>
  Array.from({ length: w * h }, (_, i) => value(i % w, Math.floor(i / w)));

describe('smoothTrack', () => {
  it('leaves values alone with radius 0', () => {
    expect(smoothTrack([0, 10, 0], 0)).toEqual([0, 10, 0]);
  });

  it('averages neighbors with clamped edges', () => {
    expect(smoothTrack([0, 10, 0], 1)).toEqual([5, 10 / 3, 5]);
  });

  it('is a no-op on constant tracks and keeps the length', () => {
    expect(smoothTrack([3, 3, 3, 3], 2)).toEqual([3, 3, 3, 3]);
    expect(smoothTrack([1, 2, 3], 5)).toHaveLength(3);
  });

  it('handles an empty track', () => {
    expect(smoothTrack([], 2)).toEqual([]);
  });
});

describe('centroidToPan', () => {
  it('centers a centered subject', () => {
    expect(centroidToPan(0.5)).toBeCloseTo(0);
  });

  it('pans right when the subject is left of center', () => {
    expect(centroidToPan(0.3)).toBeGreaterThan(0);
    expect(centroidToPan(0.7)).toBeLessThan(0);
  });

  it('clamps to the transform range', () => {
    expect(centroidToPan(0)).toBe(1);
    expect(centroidToPan(1)).toBe(-1);
  });

  it('scales with how much of the source is visible (cover)', () => {
    // a tall source already fills the frame width: only the direct offset remains
    const tall = centroidToPan(0.25, 9 / 16, 9 / 16);
    const wide = centroidToPan(0.25, 16 / 9, 9 / 16);
    expect(tall).toBeCloseTo(0.5);
    expect(Math.abs(wide)).toBeGreaterThan(Math.abs(tall));
  });
});

describe('saliencyCentroidX', () => {
  it('falls back to the center for degenerate input', () => {
    expect(saliencyCentroidX([], 0, 0)).toBe(0.5);
    expect(saliencyCentroidX([1], 1, 1)).toBe(0.5);
  });

  it('locks onto a high-contrast blob on the left', () => {
    const luma = frame(64, 32, (x) => (x > 8 && x < 20 ? 255 : 0));
    expect(saliencyCentroidX(luma, 64, 32)).toBeLessThan(0.5);
  });

  it('locks onto a high-contrast blob on the right', () => {
    const luma = frame(64, 32, (x) => (x > 44 && x < 56 ? 255 : 0));
    expect(saliencyCentroidX(luma, 64, 32)).toBeGreaterThan(0.5);
  });

  it('returns the center for a flat frame', () => {
    const luma = frame(32, 16, () => 128);
    expect(saliencyCentroidX(luma, 32, 16)).toBeCloseTo(0.5, 1);
  });
});

describe('panKeyframes', () => {
  it('emits one smoothed keyframe per sample, spread across the duration', () => {
    const frames = panKeyframes([0, 1, 0], 4, 1);
    expect(frames).toHaveLength(3);
    expect(frames[0]!.t).toBe(0);
    expect(frames[1]!.t).toBeCloseTo(2);
    expect(frames[2]!.t).toBeCloseTo(4);
    expect(frames[1]!.value).toBeCloseTo(1 / 3);
  });

  it('clamps pans into -1..1 and tags easeInOut', () => {
    const frames = panKeyframes([5, -5], 1, 0);
    expect(frames[0]!.value).toBe(1);
    expect(frames[1]!.value).toBe(-1);
    expect(frames.every((f) => f.easing === 'easeInOut')).toBe(true);
  });

  it('returns nothing for empty samples or a zero duration', () => {
    expect(panKeyframes([], 3)).toEqual([]);
    expect(panKeyframes([0.2], 0)).toEqual([]);
  });
});
