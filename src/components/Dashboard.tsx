import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import {
  clearRecentProjects,
  deleteRecentProject,
  listRecentProjects,
  type RecentProject,
} from '../lib/recent';
import { loadSettings, resetSettings, saveSettings, type ClipForgeSettings } from '../lib/settings';
import { VIDEO_TEMPLATES, type VideoTemplate } from '../lib/templates';
import { cloudProjectsEnabled, deleteCloudProject, listCloudProjects, type CloudProject } from '../lib/cloudProjects';
import ExportLoader from './ExportLoader';
import {
  FilmIcon,
  ImageIcon,
  DownloadIcon,
  PlusIcon,
  TypeIcon,
  TrashIcon,
  FolderIcon,
  CloudIcon,
  ClockIcon,
  SparklesIcon,
  InfoIcon,
  BookIcon,
  ChevronDownIcon,
  LayoutGridIcon,
  PencilIcon,
  WandIcon,
  Logo,
} from '../icons';
import ErrorBoundary from './ErrorBoundary';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';

const HeroScene = lazy(() => import('../landing/hero-scene/HeroScene'));


interface Props {
  onNewVideo: () => void;
  onNewImage: () => void;
  onImportVideo: (files: FileList | File[]) => void;
  onImportImage: (files: FileList | File[]) => void;
  onApplyTemplate: (t: VideoTemplate) => void;
  onOpenRecent: (r: RecentProject) => void;
}

const RELEASES = 'https://github.com/Wasif478484/clipforge/releases/latest';
const REPO = 'https://github.com/Wasif478484/clipforge';

const CHANGE_LOG = [
  'Recent projects live locally with frames from your cut',
  'Save / load projects with media intact',
  'Color grades and transitions in the inspector',
  'MP4 export, backups, full-screen mode',
];

const timeAgo = (ts: number): string => {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
};

const KBD = 'rounded border border-hairline-strong bg-surface-3 px-1.5 py-px font-mono text-[10.5px] font-semibold text-ink';

function Stat({ icon: Icon, n, label }: { icon: typeof FilmIcon; n: number | string; label: string }) {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-hairline bg-surface-1 p-3.5 transition-colors hover:border-accent-line">
      <div className="grid size-10 place-items-center rounded-xl bg-accent-soft text-accent"><Icon size={18} strokeWidth={1.6} /></div>
      <div>
        <div className="text-xl font-extrabold tracking-tight tabular-nums">{n}</div>
        <div className="mt-0.5 text-[10px] text-ink-subtle">{label}</div>
      </div>
    </div>
  );
}

