# Firebase setup reference

This is the technical reference for people who host their own copy of Maneuver, deploy rules from the
command line or manage a team's Firebase project. To set up a team with screenshots, follow the
[team lead walkthrough](TEAM_FIREBASE_WALKTHROUGH.md#team-lead-setup) instead.

Each team connects its own Firebase project to the same Maneuver site. You do not need to
build the app, run a server, or change the site's environment variables. Your team controls
its data, sign-in settings, and Firebase billing.

## Who signs in, and how

[`firestore.rules`](../../firestore.rules) are the rules to use in production. They recognize two kinds of
user:

| User | Firebase sign-in | Can do |
| --- | --- | --- |
| Lead in Manage Sync | Google | Create team spaces and manage the ones they own |
| Scouting device | Anonymous | Join with an invite, then read and write that space's records |

The two views keep separate sign-ins in the same browser, so signing in to Manage Sync gives the scouting
app no extra access. Invites never contain the lead's identity.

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

The Firebase Web settings only identify a project, so they aren't secret. Invites are. Never commit or
publish one.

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

On another browser, paste the same settings and use the same Google account to open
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
[`firestore.indexes.json`](../../firestore.indexes.json). When either file changes, deploy it before you
publish the app build that depends on it.

The rules give access only to the space's owner, to devices that have joined, and to devices proving that
they hold a valid invite. Firebase custom claims grant nothing.

The current invite is stored in `datasets/{datasetId}/owner_invites/current` so the owner can show it
again, and only the owner can read it through the app. Anyone with administrator access to the Firebase
project, or a Firestore export of it, can read it too. Other credential records store only hashes.

With the local Auth and Firestore emulators running, test the rules:

```bash
npm run test:remote-sync:firebase-rules
```

Then deploy both Rules and indexes to the intended hosted project:

```bash
npx firebase-tools login
npx firebase-tools deploy --only "firestore:rules,firestore:indexes" --project your-project-id
```

The indexes let a device download only the events it selected. Without them, or while they build, sync
still works but each device downloads every change and filters it locally, which uses more of the read
quota. Devices that select more than 29 events always work this way, because of a Firestore query limit.

If you see `permission-denied`, never fix it by making collections public. Check the project, the enabled
sign-in providers, which account is signed in, who owns the space and whether the device is still joined.

## 5. Enable proof TTL policies

This step is optional. When a device joins, it writes a short-lived record, called a proof, showing that
it has the invite. The rules stop accepting a proof within five minutes. Firestore's time-to-live (TTL)
feature deletes the expired ones for you.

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

## 6. Check the setup

1. Open `/remote-sync/manage`. Check the Firebase project and that **Connection type** says **Hosted**.
2. Sign in with a team-managed Google account. In local development, use an emulator account.
3. Create a test space, sign out and sign back in. Check that the space opens or appears under **Your
   team spaces**.
4. In another browser, join with the invite. In the Firebase console, check that **Authentication → Users**
   lists the scout as anonymous.
5. Follow the [Manage Sync guide](UTILITIES_APP.md) for invites and device access, and
   [download a test backup](BROWSER_RECOVERY.md).

## Troubleshooting

- **Wrong project:** sign out, choose **Change Firebase project**, and paste the Web app settings
  from the project that owns your team space.
- **Google popup fails:** verify Google Auth is enabled, the hosting domain is authorized, and the
  browser permits the popup.
- **No team spaces appear:** use the Google account that created them, and check that the app points to
  the same Firebase project.
- **A scout can't join:** check that Anonymous sign-in is enabled, the invite hasn't been replaced and the
  device's clock is correct.
- **A hosted build includes test settings:** remove every `VITE_FIREBASE_*_EMULATOR_*` variable from
  that build and rebuild it.
- **An error asks for an index:** deploy `firestore.indexes.json` to the same project.
