# Demo data

The Home page can fill a device with a made-up event, to show what the app does before there is any real data. It works in every yearly repo without extra code.

| Button | What it adds |
| --- | --- |
| Load Demo Data | 30 teams, 60 qualification matches and a playoff bracket, all scouted. Also pit reports, official scores, and 8 scouts with predictions. Teams 1000 and 2000 have three more events, to compare a team across events. |
| Load Demo Schedule Only | The same matches, not played yet, to practice scouting. The schedule is the same on every device. |
| Clear Demo Data | Removes the demo events with everything in them, including matches people scouted there, and the demo scouts. |

Loading replaces the schedule on the device and selects the event `demo`. It keeps the scout and role if they are already set.

The code is in `src/core/lib/demoData.ts`. Its rules are in `src/core/lib/demoEvent.ts`.

## Remote Sync

Remote Sync never sends demo data. A match or pit report counts as demo data if it is at a demo event **and** by a demo scout. The names decide this instead of a mark on the record, because transfers by QR code or file can drop a mark.

Whatever collects records to send has to ask `isDemoRecord()` or `isDemoScout()` first. Today that is the queue, joining a team, changing which events sync, and rejoining. `demoData.test.ts` covers all four.

What people scout at the demo event under their own names syncs like at any other event, so a team can practice with sync too.

## Making it look like your game

Without any code, the numbers come from the season's own schema, and better teams score more. Add `demoData` to the bindings in `src/App.tsx` for something closer to the game:

```ts
demoData: {
  // What one robot did in one match, as gameData is saved.
  gameData: (team, { matchKey, alliance }) => ({ ... }),
  // Answers to your own pit questions.
  pitData: team => ({ ... }),
  // One alliance's official breakdown, so that Match Validation has something to compare.
  scoreBreakdown: entries => ({ ... }),
}
```

Each part is optional. `team` says how good the team is in auto, teleop and endgame, from 0 to 1.
