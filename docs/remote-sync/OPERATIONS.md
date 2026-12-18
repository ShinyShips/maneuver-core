# Remote sync operations guide

This runbook covers high-impact Remote sync work. Use the least authority that fits the job:

| Operation                                                          | Required authority                 |
| ------------------------------------------------------------------ | ---------------------------------- |
| Create/reopen a dataset, inspect health, issue/rotate join access  | Signed-in dataset operator         |
| Replicated cleanup, targeted device revocation, Post-rejoin review | Provisioned Cleanup-capable device |
| Global rejoin reset, Portable snapshot, Destructive restore        | Team-run loopback Recovery agent   |

Operator sign-in, ordinary membership, a Dataset join artifact, and Cleanup authority are distinct.
The scouting app does not expose dataset administration.

## Export choices

| Export                            | Authority and connectivity     | Meaning                                                                              |
| --------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------ |
| Current device local replica      | Any device; works offline      | Records currently on that device; may be incomplete and labels known unsynced work   |
| Selected events from Team dataset | Ordinary joined device; online | Reads requested remote events without widening local retention                       |
| Full Team dataset                 | Ordinary joined device; online | Every current Canonical sync document, including scouting records and Scout profiles |
| Portable dataset snapshot         | Recovery agent                 | Restore-grade dataset identity, Canonical documents, and cursor identity             |

If an online export fails, explicitly choose whether to fall back to the local replica. Never label
a local fallback as dataset-complete.

## Start the loopback Recovery agent

The Recovery agent is a Node process on a trusted team workstation. It binds only to `127.0.0.1`,
accepts one exact Utilities origin, and requires both a random bearer token and an independent
nonce. Maneuver does not run a hosted agent.

Set the exact browser origin, not a page URL. For example, use `https://scouting.example.org` or
`http://localhost:5173`, with no path or trailing slash. Choose a local snapshot directory that is
backed up and protected from ordinary scout access.

### Hosted Firebase project

Configure Application Default Credentials for a trusted identity that can mint Firebase custom
tokens, then set:

```dotenv
GOOGLE_APPLICATION_CREDENTIALS=/secure/path/team-recovery-service-account.json
MANEUVER_FIREBASE_PROJECT_ID=your-project-id
MANEUVER_FIREBASE_API_KEY=your-web-api-key
MANEUVER_FIREBASE_AUTH_DOMAIN=your-project-id.firebaseapp.com
MANEUVER_RECOVERY_ALLOWED_ORIGIN=https://scouting.example.org
MANEUVER_RECOVERY_SNAPSHOT_DIR=/secure/path/maneuver-snapshots
```

The hosted launcher uses ADC to mint one custom token with `maneuverServerLocal: true`, exchanges
that token inside the Node process, and does not send it to the browser.

### Local Auth and Firestore emulators

Start `npm run firebase:emulators`, then configure:

```dotenv
MANEUVER_FIREBASE_PROJECT_ID=maneuver-dev
MANEUVER_FIREBASE_AUTH_EMULATOR=127.0.0.1:9099
MANEUVER_FIRESTORE_EMULATOR=127.0.0.1:8080
MANEUVER_RECOVERY_ALLOWED_ORIGIN=http://localhost:5173
MANEUVER_RECOVERY_SNAPSHOT_DIR=.maneuver/remote-sync-snapshots
```

Emulator mode does not use production ADC. The launcher creates a unique temporary Auth-emulator
user, assigns the server-local custom claim, signs the named Web Auth app in with email/password,
and deletes the user when the agent stops.

### Launch and connect

Run:

```bash
npm run remote-sync:recovery-agent
```

The terminal prints:

- an endpoint in the form `http://127.0.0.1:<port>`;
- the allowed Utilities origin;
- a bearer token;
- a nonce;
- the resolved snapshot directory.

Keep the terminal open. Paste the endpoint, bearer, and nonce into Utilities. The browser keeps the
two secrets only in memory and sends them only to the loopback agent. The agent rejects a different
origin, a non-loopback host, a missing bearer, or a missing nonce. Stop it when the recovery session
ends.

Optional settings are documented by:

```bash
npm run remote-sync:recovery-agent -- --help
```

## Provision Cleanup authority

Cleanup is a device capability, not an operator-account capability. Its target must already be a
joined scout:

1. Join the intended Cleanup device through the ordinary scouting flow.
2. Reopen the dataset in Utilities and select that device from the joined-device list.
3. Create and save a Cleanup provisioning artifact targeted to that exact device ID.
4. Transfer the artifact privately to the target device.
5. On that device, open Utilities on the same origin as the joined scouting app and import the
   artifact.
6. Confirm the Cleanup state before enabling cleanup, revocation, or Post-rejoin review controls.

Provisioning verifies the artifact target against the browser's anonymous scout Auth membership.
An artifact targeted at another device must be rejected. Reopening as the dataset owner does not
recover a raw Cleanup secret from Firestore. Keep the artifact secure, or use the server-local
recovery path when the saved Cleanup material is unavailable.

## Canonical cleanup

Use cleanup only for shared records that should disappear from every joined replica.

1. Prefer a Portable snapshot first when the data may be needed again.
2. Enter one `document-type|document-id` target per line.
3. Enter an operator-visible reason.
4. Acknowledge the replicated deletion and submit once.
5. Refresh health and confirm the resulting cleanup event.

Cleanup publishes Canonical tombstones; it is not a local database delete. Every joined device
eventually observes the deletion through the cursor log.

Cleanup removes the obsolete payload from the current Canonical document. Take a Portable snapshot
before cleanup if that content may be needed again; the tombstone is not a recovery copy.

