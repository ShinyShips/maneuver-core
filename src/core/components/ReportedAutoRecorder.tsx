import { Button } from '@/core/components/ui/button';
import { Input } from '@/core/components/ui/input';
import { PathRecorder } from '@/core/field-map';
import type { ReportedAuto } from '@/core/field-map/reportedAutos';
import { fieldMapConfig } from '@/game-template/field-map-config';
import { useState } from 'react';

interface ReportedAutoRecorderProps {
  /** The one to change. Leave out for a new one. */
  auto?: Pick<ReportedAuto, 'id' | 'name' | 'actions'>;
  /** For a new one. */
  defaultName: string;
  onSave: (auto: ReportedAuto) => void;
  onCancel: () => void;
}

/** Records an auto a team describes. It fills the screen, and is always seen from Blue's side. */
export function ReportedAutoRecorder({
  auto,
  defaultName,
  onSave,
  onCancel,
}: ReportedAutoRecorderProps) {
  const [name, setName] = useState(auto?.name ?? defaultName);
  const [actions, setActions] = useState(auto?.actions ?? []);

  return (
    <PathRecorder
      config={fieldMapConfig}
      phase="auto"
      mode="reported"
      alliance="blue"
      fillsScreen
      actions={actions}
      onAddAction={action => setActions(current => [...current, action])}
      onUndo={() => setActions(current => current.slice(0, -1))}
      headerSlot={
        <Input
          aria-label="Auto name"
          value={name}
          maxLength={40}
          onChange={event => setName(event.target.value)}
          className="h-9 w-48 min-w-0"
        />
      }
      actionSlot={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            // The start alone doesn't say what the robot does.
            disabled={actions.length < 2}
            onClick={() =>
              onSave({
                id: auto?.id ?? crypto.randomUUID(),
                name: name.trim() || defaultName,
                actions,
                updatedAt: Date.now(),
              })
            }
          >
            Save
          </Button>
        </>
      }
    />
  );
}
