import { describe, expect, it } from 'vitest';
import { mergeDuckKeyframes } from './audioTools';

describe('mergeDuckKeyframes', () => {
  it('returns the duck envelope when there are no existing keyframes', () => {
    const duck = [{ t: 0, value: 1 }, { t: 2, value: 0.5 }];
    expect(mergeDuckKeyframes(undefined, duck, 1)).toEqual(duck);
  });

  it('multiplies existing and duck envelopes at the union of times', () => {
    const existing = [{ t: 0, value: 1 }, { t: 4, value: 0.8 }];
    const duck = [{ t: 2, value: 0.5 }];
    const merged = mergeDuckKeyframes(existing, duck, 1);
    expect(merged.map((f) => f.t)).toEqual([0, 2, 4]);
    expect(merged[0].value).toBeCloseTo(0.5);
    expect(merged[1].value).toBeCloseTo(0.45);
    expect(merged[2].value).toBeCloseTo(0.4);
  });

  it('never exceeds a gain of 1', () => {
    const merged = mergeDuckKeyframes([{ t: 1, value: 1 }], [{ t: 1, value: 1.4 }], 1);
    expect(merged[0].value).toBe(1);
  });
});
