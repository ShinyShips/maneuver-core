import { DestructiveAction } from './DestructiveAction';
import { useCallback, useEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import { CheckCircle2, Clipboard, FileJson, QrCode, ShieldCheck, Upload } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/core/components/ui/alert';
import { Button } from '@/core/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/core/components/ui/card';
import { Input } from '@/core/components/ui/input';
import { Label } from '@/core/components/ui/label';
import { Separator } from '@/core/components/ui/separator';
import { Textarea } from '@/core/components/ui/textarea';
import type { EventSyncScopeChangeResult } from '@/core/sync/eventSyncScope';
import {
  createJoinArtifactIntakeState,
  joinTeamDataset,
  reduceJoinArtifactIntake,
  type JoinArtifactReview,
} from '@/core/sync/remoteSyncJoinWorkflow';
import { JoinArtifactScanner } from './JoinArtifactScanner';
import { SyncEventSelector } from './SyncEventSelector';
import { eventDisplayName } from '@/core/data/eventCatalog';

export default function RemoteSyncOnboarding() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const reviewHeading = useRef<HTMLHeadingElement | null>(null);
  const [artifactIntake, dispatchArtifactIntake] = useReducer(
    reduceJoinArtifactIntake,
    undefined,
    createJoinArtifactIntakeState
  );
  const [deviceDisplayName, setDeviceDisplayName] = useState(defaultDeviceName);
  const [eventSyncScopeText, setEventSyncScopeText] = useState('');
  const [scopeChange, setScopeChange] = useState<EventSyncScopeChangeResult | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [isAttaching, setIsAttaching] = useState(false);
  const [scannerActive, setScannerActive] = useState(true);
  const reviewedArtifact = artifactIntake.reviewedArtifact;
  const review = reviewedArtifact?.review ?? null;

  const reviewArtifact = useCallback((nextRawArtifact: string) => {
    setScopeChange(null);
    setJoinError(null);
    dispatchArtifactIntake({ type: 'review-artifact', rawArtifact: nextRawArtifact });
  }, []);

  useEffect(() => {
    if (!reviewedArtifact) {
      return;
    }

    setEventSyncScopeText(reviewedArtifact.review.recommendedEventKeys?.join(', ') ?? '');
    setScannerActive(false);
    reviewHeading.current?.focus({ preventScroll: true });
    reviewHeading.current?.scrollIntoView?.({ block: 'start' });
  }, [reviewedArtifact]);

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) {
      return;
    }

    reviewArtifact(await file.text());
  };

  const handleAttachDevice = async (confirmScopeDiscard = false) => {
    if (!reviewedArtifact) {
      return;
    }

    setIsAttaching(true);
    setJoinError(null);

    try {
      const result = await joinTeamDataset({
        rawArtifact: reviewedArtifact.rawArtifact,
        deviceDefaults: {
          deviceDisplayName: deviceDisplayName.trim() || defaultDeviceName(),
          eventKeys: parseEventKeys(eventSyncScopeText),
        },
        confirmation: confirmScopeDiscard ? scopeChange?.confirmation : undefined,
      });
      setScopeChange(result.scopeChange);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (/join credential|permission-denied/i.test(message)) {
        setJoinError('This invite didn’t work. Ask your scouting lead for a new invite.');
      } else if (/already joined/i.test(message)) {
        setJoinError(
          'This browser has already joined a team space. Ask your scouting lead to check the device list.'
        );
      } else {
        setJoinError(
          'Check your internet connection and try again. If you still can’t join, ask your scouting lead for help.'
        );
      }
    } finally {
      setIsAttaching(false);
    }
  };

  return (
    <>
      <p className="max-w-2xl text-sm text-muted-foreground md:text-base">
        Join your team space to share scouting reports and see what your teammates have collected.
      </p>

      <Alert role="note">
        <ShieldCheck />
        <AlertTitle>You can scout without Wi-Fi</AlertTitle>
        <AlertDescription>
          This device saves your reports offline. Keep the app open when you reconnect so it can
          share them with your team automatically.
        </AlertDescription>
      </Alert>

      <section className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <Card className="rounded-md">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-xl">
              <QrCode className="size-5" />
              Scan your team’s QR code
            </CardTitle>
            <CardDescription>
              Ask your scouting lead for an invite. Point your camera at the QR code, open the
              invite file, or paste the invite text below.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <JoinArtifactScanner disabled={!scannerActive} onArtifactScanned={reviewArtifact} />
            {!scannerActive && (
              <Button type="button" variant="outline" onClick={() => setScannerActive(true)}>
                <QrCode />
                Scan another code
              </Button>
            )}

            <Separator />

            <Button type="button" variant="outline" onClick={() => fileInputRef.current?.click()}>
              <Upload />
              Open invite file
            </Button>
            <input
              ref={fileInputRef}
              className="hidden"
              type="file"
              accept="application/json,.json"
              onChange={event => {
                void handleFileSelected(event.target.files?.[0]);
                event.target.value = '';
              }}
            />

            <details className="min-w-0 rounded-md border border-border px-3">
              <summary className="cursor-pointer py-3 text-sm font-medium">
                Paste invite instead
              </summary>
              <div className="flex min-w-0 flex-col gap-3 pb-3">
                <Textarea
                  aria-label="Invite text"
                  className="artifact-json font-mono text-base md:text-sm"
                  spellCheck={false}
                  autoCapitalize="none"
                  autoCorrect="off"
                  value={artifactIntake.draftArtifact}
                  onChange={event => {
                    dispatchArtifactIntake({
                      type: 'edit-draft',
                      rawArtifact: event.target.value,
                    });
                    setScopeChange(null);
                    setJoinError(null);
                  }}
                  placeholder="Paste the full invite here"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => reviewArtifact(artifactIntake.draftArtifact)}
                >
                  <Clipboard />
                  Check invite
                </Button>
              </div>
            </details>

            {artifactIntake.error && (
              <Alert variant="destructive">
                <AlertTitle>We couldn’t read this invite</AlertTitle>
                <AlertDescription>
                  Scan the code again, open the invite file, or paste all of the invite text. If it
                  still doesn’t work, ask your scouting lead for a new invite.
                </AlertDescription>
              </Alert>
            )}
          </CardContent>
        </Card>

        <Card className="rounded-md">
          <CardHeader>
            <h2
              ref={reviewHeading}
              tabIndex={-1}
              className="flex scroll-mt-20 items-center gap-2 text-xl font-semibold"
            >
              <FileJson className="size-5" />
              Check your team
            </h2>
            <CardDescription>Check the name before joining as a scout.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {review ? (
              <>
                <JoinArtifactReviewPanel review={review} />

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <Field label="Device name" htmlFor="remote-sync-device-name">
                    <Input
                      id="remote-sync-device-name"
                      value={deviceDisplayName}
                      onChange={event => setDeviceDisplayName(event.target.value)}
                    />
                    <p className="text-sm text-muted-foreground">
                      Pick a name like “Red 1 tablet”.
                    </p>
                  </Field>
                  <Field label="Events to sync" htmlFor="remote-sync-scope">
                    <SyncEventSelector
                      id="remote-sync-scope"
                      value={eventSyncScopeText}
                      onChange={value => {
                        setEventSyncScopeText(value);
                        setScopeChange(null);
                      }}
                    />
                  </Field>
                </div>

                {scopeChange?.status === 'confirmation-required' && (
                  <div role="alert">
                    <DestructiveAction
                      title="Joining will remove work from this device"
                      description={
                        <>
                          {scopeChange.reviewChanged && (
                            <p>Your work changed. Check the new counts before you continue.</p>
                          )}
                          <p>
                            Joining with these events will discard {scopeChange.unsyncedWriteCount}{' '}
                            unsent change{scopeChange.unsyncedWriteCount === 1 ? '' : 's'} and
                            remove {scopeChange.prunableRecordCount} scouting record
                            {scopeChange.prunableRecordCount === 1 ? '' : 's'} from this device.
                            Your team’s shared records will stay the same.
                          </p>
                        </>
                      }
                    >
                      <div className="grid gap-2">
                        <Button
                          type="button"
                          variant="destructive"
                          disabled={isAttaching}
                          onClick={() => void handleAttachDevice(true)}
                        >
                          Remove work and join
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => setScopeChange(null)}
                        >
                          Keep my work
                        </Button>
                      </div>
                    </DestructiveAction>
                  </div>
                )}

                {joinError && (
                  <Alert variant="destructive">
                    <AlertTitle>Couldn’t join the team</AlertTitle>
                    <AlertDescription>{joinError}</AlertDescription>
                  </Alert>
                )}

                <p className="text-sm text-muted-foreground">
                  Joining shares the scout profiles on this device and its unsent reports for these
                  events. Records from another team space stay on this device.
                </p>

                <Button
                  type="button"
                  disabled={isAttaching}
                  onClick={() => void handleAttachDevice()}
                >
                  <CheckCircle2 />
                  {isAttaching ? 'Joining...' : 'Join team space'}
                </Button>
              </>
            ) : (
              <div className="flex min-h-64 flex-col items-center justify-center rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                <FileJson className="mb-3 size-8" />
                Your team name will appear here once you open an invite.
              </div>
            )}
          </CardContent>
        </Card>
      </section>
    </>
  );
}

