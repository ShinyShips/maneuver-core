import type { ReactNode } from 'react';

/** A section's name, with a short note at the other end of the line. */
export function SectionHeading({ children, note }: { children: ReactNode; note?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span className="text-sm font-semibold">{children}</span>
      <span className="text-right text-xs text-muted-foreground">{note}</span>
    </div>
  );
}
