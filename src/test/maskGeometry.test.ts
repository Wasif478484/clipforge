import { describe, expect, it } from 'vitest';
import { maskGradientGeometry } from '../lib/render';
import { DEFAULT_MASK } from '../types';

describe('maskGradientGeometry', () => {
  it('returns null for non-gradient shapes', () => {
    expect(maskGradientGeometry({ ...DEFAULT_MASK, type: 'circle' }, 100, 50)).toBeNull();
    expect(maskGradientGeometry({ ...DEFAULT_MASK, type: 'rect' }, 100, 50)).toBeNull();
    expect(maskGradientGeometry({ ...DEFAULT_MASK, type: 'none' }, 100, 50)).toBeNull();
  });

  it('split-left runs left → right, split-right the opposite way', () => {
    const left = maskGradientGeometry({ ...DEFAULT_MASK, type: 'split-left' }, 200, 100);
    const right = maskGradientGeometry({ ...DEFAULT_MASK, type: 'split-right' }, 200, 100);
    expect(left).toMatchObject({ x0: 0, x1: 200, y0: 50, y1: 50 });
    expect(right).toMatchObject({ x0: 200, x1: 0, y0: 50, y1: 50 });
  });

  it('split stops keep the center and feather symmetrically', () => {
    const geo = maskGradientGeometry({ ...DEFAULT_MASK, type: 'split-left', feather: 0.4 }, 100, 100);
    expect(geo).not.toBeNull();
    const stops = geo!.stops;
    expect(stops[0]).toEqual([0, 1]);
    expect(stops[stops.length - 1]).toEqual([1, 0]);
    expect(stops[1]![0]).toBeCloseTo(0.3);
    expect(stops[2]![0]).toBeCloseTo(0.7);
    // symmetric band around the halfway split
    expect(stops[1]![0] + stops[2]![0]).toBeCloseTo(1);
  });

  it('clamps the feather band so it never collapses or covers everything', () => {
    const hard = maskGradientGeometry({ ...DEFAULT_MASK, type: 'split-left', feather: 0 }, 100, 100)!;
    const soft = maskGradientGeometry({ ...DEFAULT_MASK, type: 'split-left', feather: 1 }, 100, 100)!;
    expect(hard.stops[1]![0]).toBeCloseTo(0.48);
    expect(soft.stops[1]![0]).toBeCloseTo(0.02);
  });

  it('keeps the linear mask on its angle-driven diagonal', () => {
    const geo = maskGradientGeometry({ ...DEFAULT_MASK, type: 'linear', angle: 0, feather: 0.25 }, 100, 100)!;
    const len = Math.hypot(100, 100);
    expect(geo.x0).toBeCloseTo(50 - len / 2);
    expect(geo.x1).toBeCloseTo(50 + len / 2);
    expect(geo.y0).toBeCloseTo(50);
  });
});
