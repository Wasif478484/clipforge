import { act, renderHook } from '@testing-library/react';
import { useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { useEditorActions } from '../hooks/useEditorActions';
import { hydrateClip } from '../lib/render';
import type { EditorSnapshot } from '../lib/editorSession';
import type { Aspect, Caption, Clip, MediaAsset, Selection, TextOverlay, TimelineMarker, TrackSettingsMap } from '../types';

const clip = (over: Partial<Clip> = {}): Clip =>
  hydrateClip({ id: 'c1', assetId: 'a1', name: 'clip', start: 0, duration: 10, ...over });

const asset = (over: Partial<MediaAsset> = {}): MediaAsset =>
  ({ id: 'a1', name: 'media', kind: 'video', url: 'blob:x', duration: 100, ...over });

/** Drive the actions hook with real clip/selection state, like App does. */
function renderActions(initial: { clips: Clip[]; assets?: MediaAsset[] }) {
  const assets = initial.assets ?? [];
  const showToast = vi.fn();
  const disconnectClipGain = vi.fn();
  const hook = renderHook(() => {
    const [clips, setClips] = useState<Clip[]>(initial.clips);
    const [texts, setTexts] = useState<TextOverlay[]>([]);
    const [selection, setSelection] = useState<Selection>(initial.clips[0] ? { type: 'clip', id: initial.clips[0].id } : null);
    const [projectName, setProjectName] = useState('Untitled project');
    const [, setAspect] = useState<Aspect>('16:9');
    const [captions, setCaptions] = useState<Caption[]>([]);
    const [, setMarkers] = useState<TimelineMarker[]>([]);
    const [, setInPoint] = useState<number | null>(null);
    const [, setOutPoint] = useState<number | null>(null);
    const [trackSettings] = useState<TrackSettingsMap>({});
    const [currentTime, setCurrentTime] = useState(0);
    const stateRef = useRef<EditorSnapshot>({ assets, clips, texts, duration: 0, trackSettings });
    stateRef.current = { assets, clips, texts, duration: 0, trackSettings };
    const currentTimeRef = useRef(0);
    const actions = useEditorActions({
      assets, clips, texts, selection, captions, trackSettings,
      rippleEnabled: false, currentTime, projectName,
      stateRef, currentTimeRef,
      setClips, setTexts, setSelection, setProjectName, setAspect, setCaptions, setMarkers,
      setInPoint, setOutPoint, setCurrentTime, disconnectClipGain, showToast, setMode: vi.fn(),
    });
    return { clips, selection, actions, currentTimeRef, setCurrentTime };
  });
  return { ...hook, showToast, disconnectClipGain };
}

describe('useEditorActions speed changes', () => {
  it('retimes the clip so the same source span plays at the new speed', () => {
    const { result } = renderActions({ clips: [clip({ duration: 10 })], assets: [asset({ duration: 100 })] });
    act(() => result.current.actions.handleSpeedChange('c1', 2));
    expect(result.current.clips[0].speed).toBe(2);
    expect(result.current.clips[0].duration).toBe(5);
    act(() => result.current.actions.handleSpeedChange('c1', 0.5));
    expect(result.current.clips[0].duration).toBe(20); // 5s timeline × 2x = 10s source, / 0.5x
  });

  it('never extends a clip past the remaining source media', () => {
    // 12s asset trimmed 5s in leaves 7s of source; slowing to 0.5x would need 20s.
    const { result } = renderActions({ clips: [clip({ duration: 10, trimStart: 5 })], assets: [asset({ duration: 12 })] });
    act(() => result.current.actions.handleSpeedChange('c1', 0.5));
    expect(result.current.clips[0].duration).toBe(14); // 7s source / 0.5x
  });

  it('does not clamp image clips to a source duration', () => {
    const { result } = renderActions({ clips: [clip({ duration: 10 })], assets: [asset({ kind: 'image', duration: 3 })] });
    act(() => result.current.actions.handleSpeedChange('c1', 0.5));
    expect(result.current.clips[0].duration).toBe(20);
  });

  it('keeps a minimum timeline length', () => {
    const { result } = renderActions({ clips: [clip({ duration: 0.2 })], assets: [asset({ duration: 100 })] });
    act(() => result.current.actions.handleSpeedChange('c1', 8));
    expect(result.current.clips[0].duration).toBe(0.1);
  });

  it('ignores unknown clip ids', () => {
    const { result } = renderActions({ clips: [clip({ duration: 10 })] });
    act(() => result.current.actions.handleSpeedChange('missing', 2));
    expect(result.current.clips[0].duration).toBe(10);
    expect(result.current.clips[0].speed).toBe(1);
  });
});

describe('useEditorActions splitting', () => {
  it('splits at the playhead, keeping source continuity for the right half', () => {
    const { result } = renderActions({ clips: [clip({ start: 2, duration: 10, speed: 2, trimStart: 1 })] });
    act(() => {
      result.current.currentTimeRef.current = 6;
      result.current.actions.handleSplit();
    });
    expect(result.current.clips).toHaveLength(2);
    const [left, right] = result.current.clips;
    expect(left.duration).toBe(4);
    expect(right.start).toBe(6);
    expect(right.duration).toBe(6);
    expect(right.trimStart).toBe(1 + 4 * 2); // source consumed by the left half
    expect(result.current.selection).toEqual({ type: 'clip', id: right.id });
  });

  it('refuses to split at or past the clip edges', () => {
    const { result } = renderActions({ clips: [clip({ start: 2, duration: 10 })] });
    act(() => {
      result.current.currentTimeRef.current = 2.005;
      result.current.actions.handleSplit();
    });
    expect(result.current.clips).toHaveLength(1);
    act(() => {
      result.current.currentTimeRef.current = 12;
      result.current.actions.handleSplit();
    });
    expect(result.current.clips).toHaveLength(1);
  });

  it('does nothing when nothing is selected', () => {
    const { result } = renderActions({ clips: [] });
    act(() => {
      result.current.currentTimeRef.current = 1;
      result.current.actions.handleSplit();
    });
    expect(result.current.clips).toEqual([]);
  });

  it('exposes canSplit only while the playhead is inside the selected clip', () => {
    const { result } = renderActions({ clips: [clip({ start: 2, duration: 10 })] });
    expect(result.current.actions.canSplit).toBe(false); // playhead at 0
    act(() => result.current.setCurrentTime(5));
    expect(result.current.actions.canSplit).toBe(true);
    act(() => result.current.setCurrentTime(12));
    expect(result.current.actions.canSplit).toBe(false);
  });
});

describe('useEditorActions deletion', () => {
  it('deletes the selected clip, disconnects its gain node and clears the selection', () => {
    const { result, disconnectClipGain } = renderActions({ clips: [clip({ id: 'c1' }), clip({ id: 'c2' })] });
    act(() => result.current.actions.handleDeleteSelection());
    expect(result.current.clips.map((c) => c.id)).toEqual(['c2']);
    expect(result.current.selection).toBeNull();
    expect(disconnectClipGain).toHaveBeenCalledWith('c1');
  });
});

describe('useEditorActions Phase C.5 regressions', () => {
  it('split grows the left half trimEnd so it cannot re-extend past the split', () => {
    const { result } = renderActions({ clips: [clip({ start: 0, duration: 10, speed: 2, trimStart: 1, trimEnd: 3 })] });
    act(() => {
      result.current.currentTimeRef.current = 4;
      result.current.actions.handleSplit();
    });
    const [left, right] = result.current.clips;
    expect(left.duration).toBe(4);
    expect(left.trimEnd).toBe(3 + 6 * 2); // right half's 12s of source is now the tail
    expect(right.trimEnd).toBe(3);        // right half keeps the original tail
    expect(right.trimStart).toBe(1 + 4 * 2);
  });

  it('ripples later clips when slowing down would overlap them', () => {
    const { result } = renderActions({
      clips: [clip({ id: 'c1', start: 0, duration: 10 }), clip({ id: 'c2', start: 10, duration: 5 })],
      assets: [asset({ duration: 100 })],
    });
    act(() => result.current.actions.handleSpeedChange('c1', 0.5)); // 10s -> 20s
    expect(result.current.clips.find((c) => c.id === 'c1')!.duration).toBe(20);
    expect(result.current.clips.find((c) => c.id === 'c2')!.start).toBe(20);
  });

  it('leaves later clips alone when slowing down still fits the gap', () => {
    const { result } = renderActions({
      clips: [clip({ id: 'c1', start: 0, duration: 10 }), clip({ id: 'c2', start: 40, duration: 5 })],
      assets: [asset({ duration: 100 })],
    });
    act(() => result.current.actions.handleSpeedChange('c1', 0.5));
    expect(result.current.clips.find((c) => c.id === 'c2')!.start).toBe(40);
  });
});
