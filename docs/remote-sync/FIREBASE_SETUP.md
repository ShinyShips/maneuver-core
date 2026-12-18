# Firebase-backed Remote sync setup

Firebase is the supported Remote sync backend. The team owns and operates its Firebase project,
hosting, authentication configuration, and recovery workstation. Maneuver does not provide a
hosted sync, operator, or recovery service.

## Security and session model

The checked-in [`firestore.rules`](../../firestore.rules) are the supported authenticated Rules,
not an open development harness. They distinguish three principals:

| Principal          | Firebase session                                       | Purpose                                                                                       |
| ------------------ | ------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| Utilities operator | Non-anonymous user in a separately named Firebase app  | Create and reopen owned datasets, inspect health, and issue or rotate join credentials        |
| Scouting device    | Anonymous user in a separately named Firebase app      | Join with a short-lived admission proof, then read and write as its active dataset membership |
| Recovery agent     | User with the `maneuverServerLocal: true` custom claim | Run trusted recovery through a team-operated loopback process                                 |

The Utilities and scouting apps do not share an Auth session. Signing an operator into Utilities
does not give the scouting app operator authority, and no operator identity is placed in a join
artifact.

## 1. Create the team Firebase project

1. In the [Firebase console](https://console.firebase.google.com/), create or select a project owned
   by the team.
2. Add a Web app and record its Web configuration.
3. Create a Cloud Firestore database in Native mode. Choose the region deliberately.
4. In Firebase Authentication, enable **Anonymous** sign-in for scouting devices. See Firebase's
   [anonymous Auth guide](https://firebase.google.com/docs/auth/web/anonymous-auth).
5. Enable **Google** sign-in for hosted Utilities operators and configure every authorized hosting
   domain. See the [Google sign-in guide](https://firebase.google.com/docs/auth/web/google-signin).
6. Choose the team-managed Google accounts that may own datasets and the trusted workstation
   identity that may run server-local recovery.

Firebase Web configuration identifies a project; it is not an operator or admission secret.
Dataset admission credentials, cleanup credentials, Recovery-agent bearer tokens, and nonces are
secrets and must not be committed or published.

## 2. Configure and build both browser apps

Create an untracked `.env.local` in the repository root:

```dotenv
VITE_FIREBASE_PROJECT_ID=your-project-id
VITE_FIREBASE_API_KEY=your-web-api-key
VITE_FIREBASE_AUTH_DOMAIN=your-project-id.firebaseapp.com
VITE_FIREBASE_STORAGE_BUCKET=your-project-id.firebasestorage.app
VITE_FIREBASE_MESSAGING_SENDER_ID=your-sender-id
VITE_FIREBASE_APP_ID=your-web-app-id
```

Install and verify the build:

```bash
npm install
npm run typecheck
npm run build
```

One build contains two entry points:

- `index.html` — the scouting app;
- `utilities.html` — the separate operator app.

Deploy both from the same team-controlled build. Operators must still authenticate in Utilities;
the obscurity of the Utilities URL is not an authorization boundary.

## 3. Configure the local emulators

The checked-in [`firebase.json`](../../firebase.json) starts Auth on `127.0.0.1:9099`, Firestore on
`127.0.0.1:8080`, and the Emulator Suite UI on `127.0.0.1:4000`.

Use this local configuration:

```dotenv
VITE_FIREBASE_PROJECT_ID=maneuver-dev
VITE_FIREBASE_API_KEY=local-dev-api-key
VITE_FIREBASE_APP_ID=maneuver-maneuver-dev
VITE_FIREBASE_FIRESTORE_EMULATOR_HOST=127.0.0.1
VITE_FIREBASE_FIRESTORE_EMULATOR_PORT=8080
VITE_FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1
VITE_FIREBASE_AUTH_EMULATOR_PORT=9099
```

Run the emulators and Vite in separate terminals:

```bash
npm run firebase:emulators
npm run dev:vite
```

Utilities offers email/password sign-in and disposable account creation only when the Auth
emulator is configured. Hosted Utilities uses Google sign-in. Emulator accounts are local test
identities and must not be treated as production accounts. See Firebase's
[Auth emulator guide](https://firebase.google.com/docs/emulator-suite/connect_auth).

Never include emulator variables in a hosted build. Auth and Firestore must point to the same
project or the same emulator suite.

## 4. Verify and deploy Rules and indexes

The repository contains [`firestore.rules`](../../firestore.rules) and
[`firestore.indexes.json`](../../firestore.indexes.json). The Rules require authenticated operator
ownership, active scout membership, a valid short-lived credential proof, Cleanup authority, or
the server-local custom claim. Join and cleanup secrets are stored only as hashes.

With the local Auth and Firestore emulators running, execute the Rules conformance contract:

```bash
npm run test:remote-sync:firebase-rules
```

Then deploy both Rules and indexes to the intended hosted project:

```bash
npx firebase deploy --only firestore:rules,firestore:indexes --project your-project-id
```

Do not respond to `permission-denied` by making dataset collections public. Confirm the selected
project, enabled Auth provider, signed-in principal, operator ownership, and scout membership.

## 5. Enable proof TTL policies

Join and cleanup admission proofs contain an `expiresAt` Firestore Timestamp. Rules reject a proof
unless it is currently valid and no more than five minutes into the future. Firestore TTL is the
separate asynchronous storage-cleanup mechanism; it never grants authority.

Enable TTL on `expiresAt` for both proof collection groups in the Google Cloud console under
**Firestore > Time-to-live**, or use:

```bash
gcloud firestore fields ttls update expiresAt --collection-group=join_proofs --enable-ttl --project=your-project-id
gcloud firestore fields ttls update expiresAt --collection-group=cleanup_proofs --enable-ttl --project=your-project-id
gcloud firestore fields ttls list --project=your-project-id
```

Wait for both policies to become active. See Firebase's
[TTL documentation](https://firebase.google.com/docs/firestore/ttl) for policy status and deletion
timing.

## 6. Verify operator and scout isolation

1. Open `/utilities.html` and confirm the expected Firebase project and Hosted transport.
2. Sign in with a team-managed Google account. In local development, use an Auth-emulator account.
3. Create a test dataset, sign out, sign back in as the same operator, and reopen it from the owned
   dataset list.
4. Open the scouting app separately, join with the generated artifact, and confirm the scout uses
   an anonymous Firebase session rather than the Utilities identity.
5. Follow the [Utilities guide](UTILITIES_APP.md) for rotation and recovery setup.

## Troubleshooting

- **Project shows Missing:** `VITE_FIREBASE_PROJECT_ID` was absent when Vite started or built. Restart
  after changing `.env.local`.
- **Google popup fails:** verify Google Auth is enabled, the hosting domain is authorized, and the
  browser permits the popup.
- **No owned datasets appear:** use the same non-anonymous account that created them and verify the
  hosted app points to the same Firebase project.
- **Scout admission fails:** verify Anonymous Auth is enabled, the artifact's credential is active,
  client time is reasonable, and both Auth and Firestore target the same deployment.
- **A hosted app connects to an emulator:** remove every `VITE_FIREBASE_*_EMULATOR_*` variable from
  that build and rebuild it.
- **A cursor query requests an index:** deploy `firestore.indexes.json` to the same project.
- **Trusted recovery is unavailable:** start the team-run loopback process described in the
  [operations guide](OPERATIONS.md). There is no Maneuver-hosted fallback.