export function JoinArtifactReviewPanel({ review }: { review: JoinArtifactReview }) {
  return (
    <div className="rounded-md border border-border px-3 pt-3 text-sm">
      <p className="font-semibold">{review.datasetName}</p>
      <details>
        <summary className="cursor-pointer py-2">Invite details</summary>
        <dl className="grid gap-3 pb-3">
          <ReviewRow label="Team space ID" value={review.datasetId} mono />
          <ReviewRow
            label="Suggested events"
            value={review.recommendedEventKeys?.map(eventDisplayName).join(', ') || 'All events'}
          />
        </dl>
        <p className="pb-3">
          You can share reports. This invite doesn’t let you delete team records or restore backups.
        </p>
      </details>
    </div>
  );
}

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
    </div>
  );
}

function ReviewRow({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="grid grid-cols-1 gap-1 sm:grid-cols-[10rem_minmax(0,1fr)] sm:items-center">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={mono ? 'font-mono text-xs' : 'font-medium'}>{value}</dd>
    </div>
  );
}

function defaultDeviceName(): string {
  const platform = typeof navigator === 'undefined' ? 'Device' : navigator.platform || 'Device';
  return `${platform} scout`;
}

function parseEventKeys(value: string): string[] | undefined {
  const eventKeys = value
    .split(/[\s,]+/)
    .map(eventKey => eventKey.trim())
    .filter(Boolean);
  return eventKeys.length > 0 ? eventKeys : undefined;
}
