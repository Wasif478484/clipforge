import { describe, expect, it } from 'vitest';
import { createAdjustmentClip, hydrateClip } from '../lib/render';

describe('D2 clip fields', () => {
  it('hydrates the additive adjustment/reverse flags', () => {
    const clip = hydrateClip({ id: 'c1', isAdjustment: true, reversed: true });
    expect(clip.isAdjustment).toBe(true);
    expect(clip.reversed).toBe(true);
    expect(hydrateClip({ id: 'c2' }).isAdjustment).toBeUndefined();
  });

  it('creates adjustment layers on v2 with a clamped range', () => {
    const clip = createAdjustmentClip({ start: -2, duration: 0 });
    expect(clip.isAdjustment).toBe(true);
    expect(clip.trackId).toBe('v2');
    expect(clip.start).toBe(0);
    expect(clip.duration).toBe(0.1);
  });

  it('lets a partial filter override the defaults', () => {
    const clip = createAdjustmentClip({ start: 0, duration: 3, filter: { contrast: 1.5 } });
    expect(clip.filter.contrast).toBe(1.5);
    expect(clip.filter.brightness).toBe(1);
  });
});
