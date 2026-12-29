import { Button } from '@/core/components/ui/button';
import { cn } from '@/core/lib/utils';
import { ChevronLeft, XIcon } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { Drawer } from 'vaul';

/**
 * The app's one kind of bottom sheet. It closes with a swipe down, a tap outside it, Escape or its X.
 * Controlled sheets should stay mounted while closed, so that they can slide away.
 */
export function BottomSheet(props: Omit<ComponentProps<typeof Drawer.Root>, 'fadeFromIndex'>) {
  // Vaul leaves the focus behind the sheet unless it's asked not to.
  return <Drawer.Root autoFocus {...props} />;
}

export const BottomSheetTrigger = Drawer.Trigger;
export const BottomSheetClose = Drawer.Close;

interface BottomSheetContentProps {
  title: string;
  detail?: string;
  /** For long lists and typing: the same height whatever is in it. Others fit what's in them. */
  isTall?: boolean;
  /** Changes when the sheet shows something else, so that it starts at the top. */
  contentKey?: string;
  /** Goes to what the sheet showed before. */
  onBack?: () => void;
  /** Stays below the part that scrolls. */
  footer?: ReactNode;
  children: ReactNode;
}

export function BottomSheetContent({
  title,
  detail,
  isTall = false,
  contentKey,
  onBack,
  footer,
  children,
}: BottomSheetContentProps) {
  return (
    <Drawer.Portal>
      <Drawer.Overlay className="fixed inset-0 z-50 bg-black/80 [animation-duration:200ms]!" />
      <Drawer.Content
        className={cn(
          'fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] flex-col rounded-t-3xl border-t border-border bg-background shadow-lg outline-none [animation-duration:200ms]!',
          isTall && 'h-[85dvh]'
        )}
        {...(detail ? {} : { 'aria-describedby': undefined })}
      >
        <div aria-hidden className="mx-auto mt-3 h-1.5 w-12 shrink-0 rounded-full bg-muted" />
        <div
          className={cn(
            'flex shrink-0 items-start gap-1 pt-1 pr-2 pb-2',
            onBack ? 'pl-1.5' : 'pl-5'
          )}
        >
          {onBack && (
            <Button variant="ghost" className="size-11 shrink-0" aria-label="Back" onClick={onBack}>
              <ChevronLeft className="size-6" />
            </Button>
          )}
          <div className="min-w-0 flex-1 pt-2">
            <Drawer.Title className="text-xl leading-tight font-bold tracking-tight">
              {title}
            </Drawer.Title>
            {detail && (
              <Drawer.Description className="text-sm text-muted-foreground">
                {detail}
              </Drawer.Description>
            )}
          </div>
          <Drawer.Close asChild>
            <Button variant="ghost" className="size-11 shrink-0" aria-label="Close">
              <XIcon className="size-5" />
            </Button>
          </Drawer.Close>
        </div>
        <div
          key={contentKey}
          className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto bg-inherit px-5 pt-1 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
        >
          {children}
        </div>
        {footer && (
          <div className="shrink-0 border-t px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
            {footer}
          </div>
        )}
      </Drawer.Content>
    </Drawer.Portal>
  );
}
