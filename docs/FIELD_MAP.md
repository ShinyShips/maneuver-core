# Field map

Scouts record a match by tapping what the robot did, where it did it. Core owns the recorder, the
drawing and the saving. A season only describes its field, in `src/game-template/field-map-config.ts`.

## Setting up a season

1. Replace the field image. Blue's wall must be on the left.
2. Set `symmetry`: `'rotate'` if Red's half is Blue's turned around, `'mirror'` if it is a reflection.
3. List the `actions` robots can do, with a color for each.
4. Add an `element` for each button. Position and size are shares of the field from 0 to 1, seen from
   Blue's side, so the button covers the real thing on every screen.
5. List the `startPoints`, and which buttons show in each zone and phase.
6. Set `scoringInput` to `'map'` in `game-schema.ts` for auto, teleop or both.

The example in core works with the default field image.

## Buttons

| Setting | What it does |
| --- | --- |
| `input: 'tap'` | Saves right away, at the button's own spot |
| `input: 'place'` | Asks the scout to tap or draw where it happened |
| `input: 'defense'` | Opens core's Defense form. Put one in every teleop zone. Otherwise the button shows above the field |
| `actionType` | Which action in `game-schema.ts` to count |
| `amount` | How many to count. One if missing |
| `details: true` | Opens the season's `Details` form before saving |
| `moves` | Takes the robot from one zone to another |
| `hotkey` | A key that presses it. X, Q, Z, Enter, Space and Escape are taken |
| `showCount` | Shows how often it was pressed |
| `marker: false` | Draws nothing, for actions where the spot means nothing |

## Zones

A game without zones has one that covers the field. Otherwise, each phase chooses how the zone changes:

- `zoneChange: 'moves'`: it follows the robot, through buttons with `moves`. Undo goes back with it.
- `zoneChange: 'tap'`: the scout taps the zone they want.

## Forms and options

- `Details` gets the waypoint and calls `onSave` with `amount`, `label` and `data` filled in. `label` is
  shown on the map. Put anything only this season needs in `data`.
- `prepare` changes a waypoint before it's saved or before `Details` opens.
- `getOptions` turns the season's scout options into `tapOnly`, `skipDetails` or `proceedAfterDuration`.

`src/core/testing/fieldMap2026.tsx` describes the whole 2026 game this way. It's a good example of
zones, forms and options. It's also a test: nothing in `src/core/field-map` may name a game piece, a
field element or a zone.

## What is saved

Each match keeps `gameData.auto.autoPath` and `gameData.teleop.teleopPath`, lists of waypoints:

- Points are always seen from **Blue's side**. Convert them with `toScreen` and `toField` from
  `coordinates.ts`, and nowhere else.
- `pathPoints` is there only if the scout drew a line.
- Counts such as `action1Count` add up the amounts, the same as with buttons. Actions worth 0 points in
  a phase aren't counted unless the season changes `transformation.ts`.
- CSV exports leave the paths out.
