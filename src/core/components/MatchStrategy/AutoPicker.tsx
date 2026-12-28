import { Tabs, TabsList, TabsTrigger } from '@/core/components/animate-ui/radix/tabs';
import { Button } from '@/core/components/ui/button';
import type { Point } from '@/core/field-map/coordinates';
import type { FieldMapConfig } from '@/core/field-map/types';
import type { AutoPick } from '@/core/lib/matchPlan';
import { describeAuto, groupByStart, type TeamAuto } from '@/core/lib/teamAutos';
import { cn } from '@/core/lib/utils';
import { Check, ChevronLeft, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';

interface AutoPickerProps {
  slot: number;
  team: number;
  /** This team's, newest first. */
  autos: TeamAuto[];
  picked: AutoPick | null;
  /** Where the robot is, on a field with Blue on the left. */
  robot: Point;
  /** Autos from other events say which one. */
  eventKey: string;
  config: FieldMapConfig;
  onPick: (auto: TeamAuto | null) => void;
  /** Leave out if there is no event to save it to. */
  onAdd?: () => void;
  onEdit: (auto: TeamAuto) => void;
  onDelete: (auto: TeamAuto) => void;
  onBack: () => void;
}

/** One team's autos, by where they start. Nothing is picked until someone taps it. */
export function AutoPicker({
  slot,
  team,
  autos,
  picked,
  robot,
  eventKey,
  config,
  onPick,
  onAdd,
  onEdit,
  onDelete,
  onBack,
}: AutoPickerProps) {
  const of = (source: AutoPick['source']) => autos.filter(auto => auto.source === source);
  const [source, setSource] = useState<AutoPick['source']>(
    picked?.source ?? (of('scouted').length ? 'scouted' : 'reported')
  );
  // Picking an auto moves the robot. The list must not reorder under the finger because of it.
  const [firstSpot] = useState(robot);
  const groups = groupByStart(of(source), config, slot, firstSpot);

  return (
    <div className="flex min-h-0 flex-col gap-2">
      <div className="flex items-center gap-1">
        <Button variant="ghost" size="icon" aria-label="Back to team" onClick={onBack}>
          <ChevronLeft />
        </Button>
        <h2 className="font-semibold">Autos · {team}</h2>
      </div>
      <Tabs value={source} onValueChange={value => setSource(value as AutoPick['source'])}>
        <TabsList className="grid w-full grid-cols-2">
          <TabsTrigger value="scouted">Scouted ({of('scouted').length})</TabsTrigger>
          <TabsTrigger value="reported">Reported ({of('reported').length})</TabsTrigger>
        </TabsList>
      </Tabs>
      <div className="flex min-h-0 flex-col gap-1 overflow-y-auto">
        <Choice isPicked={!picked} onPick={() => onPick(null)} title="No auto" />
        {groups.map(group => (
          <section key={group.label} aria-label={group.label} className="flex flex-col gap-1">
            <h3 className="pt-1 text-sm text-muted-foreground">{group.label}</h3>
            {group.autos.map(auto => (
              <div key={auto.id} className="flex items-center gap-1">
                <Choice
                  isPicked={picked?.source === auto.source && picked.id === auto.id}
                  onPick={() => onPick(auto)}
                  title={auto.name}
                  detail={[
                    auto.eventKey.toLowerCase() !== eventKey.toLowerCase() && auto.eventKey,
                    describeAuto(auto.actions, config),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                />
                {auto.source === 'reported' && (
                  <>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-11"
                      aria-label={`Edit ${auto.name}`}
                      onClick={() => onEdit(auto)}
                    >
                      <Pencil />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-11"
                      aria-label={`Delete ${auto.name}`}
                      onClick={() => onDelete(auto)}
                    >
                      <Trash2 />
                    </Button>
                  </>
                )}
              </div>
            ))}
          </section>
        ))}
        {!groups.length && (
          <p className="py-2 text-sm text-muted-foreground">
            {source === 'scouted'
              ? 'No autos of this team were recorded on the field map.'
              : 'Ask the team what it runs, then draw it here.'}
          </p>
        )}
      </div>
      {source === 'reported' && (
        <Button variant="outline" className="h-11" disabled={!onAdd} onClick={onAdd}>
          <Plus /> {onAdd ? 'Add Auto' : 'Pick an event to add an auto'}
        </Button>
      )}
    </div>
  );
}

interface ChoiceProps {
  title: string;
  detail?: string;
  isPicked: boolean;
  onPick: () => void;
}

function Choice({ title, detail, isPicked, onPick }: ChoiceProps) {
  return (
    <button
      type="button"
      aria-pressed={isPicked}
      onClick={onPick}
      className={cn(
        'flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-md border px-3 py-1 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring',
        isPicked && 'border-foreground bg-accent'
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{title}</span>
        {detail && <span className="block truncate text-xs text-muted-foreground">{detail}</span>}
      </span>
      {isPicked && <Check className="size-4 shrink-0" />}
    </button>
  );
}
