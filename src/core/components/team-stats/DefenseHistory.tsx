import { Card, CardContent, CardHeader, CardTitle } from '@/core/components/ui/card';
import { useAllTeamStats } from '@/core/hooks/useAllTeamStats';
import {
  defendedBy,
  defendersOf,
  describeDefense,
  mergeRecords,
  type DefenseRecord,
} from '@/core/lib/defense';
import { useMemo } from 'react';

interface DefenseHistoryProps {
  teamNumber: number;
  /** Leave this out for every event. */
  eventKeys?: string[];
}

/** Who a team has defended, and who has defended it. It has no score, and never suggests a target.
 * Nothing shows for a team without any. */
export function DefenseHistory({ teamNumber, eventKeys }: DefenseHistoryProps) {
  const { teamStats } = useAllTeamStats();
  const records = useMemo(
    () =>
      mergeRecords(
        teamStats
          .filter(({ eventKey }) => !eventKeys || eventKeys.includes(eventKey))
          .flatMap(({ defended }) => defended ?? [])
      ),
    [teamStats, eventKeys]
  );
  const lists: { title: string; found: DefenseRecord[]; other: 'defender' | 'target' }[] = [
    { title: 'Defended', found: defendedBy(records, teamNumber), other: 'target' },
    { title: 'Defended by', found: defendersOf(records, teamNumber), other: 'defender' },
  ];

  // Most teams never defend, and they shouldn't have to scroll past this.
  if (lists.every(({ found }) => found.length === 0)) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Defense: Team {teamNumber}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-6 sm:grid-cols-2">
        {lists.map(({ title, found, other }) => (
          <section key={title} aria-label={title}>
            <h3 className="mb-2 font-semibold">{title}</h3>
            {found.length === 0 ? (
              <p className="text-sm text-muted-foreground">None recorded</p>
            ) : (
              <ul className="grid gap-1.5">
                {found.map(record => (
                  <li key={record[other]} className="flex gap-3">
                    <span className="w-14 shrink-0 font-bold">{record[other]}</span>
                    <span>{describeDefense(record)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </CardContent>
    </Card>
  );
}
