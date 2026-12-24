# Remote sync guide set

**Remote sync** is optional bidirectional replication between a scouting device and a
Maneuver-compatible backend. Scouting remains local-first: writes are saved locally, queued, and
replayed when the backend is reachable. Offline transfer and Peer transfer remain independent
fallbacks.

Open **Data Actions → Remote Sync** (`/remote-sync`). Joined devices go straight to
**My Device** and can use **Back to Remote Sync** to see both choices.
**My Device** (`/remote-sync/device`) lets scouts join and
sync. **Manage Sync** (`/remote-sync/manage`) lets leads connect the team's Firebase project,
share invites and manage access. Old `/utilities.html` bookmarks redirect to Manage Sync.
Owners can back up, restore and disconnect everyone from the browser. The workstation Recovery
agent is optional.

Use the [team walkthrough](TEAM_FIREBASE_WALKTHROUGH.md) to join with an invite,
sync reports during an event, or set up Remote Sync for your team.

For more detail, read the guides in this order:

1. [Firebase setup](FIREBASE_SETUP.md) — create the team project, enable Auth, configure both
   views, deploy Rules and indexes, and enable proof TTL.
2. [Manage Sync](UTILITIES_APP.md) — sign in as an operator, create or reopen a **Team dataset**,
   issue join access and manage devices.
3. [Join and onboarding](JOIN_AND_ONBOARDING.md) — attach an ordinary scouting device and choose its
   device-local Event sync scope.
4. [Browser backup and restore](BROWSER_RECOVERY.md) — save, restore or copy a team space, and see
   what happens to deleted reports and conflicting edits.
5. [Operations](OPERATIONS.md) — run cleanup, revocation, a full disconnect, recovery review and
   the optional Recovery agent.
6. [Development](DEVELOPMENT.md) — understand the Official sync capability seams and run the local
   contract, Rules, and emulator lanes.

## Pick the right transfer path

| Path                 | Infrastructure                               | Best for                                           | Relationship to other paths                                  |
| -------------------- | -------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------ |
| **Offline transfer** | None                                         | JSON file or QR exchange without a network         | Always available, including after joining Remote sync        |
| **Peer transfer**    | A WebRTC room and connectivity between peers | Direct request/push between scout and lead devices | Separate from the Remote sync queue                          |
| **Remote sync**      | A configured team-operated backend           | Ongoing convergence across joined devices          | Optional; does not replace Offline transfer or Peer transfer |

Do not call QR or JSON exchange “sync,” and do not describe Peer transfer as offline. A device may
use all three paths.

## Authority at a glance

| Principal                       | What it can do                                                                                 |
| ------------------------------- | ---------------------------------------------------------------------------------------------- |
| Signed-in Manage Sync operator    | Manage owned spaces, invites, device permissions, shared records, backup, restore, full disconnect and recovery reviews |
| Ordinary joined scouting device | Push and pull its selected events, see broad dataset health, and export readable data          |
| Cleanup-capable joined device   | Perform attributed replicated cleanup, revoke devices, download backups, and review restore conflicts and Post-rejoin submissions |
| Server-local Recovery agent     | Optional. Keep a local archive of Portable snapshots and perform Destructive restore from them |

A Dataset join artifact grants admission only. It does not grant operator, Cleanup, or server-local
authority. Manage Sync uses its own sign-in, separate from the scout session on the same device.
