# Clear Data Page

## Overview

The Clear Data page provides a safe interface for clearing various types of data that the app saves on this device. It includes confirmation dialogs and selective clearing options.

## Features

### 1. Selective Data Clearing
Clear one kind of data and keep the rest:

| Card | What it deletes |
|------|-----------------|
| **Scouting Data** | Match reports, the team stats worked out from them, and match validation results |
| **Pit Scouting Data** | Pit reports and their photos |
| **Scout Profile Data** | Scouts, stakes, achievements and predictions |
| **TBA & Nexus API Data** | Everything downloaded: teams, matches, pit maps, the schedule, and xP, EPA and OPR. Also pit assignments and the selected event |
| **Match Schedule Data** | The schedule, downloaded match results and match validation results |
| **Pick Lists** | Pick lists, team notes and alliances |
| **Match Plan** | The plan on the Match Strategy page: teams, drawings, robots and picked autos |

**Clear All Data** also deletes settings, the Remote Sync connection and anything waiting to be sent.

### 2. Confirmation Dialogs
- Requires explicit confirmation for each action
- Shows preview of data to be deleted
- Displays entry counts before deletion

### 3. Event-Specific Clearing
- Option to clear data for specific events only
- Preserves data from other competitions
- Includes the event's reports, team stats, predictions, pit assignments and
  downloaded data, and the pick lists and alliances if they are for that event
- Keeps the match plan and the season's xP and OPR, which don't belong to one event

## Architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│                        ClearDataPage                                │
│  - Data type selection                                              │
│  - Confirmation dialogs                                             │
└─────────────────────────────────────────────────────────────────────┘
                                 │
                                 ▼
┌─────────────────────────────────────────────────────────────────────┐
│                           Hooks                                     │
│  - useDataStats: what is saved                                      │
│  - useDataCleaning: clears one kind, one event or everything        │
└─────────────────────────────────────────────────────────────────────┘
```

## Adding New Data

Anything new that is saved on the device needs a way to be cleared here:

- `src/core/hooks/useDataStats.ts` counts each kind of data for the cards
- `src/core/hooks/useDataCleaning.ts` clears one kind, one event or everything
- `src/core/lib/apiData.ts` decides what counts as downloaded data

**Clear All Data** empties `localStorage` by itself. A new IndexedDB table has to be added to
`handleClearAllData`. If the data belongs to an event, add it to `handleClearEventData` too.
`useDataCleaning.test.ts` checks that nothing is left behind. Add new databases to its list.

## Safety Features

Every button asks again before it deletes anything, and says what will go. Each card shows how much is
saved and how much space it takes. A card with nothing to delete has its button turned off.

## Best Practices

**DO:**
- ✅ Export data before clearing (backup!)
- ✅ Verify correct data type selected
- ✅ Clear test data before real competitions
- ✅ Use event-specific clearing when possible

**DON'T:**
- ❌ Clear data during active competition
- ❌ Skip confirmation dialogs
- ❌ Clear without recent backup
- ❌ Clear "All Data" when only one type needed

## Recovery

> **Warning:** Cleared data cannot be recovered from the application!

To recover data:
1. Restore from JSON backup (if you exported before clearing)
2. Re-collect data (if no backup exists)

---

**Last Updated:** December 2026
**Related Docs:**
- `docs/DATABASE.md` - Database structure
- `docs/JSON_DATA_TRANSFER.md` - Backup/export procedures
