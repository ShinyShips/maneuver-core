import { EventNameSelector } from '@/core/components/GameStartComponents/EventNameSelector';
import { Button } from '@/core/components/ui/button';

interface ChooseEventProps {
  /** An event with lists. */
  listEvent: string | null;
  /** The events of the scouted teams, in any order. */
  scoutedEvents: string[];
  /** Selects one of those. */
  onShow: (eventKey: string) => void;
  /** After any other event was selected. */
  onChoose: (eventKey: string) => void;
}

const isSame = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Shown while no event is selected. It offers the events this device has something for. */
export function ChooseEvent({ listEvent, scoutedEvents, onShow, onChoose }: ChooseEventProps) {
  const others = [...new Set(scoutedEvents.map(event => event.trim()))]
    .filter(event => event && !(listEvent && isSame(event, listEvent)))
    .sort();
  const offers = [
    ...(listEvent ? [{ event: listEvent, has: 'Has pick lists' }] : []),
    ...others.map(event => ({ event, has: 'Has scouting data' })),
  ];
  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-4 px-4 pt-6 pb-24">
      <div>
        <h1 className="text-2xl font-bold">Pick Lists</h1>
        <p className="text-muted-foreground">
          No event is selected. Choose one, because each event has its own pick lists.
        </p>
      </div>
      {offers.map(({ event, has }) => (
        <Button
          key={event}
          variant="outline"
          className="h-14 justify-between px-4"
          onClick={() => onShow(event)}
        >
          <span className="font-bold">{event}</span>
          <span className="text-sm text-muted-foreground">{has}</span>
        </Button>
      ))}
      <EventNameSelector
        currentEventKey=""
        onEventKeyChange={onChoose}
        isRequired
        className="h-12"
      />
    </div>
  );
}
