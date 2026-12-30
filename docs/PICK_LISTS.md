# Pick lists

Pick Lists (`/pick-list`) is where a team ranks possible partners before alliance selection, and follows the selection as it happens. It is part of the shell and works without internet. Why it works the way it does is in [design/PICK_LISTS_DECISIONS.md](design/PICK_LISTS_DECISIONS.md).

## What it does

| Tab | Use |
| --- | --- |
| **Available Teams** | Every team at the event, scouted or not. Sort, filter or search them, and add them to a list. |
| **Alliances** | Who is left, every alliance, and whose turn it is. |
| **Pick Lists** | The lists. Teams are put in order by dragging, with buttons or with the arrow keys. |

On a wide screen, the teams and the open list are side by side.

- Tapping a team shows it. **+** or **Add** adds it.
- There is always a primary list. Other lists can be for a role, such as defense.
- Picked teams stay on the lists, crossed out.
- Notes and **Do not pick** marks belong to a team, not to a list. They show during selection too.
- **Look up** finds any team, compares up to three, and shows who has defended a team if scouts recorded defense.
- Every change can be undone, except notes. The last 20 changes are kept, even after a reload.

### Turns

Round 1 goes up, round 2 goes down, and an optional round 3 goes up. In round 1, an alliance without a captain gets its captain first and then its pick. If a captain is picked, the captains below move up. A skipped alliance can pick later in the round, and gets its turn at the end of it. The rules are plain functions in `src/core/lib/allianceSelection.ts`.

## The event

A device has one set of pick lists, because they are used once. The teams and stats come from the app's selected event, and the lists remember which event they were started for. If that is a different one, a notice offers to **Start new**, which can be undone, or to **Keep them** for the selected event. Nothing is replaced until one is chosen.

If no event is selected, the page asks for one first and offers the events this device has lists or scouting data for. It never picks one by itself.

## What is saved

Everything is in `localStorage`, on this device only. Remote Sync doesn't send it.

| Key | Holds |
| --- | --- |
| `pickLists` | The lists, the event they are for, alliances, turn, declined teams, notes, marks, backup teams and undo history |
| `myTeamNumber` | Your team, for "You" and the countdown to your pick |
| `pickListNeed`, `pickListSort` | The last need and sort order chosen |

`src/core/lib/pickListStorage.ts` loads and saves the record, and `usePickLists(eventKey)` holds it for the page. Match Strategy reads the alliances with `loadFormedAlliances(eventKey)`, so it always shows the latest correction. It gets none if they are for another event.

[Clear Data](CLEAR_DATA.md) can clear them alone, or with everything else from their event.

## Sending lists

**List options** sends the lists, notes and marks by QR code or as a file. Alliances aren't sent, because they change with every pick. The rules for receiving them are in [QR_DATA_TRANSFER.md](QR_DATA_TRANSFER.md#pick-lists).

## What a season sets

`src/game-template/pick-list-config.ts` decides what the page shows. The screens themselves don't need to change.

| Export | Purpose |
| --- | --- |
| `pickListConfig.stats` | The two or three stats to show, by their key in the strategy columns. The main scoring stat comes first. |
| `pickListConfig.roles` | What a list can be for, and what Look up shows first for that role: a stat's key, or `defense`. Don't change a role's `key` during a season, because lists are saved with it. |
| `sortOptions`, `getSortValue`, `isAscendingSort` | How teams can be sorted. The template makes these from the strategy columns. |
| `filterOptions`, `filterGroupSelectionModes` | Optional team filters. The template has none. |
| `TeamStatsDialog` | The window that **View Stats** opens. |

Set `lowerIsBetter` on a strategy column for numbers such as cycle time. Sorting and comparing teams both follow it.

## Where the code is

| Part | Where |
| --- | --- |
| Page and tabs | `src/core/pages/PickListPage.tsx` |
| Alliances | `src/core/components/PickListComponents/AllianceBoard.tsx` |
| Building lists | `src/core/components/PickListComponents/ListBuilder.tsx` |
| Panels both share, such as Look up | `panels.ts`, `renderTeamPanel.tsx` and `src/core/hooks/usePanels.ts` |
| Changes to lists | `src/core/lib/pickListEdits.ts` |
| Order of the available teams, and the turn text | `src/core/lib/allianceBoard.ts` |
| Sending and receiving | `src/core/lib/pickListTransfer.ts` |

## Related docs

- [MATCH_STRATEGY.md](MATCH_STRATEGY.md)
- [STRATEGY_OVERVIEW.md](STRATEGY_OVERVIEW.md)
- [TEAM_STATS.md](TEAM_STATS.md)
