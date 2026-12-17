import type { Aspect } from '../types';
import type { VideoTemplate } from '../lib/templates';
import { Logo, TypeIcon } from '../icons';
import { ACCENT } from '../theme';
import { useEffect, useRef, useState } from 'react';
import type { StorageDiagnostics } from '../lib/storage';
import { formatBytes } from '../lib/storage';
import { isFfmpegLoaded } from '../lib/exporter';
import ExportLoader from './ExportLoader';

interface Props {
  projectName: string;
  onProjectNameChange: (name: string) => void;
  aspect: Aspect;
  onAspectChange: (aspect: Aspect) => void;
  onExport: (quality: ExportQuality, bitrate: number) => void;
  onExportMp4: (quality: ExportQuality, bitrate: number) => void;
  onCancelExport: () => void;
  onAddText: () => void;
  onAddSticker?: (emoji: string) => void;
  onHome?: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onSaveProject?: () => void;
  onSaveToRecent?: () => void;
  onLoadProject?: (file: File) => void;
  exportProgress: number | null;
  mp4Busy: boolean;
  canExport: boolean;
  defaultExportFormat?: 'webm' | 'mp4';
  storageStatus?: StorageDiagnostics | null;
  onImportCaptions?: (file: File) => void;
  onExportCaptions?: (format: 'srt' | 'vtt') => void;
  saveState?: 'saved' | 'saving' | 'unsaved' | 'failed';
  onCommandPalette?: () => void;
  onShare?: () => void;
  shareBusy?: boolean;
  onFreezeFrame?: () => void;
  onAddAdjustment?: () => void;
  onApplyTemplate?: (template: VideoTemplate) => void;
  onReframe?: () => void;
  /** Side exports offered next to the video export dialog. */
  multiExport?: {
    onPng: () => void;
    onAudio: (format: 'wav' | 'mp3') => void;
    onGif: () => void;
  };
}

export type ExportQuality = '720p' | '1080p' | '4K';

/** Local starter templates reusing the existing template apply flow. */
const STARTER_TEMPLATES: VideoTemplate[] = [
  { id: 'reels-hook', name: 'Reels Hook', desc: '9:16 · hook, retain, payoff', aspect: '9:16', tag: '9:16',
    scaffold: { kicker: 'W A I T   F O R   I T', title: '3-SECOND HOOK', subtitle: 'Open with the payoff, then explain', handle: '@you', accent: ACCENT } },
  { id: 'split-reaction', name: 'Split-Screen Reaction', desc: '16:9 · side-by-side reaction', aspect: '16:9', tag: '16:9',
    scaffold: { kicker: 'R E A C T I O N', title: 'LEFT: CLIP · RIGHT: YOU', subtitle: 'Drop both sources and scale them side by side', handle: '@you', accent: ACCENT } },
  { id: 'podcast-clip', name: 'Podcast Clip', desc: '9:16 · quote-first vertical cut', aspect: '9:16', tag: '9:16',
    scaffold: { kicker: 'F R O M   T H E   P O D C A S T', title: '"THE ONE-LINE QUOTE"', subtitle: 'Speaker name · Episode 12', handle: '@you', accent: ACCENT } },
];

/** The shortcuts the editor actually registers (see useKeyboardShortcuts + ruler). */
const SHORTCUTS: [string, string][] = [
  ['Space', 'Play / pause'],
  ['Ctrl + Z', 'Undo'],
  ['Ctrl + Shift + Z / Ctrl + Y', 'Redo'],
  ['Ctrl + S', 'Save to recents'],
  ['Ctrl + C / Ctrl + V', 'Copy / paste clips'],
  ['Ctrl + D', 'Duplicate selection'],
  ['Ctrl + B', 'Split clip at playhead'],
  ['Ctrl + K', 'Command palette'],
  ['Delete / Backspace', 'Delete selection'],
  ['← / →', 'Nudge playhead (ruler focused)'],
  ['Shift + drag', 'Marquee-select clips on a lane'],
  ['?', 'Toggle this sheet'],
];

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const focusablesIn = (root: HTMLElement): HTMLElement[] =>
  Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.tabIndex >= 0);

