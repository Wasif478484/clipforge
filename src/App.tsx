import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import TopBar from './components/TopBar';
import MediaPanel from './components/MediaPanel';
import Stage from './components/Stage';
import Inspector from './components/Inspector';
import Timeline from './components/Timeline';
import ImageEditor from './components/ImageEditor';
import ErrorBoundary from './components/ErrorBoundary';
import Dashboard from './components/Dashboard';
import LandingPage from './landing/LandingPage';
import ShareView from './components/ShareView';
import AuthGate from './components/AuthGate';
import { useEditorStore } from './store/editorStore';
import { loadSettings } from './lib/settings';
import { getStorageDiagnostics, type StorageDiagnostics } from './lib/storage';
import { revokeAllAssetUrls } from './media';
import type { Caption, MediaKind, TimelineMarker, TrackSettingsMap } from './types';
import { CANVAS_SIZE } from './types';
import type { AppMode, EditorSnapshot, MediaElements } from './lib/editorSession';
import { useAudioGraph } from './hooks/useAudioGraph';
import { usePlayback } from './hooks/usePlayback';
import { useHistory } from './hooks/useHistory';
import { useExport } from './hooks/useExport';
import { useMediaLibrary } from './hooks/useMediaLibrary';
import { useEditorActions } from './hooks/useEditorActions';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useProjectPersistence } from './hooks/useProjectPersistence';
import { createAdjustmentClip, freezeFrameClip } from './lib/render';
import { reframeSelectedClip } from './lib/reframe';
import { exportTimelineAudio, exportTimelineGif } from './lib/exporter';
import { toast } from 'sonner';
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from './components/ui/command';
import { Toaster } from './components/ui/sonner';
import { Button } from './components/ui/button';

