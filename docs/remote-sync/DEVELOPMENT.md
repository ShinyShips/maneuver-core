# Remote sync developer guide

## Official sync capability boundary

Yearly repos depend on Maneuver-owned protocol capabilities, not Firebase SDK calls. The public
seams in [`src/core/sync/types.ts`](../../src/core/sync/types.ts) are deliberately narrower than one
all-powerful adapter:

- `DatasetAdmissionClient` — validates one explicit join;
- `JoinedDatasetClient` — push, pull, health, overview, and Post-rejoin submission for a member;
- `CleanupDeviceClient` — provisioned cleanup, revocation, and recovery review;
- `ScoutRemoteSyncClient` — the scouting-side composition of the preceding client capabilities;
- `DatasetOperatorClient` — owned dataset creation, join-credential lifecycle, and operator health;
- `ServerLocalRecoveryClient` — trusted cleanup/reset/recovery plus Portable snapshot and restore;
- `BrowserRestoreStore` in [`browserRestore.ts`](../../src/core/sync/browserRestore.ts) — owner backup
  and staged restore from the browser.

Callers should request the smallest capability they need. Browser code must not gain server-local
methods merely because one provider implementation happens to support them.

Canonical documents are whole-document upserts. Correctness comes from cursor catch-up over the
append-only change log. Provider notifications may prompt a pull, but they are never the source of
truth.

## Supported-backend seam

Maneuver's durable `RemoteSyncConnection` stores only Maneuver dataset/device/scope state and an
opaque `SupportedBackendConnection`. Admission credentials exist only during the explicit join.
Saving rejects nested keys that look like credentials or secrets, and legacy secret-bearing
connections are removed so the user must rejoin explicitly.

[`supportedRemoteSyncBackend.ts`](../../src/core/sync/supportedRemoteSyncBackend.ts) owns artifact
decoding, client creation, connection matching, and provider disconnect through one configured
backend. [`remoteSyncComposition.ts`](../../src/remoteSyncComposition.ts) is the application
composition point. Firebase artifact schemas and SDK configuration stay under
[`src/core/sync/firebase/`](../../src/core/sync/firebase/).

The current Firebase provider exposes truthful factories:

- `createFirebaseScoutRemoteSyncClient`;
- `createFirebaseCleanupDeviceClient`;
- `createFirebaseDatasetOperatorClient`;
- `createFirebaseServerLocalRecoveryClient`;
- `createFirebaseUtilitiesBackend` for the operator Auth/session facade.

Do not reintroduce a broad adapter that advertises unavailable authority.

## Protocol and operator implementation

`officialSyncProtocol.ts` keeps the existing public entry points. Rejoin submission and review,
including their transaction-store contracts, live in `rejoinRecoveryProtocol.ts`.
`protocolAuthorization.ts` requires each privileged entry point to select `cleanup-device` or
`server-local` explicitly. Store requests may omit a device to avoid loading device records, but
that omission does not select the authorization policy. Mutation-lock checks apply to both modes.

The Manage Sync dataset controller coordinates asynchronous work; `operatorDatasetWorkspaceState.ts`
owns the successful lifecycle transitions and the drafts or authority each transition clears.
The browser Recovery-agent port lives separately in `browserUtilitiesRecoveryAgentPort.ts`.

### Deletions, rescouts and restores

`canonicalDocumentReconciliation.ts` decides ordinary uploads. A deleted record accepts only a match
report whose `rescoutAfterRevision` names the current deletion. The device records that revision when
the scout submits the match, never at upload time. "Ignore for stats" and corrections keep the evidence
of an unsent rescout. Imports do not. Anything else returns in `blockedByCleanup`.

The published change carries the same revision, and `firestore.rules` rejects any member write that
replaces a deletion without it. Deploy the Rules before an app build that sends this field, or
rescouts of deleted matches will be denied. A member can read the deletion revision, so this stops
late, retried and outdated uploads, not a member who deliberately scouts the match again.

Rules also match `scopeKey` to the report's event and a plain ASCII scout name to its profile ID.
They cannot loop over lists or apply Unicode normalization. Clients validate every name, prediction
and achievement. They skip a broken profile and show a notice, but stop syncing at a broken match or
pit report until a lead deletes or repairs it.

`browserRestoreEdits.ts` saves a pending edit for review before a deletion or replacement is applied,
and acknowledges only the queued version it handled. `browserRestore.ts` compares every change since
the first safety backup before it stages a version. Publishing a version switches one pointer in a
transaction, so an interrupted restore leaves the live records unchanged.

## Runtime ownership

