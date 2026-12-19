import { cn } from '@/lib/utils';

/**
 * A 1px accent light sweeping around the element's border. Pure CSS: the
 * parent mask keeps only the padding ring, the child conic gradient spins.
 * Hidden under prefers-reduced-motion.
 */
export function BorderBeam({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute inset-0 z-[5] rounded-[inherit] p-px',
        '[mask:linear-gradient(#fff,#fff)_content-box,linear-gradient(#fff,#fff)] [mask-composite:exclude]',
        className,
      )}
    >
      <div className="absolute inset-[-60%] animate-[spin_7s_linear_infinite] bg-[conic-gradient(from_0deg,transparent_0deg,transparent_290deg,var(--accent)_330deg,transparent_360deg)] opacity-70 motion-reduce:hidden" />
    </div>
  );
}
