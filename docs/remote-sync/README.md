# Remote sync guide set

**Remote sync** is optional bidirectional replication between a scouting device and a
Maneuver-compatible backend. Scouting remains local-first: writes are saved locally, queued, and
replayed when the backend is reachable. Offline transfer and Peer transfer remain independent
fallbacks.

The supported backend is a Firebase project operated by the team. The operator surface is the
separate `/utilities.html` app, and trusted recovery runs through a loopback Recovery agent on a
team-controlled workstation. Maneuver does not host a sync, operator, or recovery service.

Read the guides in this order:

1. [Firebase setup](FIREBASE_SETUP.md) — create the team project, enable Auth, configure the two app
   entry points, deploy Rules and indexes, and enable proof TTL.
2. [Utilities app](UTILITIES_APP.md) — sign in as an operator, create or reopen a **Team dataset**,
   issue join access, and connect the Recovery agent.
3. [Join and onboarding](JOIN_AND_ONBOARDING.md) — attach an ordinary scouting device and choose its
   device-local Event sync scope.
4. [Operations](OPERATIONS.md) — run cleanup, revocation, global rejoin, recovery review, snapshots,
   and restore safely.
5. [Development](DEVELOPMENT.md) — understand the Official sync capability seams and run the local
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
| Signed-in Utilities operator    | Create and reopen owned datasets, inspect health, and issue or rotate join access              |
| Ordinary joined scouting device | Push and pull its selected events, see broad dataset health, and export readable data          |
| Cleanup-capable joined device   | Perform attributed replicated cleanup, revoke devices, and review Post-rejoin submissions      |
| Server-local Recovery agent     | Perform trusted recovery operations, global reset, Portable snapshots, and Destructive restore |

A Dataset join artifact grants admission only. It does not grant operator, Cleanup, or server-local
authority. Dataset administration does not belong in the scouting app.
