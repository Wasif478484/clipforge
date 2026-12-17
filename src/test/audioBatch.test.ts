import { describe, expect, it } from 'vitest';
import { computeDuckKeyframes, removeSilenceFromClips } from '../hooks/useEditorActions';
import type { DecodedAudio } from '../hooks/useEditorActions';
import { hydrateClip } from '../lib/render';
import type { Clip } from '../types';

const clip = (over: Partial<Clip> = {}): Clip =>
  hydrateClip({ id: 'c1', assetId: 'a1', trackId: 'v1', name: 'clip', start: 0, duration: 10, ...over });

/** Deterministic id factory so replacements can be asserted by name. */
const ids = (...names: string[]): (() => string) => {
  const queue = [...names];
  return () => queue.shift() ?? 'extra';
};

describe('removeSilenceFromClips', () => {
  it('splits around silent source regions, packs the kept spans and ripples later clips', () => {
    const clips = [
      clip({ id: 'c1', start: 2, duration: 10, trimStart: 1 }),
      clip({ id: 'c2', start: 12, duration: 3 }),
    ];
    const { clips: next, removed } = removeSilenceFromClips(clips, 'c1', [{ start: 3, end: 5 }], ids('n1', 'n2'));
    expect(removed).toBe(2);
    const n1 = next.find((c) => c.id === 'n1')!;
    const n2 = next.find((c) => c.id === 'n2')!;
    // source 3..5 with trimStart 1 is timeline 4..6
    expect(n1).toMatchObject({ start: 2, duration: 2, trimStart: 1, assetId: 'a1', trackId: 'v1' });
    expect(n2).toMatchObject({ start: 4, duration: 6, trimStart: 5 });
    // The source tail cut from the first span is now unused source.
    expect(n1.trimEnd).toBe(8);
    expect(n2.trimEnd).toBe(0);
    expect(next.find((c) => c.id === 'c2')!.start).toBe(10);
  });

  it('walks the source at the clip speed', () => {
    const clips = [clip({ id: 'c1', start: 0, duration: 10, trimStart: 0, speed: 2 })];
    const { clips: next, removed } = removeSilenceFromClips(clips, 'c1', [{ start: 2, end: 4 }], ids('n1', 'n2'));
    expect(removed).toBe(1); // 2s of source at 2x is 1s of timeline
    expect(next.find((c) => c.id === 'n1')).toMatchObject({ start: 0, duration: 1, trimStart: 0 });
    expect(next.find((c) => c.id === 'n2')).toMatchObject({ start: 1, duration: 8, trimStart: 4 });
  });

  it('leaves the clips alone when the silences fall outside the clip source window', () => {
    const clips = [clip({ id: 'c1', start: 0, duration: 2, trimStart: 5 })];
    const { clips: next, removed } = removeSilenceFromClips(clips, 'c1', [{ start: 0, end: 1 }]);
    expect(removed).toBe(0);
    expect(next).toBe(clips);
  });

  it('refuses to remove a clip entirely', () => {
    const clips = [clip({ id: 'c1', start: 0, duration: 2 })];
    const { clips: next, removed } = removeSilenceFromClips(clips, 'c1', [{ start: 0, end: 2 }]);
    expect(removed).toBe(0);
    expect(next).toBe(clips);
  });
});

describe('computeDuckKeyframes', () => {
  /** 4s of a constant level at 1 kHz so RMS is exactly the level. */
  const audio = (level: number, seconds = 4): DecodedAudio => ({
    samples: new Float32Array(Math.round(seconds * 1000)).fill(level),
    sampleRate: 1000,
  });
  const speech = (over: Partial<Clip> = {}): Clip =>
    clip({ id: 's1', start: 10, duration: 1, trimStart: 0, ...over });
  const music = (over: Partial<Clip> = {}): Clip =>
    clip({ id: 'm1', start: 10, duration: 2, trimStart: 0, ...over });
  const decoded = (level: number): Map<string, DecodedAudio> => new Map([['a1', audio(level)]]);

  it('writes clip-local keyframes on a 0.25s grid', () => {
    const frames = computeDuckKeyframes([music()], [speech()], decoded(0.5)).get('m1')!;
    expect(frames).toHaveLength(8);
    expect(frames[0]!.t).toBe(0);
    expect(frames[1]!.t).toBe(0.25);
  });

  it('attenuates music while speech is loud', () => {
    // speech covers the whole clip, so every frame is the 12 dB duck gain
    const frames = computeDuckKeyframes([music()], [speech({ duration: 2 })], decoded(0.5)).get('m1')!;
    for (const frame of frames) expect(frame.value).toBeCloseTo(0.251, 3);
  });

  it('leaves music at full level without speech or under quiet speech', () => {
    for (const frames of [
      computeDuckKeyframes([music()], [], decoded(0.5)).get('m1')!,
      computeDuckKeyframes([music()], [speech({ duration: 2 })], decoded(0.001)).get('m1')!,
    ]) {
      for (const frame of frames) expect(frame.value).toBe(1);
    }
  });

  it('smooths the edges of a ducked region', () => {
    const frames = computeDuckKeyframes([music()], [speech()], decoded(0.5)).get('m1')!;
    expect(frames[2]!.value).toBeCloseTo(0.251, 3); // fully inside the ducked 1s
    expect(frames[3]!.value).toBeCloseTo(0.501, 3); // box-smoothed edge
    expect(frames[5]!.value).toBe(1); // well after the speech ended
  });
});
