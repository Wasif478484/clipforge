import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/** Pill button with a periodic sheen sweep. The sweep is decorative and skipped under reduced motion. */
export function ShinyButton({ children, className, ...props }: ComponentProps<'button'>) {
  return (
    <button className={cn('group/shiny relative overflow-hidden', className)} {...props}>
      <span className="relative z-[1] inline-flex items-center gap-2">{children}</span>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 w-1/2 animate-[sheen_3.6s_ease-in-out_infinite] bg-gradient-to-r from-transparent via-white/25 to-transparent motion-reduce:hidden"
      />
    </button>
  );
}
