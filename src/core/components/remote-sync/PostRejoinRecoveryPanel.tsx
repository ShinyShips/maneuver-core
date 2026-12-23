import { RotateCcw } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/core/components/ui/alert';
import { Button } from '@/core/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/core/components/ui/card';
import type { PreparedPostRejoinRecoveryBatch } from '@/core/sync';

export interface PostRejoinRecoveryPanelProps {
  prepared: PreparedPostRejoinRecoveryBatch;
  busy: boolean;
  onSubmit: () => void;
}

export function PostRejoinRecoveryPanel({
  prepared,
  busy,
  onSubmit,
}: PostRejoinRecoveryPanelProps) {
  return (
    <Card className="rounded-md border-amber-500/40">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-xl">
          <RotateCcw className="size-5 text-amber-500" />
          Share work saved while disconnected
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Alert>
          <AlertTitle>{prepared.documents.length} entries saved on this device</AlertTitle>
          <AlertDescription>
            This device saved your work after it lost access. Send it to your scouting lead for
            review. Your team will see it once it’s approved.
          </AlertDescription>
        </Alert>
        <Button type="button" disabled={busy || prepared.documents.length === 0} onClick={onSubmit}>
          Send for review
        </Button>
      </CardContent>
    </Card>
  );
}
