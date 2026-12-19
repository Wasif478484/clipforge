import type { Aspect } from '../types';
import type { VideoTemplate } from '../lib/templates';
import { Logo, TypeIcon } from '../icons';
import type { ReactNode } from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import type { StorageDiagnostics } from '../lib/storage';
import { formatBytes } from '../lib/storage';
import { isFfmpegLoaded } from '../lib/exporter';
import ExportLoader from './ExportLoader';
import { ACCENT } from '../theme';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';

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

const STICKERS = ['😀', '😂', '🥹', '😍', '🤩', '😎', '🥳', '🔥', '⭐', '❤️', '💯', '👍', '🎉', '✨'];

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

function Tip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

export default function TopBar({
  projectName, onProjectNameChange, aspect, onAspectChange, onExport, onExportMp4,
  onCancelExport, onAddText, onAddSticker, onHome, onUndo, onRedo, onSaveProject, onSaveToRecent,
  onLoadProject, exportProgress, mp4Busy, canExport, defaultExportFormat = 'webm',
  storageStatus, onImportCaptions, onExportCaptions, saveState = 'saved', onCommandPalette, onShare, shareBusy = false,
  onFreezeFrame, onAddAdjustment, onApplyTemplate, onReframe, multiExport,
}: Props) {
  const [exportFormat, setExportFormat] = useState<'webm' | 'mp4'>(defaultExportFormat);  const [quality, setQuality] = useState<ExportQuality>('1080p');
  const [bitrate, setBitrate] = useState(8_000_000);
  const [showExport, setShowExport] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const loadInputRef = useRef<HTMLInputElement | null>(null);
  const captionsInputRef = useRef<HTMLInputElement | null>(null);
  const templatesLabelId = useId();
  const exporting = exportProgress !== null || mp4Busy;
  const statusLabel = { saved: 'Saved', saving: 'Saving…', unsaved: 'Unsaved changes', failed: 'Save failed' }[saveState];
  const saveDot = saveState === 'failed' ? 'bg-destructive' : saveState === 'saved' ? 'bg-success' : 'bg-amber';
  const storageLabel = storageStatus?.available
    ? `${storageStatus.isLow ? 'Low storage' : 'Storage'} · ${formatBytes(storageStatus.freeBytes)} free`
    : 'Storage unavailable';

  const startExport = () => {
    setShowExport(false);
    if (exportFormat === 'mp4') onExportMp4(quality, bitrate);
    else onExport(quality, bitrate);
  };

  // `?` toggles the shortcut sheet anywhere outside a text field; the Dialog
  // itself handles Escape and focus return.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (event.key === '?') { event.preventDefault(); setShowShortcuts((value) => !value); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <TooltipProvider>
      <header className="z-20 flex h-14 shrink-0 items-center gap-1.5 border-b border-hairline bg-surface-1/90 px-3 backdrop-blur-md">
        <div className="flex shrink-0 items-center gap-2.5 whitespace-nowrap text-[17px] font-extrabold tracking-wide" title="ClipForge - open-source video editor">
          <Logo size={24} />Clip<span className="text-accent">Forge</span>
        </div>
        {onHome && <Button variant="ghost" size="sm" onClick={onHome}>Home</Button>}
        <div className="flex min-w-0 flex-[0_1_240px] items-center gap-2">
          <Input
            className="h-8 w-0 min-w-0 flex-1 border-transparent bg-transparent px-2.5 text-[13px] font-semibold hover:border-hairline focus-visible:border-accent focus-visible:bg-surface-2 focus-visible:ring-0"
            value={projectName}
            onChange={(e) => onProjectNameChange(e.target.value)}
            aria-label="Project name"
            spellCheck={false}
          />
          <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-bold text-ink-muted" role="status" title={statusLabel}>
            <span className={cn('size-1.5 rounded-full', saveDot)} />
            <span className="hidden 2xl:inline">{statusLabel}</span>
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1 [&_button]:px-2">
          {onUndo && <Tip label="Undo (Ctrl+Z)"><Button variant="ghost" size="sm" onClick={onUndo}>Undo</Button></Tip>}
          {onRedo && <Tip label="Redo (Ctrl+Shift+Z)"><Button variant="ghost" size="sm" onClick={onRedo}>Redo</Button></Tip>}
          <Tip label="Add a text layer"><Button variant="ghost" size="sm" onClick={onAddText}><TypeIcon size={15} />Text</Button></Tip>
          {onFreezeFrame && <Tip label="Capture the current frame as an image clip"><Button variant="ghost" size="sm" onClick={onFreezeFrame}>Freeze</Button></Tip>}
          {onAddAdjustment && <Tip label="Add a filter adjustment layer on V2"><Button variant="ghost" size="sm" onClick={onAddAdjustment}>Adjust</Button></Tip>}
          {onApplyTemplate && (
            <div className="sticker-wrap">
              <span id={templatesLabelId} className="sr-only">Starter templates</span>
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" className="data-[state=open]:border-accent data-[state=open]:text-accent">Templates ▾</Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent aria-labelledby={templatesLabelId} align="start" className="w-[230px]">
                {STARTER_TEMPLATES.map((template) => (
                  <DropdownMenuItem key={template.id} onSelect={() => onApplyTemplate(template)} className="flex-col items-start gap-0.5">
                    <strong className="text-[12px]">{template.name}</strong>
                    <span className="text-[10.5px] font-normal text-ink-subtle">{template.desc}</span>
                  </DropdownMenuItem>
                ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}
          {onAddSticker && (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="data-[state=open]:border-accent data-[state=open]:text-accent">Sticker ▾</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="grid grid-cols-5 gap-0.5">
                {STICKERS.map((emoji) => (
                  <DropdownMenuItem key={emoji} onSelect={() => onAddSticker(emoji)} className="size-8 justify-center p-0 text-[17px]" title={`Add ${emoji}`}>
                    {emoji}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        {storageStatus && (
          <div
            className={cn(
              'hidden shrink-0 items-center gap-1.5 rounded-full border px-1.5 py-1 text-[11px] font-bold md:inline-flex 2xl:gap-2 2xl:px-2.5',
              storageStatus.isLow ? 'border-destructive/35 bg-destructive/10 text-destructive' : 'border-hairline-strong bg-surface-2 text-ink-muted',
            )}
            title={storageLabel}
          >
            <span className={cn('size-2 rounded-full', storageStatus.isLow ? 'bg-destructive' : 'bg-success')} />
            <span className="hidden 2xl:inline">{storageLabel}</span>
          </div>
        )}
        <div className="min-w-0 flex-1" />
        {onCommandPalette && (
          <Tip label="Command palette (Ctrl/Cmd+K)">
            <Button variant="ghost" size="sm" className="font-mono" onClick={onCommandPalette}>⌘K</Button>
          </Tip>
        )}
        <Tip label="Keyboard shortcuts (?)">
          <Button variant="ghost" size="sm" onClick={() => setShowShortcuts(true)} aria-label="Keyboard shortcuts">?</Button>
        </Tip>
        <div className="flex shrink-0 items-center gap-0.5 rounded-full border border-hairline-strong bg-surface-1 p-0.5" role="group" aria-label="Aspect ratio">
          {(['16:9', '9:16', '1:1'] as Aspect[]).map((a) => (
            <button
              key={a}
              aria-pressed={aspect === a}
              onClick={() => onAspectChange(a)}
              className={cn(
                'rounded-full px-2 py-0.5 text-[11px] font-bold text-ink-muted transition-colors hover:text-ink',
                aspect === a && 'bg-accent text-on-accent hover:text-on-accent',
              )}
            >
              {a}
            </button>
          ))}
        </div>
        {onReframe && <Tip label="Auto-pan the selected clip to 9:16 using subject tracking"><Button variant="ghost" size="sm" onClick={onReframe}>Reframe 9:16</Button></Tip>}
        {exporting && <Button variant="destructive" size="sm" onClick={onCancelExport}>Cancel</Button>}
        <Button size="sm" onClick={() => setShowExport(true)} disabled={!canExport || exporting} data-export-trigger>
          {exporting ? <><ExportLoader size={16} /> {Math.round((exportProgress ?? 0) * 100)}%</> : 'Export'}
        </Button>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" aria-label="More project actions">•••</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {onSaveProject && <DropdownMenuItem onSelect={onSaveProject}>Save project file</DropdownMenuItem>}
            {onSaveToRecent && <DropdownMenuItem onSelect={() => void onSaveToRecent()}>Save to recents</DropdownMenuItem>}
            {onShare && <DropdownMenuItem disabled={shareBusy} onSelect={onShare}>{shareBusy ? 'Publishing…' : 'Share link…'}</DropdownMenuItem>}
            {(onLoadProject || onImportCaptions || onExportCaptions) && <DropdownMenuSeparator />}
            {onLoadProject && <DropdownMenuItem onSelect={() => loadInputRef.current?.click()}>Load project</DropdownMenuItem>}
            {onImportCaptions && <DropdownMenuItem onSelect={() => captionsInputRef.current?.click()}>Import captions</DropdownMenuItem>}
            {onExportCaptions && (
              <>
                <DropdownMenuItem onSelect={() => onExportCaptions('srt')}>Export SRT</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onExportCaptions('vtt')}>Export VTT</DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        {onLoadProject && (
          <input ref={loadInputRef} type="file" accept=".clipforge.json,application/json" hidden
            onChange={(e) => { if (e.target.files?.[0]) onLoadProject(e.target.files[0]); e.target.value = ''; }} />
        )}
        {onImportCaptions && (
          <input ref={captionsInputRef} type="file" accept=".srt,.vtt,text/vtt,application/x-subrip" hidden
            onChange={(e) => { if (e.target.files?.[0]) onImportCaptions(e.target.files[0]); e.target.value = ''; }} />
        )}
      </header>

      <Dialog open={showExport} onOpenChange={setShowExport}>
        <DialogContent aria-labelledby="export-title">
          <DialogHeader>
            <div className="grid gap-1">
              <DialogTitle id="export-title">Export video</DialogTitle>
              <DialogDescription>Choose a delivery format for your local render.</DialogDescription>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setShowExport(false)}>Close</Button>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="export-format">Format</Label>
              <Select value={exportFormat} onValueChange={(v) => setExportFormat(v as 'webm' | 'mp4')}>
                <SelectTrigger id="export-format"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="webm">WebM</SelectItem>
                  <SelectItem value="mp4">MP4</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="export-quality">Resolution</Label>
              <Select value={quality} onValueChange={(v) => setQuality(v as ExportQuality)}>
                <SelectTrigger id="export-quality"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="720p">720p</SelectItem>
                  <SelectItem value="1080p">1080p</SelectItem>
                  <SelectItem value="4K">4K</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="export-bitrate">Bitrate</Label>
              <Select value={String(bitrate)} onValueChange={(v) => setBitrate(Number(v))}>
                <SelectTrigger id="export-bitrate"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="2000000">Low</SelectItem>
                  <SelectItem value="8000000">Medium</SelectItem>
                  <SelectItem value="16000000">High</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col justify-center gap-1 rounded-md border border-hairline bg-surface-2 px-3 py-2">
              <strong className="text-[12px] tabular-nums">{quality} · {aspect}</strong>
              <span className="text-[11px] leading-relaxed text-ink-muted">Estimated output depends on duration, motion, and bitrate.</span>
              <span className="text-[11px] text-ink-subtle">Export runs locally on this device.</span>
            </div>
          </div>
          {multiExport && (
            <div className="grid gap-2" role="group" aria-label="Quick exports">
              <div className="flex flex-wrap gap-2">
                <Button variant="ghost" size="sm" disabled={exporting} onClick={() => { setShowExport(false); multiExport.onPng(); }}>Save frame (PNG)</Button>
                <Button variant="ghost" size="sm" disabled={exporting} onClick={() => { setShowExport(false); multiExport.onAudio('wav'); }}>Audio (WAV)</Button>
                {isFfmpegLoaded() && <Button variant="ghost" size="sm" disabled={exporting} onClick={() => { setShowExport(false); multiExport.onAudio('mp3'); }}>Audio (MP3)</Button>}
                <Button variant="ghost" size="sm" disabled={exporting} onClick={() => { setShowExport(false); multiExport.onGif(); }}>Animated GIF</Button>
              </div>
              <span className="text-[11px] leading-relaxed text-ink-subtle">
                {isFfmpegLoaded()
                  ? 'GIF: 12 fps, 480 px wide, first 10 s of the timeline.'
                  : 'GIF: 12 fps, 480 px wide, first 10 s. MP3 unlocks once the FFmpeg core is loaded (first GIF export).'}
              </span>
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setShowExport(false)}>Cancel</Button>
            <Button onClick={startExport}>Start export</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showShortcuts} onOpenChange={setShowShortcuts}>
        <DialogContent aria-labelledby="shortcuts-title">
          <DialogHeader>
            <div className="grid gap-1">
              <DialogTitle id="shortcuts-title">Keyboard shortcuts</DialogTitle>
              <DialogDescription>Everything the editor listens for.</DialogDescription>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setShowShortcuts(false)}>Close</Button>
          </DialogHeader>
          <dl className="grid gap-1.5">
            {SHORTCUTS.map(([keys, label]) => (
              <div key={keys} className="flex items-center justify-between gap-4 rounded-sm px-1 py-1 text-[12px]">
                <dt><span className="inline-block rounded border border-hairline-strong bg-surface-3 px-1.5 font-mono text-[10.5px] text-ink">{keys}</span></dt>
                <dd className="m-0 text-right text-ink-muted">{label}</dd>
              </div>
            ))}
          </dl>
        </DialogContent>
      </Dialog>
    </TooltipProvider>
  );
}

