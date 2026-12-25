# Pit assignments

The Pit Assignments page is the shell-owned coordination view for distributing pit scouting work across scouts.

## Current page behavior

`src/core/pages/PitAssignmentsPage.tsx` currently:

- loads one active event, preferring Nexus team data over TBA team data when both exist
- combines locally managed scouts with currently connected WebRTC scouts
- stores assignments per event in local storage
- tracks completion by checking whether pit scouting entries already exist
- refreshes team and completion status when the page regains focus
- can share an event's assignments with scouts by QR code
- can push assignment payloads to connected scouts over the peer-transfer channel

## Current assignment modes

The page supports:

- **Sequential** assignment by team number
- **Spatial** assignment when Nexus pit-address and map data are available
- **Manual** assignment to a selected scout

Spatial mode is only available when Nexus-provided pit location data exists for the active event.

## Current data sources

| Source | What it provides |
| --- | --- |
| TBA team cache | event teams |
| Nexus team cache | event teams, pit addresses, and pit map data |
| Scout management | selectable scout list from local storage plus scout DB backing |
| Pit scouting entries | completion status for assigned teams |
| WebRTC context | currently connected scouts and assignment sync |

## Persistence

Assignments are stored in local storage under per-event keys:

```text
pit_assignments_{eventKey}
```

This keeps assignment planning local-first and resilient during an event.

## Sharing assignments by QR code

This works with no internet, and several scouts can scan the same screen.

**Lead**

1. Create the assignments on the Pit Assignments page.
2. Select **Share by QR**. The code for that event starts playing right away.
3. Leave it on screen until every scout has finished scanning.

**Scout**

1. Open **QR Data Transfer** and choose **Pit Assignments**.
2. Select **Scan Fountain Codes** and point the camera at the lead's screen.
3. If no scout is selected on the device, choose who is scouting. The list includes the names from the lead's assignments.
4. If the device already has assignments for that event, choose what to do with them:
   - **Replace** keeps only the lead's list.
   - **Merge** adds the lead's list and keeps teams that aren't in it. For a team in both lists, the lead's version is used.
   - **Cancel** changes nothing.
5. The Pit Scouting page opens. Select **Assigned Teams** to see the list.

Importing also makes the lead's event the active event on the scout's device. If none of the teams are assigned to that scout, the list shows every team.

The lead's version includes whether each team is done. If a scout has finished a team and the lead's device doesn't have that pit report yet, replacing or merging shows the team as not done again. The pit report itself isn't changed.

The code is in `src/core/lib/pitAssignmentTransfer.ts` (building and saving the data), `src/core/hooks/usePitAssignmentImport.ts` (the import steps) and `src/core/components/pit-assignments/PitAssignmentImportDialog.tsx` (the questions).

## Relationship to pit scouting

The page is tightly linked to the Pit Scouting flow:

- teams with saved pit entries are marked complete
- returning from pit scouting updates completion state
- the pit scouting page can consume assignment data and mark entries complete from the scout-facing side

## Where the scout list comes from

`useScoutManagement()` keeps the list of selectable scouts in local storage. It also adds those scouts to the scout database, which achievements and the dashboard use.

Pit assignments use that same list. They don't keep a separate roster.

## Current requirements

To use assignment generation effectively, you need:

1. event team data already imported from TBA or Nexus
2. at least one scout in the shared selectable scout list

If data is imported after the page is already open, the page refreshes that state when focus returns.

## Related docs

- [PIT_SCOUTING.md](PIT_SCOUTING.md)
- [SCOUT_MANAGEMENT.md](SCOUT_MANAGEMENT.md)
- [QR_DATA_TRANSFER.md](QR_DATA_TRANSFER.md)
- [PEER_TRANSFER.md](PEER_TRANSFER.md)
