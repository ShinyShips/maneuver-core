# Firebase-backed Remote sync setup

For a first setup, follow the [team lead walkthrough](TEAM_FIREBASE_WALKTHROUGH.md#team-lead-setup)
to connect Firebase and invite scouts. Scouts can go straight to [joining a team](TEAM_FIREBASE_WALKTHROUGH.md#join-as-a-scout).

Each team connects its own Firebase project to the same Maneuver site. You do not need to
build the app, run a server, or change the site's environment variables. Your team controls
its data, sign-in settings, and Firebase billing.

## Security and session model

The checked-in [`firestore.rules`](../../firestore.rules) are the supported authenticated Rules,
not an open development harness. They distinguish three principals:

| Principal          | Firebase session                                       | Purpose                                                                                       |
| ------------------ | ------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| Manage Sync operator | Non-anonymous user in a separately named Firebase app  | Create and reopen owned datasets, inspect health, and issue or rotate join credentials        |
| Scouting device    | Anonymous user in a separately named Firebase app      | Join with a short-lived admission proof, then read and write as its active dataset membership |
| Recovery agent     | User with the `maneuverServerLocal: true` custom claim | Run trusted recovery through a team-operated loopback process                                 |

The two views use separate Auth sessions. Signing an operator into Manage Sync
does not give the scouting app operator authority, and no operator identity is placed in a join
artifact.

## 1. Create the team Firebase project

1. In the [Firebase console](https://console.firebase.google.com/), create or select a project owned
   by the team.
2. In **Project Overview**, register or reuse a Web app and record its `firebaseConfig` block.
3. Open **Databases & Storage → Firestore → Create database**. Choose **Standard edition**,
   keep `(default)`, select a location near your team and choose **Start in production mode**.
   Skip scheduled backups for practice and select **Create**.
4. Open **Security → Authentication → Sign-in method**. Enable **Google** for Manage Sync
   operators and save. See the [Google sign-in guide](https://firebase.google.com/docs/auth/web/google-signin).
5. Choose **Add new provider** and enable **Anonymous** for scouting devices. Save and
   check that both providers say **Enabled**. See Firebase's
   [anonymous Auth guide](https://firebase.google.com/docs/auth/web/anonymous-auth).
6. Pick a team-managed Google account to own your space. The current rules allow any
   non-anonymous user to create a separate space. They do not restrict creation to a team
   email list. Review that before making the site public.

Firebase Web configuration identifies a project; it is not an operator or admission secret.
Dataset admission credentials, cleanup credentials, Recovery-agent bearer tokens, and nonces are
secrets and must not be committed or published.

## 2. Connect your project in Manage Sync

1. Open [Manage Sync](https://www.frc-maneuver.com/remote-sync/manage) or choose
   **Data Actions → Remote Sync → Manage Sync** on your team's hosted fork.
   If another project is selected, sign out and choose
   **Change Firebase project**.
2. Add the site's hostname to **Authentication → Settings → Authorized domains** in your
   Firebase project. Use `www.frc-maneuver.com` for the official site. For a hosted fork,
   use the hostname shown in Manage Sync on that deployment. Omit the protocol, port and path.
3. Open **Setting up a new database?** and download the three files. Follow section 4 to
   deploy the rules and indexes to your project. For an existing database, review the rules
   first because deploying them replaces existing rules.
4. In Firebase, open **Project settings → General → Your apps → Web app → Config**.
   Paste the `const firebaseConfig = { ... };` block into **Firebase Web app settings**.
   Use the default `PROJECT_ID.firebaseapp.com` Auth domain. Never paste a service account key.
5. Choose **Use this project**. Check the project ID and sign in with Google. The browser
   saves the Web settings locally. Google sign-in and opening a team space verify access.
6. Create a team space and show scouts its QR code. Their scouting app gets the project
   settings from the invite. They do not have to configure Firebase.

On another browser, paste the same settings and use the same Google account to reopen
your space. **Forget this project on this browser** clears the local selection. It does
not delete Firebase data or change any scout's connection.

### Optional default for site maintainers

Leave Firebase variables unset to offer project setup on first use. A saved browser
selection takes precedence over a site default.

For a local production build, create an untracked `.env.production.local` in the repository root.
For Netlify, enter the same variables in the site's build environment and trigger a new build.
Copy the values from **Project settings → Your apps → Web app → SDK setup → Config**.
Never put a service account or private key in a `VITE_` variable.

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

One build serves both views. Older `/utilities.html` bookmarks redirect to Manage Sync.

Deploy the rules and indexes in section 4 before publishing `dist`. The repository's
`netlify.toml` already builds the app. Use HTTPS and add the site's hostname under
**Authentication → Settings → Authorized domains**. A local production preview uses
`npm run preview` and needs its hostname authorized too.

Sign in at `/remote-sync/manage` with Google and create a new team space. Use the new QR code
on a separate device at `/remote-sync/device`. Test accounts, spaces and invites stay in the
emulator. A production app rejects emulator invites and saved emulator connections.

## 3. Configure the local emulators

The checked-in [`firebase.json`](../../firebase.json) starts Auth on `127.0.0.1:9099`, Firestore on
`127.0.0.1:8080`, and the Emulator Suite UI on `127.0.0.1:4000`.

Skip this section when setting up a live team. For testing, put these values in
`.env.development.local` only. Remove any previous Firebase emulator settings from
`.env.local` because Vite loads that file in every mode.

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

Manage Sync offers email/password sign-in and disposable account creation only when the Auth
emulator is configured. Hosted Manage Sync uses Google sign-in. Emulator accounts are local test
identities and must not be treated as production accounts. See Firebase's
[Auth emulator guide](https://firebase.google.com/docs/emulator-suite/connect_auth).

Use the Vite development server for the emulator. A production build, including
`npm run preview`, disables Manage Sync if any emulator settings are present. In development,
an incomplete emulator configuration also disables Manage Sync to avoid sending test data
to a live project.

## 4. Verify and deploy Rules and indexes

The repository contains [`firestore.rules`](../../firestore.rules) and
[`firestore.indexes.json`](../../firestore.indexes.json). The Rules require authenticated operator
ownership, active scout membership, a valid short-lived credential proof, Cleanup authority, or
the server-local custom claim. Admission and cleanup credential records store only hashes.
Manage Sync also saves the reusable scout secret and event defaults in
`datasets/{datasetId}/owner_invites/current` so the owner can retrieve the same invite.
Rules allow only the signed-in dataset owner to read this document through client APIs.
Treat privileged database access and backups as containing live invites. Cleanup secrets
are never copied here. Deploy the updated Firestore rules before rolling out this client.

With the local Auth and Firestore emulators running, execute the Rules conformance contract:

```bash
npm run test:remote-sync:firebase-rules
```

Then deploy both Rules and indexes to the intended hosted project:

```bash
npx firebase-tools login
npx firebase-tools deploy --only "firestore:rules,firestore:indexes" --project your-project-id
```

Selected-event pulls use the two `document_changes` composite indexes for
`document.scopeKey` and `documentType`, each ordered by cursor. While an index builds,
the client falls back to filtering locally. The same fallback applies above 29 selected
events, reserving one query alternative for shared scout profiles. Event selection only
controls downloads. Membership and revocation rules still govern access.

Upgrade writing clients before the first incremental repair. Older clients that overwrite
cursor metadata will be denied after a repair because they drop its stale-upload guard.

Do not respond to `permission-denied` by making dataset collections public. Confirm the selected
project, enabled Auth provider, signed-in principal, operator ownership, and scout membership.

## 5. Enable proof TTL policies

Join and cleanup admission proofs contain an `expiresAt` Firestore Timestamp. Rules reject a proof
unless it is currently valid and no more than five minutes into the future. Firestore TTL is the
separate asynchronous storage-cleanup mechanism; it never grants authority.

[TTL deletes require billing](https://firebase.google.com/docs/firestore/quotas).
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

1. Open `/remote-sync/manage` and confirm the expected Firebase project and Hosted transport.
2. Sign in with a team-managed Google account. In local development, use an Auth-emulator account.
3. Create a test dataset, sign out, sign back in as the same operator, and reopen it from the owned
   dataset list.
4. Open the scouting app separately, join with the generated artifact, and confirm the scout uses
   an anonymous Firebase session rather than the Manage Sync identity.
5. Follow the [Manage Sync guide](UTILITIES_APP.md) for invites and device access, and
   [download a test backup](BROWSER_RECOVERY.md).

## Troubleshooting

- **Wrong project:** sign out, choose **Change Firebase project**, and paste the Web app settings
  from the project that owns your team space.
- **Google popup fails:** verify Google Auth is enabled, the hosting domain is authorized, and the
  browser permits the popup.
- **No owned datasets appear:** use the same non-anonymous account that created them and verify the
  hosted app points to the same Firebase project.
- **Scout admission fails:** verify Anonymous Auth is enabled, the artifact's credential is active,
  client time is reasonable, and both Auth and Firestore target the same deployment.
- **A hosted build includes test settings:** remove every `VITE_FIREBASE_*_EMULATOR_*` variable from
  that build and rebuild it.
- **A cursor query requests an index:** deploy `firestore.indexes.json` to the same project.
- **Portable snapshots are unavailable:** start the optional loopback process described in the
  [operations guide](OPERATIONS.md). [Browser backup and restore](BROWSER_RECOVERY.md) works without it.
