import { ReportedAutoRecorder } from '@/core/components/ReportedAutoRecorder';
import { Button } from '@/core/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/core/components/ui/card';
import {
  deletedAuto,
  listReportedAutos,
  readReportedAutos,
  withReportedAuto,
  type ReportedAuto,
} from '@/core/field-map/reportedAutos';
import { describeAuto } from '@/core/lib/teamAutos';
import { fieldMapConfig } from '@/game-template/field-map-config';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';

interface ReportedAutosCardProps {
  gameData?: Record<string, unknown>;
  onGameDataChange: (data: Record<string, unknown>) => void;
}

/** The autos a team says it can run. Match Strategy shows the same ones. */
export function ReportedAutosCard({ gameData = {}, onGameDataChange }: ReportedAutosCardProps) {
  const autos = listReportedAutos(readReportedAutos(gameData));
  const [recording, setRecording] = useState<{ auto?: ReportedAuto } | null>(null);
  // Undo may come after other answers changed, and must not put the old ones back.
  const latest = useRef(gameData);
  latest.current = gameData;
  const save = (auto: ReportedAuto) => onGameDataChange(withReportedAuto(latest.current, auto));

  return (
    <Card>
      <CardHeader>
        <CardTitle>Autos</CardTitle>
        <p className="text-sm text-muted-foreground">
          Ask what the team runs in autonomous, and draw it on the field.
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {autos.map(auto => (
          <div key={auto.id} className="flex items-center gap-1 rounded-md border pl-3">
            <div className="min-w-0 flex-1 py-1">
              <p className="truncate font-medium">{auto.name}</p>
              <p className="truncate text-sm text-muted-foreground">
                {describeAuto(auto.actions, fieldMapConfig)}
              </p>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-11"
              aria-label={`Edit ${auto.name}`}
              onClick={() => setRecording({ auto })}
            >
              <Pencil />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-11"
              aria-label={`Delete ${auto.name}`}
              onClick={() => {
                save(deletedAuto(auto));
                toast.success(`${auto.name} removed. Save the report to keep this change.`, {
                  action: { label: 'Undo', onClick: () => save(auto) },
                });
              }}
            >
              <Trash2 />
            </Button>
          </div>
        ))}
        <Button type="button" variant="outline" className="h-11" onClick={() => setRecording({})}>
          <Plus /> Add Auto
        </Button>
        {recording && (
          <ReportedAutoRecorder
            auto={recording.auto}
            defaultName={`Auto ${autos.length + 1}`}
            onCancel={() => setRecording(null)}
            onSave={auto => {
              save(auto);
              setRecording(null);
            }}
          />
        )}
      </CardContent>
    </Card>
  );
}
