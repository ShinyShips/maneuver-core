# Join and onboarding guide

Ask your scouting lead for an invite, then open **Remote sync** in the scouting app.
Scouts do not need the owner's login. Team leads can [manage invites in Manage Sync](UTILITIES_APP.md).

## Join your team space

1. Scan the QR code or choose **Open invite file**. If you received text, choose **Paste invite
   instead**, paste all of it, and select **Check invite**.
2. Under **Check your team**, make sure you recognize the name. If two spaces have the same
   name, ask your lead to compare the team space ID under **Invite details**.
3. Give this device a name your team will recognize, like “Red 1 tablet”.
4. Open **Events to sync**. Search by name or code, choose one or more events, then tap
   **Done**. Choose **All events** to sync everything. Use **Enter event codes** for a
   custom event that isn’t listed.
5. Choose **Join team space**. If a warning says you could lose work, choose **Keep my work**
   and ask your lead before removing anything.
6. Look for **Connected to** and your team name. Tap **Sync now** to check for updates.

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
- scout profiles and unsent reports already on the device are queued too. Records from another team
  space, records waiting for a rejoin review and incomplete records stay on the device;
- while the app is open, the shared Remote sync runtime performs initial catch-up and responds to
  queued writes, reconnects, connection changes, and return to the foreground;
- **Sync now** requests an immediate attempt;
- committed writes leave the queue and the device Sync cursor advances;
- pulled changes are applied without being requeued;
- Scout profiles remain season-wide rather than Event-scoped.

If the team deletes or restores a record while this device has an unsent edit to it, the edit is saved
for review instead of being lost or published. Look for **Offline edits saved on this device** in **My
Device**. A match scouted again after the device received its deletion syncs normally. See
[what happens to deleted reports](BROWSER_RECOVERY.md#what-happens-to-deleted-reports).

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
- download a team backup or restore the space;
- perform replicated cleanup or revoke another device;
- inspect or approve privileged Post-rejoin recovery batches;
- obtain Cleanup authority from a normal join artifact;
- use an operator or cleanup artifact as a join artifact.

The owner can manage team data directly and delegate access to a joined device in **Manage Sync → Device permissions**.

## Revocation, disconnect, and rejoin

A manual disconnect clears the Remote sync connection and signs out the backend scout session; it
does not erase local scouting data.

A revoked device becomes Hard disconnected: it keeps local data but cannot push or pull. Its old
Remote sync queue is discarded so stale authority cannot replay it automatically.

To return, join again through the normal artifact flow. Local records created or changed during the
revoked period are prepared as a separate Post-rejoin resubmission batch. Submission does not merge
them automatically; a Cleanup-capable device or the team owner previews conflicts and
decides which entries to import, resolve intentionally, or hold.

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
