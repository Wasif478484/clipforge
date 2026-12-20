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
