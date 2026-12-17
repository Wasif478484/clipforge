import { useCallback, useEffect, useRef } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { Aspect, Caption, Clip, TextOverlay, TimelineMarker, TrackSettingsMap } from '../types';
import type { Updater } from '../lib/editorSession';
import { hydrateClip } from '../lib/render';

interface Options {
  projectName: string;
  aspect: Aspect;
  clips: Clip[];
  texts: TextOverlay[];
  captions: Caption[];
  markers: TimelineMarker[];
  inPoint: number | null;
  outPoint: number | null;
  trackSettings: TrackSettingsMap;
  setProjectName: (value: Updater<string>) => void;
  setAspect: (value: Updater<Aspect>) => void;
  setClips: (value: Updater<Clip[]>) => void;
  setTexts: (value: Updater<TextOverlay[]>) => void;
  setCaptions: Dispatch<SetStateAction<Caption[]>>;
  setMarkers: Dispatch<SetStateAction<TimelineMarker[]>>;
  setInPoint: Dispatch<SetStateAction<number | null>>;
  setOutPoint: Dispatch<SetStateAction<number | null>>;
  setTrackSettings: Dispatch<SetStateAction<TrackSettingsMap>>;
  showToast: (message: string) => void;
}

interface HistoryEntry {
  projectName: string;
  aspect: Aspect;
  clips: Clip[];
  texts: TextOverlay[];
  captions?: Caption[];
  markers?: TimelineMarker[];
  inPoint?: number | null;
  outPoint?: number | null;
  trackSettings?: TrackSettingsMap;
}

/**
 * Undo/redo over JSON snapshots of the editable project state. Snapshots are
 * captured after each committed change (up to 60 steps) and applied back
 * through the store setters.
 */
export function useHistory({
  projectName, aspect, clips, texts, captions, markers, inPoint, outPoint, trackSettings,
  setProjectName, setAspect, setClips, setTexts, setCaptions, setMarkers, setInPoint, setOutPoint, setTrackSettings,
  showToast,
}: Options) {
  const historyRef = useRef<{ past: string[]; present: string; future: string[] }>({ past: [], present: '', future: [] });
  const skipHistoryRef = useRef(false);

  const snapshot = useCallback(() => JSON.stringify({
    projectName, aspect, clips, texts, captions, markers, inPoint, outPoint, trackSettings,
  }), [projectName, aspect, clips, texts, captions, markers, inPoint, outPoint, trackSettings]);

  useEffect(() => {
    if (skipHistoryRef.current) { skipHistoryRef.current = false; return; }
    const h = historyRef.current;
    const snap = snapshot();
    if (h.present && h.present !== snap) {
      h.past = [...h.past, h.present].slice(-60);
      h.present = snap;
      h.future = [];
    } else if (!h.present) {
      h.present = snap;
    }
  }, [clips, texts, projectName, aspect, snapshot]);

  const applySnapshot = useCallback((raw: string) => {
    const s = JSON.parse(raw) as HistoryEntry;
    setProjectName(s.projectName);
    setAspect(s.aspect);
    setClips(s.clips.map(hydrateClip));
    setTexts(s.texts);
    setCaptions(s.captions ?? []);
    setMarkers(s.markers ?? []);
    setInPoint(s.inPoint ?? null);
    setOutPoint(s.outPoint ?? null);
    setTrackSettings(s.trackSettings ?? {});
  }, [setProjectName, setAspect, setClips, setTexts, setCaptions, setMarkers, setInPoint, setOutPoint, setTrackSettings]);

  const undo = useCallback(() => {
    const h = historyRef.current;
    if (h.past.length === 0) return;
    skipHistoryRef.current = true;
    const prev = h.past[h.past.length - 1];
    h.past = h.past.slice(0, -1);
    h.future = [h.present, ...h.future];
    h.present = prev;
    applySnapshot(prev);
    showToast('Undo');
  }, [applySnapshot, showToast]);

  const redo = useCallback(() => {
    const h = historyRef.current;
    if (h.future.length === 0) return;
    skipHistoryRef.current = true;
    const next = h.future[0];
    h.future = h.future.slice(1);
    h.past = [...h.past, h.present];
    h.present = next;
    applySnapshot(next);
    showToast('Redo');
  }, [applySnapshot, showToast]);

  const resetHistory = useCallback(() => {
    historyRef.current = { past: [], present: '', future: [] };
  }, []);

  /** Re-seed the present after loading a project so the next edit is undoable. */
  const seedHistory = useCallback((present: string) => {
    historyRef.current = { past: [], present, future: [] };
  }, []);

  const hasSnapshot = useCallback(() => Boolean(historyRef.current.present), []);

  return { undo, redo, resetHistory, seedHistory, hasSnapshot };
}
