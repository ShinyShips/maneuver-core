# Remote sync operations guide

How to delete shared records, disconnect devices, review held work and fix common sync problems. The
space owner can do all of these in **Manage Sync**. A device with permission to manage data can delete
records and disconnect a single device from **My Device**.

## Delete shared records

Use this for records that should disappear from every device, such as duplicates.

1. [Download a backup](BROWSER_RECOVERY.md#download-a-backup) if you might need the records again.
   Deleting removes their contents from the current team data.
2. Under **Delete records or disconnect devices**, choose **Browse records** and select the records.
   Check the event, scout and time on each one.
3. Enter a reason, confirm the warning and choose **Delete shared records**.

Deleting a pit report removes its photo from every device. The team's Firebase project keeps the photo, so
that restoring a backup can bring it back. An administrator can delete it from the `pit_photos` collection.

Records are deleted in groups of up to five. If deletion stops partway, the finished groups stay
deleted. Review what is still selected before you retry.

Each device removes the records the next time it syncs. An old upload can't bring a deleted report
back, but a scout who received the deletion can scout that match or robot again. See
[what happens to deleted reports](BROWSER_RECOVERY.md#what-happens-to-deleted-reports).

## Disconnect one device

Use this when one device should no longer send or receive team data, such as a lost tablet.

Select the device by name and ID, confirm the warning and disconnect it. Other devices stay connected.
The device keeps the scouting data saved on it, but its waiting uploads are not sent. If it joins again,
its work goes to [review](#review-work-after-a-device-rejoins).

## Disconnect everyone

Use this only if an invite or several devices may have been compromised. Only the owner can do it.

Open **Delete records or disconnect devices → Disconnect everyone**, type the space name and confirm.
Every device stops syncing, device permissions are removed and the old invite stops working. Team
records stay. Share the new invite and have every scout join again.

If you lose the connection partway, refresh the page and check the invite before you retry.

To replace an invite without disconnecting anyone, use **Make a new invite**.

## Review work after a device rejoins

A disconnected device can keep scouting. When it joins again, the scout can choose **Send for review**
to share that work, and nothing is added to the team's records until someone approves it.

In **Manage Sync**, the owner opens **Review work after a scout rejoins**, chooses the work to
review and compares the two versions of each entry:

- **Combine changes** merges the scout's entry with the team's record.
- **Use the scout’s version** appears when the versions disagree. It replaces the team's record on every
  device, even if the team's record is newer.
- **Save for later** holds the entry. Choose **Review again** to come back to it.

You can act on up to five entries at a time.

## Fix a sync problem

**A report hasn't arrived.** Open **My Device** on the device that scouted it and look for the report under
**Recent changes**.

- **It says Sent:** tap **Sync now** on the other device, then check its own **Recent changes**.
- **It isn't listed:** check that **Events** includes the report's event, because reports from other events
  stay on the device. Then check **Unsent**, and tap **Sync now** if anything is waiting.

**A scout profile couldn't be synced.** The shared copy of that profile is damaged. Reports still sync,
and each device keeps its last good copy. The scout's next change usually repairs it. If not, delete the
profile under **Browse records**. The notice clears after the next sync.

**A broken report is stopping sync.** The Sync page names the report by team, match, event and scout, or
by its ID if those can't be read. Find it under **Browse records** and delete it. Devices keep their
unsent work and sync again once it is gone.

A damaged record can also stop a backup. Export what you can from **JSON Data Transfer** before you
delete anything.

## Export data

The **JSON Data Transfer** page offers these scouting exports. For a file you can restore from, use
[a backup](BROWSER_RECOVERY.md#download-a-backup) instead.

| Export | What it contains |
| --- | --- |
| Current device's local replica | What is saved on this device, which may be incomplete. Works offline. |
| Selected events from Team dataset | The team's records for the events you enter. Needs a connection. |
| Full Team dataset | All of the team's records and scout profiles. Needs a connection. |

If an online export fails, you can export this device's data instead. Don't treat that file as complete.

## Event-day checklist

- Check that more than one device shows **Sync complete**.
- Check which devices can manage data and when their permission expires.
- Keep invites private.
- Download a backup before deleting or restoring anything, and at the end of each day.
- Disconnect a single device rather than everyone where you can.
- Keep QR or JSON transfer ready in case the network goes down.
