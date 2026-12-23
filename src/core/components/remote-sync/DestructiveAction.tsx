import { useId, type ReactNode } from 'react';

export function DestructiveAction({
  title,
  description,
  children,
  legend,
}: {
  title: string;
  description: ReactNode;
  children: ReactNode;
  legend?: string;
}) {
  const headingId = useId();
  return (
    <fieldset
      aria-labelledby={legend ? undefined : headingId}
      className="grid min-w-0 gap-3 rounded-lg border border-destructive/40 p-4 text-sm"
    >
      {legend && <legend className="sr-only">{legend}</legend>}
      <div className="space-y-1">
        <h3 id={headingId} className="font-semibold text-destructive">
          {title}
        </h3>
        <div>{description}</div>
      </div>
      {children}
    </fieldset>
  );
}
