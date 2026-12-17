import { useCallback, useRef, useState } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { Aspect, Caption, Clip, MediaAsset, Selection, TextOverlay, TimelineMarker, TrackSettingsMap } from '../types';
import { DEFAULT_CHROMA, DEFAULT_FILTER, DEFAULT_MASK, DEFAULT_TRANSFORM } from '../types';
import type { AppMode, EditorSnapshot, Updater } from '../lib/editorSession';
import type { VideoTemplate } from '../lib/templates';
import { clamp, downloadBlob, uid } from '../util';
import { parseCaptions, serializeCaptions } from '../lib/captions';
import { extractClipAudio, transcribeAudioToCaptions, type TranscriptionProgress } from '../lib/transcribe';

interface Options {
  assets: MediaAsset[];
  clips: Clip[];
  texts: TextOverlay[];
  selection: Selection;
  captions: Caption[];
  trackSettings: TrackSettingsMap;
  rippleEnabled: boolean;
  currentTime: number;
  projectName: string;
  stateRef: RefObject<EditorSnapshot>;
  currentTimeRef: RefObject<number>;
  setClips: (value: Updater<Clip[]>) => void;
  setTexts: (value: Updater<TextOverlay[]>) => void;
  setSelection: (value: Updater<Selection>) => void;
  setProjectName: (value: Updater<string>) => void;
  setAspect: (value: Updater<Aspect>) => void;
  setCaptions: Dispatch<SetStateAction<Caption[]>>;
  setMarkers: Dispatch<SetStateAction<TimelineMarker[]>>;
  setInPoint: Dispatch<SetStateAction<number | null>>;
  setOutPoint: Dispatch<SetStateAction<number | null>>;
  setCurrentTime: (t: number) => void;
  disconnectClipGain: (clipId: string) => void;
  showToast: (message: string) => void;
  setMode: (mode: AppMode) => void;
}

/**
 * Editing actions on the timeline: clip/text creation, selection and
 * clipboard, splitting, patching, beat detection, auto-captions, markers,
 * in/out points, caption import/export and template application.
 */
