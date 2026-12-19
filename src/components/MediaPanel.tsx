import { useEffect, useRef, useState } from 'react';
import type { Clip, MediaAsset, MediaKind } from '../types';
import { clamp, formatClock } from '../util';
import { FilmIcon, MusicIcon, ImageIcon, PlusIcon, UploadIcon, SparklesIcon, ImagePlusIcon } from '../icons';
import RecorderModal from './RecorderModal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/* Persisted panel width. The CSS var is set on <html> so .workspace picks it up. */
const MEDIA_VAR = '--panel-w';
const MEDIA_KEY = 'clipforge-layout-media-width';
const MEDIA_DEFAULT = 292;
const MEDIA_MIN = 200;
const MEDIA_MAX = 520;

const readStoredWidth = (): number => {
  try {
    const raw = Number(localStorage.getItem(MEDIA_KEY));
    return Number.isFinite(raw) && raw >= MEDIA_MIN && raw <= MEDIA_MAX ? raw : MEDIA_DEFAULT;
  } catch {
    return MEDIA_DEFAULT;
  }
};

const persistWidth = (value: number) => {
  try { localStorage.setItem(MEDIA_KEY, String(value)); } catch { /* storage unavailable */ }
};

const KIND_ICON: Record<MediaKind, typeof FilmIcon> = { video: FilmIcon, audio: MusicIcon, image: ImageIcon };
const KIND_STYLE: Record<MediaKind, string> = {
  video: 'bg-blue/15 text-blue',
  audio: 'bg-green/15 text-green',
  image: 'bg-amber/15 text-amber',
};
const TrashGlyph = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" />
  </svg>
);

interface Props {
  assets: MediaAsset[];
  onImportFiles: (files: FileList | File[]) => void;
  onGenerateSampleVideo: () => void;
  onGenerateSampleImage: () => void;
  onAddToTimeline: (assetId: string) => void;
  onDeleteAsset: (assetId: string) => void;
  generatingSample: boolean;
  recordingVoiceover: boolean;
  onToggleVoiceover: () => void;
  /** A finished screen/webcam take; the caller adds it and places the clip. */
  onRecorded: (asset: MediaAsset, clip: Clip) => void;
  /** Timeline playhead at the moment the take finishes. */
  playhead: () => number;
  showToast: (message: string) => void;
}