export default function App() {
  const { assets, clips, texts, projectName, aspect, selection, setAssets, setClips, setTexts, setProjectName, setAspect, setSelection } = useEditorStore();
  const [captions, setCaptions] = useState<Caption[]>([]);
  const [markers, setMarkers] = useState<TimelineMarker[]>([]);
  const [inPoint, setInPoint] = useState<number | null>(null);
  const [outPoint, setOutPoint] = useState<number | null>(null);
  const [trackSettings, setTrackSettings] = useState<TrackSettingsMap>({});
  const [rippleEnabled, setRippleEnabled] = useState(false);
  const [exportProgress, setExportProgress] = useState<number | null>(null);
  const [pxPerSec, setPxPerSec] = useState(45);
  const [previewScale, setPreviewScale] = useState(1);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [commandOpen, setCommandOpen] = useState(false);
  const [collapsedPanels, setCollapsedPanels] = useState({ media: false, inspector: false, timeline: false });
  const [storageStatus, setStorageStatus] = useState<StorageDiagnostics | null>(null);
  const [mode, setMode] = useState<AppMode>('home');
  const [imageSource, setImageSource] = useState<string | null>(null);
  const [imageName, setImageName] = useState<string>('image');

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const mediaEls = useRef<MediaElements>(new Map());
  const stateRef = useRef<EditorSnapshot>({ assets, clips, texts, duration: 0, trackSettings });
  const currentTimeRef = useRef(0);
  const playingRef = useRef(false);
  const exportRecorderRef = useRef<MediaRecorder | null>(null);
  const exportDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const exportCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const exportCancelledRef = useRef(false);

  const duration = useMemo(
    () => Math.max(0, ...clips.map((c) => c.start + c.duration), ...texts.map((t) => t.start + t.duration)),
    [clips, texts],
  );
  // Keep the shared snapshot outside render — callbacks read it via ref.
  useEffect(() => { stateRef.current = { assets, clips, texts, duration, trackSettings }; });

  const showToast = useCallback((message: string) => { toast(message); }, []);

  const audio = useAudioGraph({ stateRef, mediaEls, currentTimeRef, clips, assets });
  const playback = usePlayback({
    canvasRef, mediaEls, stateRef, currentTimeRef, playingRef, exportRecorderRef, exportCanvasRef, exportDestRef,
    setExportProgress, captions, applyGains: audio.applyGains, ensureAudioGraph: audio.ensureAudioGraph,
    syncAudioGraph: audio.syncAudioGraph, showToast,
  });
  const history = useHistory({
    projectName, aspect, clips, texts, captions, markers, inPoint, outPoint, trackSettings,
    setProjectName, setAspect, setClips, setTexts, setCaptions, setMarkers, setInPoint, setOutPoint, setTrackSettings, showToast,
  });
  const exporter = useExport({
    active: mode === 'video', aspect, projectName, canvasRef, exportCanvasRef, exportRecorderRef, exportDestRef,
    exportCancelledRef, mediaEls, stateRef, currentTimeRef, setCurrentTime: playback.setCurrentTime, setExportProgress,
    drawAndSync: playback.drawAndSync, frameOptions: playback.frameOptions, play: playback.play, stop: playback.stop,
    ensureAudioGraph: audio.ensureAudioGraph, syncAudioGraph: audio.syncAudioGraph, masterGainRef: audio.masterGainRef, showToast,
  });
  const media = useMediaLibrary({
    assets, stateRef, mediaEls, setAssets, setClips, setSelection,
    disconnectAssetSource: audio.disconnectAssetSource, disconnectClipGain: audio.disconnectClipGain,
    showToast, setMode, setImageSource, setImageName,
  });
  const actions = useEditorActions({
    assets, clips, texts, selection, captions, trackSettings, rippleEnabled, currentTime: playback.currentTime, projectName,
    stateRef, currentTimeRef, setClips, setTexts, setSelection, setProjectName, setAspect,
    setCaptions, setMarkers, setInPoint, setOutPoint, setCurrentTime: playback.setCurrentTime,
    disconnectClipGain: audio.disconnectClipGain, showToast, setMode,
    addAssets: media.addAssets, play: playback.play, stopPlayback: playback.stop,
  });
  const project = useProjectPersistence({
    projectName, aspect, clips, texts, captions, markers, inPoint, outPoint, trackSettings,
    stateRef, mediaEls, canvasRef, exportCanvasRef, exportRecorderRef, exportDestRef, currentTimeRef,
    setCurrentTime: playback.setCurrentTime, setExportProgress, setAssets, setClips, setTexts, setProjectName, setAspect, setSelection,
    setCaptions, setMarkers, setInPoint, setOutPoint, setTrackSettings, setRippleEnabled, setWaveforms: media.setWaveforms,
    addAssets: media.addAssets, resetHistory: history.resetHistory, seedHistory: history.seedHistory, hasSnapshot: history.hasSnapshot,
    stopPlayback: playback.stop, stopRecorder: exporter.stopRecorder, resetAudioGraph: audio.resetAudioGraph,
    showToast, setMode, setImageSource, setImageName,
  });
  useKeyboardShortcuts({
    togglePlay: playback.togglePlay, undo: history.undo, redo: history.redo, saveToRecent: project.saveToRecent,
    deleteSelection: actions.handleDeleteSelection, copySelection: actions.copySelection, pasteClipboard: actions.pasteClipboard,
    duplicateSelection: actions.duplicateSelection, canSplit: actions.canSplit, split: actions.handleSplit, setCommandOpen,
  });

  const { currentTime, playing, seek, togglePlay, drawAndSync } = playback;

  useEffect(() => {
    if (!playingRef.current) drawAndSync(currentTime, false);
  }, [currentTime, aspect, clips, texts, drawAndSync]);

  useEffect(() => {
    let active = true;
    void (async () => {
      const next = await getStorageDiagnostics();
      if (active) setStorageStatus(next);
    })();
    return () => { active = false; };
  }, []);

  // Full teardown on unmount: detached media elements would keep playing, and
  // object URLs would leak (the hooks close audio/RAF/recorder).
  useEffect(() => () => {
    for (const el of mediaEls.current.values()) {
      if (!(el instanceof HTMLImageElement)) el.pause();
    }
    revokeAllAssetUrls(stateRef.current.assets);
  }, []);

  const assetKindById = useMemo(() => {
    const map: Record<string, MediaKind | undefined> = {};
    for (const a of assets) map[a.id] = a.kind;
    return map;
  }, [assets]);
  const hasContent = clips.length + texts.length > 0;

  /* ------------------------------------------------ share link route ------------------------------------------------ */

  // Any `#/share/...` hash routes to the public viewer; ShareView classifies
  // well-formed vs malformed links itself.
  if (typeof window !== 'undefined' && window.location.hash.startsWith('#/share')) {
    return <ShareView />;
  }

  if (mode === 'home') {
    return (
      <LandingPage
        onLaunchEditor={() => setMode('video')}
        onOpenProjects={() => setMode('dashboard')}
      />
    );
  }

  if (mode === 'dashboard') {
    return (
      <AuthGate>
        <Dashboard
          onNewVideo={project.handleOpenVideo}
          onNewImage={media.handleOpenImage}
          onImportVideo={media.handleImportFiles}
          onImportImage={media.handleImportImage}
          onApplyTemplate={actions.applyTemplate}
          onOpenRecent={project.openRecent}
        />
      </AuthGate>
    );
  }

  if (mode === 'image' && imageSource) {
    return (
      <AuthGate>
        <ErrorBoundary fallback={<div className="grid min-h-full place-items-center p-8 text-center text-ink-muted">The image editor could not render. Return to the dashboard and try again.</div>}>
          <ImageEditor
            initialImage={imageSource}
            initialName={imageName}
            onClose={() => setMode('dashboard')}
            onExportRecent={project.saveImageToRecent}
          />
        </ErrorBoundary>
      </AuthGate>
    );
  }

  return (
    <AuthGate>
      <motion.div className="flex h-full flex-col" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, ease: [0.22, 0.8, 0.26, 1] }}>
      <TopBar
        projectName={projectName} onProjectNameChange={setProjectName} aspect={aspect} onAspectChange={setAspect}
        onExport={exporter.handleExport} onExportMp4={exporter.handleExportMp4} onCancelExport={exporter.cancelExport}
        onAddText={actions.handleAddText} onAddSticker={actions.handleAddSticker} onHome={() => setMode('home')}
        onUndo={history.undo} onRedo={history.redo} onSaveProject={project.handleSaveProject} onSaveToRecent={project.saveToRecent}
        onLoadProject={project.handleLoadProject} exportProgress={exportProgress} mp4Busy={exporter.mp4Busy} canExport={duration > 0}
        defaultExportFormat={loadSettings().defaultExportFormat} storageStatus={storageStatus}
        onImportCaptions={actions.importCaptions} onExportCaptions={actions.exportCaptions} saveState={project.saveState}
        onCommandPalette={() => setCommandOpen(true)} onShare={() => void exporter.handleShare()} shareBusy={exporter.sharing}
        onFreezeFrame={() => void freezeFrameClip(exporter.captureCurrentFrame(), playback.currentTime).then((res) => { if (!res) return; media.addAssets([res.asset]); setClips((prev) => [...prev, res.clip]); })}
        onAddAdjustment={() => setClips((prev) => [...prev, createAdjustmentClip({ start: playback.currentTime, duration: Math.max(1, duration - playback.currentTime) })])}
        onApplyTemplate={actions.applyTemplate}
        onReframe={() => void reframeSelectedClip({ clip: actions.selectedClip, assets, setAspect, onChangeClip: actions.patchClip, showToast })}
        multiExport={{
          onPng: () => exporter.exportFramePng(projectName),
          onAudio: (format) => void exportTimelineAudio({ stateRef, projectName, format, showToast }),
          onGif: () => void exportTimelineGif({ width: CANVAS_SIZE[aspect].w, height: CANVAS_SIZE[aspect].h, mediaEls: mediaEls.current, stateRef, frameOptions: playback.frameOptions, projectName, showToast, onProgress: setExportProgress, cancelledRef: exportCancelledRef, onDone: () => playback.drawAndSync(currentTimeRef.current, false) }),
        }}
      />
      <main className={`relative z-[1] flex min-h-0 flex-col min-[721px]:grid min-[721px]:grid-rows-1 ${
        collapsedPanels.media && collapsedPanels.inspector
          ? 'min-[721px]:grid-cols-1'
          : collapsedPanels.media
            ? 'min-[721px]:grid-cols-[minmax(0,1fr)_clamp(210px,var(--inspector-w),42vw)]'
            : collapsedPanels.inspector
              ? 'min-[721px]:grid-cols-[clamp(190px,var(--panel-w),36vw)_minmax(0,1fr)]'
              : 'min-[721px]:grid-cols-[clamp(190px,var(--panel-w),36vw)_minmax(0,1fr)_clamp(210px,var(--inspector-w),42vw)]'
      }`}>
        {!collapsedPanels.media && <MediaPanel assets={assets} onImportFiles={media.handleImportFiles}
          onGenerateSampleVideo={media.handleGenerateSampleVideo} onGenerateSampleImage={media.handleGenerateSampleImage}
          onAddToTimeline={actions.handleAddToTimeline} onDeleteAsset={media.handleDeleteAsset} generatingSample={media.generatingSample}
          recordingVoiceover={actions.voiceoverRecording} onToggleVoiceover={() => void actions.handleToggleVoiceover()}
          playhead={() => currentTimeRef.current} showToast={showToast} onRecorded={(asset, clip) => { media.addAssets([asset]); setClips((prev) => [...prev, clip]); }} />}
        <Stage ref={canvasRef} aspect={aspect} playing={playing} currentTime={currentTime} duration={duration}
          previewScale={previewScale} onPreviewScaleChange={setPreviewScale}
          onTogglePlay={togglePlay} onSeekStart={() => seek(0)} hasContent={hasContent}
          selection={selection} clip={actions.selectedClip} text={actions.selectedText}
          onChangeClip={actions.patchClip} onChangeText={actions.patchText} />
        {!collapsedPanels.inspector && <Inspector selection={selection} clip={actions.selectedClip} text={actions.selectedText}
          canSplit={actions.canSplit} showHints={loadSettings().showInterfaceHints} onChangeClip={actions.patchClip}
          onSpeedChange={actions.handleSpeedChange} currentTime={currentTime} onChangeText={actions.patchText}
          onDeleteSelection={actions.handleDeleteSelection} onSplit={actions.handleSplit}
          onRemoveSilence={(id, db, gap) => void actions.handleRemoveSilence(id, db, gap)}
          onNormalizeAudio={(id) => void actions.handleNormalizeAudio(id)} onAutoDuck={(id) => void actions.handleAutoDuck(id)}
          captionPreset={captions[0]?.preset ?? 'plain'}
          onCaptionPreset={(preset) => setCaptions((prev) => prev.map((c) => ({ ...c, preset })))} />}
      </main>
      {!collapsedPanels.timeline && <Timeline
        clips={clips}
        texts={[...texts, ...captions.map((caption) => ({ id: caption.id, text: caption.text, x: 0.5, y: 0.86, size: 30, color: 'white', start: caption.start, duration: caption.duration, animation: 'none' as const }))]}
        assetKindById={assetKindById} waveforms={media.waveforms} thumbs={media.thumbs} duration={duration}
        currentTime={currentTime} playing={playing} pxPerSec={pxPerSec} onPxPerSecChange={setPxPerSec}
        selection={selection} selectedIds={actions.selectedIds} onSelect={actions.handleSelect} onSeek={seek}
        onPatchClip={actions.patchClip} onPatchText={actions.patchText} onDropAsset={actions.handleDropAsset}
        snapEnabled={snapEnabled} onSnapEnabledChange={setSnapEnabled} markers={markers} onAddMarker={actions.addMarker}
        onRemoveMarker={actions.removeMarker} inPoint={inPoint} outPoint={outPoint} onSetInPoint={actions.setInPointAtPlayhead}
        onSetOutPoint={actions.setOutPointAtPlayhead} onClearRange={actions.clearRange} trackSettings={trackSettings}
        onTrackSettingsChange={setTrackSettings} rippleEnabled={rippleEnabled} onRippleEnabledChange={setRippleEnabled}
        onDetectBeats={() => void actions.handleDetectBeats()} onAutoCaptions={() => void actions.handleAutoCaptions()} onCancelAutoCaptions={actions.cancelAutoCaptions} autoCaptioning={actions.autoCaptioning}
      />}
      <div className="fixed bottom-4 right-4 z-[25] flex gap-1.5" aria-label="Workspace panels">
        <Button variant="ghost" size="sm" onClick={() => setCollapsedPanels((p) => ({ ...p, media: !p.media }))}>{collapsedPanels.media ? 'Show media' : 'Hide media'}</Button>
        <Button variant="ghost" size="sm" onClick={() => setCollapsedPanels((p) => ({ ...p, inspector: !p.inspector }))}>{collapsedPanels.inspector ? 'Show inspector' : 'Hide inspector'}</Button>
        <Button variant="ghost" size="sm" onClick={() => setCollapsedPanels((p) => ({ ...p, timeline: !p.timeline }))}>{collapsedPanels.timeline ? 'Show timeline' : 'Hide timeline'}</Button>
      </div>
      <Toaster />
      <CommandDialog open={commandOpen} onOpenChange={setCommandOpen}>
        <CommandInput placeholder="Search actions…" />
        <CommandList>
          <CommandEmpty>No matching action.</CommandEmpty>
          <CommandGroup heading="Actions">
            <CommandItem onSelect={() => { actions.handleAddText(); setCommandOpen(false); }}>Add text<CommandShortcut>Text</CommandShortcut></CommandItem>
            <CommandItem onSelect={() => { actions.addMarker(); setCommandOpen(false); }}>Add marker<CommandShortcut>M</CommandShortcut></CommandItem>
            <CommandItem onSelect={() => { actions.setInPointAtPlayhead(); setCommandOpen(false); }}>Set in point<CommandShortcut>I</CommandShortcut></CommandItem>
            <CommandItem onSelect={() => { actions.setOutPointAtPlayhead(); setCommandOpen(false); }}>Set out point<CommandShortcut>O</CommandShortcut></CommandItem>
            <CommandItem onSelect={() => { setSnapEnabled((value) => !value); setCommandOpen(false); }}>Toggle snapping<CommandShortcut>Snap</CommandShortcut></CommandItem>
            <CommandItem onSelect={() => { void project.saveToRecent(); setCommandOpen(false); }}>Save to recents<CommandShortcut>Ctrl+S</CommandShortcut></CommandItem>
            <CommandItem onSelect={() => { setCommandOpen(false); setTimeout(() => document.querySelector<HTMLButtonElement>('[data-export-trigger]')?.click(), 0); }}>Open export<CommandShortcut>Export</CommandShortcut></CommandItem>
          </CommandGroup>
        </CommandList>
      </CommandDialog>
      </motion.div>
    </AuthGate>
  );
}
