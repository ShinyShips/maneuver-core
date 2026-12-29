import { BottomSheet, BottomSheetContent } from '@/core/components/ui/bottom-sheet';
import { Button } from '@/core/components/ui/button';
import type { ReactNode } from 'react';

interface PanelFrameProps {
  title: string;
  detail?: string;
  /** Beside the alliances, instead of over them. */
  isDocked: boolean;
  /** False while its sheet slides away. */
  isOpen?: boolean;
  /** For a long list, or an input that a phone's keyboard mustn't cover. */
  isTall?: boolean;
  /** Leave this out if there is nothing to go back to. */
  onClose?: () => void;
  children: ReactNode;
}

/** A panel beside the alliances on a wide page, and a bottom sheet on a narrow one. */
export function PanelFrame({
  title,
  detail,
  isDocked,
  isOpen = true,
  isTall = false,
  onClose,
  children,
}: PanelFrameProps) {
  if (!isDocked) {
    return (
      <BottomSheet open={isOpen} onOpenChange={open => !open && onClose?.()}>
        <BottomSheetContent title={title} detail={detail} isTall={isTall}>
          {children}
        </BottomSheetContent>
      </BottomSheet>
    );
  }
  return (
    <section
      aria-label={title}
      className="flex min-h-0 flex-col gap-3 overflow-y-auto rounded-2xl bg-card p-5"
      onKeyDown={event => event.key === 'Escape' && onClose?.()}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl leading-tight font-bold">{title}</h2>
          {detail && <p className="text-sm text-muted-foreground">{detail}</p>}
        </div>
        {onClose && (
          <Button variant="outline" className="h-11 shrink-0 text-base" onClick={onClose}>
            Back to picks
          </Button>
        )}
      </div>
      {children}
    </section>
  );
}
