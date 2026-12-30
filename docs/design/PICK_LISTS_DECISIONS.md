# Pick Lists: decisions since the design handoff

The handoff from the design session is the starting point. Where this file differs from it, this file
wins. The steps to build it are in [PICK_LISTS_PLAN.md](PICK_LISTS_PLAN.md).

## Settled

### Skipped alliances

An alliance that runs out of time is skipped and picks later in the round (rule T605 in the 2026
manual). This very rarely happens, so it gets no button of its own.

- Tapping the open spot of an alliance later in the current round means that alliance is choosing
  now. After its pick, the turn carries on from there.
- The skipped alliance keeps its open spot. Tapping that spot lets it pick when it is ready, and the
  turn then goes back to whoever was next.
- At the end of the round, the turn returns to any alliance that still has an open spot.
- Undo reverses each step.

In the mockup, the turn stays on the skipped alliance, so the next one-tap pick goes to the wrong one.

### Which alliance is "You"

The team is usually a high captain or a first pick, so "You" can't be fixed to one alliance.

- The app asks for the team's number once and remembers it on that device.
- "You" marks the alliance the team is in, and moves if captains move up.
- Until the team is in an alliance, it doesn't show and there is no countdown. Tapping teams works as
  usual.
- A team that was picked gets the same countdown, amber bar and "Pick 3010" button as a captain,
  because the next pick becomes an alliance discussion. The wording stays "Your turn" for both.

### A tap shows a team, and + adds it

In the design, a tap on a team picked it, and "..." showed its stats. Trying it, people would tap a team
to see its stats and pick it by mistake.

- Tapping a team shows it, everywhere on the page.
- The **+** beside it adds it, still with one tap. Missing it only opens the team.
- A team that can't be added, such as a declined one, has no **+**.

### Captains are set as selection happens

Last season the list holder filled in each captain by hand during selection. That stays. The page
doesn't need rankings, so it works the same with no connection.

- When an alliance's turn comes in round 1 and it has no captain, the first team added is the captain and
  the next tap sets its pick.
- Captains can also be filled in ahead of time by tapping their spots. If one of them is then picked,
  the captains below move up and the last spot is left open.
- Tapping "Who?", or any other highlighted spot, opens **Look up** with every available team. This came
  from trying the page. The **+** beside a team works too.
- There is no "Fill in top 8", and the app never works out who the next captain is.

### Bottom sheets

The app has one kind of bottom sheet, `ui/bottom-sheet.tsx`. Pick Lists and the picker used on phones for
sorting, teams and events both use it. It has a handle and an X, and closes with a swipe down.

A list with more than 10 options opens in a sheet, because a long dropdown is hard to use on a phone.
Shorter ones, and all lists on wide screens, open as a dropdown.

### Correcting a wrong pick

- Tap the spot, then the right team. If that team was in another spot, it leaves that one, so a team
  is never in two alliances. In the mockup it can be.
- Correcting a pick to a declined team clears the mark.
- One Undo reverses a correction.

### Teams that aren't playing

Some teams pull out of the playoffs, for example because they don't compete on a Saturday. They get no
mark of their own. **Do not pick** already moves a team to the bottom and keeps it from being
suggested, and a note can say why.

### Building lists

The design selected a row to show its tools. Here a tap shows the team, as everywhere else.

- Each row has a button that opens **Up**, **Down**, **Top** and **Compare**. Dragging the handle and
  the arrow keys work too. One drag is one Undo.
- **Compare** starts with the team right above. "2006 is better" puts it right above the other one.
- A list keeps teams that were picked, crossed out, with their alliance.
- Available Teams starts with the best teams by the main scoring stat, not by number.
- Your own team can't be added to a list.
- On a wide screen, the teams and the list are side by side. A panel covers the one that the tab isn't
  about.
- A note can be written wherever a team is open, including during alliance selection. Undo skips notes.

### Team filters

Each season's filters stay as they are, inside **Sort**. The mockup left them out.

### Picking for the whole playoffs

A pick should help win the whole playoffs, not only the first match. So nothing on the page centers on
the first opponent.

- No "Vs you" mark, and no comparison with the first opponent.

### Looking up defense

Who to defend is a judgment for the people on the field. The best scorer may be impossible to block, so
the right target might be the lowest scorer or the other alliance's own defender.

- The app never chooses a target, and never boils defense down to one score.
- Looking up a defender lists each team it has defended and how each time went, such as "3011: 2 times,
  very effective" and "4006: once, not effective". This replaces the "Defended 3011" row.
- "Who has defended this team?" works for any team in any alliance, whatever its role.
- The **Defenders** button on a team asks that question. It only shows if scouts
  recorded any defense. Recording it is part of core, in every season.
- With a defense need, the available teams follow the team's own defense list, not a calculated order.

### Comparing teams in Look up

The mockup compares teams by typing their numbers with a space between them. A phone's number keyboard
has no space, so teams are chosen from the list instead.

- **Compare** on a team opens the list again, and a tap there adds the next team, up to three.
- **Back** goes one step back, to the same place in the list. The X closes everything.
- The better number is bold. Defense, notes and comments are never marked as better.
- Three scout comments show at first, with the latest on top.

**Backup Teams** works the same way: the backups in order, then every available team with **Add**.

### What the first version includes

- Teams and all 8 alliances on one screen
- One tap to add a team, with Undo and Declined
- Whose turn it is, with the user's turn highlighted
- Automatic saving, which Match Strategy also reads
- The main list and role lists, with notes and Do not pick
- Comparing two teams side by side while building
- Looking up teams, including who has defended a team
- Sending pick lists by QR code and JSON file

Left for later: choosing which needs show, "New since last night", likely captain labels, match video
links, and pick lists in Remote Sync.

A device has one set of lists. They were first saved separately for each event, but people use a list
once and never need it again, and lists for another event arrived out of sight and looked lost. The
lists remember their event, so that last week's aren't taken for this week's: if the selected event is
another one, a notice offers to start new ones or keep them. Practicing with the demo event uses the
same lists. Starting new ones can be undone, but only for the next 20 changes.

A device that receives lists switches to their event, as a received schedule does. Received lists are
added to lists for the same event, and replace lists for another one. The page has no event choice. It
follows the app's event, and only asks for one if none is selected.

A list that is still empty is filled by a received one with the same name, so a device without lists
gets the primary list as its primary list. **Swap with Primary Pick List** in List options lets a team
use a received list instead of its own.

QR and JSON transfer replace the page's own import and export buttons. Received lists are added beside
existing ones and never replace them.
