# Remote sync

Remote sync is an optional way for a team's devices to share scouting data through a Firebase project
the team owns. Scouting still works offline: each device saves its work locally and sends it when it
has a connection. QR, JSON and peer transfer keep working whether or not a device has joined.

In the app, open **Data Actions → Remote Sync** (`/remote-sync`). It has two views:

- **My Device** (`/remote-sync/device`) is where scouts join and sync. Joined devices open it directly.
- **Manage Sync** (`/remote-sync/manage`) is where leads connect Firebase, share invites, manage
  devices, and back up or restore the team's data.

## Which guide do I need?

| I want to | Read |
| --- | --- |
| Join, sync at an event, or set up Remote sync for a team | [Team walkthrough](TEAM_FIREBASE_WALKTHROUGH.md) |
| Look up a Manage Sync feature | [Manage Sync](UTILITIES_APP.md) |
| Back up, restore or copy a team space | [Backup and restore](BROWSER_RECOVERY.md) |
| Delete shared records, disconnect devices or fix a sync problem | [Operations](OPERATIONS.md) |
| Know what a device stores and shares when it joins | [What happens when a device joins](JOIN_AND_ONBOARDING.md) |
| Configure Firebase for a hosted copy, or deploy rules from the command line | [Firebase setup](FIREBASE_SETUP.md) |
| Work on the code, run the tests or look up a term | [Developer guide](DEVELOPMENT.md) |
| Check the whole flow by hand on two browsers | [Manual two-device test](NEW_USER_TEST.md) |

## Ways to move data

| Method | Needs | Best for |
| --- | --- | --- |
| QR or JSON | Nothing | Sharing without a network |
| Peer transfer | A network that lets the devices reach each other | Sending directly between a scout and a lead |
| Remote sync | The team's Firebase project and internet access | Keeping every joined device up to date |

## Who can do what

| Person or device | Can do |
| --- | --- |
| Space owner, signed in to Manage Sync | Everything: invites, device permissions, deleting records, backup, restore and disconnecting devices |
| Joined device | Send and receive reports for its chosen events, see team space status and export data |
| Joined device with permission to manage data | Also delete shared records, disconnect devices, download backups and review restore conflicts |

An invite only lets a device join. It never gives permission to manage data. Manage Sync has its own
sign-in, separate from the scout session in the same browser.
