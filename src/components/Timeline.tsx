import { useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent as ReactDragEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { TRACKS, type Clip, type MediaKind, type Selection, type TextOverlay, type TimelineMarker, type TrackSettingsMap } from '../types';
import { clamp } from '../util';
import { FilmIcon, MusicIcon, TypeIcon } from '../icons';

interface Props {
  clips: Clip[];
  texts: TextOverlay[];
  assetKindById: Record<string, MediaKind | undefined>;
  waveforms: Record<string, number[]>;
  thumbs: Record<string, string>;
  duration: number;
  currentTime: number;
  playing: boolean;
  pxPerSec: number;
  onPxPerSecChange: (v: number) => void;
  selection: Selection;
  selectedIds: string[];
  onSelect: (sel: Selection, shiftKey?: boolean) => void;
  onSeek: (t: number) => void;
  onPatchClip: (id: string, patch: Partial<Clip>) => void;
  onPatchText: (id: string, patch: Partial<TextOverlay>) => void;
  onDropAsset: (assetId: string, trackId: string, time: number) => void;
  snapEnabled: boolean;
  onSnapEnabledChange: (enabled: boolean) => void;
  markers: TimelineMarker[];
  onAddMarker: () => void;
  onRemoveMarker: (id: string) => void;
  inPoint: number | null;
  outPoint: number | null;
  onSetInPoint: () => void;
  onSetOutPoint: () => void;
  onClearRange: () => void;
  trackSettings: TrackSettingsMap;
  onTrackSettingsChange: (settings: TrackSettingsMap) => void;
  rippleEnabled: boolean;
  onRippleEnabledChange: (enabled: boolean) => void;
  onDetectBeats?: () => void;
  onAutoCaptions?: () => void;
  autoCaptioning?: boolean;
}

type DragState =
  | { kind: 'clip'; mode: 'move' | 'left' | 'right'; id: string; startClientX: number; orig: { start: number; duration: number; trimStart: number; trimEnd: number }; group: { id: string; start: number }[] }
  | { kind: 'text'; mode: 'move' | 'left' | 'right'; id: string; startClientX: number; orig: { start: number; duration: number } }
  | { kind: 'fade'; id: string; edge: 'in' | 'out'; field: 'volume' | 'visual'; startClientX: number; orig: number; duration: number }
  | { kind: 'marquee'; trackId: string; laneLeft: number; fromX: number; toX: number }
  | { kind: 'ruler' }
  | null;

type DropHint = { trackId: string; time: number; snapped: boolean };

const formatTick = (s: number): string =>
  `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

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

const TRACK_ICONS = { video: FilmIcon, audio: MusicIcon, text: TypeIcon } as const;
const TrackIcon = ({ kind }: { kind: 'video' | 'audio' | 'text' }) => {
  const Icon = TRACK_ICONS[kind];
  return <Icon size={13} strokeWidth={2.2} aria-hidden="true" />;
};

const TRANSITION_CYCLE: Clip['transitionIn'][] = ['none', 'crossfade', 'fade', 'slide', 'wipe-left', 'push-up', 'dissolve', 'zoom-in'];
const TRANSITION_LABEL: Record<Clip['transitionIn'], string> = {
  none: 'None', crossfade: 'Crossfade', fade: 'Dip to Black', slide: 'Slide',
  'wipe-left': 'Wipe', 'push-up': 'Push', dissolve: 'Dissolve', 'zoom-in': 'Zoom',
};

/* Workspace layout persistence. The CSS var lives on <html> so .workspace and
   .timeline pick it up without touching App.tsx. */
const TIMELINE_VAR = '--timeline-h';
const TIMELINE_KEY = 'clipforge-layout-timeline-height';
const TIMELINE_DEFAULT = 240;
const TIMELINE_MIN = 160;
const TIMELINE_MAX = 560;

const readStoredSize = (key: string, min: number, max: number, fallback: number): number => {
  try {
    const raw = Number(localStorage.getItem(key));
    return Number.isFinite(raw) && raw >= min && raw <= max ? raw : fallback;
  } catch {
    return fallback;
  }
};

const persistSize = (key: string, value: number) => {
  try { localStorage.setItem(key, String(value)); } catch { /* storage unavailable */ }
};

export default function Timeline({
  clips,
  texts,
  assetKindById,
  waveforms,
  thumbs,
  duration,
  currentTime,
  playing,
  pxPerSec,
  onPxPerSecChange,
  selection,
  selectedIds,
  onSelect,
  onSeek,
  onPatchClip,
  onPatchText,
  onDropAsset,
  snapEnabled,
  onSnapEnabledChange,
  markers,
  onAddMarker,
  onRemoveMarker,
  inPoint,
  outPoint,
  onSetInPoint,
  onSetOutPoint,
  onClearRange,
  trackSettings,
  onTrackSettingsChange,
  rippleEnabled,
  onRippleEnabledChange,
  onDetectBeats,
  onAutoCaptions,
  autoCaptioning,
}: Props) {
  const dragRef = useRef<DragState>(null);
  const snapCandidateRef = useRef<number | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const userScrolledRef = useRef(false);
  const [dropTrackId, setDropTrackId] = useState<string | null>(null);
  const [dropHint, setDropHint] = useState<DropHint | null>(null);
  const [snapAt, setSnapAt] = useState<number | null>(null);
  const [marquee, setMarquee] = useState<{ trackId: string; from: number; to: number } | null>(null);

  const [timelineHeight, setTimelineHeight] = useState(() => readStoredSize(TIMELINE_KEY, TIMELINE_MIN, TIMELINE_MAX, TIMELINE_DEFAULT));
  const resizeRef = useRef<{ startY: number; startHeight: number } | null>(null);
  useEffect(() => {
    document.documentElement.style.setProperty(TIMELINE_VAR, `${timelineHeight}px`);
  }, [timelineHeight]);

  // Auto-scroll the playhead into view during playback — until the user
  // scrolls manually, which disables it until the next play().
  useEffect(() => {
    if (!playing) { userScrolledRef.current = false; return; }
    const el = scrollRef.current;
    if (!el || userScrolledRef.current) return;
    const x = 56 + currentTime * pxPerSec;
    const visibleStart = el.scrollLeft;
    const visibleEnd = el.scrollLeft + el.clientWidth;
    if (x < visibleStart + 12) el.scrollLeft = Math.max(0, x - 72);
    else if (x > visibleEnd - 12) el.scrollLeft = x + 72 - el.clientWidth;
  }, [currentTime, playing, pxPerSec]);

  const totalSeconds = Math.max(duration + 30, 60);
  const totalWidth = totalSeconds * pxPerSec;

  const tickStep = useMemo(() => {
    const steps = [0.25, 0.5, 1, 2, 5, 10, 15, 30, 60];
    return steps.find((s) => s * pxPerSec >= 64) ?? 60;
  }, [pxPerSec]);

  const ticks = useMemo(() => {
    const out: { left: number; label: string; major: boolean }[] = [];
    for (let t = 0; t <= totalSeconds; t += tickStep) {
      const idx = Math.round(t / tickStep);
      out.push({ left: t * pxPerSec, label: formatTick(t), major: idx % 4 === 0 });
    }
    return out;
  }, [totalSeconds, tickStep, pxPerSec]);

  const clipsInLane = (trackId: string) => clips.filter((c) => c.trackId === trackId);

  /** Snap `time` to the nearest edge and remember the target (for the snap line). */
  const snapTime = (time: number, threshold = 0.15) => {
    const clamped = clamp(time, 0, totalSeconds);
    snapCandidateRef.current = null;
    if (!snapEnabled) return clamped;
    const candidates = [0, currentTime, ...markers.map((marker) => marker.time)];
    for (const clip of clips) candidates.push(clip.start, clip.start + clip.duration);
    for (const text of texts) candidates.push(text.start, text.start + text.duration);
    const nearest = candidates.reduce<{ time: number; distance: number } | null>((best, candidate) => {
      const distance = Math.abs(candidate - clamped);
      return !best || distance < best.distance ? { time: candidate, distance } : best;
    }, null);
    if (nearest && nearest.distance <= threshold) {
      snapCandidateRef.current = nearest.time;
      return nearest.time;
    }
    return clamped;
  };

  const startDrag = (
    e: ReactPointerEvent<HTMLElement>,
    state: NonNullable<DragState>,
  ) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = state;
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;

    if (drag.kind === 'ruler') {
      const lane = (e.currentTarget.closest('.timeline-inner') as HTMLElement | null);
      if (!lane) return;
      const rect = lane.getBoundingClientRect();
      onSeek(snapTime((e.clientX - rect.left - 56) / pxPerSec));
      return;
    }

    if (drag.kind === 'marquee') {
      const x = clamp(e.clientX - drag.laneLeft, 0, totalWidth);
      drag.toX = x;
      setMarquee({ trackId: drag.trackId, from: drag.fromX, to: x });
      return;
    }

    if (drag.kind === 'fade') {
      const ds = (e.clientX - drag.startClientX) / pxPerSec;
      const next = clamp(drag.edge === 'in' ? drag.orig + ds : drag.orig - ds, 0, drag.duration);
      if (drag.field === 'volume') onPatchClip(drag.id, drag.edge === 'in' ? { volumeFadeIn: next } : { volumeFadeOut: next });
      else onPatchClip(drag.id, drag.edge === 'in' ? { fadeIn: next } : { fadeOut: next });
      return;
    }

    const dx = (e.clientX - drag.startClientX) / pxPerSec;

    if (drag.kind === 'clip') {
      const currentClip = clips.find((clip) => clip.id === drag.id);
      if (currentClip && trackSettings[currentClip.trackId]?.locked) return;
      const o = drag.orig;
      if (drag.mode === 'move') {
        let newStart = snapTime(o.start + dx);
        let snapTo = snapCandidateRef.current;
        // vertical track change: find the lane under the pointer
        const lane = document.elementFromPoint(e.clientX, e.clientY)?.closest('.track-lane') as HTMLElement | null;
        const targetTrackId = lane?.dataset.trackId ?? null;
        if (targetTrackId) {
          const clip = clips.find((c) => c.id === drag.id);
          const assetKind = clip ? assetKindById[clip.assetId] : undefined;
          const track = TRACKS.find((tr) => tr.id === targetTrackId);
          const compatible =
            track != null && assetKind != null &&
            (assetKind === 'audio' ? track.kind === 'audio' : track.kind === 'video');
          setDropTrackId(compatible ? targetTrackId : null);
          if (compatible && track && (clip?.trackId ?? '') !== targetTrackId && !trackSettings[targetTrackId]?.locked) {
            onPatchClip(drag.id, { trackId: targetTrackId });
          }
        } else {
          setDropTrackId(null);
        }
        // snap to other clips' edges on the same track
        const others = clips.filter((c) => c.id !== drag.id && c.trackId === (clips.find((x) => x.id === drag.id)?.trackId));
        for (const o2 of others) {
          if (Math.abs(newStart - o2.start) < 0.15) { newStart = o2.start; snapTo = o2.start; }
          if (Math.abs(newStart - (o2.start + o2.duration)) < 0.15) { newStart = o2.start + o2.duration; snapTo = o2.start + o2.duration; }
        }
        setSnapAt(snapTo);
        if (drag.group.length > 1) {
          const delta = newStart - o.start;
          for (const member of drag.group) {
            if (member.id === drag.id) continue;
            const memberClip = clips.find((c) => c.id === member.id);
            if (memberClip && trackSettings[memberClip.trackId]?.locked) continue;
            onPatchClip(member.id, { start: Math.max(0, member.start + delta) });
          }
        }
        onPatchClip(drag.id, { start: newStart });
      } else if (drag.mode === 'left') {
        const newStart = snapTime(clamp(o.start + dx, 0, o.start + o.duration - 0.1));
        setSnapAt(snapCandidateRef.current);
        const d = newStart - o.start;
        onPatchClip(drag.id, { start: newStart, duration: o.duration - d, trimStart: o.trimStart + d });
      } else {
        const maxDur = o.duration + o.trimEnd;
        const next = clamp(snapTime(o.duration + dx), 0.1, maxDur);
        setSnapAt(snapCandidateRef.current);
        onPatchClip(drag.id, { duration: next });
      }
      return;
    }

    // text overlay drag
    const o = drag.orig;
    if (drag.mode === 'move') {
      const next = snapTime(o.start + dx);
      setSnapAt(snapCandidateRef.current);
      onPatchText(drag.id, { start: next });
    } else if (drag.mode === 'left') {
      const newStart = snapTime(clamp(o.start + dx, 0, o.start + o.duration - 0.1));
      setSnapAt(snapCandidateRef.current);
      const d = newStart - o.start;
      onPatchText(drag.id, { start: newStart, duration: o.duration - d });
    } else {
      const next = clamp(snapTime(o.duration + dx), 0.1, totalSeconds);
      setSnapAt(snapCandidateRef.current);
      onPatchText(drag.id, { duration: next });
    }
  };

  const endDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag) {
      if (drag.kind === 'marquee') {
        const from = Math.min(drag.fromX, drag.toX) / pxPerSec;
        const to = Math.max(drag.fromX, drag.toX) / pxPerSec;
        // Clear first, then shift-add each hit so selectedIds accumulates.
        onSelect(null);
        for (const id of marqueeClipIds(clips, { trackId: drag.trackId, from, to })) onSelect({ type: 'clip', id }, true);
        setMarquee(null);
      }
      setDropTrackId(null);
      setSnapAt(null);
      dragRef.current = null;
      try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    }
  };

  const onFadeKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>, clip: Clip, edge: 'in' | 'out', field: 'volume' | 'visual') => {
    const current = field === 'volume'
      ? (edge === 'in' ? clip.volumeFadeIn : clip.volumeFadeOut)
      : (edge === 'in' ? clip.fadeIn : clip.fadeOut);
    const patch = (value: number) => {
      if (field === 'volume') onPatchClip(clip.id, edge === 'in' ? { volumeFadeIn: value } : { volumeFadeOut: value });
      else onPatchClip(clip.id, edge === 'in' ? { fadeIn: value } : { fadeOut: value });
    };
    if (e.key === 'Home') {
      e.preventDefault();
      patch(0);
      return;
    }
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    const step = (e.shiftKey ? 0.5 : 0.1) * dir * (edge === 'in' ? 1 : -1);
    patch(clamp(current + step, 0, clip.duration));
  };

  /** Pack a track's clips left so there are no holes between them. */
  const closeGaps = (trackId: string) => {
    for (const { id, start } of packedStarts(clips.filter((c) => c.trackId === trackId))) {
      const clip = clips.find((c) => c.id === id);
      if (clip && Math.abs(clip.start - start) > 0.001) onPatchClip(id, { start });
    }
  };

  const renderClip = (clip: Clip) => {
    const assetKind = assetKindById[clip.assetId];
    const kind = assetKind ?? 'video';
    const selected = selectedIds.includes(clip.id);
    const clipWidth = Math.max(24, clip.duration * pxPerSec);
    const audioCapable = (kind === 'audio' || kind === 'video') && !clip.isAdjustment;
    const visualCapable = kind === 'video' || kind === 'image';
    const fadeInPct = clip.duration > 0 ? clamp(clip.volumeFadeIn / clip.duration, 0, 1) * 100 : 0;
    const fadeOutPct = clip.duration > 0 ? clamp(clip.volumeFadeOut / clip.duration, 0, 1) * 100 : 0;
    const visualInPct = clip.duration > 0 ? clamp(clip.fadeIn / clip.duration, 0, 1) * 100 : 0;
    const visualOutPct = clip.duration > 0 ? clamp(clip.fadeOut / clip.duration, 0, 1) * 100 : 0;
    const group = selectedIds.length > 1 && selectedIds.includes(clip.id)
      ? clips.filter((c) => selectedIds.includes(c.id)).map((c) => ({ id: c.id, start: c.start }))
      : [];
    return (
      <div
        key={clip.id}
        className={`clip kind-${kind}${selected ? ' selected' : ''}`}
        style={{ left: clip.start * pxPerSec, width: clipWidth }}
        title={`${clip.name} · ${clip.duration.toFixed(2)}s`}
        tabIndex={0}
        role="option"
        aria-selected={selected}
        aria-label={`${clip.name} clip, ${clip.duration.toFixed(2)} seconds`}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
          e.preventDefault();
          onSelect({ type: 'clip', id: clip.id }, e.shiftKey);
        }}
        onPointerDown={(e) => {
          onSelect({ type: 'clip', id: clip.id }, e.shiftKey);
          const mode = (e.target as HTMLElement).dataset.trim as 'left' | 'right' | undefined;
          startDrag(e, { kind: 'clip', mode: mode ?? 'move', id: clip.id, startClientX: e.clientX, orig: { start: clip.start, duration: clip.duration, trimStart: clip.trimStart, trimEnd: clip.trimEnd }, group });
        }}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
      >
        {thumbs[clip.assetId] && <span className="clip-thumb" style={{ backgroundImage: `url(${thumbs[clip.assetId]})` }} aria-hidden="true" />}
        <div className="trim left" data-trim="left" />
        <span className="clip-name">{clip.name}</span>
        {(kind === 'audio' || kind === 'video') && waveforms[clip.assetId] && (
          <span className="waveform" aria-hidden="true">
            {waveforms[clip.assetId].map((p, i) => (
              <span key={i} className="wave-bar" style={{ height: `${Math.max(2, p * 100)}%` }} />
            ))}
          </span>
        )}
        {audioCapable && clipWidth > 48 && (
          <>
            {fadeInPct > 0 && <span className="clip-fade left" style={{ width: `${fadeInPct}%` }} aria-hidden="true" />}
            {fadeOutPct > 0 && <span className="clip-fade right" style={{ width: `${fadeOutPct}%` }} aria-hidden="true" />}
            <button
              type="button"
              className="fade-handle in"
              style={{ left: `${fadeInPct}%` }}
              title={`Audio fade in ${clip.volumeFadeIn.toFixed(1)}s — drag or use arrow keys`}
              aria-label={`Audio fade in ${clip.volumeFadeIn.toFixed(1)} seconds`}
              onPointerDown={(e) => {
                e.stopPropagation();
                startDrag(e, { kind: 'fade', id: clip.id, edge: 'in', field: 'volume', startClientX: e.clientX, orig: clip.volumeFadeIn, duration: clip.duration });
              }}
              onKeyDown={(e) => onFadeKeyDown(e, clip, 'in', 'volume')}
            />
            <button
              type="button"
              className="fade-handle out"
              style={{ left: `${100 - fadeOutPct}%` }}
              title={`Audio fade out ${clip.volumeFadeOut.toFixed(1)}s — drag or use arrow keys`}
              aria-label={`Audio fade out ${clip.volumeFadeOut.toFixed(1)} seconds`}
              onPointerDown={(e) => {
                e.stopPropagation();
                startDrag(e, { kind: 'fade', id: clip.id, edge: 'out', field: 'volume', startClientX: e.clientX, orig: clip.volumeFadeOut, duration: clip.duration });
              }}
              onKeyDown={(e) => onFadeKeyDown(e, clip, 'out', 'volume')}
            />
          </>
        )}
        {visualCapable && clipWidth > 48 && (
          <>
            {visualInPct > 0 && <span className="clip-fade visual left" style={{ width: `${visualInPct}%` }} aria-hidden="true" />}
            {visualOutPct > 0 && <span className="clip-fade visual right" style={{ width: `${visualOutPct}%` }} aria-hidden="true" />}
            <button
              type="button"
              className="fade-handle visual in"
              style={{ left: `${visualInPct}%` }}
              title={`Visual fade in ${clip.fadeIn.toFixed(1)}s — drag or use arrow keys`}
              aria-label={`Visual fade in ${clip.fadeIn.toFixed(1)} seconds`}
              onPointerDown={(e) => {
                e.stopPropagation();
                startDrag(e, { kind: 'fade', id: clip.id, edge: 'in', field: 'visual', startClientX: e.clientX, orig: clip.fadeIn, duration: clip.duration });
              }}
              onKeyDown={(e) => onFadeKeyDown(e, clip, 'in', 'visual')}
            />
            <button
              type="button"
              className="fade-handle visual out"
              style={{ left: `${100 - visualOutPct}%` }}
              title={`Visual fade out ${clip.fadeOut.toFixed(1)}s — drag or use arrow keys`}
              aria-label={`Visual fade out ${clip.fadeOut.toFixed(1)} seconds`}
              onPointerDown={(e) => {
                e.stopPropagation();
                startDrag(e, { kind: 'fade', id: clip.id, edge: 'out', field: 'visual', startClientX: e.clientX, orig: clip.fadeOut, duration: clip.duration });
              }}
              onKeyDown={(e) => onFadeKeyDown(e, clip, 'out', 'visual')}
            />
          </>
        )}
        <span className="clip-meta">{clip.duration.toFixed(1)}s · {clip.speed.toFixed(2)}× {clip.muted ? '· muted' : ''}{clip.reversed ? ' · rev' : ''}{clip.isAdjustment ? ' · adj' : ''}</span>
        {(clip.keyframes?.volume?.length || clip.keyframes?.opacity?.length) ? <span className="keyframe-dots" aria-label="Has keyframes">◆</span> : null}
        <div className="trim right" data-trim="right" />
      </div>
    );
  };

  const renderText = (text: TextOverlay) => {
    const selected = selection?.type === 'text' && selection.id === text.id;
    return (
      <div
        key={text.id}
        className={`clip kind-text${selected ? ' selected' : ''}`}
        style={{ left: text.start * pxPerSec, width: Math.max(24, text.duration * pxPerSec) }}
        title={`Text: ${text.text}`}
        tabIndex={0}
        role="option"
        aria-selected={selected}
        aria-label={`Text overlay: ${text.text}`}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
          e.preventDefault();
          onSelect({ type: 'text', id: text.id });
        }}
        onPointerDown={(e) => {
          onSelect({ type: 'text', id: text.id });
          const mode = (e.target as HTMLElement).dataset.trim as 'left' | 'right' | undefined;
          startDrag(e, { kind: 'text', mode: mode ?? 'move', id: text.id, startClientX: e.clientX, orig: { start: text.start, duration: text.duration } });
        }}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
      >
        <div className="trim left" data-trim="left" />
        <span className="clip-name">T · {text.text}</span>
        <div className="trim right" data-trim="right" />
      </div>
    );
  };

  const cycleTransition = (clip: Clip) => {
    const idx = TRANSITION_CYCLE.indexOf(clip.transitionIn);
    onPatchClip(clip.id, { transitionIn: TRANSITION_CYCLE[(idx + 1) % TRANSITION_CYCLE.length] });
  };

  // Honest activity level (clip volume × fades at the playhead), not real metering.
  const audioLevel = useMemo(() => {
    if (!playing) return 0;
    let level = 0;
    for (const c of clips) {
      if (currentTime < c.start || currentTime >= c.start + c.duration) continue;
      if (c.muted || trackSettings[c.trackId]?.muted) continue;
      const elapsed = currentTime - c.start;
      const remaining = c.duration - elapsed;
      let v = c.volume;
      if (c.volumeFadeIn > 0) v *= Math.min(1, Math.max(0, elapsed / c.volumeFadeIn));
      if (c.volumeFadeOut > 0) v *= Math.min(1, Math.max(0, remaining / c.volumeFadeOut));
      level = Math.max(level, v);
    }
    return Math.round(level * 100);
  }, [playing, currentTime, clips, trackSettings]);

  const empty = clips.length === 0 && texts.length === 0;
  const snapLineAt = snapAt ?? (dropHint?.snapped ? dropHint.time : null);

  return (
    <section className="timeline" aria-label="Timeline">
      <div
        className="panel-resize timeline-resize"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize timeline"
        aria-valuemin={TIMELINE_MIN}
        aria-valuemax={TIMELINE_MAX}
        aria-valuenow={Math.round(timelineHeight)}
        tabIndex={0}
        title="Drag to resize the timeline · double-click to reset"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          resizeRef.current = { startY: e.clientY, startHeight: timelineHeight };
        }}
        onPointerMove={(e) => {
          const r = resizeRef.current;
          if (!r) return;
          setTimelineHeight(clamp(r.startHeight - (e.clientY - r.startY), TIMELINE_MIN, TIMELINE_MAX));
        }}
        onPointerUp={(e) => {
          const r = resizeRef.current;
          if (!r) return;
          resizeRef.current = null;
          const value = clamp(r.startHeight - (e.clientY - r.startY), TIMELINE_MIN, TIMELINE_MAX);
          setTimelineHeight(value);
          persistSize(TIMELINE_KEY, value);
          try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* already released */ }
        }}
        onPointerCancel={() => { resizeRef.current = null; }}
        onDoubleClick={() => { setTimelineHeight(TIMELINE_DEFAULT); persistSize(TIMELINE_KEY, TIMELINE_DEFAULT); }}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 48 : 16;
          let next: number | null = null;
          if (e.key === 'ArrowUp') next = timelineHeight + step;
          else if (e.key === 'ArrowDown') next = timelineHeight - step;
          else if (e.key === 'Home') next = TIMELINE_DEFAULT;
          if (next === null) return;
          e.preventDefault();
          const value = clamp(next, TIMELINE_MIN, TIMELINE_MAX);
          setTimelineHeight(value);
          persistSize(TIMELINE_KEY, value);
        }}
      />
      <div className="timeline-head">
        <div className="timeline-title">Timeline</div>
        <div className="timeline-tools">
          <button className={`timeline-tool${snapEnabled ? ' active' : ''}`} onClick={() => onSnapEnabledChange(!snapEnabled)} aria-pressed={snapEnabled} title="Toggle magnetic snapping">
            Snap
          </button>
          <button className={`timeline-tool${rippleEnabled ? ' active' : ''}`} onClick={() => onRippleEnabledChange(!rippleEnabled)} aria-pressed={rippleEnabled} title="Toggle ripple editing">
            Ripple
          </button>
          <button className="timeline-tool" onClick={onAddMarker} title="Add marker at playhead">Marker</button>
          {onDetectBeats && <button className="timeline-tool" onClick={onDetectBeats} title="Detect music beats and add markers (analyzes the first audio clip)">Beats</button>}
          {onAutoCaptions && <button className="timeline-tool" onClick={onAutoCaptions} disabled={autoCaptioning} title="Transcribe the first audio-capable clip into captions, fully local (Whisper, ~44 MB one-time download)">{autoCaptioning ? 'Transcribing…' : 'Captions'}</button>}
          <button className="timeline-tool" onClick={onSetInPoint} title="Set in point at playhead">I</button>
          <button className="timeline-tool" onClick={onSetOutPoint} title="Set out point at playhead">O</button>
          {(inPoint !== null || outPoint !== null) && <button className="timeline-tool" onClick={onClearRange} title="Clear in and out points">Clear range</button>}
        </div>
        {playing && (
          <div
            className={`audio-activity playing${audioLevel === 0 ? ' silent' : ''}`}
            style={{ '--level': audioLevel } as CSSProperties}
            role="img"
            aria-label="Audio activity indicator, estimated from clip volume and fades"
            title="Audio activity (estimated from clip volume and fades — not a live meter)"
          >
            {[0, 1, 2, 3, 4].map((i) => <span key={i} aria-hidden="true" />)}
          </div>
        )}
        <div className="zoom">
          <span aria-hidden="true">−</span>
          <input
            type="range" min={10} max={140} step={1} value={pxPerSec}
            onChange={(e) => onPxPerSecChange(Number(e.target.value))}
            aria-label="Timeline zoom"
          />
          <span aria-hidden="true">+</span>
        </div>
        <output className="timeline-timecode" aria-label="Current playhead time">{formatTick(currentTime)}</output>
      </div>
      <div
        className="timeline-scroll"
        ref={scrollRef}
        onWheel={() => { userScrolledRef.current = true; }}
      >
        <div className="timeline-inner" style={{ width: totalWidth + 56 }}>
          <div
            className="ruler"
            style={{ width: totalWidth + 56 }}
            onPointerDown={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              onSeek(snapTime((e.clientX - rect.left - 56) / pxPerSec));
              startDrag(e, { kind: 'ruler' });
            }}
            onPointerMove={handlePointerMove}
            onPointerUp={endDrag}
            role="slider"
            aria-label="Seek"
            aria-valuemin={0}
            aria-valuemax={Math.round(totalSeconds)}
            aria-valuenow={Math.round(currentTime)}
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') onSeek(clamp(currentTime - 1, 0, totalSeconds));
              if (e.key === 'ArrowRight') onSeek(clamp(currentTime + 1, 0, totalSeconds));
            }}
          >
            {ticks.map((tick, i) => (
              <div key={i} className={`tick${tick.major ? ' major' : ''}`} style={{ left: tick.left + 56 }}>
                {tick.label}
              </div>
            ))}
            {markers.map((marker) => (
              <button
                key={marker.id}
                className="timeline-marker"
                style={{ left: marker.time * pxPerSec + 56 }}
                title={`${marker.label} · ${formatTick(marker.time)}. Click to remove.`}
                onClick={(e) => { e.stopPropagation(); onRemoveMarker(marker.id); }}
                aria-label={`Remove marker ${marker.label}`}
              >
                <span>{marker.label}</span>
              </button>
            ))}
            {inPoint !== null && <div className="range-marker in" style={{ left: 56 + inPoint * pxPerSec }} aria-label="In point" />}
            {outPoint !== null && <div className="range-marker out" style={{ left: 56 + outPoint * pxPerSec }} aria-label="Out point" />}
          </div>

          {TRACKS.map((track) => (
            <div className="track-row" key={track.id}>
              <div className="track-label" title={track.name}>
                <TrackIcon kind={track.kind} />
                <span>{track.name}</span>
                <div className="track-actions">
                  <button className={`track-action${trackSettings[track.id]?.locked ? ' active' : ''}`} onClick={() => onTrackSettingsChange({ ...trackSettings, [track.id]: { locked: !trackSettings[track.id]?.locked, muted: trackSettings[track.id]?.muted ?? false, hidden: trackSettings[track.id]?.hidden ?? false } })} aria-label={`Lock ${track.name}`}>L</button>
                  <button className={`track-action${trackSettings[track.id]?.muted ? ' active' : ''}`} onClick={() => onTrackSettingsChange({ ...trackSettings, [track.id]: { locked: trackSettings[track.id]?.locked ?? false, muted: !trackSettings[track.id]?.muted, hidden: trackSettings[track.id]?.hidden ?? false } })} aria-label={`Mute ${track.name}`}>M</button>
                  <button className={`track-action${trackSettings[track.id]?.hidden ? ' active' : ''}`} onClick={() => onTrackSettingsChange({ ...trackSettings, [track.id]: { locked: trackSettings[track.id]?.locked ?? false, muted: trackSettings[track.id]?.muted ?? false, hidden: !trackSettings[track.id]?.hidden } })} aria-label={`Hide ${track.name}`}>H</button>
                  <button className="track-action" onClick={() => closeGaps(track.id)} aria-label={`Close gaps on ${track.name}`} title="Close gaps on this track">G</button>
                </div>
              </div>
              <div
                className={`track-lane${dropTrackId === track.id ? ' drop-target' : ''}${trackSettings[track.id]?.hidden ? ' track-hidden' : ''}`}
                data-track-id={track.id}
                onPointerDown={(e) => {
                  if (e.button !== 0 || !e.shiftKey || (e.target as HTMLElement).closest('.clip, .transition-badge')) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  const rect = e.currentTarget.getBoundingClientRect();
                  const x = clamp(e.clientX - rect.left, 0, totalWidth);
                  dragRef.current = { kind: 'marquee', trackId: track.id, laneLeft: rect.left, fromX: x, toX: x };
                  setMarquee({ trackId: track.id, from: x, to: x });
                }}
                onPointerMove={handlePointerMove}
                onPointerUp={endDrag}
                onPointerCancel={() => { dragRef.current = null; setMarquee(null); }}
                onDragOver={(e) => {
                  const assetId = e.dataTransfer.types.includes('application/x-clipforge-asset');
                  if (!assetId) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'copy';
                  setDropTrackId(track.id);
                  const rect = e.currentTarget.getBoundingClientRect();
                  const raw = clamp((e.clientX - rect.left) / pxPerSec, 0, totalSeconds);
                  const snapped = snapTime(raw);
                  const isSnapped = snapEnabled && Math.abs(snapped - raw) > 0.01;
                  const time = isSnapped ? snapped : raw;
                  setDropHint((prev) => (prev && prev.trackId === track.id && Math.abs(prev.time - time) < 0.001 && prev.snapped === isSnapped
                    ? prev
                    : { trackId: track.id, time, snapped: isSnapped }));
                }}
                onDragLeave={(e) => {
                  if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                  setDropHint((hint) => (hint?.trackId === track.id ? null : hint));
                  setDropTrackId((id) => (id === track.id ? null : id));
                }}
                onDrop={(e: ReactDragEvent<HTMLDivElement>) => {
                  e.preventDefault();
                  setDropTrackId(null);
                  setDropHint(null);
                  const assetId = e.dataTransfer.getData('application/x-clipforge-asset');
                  if (!assetId) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const raw = clamp((e.clientX - rect.left) / pxPerSec, 0, totalSeconds);
                  onDropAsset(assetId, track.id, snapTime(raw));
                }}
              >
                {dropHint?.trackId === track.id && (
                  <div className={`drop-ghost${dropHint.snapped ? ' snapped' : ''}`} style={{ left: dropHint.time * pxPerSec }} aria-hidden="true">
                    <span>{dropHint.snapped ? 'snap' : 'drop'}</span>
                  </div>
                )}
                {marquee?.trackId === track.id && (
                  <div className="marquee" style={{ left: Math.min(marquee.from, marquee.to), width: Math.abs(marquee.to - marquee.from) }} aria-hidden="true" />
                )}
                {track.kind === 'text'
                  ? texts.map(renderText)
                  : (
                    <>
                      {clipsInLane(track.id).map(renderClip)}
                      {clipsInLane(track.id)
                        .filter((clip) => assetKindById[clip.assetId] !== 'audio' && (clip.transitionIn !== 'none' || selectedIds.includes(clip.id)))
                        .map((clip) => (
                          <button
                            key={`transition-${clip.id}`}
                            type="button"
                            className={`transition-badge${clip.transitionIn === 'none' ? ' empty' : ''}`}
                            style={{ left: Math.max(4, clip.start * pxPerSec) }}
                            onClick={(e) => { e.stopPropagation(); cycleTransition(clip); }}
                            title={`Transition in: ${TRANSITION_LABEL[clip.transitionIn]} — click to cycle`}
                            aria-label={`Transition into ${clip.name}: ${TRANSITION_LABEL[clip.transitionIn]}. Activate to cycle.`}
                          >
                            {clip.transitionIn === 'none' ? '+' : TRANSITION_LABEL[clip.transitionIn]}
                          </button>
                        ))}
                    </>
                  )}
              </div>
            </div>
          ))}

          {empty && <div className="timeline-empty">Add media from the left panel to start your timeline.</div>}
          {snapLineAt !== null && <div className="snap-line" style={{ left: 56 + snapLineAt * pxPerSec }} aria-hidden="true" />}
          <div className="playhead" style={{ left: 56 + currentTime * pxPerSec }} />
        </div>
      </div>
    </section>
  );
}
