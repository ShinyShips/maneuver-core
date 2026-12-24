# Remote sync operations guide

This runbook covers high-impact Remote sync work. Use the least authority that fits the job:

| Operation                                                          | Required authority                 |
| ------------------------------------------------------------------ | ---------------------------------- |
| Create/open a dataset, inspect health, issue/rotate join access    | Signed-in dataset operator         |
| Browser backup | Space owner or authorized device |
| Browser restore, disconnect everyone | Space owner |
| Replicated cleanup, targeted device revocation, Post-rejoin review | Space owner or authorized device |

Joining as a scout grants ordinary sync access. Only the owner can delegate management.

To save, restore or copy a team space, follow [browser backup and restore](BROWSER_RECOVERY.md).

## Export choices

| Export                            | Authority and connectivity     | Meaning                                                                              |
| --------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------ |
| Current device local replica      | Any device; works offline      | Records currently on that device; may be incomplete and labels known unsynced work   |
| Selected events from Team dataset | Ordinary joined device; online | Reads requested remote events without widening local retention                       |
| Full Team dataset                 | Ordinary joined device; online | Every current Canonical sync document, including scouting records and Scout profiles |
| Browser backup                    | Space owner or authorized device; online | Every synced record at one point in time, for restoring or copying the space |

If an online export fails, explicitly choose whether to fall back to the local replica. Never label
a local fallback as dataset-complete.

## Manage data permissions

The owner can use Manage Sync directly. To delegate access, follow the
[device permission steps](TEAM_FIREBASE_WALKTHROUGH.md#let-a-trusted-teammate-manage-data).
Remove permission when the device no longer needs it.

## Canonical cleanup

Use cleanup only for shared records that should disappear from every joined replica.

1. [Download a backup](BROWSER_RECOVERY.md#download-a-backup) first when the data may be needed again.
2. Choose **Browse records** and review the event, scout and time for each selected record.
3. Enter an operator-visible reason.
4. Acknowledge the replicated deletion and submit once.
5. Refresh health and confirm the cleanup events. Each group of up to five records has its own event.
   If deletion stops, review the remaining selection before retrying. Completed groups stay deleted.

Cleanup publishes Canonical tombstones; it is not a local database delete. Every joined device
eventually observes the deletion through the cursor log.

Cleanup removes the obsolete payload from the current Canonical document. The tombstone is not a
recovery copy.

A late or retried upload cannot undo a cleanup. A scout who received the deletion can scout the match
again and the new report is accepted. Edits made without seeing the deletion are held for review. See
[what happens to deleted reports](BROWSER_RECOVERY.md#what-happens-to-deleted-reports).

If a device says a scout profile couldn't be synced, the shared copy of that profile is broken.
Reports still sync, and each device keeps the last good copy it has. The scout's own next change
usually replaces the broken copy. Otherwise, delete that profile here. The notice clears after the next
sync.

If a device says **A broken report is stopping sync**, the Sync page names the report by team, match,
event and scout, or by its ID if those are unreadable. Search for the same details here, check the
report, and delete it if it can't be replaced with a valid copy. Devices can then
replay past its malformed historical revision to the valid deletion. Until the current record is
repaired, sync stops without discarding queued work. A malformed current record, including a scout
profile, may also prevent a backup; retain any usable local export before
destructive action.

## Targeted device revocation

Use targeted revocation when one device should lose push and pull access.

1. Select the joined device by its visible name and ID.
2. Confirm that the device will immediately lose Remote sync authority.
3. Revoke it and refresh health.

The device keeps local scouting data, but its old membership cannot push or pull and its queued
writes are not replayed. Other joined devices remain connected.

## Disconnect everyone

Use this only when an invite or several devices may be compromised. In Manage Sync, the owner opens
**Delete records or disconnect devices → Disconnect everyone**, types the exact space name and
confirms.

Every device stops syncing, device permissions are removed and the old invite stops working. Team
records stay in place. Share the new invite and have every scout join again.

If the result is unclear, for example after losing the connection, refresh the page and check the
current invite before retrying. To replace an invite without disconnecting anyone, use
**Make a new invite** instead.

## Review Post-rejoin recovery

After a revoked device joins again, it may submit surviving local work separately from its live
replica. Larger submissions become groups of up to five entries, with durable retry progress on the
originating device. A Cleanup-capable Manage Sync session should:

1. inspect the batch identity and revoked source device;
2. review the batch summary and preview conflicts against current Canonical state;
3. select safe entries for one smart-merge approval, or drill into an entry to choose an intentional submitted value;
4. hold entries with a manual conflict or insufficient context;
5. reconsider held entries later when new context is available.

Submission never bypasses review and never replays the old Remote sync queue.

## Competition-day checklist

- Verify Queue health on more than one device.
- Check the authorized devices and their expiration times.
- Keep invites private.
- Download a backup before risky maintenance and at the end of each day.
- Prefer disconnecting one device over **Disconnect everyone**.
- Record a reason for cleanup and restore actions.
- Preserve Offline transfer as a fallback; Remote sync availability must never block scouting.
