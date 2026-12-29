import { Button } from '@/core/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/core/components/ui/sheet';
import { cn } from '@/core/lib/utils';
import type { ReactNode } from 'react';

interface PanelFrameProps {
  title: string;
  detail?: string;
  /** Beside the alliances, instead of over them. */
  isDocked: boolean;
  /** Fills the screen when it isn't docked, so a phone's keyboard can't cover what's below the input. */
  hasInput?: boolean;
  /** Leave this out if there is nothing to go back to. */
  onClose?: () => void;
  children: ReactNode;
}

/** A panel beside the alliances on a wide page, and a sheet from the bottom on a narrow one. */
export function PanelFrame({
  title,
  detail,
  isDocked,
  hasInput = false,
  onClose,
  children,
}: PanelFrameProps) {
  const back = onClose && (
    <Button variant="outline" className="h-11 shrink-0 text-base" onClick={onClose}>
      Back to picks
    </Button>
  );
  const heading = 'text-xl leading-tight font-bold';
  const explanation = 'text-sm text-muted-foreground';

  if (isDocked) {
    return (
      <section
        aria-label={title}
        className="flex min-h-0 flex-col gap-3 overflow-y-auto rounded-2xl bg-card p-5"
        onKeyDown={event => event.key === 'Escape' && onClose?.()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className={heading}>{title}</h2>
            {detail && <p className={explanation}>{detail}</p>}
          </div>
          {back}
        </div>
        {children}
      </section>
    );
  }
  return (
    <Sheet open onOpenChange={isOpen => !isOpen && onClose?.()}>
      <SheetContent
        side="bottom"
        // The sheet's small X is its only direct button. "Back to picks" replaces it.
        className={cn(
          'flex max-h-[calc(100dvh-4rem)] flex-col gap-3 overflow-y-auto rounded-t-2xl bg-popover p-4 pb-[max(1rem,env(safe-area-inset-bottom))] data-[state=open]:duration-200 [&>button]:hidden',
          hasInput && 'top-16'
        )}
        {...(detail ? {} : { 'aria-describedby': undefined })}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <SheetTitle className={heading}>{title}</SheetTitle>
            {detail && <SheetDescription className={explanation}>{detail}</SheetDescription>}
          </div>
          {back}
        </div>
        <div className={cn('flex flex-col gap-3', hasInput && 'min-h-0 flex-1')}>{children}</div>
      </SheetContent>
    </Sheet>
  );
}
