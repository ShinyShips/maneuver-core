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

## Buttons or the field map

Each season chooses how scouts record auto and teleop, with `scoringInput` in `game-schema.ts`:

- `'buttons'`: the season's scoring buttons
- `'map'`: scouts tap what the robot did on a picture of the field, and can draw where it drove. See
  [FIELD_MAP.md](FIELD_MAP.md).

With the map in auto, the Auto Start page turns off, because the map asks for the start position.

## Broken Down and No Show

Both work the same in every game, so the shell owns them.

- **Broken Down** means the robot is on the field but can't drive: dead, disconnected or tipped over. A
  broken mechanism goes in the comment instead. The button is on the Auto and Teleop pages (or press X).
  A robot that breaks down in auto stays down in teleop until the scout presses it again.
- Each match saves `brokenDownCount` and `brokenDownDuration` (milliseconds) in `gameData.auto` and
  `gameData.teleop`. Stats count the match once, however often the robot stopped. Use `didBreakDown()`
  from `src/core/lib/brokenDown.ts`.
- **No Show** means the robot never appeared. It has its own count and is left out of averages. The
  button is on Auto Start, or on the Auto page if a season turns Auto Start off.
- `ScoringSections` receives `isBrokenDown` and `onBrokenDownToggle`. A full-screen version covers the
  page's own button, so it needs to show one.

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
