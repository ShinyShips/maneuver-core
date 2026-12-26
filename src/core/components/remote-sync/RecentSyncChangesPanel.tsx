import { useEffect, useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, History } from 'lucide-react';
import { Button } from '@/core/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/core/components/ui/card';
import { eventDisplayName } from '@/core/data/eventCatalog';
import {
  loadRecentSyncChanges,
  RECENT_SYNC_CHANGES_EVENT,
  rememberDeviceNames,
  type RecentSyncChange,
} from '@/core/sync/recentSyncChanges';
import type { RemoteSyncConnection } from '@/core/sync/remoteSyncConnection';
import type { JoinedDeviceSummary } from '@/core/sync/types';

const SHOWN_AT_FIRST = 6;
/** Changes made in Manage Sync use this instead of a device ID. Same as `ownerActorId`. */
const TEAM_OWNER_ID = 'team-owner';

export function RecentSyncChangesPanel({
  connection,
  devices,
}: {
  connection: RemoteSyncConnection;
  /** Undefined until the team space has loaded, or while offline. */
  devices?: JoinedDeviceSummary[];
}) {
  const [recent, setRecent] = useState(() => loadRecentSyncChanges(connection));
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    const refresh = () => setRecent(loadRecentSyncChanges(connection));
    refresh();
    window.addEventListener(RECENT_SYNC_CHANGES_EVENT, refresh);
    return () => window.removeEventListener(RECENT_SYNC_CHANGES_EVENT, refresh);
  }, [connection]);

  useEffect(() => {
    if (devices) rememberDeviceNames(connection, devices);
  }, [connection, devices]);

  const { changes, deviceNames } = recent;
  const shown = showAll ? changes : changes.slice(0, SHOWN_AT_FIRST);

  return (
    <Card className="rounded-md">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-xl">
          <History className="size-5" />
          Recent changes
        </CardTitle>
        <CardDescription>What this device has sent and received, newest first.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {changes.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nothing yet. Changes show up here after a sync.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {shown.map((change, index) => (
              <li
                key={changes.length - index}
                className="flex items-start gap-3 py-3 text-sm first:pt-0 last:pb-0"
              >
                {change.kind === 'sent' ? (
                  <ArrowUpFromLine aria-hidden className="mt-0.5 size-4 shrink-0" />
                ) : (
                  <ArrowDownToLine aria-hidden className="mt-0.5 size-4 shrink-0 text-emerald-500" />
                )}
                <div className="min-w-0 wrap-anywhere">
                  <p className="font-medium">
                    {change.kind === 'download'
                      ? `Downloaded ${change.count} record${change.count === 1 ? '' : 's'}`
                      : change.title}
                  </p>
                  <p className="text-muted-foreground">{describeDetails(change, deviceNames)}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
        {changes.length > SHOWN_AT_FIRST && (
          <Button type="button" variant="outline" size="sm" onClick={() => setShowAll(!showAll)}>
            {showAll ? 'Show fewer' : `Show all ${changes.length}`}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

function describeDetails(change: RecentSyncChange, deviceNames: Record<string, string>): string {
  const parts = [formatTime(change.at)];
  if (change.kind !== 'download') {
    const { action, deviceId, eventKey } = change;
    const name =
      deviceId === TEAM_OWNER_ID ? 'Manage Sync' : (deviceNames[deviceId] ?? 'another device');
    const verb = action[0]!.toUpperCase() + action.slice(1);
    parts.unshift(change.kind === 'sent' ? `Sent (${action})` : `${verb} by ${name}`);
    if (eventKey) parts.push(eventDisplayName(eventKey));
  }
  return parts.join(' · ');
}

function formatTime(at: number): string {
  const date = new Date(at);
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return date.toDateString() === new Date().toDateString()
    ? time
    : `${date.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`;
}
