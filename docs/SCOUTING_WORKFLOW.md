# Scouting workflow

This guide describes the **current shared scouting flow** in the framework shell and the places where yearly repos still customize it.

## Shared route flow

The shell owns this route sequence:

```text
Game Start
  -> Auto Start (optional)
  -> Auto Scoring (optional)
  -> Teleop Scoring (optional)
  -> Endgame (optional, or final submit step)
```

The active flow is controlled by `workflowConfig` in `src/game-template/game-schema.ts`.

## Current integration model

Season-specific parts reach these pages in two ways:

- the shell owns the route sequence, navigation, and submission plumbing
- `GameProvider` supplies some yearly-owned surfaces through bindings
- several scouting pages import components directly from `src/game-template/components/`

## Page ownership

| Page | Shell-owned file | Current yearly customization path |
| --- | --- | --- |
| Game Start | `src/core/pages/GameStartPage.tsx` | `ui.ScoutOptionsContent` plus game schema and game config |
| Auto Start | `src/core/pages/AutoStartPage.tsx` | starter `AutoStartFieldSelector` component |
| Auto Scoring | `src/core/pages/AutoScoringPage.tsx` | starter scoring components from `src/game-template/components/` |
| Teleop Scoring | `src/core/pages/TeleopScoringPage.tsx` | starter scoring components from `src/game-template/components/` |
| Endgame | `src/core/pages/EndgamePage.tsx` | shell page plus bound `StatusToggles` and yearly transformation logic |

## Data flow

The workflow still passes transient state forward through router state and local storage, then converts it into a persisted scouting entry on the submit step.

High-level flow:

1. Match setup data is collected on Game Start
2. Per-phase action arrays and status objects accumulate during scouting
3. The final page calls the yearly `transformation` implementation
4. The shell saves the normalized scouting entry to IndexedDB

## Game Start

Scouts check this page before every match, and most of it is already filled in. With everything set, the next match starts with one tap.

- The scout and role are set in the sidebar, and this page only shows them.
- Both alliances are shown at once. The role's team is already picked, and a tap on another team picks its alliance too. `useGameStartTeam()` works this out while rendering. Don't move it into an effect: with a delay, a quick tap on Start would save the previous match's team.
- The bar at the bottom shows what will be saved. If something is missing, the Start button says what, and takes the scout there.
- A phone held sideways gets two columns.

**Teams** come from the schedule of the selected event, found by match number. If this very match isn't in it, the scout types the team. The page never shows teams from another match or another event.

- The schedule is saved with its event in `src/core/lib/matchScheduleStorage.ts`, and only that file reads or writes it. If the event doesn't match, `loadSchedule()` returns nothing. Loading or receiving a schedule replaces the old one and selects its event.
- Playoff matches have no schedule, so their teams are always typed.
- A team that was scouted but isn't scheduled takes a scheduled team's place, marked "In for 2056". Another scout's swap never takes this device's own place.
- **Practice match** uses made-up teams, and is offered only while there is no schedule. Practice matches are never saved, so they can't reach stats or other devices, and they don't move the match number.

**Match type** stays as it was for the next match. Semi 3 is saved as `sf3m1` and Final 2 as `f1m2` (`src/core/lib/matchKeys.ts`).

**Scouting an old match again**, from Match Validation, goes through every team that was chosen and then returns there. It never changes the scout's own match number, type or event. Every page that can submit uses `afterSubmit()` from `src/core/lib/scoutingFlow.ts` to know where to go next.

**Predictions** are saved and scored by match key, so Qual 3 and Semi 3 are separate. One without a key is from an older version and counts for the qualification match. No Prediction marks the choice as withdrawn instead of deleting it, because Remote Sync would bring a deleted one back.

## Buttons or the field map

Each season chooses how scouts record auto and teleop, with `scoringInput` in `game-schema.ts`:

- `'buttons'`: the season's scoring buttons
- `'map'`: scouts tap what the robot did on a picture of the field, and can draw where it drove. See
  [FIELD_MAP.md](FIELD_MAP.md).

With the map in auto, the Auto Start page turns off, because the map asks for the start position.

## Broken Down, Defense and No Show

These work the same in every game, so the shell owns them.

- **Broken Down** means the robot is on the field but can't drive: dead, disconnected or tipped over. A
  broken mechanism goes in the comment instead. The button is on the Auto and Teleop pages (or press X).
  A robot that breaks down in auto stays down in teleop until the scout presses it again.
- Each match saves `brokenDownCount` and `brokenDownDuration` (milliseconds) in `gameData.auto` and
  `gameData.teleop`. Stats count the match once, however often the robot stopped. Use `didBreakDown()`
  from `src/core/lib/brokenDown.ts`.
- **Defense** is on the Teleop page (or press Q). Each time the robot defends, the scout chooses the
  opponent and whether it was very, somewhat or not effective. The three opponents come from the
  schedule. Without one, the scout types the number.
- On the field map, the button is wherever `field-map-config.ts` puts it. See
  [FIELD_MAP.md](FIELD_MAP.md).
- Each time is saved in `gameData.teleop.defense` as `{ team, result }`. A match without defense leaves
  it out. `src/core/lib/defense.ts` adds them up, and `TeamStats.defended` holds the totals.
- "Defended by" is worked out from the scouts who watched the defenders. Nobody records it twice.
- **No Show** means the robot never appeared. It has its own count and is left out of averages. The
  button is on Auto Start, or on the Auto page if a season turns Auto Start off.
- `ScoringSections` receives `isBrokenDown`, `onBrokenDownToggle`, `defenseCount` and `onDefense`. A full-screen version covers the
  page's own buttons, so it needs to show them.

## Current responsibilities

### Framework shell

- route sequence and page navigation
- shared page layout
- draft persistence and recovery
- final database write
- generic validation around required workflow data

### Yearly repo

- which phases are enabled in `game-schema.ts`
- start-position UI and mappings
- scoring buttons and status controls
- how action arrays become stored counters through `DataTransformation`
- season-specific labels, piece names, and endgame semantics

## Related docs

- [FRAMEWORK_DESIGN.md](FRAMEWORK_DESIGN.md)
- [GAME_COMPONENTS.md](GAME_COMPONENTS.md)
- [DATA_TRANSFORMATION.md](DATA_TRANSFORMATION.md)
- [NAVIGATION_SETUP.md](NAVIGATION_SETUP.md)
