import { Minus, Plus } from 'lucide-react';
import { SectionHeading } from '@/core/components/GameStartComponents/SectionHeading';
import { Button } from '@/core/components/ui/button';
import { Input } from '@/core/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/core/components/ui/tabs';
import type { MatchType } from '@/core/lib/matchKeys';

interface MatchNumberPickerProps {
  matchType: MatchType;
  onMatchTypeChange: (matchType: MatchType) => void;
  matchNumber: string;
  onMatchNumberChange: (matchNumber: string) => void;
  hasSchedule: boolean;
}

export function MatchNumberPicker({
  matchType,
  onMatchTypeChange,
  matchNumber,
  onMatchNumberChange,
  hasSchedule,
}: MatchNumberPickerProps) {
  const number = Number(matchNumber) || 0;
  const notes: Record<MatchType, string> = {
    qm: hasSchedule ? 'Auto-increments after each match' : 'No schedule loaded',
    sf: 'Semifinals 1 to 13',
    f: 'Finals 1 to 3',
  };

  return (
    <section className="flex flex-col gap-1.5">
      <SectionHeading note={notes[matchType]}>
        <label htmlFor="match-number">Match Number</label>
      </SectionHeading>
      <div className="flex items-center justify-between gap-2">
        <Tabs value={matchType} onValueChange={value => onMatchTypeChange(value as MatchType)}>
          <TabsList aria-label="Match type" className="h-12">
            <TabsTrigger value="qm" className="max-[360px]:px-1.5">Qual</TabsTrigger>
            <TabsTrigger value="sf" className="max-[360px]:px-1.5">Semi</TabsTrigger>
            <TabsTrigger value="f" className="max-[360px]:px-1.5">Final</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="outline"
            className="h-12 w-12 max-[360px]:w-11"
            aria-label="Previous match"
            disabled={number <= 1}
            onClick={() => onMatchNumberChange(String(number - 1))}
          >
            <Minus />
          </Button>
          <Input
            id="match-number"
            inputMode="numeric"
            autoComplete="off"
            value={matchNumber}
            onChange={event =>
              onMatchNumberChange(event.target.value.replace(/\D/g, '').slice(0, 3))
            }
            onFocus={event => event.target.select()}
            className="h-12 w-15 px-1 max-[360px]:w-13 text-center text-2xl font-bold tabular-nums md:text-2xl"
          />
          <Button
            type="button"
            variant="outline"
            className="h-12 w-12 max-[360px]:w-11"
            aria-label="Next match"
            onClick={() => onMatchNumberChange(String(number + 1))}
          >
            <Plus />
          </Button>
        </div>
      </div>
    </section>
  );
}
