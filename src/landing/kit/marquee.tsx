import { cn } from '@/lib/utils';

/** Infinite horizontal ticker. Items render twice so the loop has no gap. */
export function Marquee({ items, className }: { items: string[]; className?: string }) {
  const row = [...items, ...items];
  return (
    <div
      aria-hidden="true"
      className={cn(
        'relative overflow-hidden [mask-image:linear-gradient(90deg,transparent,#000_8%,#000_92%,transparent)]',
        className,
      )}
    >
      <div className="flex w-max animate-[marquee_28s_linear_infinite] items-center gap-6 motion-reduce:animate-none">
        {row.map((item, index) => (
          <span key={`${item}-${index}`} className="flex items-center gap-6 whitespace-nowrap text-[12px] text-ink-subtle">
            {item}
            <span className="text-accent">✦</span>
          </span>
        ))}
      </div>
    </div>
  );
}
