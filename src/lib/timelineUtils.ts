import type { Clip } from '../types';

type SeekableClip = Pick<Clip, 'start' | 'duration' | 'trimStart' | 'speed' | 'reversed'>;

/**
 * Source-media time for timeline time `t`, honoring speed and reverse
 * playback. A reversed clip plays its trimmed span backwards, so the first
 * frame of the clip maps to the end of the span.
 */
export function sourceTimeAt(clip: SeekableClip, t: number, assetDuration: number): number {
  const elapsed = Math.max(0, Math.min(clip.duration, t - clip.start));
  const offset = (clip.reversed ? clip.duration - elapsed : elapsed) * clip.speed;
  return Math.max(0, Math.min(clip.trimStart + offset, assetDuration - 0.05));
}

/** Clip ids a marquee range [from, to] (seconds) touches on one track. */
export function marqueeClipIds(
  clips: readonly { id: string; trackId: string; start: number; duration: number }[],
  range: { trackId: string; from: number; to: number },
): string[] {
  const from = Math.min(range.from, range.to);
  const to = Math.max(range.from, range.to);
  return clips
    .filter((clip) => clip.trackId === range.trackId && clip.start < to && clip.start + clip.duration > from)
    .map((clip) => clip.id);
}

/** Repack clips with no gaps, keeping the first clip's start. */
export function packedStarts(clips: readonly { id: string; start: number; duration: number }[]): { id: string; start: number }[] {
  const sorted = [...clips].sort((a, b) => a.start - b.start);
  let cursor = sorted[0]?.start ?? 0;
  return sorted.map((clip) => {
    const start = cursor;
    cursor += clip.duration;
    return { id: clip.id, start };
  });
}
