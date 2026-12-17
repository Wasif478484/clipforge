import { describe, expect, it } from 'vitest';
import { clipVolumeAt, hydrateClip, interpolateKeyframes } from '../lib/render';

describe('clip timing defaults (speed, fades, transitions)', () => {
  it('hydrates legacy clips with neutral speed, no transitions and zero fades', () => {
    const clip = hydrateClip({ id: 'legacy' });
    expect(clip.speed).toBe(1);
    expect(clip.transitionIn).toBe('none');
    expect(clip.transitionOut).toBe('none');
    expect(clip.fadeIn).toBe(0);
    expect(clip.fadeOut).toBe(0);
    expect(clip.volumeFadeIn).toBe(0);
    expect(clip.volumeFadeOut).toBe(0);
  });

  it('preserves saved speed, transition and fade values', () => {
    const clip = hydrateClip({
      id: 'saved', speed: 1.5, transitionIn: 'crossfade', transitionOut: 'fade',
      fadeIn: 0.4, fadeOut: 0.6, volumeFadeIn: 0.2, volumeFadeOut: 0.3,
    });
    expect(clip.speed).toBe(1.5);
    expect(clip.transitionIn).toBe('crossfade');
    expect(clip.transitionOut).toBe('fade');
    expect(clip.fadeIn).toBe(0.4);
    expect(clip.fadeOut).toBe(0.6);
    expect(clip.volumeFadeIn).toBe(0.2);
    expect(clip.volumeFadeOut).toBe(0.3);
  });
});

describe('clipVolumeAt fade windows', () => {
  it('is silent at both edges when fades overlap a short clip', () => {
    const clip = hydrateClip({ id: 'c', duration: 2, volumeFadeIn: 1.5, volumeFadeOut: 1.5 });
    expect(clipVolumeAt(clip, 0)).toBe(0);
    expect(clipVolumeAt(clip, 2)).toBe(0);
    // Both windows overlap at the midpoint: (1/1.5) × (1/1.5).
    expect(clipVolumeAt(clip, 1)).toBeCloseTo((1 / 1.5) * (1 / 1.5));
  });

  it('clamps to silence past the clip end instead of going negative', () => {
    const clip = hydrateClip({ id: 'c', duration: 4, volumeFadeOut: 1 });
    expect(clipVolumeAt(clip, 5)).toBe(0);
  });

  it('uses timeline seconds, so speed does not change the envelope', () => {
    const base = hydrateClip({ id: 'c', duration: 4, volumeFadeIn: 1 });
    const fast = hydrateClip({ id: 'c', duration: 4, volumeFadeIn: 1, speed: 2 });
    expect(clipVolumeAt(fast, 0.5)).toBeCloseTo(clipVolumeAt(base, 0.5));
  });
});

describe('interpolateKeyframes for opacity/volume tracks', () => {
  it('clamps before the first and after the last keyframe', () => {
    const frames = [{ t: 1, value: 0.2 }, { t: 3, value: 1 }];
    expect(interpolateKeyframes(frames, 0, 1)).toBe(0.2);
    expect(interpolateKeyframes(frames, 9, 1)).toBe(1);
  });

  it('tracks a fade curve inside the clip', () => {
    const frames = [{ t: 0, value: 0 }, { t: 2, value: 1 }];
    expect(interpolateKeyframes(frames, 1, 1)).toBeCloseTo(0.5);
  });
});
