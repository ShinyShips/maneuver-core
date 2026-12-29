import { BottomSheet, BottomSheetContent } from '@/core/components/ui/bottom-sheet';
import { Button } from '@/core/components/ui/button';
import { ChevronLeft, X } from 'lucide-react';
import type { ReactNode } from 'react';

interface PanelFrameProps {
  title: string;
  detail?: string;
  /** Changes when the panel shows something else, so that it starts at the top. */
  contentKey: string;
  /** Beside the alliances, instead of over them. */
  isDocked: boolean;
  /** False while its sheet slides away. */
  isOpen?: boolean;
  /** For a long list, or an input that a phone's keyboard mustn't cover. */
  isTall?: boolean;
  /** Goes to the panel before this one, if there was one. */
  onBack?: () => void;
  /** Leave this out if there is nothing to go back to. */
  onClose?: () => void;
  /** Stays below the part that scrolls. */
  footer?: ReactNode;
  children: ReactNode;
}

/** A panel beside the alliances on a wide page, and a bottom sheet on a narrow one. */
export function PanelFrame({
  title,
  detail,
  contentKey,
  isDocked,
  isOpen = true,
  isTall = false,
  onBack,
  onClose,
  footer,
  children,
}: PanelFrameProps) {
  if (!isDocked) {
    return (
      <BottomSheet open={isOpen} onOpenChange={open => !open && onClose?.()}>
        <BottomSheetContent
          title={title}
          detail={detail}
          contentKey={contentKey}
          isTall={isTall}
          onBack={onBack}
          footer={footer}
        >
          {children}
        </BottomSheetContent>
      </BottomSheet>
    );
  }
  return (
    <section
      aria-label={title}
      className="flex min-h-0 flex-col gap-3 rounded-2xl bg-card p-5"
      onKeyDown={event => event.key === 'Escape' && onClose?.()}
    >
      <div className="flex shrink-0 items-start gap-1">
        {onBack && (
          <Button
            variant="ghost"
            className="-mt-2 -ml-3 size-11 shrink-0"
            aria-label="Back"
            onClick={onBack}
          >
            <ChevronLeft className="size-6" />
          </Button>
        )}
        <div className="min-w-0 flex-1">
          <h2 className="text-xl leading-tight font-bold">{title}</h2>
          {detail && <p className="text-sm text-muted-foreground">{detail}</p>}
        </div>
        {onClose && (
          <Button
            variant="ghost"
            className="-mt-2 -mr-3 size-11 shrink-0"
            aria-label="Close"
            onClick={onClose}
          >
            <X className="size-5" />
          </Button>
        )}
      </div>
      <div
        key={contentKey}
        // The margin leaves room for the focus rings, which scrolling would cut off.
        className="-mx-1 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto bg-inherit px-1 pt-1"
      >
        {children}
      </div>
      {footer && <div className="-mx-5 shrink-0 border-t px-5 pt-4">{footer}</div>}
    </section>
  );
}
