import { useCallback, useEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import {
  CheckCircle2,
  Clipboard,
  FileJson,
  QrCode,
  Settings,
  ShieldCheck,
  Upload,
  Wifi,
} from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/core/components/ui/alert';
import { Badge } from '@/core/components/ui/badge';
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

export default function RemoteSyncOnboarding() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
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
      setJoinError(error instanceof Error ? error.message : 'This device could not be attached.');
    } finally {
      setIsAttaching(false);
    }
  };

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
              Join a Team dataset from a reusable artifact while keeping scouting local-first.
            </p>
          </div>
          <Button asChild variant="outline">
            <a href="/utilities.html">
              <Settings />
              Operator setup
            </a>
          </Button>
        </header>

        <Alert>
          <ShieldCheck />
          <AlertTitle>Offline-first stays on</AlertTitle>
          <AlertDescription>
            Join an existing Team dataset here. Existing QR, JSON, and peer transfer workflows
            remain separate.
          </AlertDescription>
        </Alert>

        <section className="grid gap-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
          <Card className="rounded-md">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-xl">
                <QrCode className="size-5" />
                Scan join QR
              </CardTitle>
              <CardDescription>
                Point this device at the reusable QR from the Utilities app.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <JoinArtifactScanner disabled={!scannerActive} onArtifactScanned={reviewArtifact} />
              {!scannerActive && (
                <Button type="button" variant="outline" onClick={() => setScannerActive(true)}>
                  <QrCode />
                  Scan another QR
                </Button>
              )}

              <Separator />

              <Button type="button" variant="outline" onClick={() => fileInputRef.current?.click()}>
                <Upload />
                Import JSON artifact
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

              <details className="rounded-md border border-border p-3">
                <summary className="cursor-pointer text-sm font-medium">
                  Paste artifact instead
                </summary>
                <div className="mt-3 flex flex-col gap-3">
                  <Textarea
                    aria-label="Pasted join artifact"
                    className="min-h-40 resize-y font-mono text-xs"
                    value={artifactIntake.draftArtifact}
                    onChange={event => {
                      dispatchArtifactIntake({
                        type: 'edit-draft',
                        rawArtifact: event.target.value,
                      });
                      setScopeChange(null);
                      setJoinError(null);
                    }}
                    placeholder="Paste the join artifact JSON"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => reviewArtifact(artifactIntake.draftArtifact)}
                  >
                    <Clipboard />
                    Review pasted artifact
                  </Button>
                </div>
              </details>

              {artifactIntake.error && (
                <Alert variant="destructive">
                  <AlertTitle>Artifact rejected</AlertTitle>
                  <AlertDescription>{artifactIntake.error}</AlertDescription>
                </Alert>
              )}
            </CardContent>
          </Card>

          <Card className="rounded-md">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-xl">
                <FileJson className="size-5" />
                Join review
              </CardTitle>
              <CardDescription>
                Confirm the Team dataset and edit this device&apos;s local defaults before joining.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {review ? (
                <>
                  <JoinArtifactReviewPanel review={review} />

                  <Alert>
                    <ShieldCheck />
                    <AlertTitle>Scout join only</AlertTitle>
                    <AlertDescription>
                      This artifact does not grant cleanup or recovery authority.
                    </AlertDescription>
                  </Alert>

                  <Separator />

                  <div className="grid gap-4 md:grid-cols-2">
                    <Field label="Device name" htmlFor="remote-sync-device-name">
                      <Input
                        id="remote-sync-device-name"
                        value={deviceDisplayName}
                        onChange={event => setDeviceDisplayName(event.target.value)}
                      />
                    </Field>
                    <Field label="Event sync scope" htmlFor="remote-sync-scope">
                      <Input
                        id="remote-sync-scope"
                        placeholder="2026miket"
                        value={eventSyncScopeText}
                        onChange={event => {
                          setEventSyncScopeText(event.target.value);
                          setScopeChange(null);
                        }}
                      />
                    </Field>
                  </div>

                  {scopeChange?.status === 'confirmation-required' && (
                    <Alert variant="destructive">
                      <AlertTitle>Local records need confirmation</AlertTitle>
                      <AlertDescription className="space-y-3">
                        {scopeChange.reviewChanged && (
                          <p>Local data changed since your last review. Check the impact again.</p>
                        )}
                        <p>
                          This Event sync scope would discard {scopeChange.unsyncedWriteCount}{' '}
                          unsynced local write{scopeChange.unsyncedWriteCount === 1 ? '' : 's'} and
                          prune {scopeChange.prunableRecordCount} local scouting record
                          {scopeChange.prunableRecordCount === 1 ? '' : 's'} while joining. The Team
                          dataset will not be changed.
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            variant="destructive"
                            disabled={isAttaching}
                            onClick={() => void handleAttachDevice(true)}
                          >
                            Confirm and join
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => setScopeChange(null)}
                          >
                            Keep local records
                          </Button>
                        </div>
                      </AlertDescription>
                    </Alert>
                  )}

                  {joinError && (
                    <Alert variant="destructive">
                      <AlertTitle>Join blocked</AlertTitle>
                      <AlertDescription>{joinError}</AlertDescription>
                    </Alert>
                  )}

                  <Button
                    type="button"
                    disabled={isAttaching}
                    onClick={() => void handleAttachDevice()}
                  >
                    <CheckCircle2 />
                    {isAttaching ? 'Joining...' : 'Join this Team dataset'}
                  </Button>
                </>
              ) : (
                <div className="flex min-h-64 flex-col items-center justify-center rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                  <FileJson className="mb-3 size-8" />
                  Scan or import a join artifact to continue.
                </div>
              )}
            </CardContent>
          </Card>
        </section>
      </div>
    </main>
  );
}

export function JoinArtifactReviewPanel({ review }: { review: JoinArtifactReview }) {
  return (
    <dl className="grid gap-3 rounded-md border border-border p-3 text-sm">
      <ReviewRow label="Team dataset" value={review.datasetName} />
      <ReviewRow label="Dataset ID" value={review.datasetId} mono />
      <ReviewRow
        label="Recommended Event sync scope"
        value={review.recommendedEventKeys?.join(', ') ?? 'All events'}
      />
    </dl>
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
    <div className="grid gap-1 sm:grid-cols-[12rem_minmax(0,1fr)] sm:items-center">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={mono ? 'truncate font-mono text-xs' : 'truncate font-medium'}>{value}</dd>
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
