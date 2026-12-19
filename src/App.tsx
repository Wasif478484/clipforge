import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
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
import { exportStagePng, exportTimelineAudio, exportTimelineGif } from './lib/exporter';

export default function App() {
  const { assets, clips, texts, projectName, aspect, selection, setAssets, setClips, setTexts, setProjectName, setAspect, setSelection } = useEditorStore();
  const [captions, setCaptions] = useState<Caption[]>([]);
  const [markers, setMarkers] = useState<TimelineMarker[]>([]);
  const [inPoint, setInPoint] = useState<number | null>(null);
  const [outPoint, setOutPoint] = useState<number | null>(null);
  const [trackSettings, setTrackSettings] = useState<TrackSettingsMap>({});
  const [rippleEnabled, setRippleEnabled] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [exportProgress, setExportProgress] = useState<number | null>(null);
  const [pxPerSec, setPxPerSec] = useState(45);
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

  const showToast = useCallback((message: string) => setToast(message), []);
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 3600);
    return () => window.clearTimeout(id);
  }, [toast]);

  const audio = useAudioGraph({ stateRef, mediaEls, currentTimeRef, clips, assets });
  const playback = usePlayback({
    canvasRef, mediaEls, stateRef, currentTimeRef, playingRef, exportRecorderRef, exportDestRef,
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
        <ErrorBoundary fallback={<div className="error-state">The image editor could not render. Return to the dashboard and try again.</div>}>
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
      <motion.div className="app" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, ease: [0.22, 0.8, 0.26, 1] }}>
      <TopBar
        projectName={projectName} onProjectNameChange={setProjectName} aspect={aspect} onAspectChange={setAspect}
        onExport={exporter.handleExport} onExportMp4={exporter.handleExportMp4} onCancelExport={exporter.cancelExport}
        onAddText={actions.handleAddText} onAddSticker={actions.handleAddSticker} onHome={() => setMode('home')}
        onUndo={history.undo} onRedo={history.redo} onSaveProject={project.handleSaveProject} onSaveToRecent={project.saveToRecent}
        onLoadProject={project.handleLoadProject} exportProgress={exportProgress} mp4Busy={exporter.mp4Busy} canExport={duration > 0}
        defaultExportFormat={loadSettings().defaultExportFormat} storageStatus={storageStatus}
        onImportCaptions={actions.importCaptions} onExportCaptions={actions.exportCaptions} saveState={project.saveState}
        onCommandPalette={() => setCommandOpen(true)} onShare={() => void exporter.handleShare()} shareBusy={exporter.sharing}
        onFreezeFrame={() => void freezeFrameClip(canvasRef.current, playback.currentTime).then((res) => { if (!res) return; media.addAssets([res.asset]); setClips((prev) => [...prev, res.clip]); })}
        onAddAdjustment={() => setClips((prev) => [...prev, createAdjustmentClip({ start: playback.currentTime, duration: Math.max(1, duration - playback.currentTime) })])}
        onApplyTemplate={actions.applyTemplate}
        onReframe={() => void reframeSelectedClip({ clip: actions.selectedClip, assets, setAspect, onChangeClip: actions.patchClip, showToast })}
        multiExport={{
          onPng: () => exportStagePng(canvasRef.current, projectName),
          onAudio: (format) => void exportTimelineAudio({ stateRef, projectName, format, showToast }),
          onGif: () => void exportTimelineGif({ width: canvasRef.current?.width ?? 1280, height: canvasRef.current?.height ?? 720, mediaEls: mediaEls.current, stateRef, frameOptions: playback.frameOptions, projectName, showToast, onProgress: setExportProgress, cancelledRef: exportCancelledRef, onDone: () => playback.drawAndSync(currentTimeRef.current, false) }),
        }}
      />
      <main className={`workspace${collapsedPanels.media ? ' media-collapsed' : ''}${collapsedPanels.inspector ? ' inspector-collapsed' : ''}`}>
        {!collapsedPanels.media && <MediaPanel assets={assets} onImportFiles={media.handleImportFiles}
          onGenerateSampleVideo={media.handleGenerateSampleVideo} onGenerateSampleImage={media.handleGenerateSampleImage}
          onAddToTimeline={actions.handleAddToTimeline} onDeleteAsset={media.handleDeleteAsset} generatingSample={media.generatingSample}
          recordingVoiceover={actions.voiceoverRecording} onToggleVoiceover={() => void actions.handleToggleVoiceover()}
          playhead={() => currentTimeRef.current} showToast={showToast} onRecorded={(asset, clip) => { media.addAssets([asset]); setClips((prev) => [...prev, clip]); }} />}
        <Stage ref={canvasRef} aspect={aspect} playing={playing} currentTime={currentTime} duration={duration}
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
        onDetectBeats={() => void actions.handleDetectBeats()} onAutoCaptions={() => void actions.handleAutoCaptions()} autoCaptioning={actions.autoCaptioning}
      />}
      <div className="workspace-dock" aria-label="Workspace panels">
        <button className="btn ghost small" onClick={() => setCollapsedPanels((p) => ({ ...p, media: !p.media }))}>{collapsedPanels.media ? 'Show media' : 'Hide media'}</button>
        <button className="btn ghost small" onClick={() => setCollapsedPanels((p) => ({ ...p, inspector: !p.inspector }))}>{collapsedPanels.inspector ? 'Show inspector' : 'Hide inspector'}</button>
        <button className="btn ghost small" onClick={() => setCollapsedPanels((p) => ({ ...p, timeline: !p.timeline }))}>{collapsedPanels.timeline ? 'Show timeline' : 'Hide timeline'}</button>
      </div>
      <AnimatePresence>
        {toast && (
          <motion.div className="toast" role="status" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} transition={{ duration: 0.25, ease: [0.22, 0.8, 0.26, 1] }}>
            {toast}
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence onExitComplete={() => { if (document.activeElement === document.body) document.querySelector<HTMLElement>('[data-command-trigger]')?.focus(); }}>
        {commandOpen && (
          <motion.div className="modal-backdrop" role="presentation" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} onMouseDown={(e) => { if (e.target === e.currentTarget) setCommandOpen(false); }}>
            <motion.section className="modal command-palette" role="dialog" aria-modal="true" aria-labelledby="command-title" initial={{ opacity: 0, scale: 0.96, y: 10 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.98, y: 6 }} transition={{ duration: 0.22, ease: [0.22, 0.8, 0.26, 1] }} onKeyDown={(event) => {
              if (event.key === 'Escape') { setCommandOpen(false); return; }
              if (event.key !== 'Tab') return;
              const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')).filter((el) => !el.hasAttribute('disabled') && el.tabIndex >= 0);
              if (items.length === 0) return;
              const first = items[0];
              const last = items[items.length - 1];
              if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
              else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
            }}>
            <h2 id="command-title">Command palette</h2>
            <p className="muted-note">Searchless quick actions for the editor.</p>
            <div className="command-list">
              <button autoFocus onClick={() => { actions.handleAddText(); setCommandOpen(false); }}>Add text <span>Text</span></button>
              <button onClick={() => { actions.addMarker(); setCommandOpen(false); }}>Add marker <span>M</span></button>
              <button onClick={() => { actions.setInPointAtPlayhead(); setCommandOpen(false); }}>Set in point <span>I</span></button>
              <button onClick={() => { actions.setOutPointAtPlayhead(); setCommandOpen(false); }}>Set out point <span>O</span></button>
              <button onClick={() => { setSnapEnabled((value) => !value); setCommandOpen(false); }}>Toggle snapping <span>Snap</span></button>
              <button onClick={() => { void project.saveToRecent(); setCommandOpen(false); }}>Save to recents <span>Ctrl+S</span></button>
              <button onClick={() => { setCommandOpen(false); setTimeout(() => document.querySelector<HTMLButtonElement>('[data-export-trigger]')?.click(), 0); }}>Open export <span>Export</span></button>
            </div>
            </motion.section>
          </motion.div>
        )}
      </AnimatePresence>
      </motion.div>
    </AuthGate>
  );
}
