import { ArrowLeft, Settings, Smartphone, Users } from 'lucide-react';
import { Link, Navigate, Outlet, useMatch, useSearchParams } from 'react-router-dom';
import { Button } from '@/core/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/core/components/ui/card';
import { Separator } from '@/core/components/ui/separator';
import { useRemoteSyncConnection } from '@/core/hooks/useRemoteSyncConnection';
import './remote-sync.css';

const devicePath = '/remote-sync/device';
const managePath = '/remote-sync/manage';
export function RemoteSyncHome() {
  const { connection } = useRemoteSyncConnection();
  const [params] = useSearchParams();
  // The explicit Back link must still reach the chooser on a joined device.
  if (connection && !params.has('choose')) {
    return <Navigate to={devicePath} replace />;
  }

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-4">
      <h1 className="text-2xl font-bold">Remote Sync</h1>
      <p className="text-muted-foreground">
        Share scouting reports with your team over the internet. You can keep scouting offline and
        sync when you’re back online.
      </p>
      <Card className="gap-4">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users aria-hidden="true" className="size-5" />
            Quick Guide
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div className="space-y-1">
            <h2 className="font-semibold">Scouts</h2>
            <p>
              Choose <strong>My Device</strong> to scan your team’s QR code or open an invite file.
              Tap <strong>Sync now</strong> to send your reports and get updates from teammates.
            </p>
          </div>
          <Separator />
          <div className="space-y-1">
            <h2 className="font-semibold">Team leads</h2>
            <p>
              Choose <strong>Manage Sync</strong> to connect Firebase, create a team space, invite
              scouts, and check which devices have joined.
            </p>
          </div>
        </CardContent>
      </Card>
      <nav aria-label="Remote Sync" className="flex flex-col gap-3">
        <Button asChild className="min-h-14! w-full text-lg text-primary-foreground!">
          <Link to={devicePath}>
            <Smartphone aria-hidden="true" className="size-5" /> My Device
          </Link>
        </Button>
        <div className="flex items-center gap-4" aria-hidden="true">
          <Separator className="flex-1" />
          <span className="text-sm text-muted-foreground">OR</span>
          <Separator className="flex-1" />
        </div>
        <Button asChild variant="outline" className="min-h-14! w-full text-lg text-foreground!">
          <Link to={managePath}>
            <Settings aria-hidden="true" className="size-5" /> Manage Sync
          </Link>
        </Button>
      </nav>
    </div>
  );
}

export default function RemoteSyncLayout() {
  const device = useMatch(devicePath);
  return (
    <section className="remote-sync-page mx-auto flex w-full max-w-6xl flex-col gap-5 p-3 md:p-6">
      {device && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Link
              to="/remote-sync?choose"
              className="flex min-h-11 items-center gap-1 text-sm text-foreground! hover:underline"
            >
              <ArrowLeft aria-hidden="true" className="size-4" /> Back to Remote Sync
            </Link>
            <Link
              to={managePath}
              className="flex min-h-11 items-center gap-1 text-sm text-foreground! hover:underline"
            >
              <Settings aria-hidden="true" className="size-4" /> Manage Sync
            </Link>
          </div>
          <h1 className="text-2xl font-bold">My Device</h1>
        </>
      )}
      <Outlet />
    </section>
  );
}
