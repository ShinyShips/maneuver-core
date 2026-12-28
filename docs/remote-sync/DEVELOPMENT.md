# Remote sync developer guide

For anyone changing the Remote sync code. The code lives in [`src/core/sync`](../../src/core/sync/)
(sync itself), [`src/utilities`](../../src/utilities/) (Manage Sync) and
[`firestore.rules`](../../firestore.rules).

## Terms used in the code

| Term | Meaning |
| --- | --- |
| Team dataset | What the app calls a **team space**: one team's shared records |
| Operator | A lead signed in to Manage Sync. The one who created a dataset is its **owner**. |
| Join artifact | An invite: the QR code, text or file a device joins with |
| Canonical document | The team's shared copy of one match report, pit report or scout profile, with a revision number. |
| Tombstone | A canonical document that records a deletion. Its contents are empty. |
| Cursor | The number of a change in the dataset's history. A device asks for everything after its last cursor. |
| Local replica | The records saved on one device |
| Queue | Changes saved on a device that haven't been sent yet |
| Event sync scope | The events a device chose to sync |
| Cleanup | Deleting shared records. **Cleanup authority** is what the app calls permission to manage data. |
| Rescout | Scouting a match again after its report was deleted |
| Revocation | Disconnecting a device so it can no longer read or write |
| Rejoin recovery | Holding work from a revoked device for review after it joins again |
| Restore | Replacing the live records with a backup by switching to a new **version** of the dataset |

## Run it locally

You need Java 21 for the Firebase emulators. The scripts look for it in `.local-tools/temurin21-jre`
first, then in `JAVA_HOME`.

Copy `.env.development.example` to `.env.development.local`. Don't put emulator settings in `.env.local` or
your hosting settings, because Vite would use them in production builds. Then run these in separate
terminals:

```bash
npm install
npm run firebase:emulators
npm run dev:vite
```

The app is at `http://localhost:5173`, with Remote sync at `/remote-sync`. The emulator dashboard is at
`http://127.0.0.1:4000`. The [manual two-device test](NEW_USER_TEST.md) walks through the whole flow.

## How sync works

1. Scouting a match saves it locally and adds it to the queue in one step
   (`scoutingEntryChangeIngress.ts`). Both are saved, or neither is, because the queue is in the same
   IndexedDB database as the matches. Changes received from the team skip the queue, so they aren't sent
   back. Pit reports and scout profiles are in other databases, so they are saved first and queued right
   after.
2. One runtime, mounted above the router, decides when to sync. Pages can ask for a sync, but they don't
   manage the queue or retries.
3. A sync downloads changes after the device's cursor, applies them, then sends the queue.
4. Each upload writes the whole record. In one transaction, it updates the canonical document, adds an
   entry to the change history and moves the cursor.

Devices catch up by reading the change history in order. Notifications from the backend may trigger a
sync, but nothing depends on them arriving.

`recentSyncChanges.ts` keeps the last 50 changes for the **Recent changes** list. Each device keeps its
own, and disconnecting clears it. The list is only for display, so failing to save it never stops a sync.
To keep it readable, these become one line:

- a download of more than 25 changes;
- repeat changes to a report from the same device within five minutes, such as adding its photo;
- all changes to the same scout profile.

### Pit reports

`savePitScoutingEntry` in `database.ts` keeps one report per team and event. Every save and synced change
uses `mergePitReports`, except an edit of the latest version, which replaces it so that answers can be
cleared. For uploads, `basedOnRevision` is how the backend knows which version was edited.

### Robot photos

Photos are kept out of the change history. Otherwise every revision of a report would store its photo
again, and devices would have to download photos before they could apply any reports.

1. `robotPhoto.ts` shrinks a photo when it is taken: 1024 pixels at most, and usually under 100 KB.
2. After a sync, `pitPhotoSync.ts` uploads it to `pit_photos`, named by the SHA-256 of its contents, so a
   stored photo never changes.
3. The report is sent again with that name in `robotPhotoId`.
4. Other devices save the name as `pendingPhotoId`, then download the photo after their next sync.

Only photos of reports the space already has are sent. A failed photo is retried after the next sync and
never fails the sync itself.

Backups include the photos their reports use. Restoring or copying a backup saves any that are missing
before it stages the reports.

### Bad data

Every record is checked before it is sent, restored or applied (`canonicalDocumentValidation.ts`). The
yearly `gameData` object only has to be valid JSON. The rules make the checks they can, but they can't loop
over lists or normalize Unicode names, so devices check again.

- If a later change fixes or deletes a damaged record, the damaged change is ignored.
- A damaged scout profile is skipped, and the Sync page shows a notice until it is fixed.
- A damaged match or pit report stops the sync. The cursor doesn't move and queued work is kept. The same
  is true of any damaged record that came from a restore.

### Deletions and rescouts

A late upload must never bring back a deleted report. When a scout submits a match or pit report again,
the device records which deletion it has seen in `rescoutAfterRevision`. An upload replaces a deletion
only if that matches the current one, and `firestore.rules` enforces the same check. Anything else comes back in
`blockedByCleanup`, and `browserRestoreEdits.ts` saves it for review. The logic is in
`canonicalDocumentReconciliation.ts`.

### Scout names

Scout profiles are matched by name, so two devices could create the same name for different people. The
first upload claims the name. The second device is asked whether it is the same scout before anything is
merged.

### Restores

`browserRestore.ts` saves the restored records as a new version, compares every change made since the
safety backup, then switches to the new version in one transaction. If a restore is interrupted, the live
records don't change. When the only difference is one deleted match, it writes that match directly instead.