The app mounts one Remote sync runtime above routing. It coalesces concurrent triggers, retries
bounded failures, and performs cursor catch-up while the app is visible. Page components may
request an immediate run; they do not own queue replay or reconnection orchestration.

Local scouting mutations enter the durable queue through the canonical ingress. Pulled Remote sync
documents bypass that ingress so they are not echoed back to the backend.

## Firebase sessions and Rules

`getFirebaseRemoteSyncConfigFromEnv` reads Firebase Web and emulator settings. Firebase uses
separately named apps for:

- the non-anonymous Manage Sync operator;
- anonymous scouts and Cleanup-capable devices;
- the server-local Recovery agent.

Joining signs the scout in anonymously, creates a short-lived hashed-secret proof, and establishes
membership bound to that Firebase UID. Ordinary push and pull use the persisted Auth session and
membership; they do not replay the join credential.

The checked-in Firestore Rules are the authenticated supported boundary. Do not make collections
public to work around a failed flow. Keep operator ownership, member isolation, immutable hashed
credentials, monotonic revocation, atomic change/cursor publication, proof expiry, Cleanup
authority, and the `maneuverServerLocal` claim covered by the Rules conformance contract.

## Local development

Install dependencies:

```bash
npm install
```

The emulator launcher requires Java 21 under `.local-tools/temurin21-jre`; it searches that
directory recursively for `java` or `java.exe` and does not fall back to system Java. Extract a
Temurin 21 JRE there and keep it untracked.

Configure both Auth and Firestore emulators in `.env.development.local`. Keep these settings
out of `.env.local` and the hosting environment. Use the Vite dev server for local testing.

```dotenv
VITE_FIREBASE_PROJECT_ID=maneuver-dev
VITE_FIREBASE_API_KEY=local-dev-api-key
VITE_FIREBASE_APP_ID=maneuver-maneuver-dev
VITE_FIREBASE_FIRESTORE_EMULATOR_HOST=127.0.0.1
VITE_FIREBASE_FIRESTORE_EMULATOR_PORT=8080
VITE_FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1
VITE_FIREBASE_AUTH_EMULATOR_PORT=9099
```

Start the suite and app in separate terminals:

```bash
npm run firebase:emulators
npm run dev:vite
```

Open the scouting app at `/`, Remote sync at `/remote-sync`, Manage Sync at `/remote-sync/manage`, and the
Emulator Suite UI at `http://127.0.0.1:4000`.

For server-local work, set `MANEUVER_FIREBASE_AUTH_EMULATOR`,
`MANEUVER_FIRESTORE_EMULATOR`, and `MANEUVER_RECOVERY_ALLOWED_ORIGIN`, then run:

```bash
npm run remote-sync:recovery-agent
```

