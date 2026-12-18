# Utilities app guide

The separate `/utilities.html` app is the supported operator surface for Remote sync. Dataset
administration does not run in the scouting app.

Utilities composes three distinct authorities:

- a signed-in, non-anonymous Firebase operator creates and reopens owned datasets and manages join
  access;
- a separately provisioned Cleanup-capable Utilities device performs replicated cleanup,
  revocation, and Post-rejoin review;
- the team-run loopback Recovery agent performs Global reset, Portable snapshots, and Destructive
  restore.

Maneuver hosts none of these services. The team owns the Firebase project and runs the Recovery
agent on a trusted workstation.

## Sign in as an operator

1. Confirm the Backend summary names the expected Firebase project and transport.
2. For a hosted project, sign in with the team-managed Google account that owns the dataset.
3. For local development, sign in with an Auth-emulator email/password account or create a
   disposable emulator account.
4. Confirm Utilities shows a non-anonymous operator session before creating or reopening a dataset.

Utilities Auth and scout Auth use separately named Firebase apps. Signing into Utilities never
signs the scouting app in as the operator. Sign out when operator work is complete; in-memory
artifacts and Recovery-agent secrets are cleared, and this Utilities session's Cleanup authority is
deprovisioned.

## Create a Team dataset

1. Enter a recognizable dataset name, team number, and season.
2. Optionally enter recommended Event keys. A scout reviews these as device-local defaults; they
   are not dataset permissions.
3. Select **Create dataset** once.
4. Save the displayed Dataset join artifact immediately.

Dataset creation binds ownership to the current Firebase operator UID. It does not create a
Maneuver-hosted account or join a scouting device. A Cleanup provisioning artifact can be created
only after its target device has joined normally.

## Reopen an owned dataset and inspect health

After signing in, choose a dataset from **Owned Team datasets** and reopen it. The list is queried by
the authenticated owner UID, not reconstructed from browser storage or an operator secret.

Refresh **Dataset health** after reopening and before high-impact work. The workspace reports the
active dataset, Canonical document count, joined-device count, current cursor, and check time.

Raw join and Cleanup secrets are not recoverable from Firestore. Reopening can show active
credential metadata, but it cannot recreate an earlier artifact. Use **Issue replacement join
artifact** to create the first credential for a freshly restored dataset or rotate the single active
credential. Retain the Cleanup provisioning artifact if Cleanup-capable work is required.

## Copy, download, issue, and rotate join access

A Dataset join artifact contains dataset/backend identity and a reusable admission secret. QR,
copyable JSON, and downloaded JSON are equivalent representations.

- Share it only with intended scouts.
- Do not put it in source control, screenshots, tickets, or public chat.
- The scout uses the secret only during explicit join; its durable connection does not retain it.
- Copy or download a newly created or rotated artifact before leaving the current workspace.

To issue access:

1. Acknowledge that an existing active artifact may stop admitting new devices.
2. Select **Issue replacement join artifact** once.
3. Copy or download the replacement immediately.
4. Replace every distributed copy of the old artifact.

If the dataset has no active credential, as after a fresh migration, the action creates its first
one. If it has one, the action revokes that credential and creates a replacement. More than one
active credential is treated as an inconsistent state that must be investigated. Issuance works
after reopening because Utilities queries credential metadata; it does not need or reveal an old
secret. Rotation leaves existing memberships connected. Direct Firestore edits are not supported.

## Enable Cleanup-capable controls

Operator ownership alone does not authorize cleanup, revocation, or Post-rejoin review:

1. Join the intended Cleanup device through the normal scouting flow.
2. Reopen the dataset in Utilities and select that device from the joined-device list.
3. Create and save a Cleanup provisioning artifact targeted to that exact device ID.
4. Transfer the artifact privately to that device.
5. On the target device, open Utilities on the same origin as its joined scouting app and import the
   artifact.

Utilities reuses that browser's separate anonymous scout Auth session, proves the Cleanup
credential, and provisions authority for the already-joined target. Controls remain disabled until
this step succeeds. An artifact targeted at a different device, Auth membership, or dataset is
rejected. Operator sign-in alone never joins a device.