If sync reports an invalid Canonical payload, investigate the affected record and use authorized
Cleanup if it should be removed. Devices can then replay past its malformed historical revision
to the valid deletion. Until the current record is repaired, sync stops without discarding queued
work. A malformed current record may also prevent a Portable snapshot; retain any usable local
export before destructive action.

## Targeted device revocation

Use targeted revocation when one device should lose push and pull access.

1. Select the joined device by its visible name and ID.
2. Confirm that the device will immediately lose Remote sync authority.
3. Revoke it and refresh health.

The device keeps local scouting data, but its old membership cannot push or pull and its queued
writes are not replayed. Other joined devices remain connected.

## Global rejoin reset

Use Global reset only for broad credential or membership compromise. It requires the connected
Recovery agent and the exact typed dataset name.

The operation revokes every active device and join credential, then returns one replacement join
artifact. Save that replacement immediately and have every scout complete the normal join flow.
Global reset is intentionally more disruptive than ordinary join-credential rotation.

## Review Post-rejoin recovery

After a revoked device joins again, it may submit surviving local work separately from its live
replica. Larger submissions become groups of up to five entries, with durable retry progress on the
originating device. A Cleanup-capable Utilities session should:

1. inspect the batch identity and revoked source device;
2. review the batch summary and preview conflicts against current Canonical state;
3. select safe entries for one smart-merge approval, or drill into an entry to choose an intentional submitted value;
4. hold entries with a manual conflict or insufficient context;
5. reconsider held entries later when new context is available.

Submission never bypasses review and never replays the old Remote sync queue.

## Portable snapshots

With the Recovery agent connected, Utilities can create a labeled Portable dataset snapshot and
download it. The agent stores snapshots in its configured local directory; Firestore Rules deny
snapshot storage and browser access.

Utilities lists completed snapshots from the agent's durable archive, including recovery points
created by an earlier agent process. Each snapshot is staged with a local archive receipt, its
attributed Backup event is durably recorded, and only then does the snapshot become listable. A
pending receipt is reconciled after agent restart. Each receipt binds the exact snapshot body with
a SHA-256 digest; completion, listing, and download verify its content and event identity. One
corrupt archive is isolated from unrelated valid recovery points, and a failed pending Backup event
does not hide completed snapshots. A requested corrupt snapshot still fails closed when read.
Concurrent attempts to stage different contents under the same snapshot identity are rejected.

Before risky maintenance, create a label that names the reason and verify the resulting file can be
downloaded or read from the snapshot directory.

## Destructive restore

Restore replaces a Team dataset rather than merging it. Before submitting:

1. inspect the imported snapshot's dataset identity and document count;
2. select the matching active dataset;
3. read the Destructive restore warning;
4. type the exact dataset name.

Every request rechecks dataset ID and exact name. When an existing target would be replaced, the
Recovery agent first creates a Pre-restore safety snapshot. If that succeeds, restore proceeds. If
it fails, the first request stops and returns an Emergency override challenge. Utilities reveals a
separate acknowledgement only then; the opaque override token remains inside the recovery port.
The override expires after five minutes, is consumed before publication, and is bound to the exact
snapshot, current state, actor, typed name, and reason. It never bypasses dataset or name checks. A
fresh target has no prior dataset to snapshot.

An existing target keeps its current Firebase `ownerUid`; the portable file does not transfer
provider ownership.

Joined devices apply a published Destructive restore as authoritative even when their local
records have newer corrections. Catch-up clears queued versions of the replaced records before
pushing, so those displaced edits cannot immediately undo the operator's restore.

### Interrupted recovery

Destructive restore and Global rejoin reset hold a dataset mutation lease. A running Recovery agent
renews it every 20 seconds; the durable lease lasts 120 seconds. Ordinary sync remains blocked while
the mutation record exists, including after a crash or expiry.

After an agent crash, restart it and retry the matching operation after the last lease expires:
Destructive restore recovers an interrupted restore; Global rejoin reset recovers an interrupted
reset. A snapshot-only request cannot replace an interrupted restore. A failed partial mutation
also requires the matching recovery operation. Do not manually delete the mutation record to
unblock clients: they could observe partially replaced data.

Every mutation publication checks ownership in the same Firestore transaction as its writes. An
older agent that resumes after another recovery has taken over cannot publish further chunks or
final state.

### Restore into a fresh Firebase deployment

For an absent target dataset:

1. Create or identify the Firebase Auth operator account that should own it.
2. Obtain that account's UID from its Utilities session or the target project's Firebase
   Authentication console.
3. Set the UID before starting the Recovery agent:

```dotenv
MANEUVER_RECOVERY_RESTORE_OWNER_UID=target-operator-firebase-uid
```

4. Start and connect the Recovery agent in Utilities without reopening an existing dataset.
5. Import the Portable snapshot, inspect its identity, type its exact dataset name, and restore.

The restore creates the target operator record with the dataset in the same final publication.
Without the setting, an absent-target restore fails before Canonical document writes begin.
Existing-dataset restores ignore the setting and preserve their owner.

After migration, sign in as the configured target operator. Utilities refreshes the owned list and
can reopen the restored dataset for that account. Issue the dataset's first new join artifact, join
a test scout, and verify cursor-zero catch-up before moving the team.

## Competition-day checklist

- Verify Queue health on more than one device.
- Confirm the intended Cleanup-capable Utilities device is provisioned.
- Keep join, Cleanup provisioning, and Recovery-agent secrets in separate trusted locations.
- Take a labeled Portable snapshot before risky maintenance.
- Prefer targeted revocation over Global reset.
- Record a reason for cleanup and restore actions.
- Preserve Offline transfer as a fallback; Remote sync availability must never block scouting.
