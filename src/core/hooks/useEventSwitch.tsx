import { EventSwitchConfirmDialog } from '@/core/components/tba/EventConfiguration/EventSwitchConfirmDialog';
import { eventToLeave } from '@/core/lib/matchScheduleStorage';
import { hasStoredEventData } from '@/core/lib/tba/eventDataUtils';
import { useCallback, useState } from 'react';
import { toast } from 'sonner';

interface Question {
  from: string;
  to: string;
  answer: (isConfirmed: boolean) => void;
}

/**
 * Asks before the selected event changes. Everything that changes it has to use this.
 * @param cancelMessage What to tell someone who cancels, if the page doesn't show it.
 */
export function useEventSwitch(cancelMessage?: string) {
  const [question, setQuestion] = useState<Question | null>(null);

  /** Whether to go on. It only asks if another event is selected now. */
  const confirmEvent = useCallback(async (eventKey: string): Promise<boolean> => {
    const from = eventToLeave(eventKey);
    if (!from) return true;
    const isConfirmed = await new Promise<boolean>(answer =>
      setQuestion({ from, to: eventKey.trim(), answer })
    );
    setQuestion(null);
    if (!isConfirmed && cancelMessage) toast.info(`${cancelMessage} Your event is still ${from}.`);
    return isConfirmed;
  }, [cancelMessage]);

  return {
    confirmEvent,
    eventSwitchDialog: question && (
      <EventSwitchConfirmDialog
        open
        onOpenChange={isOpen => !isOpen && question.answer(false)}
        currentEvent={question.from}
        newEvent={question.to}
        hasStoredData={hasStoredEventData(question.from)}
        onConfirm={() => question.answer(true)}
        onCancel={() => question.answer(false)}
      />
    ),
  };
}
