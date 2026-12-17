import { describe, expect, it } from 'vitest';
import { easeProgress, interpolateKeyframes } from '../lib/render';

describe('easeProgress', () => {
  it('is the identity for linear or absent easing', () => {
    for (const p of [0, 0.25, 0.5, 0.75, 1]) {
      expect(easeProgress(p)).toBe(p);
      expect(easeProgress(p, 'linear')).toBe(p);
    }
  });

  it('pins the endpoints for every curve', () => {
    for (const easing of ['easeIn', 'easeOut', 'easeInOut'] as const) {
      expect(easeProgress(0, easing)).toBe(0);
      expect(easeProgress(1, easing)).toBe(1);
    }
  });

  it('easeIn starts slow, easeOut starts fast', () => {
    expect(easeProgress(0.25, 'easeIn')).toBeLessThan(0.25);
    expect(easeProgress(0.25, 'easeOut')).toBeGreaterThan(0.25);
  });

  it('easeInOut is symmetric around the midpoint', () => {
    expect(easeProgress(0.5, 'easeInOut')).toBeCloseTo(0.5);
    expect(easeProgress(0.25, 'easeInOut')).toBeCloseTo(1 - easeProgress(0.75, 'easeInOut'));
  });

  it('clamps out-of-range progress for curved easings', () => {
    expect(easeProgress(-1, 'easeIn')).toBe(0);
    expect(easeProgress(2, 'easeOut')).toBe(1);
  });
});

describe('interpolateKeyframes with easing', () => {
  const linear = [{ t: 0, value: 0 }, { t: 1, value: 100 }];
  const eased = [{ t: 0, value: 0, easing: 'easeIn' as const }, { t: 1, value: 100 }];

  it('matches the pre-easing math when no keyframe has easing', () => {
    expect(interpolateKeyframes(linear, 0.5, 0)).toBe(50);
    expect(interpolateKeyframes(linear, 0.25, 0)).toBe(25);
  });

  it('applies the easing of the segment start keyframe', () => {
    expect(interpolateKeyframes(eased, 0.5, 0)).toBe(25); // 0.5² = 0.25
    expect(interpolateKeyframes(eased, 0.5, 0)).toBeLessThan(interpolateKeyframes(linear, 0.5, 0));
  });

  it('ignores easing on a keyframe that starts no segment', () => {
    const frames = [{ t: 0, value: 0 }, { t: 1, value: 100, easing: 'easeIn' as const }];
    // the destination keyframe's easing does not shape the segment arriving at it
    expect(interpolateKeyframes(frames, 0.5, 0)).toBe(50);
  });
});
