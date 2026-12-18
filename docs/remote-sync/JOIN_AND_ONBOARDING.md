# Join and onboarding guide

This guide is for an ordinary scouting device. Obtain a Dataset join artifact from the team
operator, then open `/remote-sync` in the scouting app. Dataset creation, credential rotation, and
recovery belong in the separate Utilities app.

## Artifact-first join

1. Scan the artifact QR. If camera access is unavailable, import the downloaded JSON file or expand
   the paste fallback and paste the artifact JSON.
2. Review the decoded artifact before anything is saved. Confirm the Team dataset name and backend
   are expected.
3. Give the device a recognizable display name.
4. Review the recommended Event keys. They are device-local defaults, not dataset permissions.
5. Confirm any warning about pruning out-of-scope local records or unsynced writes.
6. Complete the join. The app validates remote admission before it saves the connection or changes
   the local Event scope.

The join artifact contains a reusable Dataset admission secret. Handle every QR, JSON file, and
pasted copy like a team access token. Rotation stops an old artifact from admitting new devices;
it does not disconnect devices that already joined.

## What the device retains

For Firebase, the scouting app signs into a separately named app as an anonymous user. During the
explicit join, it proves possession of the admission secret and establishes a membership for that
Firebase user and Maneuver device ID.

The durable Maneuver connection keeps only dataset identity, device identity, Event scope, queue
state, and an opaque backend descriptor. It does **not** retain the admission credential or repeat
the join proof on ordinary sync and export retries.

Connections saved by earlier builds may contain provider fields or reusable secrets. The current
app removes those legacy durable records instead of migrating the secret. If an upgrade leaves the
device disconnected, obtain a valid artifact and complete an explicit join again. A legacy join
artifact may still be accepted for transition, but its secret is never copied into the new durable
connection.

## Join review and local data

Joining is not permission to silently discard local scouting records. If the selected Event sync
scope would prune existing out-of-scope records or unsynced writes, the app requires explicit
confirmation before applying the scope.

After joining:

- scouting stays local-first;
- in-scope local changes enter the durable Remote sync queue;
- while the app is open, the shared Remote sync runtime performs initial catch-up and responds to
  queued writes, reconnects, connection changes, and return to the foreground;
- **Sync now** requests an immediate attempt;
- committed writes leave the queue and the device Sync cursor advances;
- pulled changes are applied without being requeued;
- Scout profiles remain season-wide rather than Event-scoped.

The Event sync scope is a mutable device-local selection. Widening it catches up matching history
from the existing cursor log. Narrowing it can prune local records and requires confirmation when
unsynced work would be discarded.

## Ordinary joined-device authority

An ordinary joined device can:

- push and pull Canonical sync documents for its selected events;
- see Queue health and broad Read-only dataset health;
- see high-level recent cleanup and restore awareness;
- create a local Human-readable export and, while online, selected-event or full-dataset exports;
- disconnect without deleting its local scouting data.

It cannot:

- create, rotate, or recover Dataset join credentials;
- create or restore Portable dataset snapshots;
- perform replicated cleanup or revoke another device;
- inspect or approve privileged Post-rejoin recovery batches;
- obtain Cleanup authority from a normal join artifact;
- use an operator or cleanup artifact as a join artifact.

Cleanup authority requires a separate device-targeted provisioning artifact and an explicit
provisioning step. It is not implied by lead mode, operator sign-in, or ordinary membership.

## Revocation, disconnect, and rejoin

A manual disconnect clears the Remote sync connection and signs out the backend scout session; it
does not erase local scouting data.

A revoked device becomes Hard disconnected: it keeps local data but cannot push or pull. Its old
Remote sync queue is discarded so stale authority cannot replay it automatically.

To return, join again through the normal artifact flow. Local records created or changed during the
revoked period are prepared as a separate Post-rejoin resubmission batch. Submission does not merge
them automatically; a Cleanup-capable or server-local reviewer previews conflicts and decides
which entries to import, resolve intentionally, or hold.

Before normal catch-up, the device saves recovery candidates separately from its live replica and
removes their unreviewed live copies. Catch-up rebuilds the live records from trusted Canonical
state. Ordinary new scouting then uses that trusted baseline; editing a record must not silently
republish fields held for privileged review. Held recovery copies remain available for later
reconsideration.

Large submissions are automatically divided into groups of up to five entries. If a request fails,
the device retains its submission plan and reports acknowledged progress. Retry resumes that plan
with the same submission identities, including when the server accepted a group but its response
was lost; it does not create duplicate recovery groups.

## Other transfer paths remain available

Joining a Team dataset does not disable JSON import/export, QR Offline transfer, or Peer transfer.
Use those flows when they fit the situation; their transport does not require Remote sync
membership or use its Sync cursor. When a joined device imports scouting records through those
flows, the accepted local changes enter its ordinary Remote sync queue for replication.
