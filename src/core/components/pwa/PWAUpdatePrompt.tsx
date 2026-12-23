import { useEffect, useState } from 'react';
import { Button } from '@/core/components/ui/button';
import { Card, CardContent } from '@/core/components/ui/card';
import { watchForAppUpdates } from '@/core/app/serviceWorker';

export function PWAUpdatePrompt() {
  const [accept, setAccept] = useState<(() => void) | null>(null);
  const [applying, setApplying] = useState(false);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    return watchForAppUpdates(
      navigator.serviceWorker,
      update => {
        setAccept(() => update);
        setApplying(false);
      },
      () => window.location.reload(),
      window
    );
  }, []);

  if (!accept) return null;

  return (
    <Card className="fixed bottom-4 right-4 z-50 w-80 shadow-lg">
      <CardContent className="p-4">
        <div className="space-y-3">
          <p className="text-sm font-medium">A new version is available!</p>
          <p className="text-xs text-muted-foreground">
            Update now to get the latest features and improvements.
          </p>
          <p className="text-xs text-red-400">
            WARNING: This will refresh the app and apply the update.
          </p>
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={applying}
              onClick={() => {
                setApplying(true);
                accept();
              }}
            >
              {applying ? 'Updating…' : 'Update Now'}
            </Button>
            <Button size="sm" variant="outline" disabled={applying} onClick={() => setAccept(null)}>
              Later
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
