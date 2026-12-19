import { useEffect, useState } from 'react';
import { Logo } from '../icons';
import { parseShareHash, sharePublicUrl } from '../lib/share';
import { Button } from '@/components/ui/button';

/** Public, read-only page for a video someone shared via `#/share/<path>`. */
export default function ShareView() {
  const [path] = useState(() => parseShareHash(window.location.hash));
  const url = sharePublicUrl(path);

  useEffect(() => {
    document.title = path && url ? 'Shared video — ClipForge' : 'Share link — ClipForge';
    return () => { document.title = 'ClipForge'; };
  }, [path, url]);

  if (path && !url) {
    // Well-formed link, but this deployment has no cloud backend to play it.
    return (
      <main className="grid min-h-dvh place-items-center bg-canvas bg-[radial-gradient(1200px_600px_at_50%_-10%,var(--accent-soft),transparent)] p-6">
        <div className="flex w-full max-w-[880px] flex-col items-center gap-3.5 text-center">
          <div className="flex items-center gap-2.5 text-[22px] font-extrabold text-ink"><Logo size={26} />Clip<span className="text-accent">Forge</span></div>
          <h1 className="m-0 text-xl font-extrabold text-ink">This deployment cannot play shared videos.</h1>
          <p className="m-0 max-w-[46ch] text-[13px] text-ink-subtle">The link is valid, but this ClipForge has no cloud backend configured. Open it on the deployment that hosts the project.</p>
          <div className="mt-1 flex gap-2.5"><Button asChild><a href="/">Open ClipForge</a></Button></div>
        </div>
      </main>
    );
  }

  if (!path || !url) {
    return (
      <main className="grid min-h-dvh place-items-center bg-canvas bg-[radial-gradient(1200px_600px_at_50%_-10%,var(--accent-soft),transparent)] p-6">
        <div className="flex w-full max-w-[880px] flex-col items-center gap-3.5 text-center">
          <div className="flex items-center gap-2.5 text-[22px] font-extrabold text-ink"><Logo size={26} />Clip<span className="text-accent">Forge</span></div>
          <h1 className="m-0 text-xl font-extrabold text-ink">This share link is not valid.</h1>
          <p className="m-0 max-w-[46ch] text-[13px] text-ink-subtle">The link may be truncated or from a deployment without share support.</p>
          <div className="mt-1 flex gap-2.5"><Button asChild><a href="/">Open ClipForge</a></Button></div>
        </div>
      </main>
    );
  }

  return (
    <main className="grid min-h-dvh place-items-center bg-canvas bg-[radial-gradient(1200px_600px_at_50%_-10%,var(--accent-soft),transparent)] p-6">
      <div className="flex w-full max-w-[880px] flex-col items-center gap-3.5 text-center">
        <div className="flex items-center gap-2.5 text-[22px] font-extrabold text-ink"><Logo size={26} />Clip<span className="text-accent">Forge</span></div>
        {/* Caption-free <video> on purpose: captions are rendered into the frames themselves. */}
        <video className="w-full rounded-md border border-hairline bg-black shadow-[0_30px_80px_rgba(0,0,0,0.5)]" src={url} controls autoPlay playsInline preload="metadata" />
        <h1 className="m-0 text-xl font-extrabold text-ink">Someone shared their ClipForge cut with you.</h1>
        <p className="m-0 max-w-[46ch] text-[13px] text-ink-subtle">Rendered and published with ClipForge — the open-source, local-first editor. Nothing you do here touches their machine.</p>
        <div className="mt-1 flex gap-2.5">
          <Button variant="ghost" asChild><a href={url} download>Download MP4</a></Button>
          <Button asChild><a href="/">Make your own video</a></Button>
        </div>
      </div>
    </main>
  );
}