Treat this artifact as a destructive-authority secret. It is not a Dataset join artifact and must
never be distributed to ordinary scouting devices.

## Connect the Recovery agent

Start the process using the [operations runbook](OPERATIONS.md). It prints:

- an endpoint in the exact form `http://127.0.0.1:<port>`;
- a bearer token;
- a nonce.

Paste all three into the Recovery-agent panel and connect. The agent's allowed origin must exactly
match the Utilities page origin, including scheme and port but excluding the path. Token and nonce
fields are masked, remain memory-only, and are not echoed in status or error messages. Stop the
agent when the session is over.

Global reset, snapshots, and restore stay disabled until the loopback connection is healthy. There
is no remote Maneuver endpoint to substitute.

## Canonical cleanup

With Cleanup authority active:

1. enter one target per line in the displayed `document-type|document-id` format;
2. enter an attributed reason;
3. acknowledge the replicated deletion;
4. submit once and refresh health.

Cleanup writes Canonical tombstones so every joined device eventually observes the removal. Take a
labeled Portable snapshot first when the data may be needed later.

## Revoke one joined device

Select a visible device, acknowledge the immediate loss of Remote sync access, and revoke it. The
device keeps local scouting records, but its old membership cannot push or pull. Other joined
devices remain connected.

## Global reset and rejoin

For broad credential or membership compromise, connect the Recovery agent, type the exact dataset
name, and run Global reset. It revokes every active device and join credential, then returns one
replacement join artifact. Save the replacement immediately and have every scout complete the
normal join flow.

Global reset is not ordinary rotation: it intentionally disconnects all devices.

## Review Post-rejoin recovery

With Cleanup authority active:

1. select a pending batch and inspect its revoked source-device identity;
2. inspect the batch summary and preview conflicts against current Canonical state;
3. select safe entries for one smart-merge approval, or drill into an entry to choose an intentional submitted value;
4. hold entries that need manual conflict resolution or more context;
5. reconsider held entries later.

Submission never bypasses review and never replays the old Remote sync queue.
Choosing the submitted value is an explicit replacement: joined devices apply that approved
version even over newer local corrections or queued versions. Ordinary smart merge does not gain
this replacement behavior. Larger device submissions are divided automatically into review groups
of up to five entries, and failed submissions retain retry progress without duplicating groups.

## Create and download Portable snapshots

With the Recovery agent connected, enter a useful label and create a snapshot. Utilities can
list and download completed snapshots from the agent's durable local archive, including snapshots
created before the current process started. Snapshot payloads remain in the configured local
directory; Firestore stores only their attributed Backup events, and Rules deny browser access to
snapshot storage. Pending local archive receipts are reconciled after an agent restart before they
become listable.

## Import and restore a snapshot

Before restore:

1. import and inspect the file's dataset ID, display name, and document count;
2. for an existing target, reopen it and confirm its dataset ID matches the snapshot;
3. for a fresh target, leave no dataset active and start the Recovery agent with
   `MANEUVER_RECOVERY_RESTORE_OWNER_UID` set to the intended target operator;
4. read the Destructive restore warning;
5. type the exact active-dataset or snapshot dataset name.

Each restore request repeats the dataset-ID and exact-name checks. The Recovery agent first attempts
a Pre-restore safety snapshot when an existing target would be replaced. If that fails, the request
stops and Utilities reveals a separate Emergency override acknowledgement. Only a later
acknowledged retry may proceed. The opaque override token stays inside the recovery port and cannot
bypass identity checks. It expires after five minutes, is consumed before restore publication, and
is bound to the exact snapshot, current state, recovery principal, typed name, and reason. A fresh
target has no prior dataset to snapshot.

An existing dataset preserves its current Firebase owner UID. After a fresh restore, Utilities
refreshes the owned list and reopens the dataset only when the signed-in operator matches the
configured target UID; otherwise that target owner must sign in. See
[Restore into a fresh Firebase deployment](OPERATIONS.md#restore-into-a-fresh-firebase-deployment).

Do not pre-authorize an Emergency override. Investigate the snapshot-store failure unless recovery
is genuinely urgent.
