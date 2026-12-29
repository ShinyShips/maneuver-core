import { Button } from '@/core/components/ui/button';

interface OtherEventNoticeProps {
  /** The event with the lists. */
  listEvent: string;
  /** Empty if none is selected. */
  selectedEvent: string;
  onShow: () => void;
}

/** Lists for another event are out of sight, which would look as if they were gone. */
export function OtherEventNotice({ listEvent, selectedEvent, onShow }: OtherEventNoticeProps) {
  return (
    <div
      role="status"
      className="flex shrink-0 items-center gap-3 rounded-lg border border-amber-500/60 py-1.5 pr-1.5 pl-3.5"
    >
      <p className="min-w-0 flex-1 text-sm leading-tight wrap-anywhere">
        <strong>You have pick lists for {listEvent}</strong>, but{' '}
        {selectedEvent ? `your event is ${selectedEvent}` : 'no event is selected'}.
      </p>
      <Button className="h-11 shrink-0 font-bold" onClick={onShow}>
        Show them
      </Button>
    </div>
  );
}
