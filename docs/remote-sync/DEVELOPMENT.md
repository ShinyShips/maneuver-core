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
- `ServerLocalRecoveryClient` — trusted cleanup/reset/recovery plus Portable snapshot and restore.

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
identity. An unresolved malformed document blocks the run without advancing the cursor or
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
6. configure a trusted Recovery-agent workstation and protected snapshot directory;
7. verify fresh join, rotation, revocation, snapshot, and restore in a non-production dataset.

Do not weaken snapshot, credential, Cleanup, audit-history, or server-local protections to make a
browser flow pass.
