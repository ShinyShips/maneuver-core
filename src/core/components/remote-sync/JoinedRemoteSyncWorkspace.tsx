import { Settings, Wifi } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/core/components/ui/alert';
import { Badge } from '@/core/components/ui/badge';
import { Button } from '@/core/components/ui/button';
import { useJoinedDatasetOverview } from '@/core/hooks/useJoinedDatasetOverview';
import { useRemoteSyncConnection } from '@/core/hooks/useRemoteSyncConnection';
import { CleanupAuthorityWorkspace } from './CleanupAuthorityWorkspace';
import { JoinedDatasetOverviewPanel } from './JoinedDatasetOverviewPanel';
import { JoinedDatasetSessionWorkspace } from './JoinedDatasetSessionWorkspace';
import { RejoinRecoveryWorkspace } from './RejoinRecoveryWorkspace';

export default function JoinedRemoteSyncWorkspace() {
  const { connection } = useRemoteSyncConnection();
  const datasetOverview = useJoinedDatasetOverview(connection);

  if (!connection) {
    return null;
  }

  const cleanupCapable = Boolean(
    datasetOverview.overview?.cleanupCapableDevices.some(
      device => device.deviceId === connection.deviceId
    )
  );

  return (
    <main className="min-h-screen w-full bg-background p-4 text-foreground md:p-6">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
        <header className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Wifi className="size-6 text-muted-foreground" />
              <Badge variant="outline">Optional</Badge>
            </div>
            <h1 className="text-3xl font-semibold md:text-4xl">Remote sync</h1>
            <p className="max-w-2xl text-sm text-muted-foreground md:text-base">
              Keep this device converged with its Team dataset while scouting stays local-first.
            </p>
          </div>
          <Button asChild variant="outline">
            <a href="/utilities.html">
              <Settings />
              Operator setup
            </a>
          </Button>
        </header>

        <JoinedDatasetSessionWorkspace
          connection={connection}
          onDatasetChanged={datasetOverview.refresh}
        />

        {datasetOverview.loading && !datasetOverview.overview && (
          <Alert>
            <AlertTitle>Loading dataset health</AlertTitle>
            <AlertDescription>Reading the shared Team dataset overview.</AlertDescription>
          </Alert>
        )}
        {datasetOverview.error && (
          <Alert variant="destructive">
            <AlertTitle>Dataset health unavailable</AlertTitle>
            <AlertDescription>{datasetOverview.error}</AlertDescription>
          </Alert>
        )}
        {datasetOverview.overview && (
          <JoinedDatasetOverviewPanel overview={datasetOverview.overview} />
        )}

        <CleanupAuthorityWorkspace
          connection={connection}
          datasetOverview={datasetOverview.overview}
          cleanupCapable={cleanupCapable}
          onDatasetChanged={datasetOverview.refresh}
        />
        <RejoinRecoveryWorkspace connection={connection} cleanupCapable={cleanupCapable} />
      </div>
    </main>
  );
}
