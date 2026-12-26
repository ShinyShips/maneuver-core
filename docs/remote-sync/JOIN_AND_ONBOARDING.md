# What happens when a device joins

This page explains what a device stores and shares when it uses Remote sync. For the steps to join, see
the [team walkthrough](TEAM_FIREBASE_WALKTHROUGH.md#join-as-a-scout).

## Joining

An invite contains a secret that lets a device join one team space. The device uses it once, while
joining, and doesn't save it. Replacing the invite stops new devices from using the old one, but devices
that already joined stay connected.

After that, the device keeps the team space and device IDs, the events it syncs, its unsent changes and
its place in the shared history. Firebase signs it in anonymously, so scouts don't need an account.

## What gets shared

When a device joins, its existing match and pit reports for the selected events, and its scout
profiles, are sent to the team. These stay on the device:

- records that came from another team space;
- work waiting for review after a disconnection;
- incomplete or damaged records.

From then on, new reports are saved on the device first and sent when it is online. The app syncs while
it is open: when it starts, when there is new work, when the connection returns, when the user comes
back to it and about every six minutes. **Sync now** syncs right away, and **Recent changes** lists what
the device has sent and received.

Reports imported through JSON or QR are sent to the team too.

## Pit reports and robot photos

The team has one pit report for each robot at each event. If two scouts report on the same robot, the
reports are combined: the newer answers win, and the older report fills in anything missing.

Photos are made smaller and sent after the reports, so they never hold reports up. A photo can take
until the next sync to reach other devices. A report without a photo never removes one that is already
on a device.

## Choosing events

**Events to sync** applies only to that device. Adding an event downloads its earlier reports. Removing
one clears its reports from the device, but not from the team space. The app asks first if that would
lose unsent work. Scout profiles always sync, whichever events are selected.

## If the team deletes a report you edited

If the team deletes or restores a report while a device has an unsent edit to it, the edit is kept for
review instead of being lost or sent. The scout sees **Offline edits saved on this device** in **My
Device**. See [what happens to deleted reports](BROWSER_RECOVERY.md#what-happens-to-deleted-reports).

## Leaving and coming back

**Disconnect** stops syncing but keeps the scouting data on the device.

If a lead disconnects the device, it also keeps its data, but its unsent changes are not sent. Join again
with an invite to return. Work done while disconnected is set aside, the device downloads the team's
current records, and the scout chooses **Send for review**. The owner
[decides what to add](OPERATIONS.md#review-work-after-a-device-rejoins).

If sending for review is interrupted, choose it again. It continues where it stopped, without creating
duplicates.