export default function Dashboard({
  onNewVideo,
  onNewImage,
  onImportVideo,
  onImportImage,
  onApplyTemplate,
  onOpenRecent,
}: Props) {
  const [recents, setRecents] = useState<RecentProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [settings, setSettingsState] = useState<ClipForgeSettings>(() => loadSettings());
  const [cloudProjects, setCloudProjects] = useState<CloudProject[] | null>(null);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const heroRef = useRef<HTMLElement | null>(null);
  const [heroVisible, setHeroVisible] = useState(true);

  // Cloud projects load once, only when the deployment opted in.
  useEffect(() => {
    if (!cloudProjectsEnabled) return;
    let active = true;
    listCloudProjects()
      .then((rows) => { if (active) setCloudProjects(rows); })
      .catch((err: unknown) => {
        if (active) {
          setCloudProjects([]);
          setCloudError(err instanceof Error ? err.message : 'Could not load cloud projects.');
        }
      });
    return () => { active = false; };
  }, []);

  /** Open a cloud project by mapping its snapshot onto the local open path. */
  const openCloudProject = useCallback((project: CloudProject) => {
    onOpenRecent({
      id: project.id,
      name: project.name,
      kind: 'video',
      createdAt: Date.parse(project.createdAt),
      updatedAt: Date.parse(project.updatedAt),
      thumbnail: project.thumbnail ?? undefined,
      videoJson: JSON.stringify(project.snapshot),
      cloudId: project.id,
    });
  }, [onOpenRecent]);

  const removeCloudProject = useCallback(async (id: string) => {
    try {
      await deleteCloudProject(id);
      setCloudProjects((previous) => (previous ?? []).filter((project) => project.id !== id));
    } catch (err) {
      setCloudError(err instanceof Error ? err.message : 'Could not delete the cloud project.');
    }
  }, []);

  useEffect(() => {
    const hero = heroRef.current;
    if (!hero || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setHeroVisible(entry.isIntersecting), { threshold: 0.01 });
    observer.observe(hero);
    return () => observer.disconnect();
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    try { setRecents(await listRecentProjects()); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    let active = true;
    void listRecentProjects()
      .then((rows) => { if (active) setRecents(rows); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    // Native WAAPI stagger with full cleanup on unmount.
    const animations = Array.from(document.querySelectorAll<HTMLElement>('.studio-reveal')).map((el, index) =>
      el.animate(
        [{ opacity: 0, transform: 'translateY(18px)' }, { opacity: 1, transform: 'none' }],
        { duration: 650, delay: index * 70, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'both' },
      ),
    );
    return () => animations.forEach((animation) => animation.cancel());
  }, []);

  const filtered = query.trim()
    ? recents.filter((r) => (r.name + r.kind).toLowerCase().includes(query.trim().toLowerCase()))
    : recents;

  const stats = {
    video: recents.filter((r) => r.kind === 'video').length,
    image: recents.filter((r) => r.kind === 'image').length,
    total: recents.length,
    ready: loading ? '…' : 'Ready',
  };

  const updateSetting = <K extends keyof ClipForgeSettings>(key: K, value: ClipForgeSettings[K]) =>
    setSettingsState(saveSettings({ [key]: value }));

  const recentCard = (project: RecentProject | CloudProject, index: number, cloud: boolean) => {
    const name = project.name;
    const thumbnail = project.thumbnail ?? null;
    const meta = cloud
      ? `${(project as CloudProject).aspect} · ${timeAgo(Date.parse((project as CloudProject).updatedAt))}`
      : `${(project as RecentProject).kind === 'video' ? 'Video' : 'Image'} · ${timeAgo((project as RecentProject).updatedAt)}`;
    return (
      <div key={project.id} className="animate-fade-in-up flex flex-col overflow-hidden rounded-lg border border-hairline bg-surface-2 transition hover:-translate-y-0.5 hover:border-hairline-strong" style={{ animationDelay: `${Math.min(index, 8) * 50}ms` }}>
        {thumbnail
          ? <img className="block h-[126px] w-full bg-black object-cover" src={thumbnail} alt={name} />
          : <div className="flex h-[126px] items-center justify-center bg-surface-3 text-ink-subtle" aria-hidden="true">{cloud || (project as RecentProject).kind === 'video' ? <FilmIcon size={22} /> : <ImageIcon size={22} />}</div>}
        <div className="flex flex-col gap-1 p-3">
          <div className="truncate text-[13px] font-extrabold" title={name}>{name}</div>
          <div className="text-[10px] text-ink-subtle tabular-nums">{meta}</div>
        </div>
        <div className="flex justify-end gap-1.5 px-2.5 pb-3">
          <button className="inline-flex size-[34px] items-center justify-center rounded-sm border border-hairline-strong bg-surface-3 text-ink-subtle transition-colors hover:border-accent hover:text-accent" onClick={() => (cloud ? openCloudProject(project as CloudProject) : onOpenRecent(project as RecentProject))} aria-label={`Open ${name}`} title="Open">
            <FolderIcon size={16} strokeWidth={1.7} />
          </button>
          <button className="inline-flex size-[34px] items-center justify-center rounded-sm border border-hairline-strong bg-surface-3 text-ink-subtle transition-colors hover:border-accent hover:text-accent" onClick={() => (cloud ? void removeCloudProject(project.id) : setDeleteId(project.id))} aria-label={cloud ? `Delete ${name} from cloud` : `Delete ${name}`} title="Delete">
            <TrashIcon size={15} strokeWidth={1.7} />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="flex min-h-dvh bg-canvas text-ink">
      <aside className="flex w-[248px] shrink-0 flex-col gap-5 border-r border-hairline bg-surface-1 px-4 py-5" aria-label="Navigation">
        <div className="flex items-center gap-2.5 border-b border-hairline pb-4">
          <Logo size={30} />
          <div>
            <div className="text-[17px] font-extrabold tracking-tight">ClipForge</div>
            <div className="text-[10px] text-ink-subtle">Video and photo editor</div>
          </div>
        </div>

        <div className="grid gap-1">
          <button className="flex items-center gap-2.5 rounded-sm border border-accent-line bg-accent-soft px-3 py-2 text-[12.5px] font-semibold text-accent" onClick={onNewVideo} aria-current="page">
            <FilmIcon size={16} strokeWidth={1.7} />
            <span>Projects</span>
          </button>
          <button className="flex items-center gap-2.5 rounded-sm border border-transparent px-3 py-2 text-[12.5px] font-semibold text-ink-muted transition-colors hover:bg-surface-2 hover:text-ink" onClick={onNewImage}>
            <ImageIcon size={16} strokeWidth={1.7} />
            <span>Images</span>
          </button>
          <a className="flex items-center gap-2.5 rounded-sm border border-transparent px-3 py-2 text-[12.5px] font-semibold text-ink-muted transition-colors hover:bg-surface-2 hover:text-ink" href={RELEASES} target="_blank" rel="noreferrer">
            <DownloadIcon size={16} strokeWidth={1.7} />
            <span>Download</span>
            <span className="ml-auto text-[9px] text-ink-subtle">v0.3.0</span>
          </a>
          <a className="flex items-center gap-2.5 rounded-sm border border-transparent px-3 py-2 text-[12.5px] font-semibold text-ink-muted transition-colors hover:bg-surface-2 hover:text-ink" href={REPO} target="_blank" rel="noreferrer">
            <BookIcon size={16} strokeWidth={1.7} />
            <span>GitHub</span>
          </a>
        </div>

        <div className="mt-auto rounded-md border border-hairline bg-surface-2 p-3 text-[10px] leading-relaxed text-ink-subtle" aria-label="Everything stays on your device">
          Files stay on this device.
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col gap-5 p-6">
        <header ref={heroRef} className="relative min-h-[214px] overflow-hidden rounded-lg border border-hairline bg-surface-1 p-7">
          <Suspense fallback={<div aria-hidden="true" className="absolute inset-0 bg-canvas" />}>
            <ErrorBoundary fallback={<div aria-hidden="true" className="absolute inset-0 bg-canvas" />}>
              <HeroScene paused={!heroVisible} />
            </ErrorBoundary>
          </Suspense>
          <div className="relative z-[1]">
            <div className="grid gap-2">
              <h1 className="m-0 text-[clamp(2.4rem,5vw,3.8rem)] font-extrabold leading-none tracking-[-0.04em]">Projects</h1>
              <p className="m-0 max-w-[52ch] text-[13px] text-ink-muted">
                Edit video and retouch images in your browser. Files stay on this device.
              </p>
            </div>
          </div>

          <div className="relative z-[1] mt-1 flex flex-wrap items-center gap-2.5">
            <label className="flex min-w-[240px] flex-1 items-center gap-2 rounded-md border border-hairline-strong bg-surface-2 px-3 py-2 text-[12.5px] text-ink-subtle focus-within:border-accent">
              <FilmIcon size={14} strokeWidth={1.8} />
              <input
                type="text" value={query} onChange={(e) => setQuery(e.target.value)}
                className="w-full min-w-0 bg-transparent text-ink outline-none placeholder:text-ink-subtle"
                placeholder="Search recent projects…" aria-label="Search recent projects"
              />
            </label>
            <Button variant="ghost" size="sm" onClick={onNewVideo}><FilmIcon size={13} /> Video</Button>
            <Button size="sm" onClick={onNewImage}><PlusIcon size={15} /> New image</Button>
          </div>
        </header>

        <div className="studio-reveal grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat icon={FilmIcon} n={stats.video} label="video projects" />
          <Stat icon={ImageIcon} n={stats.image} label="image exports" />
          <Stat icon={LayoutGridIcon} n={stats.total} label="saved projects" />
          <Stat icon={SparklesIcon} n={stats.ready} label="studio ready" />
        </div>

        <section className="studio-reveal rounded-lg border border-hairline bg-surface-1 p-[18px]" aria-labelledby="create-title">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 id="create-title" className="m-0 flex items-center gap-2 text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-ink-muted"><PlusIcon size={13} strokeWidth={2.2} /> Create</h2>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
            <button className="animate-fade-in-up relative flex cursor-pointer flex-col items-start gap-3 rounded-lg border border-hairline bg-surface-2 p-4 text-left transition-colors hover:border-accent" style={{ animationDelay: '0ms' }} onClick={onNewVideo}>
              <div className="grid size-11 place-items-center rounded-xl bg-accent-soft text-accent"><FilmIcon size={22} strokeWidth={1.5} /></div>
              <div className="flex flex-col gap-1">
                <b className="text-[13px] font-extrabold">New video project</b>
                <span className="text-[10px] leading-snug text-ink-subtle">Timeline, tracks, transitions, grades — all in your browser.</span>
              </div>
              <ChevronDownIcon className="absolute right-3.5 top-3.5 text-ink-subtle" size={16} strokeWidth={2} />
            </button>
            <button className="animate-fade-in-up relative flex cursor-pointer flex-col items-start gap-3 rounded-lg border border-hairline bg-surface-2 p-4 text-left transition-colors hover:border-accent" style={{ animationDelay: '80ms' }} onClick={onNewImage}>
              <div className="grid size-11 place-items-center rounded-xl bg-accent-soft text-accent"><ImageIcon size={22} strokeWidth={1.5} /></div>
              <div className="flex flex-col gap-1">
                <b className="text-[13px] font-extrabold">New image project</b>
                <span className="text-[10px] leading-snug text-ink-subtle">Crop and retouch, then export.</span>
              </div>
              <ChevronDownIcon className="absolute right-3.5 top-3.5 text-ink-subtle" size={16} strokeWidth={2} />
            </button>
            <label className="animate-fade-in-up relative flex cursor-pointer flex-col items-start gap-3 rounded-lg border border-hairline bg-surface-2 p-4 text-left transition-colors hover:border-accent" style={{ animationDelay: '160ms' }}>
              <input type="file" accept="video/*,audio/*,image/*" multiple hidden
                onChange={(e) => { if (e.target.files?.length) onImportVideo(e.target.files); e.target.value = ''; }} />
              <div className="grid size-11 place-items-center rounded-xl bg-surface-3 text-ink-muted"><WandIcon size={22} strokeWidth={1.5} /></div>
              <div className="flex flex-col gap-1">
                <b className="text-[13px] font-extrabold">Import your footage</b>
                <span className="text-[10px] leading-snug text-ink-subtle">Add video, audio or images to a new timeline.</span>
              </div>
              <ChevronDownIcon className="absolute right-3.5 top-3.5 text-ink-subtle" size={16} strokeWidth={2} />
            </label>
            <label className="animate-fade-in-up relative flex cursor-pointer flex-col items-start gap-3 rounded-lg border border-hairline bg-surface-2 p-4 text-left transition-colors hover:border-accent" style={{ animationDelay: '240ms' }}>
              <input type="file" accept="image/*" multiple hidden
                onChange={(e) => { if (e.target.files?.length) onImportImage(e.target.files); e.target.value = ''; }} />
              <div className="grid size-11 place-items-center rounded-xl bg-surface-3 text-ink-muted"><ImageIcon size={22} strokeWidth={1.5} /></div>
              <div className="flex flex-col gap-1">
                <b className="text-[13px] font-extrabold">Batch image look</b>
                <span className="text-[10px] leading-snug text-ink-subtle">Apply one look to several images at once.</span>
              </div>
              <ChevronDownIcon className="absolute right-3.5 top-3.5 text-ink-subtle" size={16} strokeWidth={2} />
            </label>
          </div>
        </section>

        <section className="studio-reveal rounded-lg border border-hairline bg-surface-1 p-[18px]" aria-labelledby="recent-title">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 id="recent-title" className="m-0 flex items-center gap-2 text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-ink-muted"><ClockIcon size={13} strokeWidth={2} /> Recent projects</h2>
            {recents.length > 0 && (
              <Button variant="ghost" size="sm" onClick={() => { void clearRecentProjects().then(refresh); }}>
                <TrashIcon size={13} /> Clear all
              </Button>
            )}
          </div>
          {loading ? (
            <div className="py-5 text-center text-ink-subtle"><ExportLoader size={28} className="mr-2 align-middle" /> Loading your recent projects…</div>
          ) : filtered.length === 0 ? (
            <div className="flex flex-col items-center gap-2.5 py-8 text-center">
              <div className="grid size-[52px] place-items-center rounded-2xl bg-surface-3 text-ink-muted"><FilmIcon size={24} strokeWidth={1.5} /></div>
              <p className="m-0 text-base font-extrabold text-ink">{query ? 'No projects match that search' : 'Nothing in recents yet'}</p>
              <p className="m-0 max-w-[420px] text-xs leading-relaxed text-ink-subtle">{query ? 'Try a different search term.' : 'Create your first project and it will appear here.'}</p>
              <Button onClick={onNewVideo}><PlusIcon size={15} /> Create your first project</Button>
            </div>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-3">
              {filtered.map((r, index) => recentCard(r, index, false))}
            </div>
          )}
          {deleteId && (
            <div className="mt-3 flex items-center gap-2 rounded-md border border-hairline bg-surface-3 p-3">
              <span className="text-xs text-ink-muted">Delete this recent project?</span>
              <Button variant="destructive" size="sm" onClick={() => {
                void deleteRecentProject(deleteId).then(refresh).then(() => setDeleteId(null));
              }}>Delete</Button>
              <Button variant="ghost" size="sm" onClick={() => setDeleteId(null)}>Keep</Button>
            </div>
          )}
        </section>

        {cloudProjectsEnabled && (
          <section className="rounded-lg border border-hairline bg-surface-1 p-[18px]" aria-labelledby="cloud-title">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 id="cloud-title" className="m-0 flex items-center gap-2 text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-ink-muted"><CloudIcon size={13} strokeWidth={2} /> Cloud projects</h2>
              <span className="text-[10px] text-ink-subtle">Projects and media, synced across sign-ins</span>
            </div>
            {cloudError && <div className="py-5 text-center text-ink-subtle">Cloud projects are unavailable: {cloudError}</div>}
            {cloudProjects !== null && cloudProjects.length === 0 && !cloudError && (
              <div className="py-5 text-center text-ink-subtle">No cloud projects yet — save one from the editor.</div>
            )}
            {cloudProjects !== null && cloudProjects.length > 0 && (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-3">
                {cloudProjects.map((project, index) => recentCard(project, index, true))}
              </div>
            )}
          </section>
        )}

        <section className="rounded-lg border border-hairline bg-surface-1 p-[18px]" aria-labelledby="templates-title">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 id="templates-title" className="m-0 flex items-center gap-2 text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-ink-muted"><WandIcon size={13} strokeWidth={2} /> Templates</h2>
            <span className="text-[10px] text-ink-subtle">Apply to current project</span>
          </div>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-2.5">
            {VIDEO_TEMPLATES.map((t, index) => (
              <button key={t.id} className="animate-fade-in-up flex cursor-pointer flex-col gap-2 overflow-hidden rounded-lg border border-hairline bg-surface-2 text-left transition hover:-translate-y-0.5 hover:border-accent" style={{ animationDelay: `${Math.min(index, 8) * 60}ms` }} onClick={() => onApplyTemplate(t)}>
                <div className={`relative flex h-[78px] flex-col justify-center gap-0.5 overflow-hidden px-3 ${['cinematic', 'slideshow', 'minimal'].includes(t.id) ? 'bg-accent-soft' : 'bg-surface-3'}`}>
                  <div className="absolute inset-x-0 bottom-0 h-2 bg-black/70" />
                  <span className="text-[8px] font-extrabold tracking-[0.18em] opacity-90" style={{ color: t.scaffold.accent }}>{t.scaffold.kicker}</span>
                  <span className="truncate text-[15px] font-black tracking-[0.02em] text-ink">{t.scaffold.title}</span>
                  <span className="absolute right-2.5 top-2 rounded bg-black/55 px-1.5 py-0.5 text-[9px] font-extrabold tracking-widest text-accent">{t.tag}</span>
                </div>
                <div className="flex flex-col gap-1 p-2.5">
                  <b className="text-xs font-extrabold">{t.name}</b>
                  <span className="text-[9.5px] leading-snug text-ink-subtle">{t.desc}</span>
                </div>
              </button>
            ))}
          </div>
        </section>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <section className="rounded-lg border border-hairline bg-surface-1 p-[18px]" aria-labelledby="settings-title">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 id="settings-title" className="m-0 flex items-center gap-2 text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-ink-muted"><PencilIcon size={13} strokeWidth={2} /> Settings</h2>
            </div>
            <div className="mb-3 grid gap-1.5">
              <Label htmlFor="aspect-select" className="text-[10px] uppercase tracking-[0.12em] text-ink-subtle">Default aspect</Label>
              <Select value={settings.defaultAspect} onValueChange={(value) => updateSetting('defaultAspect', value as ClipForgeSettings['defaultAspect'])}>
                <SelectTrigger id="aspect-select"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="16:9">16:9 landscape</SelectItem>
                  <SelectItem value="9:16">9:16 vertical</SelectItem>
                  <SelectItem value="1:1">1:1 square</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="mb-3 grid gap-1.5">
              <Label htmlFor="export-format" className="text-[10px] uppercase tracking-[0.12em] text-ink-subtle">Default export</Label>
              <Select value={settings.defaultExportFormat} onValueChange={(value) => updateSetting('defaultExportFormat', value as ClipForgeSettings['defaultExportFormat'])}>
                <SelectTrigger id="export-format"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="webm">WebM (VP9) — smaller</SelectItem>
                  <SelectItem value="mp4">MP4 (H.264) — widest</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="mb-3 grid gap-1.5">
              <Label className="text-[10px] uppercase tracking-[0.12em] text-ink-subtle">Thumbnail quality · {Math.round(settings.thumbnailQuality * 100)}%</Label>
              <Slider aria-label="Thumbnail quality" min={0.3} max={0.85} step={0.05} value={[settings.thumbnailQuality]}
                onValueChange={([value]) => updateSetting('thumbnailQuality', value)} />
            </div>
            <label className="flex cursor-pointer items-center gap-2.5 text-xs text-ink-muted">
              <Checkbox checked={settings.showInterfaceHints} onCheckedChange={(value) => updateSetting('showInterfaceHints', value === true)} />
              <span>Show keyboard hints in the editor</span>
            </label>
            <Button variant="ghost" size="sm" className="mt-3" onClick={() => setSettingsState(resetSettings())}>
              <TypeIcon size={13} /> Reset to defaults
            </Button>
            <p className="mt-2.5 flex items-start gap-1.5 border-t border-hairline pt-3 text-[10px] leading-relaxed text-ink-subtle"><InfoIcon size={12} /> Stored in this browser only — never uploaded.</p>
          </section>

          <section className="rounded-lg border border-hairline bg-surface-1 p-[18px]" aria-labelledby="news-title">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 id="news-title" className="m-0 flex items-center gap-2 text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-ink-muted"><BookIcon size={13} strokeWidth={2} /> What's new</h2>
            </div>
            <ul className="m-0 flex list-disc flex-col gap-2.5 pl-[18px] text-xs leading-relaxed text-ink-muted">
              {CHANGE_LOG.map((c) => <li key={c}>{c}</li>)}
            </ul>
            <div className="flex items-center gap-2.5 border-t border-hairline py-2 text-[10.5px] text-ink-subtle">
              <span><kbd className={KBD}>Ctrl</kbd>+<kbd className={KBD}>S</kbd></span>
              <span>saves a full snapshot to recents</span>
            </div>
            <div className="flex items-center gap-2.5 border-t border-hairline py-2 text-[10.5px] text-ink-subtle">
              <span><kbd className={KBD}>Ctrl</kbd>+<kbd className={KBD}>B</kbd></span>
              <span>splits the selected clip at the playhead</span>
            </div>
          </section>
        </div>

        <footer className="flex justify-between gap-4 border-t border-hairline pt-3.5 text-[10px] text-ink-subtle">
          <span>MIT licensed. Not affiliated with CapCut or ByteDance.</span>
          <a href={REPO} target="_blank" rel="noreferrer" className="text-accent no-underline hover:underline">github.com/Wasif478484/clipforge</a>
        </footer>
      </main>
    </div>
  );
}


