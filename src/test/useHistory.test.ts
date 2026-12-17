import { act, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { useHistory } from '../hooks/useHistory';
import { hydrateClip } from '../lib/render';
import type { Aspect, Caption, Clip, TextOverlay, TimelineMarker, TrackSettingsMap } from '../types';

const makeClip = (over: Partial<Clip> = {}): Clip =>
  hydrateClip({ id: 'c1', assetId: 'a1', name: 'clip', start: 0, duration: 2, ...over });

/** The hook owns no state; drive it with real React state like App does. */
function renderHistory() {
  const showToast = vi.fn();
  const hook = renderHook(() => {
    const [projectName, setProjectName] = useState('Untitled project');
    const [aspect, setAspect] = useState<Aspect>('16:9');
    const [clips, setClips] = useState<Clip[]>([]);
    const [texts, setTexts] = useState<TextOverlay[]>([]);
    const [captions, setCaptions] = useState<Caption[]>([]);
    const [markers, setMarkers] = useState<TimelineMarker[]>([]);
    const [inPoint, setInPoint] = useState<number | null>(null);
    const [outPoint, setOutPoint] = useState<number | null>(null);
    const [trackSettings, setTrackSettings] = useState<TrackSettingsMap>({});
    const history = useHistory({
      projectName, aspect, clips, texts, captions, markers, inPoint, outPoint, trackSettings,
      setProjectName, setAspect, setClips, setTexts, setCaptions, setMarkers,
      setInPoint, setOutPoint, setTrackSettings, showToast,
    });
    return {
      projectName, setProjectName, aspect, setAspect, clips, setClips, texts, setTexts,
      captions, setCaptions, markers, setMarkers, inPoint, setInPoint, outPoint, setOutPoint,
      trackSettings, setTrackSettings, history,
    };
  });
  return { ...hook, showToast };
}

describe('useHistory', () => {
  it('seeds the present snapshot on mount so nothing is undoable yet', () => {
    const { result, showToast } = renderHistory();
    expect(result.current.history.hasSnapshot()).toBe(true);
    act(() => result.current.history.undo());
    act(() => result.current.history.redo());
    expect(result.current.clips).toEqual([]);
    expect(showToast).not.toHaveBeenCalled();
  });

  it('captures committed changes and walks back and forward through them', () => {
    const { result, showToast } = renderHistory();
    act(() => result.current.setClips([makeClip({ start: 1 })]));
    act(() => result.current.setClips([makeClip({ start: 2 })]));

    act(() => result.current.history.undo());
    expect(result.current.clips[0].start).toBe(1);
    expect(showToast).toHaveBeenLastCalledWith('Undo');
    act(() => result.current.history.undo());
    expect(result.current.clips).toEqual([]);

    act(() => result.current.history.redo());
    expect(result.current.clips[0].start).toBe(1);
    expect(showToast).toHaveBeenLastCalledWith('Redo');
    act(() => result.current.history.redo());
    expect(result.current.clips[0].start).toBe(2);

    // Stack ends are silent no-ops.
    const toastCalls = showToast.mock.calls.length;
    act(() => result.current.history.redo());
    expect(showToast).toHaveBeenCalledTimes(toastCalls);
  });

  it('drops the redo branch when a new edit happens after undo', () => {
    const { result } = renderHistory();
    act(() => result.current.setClips([makeClip({ start: 1 })]));
    act(() => result.current.setClips([makeClip({ start: 2 })]));
    act(() => result.current.history.undo());
    expect(result.current.clips[0].start).toBe(1);

    act(() => result.current.setClips([makeClip({ start: 5 })]));
    act(() => result.current.history.redo());
    expect(result.current.clips[0].start).toBe(5); // old redo branch is gone
    act(() => result.current.history.undo());
    expect(result.current.clips[0].start).toBe(1);
  });

  it('snapshots captions, markers, range points, track settings, name and aspect', () => {
    const { result } = renderHistory();
    act(() => {
      result.current.setProjectName('Edited');
      result.current.setAspect('9:16');
      result.current.setCaptions([{ id: 'cap', text: 'hi', start: 0, duration: 1 }]);
      result.current.setMarkers([{ id: 'm', time: 2, label: 'M1' }]);
      result.current.setInPoint(1);
      result.current.setOutPoint(3);
      result.current.setTrackSettings({ v1: { locked: true, muted: false, hidden: false } });
    });

    act(() => result.current.history.undo());
    expect(result.current.projectName).toBe('Untitled project');
    expect(result.current.aspect).toBe('16:9');
    expect(result.current.captions).toEqual([]);
    expect(result.current.markers).toEqual([]);
    expect(result.current.inPoint).toBeNull();
    expect(result.current.outPoint).toBeNull();
    expect(result.current.trackSettings).toEqual({});

    act(() => result.current.history.redo());
    expect(result.current.projectName).toBe('Edited');
    expect(result.current.aspect).toBe('9:16');
    expect(result.current.captions).toHaveLength(1);
    expect(result.current.markers).toHaveLength(1);
    expect(result.current.inPoint).toBe(1);
    expect(result.current.outPoint).toBe(3);
    expect(result.current.trackSettings.v1?.locked).toBe(true);
  });

  it('rehydrates clips when restoring a snapshot', () => {
    const { result } = renderHistory();
    // A legacy clip missing the fields added after it was saved.
    act(() => result.current.setClips([{ id: 'raw', assetId: 'a1', trackId: 'v1', name: 'raw', start: 0, duration: 1 } as Clip]));
    act(() => result.current.setClips([makeClip({ id: 'other' })]));
    act(() => result.current.history.undo());
    const restored = result.current.clips[0];
    expect(restored.id).toBe('raw');
    expect(restored.speed).toBe(1);
    expect(restored.mask).toBeDefined();
    expect(restored.transitionIn).toBe('none');
  });

  it('resetHistory forgets everything and makes the next edit the new baseline', () => {
    const { result } = renderHistory();
    act(() => result.current.setClips([makeClip()]));
    act(() => result.current.history.resetHistory());
    expect(result.current.history.hasSnapshot()).toBe(false);

    act(() => result.current.history.undo());
    expect(result.current.clips).toHaveLength(1); // nothing to undo

    act(() => result.current.setClips([]));
    act(() => result.current.history.undo());
    expect(result.current.clips).toHaveLength(0); // first edit after reset is not undoable
  });

  it('seedHistory re-bases the present after a project load so the next edit is undoable', () => {
    const { result } = renderHistory();
    const seeded = JSON.stringify({
      projectName: 'Loaded', aspect: '1:1', clips: [makeClip({ id: 'loaded', start: 3 })], texts: [],
    });
    act(() => result.current.history.seedHistory(seeded));
    act(() => result.current.setClips([makeClip({ id: 'edited' })]));

    act(() => result.current.history.undo());
    expect(result.current.projectName).toBe('Loaded');
    expect(result.current.aspect).toBe('1:1');
    expect(result.current.clips[0].id).toBe('loaded');
    // Optional entry fields absent from the seed fall back to empty.
    expect(result.current.captions).toEqual([]);
    expect(result.current.inPoint).toBeNull();
    expect(result.current.trackSettings).toEqual({});
  });

  it('keeps only the last 60 steps', () => {
    const { result } = renderHistory();
    for (let i = 1; i <= 65; i += 1) {
      act(() => result.current.setClips([makeClip({ start: i })]));
    }
    for (let i = 0; i < 60; i += 1) act(() => result.current.history.undo());
    expect(result.current.clips[0].start).toBe(5);
    act(() => result.current.history.undo());
    expect(result.current.clips[0].start).toBe(5); // nothing older retained
  });
});
