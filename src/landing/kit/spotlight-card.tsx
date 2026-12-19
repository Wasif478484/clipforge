import type { ReactNode } from 'react';
import { useRef } from 'react';
import { cn } from '@/lib/utils';

/**
 * Card wrapper with a pointer-tracked radial highlight. The position is
 * written to CSS variables directly, so moving the pointer never re-renders.
 */
export function SpotlightCard({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={ref}
      className={cn('group/spot relative overflow-hidden', className)}
      onPointerMove={(event) => {
        const el = ref.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        el.style.setProperty('--spot-x', `${event.clientX - rect.left}px`);
        el.style.setProperty('--spot-y', `${event.clientY - rect.top}px`);
      }}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover/spot:opacity-100 motion-reduce:hidden"
        style={{ background: 'radial-gradient(220px circle at var(--spot-x, 50%) var(--spot-y, 50%), var(--accent-soft), transparent 70%)' }}
      />
      {children}
    </div>
  );
}
