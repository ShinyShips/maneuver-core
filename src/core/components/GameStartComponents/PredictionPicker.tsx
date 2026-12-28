import {
  ALLIANCE_STYLES,
  ALLIANCES,
} from '@/core/components/GameStartComponents/allianceStyles';
import { SectionHeading } from '@/core/components/GameStartComponents/SectionHeading';
import { Button } from '@/core/components/ui/button';
import { cn } from '@/core/lib/utils';

export type PredictedWinner = 'red' | 'blue' | 'none';

interface PredictionPickerProps {
  value: PredictedWinner;
  onChange: (winner: PredictedWinner) => void;
  disabled: boolean;
}

export function PredictionPicker({ value, onChange, disabled }: PredictionPickerProps) {
  return (
    <section className="flex flex-col gap-1.5">
      <SectionHeading note="Earn points if correct">Alliance Prediction (Optional)</SectionHeading>
      <div className="grid grid-cols-3 gap-1.5 sm:gap-2 short:gap-1.5">
        {([...ALLIANCES, 'none'] as const).map(winner => (
          <Button
            key={winner}
            type="button"
            variant="outline"
            aria-pressed={value === winner}
            disabled={disabled}
            onClick={() => onChange(winner)}
            className={cn(
              'h-11 px-0 font-semibold max-[360px]:text-sm',
              value === winner &&
                (winner === 'none'
                  ? 'border-muted-foreground bg-muted dark:border-muted-foreground dark:bg-muted'
                  : ALLIANCE_STYLES[winner].selected)
            )}
          >
            {winner === 'none' ? 'No Prediction' : `${ALLIANCE_STYLES[winner].name} Wins`}
          </Button>
        ))}
      </div>
    </section>
  );
}