export function useEditorActions({
  assets, clips, texts, selection, captions, trackSettings, rippleEnabled, currentTime, projectName,
  stateRef, currentTimeRef, setClips, setTexts, setSelection, setProjectName, setAspect,
  setCaptions, setMarkers, setInPoint, setOutPoint, setCurrentTime, disconnectClipGain, showToast, setMode,
}: Options) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [autoCaptioning, setAutoCaptioning] = useState(false);
  const clipboardRef = useRef<Clip[]>([]);

  const trackEnd = useCallback((trackId: string): number =>
    Math.max(0, ...clips.filter((c) => c.trackId === trackId).map((c) => c.start + c.duration)),
    [clips]);

  /** Shared clip-creation used by the + button and timeline drag-and-drop. */
  const createClipOnTrack = useCallback((asset: MediaAsset, trackId: string, start: number, push: (updater: Updater<Clip[]>) => void) => {
    const length = asset.kind === 'image' ? Math.min(5, asset.duration) : asset.duration;
    const clip: Clip = {
      id: uid(),
      assetId: asset.id,
      trackId,
      name: asset.name,
      start,
      // timeline length: source seconds / speed — at 2x the clip is half as long
      duration: Math.max(0.1, length / 1),
      trimStart: 0,
      trimEnd: Math.max(0, asset.duration - length),
      volume: 1,
      muted: false,
      fit: 'cover',
      filter: { ...DEFAULT_FILTER },
      transform: { ...DEFAULT_TRANSFORM },
      blendMode: 'normal',
      mask: { ...DEFAULT_MASK },
      chroma: { ...DEFAULT_CHROMA },
      speed: 1,
      transitionIn: 'none',
      transitionOut: 'none',
      fadeIn: 0,
      fadeOut: 0,
      volumeFadeIn: 0,
      volumeFadeOut: 0,
    };
    push((prev) => [...prev, clip]);
    setSelection({ type: 'clip', id: clip.id });
  }, [setSelection]);

  const handleAddToTimeline = useCallback((assetId: string) => {
    const asset = assets.find((a) => a.id === assetId);
    if (!asset) return;
    const trackId = asset.kind === 'audio' ? 'a1' : 'v1';
    const start = trackEnd(trackId);
    createClipOnTrack(asset, trackId, start, setClips);
  }, [assets, trackEnd, createClipOnTrack, setClips]);

  /** Create a clip for `asset` at `time` on `trackId` (drag-and-drop target). */
  const handleDropAsset = useCallback((assetId: string, trackId: string, time: number) => {
    const asset = assets.find((a) => a.id === assetId);
    if (!asset) return;
    // track compatibility: audio only on A1, video on V1/V2, text on T1
    if (asset.kind === 'audio' && trackId !== 'a1') return;
    if (asset.kind !== 'audio' && trackId !== 'v1' && trackId !== 'v2') return;
    const start = Math.max(0, time);
    createClipOnTrack(asset, trackId, start, setClips);
  }, [assets, createClipOnTrack, setClips]);

  const handleAddText = useCallback(() => {
    const overlay: TextOverlay = {
      id: uid(),
      text: 'Your text here',
      x: 0.5,
      y: 0.82,
      size: 64,
      color: 'white',
      start: clamp(currentTimeRef.current, 0, Math.max(0, stateRef.current.duration)),
      duration: 3,
      animation: 'fade',
    };
    setTexts((prev) => [...prev, overlay]);
    setSelection({ type: 'text', id: overlay.id });
  }, [currentTimeRef, stateRef, setTexts, setSelection]);

  /** Emoji stickers are TextOverlays with no background at large size. */
  const handleAddSticker = useCallback((emoji: string) => {
    const overlay: TextOverlay = {
      id: uid(),
      text: emoji,
      x: 0.5,
      y: 0.5,
      size: 96,
      color: 'white',
      start: clamp(currentTimeRef.current, 0, Math.max(0, stateRef.current.duration)),
      duration: 3,
      animation: 'pop',
    };
    setTexts((prev) => [...prev, overlay]);
    setSelection({ type: 'text', id: overlay.id });
    showToast(`Sticker ${emoji} added at the playhead.`);
  }, [currentTimeRef, stateRef, showToast, setTexts, setSelection]);

  /**
   * On-demand beat detection: decodes the first sound-bearing clip's asset
   * and drops a marker on each energy onset. The 80-bucket waveform preview
   * is too coarse for this, so the analysis runs here at full sample rate.
   */
  const handleDetectBeats = useCallback(async () => {
    const { clips: clipList, assets: assetList, trackSettings: settings } = stateRef.current;
    const soundClip = clipList
      .filter((c) => {
        const kind = assetList.find((a) => a.id === c.assetId)?.kind;
        return (kind === 'audio' || kind === 'video') && !settings[c.trackId]?.muted;
      })
      .sort((a, b) => a.start - b.start)[0];
    const asset = soundClip && assetList.find((a) => a.id === soundClip.assetId);
    if (!soundClip || !asset) {
      showToast('Add an audio or video clip first — beats are detected from its sound.');
      return;
    }
    showToast('Detecting beats…');
    try {
      const res = await fetch(asset.url);
      const buf = await res.arrayBuffer();
      const ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
      // Close on both success and decode failure so the context never leaks.
      const audioBuf = await ctx.decodeAudioData(buf).finally(() => { void ctx.close(); });
      const data = audioBuf.getChannelData(0);
      const rate = audioBuf.sampleRate;
      // Energy envelope: RMS per ~11.6ms hop.
      const hop = 512;
      const envelope: number[] = [];
      for (let i = 0; i + hop <= data.length; i += hop) {
        let sum = 0;
        for (let j = 0; j < hop; j++) { const v = data[i + j] ?? 0; sum += v * v; }
        envelope.push(Math.sqrt(sum / hop));
      }
      // Onset = local energy peak clearly above the ~0.25s neighbourhood mean.
      const windowLen = Math.max(1, Math.round(0.25 / (hop / rate)));
      const gapSamples = Math.round(0.25 * rate / hop);
      const beats: number[] = [];
      let lastIdx = -Infinity;
      for (let i = 2; i < envelope.length - 2; i++) {
        const e = envelope[i] ?? 0;
        if (e <= 0.005) continue;
        if (e <= (envelope[i - 2] ?? 0) || e < (envelope[i + 2] ?? 0)) continue;
        let mean = 0;
        let n = 0;
        for (let j = Math.max(0, i - windowLen); j < Math.min(envelope.length, i + windowLen); j++) { mean += envelope[j] ?? 0; n++; }
        if (n === 0 || e < 1.35 * (mean / n)) continue;
        if (i - lastIdx < gapSamples) continue;
        lastIdx = i;
        beats.push((i * hop) / rate);
      }
      // Map asset time → timeline time and keep beats inside the clip.
      const mapped = beats
        .map((assetT) => soundClip.start + (assetT - soundClip.trimStart) / soundClip.speed)
        .filter((timelineT) => timelineT >= soundClip.start && timelineT < soundClip.start + soundClip.duration)
        .slice(0, 128);
      if (mapped.length === 0) {
        showToast('No clear beats found in that clip.');
        return;
      }
      setMarkers((previous) => [
        ...previous,
        ...mapped.map((time) => ({ id: uid(), time, label: '♪', color: '#e6c476' })),
      ].sort((a, b) => a.time - b.time));
      showToast(`${mapped.length} beat${mapped.length === 1 ? '' : 's'} marked from ${soundClip.name}.`);
    } catch (err) {
      console.error(err);
      showToast('Beat detection failed — the audio could not be decoded.');
    }
  }, [stateRef, showToast, setMarkers]);

  /**
   * Auto-captions: transcribe the first unmuted audio-capable clip in-browser
   * with Whisper (multilingual tiny, ~44 MB, one-time download to the Cache
   * Storage — nothing ever leaves this machine). Escape cancels the run.
   */
  const handleAutoCaptions = useCallback(async () => {
    if (autoCaptioning) return;
    const { clips: clipList, assets: assetList, trackSettings: settings } = stateRef.current;
    const soundClip = clipList
      .filter((c) => {
        const kind = assetList.find((a) => a.id === c.assetId)?.kind;
        return (kind === 'audio' || kind === 'video') && !settings[c.trackId]?.muted;
      })
      .sort((a, b) => a.start - b.start)[0];
    const asset = soundClip && assetList.find((a) => a.id === soundClip.assetId);
    if (!soundClip || !asset) {
      showToast('Add an audio or video clip first — captions are transcribed from its sound.');
      return;
    }
    setAutoCaptioning(true);
    const controller = new AbortController();
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') controller.abort(); };
    window.addEventListener('keydown', onKeyDown);
    const last = { percent: -1 };
    const report = (progress: TranscriptionProgress) => {
      const percent = Math.round(progress.progress * 100);
      if (percent === last.percent) return;
      last.percent = percent;
      if (progress.stage === 'model') {
        showToast(`Loading the local Whisper model… ${percent}% (first run only, then cached) · Esc to cancel`);
      } else if (progress.stage === 'transcribe') {
        showToast(`Transcribing locally… ${percent}% · Esc to cancel`);
      }
    };
    showToast('Extracting the clip audio… · Esc to cancel');
    try {
      const samples = await extractClipAudio(asset.url, soundClip, controller.signal, report);
      const mapped = await transcribeAudioToCaptions(samples, soundClip, controller.signal, report);
      if (controller.signal.aborted) throw Object.assign(new Error('Transcription cancelled.'), { name: 'AbortError' });
      if (mapped.length === 0) {
        showToast('Whisper heard silence — no captions added.');
        return;
      }
      setCaptions((prev) => [...prev, ...mapped]);
      showToast(`${mapped.length} caption${mapped.length === 1 ? '' : 's'} added from ${soundClip.name}.`);
    } catch (err) {
      if (controller.signal.aborted) {
        showToast('Caption generation cancelled.');
        return;
      }
      console.error(err);
      showToast('Transcription failed — the audio could not be decoded or the model download was blocked.');
    } finally {
      window.removeEventListener('keydown', onKeyDown);
      setAutoCaptioning(false);
    }
  }, [autoCaptioning, stateRef, showToast, setCaptions]);

  const handleDeleteSelection = useCallback(() => {
    const ids = new Set(selectedIds);
    if (selection?.type === 'clip') ids.add(selection.id);
    // Setters run outside each other's updaters so StrictMode's double-invoke
    // can't remove twice or shift ripples twice.
    const removed = stateRef.current.clips.filter((clip) => ids.has(clip.id) && !trackSettings[clip.trackId]?.locked);
    if (removed.length > 0 || ids.size > 0) {
      setClips((prev) => prev.filter((c) => {
        if (!ids.has(c.id) || trackSettings[c.trackId]?.locked) return true;
        disconnectClipGain(c.id);
        return false;
      }).map((clip) => {
        if (!rippleEnabled) return clip;
        const shift = removed
          .filter((item) => item.trackId === clip.trackId && item.start < clip.start)
          .reduce((total, item) => total + item.duration, 0);
        return shift > 0 ? { ...clip, start: Math.max(0, clip.start - shift) } : clip;
      }));
    }
    if (selection?.type === 'text') {
      const textId = selection.id;
      setTexts((prev) => prev.filter((t) => t.id !== textId));
    }
    setSelection(null);
    setSelectedIds([]);
  }, [selectedIds, selection, rippleEnabled, trackSettings, stateRef, disconnectClipGain, setSelection, setClips, setTexts]);

  const handleSelect = useCallback((sel: Selection, shiftKey?: boolean) => {
    setSelection(sel);
    if (sel?.type === 'clip') {
      setSelectedIds((prev) => {
        if (!shiftKey) return [sel.id];
        return prev.includes(sel.id) ? prev.filter((id) => id !== sel.id) : [...prev, sel.id];
      });
    } else {
      setSelectedIds([]);
    }
  }, [setSelection]);

  const cloneClips = useCallback((sources: Clip[], baseStart: number) => {
    if (sources.length === 0) return;
    const minStart = Math.min(...sources.map((c) => c.start));
    const clones: Clip[] = sources.map((c) => ({
      ...c,
      id: uid(),
      name: `${c.name} copy`,
      start: Math.max(0, baseStart + (c.start - minStart)),
    }));
    setClips((prev) => [...prev, ...clones]);
    setSelection(clones.length === 1 ? { type: 'clip', id: clones[0].id } : null);
    setSelectedIds(clones.map((c) => c.id));
  }, [setClips, setSelection]);

  const copySelection = useCallback(() => {
    const ids = selectedIds.length > 0 ? selectedIds : selection?.type === 'clip' ? [selection.id] : [];
    const sources = stateRef.current.clips.filter((c) => ids.includes(c.id));
    if (sources.length === 0) return;
    clipboardRef.current = sources;
    showToast(`Copied ${sources.length} clip${sources.length === 1 ? '' : 's'}.`);
  }, [selectedIds, selection, stateRef, clipboardRef, showToast]);

  const pasteClipboard = useCallback(() => {
    const sources = clipboardRef.current;
    if (sources.length === 0) return;
    cloneClips(sources, currentTimeRef.current);
    showToast('Pasted at the playhead.');
  }, [clipboardRef, cloneClips, currentTimeRef, showToast]);

  const duplicateSelection = useCallback(() => {
    const ids = selectedIds.length > 0 ? selectedIds : selection?.type === 'clip' ? [selection.id] : [];
    const sources = stateRef.current.clips.filter((c) => ids.includes(c.id));
    if (sources.length > 0) {
      cloneClips(sources, Math.min(...sources.map((c) => c.start + c.duration)));
      showToast(`Duplicated ${sources.length} clip${sources.length === 1 ? '' : 's'}.`);
    }
  }, [selectedIds, selection, stateRef, cloneClips, showToast]);

  const patchClip = useCallback((id: string, patch: Partial<Clip>) => {
    setClips((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  }, [setClips]);

  /** Speed change: keep the source span, and ripple later clips right when
   *  slowing down would overlap them on the same track. */
  const handleSpeedChange = useCallback((clipId: string, speed: number) => {
    setClips((prev) => {
      const target = prev.find((c) => c.id === clipId);
      if (!target) return prev;
      const asset = stateRef.current.assets.find((a) => a.id === target.assetId);
      const srcSpan = Math.max(0.1, target.duration * target.speed);
      let dur = srcSpan / speed;
      if (asset && asset.kind !== 'image') {
        const maxSrc = Math.max(0.1, asset.duration - target.trimStart);
        dur = Math.min(dur, maxSrc / speed);
      }
      const duration = Math.max(0.1, dur);
      const delta = duration - target.duration;
      const oldEnd = target.start + target.duration;
      const blocking = delta > 0 && prev.some(
        (c) => c.id !== clipId && c.trackId === target.trackId && c.start >= oldEnd - 0.001 && c.start < target.start + duration,
      );
      return prev.map((c) => {
        if (c.id === clipId) return { ...c, speed, duration };
        if (blocking && c.trackId === target.trackId && c.start >= oldEnd - 0.001) return { ...c, start: c.start + delta };
        return c;
      });
    });
  }, [stateRef, setClips]);

  const patchText = useCallback((id: string, patch: Partial<TextOverlay>) => {
    setTexts((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }, [setTexts]);

  const selectedClip = selection?.type === 'clip' ? clips.find((c) => c.id === selection.id) ?? null : null;
  const selectedText = selection?.type === 'text' ? texts.find((t) => t.id === selection.id) ?? null : null;
  const canSplit = Boolean(
    selectedClip && currentTime > selectedClip.start + 0.01 && currentTime < selectedClip.start + selectedClip.duration - 0.01,
  );

  const handleSplit = useCallback(() => {
    const t = currentTimeRef.current;
    setClips((prev) => {
      const clip = prev.find((c) => c.id === selection?.id);
      if (!clip) return prev;
      if (t <= clip.start + 0.01 || t >= clip.start + clip.duration - 0.01) return prev;
      const leftDuration = t - clip.start;
      const rightClip: Clip = {
        ...clip,
        id: uid(),
        name: `${clip.name} (2)`,
        start: t,
        duration: clip.duration - leftDuration,
        trimStart: clip.trimStart + leftDuration * clip.speed,
      };
      const updated: Clip = {
        ...clip,
        duration: leftDuration,
        // The left half now ends at the split point: its unused source tail
        // grows by the source consumed by the right half.
        trimEnd: clip.trimEnd + (clip.duration - leftDuration) * clip.speed,
      };
      setSelection({ type: 'clip', id: rightClip.id });
      return prev.flatMap((c) => (c.id === clip.id ? [updated, rightClip] : [c]));
    });
  }, [selection?.id, currentTimeRef, setClips, setSelection]);

  const applyTemplate = useCallback((template: VideoTemplate) => {
    const mkText = (text: string, y: number, size: number, color: string, animation: TextOverlay['animation']): TextOverlay => ({
      id: uid(), text, x: 0.5, y, size, color, start: 0, duration: 6, animation,
    });
    const s = template.scaffold;
    const titleSize = template.aspect === '16:9' ? 88 : template.aspect === '1:1' ? 66 : 54;
    const newTexts = [
      mkText(s.kicker, 0.295, 20, s.accent, 'fade'),
      mkText(s.title, 0.44, titleSize, '#ffffff', 'scale-in'),
      mkText(s.subtitle, 0.59, 25, '#d8d8d8', 'fade'),
      mkText(s.handle.toUpperCase(), 0.92, 16, s.accent, 'none'),
    ];
    setProjectName(template.name);
    setAspect(template.aspect);
    setClips([]);
    setTexts(newTexts);
    setSelection(null);
    setCurrentTime(0);
    setMode('video');
    showToast('Template applied — replace the sample copy and drop in your media.');
  }, [setProjectName, setAspect, setClips, setTexts, setSelection, setCurrentTime, setMode, showToast]);

  const addMarker = useCallback(() => {
    setMarkers((previous) => [...previous, { id: uid(), time: currentTimeRef.current, label: `M${previous.length + 1}` }].sort((a, b) => a.time - b.time));
  }, [currentTimeRef, setMarkers]);

  const removeMarker = useCallback((id: string) => {
    setMarkers((previous) => previous.filter((marker) => marker.id !== id));
  }, [setMarkers]);

  const setInPointAtPlayhead = useCallback(() => {
    const time = currentTimeRef.current;
    setInPoint(time);
    setOutPoint((previous) => previous !== null && previous < time ? null : previous);
  }, [currentTimeRef, setInPoint, setOutPoint]);

  const setOutPointAtPlayhead = useCallback(() => {
    const time = currentTimeRef.current;
    setOutPoint(time);
    setInPoint((previous) => previous !== null && previous > time ? null : previous);
  }, [currentTimeRef, setInPoint, setOutPoint]);

  const clearRange = useCallback(() => {
    setInPoint(null);
    setOutPoint(null);
  }, [setInPoint, setOutPoint]);

  const importCaptions = useCallback((file: File) => {
    void file.text().then((text) => {
      const imported = parseCaptions(text);
      if (imported.length === 0) {
        showToast('No valid SRT/VTT captions were found.');
        return;
      }
      setCaptions(imported);
      showToast(`Imported ${imported.length} caption${imported.length === 1 ? '' : 's'}.`);
    }).catch((error) => {
      console.error(error);
      showToast('Could not read the caption file.');
    });
  }, [showToast, setCaptions]);

  const exportCaptions = useCallback((format: 'srt' | 'vtt') => {
    if (captions.length === 0) {
      showToast('There are no captions to export.');
      return;
    }
    downloadBlob(new Blob([serializeCaptions(captions, format)], { type: 'text/plain;charset=utf-8' }), `${projectName || 'clipforge'}.${format}`);
    showToast(`Exported ${format.toUpperCase()} captions.`);
  }, [captions, projectName, showToast]);

  return {
    selectedIds,
    autoCaptioning,
    selectedClip,
    selectedText,
    canSplit,
    handleAddToTimeline,
    handleDropAsset,
    handleAddText,
    handleAddSticker,
    handleDetectBeats,
    handleAutoCaptions,
    handleDeleteSelection,
    handleSelect,
    copySelection,
    pasteClipboard,
    duplicateSelection,
    patchClip,
    handleSpeedChange,
    patchText,
    handleSplit,
    applyTemplate,
    addMarker,
    removeMarker,
    setInPointAtPlayhead,
    setOutPointAtPlayhead,
    clearRange,
    importCaptions,
    exportCaptions,
  };
}
