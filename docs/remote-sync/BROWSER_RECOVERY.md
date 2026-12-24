# Browser backup and restore

Space owners can back up, restore and copy a team space from **Manage Sync**. This works in
the browser and needs no extra software. The [Recovery agent](OPERATIONS.md#start-the-loopback-recovery-agent)
is optional.

| Task | Who can do it | Where |
| --- | --- | --- |
| Download a backup | Owner | **Manage Sync → open the space → Backup & Restore** |
| Download a backup | Device allowed to manage data | **My Device → Back up team data** |
| Restore a space | Owner | **Manage Sync → open the space → Backup & Restore** |
| Copy a backup into a new space | Any signed-in lead | **Manage Sync → Create from backup** |
| Review conflicting edits | Owner or a device allowed to manage data | **Review restore conflicts** |

## Download a backup

1. Ask scouts to tap **Sync now**. Reports still waiting on a device are not included.
2. Choose **Download backup** and check that the JSON file was saved.
3. Compare the record counts and events with what you expect.

The file contains every synced match report and scout profile, across all events. Pit scouting
records stay on each device, so share those with **JSON Data Transfer**. Invites, devices and
permissions are not included.

Anyone with the file can read the team's data. Keep it private. Files are named like
`maneuver-backup-3314-2026-12-24-1430.json` and can be up to 50 MB. Maneuver does not keep a
copy or a list of past backups.

## Restore a space

Restoring replaces the shared records for every event. Records missing from the file may be
removed. The owner, invites, connected devices and permissions stay the same.

1. Open the team space and choose a file under **Restore from backup**. Check the preview.
   Choosing a file changes nothing.
2. Type the team space name and choose **Start restore and download safety backup**.
3. Confirm that the safety file was saved. If it cannot be saved, the emergency option lets you
   continue without it, but you could permanently lose the current records.
4. Choose **Replace team data** within ten minutes. After that, start again.
5. Choose **Check pending edits** and review anything listed.

Devices receive the restored records the next time they sync. Scouts can keep working during a
restore. The live records change only at the final step.

The file must come from the same space and Firebase project. For any other file, use
[Create from backup](#create-a-new-space-from-a-backup).

### If a restore is interrupted

The live space is unchanged until the last step. Choose **Check unfinished restores**, then
either:

- **Resume restore** and select the original file. You will download a new safety backup. Reports
  submitted since the first safety backup are still checked.
- **Discard staged restore** to remove the unfinished copy.

If another restore was completed in the meantime, discard the attempt and start again.

## What happens to reports sent during a restore

| Situation | Result |
| --- | --- |
| A new report arrives | Kept once |
| A new report arrives and is then deleted | Stays deleted |
| Someone changes a record that the restore replaces | Restored record goes live, the change is kept for review |
| The backup contains a report the team deleted earlier | Restored, because the owner chose that file |

## What happens to deleted reports

Deleting a shared report removes it from every device at its next sync.

| Situation | Result |
| --- | --- |
| A device retries an old upload after the deletion | Stays deleted |
| A scout receives the deletion, then scouts that match again | Accepted automatically |
| A scout edits the report without having seen the deletion | Kept for review, not published |

A scout whose edit is waiting for review sees **Offline edits saved on this device** in **My
Device**. Keep that browser's data until the review is finished.

A few rescouts go to review even though the scout saw the deletion. This happens if the device
applied the deletion before this version of Maneuver, or if the match was outside its **Events to
sync** when it was scouted again.

## Review restore conflicts

Choose **Check pending edits** to compare each edit with the current team record.

- **Use submitted edit** replaces the team record for everyone.
- **Keep current record** rejects the edit.

## Create a new space from a backup

Use this to move to another Firebase project, or to make a separate copy.

1. Sign in to **Manage Sync** for the destination project and choose **Create from backup**.
2. Select the file and check the preview.
3. Choose **Create new space and get QR code**.

Your signed-in account owns the new space. Existing spaces are unchanged. Scouts must join with
the new invite, because old invites, devices and permissions do not transfer.

If the import stops partway, choose **Check unfinished imports** to resume it with the original
file or discard it.

## Quotas and file formats

A full restore or import writes about two Firestore documents per record. A 10,000-record copy
used 20,005 writes in testing, more than the
[free daily quota](https://firebase.google.com/docs/firestore/quotas) of 20,000. Restoring a space
where one deleted match is the only difference takes four writes. If the quota runs out, keep
scouting offline and retry later. See the
[measurements](DEVELOPMENT.md#scale-measurements-december-2026).

Browser backups and Recovery agent snapshots are different formats. Restore each file with the
tool that created it.
