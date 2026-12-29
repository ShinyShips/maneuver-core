# Pick Lists: build plan

Status: approved on 2026-12-28. All eight steps are done.
What is left is the part of the checklist that only people can check.

maneuver-core is the base for the 2027 app, so nothing here has to work with last season's saved lists,
exported files or season setup.

This builds the first version described in [PICK_LISTS_DECISIONS.md](PICK_LISTS_DECISIONS.md). The
design handoff gives the look and wording, and the decisions win where they differ. Words such as
**main list**, **role list** and **list holder** are defined in `CONTEXT.md`.

## Choices made

These came up while planning, and were approved with it.

1. **Picked teams stay on the lists, crossed out.** Today a picked team is taken off every list, and
   removing it from an alliance asks whether to put it back. If it never leaves, there is nothing to
   ask, and the list shows how far down you are. This drops a familiar question.
2. **Lists and alliances belong to an event.** Today they are shared by every event, so last week's
   alliances show up this week.
3. **"View Stats" stays**, where a tapped team opens. It opens the season's own stats window, so nothing a
   season built is lost.
4. **Sending lists sends the lists, notes and "Do not pick" marks, but not the alliances.** Picks change
   every minute during selection, so a copy would soon be out of date.
5. **"Who has defended this team?" uses defense that scouts record in core**, with a button on the
   Teleop page. This was first left to each season's app. Without records, the question doesn't show.

## How it fits together

| Part | Where | Notes |
| --- | --- | --- |
| Rules: turns, picks, declines, corrections | `src/core/lib/allianceSelection.ts` (new) | Plain functions with no React or storage |
| List rules: add, move, names | `src/core/lib/pickListEdits.ts` (new) | Sorting and filters are in `teamSort.ts` and `teamFilters.ts` |
| Saving and loading | `src/core/lib/pickListStorage.ts` (new) | One record per event in local storage |
| State and undo | `src/core/hooks/usePickLists.ts` | Rewritten around one record |
| Screens | `src/core/components/PickListComponents/` | Mostly replaced |
| Sending and receiving lists | `src/core/lib/pickListTransfer.ts` (new) | Used by both the QR and JSON pages |
| What a season supplies | `src/game-template/pick-list-config.ts` | Extended |

### What is saved

One record per event, under `pickList_<event>`:

- lists: name, role and teams in order
- alliances: a captain and up to three picks each, and how many alliances there are
- whose turn it is, and whether a third round has started
- declined teams, **Do not pick** marks, notes and backup teams
- the last 20 changes, so **Undo** still works after a reload

Your team number and the current need are saved separately on the device.

### Turn rules

- **Order:** round 1 goes up, round 2 goes down, and an optional round 3 goes up. This matches the 2026
  manual (sections 10.6.1 and 13.2).
- **Tap + beside a team:** it goes in the spot whose turn it is. Tapping the team itself
  shows it. In round 1, an alliance with no captain gets its
  captain first, and then its pick.
- **Tap the highlighted spot:** it opens **Look up**, with every available team in number order.
- **Tap an open pick spot later in this round:** that alliance is choosing now.
- **Tap any other open spot:** the next team tapped fills it, and the turn doesn't move.
- **End of a round:** the turn goes to any alliance still missing its pick, and then to the next round.
- **A captain is picked:** the captains below move up, and the last filled captain spot opens.
- **Put a team in a second spot:** it leaves the first one. No team is ever in two alliances.
- **Declined:** takes back the latest pick, marks the team, and returns the turn. It still works if a
  list was edited in between, which the mockup doesn't allow.

### What a season supplies

The starter template has an example of each.

- `lowerIsBetter` on a stat, for numbers such as cycle time
- the few stats to show here, with the main scoring stat first. The default is total points
- roles for role lists, and which stat Look up shows first for each

Filters, sorting and the season's stats window stay as they are.

## Steps

One branch from the latest `main`, with a commit for each step. The old page keeps working until step 4
replaces it, and nothing merges until step 8 is done.

### 1. Rules

Write `allianceSelection.ts` and its tests first, since a mistake here puts a team in the wrong
alliance. The tests cover the cases in the handoff's `checks.js` that still apply, and these the mockup
gets wrong or skips:

- a skipped alliance, picking later in the round or at its end
- correcting a pick to a captain, or to a declined team
- **Declined** after a list was edited
- a captain picked when only some captains are filled in
- 6, 7 and 8 alliances, and a third round

### 2. Saving

- Load and save the record, and show **Saved** only after a save works. If it fails, say **Not saved**.
- Point Match Strategy at the new record, so later corrections reach it. It reads
  `confirmedAlliances` today, which goes stale after a change. Nothing will use that key any more.
