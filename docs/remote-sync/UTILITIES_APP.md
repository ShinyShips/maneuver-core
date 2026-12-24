# Manage Sync guide

Open **Data Actions → Remote Sync → Manage Sync** (`/remote-sync/manage`). Switch back
to **My Device** to scout. The two views use separate sign-ins in the same app.

Manage Sync composes three distinct authorities:

- a signed-in, non-anonymous Firebase operator creates and reopens owned datasets and manages join
  access;
- the owner manages data, backs up and restores the space, disconnects devices, and can grant a joined
  device permission to delete shared records, disconnect devices, download backups and review recovery data;
- an optional team-run loopback Recovery agent archives Portable snapshots and restores from them.

Maneuver hosts none of these services. The team owns the Firebase project and, if it uses one, the
Recovery agent workstation.

## Sign in as an operator

1. Follow [Firebase setup](FIREBASE_SETUP.md) to paste your team's Web app settings in Manage Sync.
   Check the displayed project ID. To switch, sign out and choose **Change Firebase project**.
2. For a hosted project, sign in with the team-managed Google account that owns the dataset.
3. For local development, sign in with an Auth-emulator email/password account or create a
   disposable emulator account.
4. Confirm Manage Sync shows a non-anonymous operator session before creating or reopening a dataset.

Manage Sync Auth and scout Auth use separately named Firebase apps. Signing into Manage Sync never
signs the scouting app in as the operator. Sign out when operator work is complete; in-memory
artifacts and Recovery-agent secrets are cleared. Device permissions remain in effect.

## Create a team space

1. Choose a name your scouts will recognize. Team number and season are optional.
2. Under **Suggested events**, search by name or code, choose events, and tap **Done**.
   The default is **All events**. Scouts can change the list on their devices.
3. Select **Create space and get QR code**.
4. Have scouts open **Remote sync** and scan the code. You can also copy or download the invite.

Dataset creation binds ownership to the current Firebase operator UID. It does not create a
Maneuver-hosted account or join a scouting device.

## Reopen an owned dataset and inspect health

After signing in, choose **Already have a team space? Find your invite**. Select the team
space and tap **Open team space**. Changing the selection closes the previous space.

Use **Refresh status** to check shared records and joined devices before making changes.

Sign in with the owner's account on any device. Choose **Open team space** and **Show
invite QR code**. Manage Sync checks the saved invite against its active credential before
showing it. Refreshing or signing out does not replace it.

Spaces created before owner invite storage may have only a hash. A downloaded invite
still works while active. Choose **Make a new invite** once to save a replacement to the
space. This invalidates the old invite without disconnecting scouts who already joined.

## Copy, download, issue, and rotate join access

A Dataset join artifact contains dataset/backend identity and a reusable admission secret. QR,
copyable JSON, and downloaded JSON are equivalent representations.

- Share it only with intended scouts.
- Do not put it in source control, screenshots, tickets, or public chat.
- The scout uses the secret only during explicit join; its durable connection does not retain it.
- Download a copy if you need to share the invite offline.

To issue access:

1. Acknowledge that an existing active artifact may stop admitting new devices.
2. Select **Make a new invite** once.
3. Copy or download the replacement immediately.
4. Replace every distributed copy of the old artifact.

If the dataset has no active credential, as after a fresh migration, the action creates its first
one. If it has one, the action revokes that credential and creates a replacement. More than one
active credential is treated as an inconsistent state that must be investigated. Issuance works
after reopening because Manage Sync queries credential metadata; it does not need or reveal an old
secret. Rotation leaves existing memberships connected. Direct Firestore edits are not supported.

## Device permissions

The owner can manage data immediately. Follow the
[walkthrough](TEAM_FIREBASE_WALKTHROUGH.md#let-a-trusted-teammate-manage-data)
to grant a trusted device access or remove its permission without disconnecting it.

## Back up and restore

Open the team space and use **Backup & Restore**. To copy a backup into a new space, choose **Create
from backup** before opening one. Follow the [browser backup and restore guide](BROWSER_RECOVERY.md).

## Connect the Recovery agent (optional)

The **Back up or restore team data** section needs the Recovery agent. Skip it unless your team archives
Portable snapshots on a workstation.

Start the process using the [operations runbook](OPERATIONS.md). It prints:

- an endpoint in the exact form `http://127.0.0.1:<port>`;
- a bearer token;
- a nonce.

Paste all three into the Recovery-agent panel and connect. The agent's allowed origin must exactly
match the Manage Sync page origin, including scheme and port but excluding the path. Token and nonce
fields are masked, remain memory-only, and are not echoed in status or error messages. Stop the
agent when the session is over.

Portable snapshots and restoring from them stay disabled until the loopback connection is healthy.
There is no remote Maneuver endpoint to substitute.

## Canonical cleanup

With Cleanup authority active:

1. choose **Browse records**, search for reports or scout profiles and select the records to delete;
2. enter an attributed reason;
3. acknowledge the replicated deletion;
4. submit once and refresh health.

The app deletes up to five records at a time. If a group fails, review the remaining selection before retrying.

Cleanup writes Canonical tombstones so every joined device eventually observes the removal.
[Download a backup](BROWSER_RECOVERY.md#download-a-backup) first when the data may be needed later.

## Revoke one joined device

Select a visible device, acknowledge the immediate loss of Remote sync access, and revoke it. The
device keeps local scouting records, but its old membership cannot push or pull. Other joined
devices remain connected.

## Disconnect everyone

If an invite or several devices may be compromised, open **Disconnect everyone**, type the exact space
name and confirm. Every device stops syncing, device permissions are removed and the old invite stops
working. Team records stay in place. Share the new invite so scouts can join again.

This is not ordinary rotation. **Make a new invite** leaves joined devices connected.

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

With the Recovery agent connected, enter a useful label and create a snapshot. Manage Sync can
list and download completed snapshots from the agent's durable local archive, including snapshots
created before the current process started. Snapshot payloads remain in the configured local
directory; Firestore stores only their attributed Backup events, and Rules deny browser access to
snapshot storage. Pending local archive receipts are reconciled after an agent restart before they
become listable.

## Import and restore a snapshot

These steps are for Portable snapshots made by the Recovery agent. Before restore:

1. import and inspect the file's dataset ID, display name, and document count;
2. for an existing target, reopen it and confirm its dataset ID matches the snapshot;
3. for a fresh target, leave no dataset active and start the Recovery agent with
   `MANEUVER_RECOVERY_RESTORE_OWNER_UID` set to the intended target operator;
4. read the Destructive restore warning;
5. type the exact active-dataset or snapshot dataset name.

Each restore request repeats the dataset-ID and exact-name checks. The Recovery agent first attempts
a Pre-restore safety snapshot when an existing target would be replaced. If that fails, the request
stops and Manage Sync reveals a separate Emergency override acknowledgement. Only a later
acknowledged retry may proceed. The opaque override token stays inside the recovery port and cannot
bypass identity checks. It expires after five minutes, is consumed before restore publication, and
is bound to the exact snapshot, current state, recovery principal, typed name, and reason. A fresh
target has no prior dataset to snapshot.

An existing dataset preserves its current Firebase owner UID. After a fresh restore, Manage Sync
refreshes the owned list and reopens the dataset only when the signed-in operator matches the
configured target UID; otherwise that target owner must sign in. See
[Restore into a fresh Firebase deployment](OPERATIONS.md#restore-into-a-fresh-firebase-deployment).

Do not pre-authorize an Emergency override. Investigate the snapshot-store failure unless recovery
is genuinely urgent.
