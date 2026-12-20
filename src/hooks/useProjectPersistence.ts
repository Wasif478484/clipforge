import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { Aspect, Caption, Clip, MediaAsset, Selection, TextOverlay, TimelineMarker, TrackSettingsMap } from '../types';
import type { AppMode, EditorSnapshot, MediaElements, Updater } from '../lib/editorSession';
import { putRecentProject, type RecentProject } from '../lib/recent';
import { cloudProjectsEnabled, fetchProjectAssets, saveCloudProject, syncProjectAssets } from '../lib/cloudProjects';
import { loadSettings } from '../lib/settings';
import { blobToDataURL, revokeAllAssetUrls } from '../media';
import { downloadBlob } from '../util';
import { hydrateClip } from '../lib/render';
import { parseProjectData } from '../lib/project';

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
  stateRef: RefObject<EditorSnapshot>;
  mediaEls: RefObject<MediaElements>;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  exportCanvasRef: RefObject<HTMLCanvasElement | null>;
  exportRecorderRef: RefObject<MediaRecorder | null>;
  exportDestRef: RefObject<MediaStreamAudioDestinationNode | null>;
  currentTimeRef: RefObject<number>;
  setCurrentTime: (t: number) => void;
  setExportProgress: Dispatch<SetStateAction<number | null>>;
  setAssets: (value: Updater<MediaAsset[]>) => void;
  setClips: (value: Updater<Clip[]>) => void;
  setTexts: (value: Updater<TextOverlay[]>) => void;
  setProjectName: (value: Updater<string>) => void;
  setAspect: (value: Updater<Aspect>) => void;
  setSelection: (value: Updater<Selection>) => void;
  setCaptions: Dispatch<SetStateAction<Caption[]>>;
  setMarkers: Dispatch<SetStateAction<TimelineMarker[]>>;
  setInPoint: Dispatch<SetStateAction<number | null>>;
  setOutPoint: Dispatch<SetStateAction<number | null>>;
  setTrackSettings: Dispatch<SetStateAction<TrackSettingsMap>>;
  setRippleEnabled: Dispatch<SetStateAction<boolean>>;
  setWaveforms: Dispatch<SetStateAction<Record<string, number[]>>>;
  addAssets: (items: MediaAsset[]) => void;
  resetHistory: () => void;
  seedHistory: (present: string) => void;
  hasSnapshot: () => boolean;
  stopPlayback: () => void;
  stopRecorder: () => void;
  resetAudioGraph: () => void;
  showToast: (message: string) => void;
  setMode: (mode: AppMode) => void;
  setImageSource: (source: string | null) => void;
  setImageName: (name: string) => void;
}

/**
 * Project lifecycle: save/load project files, dashboard recents, opt-in cloud
 * sync, autosave state, and the full editor reset used by new/open flows.
 */