- **Clear Data** for one event also clears its pick lists, and says so before it does.

### 3. Season setup

Extend `pick-list-config.ts` and the stat columns, with examples in the template. Add made-up defense
records to the tests only.

### 4. Alliances

The main screen, and the first one to try on a phone.

- Teams and all alliances side by side, the turn bar, **Undo**, **Declined** and **Saved**
- "Your turn", with the main list team still available and a **Pick** button for it
- The need menu: your role lists, then the season's stats, then fewest breakdowns
- **Alliance options**: number of alliances, backup teams, third round and clear, which can be undone
- Asking for your team number once

Layouts follow the width of the page, not the window, because the app's side menu takes up room. The
phone layout is used until all three columns fit.

### 5. Look up

- Tap the highlighted spot, such as "Who?", or **Look up**, to see every available team in number order
- Tap a team in that list, beside the alliances or in the table, to see what is known about it
- **Compare** picks a second and third team from the same list. With a real keyboard, typing one to three
  numbers does it too
- The need's stat first, then breakdowns and no-shows, notes, scout comments and the other stats
- What a defender has done against each team, and "Who has defended this team?"
- Closing it returns to exactly where you were

### 6. Building lists

- **Available Teams**: search, sort, the season's filters, and **Add** with one tap
- **Pick Lists**: a tab for each list, reordering by dragging, buttons or arrow keys
- New list with a role, notes, **Do not pick**, and comparing two teams
- **List options**: rename, empty and delete, which can all be undone, and links to share lists

### 7. QR and JSON transfer

Add **Pick Lists** as a data type on both transfer pages. This replaces the page's own **Export** and
**Import** buttons.

- **List options** gets **Share by QR**, which opens the code for that event directly, as Pit
  Assignments does. It also links to the JSON page for sending or opening a file.
- Received lists are added beside the ones already there, for the event they were made for. A list with
  the same name gets "(received)" after it. An identical list isn't added twice.
- Received notes and **Do not pick** marks are added to yours. If both devices have a note on a team,
  both notes are kept.
- The app says what was added, and **Undo** on Pick Lists takes it all back.
- JSON uploads normally offer to replace data. For pick lists, they only ever add.
- Every pick list file and code says what it is, so it can't be mistaken for scouting data.
- Pick lists have no CSV download.

### 8. Finish

- Remove the replaced components, settings and storage keys
- Update **Page Help** and the docs for pick lists, clearing data, both transfers and the season files
- Add browser tests and check the list below

## How we'll know it works

Checked by automated tests. The browser tests are in `tests/e2e/pick-lists.spec.ts`:

- [x] At 375 x 812, 1180 x 820 and 1440 x 900, all 8 alliances and the available teams show together
      with no sideways scrolling, with 1-digit and 5-digit team numbers (browser)
- [x] A whole selection can be recorded in the right order, with a skip, a decline, a picked captain and
      a correction (browser, and `allianceSelection.test.ts`)
- [x] Reloading in the middle of round 2 brings back everything, including **Undo** (browser, and
      `usePickLists.test.ts`)
- [x] The page works with the network off (browser). The built app was also opened by hand with no
      network at all
- [x] Lists sent by QR and by JSON arrive with their order, roles, notes and marks, never replace a list,
      and aren't added twice (browser, `pickListTransferFlow.test.tsx` and `pickListTransfer.test.ts`)
- [x] Scouting data, pit reports, profiles and schedules still upload as before
      (`JSONUploader.test.tsx`)
- [x] Match Strategy shows a pick that was corrected after round 1 (`MatchStrategyPage.test.tsx`)
- [x] Lists can be reordered with only a keyboard (browser, and `PickListPage.test.tsx`)
- [x] A season with other stats needs no change to the screens (`pickListOtherSeason.test.tsx`)

Checked by people, which tests can't replace:

- [ ] Someone who used last season's page can put a team in an alliance and undo it without help
- [ ] It can be read and tapped on a real phone, outdoors
- [ ] Two people run through a real event's selection from a recording, with one calling out the picks

## Risks

- **About 50 teams are available early in round 1**, but a phone shows about 8. Your main list comes
  first, and **Look up** finds the rest. If that proves slow in the run-through, add a number search
  above the teams.
- **The + button on a phone is only 36 px wide.** Missing it opens the team instead, which does no harm.
- **The mockup shows the page's name in the app's top bar**, but the real bar has no page names. The
  heading will be there for screen readers only, so it doesn't push the teams down.

## Later

- Pick lists in Remote Sync
- Likely captain labels
- "New since last night"
- Choosing which needs show
- Match video links