### Devices that rejoin

Work from a revoked device is moved out of its live records before it catches up
(`rejoinRecoveryPreparation.ts`), so an ordinary edit can't publish it without review.
`rejoinRecoveryProtocol.ts` handles sending and reviewing it.

## Keep Firebase behind the interfaces

Yearly repos and pages use the interfaces in [`types.ts`](../../src/core/sync/types.ts), never the Firebase
SDK. Each interface covers one role, so code can ask for only the access it needs:

| Interface | Used for |
| --- | --- |
| `DatasetAdmissionClient` | Joining |
| `JoinedDatasetClient` | Sending, receiving and checking status as a joined device |
| `ScoutRemoteSyncClient` | Both of the above, for the scouting app |
| `CleanupDeviceClient` | Deleting records, revoking devices and reviewing held work |
| `DatasetOperatorClient` | Creating datasets and managing invites |
| `BrowserRestoreStore` (in `browserRestore.ts`) | Backup and restore |

All Firebase code is in [`src/core/sync/firebase`](../../src/core/sync/firebase/).
[`remoteSyncComposition.ts`](../../src/remoteSyncComposition.ts) is where the app connects to it, so
another backend would be added there.

Rules to keep:

- Don't save an invite's secret on the device. Saving a connection rejects anything that looks like one.
- Don't loosen `firestore.rules` to get past a failed request. Add a case to the rules test instead.
- Manage Sync and the scouting app use separately named Firebase apps, so their sign-ins never mix.
- Actions by the owner are recorded under the ID `team-owner`. Actions by a device use its device ID.

### Support for early test builds

Some code reads data from test builds made before Remote sync was first released, such as invites without
`eventKeys`, spaces without a saved owner invite and connections that stored a secret. It can go once
nobody uses a device or space from that time.

## Tests

| Command | What it covers | Needs |
| --- | --- | --- |
| `npm test` | Everything the PR check runs: unit, browser, transfer and Remote sync tests | Chromium |
| `npm run test:remote-sync` | All Remote sync tests that don't need Firebase | |
| `npm run test:remote-sync:emulator` | The rules, joining and syncing against the Firebase emulators | Java 21 |
| `node scripts/run-browser-recovery-emulator.mjs` | Backup, restore and copying a space against the emulators | Java 21 |
| `npm run test:remote-sync:browser-e2e` | The same flows through the interface, plus offline work | Java 21, Chromium, WebKit |
| `npm run test:heavy` | Unit, full browser, transfer, Remote sync and emulator tests | Java 21, Chromium, WebKit |

Install the browsers with `npm run test:e2e:install`. The emulator commands start and stop their own
emulators. Run the last four one at a time, because they share the computer's resources and can time out.

`package.json` lists smaller commands for one area, such as `test:remote-sync:concurrency`. If the
emulators are already running, `test:remote-sync:firebase-rules` tests only the rules.

Files named `scripts/*-contract.mjs` start the tests. Longer ones keep their test code and sample data in
`scripts/contracts/`. When you add a test, check what a user or caller would see, not internal details such
as collection names.

On Windows, WebKit sometimes hangs while closing after its tests have passed, and Playwright reports that
as a failure. `tests/e2e/ignoreCloseHang.ts` passes the run if every test passed and that is the only error.

### Load tests

These run a simulated event against the emulators and check that every device ends up with the right
records.

| Command | Reports |
| --- | --- |
| `npm run test:remote-sync:competition` | 600 |
| `npm run test:remote-sync:competition -- --district` | 550 |
| `npm run test:remote-sync:competition -- --championship` | 1,000 |
| `npm run test:remote-sync:competition -- --season` | 5,500 over ten events, then a 10,000-report export |

Add `--offline` to interrupt an upload, or `--season --smoke` for a quick run with 66 reports.

### Measured Firestore usage

Measured in December 2026 with the load tests: ten scouts syncing every six minutes. Reads are document
lookups plus returned rows. The emulator doesn't count reads made by the rules, so expect a real project to
use more.

| Activity | Reads | Writes |
| --- | ---: | ---: |
| A 550-report day | 8,242 | |
| The same day with a backup, deletion and restore | 9,666 | |
| A 1,000-report day | 13,642 | |
| The same day with a backup, deletion and restore | 15,966 | |
| One device's first sync of 5,500 reports, all events | 5,666 | |
| One device's first sync of the same data, one 1,000-report event | 1,031 | |
| Restoring one deleted match, after the safety backup | 2 | 4 |
| Publishing a full 10,000-report version | | 20,005 |

On a real Firebase project, 100 submissions and 130 syncs by ten scouts used 4,321 reads and 335 writes. A
full event day has not been measured on a real project. Compare these with the
[free daily quota](https://firebase.google.com/docs/firestore/quotas).

Three things keep usage low, so be careful when changing them:

- Devices download only their selected events and all scout profiles.
- A new match report is first tried with a short transaction that uses three lookups. If anything changed
  in the meantime, the rules reject it and the full transaction runs.
- Downloaded changes are kept in memory, up to 64 MiB, so they aren't read twice.

## Before you deploy

1. Run the rules test.
2. Deploy the rules and indexes before the app build that needs them. See
   [Firebase setup](FIREBASE_SETUP.md#4-verify-and-deploy-rules-and-indexes).
3. In a practice space, try joining, replacing the invite, disconnecting a device, backing up, restoring and
   **Disconnect everyone**.
