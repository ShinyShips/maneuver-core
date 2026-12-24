# Manage Sync guide

Open **Data Actions → Remote Sync → Manage Sync** (`/remote-sync/manage`). Switch back
to **My Device** to scout. The two views use separate sign-ins in the same app.

Manage Sync works with two levels of access:

- a signed-in, non-anonymous Firebase operator creates and opens owned datasets and manages join
  access;
- the owner manages data, backs up and restores the space, disconnects devices, and can grant a joined
  device permission to delete shared records, disconnect devices, download backups and review recovery data.

Maneuver does not host your data. The team owns the Firebase project.

## Sign in as an operator

1. Follow [Firebase setup](FIREBASE_SETUP.md) to paste your team's Web app settings in Manage Sync.
   Check the displayed project ID. To switch, sign out and choose **Change Firebase project**.
2. For a hosted project, sign in with the team-managed Google account that owns the dataset.
3. For local development, sign in with an Auth-emulator email/password account or create a
   disposable emulator account.
4. Confirm Manage Sync shows a non-anonymous operator session before creating or opening a dataset.

Manage Sync Auth and scout Auth use separately named Firebase apps. Signing into Manage Sync never
signs the scouting app in as the operator. Sign out when operator work is complete; in-memory
invites and permission codes are cleared. Device permissions remain in effect.

## Create a team space

1. Choose a name your scouts will recognize. Team number and season are optional.
2. Under **Suggested events**, search by name or code, choose events, and tap **Done**.
   The default is **All events**. Scouts can change the list on their devices.
3. Select **Create space and get QR code**.
4. Have scouts open **Remote sync** and scan the code. You can also copy or download the invite.

Dataset creation binds ownership to the current Firebase operator UID. It does not create a
Maneuver-hosted account or join a scouting device.

## Open an owned dataset and inspect health

If you own one team space, it opens when you sign in. If you own several, pick one under **Your team
spaces** to open it. Picking another closes the first. If a space can't be opened, choose **Try again**.

Use **Refresh status** to check shared records and joined devices before making changes.

Sign in with the owner's account on any device and choose **Show invite details**. Manage Sync
checks the saved invite against its active credential before showing it. Refreshing or signing out
does not replace it.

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
after signing in again because Manage Sync queries credential metadata; it does not need or reveal an old
secret. Rotation leaves existing memberships connected. Direct Firestore edits are not supported.

## Device permissions

The owner can manage data immediately. Follow the
[walkthrough](TEAM_FIREBASE_WALKTHROUGH.md#let-a-trusted-teammate-manage-data)
to grant a trusted device access or remove its permission without disconnecting it.

## Back up and restore

Open the team space and use **Backup & Restore**. To copy a backup into a new space, choose **Create
from backup** before opening one. Follow the [browser backup and restore guide](BROWSER_RECOVERY.md).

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
