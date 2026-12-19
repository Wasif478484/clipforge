import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

function Badge({ className, ...props }: ComponentProps<'span'>) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border border-hairline-strong bg-surface-2 px-2 py-0.5 text-[10px] font-bold tracking-wide text-ink',
        className,
      )}
      {...props}
    />
  );
}

export { Badge };
