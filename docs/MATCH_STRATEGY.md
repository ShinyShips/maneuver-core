# Match strategy

The Match Strategy page helps a team **compare the alliances** and **explain a plan** before a match. It is made for a tablet held sideways, and laptops use the same layout. It doesn't keep old plans.

## The page

| Part | File in `src/core/components/MatchStrategy/` |
|---|---|
| Totals, points by phase and the six team buttons | `ComparisonBar.tsx` |
| List of teams for one slot | `TeamPicker.tsx` |
| Field, drawing and robots | `StrategyField.tsx`, `StrategyRobot.tsx` |
| Drawing tools | `StrategyTools.tsx` |
| One team's autos | `AutoPicker.tsx` |
| Play and its slider | `PlaybackControls.tsx` |
| Six team cards | `TeamsView.tsx` |

`src/core/pages/MatchStrategyPage.tsx` puts them together. **Field** and **Teams** swap in the same spot, so nothing scrolls on a tablet or laptop.

On a phone, the event, match number and stat source fold away under the title, and the comparison bar shows only the current phase instead of all three. Held sideways, the bar starts out collapsed to leave the height for the field. A button in the top row opens it, and the device remembers that. The player stations at the ends of the field open the list of teams there too. The Field view then fits on most phones. The smallest ones scroll a little, because the field never gets too small to draw on.

`arrangeField()` in `src/core/lib/fieldLayout.ts` puts the tools beside or above the field, whichever leaves the larger field. Where one column is too short for them, such as on a phone held sideways, the drawing tools go on the left of the field and the rest on the right. In full screen they can share a row with the phase tabs, and the comparison bar shows only when the field stays as large with it.

The page fills the space between the header and the bottom navigation. `BottomNavigation` sets `--bottom-nav-height` on the document while it is showing, and any page that fills the screen can subtract it.

## The plan

There is one plan. `useMatchPlan()` keeps it on the device and handles undo, and `src/core/lib/matchPlan.ts` reads and writes it.

| `localStorage` key | Holds |
|---|---|
| `matchPlan` | Match number, teams, robots that were moved, and picked autos |
| `fieldStrategy_autonomous`, `fieldStrategy_teleop`, `fieldStrategy_endgame` | Each phase's drawing, as a PNG |

- Drawings are always saved with Blue on the left, 1600 px wide. Turning the field only changes how it is shown.
- The strips at the ends of the field show which team is in which player station. They stay put when robots move, and Save All includes them.
- A phase starts with the robots where the phase before it left them.
- Undo covers drawing, robot moves and picked autos, phase by phase, until the page closes.
- Clear All keeps the teams and the match number.
- Save All makes one image of all three phases (`src/core/lib/strategyImage.ts`).

## Getting teams in

`useMatchStrategy()` adds what the device knows about the event to the plan. A match is looked up **only when someone types its number**, first in the saved schedule and then in scouted matches. A reload never replaces teams that were picked by hand.

The list offers scouted teams and teams from the schedule. Any other number can be typed.

## Autos

Tap a team, then **Auto**. The page never picks one by itself.

| Tab | Comes from |
|---|---|
| **Scouted** | Matches where auto was recorded on the [field map](FIELD_MAP.md). Seasons that scout auto with buttons have none |
| **Reported** | What the team said it runs. Add, change and delete them here or in [Pit Scouting](PIT_SCOUTING.md) |

- Autos are grouped by where they start, with the start nearest to the robot first and the newest auto first in each group. Autos from other events say which one.
- The plan keeps which auto was picked, not a copy of it, so a changed auto shows its new path. Changing the team drops the pick.
- A robot starts Autonomous where its auto starts and Teleop where it ends, unless someone moves it.
- Tapping a path shows only that one. The next tap shows them all again.
- Play runs every picked auto together, all at the same speed. Real times aren't used, so no clock is shown. Moving a robot or changing the phase stops it.
- Paths are saved from Blue's side. `src/core/lib/teamAutos.ts` turns them around for Red.

## Stat sources

One source at a time supplies the numbers for all six teams.

| Source | Comes from | Split by phase | Needs |
|---|---|---|---|
| **xP** | match13 | Yes | `MATCH13_API_KEY` on the server |
| **OPR** | match13 | No | `MATCH13_API_KEY` on the server |
| **EPA** | Statbotics | Yes | Nothing |
| **Scouted** | Our own data | Yes | Nothing |

The page starts with xP when it is available, and otherwise with Scouted. If a season shows neither, it starts with EPA, then OPR. It remembers the last choice. Sources without data can't be chosen, and the page works without any outside source.

- `useStatSources()` chooses the source, and `src/core/lib/statSourceData.ts` fetches the numbers and saves them on the device in `StatSourceDB` for offline use.
- match13's list for an event only has teams that have played there. Teams that are missing use its list for the whole season.
- Requests go through `netlify/functions/api-proxy.ts`. It keeps each match13 and Statbotics answer for 5 minutes, because all devices at an event ask for the same ones. A match13 account may send 60 requests per minute.
- The outside sources need an official event key, such as `2027casj`.

`netlify dev` runs the proxy on your computer. With `npm run dev:vite` alone, only Scouted has data.

## What a season changes

`src/game-template/match-strategy-config.ts`:

- `phases`: the tabs in the Teams view and the scouted stats in each
- `sources`: which numbers each stat source shows. Leave a source out to hide it
- `fieldLayout`: where the robots start

`src/game-template/assets/field.png` is the field image. Any shape works.

Core adds matches scouted, breakdowns and no-shows to every team's card, so don't list those in `phases`.

## Related docs

- [TEAM_STATS.md](TEAM_STATS.md)
- [FIELD_MAP.md](FIELD_MAP.md)
- [SCOUTING_WORKFLOW.md](SCOUTING_WORKFLOW.md)
