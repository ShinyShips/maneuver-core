import { Button } from '@/core/components/ui/button';

interface OtherEventNoticeProps {
  /** The event the lists were made for. */
  listEvent: string;
  selectedEvent: string;
  onStartNew: () => void;
  onKeep: () => void;
}

/** Last week's lists would be easy to take for this week's. */
export function OtherEventNotice(props: OtherEventNoticeProps) {
  return (
    <div
      role="status"
      className="flex shrink-0 flex-wrap items-center justify-end gap-2 rounded-lg border border-amber-500/60 p-1.5"
    >
      <p className="basis-full px-1 text-sm sm:flex-1 sm:basis-0 leading-tight wrap-anywhere">
        <strong>These pick lists are for {props.listEvent}</strong>, but your event is{' '}
        {props.selectedEvent}.
      </p>
      <Button variant="outline" className="h-11 flex-1 sm:flex-none" onClick={props.onKeep}>
        Keep them
      </Button>
      <Button className="h-11 flex-1 font-bold sm:flex-none" onClick={props.onStartNew}>
        Start new
      </Button>
    </div>
  );
}