export default function TopBar({
  projectName, onProjectNameChange, aspect, onAspectChange, onExport, onExportMp4,
  onCancelExport, onAddText, onAddSticker, onHome, onUndo, onRedo, onSaveProject, onSaveToRecent,
  onLoadProject, exportProgress, mp4Busy, canExport, defaultExportFormat = 'webm',
  storageStatus, onImportCaptions, onExportCaptions, saveState = 'saved', onCommandPalette, onShare, shareBusy = false,
  onFreezeFrame, onAddAdjustment, onApplyTemplate, onReframe, multiExport,
}: Props) {
  const [exportFormat, setExportFormat] = useState<'webm' | 'mp4'>(defaultExportFormat);
  const [quality, setQuality] = useState<ExportQuality>('1080p');
  const [bitrate, setBitrate] = useState(8_000_000);
  const [showExport, setShowExport] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const [showStickers, setShowStickers] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const exportButtonRef = useRef<HTMLButtonElement | null>(null);
  const exportDialogRef = useRef<HTMLElement | null>(null);
  const moreButtonRef = useRef<HTMLButtonElement | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const templatesButtonRef = useRef<HTMLButtonElement | null>(null);
  const templatesMenuRef = useRef<HTMLDivElement | null>(null);
  const exporting = exportProgress !== null || mp4Busy;
  const statusLabel = { saved: 'Saved', saving: 'Saving…', unsaved: 'Unsaved changes', failed: 'Save failed' }[saveState];
  const storageLabel = storageStatus?.available
    ? `${storageStatus.isLow ? 'Low storage' : 'Storage'} · ${formatBytes(storageStatus.freeBytes)} free`
    : 'Storage unavailable';

  const startExport = () => {
    setShowExport(false);
    if (exportFormat === 'mp4') onExportMp4(quality, bitrate);
    else onExport(quality, bitrate);
  };

  // Export dialog: focus the first control, trap Tab, close on Escape,
  // and hand focus back to the Export button on close.
  useEffect(() => {
    if (!showExport) return;
    const dialog = exportDialogRef.current;
    if (!dialog) return;
    const trigger = exportButtonRef.current;
    focusablesIn(dialog)[0]?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setShowExport(false);
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusablesIn(dialog);
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    dialog.addEventListener('keydown', onKeyDown);
    return () => {
      dialog.removeEventListener('keydown', onKeyDown);
      trigger?.focus();
    };
  }, [showExport]);

  // `?` toggles the shortcut sheet anywhere outside a text field; Escape closes it.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (event.key === '?') { event.preventDefault(); setShowShortcuts((value) => !value); }
      else if (event.key === 'Escape') setShowShortcuts(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // ••• menu: close on Escape (returning focus to the trigger) or outside click.
  useEffect(() => {
    if (!showMore) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (moreMenuRef.current?.contains(target) || moreButtonRef.current?.contains(target)) return;
      setShowMore(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setShowMore(false);
      moreButtonRef.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [showMore]);

  // Templates menu: close on Escape (returning focus to the trigger) or outside click.
  useEffect(() => {
    if (!showTemplates) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (templatesMenuRef.current?.contains(target) || templatesButtonRef.current?.contains(target)) return;
      setShowTemplates(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setShowTemplates(false);
      templatesButtonRef.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [showTemplates]);

  return (
    <>
      <header className="topbar">
        <div className="brand" title="ClipForge - open-source video editor"><Logo size={24} />Clip<span className="dot">Forge</span></div>
        {onHome && <button className="btn ghost small" onClick={onHome}>Home</button>}
        <div className="project-group">
          <input className="project-name" value={projectName} onChange={(e) => onProjectNameChange(e.target.value)} aria-label="Project name" spellCheck={false} />
          <span className={`save-state ${saveState}`} role="status"><span className="save-state-dot" />{statusLabel}</span>
        </div>
        <div className="toolbar-group">
          {onUndo && <button className="btn ghost small" onClick={onUndo} title="Undo (Ctrl+Z)">Undo</button>}
          {onRedo && <button className="btn ghost small" onClick={onRedo} title="Redo (Ctrl+Shift+Z)">Redo</button>}
          <button className="btn ghost small" onClick={onAddText}><TypeIcon size={15} />Text</button>
          {onFreezeFrame && <button className="btn ghost small" onClick={onFreezeFrame} title="Capture the current frame as an image clip at the playhead">Freeze</button>}
          {onAddAdjustment && <button className="btn ghost small" onClick={onAddAdjustment} title="Add a filter adjustment layer on V2">Adjust</button>}
          {onApplyTemplate && (
            <div className="sticker-wrap">
              <button ref={templatesButtonRef} className={`btn ghost small${showTemplates ? ' active' : ''}`} onClick={() => setShowTemplates((value) => !value)} aria-expanded={showTemplates} aria-haspopup="menu" title="Starter templates">
                Templates ▾
              </button>
              {showTemplates && (
                <div ref={templatesMenuRef} className="sticker-menu template-menu" role="menu" aria-label="Starter templates">
                  {STARTER_TEMPLATES.map((template) => (
                    <button key={template.id} role="menuitem" className="template-item" onClick={() => { onApplyTemplate(template); setShowTemplates(false); }}>
                      <strong>{template.name}</strong>
                      <span>{template.desc}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {onAddSticker && (
            <div className="sticker-wrap">
              <button
                className={`btn ghost small${showStickers ? ' active' : ''}`}
                onClick={() => setShowStickers((value) => !value)}
                aria-expanded={showStickers}
                aria-haspopup="menu"
                title="Add an emoji sticker to the canvas"
              >
                Sticker ▾
              </button>
              {showStickers && (
                <div className="sticker-menu" role="menu">
                  {['😀', '😂', '🥹', '😍', '🤩', '😎', '🥳', '🔥', '⭐', '❤️', '💯', '👍', '🎉', '✨'].map((emoji) => (
                    <button
                      key={emoji}
                      role="menuitem"
                      className="sticker-item"
                      onClick={() => { onAddSticker(emoji); setShowStickers(false); }}
                      title={`Add ${emoji}`}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
        {storageStatus && <div className={`storage-indicator ${storageStatus.isLow ? 'warning' : ''}`} title={storageLabel}><span className="storage-dot" /><span>{storageLabel}</span></div>}
        <div className="spacer" />
        {onCommandPalette && <button className="btn ghost small command-trigger" onClick={onCommandPalette} title="Open command palette (Ctrl/Cmd+K)">⌘K</button>}
        <button className="btn ghost small" onClick={() => setShowShortcuts(true)} aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)">?</button>
        <div className="segmented" role="group" aria-label="Aspect ratio">
          {(['16:9', '9:16', '1:1'] as Aspect[]).map((a) => <button key={a} className={aspect === a ? 'active' : ''} onClick={() => onAspectChange(a)}>{a}</button>)}
        </div>
        {onReframe && <button className="btn ghost small" onClick={onReframe} title="Auto-pan the selected clip to 9:16 using subject tracking">Reframe 9:16</button>}
        {exporting && <button className="btn danger small" onClick={onCancelExport}>Cancel</button>}
        <button ref={exportButtonRef} className="btn" onClick={() => setShowExport(true)} disabled={!canExport || exporting}>
          {exporting ? <><ExportLoader size={16} /> {Math.round((exportProgress ?? 0) * 100)}%</> : 'Export'}
        </button>
        <button
          ref={moreButtonRef}
          className="btn ghost small more-button"
          onClick={() => setShowMore((value) => !value)}
          aria-haspopup="menu"
          aria-expanded={showMore}
          aria-controls="topbar-more-menu"
          aria-label="More project actions"
        >•••</button>
        {showMore && (
          <div className="topbar-menu" id="topbar-more-menu" role="menu" aria-label="Project actions" ref={moreMenuRef}>
            {onSaveProject && <button role="menuitem" onClick={onSaveProject}>Save project file</button>}
            {onSaveToRecent && <button role="menuitem" onClick={() => void onSaveToRecent()}>Save to recents</button>}
            {onShare && <button role="menuitem" onClick={onShare} disabled={shareBusy}>{shareBusy ? 'Publishing…' : 'Share link…'}</button>}
            {onLoadProject && <label role="menuitem">Load project<input type="file" accept=".clipforge.json,application/json" hidden onChange={(e) => { if (e.target.files?.[0]) onLoadProject(e.target.files[0]); e.target.value = ''; }} /></label>}
            {onImportCaptions && <label role="menuitem">Import captions<input type="file" accept=".srt,.vtt,text/vtt,application/x-subrip" hidden onChange={(e) => { if (e.target.files?.[0]) onImportCaptions(e.target.files[0]); e.target.value = ''; }} /></label>}
            {onExportCaptions && <><button role="menuitem" onClick={() => onExportCaptions('srt')}>Export SRT</button><button role="menuitem" onClick={() => onExportCaptions('vtt')}>Export VTT</button></>}
          </div>
        )}
      </header>
      {showExport && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setShowExport(false); }}>
          <section ref={exportDialogRef} className="modal export-dialog" role="dialog" aria-modal="true" aria-labelledby="export-title">
            <div className="modal-head"><div><h2 id="export-title">Export video</h2><p>Choose a delivery format for your local render.</p></div><button className="btn ghost small" onClick={() => setShowExport(false)}>Close</button></div>
            <div className="export-grid">
              <label>Format<select value={exportFormat} onChange={(e) => setExportFormat(e.target.value as 'webm' | 'mp4')}><option value="webm">WebM</option><option value="mp4">MP4</option></select></label>
              <label>Resolution<select value={quality} onChange={(e) => setQuality(e.target.value as ExportQuality)}><option value="720p">720p</option><option value="1080p">1080p</option><option value="4K">4K</option></select></label>
              <label>Bitrate<select value={bitrate} onChange={(e) => setBitrate(Number(e.target.value))}><option value={2_000_000}>Low</option><option value={8_000_000}>Medium</option><option value={16_000_000}>High</option></select></label>
              <div className="export-estimate"><strong>{quality} · {aspect}</strong><span>Estimated output depends on duration, motion, and bitrate.</span><span className="muted-note">Export runs locally on this device.</span></div>
            </div>
            {multiExport && (
              <div className="export-quick" role="group" aria-label="Quick exports">
                <button className="btn ghost small" disabled={exporting} onClick={() => { setShowExport(false); multiExport.onPng(); }}>Save frame (PNG)</button>
                <button className="btn ghost small" disabled={exporting} onClick={() => { setShowExport(false); multiExport.onAudio('wav'); }}>Audio (WAV)</button>
                {isFfmpegLoaded() && <button className="btn ghost small" disabled={exporting} onClick={() => { setShowExport(false); multiExport.onAudio('mp3'); }}>Audio (MP3)</button>}
                <button className="btn ghost small" disabled={exporting} onClick={() => { setShowExport(false); multiExport.onGif(); }}>Animated GIF</button>
                <span className="export-quick-note">
                  {isFfmpegLoaded()
                    ? 'GIF: 12 fps, 480 px wide, first 10 s of the timeline.'
                    : 'GIF: 12 fps, 480 px wide, first 10 s. MP3 unlocks once the FFmpeg core is loaded (first GIF export).'}
                </span>
              </div>
            )}
            <div className="modal-actions"><button className="btn ghost" onClick={() => setShowExport(false)}>Cancel</button><button className="btn" onClick={startExport}>Start export</button></div>
          </section>
        </div>
      )}
      {showShortcuts && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setShowShortcuts(false); }}>
          <section className="modal shortcuts-modal" role="dialog" aria-modal="true" aria-labelledby="shortcuts-title">
            <div className="modal-head">
              <div><h2 id="shortcuts-title">Keyboard shortcuts</h2><p>Everything the editor listens for.</p></div>
              <button className="btn ghost small" onClick={() => setShowShortcuts(false)}>Close</button>
            </div>
            <dl className="shortcut-grid">
              {SHORTCUTS.map(([keys, label]) => (
                <div key={keys}><dt><span className="kbd">{keys}</span></dt><dd>{label}</dd></div>
              ))}
            </dl>
          </section>
        </div>
      )}
    </>
  );
}
