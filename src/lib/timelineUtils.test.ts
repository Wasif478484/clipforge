import { describe, expect, it } from 'vitest';
import { sourceTimeAt } from './timelineUtils';

const clip = (reversed: boolean) => ({ start: 10, duration: 5, trimStart: 2, speed: 2, reversed });

describe('sourceTimeAt', () => {
  it('maps forward time linearly', () => {
    expect(sourceTimeAt(clip(false), 12, 100)).toBeCloseTo(6);
  });

  it('maps reversed time backwards within the trimmed span', () => {
    expect(sourceTimeAt(clip(true), 12, 100)).toBeCloseTo(8);
    expect(sourceTimeAt(clip(true), 10, 100)).toBeCloseTo(12);
    expect(sourceTimeAt(clip(true), 15, 100)).toBeCloseTo(2);
  });

  it('clamps to the asset duration', () => {
    expect(sourceTimeAt(clip(false), 14, 10)).toBeCloseTo(9.95);
  });
});