Emulator recovery creates a temporary claimed Auth-emulator user and needs no production ADC.
Hosted recovery uses ADC to mint and exchange a custom token inside the Node process. See the
[operations runbook](OPERATIONS.md#start-the-loopback-recovery-agent).

## Verification lanes

The PR lane runs unit tests, Chromium browser tests, core transfer regression and the
in-memory Official sync contracts. Install Chromium with `npx playwright install chromium`.
CI runs it on `ubuntu-24.04`. Check that Playwright supports a newer image before changing it.
```bash
npm test
# equivalent to npm run test:pr
```

The contracts that need TypeScript fixtures live under `scripts/contracts/`, with each suite's
fixtures alongside its assertions. Their `scripts/*-contract.mjs` launchers call `run-contract.mjs`,
which owns Vite setup, per-suite aliases, and teardown. DOM globals are shared through
`dom-test-environment.mjs`. Edit these source modules directly; the launchers do not generate code
or temporary source directories. The existing npm commands remain the entry points.

Portable recovery cases are independent, named `node:test` tests in
`scripts/contracts/portable-recovery/portableDatasetRecovery.test.ts`. Keep assertions and fixtures
in test source files; `.mjs` launchers should only configure and run them. `typecheck:contracts`
checks the `*.test.ts` and `*.test.tsx` modules under `scripts/contracts/` using the repository's
strict TypeScript settings. `test:remote-sync:portable-recovery` runs that check before the tests.

`test:remote-sync:concurrency` runs named tests for concurrent Scout profile claims, lost-response
replay, and scope changes during catch-up. First-use profile pushes declare their unbound identities;
the commit transaction rejects a name already written by another device until the scout explicitly
accepts that identity. Firebase runs the same claim contract against real emulator transactions.
Cursor resets change a durable epoch so an older sync run cannot overwrite a scope-widening reset.

Focused commands:

```bash
npm run test:core-regression
npm run test:remote-sync
npm run test:remote-sync:portable-recovery
npm run test:remote-sync:concurrency
npm run test:remote-sync:recovery-agent
npm run test:remote-sync:utilities
npm run test:remote-sync:profile-indexeddb
npm run typecheck
npm run build
```

Run the emulator proofs in a fresh, automatically stopped suite:

```bash
npm run test:remote-sync:emulator
```

Browser backup and restore have their own emulator checks. These also need Java 21:

```bash
node scripts/run-browser-recovery-emulator.mjs
npm run test:remote-sync:browser-e2e
```

The first covers staged restore, cleanup races, access reset and cross-project import. The second
drives the interface in Chromium and WebKit and replays offline work with real IndexedDB.

### Competition and season workloads

Run these independently with Java 21 available. The runner starts disposable Auth and
Firestore emulators on loopback ports 19096 and 18083. It checks the project and both
addresses before creating any data. No hosted Firebase project is needed.

| Command | Workload |
| --- | --- |
| `npm run test:remote-sync:competition` | Original 600-report baseline |
| `npm run test:remote-sync:competition -- --district` | 550 reports |
| `npm run test:remote-sync:competition -- --championship` | 1,000 reports |
| `npm run test:remote-sync:competition -- --season` | 5,500 reports across ten events, then a 10,000-report storage and export check |

The day workloads compress eight hours of submissions and scheduled polls across ten
scouts. They back up the reports, remove one, restore it and verify every replica.
Add `--offline` to exercise an interrupted queue upload after the measured run.

The season workload stages nine 500-report districts and one 1,000-report championship.
It compares two scouts on the same history. One selects the championship and the other
selects all events. It checks every retained payload and cursor at initial sync, after
one deletion and after restoring the backup. The larger storage check stages a separate
10,000-report version and verifies the exported JSON against every input payload.
Use `--season --smoke` for a 66-report rehearsal without the storage check.

The meter separates SDK document lookups (`gets`) from query results (`rows`). It
excludes rule lookups, index charges and internal retries. Replica storage is in memory.
Synthetic payload sizes and emulator counts cannot establish hosted quota usage or
phone memory requirements.

#### Scale measurements, December 2026

With six-minute polling, ten scouts and 80 poll cycles, both day runs restored
every payload. Each row below sums SDK lookups and returned documents.

| Reports | Scouting before | Scouting now | Original whole run | With incremental recovery | With recovery and faster submissions |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 550 | 9,892 | 8,242 | 17,510 | 11,316 | 9,666 |
| 1,000 | 16,642 | 13,642 | 30,230 | 18,966 | 15,966 |

Totals include permission checks, backup, cleanup, safety backup and recovery.
Each reconnect now takes four lookups and one returned row per scout. The
championship run also verified nine offline reports and review of a correction
after the measured portion. Before incremental repair, the reconnect phase alone
used 5,690 and 10,310 lookups and rows respectively across the ten scouts.

A single new match submission after a completed pull uses three document lookups
instead of six. The client reads membership and the protected cursor during the
pull, then reads the device in the transaction. It tries to create revision one
at the next cursor. The deployed rules must enforce revision increments, atomic
publication, active membership, mutation locks and version checks. A denial sends
the submission through the full transaction so existing matches and concurrent
writers get the usual reconciliation. Batches and profiles always take that path.
No polling interval or upload timing changed.

#### Hosted submission comparison

On December 23, the Practice comparison used ten anonymous scouts in a new
synthetic space per run. It stopped immediately after submission 100 of the
600-report schedule, after 13 complete poll cycles (130 scout polls). Both
runs used six-minute simulated polling. No backup, deletion or restore was
included in this checkpoint.

| Metric | Before | After |
| --- | ---: | ---: |
| SDK lookups plus returned rows | 1,778 | 1,478 |
| Project read quota consumed | 5,614 | 4,321 |
| Project writes | 335 | 335 |
| Project deletes | 10 | 10 |

Cloud Monitoring counts include any other project activity in each window.
The 23% reduction applies to this checkpoint. A full hosted championship
remains unverified and contention can require extra reads.

The season comparison below separates returned rows from SDK lookups. Both
replicas start at cursor zero. Each query requests one extra row to detect the
next page, so the result can exceed the number of retained reports.

| Season operation per device | Previous rows | Current rows | Previous lookups | Current lookups |
| --- | ---: | ---: | ---: | ---: |
| First sync, all events | 11,108 | 5,554 | 222 | 112 |
| First sync, championship only | 11,108 | 1,009 | 222 | 22 |
| Reconnect after one repair, either scope | 11,108 | 1 | 222 | 4 |

A selected device queries its events and all scout profiles. A drained query
can advance past unrelated events only after local application succeeds.
Widening the selection still resets the cursor. Validated pages can be reused
locally up to 64 MiB of serialized pages. Invalid history, unrelated restore
sources and overflow still trigger a second read.

The owner still captures the full safety backup. If exactly one deleted match
is the only difference, a transaction checks the live cursor and tombstone
before writing the report, history entry, cursor and restore notice. This took
two lookups and four writes, down from 11,005 writes for full publication.
Concurrent changes invalidate this shortcut and trigger reconciliation against
the original safety backup. Resumed and multi-record restores still stage a
full version. See [Firebase setup](FIREBASE_SETUP.md#4-verify-and-deploy-rules-and-indexes)
for indexes and client compatibility.

The synthetic season export was 2,290,129 bytes. The 10,000-report export was
4,179,189 bytes and every payload matched. Staging and publishing that larger
version required 20,005 writes. This exceeds the [Firestore free daily write
quota](https://firebase.google.com/docs/firestore/quotas) even before scouting.
The fixture stages full versions for measurement. Ordinary reports accumulate
over many days.

### Running individual emulator checks

If Auth and Firestore emulators are already running, the individual commands are:

```bash
npm run test:remote-sync:firebase-rules
npm run test:remote-sync:firebase-locks
npm run smoke:remote-sync:emulator
```

`npm run test:heavy` expands browser coverage to the heavy Chromium and WebKit suites
and runs the fresh emulator suite. Install both browsers with `npm run test:e2e:install`.
Set `JAVA_HOME` to Java 21 or place the portable JRE under `.local-tools/temurin21-jre`.

The in-memory lane covers cursor catch-up, replacement semantics, durable queue replay,
reconciliation, scope, membership/authority, exports, cleanup, revocation, restore, and Post-rejoin
recovery. Focused contracts also enforce capability depth, opaque supported-backend storage,
interaction behavior, runtime ownership, and the loopback-agent protocol. The Scout-profile
IndexedDB contract runs the real Dexie adapter against fake-indexeddb, including dependent-row
deletion, normalized identity, local-change suppression, and transaction rollback.

Canonical payload validation checks the core-owned record shape and identity before protocol
admission, Portable snapshot restore, and live client application. Game-specific `gameData` stays
opaque JSON. Firestore Rules independently check the supported family shapes for raw client writes;
the TypeScript validator also checks nested profile records that Rules cannot iterate. Tombstones
validate their envelope and JSON without requiring a historic live payload to be well-formed, so
privileged cleanup can remove malformed records. Cleanup publishes a null payload rather than
copying obsolete provider data into the deletion. Restore and explicit submitted-version approval
carry authenticated replacement provenance; ordinary writes cannot forge that authority.

Catch-up validates a complete visible history prefix before applying it. A malformed historical
revision is bypassed only when a later valid revision or Cleanup tombstone repairs the same
identity. A malformed scout profile is skipped instead: `skippedScoutProfiles.ts` records it for the
Sync page before the cursor advances, and a later valid revision or deletion clears it. An upload from
the linked scout replaces a malformed profile rather than merging with it. Any other unresolved
malformed document, including a restored profile, blocks the run without advancing the cursor or
discarding queued work. Replay reads the validated prefix in pages instead of retaining all
payloads in memory; storage failures still stop the run.

The emulator lanes prove actual Auth/Rules enforcement, hashed credential admission, adapter restart
persistence, large snapshots, failed-lock repair, Destructive restore, Global reset, and migration.
The mutation-lock contract terminates separate owner processes after lock acquisition and after
the first restore chunk, then verifies takeover and stale-writer fencing. Archive contracts cover
content corruption, conflicting concurrent staging, and independent pending-event reconciliation.
When adding coverage, assert observable outcomes through public capabilities rather than private
collection layout or implementation call counts.

## Production checklist

Before an internet-accessible deployment:

1. enable Anonymous and Google Auth as described in [Firebase setup](FIREBASE_SETUP.md);
2. run the Auth/Firestore Rules conformance contract;
3. deploy the checked Rules and indexes to the intended project;
4. enable TTL for `expiresAt` on `join_proofs` and `cleanup_proofs`;
5. verify Manage Sync operator/scout session isolation;
6. verify fresh join, rotation, revocation, browser backup and restore, and **Disconnect everyone** in a
   non-production dataset;
7. if the team uses the Recovery agent, configure a trusted workstation and protected snapshot
   directory, then verify a snapshot and restore.

Do not weaken snapshot, credential, Cleanup, audit-history, or server-local protections to make a
browser flow pass.
