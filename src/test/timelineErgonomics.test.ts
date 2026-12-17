import { describe, expect, it } from 'vitest';
import { marqueeClipIds, packedStarts } from '../components/Timeline';

const clips = [
  { id: 'a', trackId: 'v1', start: 0, duration: 2 },
  { id: 'b', trackId: 'v1', start: 3, duration: 1 },
  { id: 'c', trackId: 'v2', start: 1, duration: 4 },
  { id: 'd', trackId: 'v1', start: 5, duration: 2 },
];

describe('marqueeClipIds', () => {
  it('selects clips intersecting the range on one track only', () => {
    expect(marqueeClipIds(clips, { trackId: 'v1', from: 1.5, to: 3.5 })).toEqual(['a', 'b']);
  });

  it('normalizes a backwards drag', () => {
    expect(marqueeClipIds(clips, { trackId: 'v1', from: 3.5, to: 1.5 })).toEqual(['a', 'b']);
  });

  it('excludes clips that only touch the range edges', () => {
    expect(marqueeClipIds(clips, { trackId: 'v1', from: 2, to: 5 })).toEqual(['b']);
  });

  it('returns nothing for a zero-width range', () => {
    expect(marqueeClipIds(clips, { trackId: 'v1', from: 2, to: 2 })).toEqual([]);
  });

  it('includes fully contained clips', () => {
    expect(marqueeClipIds(clips, { trackId: 'v2', from: 0, to: 10 })).toEqual(['c']);
  });
});

describe('packedStarts', () => {
  it('packs clips left keeping the first start', () => {
    expect(packedStarts([
      { id: 'x', start: 2, duration: 1 },
      { id: 'y', start: 5, duration: 2 },
      { id: 'z', start: 8, duration: 1 },
    ])).toEqual([
      { id: 'x', start: 2 },
      { id: 'y', start: 3 },
      { id: 'z', start: 5 },
    ]);
  });

  it('handles an empty track', () => {
    expect(packedStarts([])).toEqual([]);
  });
});