export default function MediaPanel({
  assets,
  onImportFiles,
  onGenerateSampleVideo,
  onGenerateSampleImage,
  onAddToTimeline,
  onDeleteAsset,
  generatingSample,
  recordingVoiceover,
  onToggleVoiceover,
  onRecorded,
  playhead,
  showToast,
}: Props) {
  const [width, setWidth] = useState(readStoredWidth);
  const [kindFilter, setKindFilter] = useState<'all' | MediaKind>('all');
  const [query, setQuery] = useState('');
  const [recorderOpen, setRecorderOpen] = useState(false);
  const resizeRef = useRef<{ startX: number; startWidth: number } | null>(null);
  useEffect(() => {
    document.documentElement.style.setProperty(MEDIA_VAR, `${width}px`);
  }, [width]);

  const visibleAssets = assets.filter((asset) =>
    (kindFilter === 'all' || asset.kind === kindFilter)
    && asset.name.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <aside className="relative flex min-h-0 flex-col overflow-hidden border-r border-hairline bg-surface-1 max-[720px]:max-h-[34vh]" aria-label="Media browser">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="border-b border-hairline p-4">
          <h2 className="m-0 mb-3 flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.14em] text-ink-subtle">
            Media
            {assets.length > 0 && <span className="rounded-full bg-surface-3 px-1.5 py-0.5 text-[10px] font-bold text-ink">{assets.length}</span>}
          </h2>

          <label className="mb-3 flex cursor-pointer flex-col items-center gap-1.5 rounded-md border border-dashed border-hairline-strong bg-surface-2 px-3 py-5 text-center transition-colors hover:border-accent hover:bg-accent/10">
            <input
              type="file"
              accept="video/*,audio/*,image/*"
              multiple
              hidden
              onChange={(e) => {
                if (e.target.files?.length) onImportFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <UploadIcon size={22} strokeWidth={1.8} />
            <strong className="text-[13px] font-bold text-ink">Import media</strong>
            <span className="text-[11px] leading-relaxed text-ink-subtle">Click to browse or drop files —<br />video, audio, images</span>
          </label>

          <div className="mb-2 flex gap-2">
            <Button variant="ghost" size="sm" className="flex-1" onClick={onGenerateSampleVideo} disabled={generatingSample}>
              <SparklesIcon size={15} />
              {generatingSample ? 'Generating…' : 'Sample video'}
            </Button>
            <Button variant="ghost" size="sm" className="flex-1" onClick={onGenerateSampleImage} disabled={generatingSample}>
              <ImagePlusIcon size={15} />
              Sample image
            </Button>
          </div>

          <div className="mb-2 flex gap-2">
            <Button variant={recordingVoiceover ? 'destructive' : 'ghost'} size="sm" className="flex-1" onClick={onToggleVoiceover} aria-pressed={recordingVoiceover}>
              <MusicIcon size={15} />
              {recordingVoiceover ? 'Stop recording' : 'Record voiceover'}
            </Button>
          </div>

          <div className="flex gap-2">
            <Button variant="ghost" size="sm" className="flex-1" onClick={() => setRecorderOpen(true)}>
              <FilmIcon size={15} />
              Record screen
            </Button>
          </div>

          {assets.length > 0 && (
            <>
              <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Filter media by type">
                {(['all', 'video', 'audio', 'image'] as const).map((kind) => (
                  <button
                    key={kind}
                    aria-pressed={kindFilter === kind}
                    onClick={() => setKindFilter(kind)}
                    className={
                      kindFilter === kind
                        ? 'rounded-full border border-accent bg-accent px-2 py-0.5 text-[10px] font-bold text-on-accent'
                        : 'rounded-full border border-hairline-strong bg-surface-2 px-2 py-0.5 text-[10px] font-bold text-ink-muted transition-colors hover:border-accent hover:text-ink'
                    }
                  >
                    {kind === 'all' ? 'All' : kind[0].toUpperCase() + kind.slice(1)}
                  </button>
                ))}
              </div>
              <Input
                className="mt-2"
                type="search"
                placeholder="Search media…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Search media by name"
              />
            </>
          )}

          {assets.length > 0 ? (
            visibleAssets.length > 0 ? (
              <ul className="m-0 mt-2 grid list-none gap-1 p-0">
                {visibleAssets.map((asset) => {
                  const KindIcon = KIND_ICON[asset.kind];
                  return (
                    <li key={asset.id} draggable
                      className="group flex min-w-0 items-center gap-2 rounded-sm border border-transparent px-1.5 py-1.5 transition-colors hover:border-hairline hover:bg-surface-2"
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/x-clipforge-asset', asset.id);
                        e.dataTransfer.effectAllowed = 'copy';
                      }}
                    >
                      <div className={`grid size-8 shrink-0 place-items-center rounded-sm ${KIND_STYLE[asset.kind]}`} aria-hidden="true">
                        <KindIcon size={19} strokeWidth={1.8} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[12px] font-semibold text-ink" title={asset.name}>{asset.name}</div>
                        <div className="truncate text-[10px] text-ink-subtle tabular-nums">
                          {asset.kind} · {formatClock(asset.duration)}{asset.width ? ` · ${asset.width}×${asset.height}` : ''}
                        </div>
                      </div>
                      <Button variant="ghost" size="icon" className="size-7 shrink-0" onClick={() => onDeleteAsset(asset.id)} title={`Remove ${asset.name}`} aria-label={`Remove ${asset.name} from the project`}>
                        <TrashGlyph />
                      </Button>
                      <Button variant="ghost" size="icon" className="size-7 shrink-0" onClick={() => onAddToTimeline(asset.id)} title="Add to timeline" aria-label={`Add ${asset.name} to timeline`}>
                        <PlusIcon size={16} strokeWidth={2.4} />
                      </Button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="mt-3 text-[11px] text-ink-subtle">No media matches that filter.</p>
            )
          ) : (
            <div className="mt-4 grid justify-items-center gap-2 text-center text-[12px] text-ink-muted">
              <div className="grid size-14 place-items-center rounded-lg border border-dashed border-hairline-strong bg-surface-2 text-accent">
                <FilmIcon size={26} strokeWidth={1.6} />
              </div>
              <p className="m-0"><b className="text-ink">No media yet</b></p>
              <p className="m-0 leading-relaxed">Import files or generate a sample. Everything is processed in your browser.</p>
            </div>
          )}
        </div>

        <div className="mx-4 my-4 rounded-md border border-hairline bg-surface-2 px-3 py-2.5 text-[10.5px] leading-relaxed text-ink-subtle">
          ClipForge is free and open source (MIT). Independent project — not affiliated with or endorsed by CapCut or ByteDance.
          All media stays on your device; nothing is uploaded.
        </div>
      </div>
      <div
        className="absolute inset-y-0 right-0 z-20 w-[7px] cursor-col-resize touch-none bg-transparent outline-none after:absolute after:inset-y-0 after:left-1/2 after:w-px after:-translate-x-1/2 after:bg-hairline-strong after:transition-colors hover:after:bg-accent focus-visible:after:bg-accent"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize media panel"
        aria-valuemin={MEDIA_MIN}
        aria-valuemax={MEDIA_MAX}
        aria-valuenow={Math.round(width)}
        tabIndex={0}
        title="Drag to resize the media panel · double-click to reset"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          resizeRef.current = { startX: e.clientX, startWidth: width };
        }}
        onPointerMove={(e) => {
          const r = resizeRef.current;
          if (!r) return;
          setWidth(clamp(r.startWidth + (e.clientX - r.startX), MEDIA_MIN, MEDIA_MAX));
        }}
        onPointerUp={(e) => {
          const r = resizeRef.current;
          if (!r) return;
          resizeRef.current = null;
          const value = clamp(r.startWidth + (e.clientX - r.startX), MEDIA_MIN, MEDIA_MAX);
          setWidth(value);
          persistWidth(value);
          try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* already released */ }
        }}
        onPointerCancel={() => { resizeRef.current = null; }}
        onDoubleClick={() => { setWidth(MEDIA_DEFAULT); persistWidth(MEDIA_DEFAULT); }}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 48 : 16;
          let next: number | null = null;
          if (e.key === 'ArrowRight') next = width + step;
          else if (e.key === 'ArrowLeft') next = width - step;
          else if (e.key === 'Home') next = MEDIA_DEFAULT;
          if (next === null) return;
          e.preventDefault();
          const value = clamp(next, MEDIA_MIN, MEDIA_MAX);
          setWidth(value);
          persistWidth(value);
        }}
      />
      {recorderOpen && (
        <RecorderModal onClose={() => setRecorderOpen(false)} onRecorded={onRecorded} playhead={playhead} showToast={showToast} />
      )}
    </aside>
  );
}