export function useProjectPersistence({
  projectName, aspect, clips, texts, captions, markers, inPoint, outPoint, trackSettings,
  stateRef, mediaEls, canvasRef, exportCanvasRef, exportRecorderRef, exportDestRef, currentTimeRef,
  setCurrentTime, setExportProgress, setAssets, setClips, setTexts, setProjectName, setAspect, setSelection,
  setCaptions, setMarkers, setInPoint, setOutPoint, setTrackSettings, setRippleEnabled, setWaveforms,
  addAssets, resetHistory, seedHistory, hasSnapshot, stopPlayback, stopRecorder, resetAudioGraph,
  showToast, setMode, setImageSource, setImageName,
}: Options) {
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'unsaved' | 'failed'>('saved');
  /** Cloud row id for the currently open project (updates the same row on re-save). */
  const cloudProjectIdRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    // The save badge syncs with the snapshot already persisted in localStorage
    // (an external system); this is exactly what an effect is for.
    // eslint-disable-next-line react/set-state-in-effect
    if (hasSnapshot()) setSaveState('unsaved');
  }, [clips, texts, projectName, aspect, captions, markers, inPoint, outPoint, hasSnapshot]);

  /**
   * Tear down all media + audio graph state and clear project state.
   * Used by openRecent and "New project" — createMediaElementSource can only
   * run once per element, so reopening a project must rebuild from scratch.
   */
  const resetProject = useCallback(() => {
    stopPlayback();
    stopRecorder();
    exportRecorderRef.current = null;
    exportDestRef.current = null;
    // detach every gain + element source so the graph rebuilds cleanly
    resetAudioGraph();
    mediaEls.current.clear();
    revokeAllAssetUrls(stateRef.current.assets);
    resetHistory();
    cloudProjectIdRef.current = undefined;
    setAssets([]);
    setClips([]);
    setTexts([]);
    setCaptions([]);
    setMarkers([]);
    setInPoint(null);
    setOutPoint(null);
    setTrackSettings({});
    setRippleEnabled(false);
    setSelection(null);
    setWaveforms({});
    setProjectName('Untitled project');
    setAspect(loadSettings().defaultAspect);
    setCurrentTime(0);
    currentTimeRef.current = 0;
    setExportProgress(null);
    exportCanvasRef.current = null;
  }, [
    stopPlayback, stopRecorder, exportRecorderRef, exportDestRef, resetAudioGraph, mediaEls, stateRef,
    resetHistory, setAssets, setClips, setTexts, setCaptions, setMarkers, setInPoint, setOutPoint,
    setTrackSettings, setRippleEnabled, setSelection, setWaveforms, setProjectName, setAspect,
    setCurrentTime, currentTimeRef, setExportProgress, exportCanvasRef,
  ]);

  const handleOpenVideo = useCallback(() => {
    resetProject();
    setMode('video');
  }, [resetProject, setMode]);

  const handleSaveProject = useCallback(async () => {
    setSaveState('saving');
    const { clips: clipList, texts: textList, assets: assetList } = stateRef.current;
    showToast('Packing project file…');
    const stored: Array<{ id: string; name: string; kind: MediaAsset['kind']; duration: number; width?: number | undefined; height?: number | undefined; mime: string; dataUrl: string }> = [];
    for (const a of assetList) {
      try {
        const blob = await (await fetch(a.url)).blob();
        stored.push({ id: a.id, name: a.name, kind: a.kind, duration: a.duration, width: a.width, height: a.height, mime: blob.type, dataUrl: await blobToDataURL(blob) });
      } catch {
        stored.push({ id: a.id, name: a.name, kind: a.kind, duration: a.duration, width: a.width, height: a.height, mime: '', dataUrl: '' });
      }
    }
    const totalBytes = stored.reduce((n, s) => n + (s.dataUrl?.length ?? 0) * 0.75, 0);
    if (totalBytes > 50 * 1024 * 1024 && !window.confirm(
      `This project embeds about ${(totalBytes / 1_000_000).toFixed(0)} MB of media and will produce a large file. Save anyway?`,
    )) {
      showToast('Save cancelled.');
      setSaveState('unsaved');
      return;
    }
    const data = JSON.stringify({ version: 2, name: projectName, aspect, clips: clipList, texts: textList, captions, markers, inPoint, outPoint, trackSettings, assets: stored }, null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    downloadBlob(blob, `${projectName.trim().replace(/[\\/:*?"<>|]+/g, '-') || 'clipforge'}.clipforge.json`);
    showToast('Project saved with embedded media.');
    setSaveState('saved');
  }, [stateRef, projectName, aspect, captions, markers, inPoint, outPoint, trackSettings, showToast]);

  const handleLoadProject = useCallback((file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = parseProjectData(JSON.parse(String(reader.result)));
        resetProject();
        setProjectName(data.name);
        setAspect(data.aspect);
        const newClips = data.clips.map(hydrateClip);
        setTexts(data.texts);
        setCaptions(data.captions ?? []);
        setMarkers(data.markers ?? []);
        setInPoint(data.inPoint ?? null);
        setOutPoint(data.outPoint ?? null);
        setTrackSettings(data.trackSettings ?? {});
        setClips(newClips);
        const embedded = data.assets.filter((a) => typeof a.dataUrl === 'string' && a.dataUrl.startsWith('data:'));
        const missing = newClips.filter((c) => !embedded.some((a) => a.id === c.assetId)).length;
        if (embedded.length > 0) {
          void (async () => {
            const restored: MediaAsset[] = [];
            for (const a of embedded) {
              try {
                const blob = await (await fetch(a.dataUrl as string)).blob();
                restored.push({ id: a.id, name: a.name, kind: a.kind, url: URL.createObjectURL(blob), duration: a.duration, width: a.width, height: a.height });
              } catch { /* skip unreadable asset */ }
            }
            addAssets(restored);
            setMode('video');
            showToast(`Project loaded — ${restored.length} media file${restored.length === 1 ? '' : 's'} restored.${missing > 0 ? ` ${missing} clip(s) reference media that was not embedded; re-import those files.` : ''}`);
          })();
        } else {
          setMode('video');
          showToast(missing > 0
            ? `Project loaded. ${missing} clip(s) reference media that is not embedded — re-import those files.`
            : 'Project loaded.');
        }
      } catch {
        setSaveState('failed');
        showToast('Could not read project file.');
      }
    };
    reader.readAsText(file);
  }, [resetProject, setProjectName, setAspect, setTexts, setCaptions, setMarkers, setInPoint, setOutPoint, setTrackSettings, setClips, addAssets, setMode, showToast]);

  const saveToRecent = useCallback(async () => {
    setSaveState('saving');
    const { clips: clipList, texts: textList, assets } = stateRef.current;
    const name = projectName;
    const asp = aspect;
    try {
      // thumbnail from current canvas
      let thumbnail: string | undefined;
      try {
        const canvas = canvasRef.current;
        if (canvas) {
          const thumb = document.createElement('canvas');
          thumb.width = 320; thumb.height = Math.round((canvas.height / canvas.width) * 320);
          const tctx = thumb.getContext('2d');
          if (tctx) {
            tctx.drawImage(canvas, 0, 0, thumb.width, thumb.height);
            thumbnail = thumb.toDataURL('image/jpeg', loadSettings().thumbnailQuality);
          }
        }
      } catch { /* no thumbnail */ }

      // store media blobs so the project can be fully reopened later
      const storedAssets = await Promise.all(assets.map(async (a) => {
        try {
          const res = await fetch(a.url);
          const blob = await res.blob();
          return { id: a.id, name: a.name, kind: a.kind, duration: a.duration, width: a.width, height: a.height, blob };
        } catch {
          return { id: a.id, name: a.name, kind: a.kind, duration: a.duration, width: a.width, height: a.height, blob: new Blob([], { type: 'application/octet-stream' }) };
        }
      }));

      const entry: RecentProject = {
        id: crypto.randomUUID(),
        name,
        kind: 'video',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        thumbnail,
        videoJson: JSON.stringify({ version: 2, name, aspect: asp, clips: clipList, texts: textList, captions, markers, inPoint, outPoint, trackSettings }),
        assets: storedAssets,
      };
      await putRecentProject(entry);

      // Opt-in cloud sync (VITE_SUPABASE_CLOUD_PROJECTS=true + signed-in user).
      // Snapshots are cheap; media files upload incrementally (missing ids only).
      let cloudNote = '';
      if (cloudProjectsEnabled) {
        try {
          const cloudInput: Parameters<typeof saveCloudProject>[0] = {
            name,
            aspect: asp,
            snapshot: { version: 2, name, aspect: asp, clips: clipList, texts: textList, captions, markers, inPoint, outPoint, trackSettings },
            ...(thumbnail ? { thumbnail } : {}),
          };
          if (cloudProjectIdRef.current) cloudInput.id = cloudProjectIdRef.current;
          const saved = await saveCloudProject(cloudInput);
          cloudProjectIdRef.current = saved.id;
          cloudNote = ' Synced to cloud.';
          const cloudAssets = storedAssets.filter((a) => a.blob.size > 0);
          if (cloudAssets.length > 0) {
            showToast('Syncing media to cloud…');
            const { uploaded } = await syncProjectAssets(saved.id, cloudAssets);
            if (uploaded > 0) cloudNote = ` Synced to cloud (${uploaded} media file${uploaded === 1 ? '' : 's'} uploaded).`;
          }
        } catch (err) {
          console.error(err);
          cloudNote = ' Cloud sync failed — saved locally only.';
        }
      }

      setSaveState('saved');
      showToast(`Saved to dashboard — reopen anytime.${cloudNote}`);
    } catch (err) {
      console.error(err);
      setSaveState('failed');
      showToast('Could not save to dashboard.');
    }
  }, [stateRef, canvasRef, projectName, aspect, captions, markers, inPoint, outPoint, trackSettings, showToast]);

  const openRecent = useCallback(async (entry: RecentProject) => {
    if (entry.kind === 'video' && entry.videoJson) {
      try {
        const parsed = JSON.parse(entry.videoJson) as { name: string; aspect: Aspect; clips: Clip[]; texts: TextOverlay[]; captions?: Caption[]; markers?: TimelineMarker[]; inPoint?: number | null; outPoint?: number | null; trackSettings?: TrackSettingsMap };
        resetProject();
        // Re-saving a project opened from the cloud updates the same cloud row.
        cloudProjectIdRef.current = entry.cloudId;

        // Cloud entries carry no blobs locally — fetch the stored media.
        let assets = entry.assets;
        if (!assets?.some((a) => a.blob.size > 0) && entry.cloudId && cloudProjectsEnabled) {
          showToast('Downloading media from cloud…');
          try {
            assets = await fetchProjectAssets(entry.cloudId);
          } catch (err) {
            console.error(err);
            showToast('Cloud media could not be downloaded — clips will need re-importing.');
            assets = [];
          }
        }

        setProjectName(parsed.name);
        setAspect(parsed.aspect);
        // historyRef was cleared by resetProject; re-seed with the loaded project
        seedHistory(JSON.stringify({ projectName: parsed.name, aspect: parsed.aspect, clips: parsed.clips, texts: parsed.texts }));
        setSelection(null);
        setCaptions(parsed.captions ?? []);
        setMarkers(parsed.markers ?? []);
        setInPoint(parsed.inPoint ?? null);
        setOutPoint(parsed.outPoint ?? null);
        setTrackSettings(parsed.trackSettings ?? {});
        setCurrentTime(0);
        const hydratedAssets: MediaAsset[] = [];
        const newMediaEls: Array<[string, HTMLVideoElement | HTMLAudioElement | HTMLImageElement]> = [];
        for (const a of assets ?? []) {
          if (a.blob.size === 0) continue;
          const url = URL.createObjectURL(a.blob);
          const m: MediaAsset = { id: a.id, name: a.name, kind: a.kind, url, duration: a.duration, width: a.width, height: a.height };
          hydratedAssets.push(m);
          const el = a.kind === 'image' ? new Image() : document.createElement(a.kind);
          el.src = url;
          (el as HTMLVideoElement).preload = 'auto';
          newMediaEls.push([a.id, el]);
        }
        mediaEls.current.clear();
        newMediaEls.forEach(([id, el]) => mediaEls.current.set(id, el));
        setAssets(hydratedAssets);
        setClips(parsed.clips.map(hydrateClip));
        setTexts(parsed.texts);
        setMode('video');
        const missing = parsed.clips.filter((c) => !hydratedAssets.some((a) => a.id === c.assetId)).length;
        showToast(`Opened from dashboard.${missing > 0 ? ` ${missing} clip(s) need media re-import.` : ''}`);
      } catch (err) {
        console.error(err);
        showToast('Could not restore that project.');
      }
      return;
    }
    if (entry.kind === 'image' && entry.imageBlob) {
      setImageSource(URL.createObjectURL(entry.imageBlob));
      setImageName(entry.name);
      setMode('image');
      showToast('Opened from dashboard.');
      return;
    }
    showToast('That recent project is incomplete — please try saving again.');
  }, [resetProject, seedHistory, mediaEls, setProjectName, setAspect, setSelection, setCaptions, setMarkers, setInPoint, setOutPoint, setTrackSettings, setCurrentTime, setAssets, setClips, setTexts, setMode, setImageSource, setImageName, showToast]);

  const saveImageToRecent = useCallback(async (name: string, blob: Blob) => {
    try {
      const thumbCanvas = document.createElement('canvas');
      thumbCanvas.width = 320;
      const img = await createImageBitmap(blob);
      thumbCanvas.height = Math.max(1, Math.round((img.height / img.width) * 320));
      const tctx = thumbCanvas.getContext('2d');
      if (tctx) {
        tctx.drawImage(img, 0, 0, thumbCanvas.width, thumbCanvas.height);
      }
      img.close();
      const thumbnail = thumbCanvas.toDataURL('image/jpeg', 0.6);
      await putRecentProject({
        id: crypto.randomUUID(),
        name,
        kind: 'image',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        thumbnail,
        imageBlob: blob,
      });
      showToast('Image saved to dashboard — reopen anytime.');
    } catch (err) {
      console.error(err);
      showToast('Could not save image to dashboard.');
    }
  }, [showToast]);

  useEffect(() => {
    const unsubscribe = window.clipforge?.onMenuAction((action) => {
      if (action === 'save-project') void handleSaveProject();
      if (action === 'open-project') showToast('Use Load in the top bar to choose a project file.');
      if (action === 'import-media') showToast('Use Import in the media panel to choose media files.');
    });
    return () => unsubscribe?.();
  }, [handleSaveProject, showToast]);

  return {
    saveState,
    resetProject,
    handleOpenVideo,
    handleSaveProject,
    handleLoadProject,
    saveToRecent,
    openRecent,
    saveImageToRecent,
  };
}
