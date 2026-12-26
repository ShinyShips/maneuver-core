# Share scouting reports with Remote Sync

A **team space** is where your team shares match reports. One lead sets up the space
and shares an invite. Each scout joins once on the device they’ll use at the event.

Open [Maneuver](https://www.frc-maneuver.com/) and choose **Data Actions → Remote Sync**.
If your team hosts its own copy of Maneuver, use the site your lead gave you throughout.

| What do you need to do? | Start here |
| --- | --- |
| I have a QR code, invite file, or invite text. | [Join as a scout](#join-as-a-scout) |
| My device is connected. | [Sync during an event](#sync-during-an-event) |
| I need to invite more scouts. | [Find an existing invite](#find-an-existing-invite) |
| Our team has already set up Firebase. | [Connect Maneuver](#4-connect-maneuver) |
| I’m setting up Remote Sync for our team for the first time. | [Team lead setup](#team-lead-setup) |
| I’m stuck. | [Troubleshooting](#troubleshooting) |

## Join as a scout

Ask your lead for an invite and the name of the event you’re scouting.
You don’t need a Google account or access to Firebase.

1. While online, open **My Device** in the browser you’ll use for scouting.
   If you see **Connected to** with the right team space, [start syncing](#sync-during-an-event).
2. Open the invite your lead shared.
   - **QR code** — Allow camera access and scan the code inside Maneuver.
   - **File** — Choose **Open invite file** and select the file your lead sent.
   - **Text** — Choose **Paste invite instead**, paste the entire invite, and tap **Check invite**.
3. Under **Check your team**, confirm the team space name. If it’s wrong, ask your lead
   for the right invite. Enter a **Device name** your lead will recognize, such as **Red 1 tablet**.
4. Check **Events to sync**. Keep the suggested events or select the ones you need
   and tap **Done**. **All events** includes every event in the space.
5. Tap **Join team space**. When you see **Connected to** followed by your team space,
   tap **Sync now** to get the latest reports.

**If joining would remove work**, choose **Keep my work**. Ask your lead to help
you save any unsent reports before continuing.

## Sync during an event

Keep using the same site, device, and browser. Once you’ve joined, **Data Actions →
Remote Sync** opens **My Device** directly.

- **Before your shift**, check the team space, device name, and events at the top of
  **My Device**. Tap **Sync now** while you have internet access.
- **After each match**, choose **Submit Match Data**. You can keep scouting offline.
  While Maneuver is open and online, it sends your reports and gets your teammates’
  updates by itself. Tap **Sync now** in **My Device** to do it right away.
- **Before handing off the device**, look for **Sync complete** and **0 changes** under
  **Unsent**. If changes are waiting, stay online and retry. Tell your lead if the
  count doesn’t clear.

To see a teammate’s report, sync the device that recorded it first, then sync the
device you’re viewing it on. Open **Strategy → Team Stats** and choose the same event
and team. Pit reports sync too, and robot photos follow shortly after them.

**Recent changes** in **My Device** lists what this device has sent and received, and which
device made each change. Reports are sent as soon as you save them online, so **Unsent**
usually shows **0 changes**.

### Change events

In **My Device**, tap **Sync now** and wait for **0 changes** under **Unsent**.
Open **Events to sync**, select your events, then choose **Done → Save events**.
You can add the next event while keeping the previous one selected.

Removing an event clears its records from this device. Your team keeps shared copies.
If Maneuver warns that you’ll lose unsent work, choose **Keep current events** and
sync before trying again.

## Find an existing invite

1. Open **Manage Sync**. If **My Device** opens first, use its **Manage Sync** shortcut.
2. Sign in with the Google account that created the space. If this browser asks for
   Firebase settings, [connect the same project](#4-connect-maneuver) first.
3. Your team space opens by itself. If you own several, select one under **Your team
   spaces**. Choose **Show invite details**.
4. Show the QR code to scouts or send the invite file or text privately.
   You can reuse the same invite for multiple scouts.

**If you see Get a new invite**, the space has no saved QR code. You can still use
an active invite file you saved earlier.

**If you need a replacement or the invite was shared outside your team**, open the
invite section, check **I understand the old invite will stop working**, and choose
**Make a new invite**. Share the replacement with anyone who still needs to join.
Devices that already joined stay connected. Review them separately if you’re
concerned about who joined.

## Team lead setup

Use a computer with internet access and a Google account your team controls.
Keep Maneuver and the Firebase console open in separate tabs. Firebase stores your
team’s data. You can use the official Maneuver site without hosting a website or
installing software.

Use a dedicated Firebase project for Maneuver. If another lead already set up your
team, ask them which project and account to use before creating anything new.
The screenshots show one team’s practice project. Use your own team’s information.

## 1. Register the team's project

1. Open the [Firebase console](https://console.firebase.google.com/) and sign in with the
   team account. Choose **Create a project**. Give it a recognizable name such as
   **Team 3314 Scouting**. Google Analytics is optional.
2. Write down the **Project ID**. It can have extra letters or numbers after the name.
3. In **Project Overview**, choose **Add app** and select the Web icon (`</>`).
   If the platform icons already appear, choose Web directly. If you already registered
   a Web app for Maneuver, reuse it and skip to the instructions below for finding its settings.
4. Enter **Maneuver** as the nickname. Leave Firebase Hosting unchecked if offered.
   Choose **Register app**.

<details>
<summary>Show where to click Add app and Web</summary>

![Project Overview with Add app highlighted](images/firebase/add-app.png)

![Web icon between Android and Unity](images/firebase/web.png)

</details>

### What to copy from Add Firebase SDK

Leave **Use npm** selected. Maneuver already includes Firebase. In the larger code box,
select just the lines from `const firebaseConfig = {` through the closing `};`.
The copy button can pick up extra code. Skip the install command, imports and
`initializeApp` line. Save your block in a text file for step 4 and choose **Continue to console**.

Your block will look like this. Use the values from your own project.

```js
const firebaseConfig = {
  apiKey: "YOUR_API_KEY",
  authDomain: "your-project-id.firebaseapp.com",
  projectId: "your-project-id",
  storageBucket: "your-project-id.firebasestorage.app",
  messagingSenderId: "YOUR_SENDER_ID",
  appId: "YOUR_APP_ID"
};
```

**Already closed that screen?** Open **Settings → Project settings → General → Your apps**.
Select your Web app and choose **Config** under **SDK setup and configuration**.
Check that `projectId` matches the ID you wrote down. [Firebase Web setup](https://firebase.google.com/docs/web/setup)

## 2. Create the database and allow sign-in

### Create Cloud Firestore

Open **Databases & Storage → Firestore** under **NoSQL** and select **Create database**.
If you already see the **(default)** database, skip to Google sign-in.

<details>
<summary>Show where to find Firestore and Create database</summary>

![Firestore under Databases & Storage](images/firebase/firestore.png)

![Create database on the Cloud Firestore page](images/firebase/create-database.png)

</details>

1. **Select edition** — Choose **Standard edition** and select **Next**.
2. **Database ID & location** — Keep **(default)**. Choose a location near your team.
   The example shows **nam5 (United States)**. You cannot change the location later.
   Select **Next**.
3. **Configure** — Choose **Start in production mode** and select **Next**.
   The initial rules block app access until you publish Maneuver’s rules in step 3.
4. **Scheduled backups (optional)** — Leave **Daily** and **Weekly** unchecked.
   You can select **Create** without upgrading for backups.

<details>
<summary>Show all four database screens</summary>

![Standard edition selected](images/firebase/edition.png)

![Default database ID and permanent location warning](images/firebase/location.png)

![Start in production mode selected](images/firebase/production.png)

![Create highlighted with backups off](images/firebase/backups.png)

</details>

When you see **Your database is ready to go**, skip **Start collection**.
Maneuver creates the collections when you use it.

### Enable Google for team leads

1. Open **Security → Authentication**, then **Get started** if shown.
2. Open **Sign-in method**. If a provider is already listed, select **Add new provider**.
   Choose **Google** under **Additional providers**.
3. Turn on **Enable**. Confirm the **Public-facing name for project** and choose a
   **Support email for project**. The Android fingerprint notice does not apply to
   this Web app. Select **Save** and check that Google says **Enabled**.

<details>
<summary>Show how to find Authentication and enable Google</summary>

![Authentication under Security beside the empty database](images/firebase/security.png)

![Get started on the Authentication page](images/firebase/get-started.png)

![Google under Additional providers](images/firebase/google.png)

![Google enabled with project name and support email fields](images/firebase/google-settings.png)

</details>

### Enable Anonymous for scouts

1. On **Sign-in method**, select **Add new provider → Native providers → Anonymous**.
2. Turn on **Enable**, leave **Enable Auto clean-up** unchecked and select **Save**.
   This lets scouts join with an invite without signing into Google.

<details>
<summary>Show how to add and save Anonymous sign-in</summary>

![Google marked Enabled and Add new provider highlighted](images/firebase/add-provider.png)

![Anonymous under Native providers](images/firebase/anonymous.png)

![Anonymous enabled with Auto clean-up unchecked and Save highlighted](images/firebase/save.png)

</details>

### Authorize the Maneuver site

Open the **Settings** tab inside **Authentication**, next to **Usage**.
Under **Domains**, choose **Authorized domains**. If your hostname is missing,
select **Add domain** and fill in **Domain** using the option that matches your site.

- **Official site** — Enter `www.frc-maneuver.com` including `www`.
- **Team-hosted site** — Enter the hostname shown under **Setting up a new database?**
  in Manage Sync on your team's site.

Leave out the protocol, port and path. Select **Add** and check that the hostname
appears in the list. Repeat for any other trusted site where you use Maneuver.
Keep the original `authDomain` in your Firebase Web app settings.

<details>
<summary>Show where to add your site in Firebase</summary>

![Authentication Settings with Authorized domains and Add domain highlighted](images/firebase/authorized-domains.png)

</details>

<details>
<summary>Optional for self-hosting teams running a local preview</summary>

If you open Maneuver at an address that starts with `http://127.0.0.1`, enter `127.0.0.1`
for that preview. Skip this address when using the official site.

![Local testing example with 127.0.0.1 in the Domain field and Add highlighted](images/firebase/local-domain.png)

</details>

**Check** — Both providers say **Enabled** and your site's hostname is listed.
The team account controls Firebase administration. The Google account that creates a team
space in Manage Sync owns that space. Use that account each time you manage the space.

[Firestore setup](https://firebase.google.com/docs/firestore/quickstart) ·
[Google sign-in](https://firebase.google.com/docs/auth/web/google-signin) ·
[Anonymous sign-in](https://firebase.google.com/docs/auth/web/anonymous-auth)

## 3. Install Maneuver's access rules

The rules decide who can read and change team data. Publishing rules
replaces the database's current rules. For an existing database, have its administrator
review and merge the rules before publishing. Never allow everyone to read and write.

1. In Maneuver, open **Data Actions → Remote Sync → Manage Sync**.
   Expand **Setting up a new database?** and download **firestore.rules**.
   If you see a different project, sign out and choose **Change Firebase project** first.
2. Open the downloaded file in a plain text editor such as Notepad. Copy the entire file.
3. Confirm the project ID in Firebase. Open **Databases & Storage → Firestore → Rules**.
   Check that **(default)** is selected. Replace the starter rules with the copied text.
   When the blue **unpublished changes** bar appears, select **Publish**.
4. Leave automatic indexing enabled.

<details>
<summary>Show where to publish the rules in Firestore</summary>

![Firestore Rules tab with Publish highlighted above the editor before publication](images/firebase/publish-rules.png)

</details>

**Check** — Reopen the [Rules editor](https://firebase.google.com/docs/rules/manage-deploy).
The published rules include `owner_invites`, `join_proofs` and `pit_photos`.

## 4. Connect Maneuver

1. In **Manage Sync**, find **Connect your team’s Firebase project**. If you already
   see the right project ID, go straight to sign-in. If another project is selected,
   sign out and choose **Change Firebase project**.
2. Paste the complete `const firebaseConfig = { ... };` block from
   [step 1](#what-to-copy-from-add-firebase-sdk) into **Firebase Web app settings**.
   Never paste a private key, password, or service account file.
3. Choose **Use this project**. After the page reloads, check that the displayed project
   ID matches Firebase. This browser remembers the project. On a different computer,
   repeat these steps with the same settings.
4. Choose **Sign in with Google** and use the team account. If you already have a
   space, [open it to find your invite](#find-an-existing-invite).

## 5. Create a team space and invite scouts

1. Under **Create a team space**, enter a **Team space name** scouts will recognize,
   such as **Team 3314 · 2026 Season**. Enter your **Team number** and **Season**.
2. Under **Suggested events (optional)**, search for your upcoming event, select it,
   and tap **Done**. Scouts can adjust the selection on their own devices.
3. Choose **Create space and get QR code**. Show the QR code to your scouts or choose
   **Copy invite** or **Download invite** to send it privately. Anyone with a working
   invite can join, so keep it out of public posts and screenshots.
4. Ask each scout to [join on their own device](#join-as-a-scout). If you also scout,
   use **Back to Remote Sync → My Device** and open the same invite. Signing in as
   a lead doesn’t join your device as a scout.
5. In **Manage Sync**, under **Team space status**, choose **Refresh status**
   and check **Joined devices** against the number you expect.

For the next event, [change the events on each device](#change-events). You can keep
the same space and invite. If you used a separate space for practice, share the
competition invite and have scouts sync any outstanding work before switching.

## Manage team data

Sign in to **Manage Sync** with the Google account that created the team space and
open it. You can use **Delete records or disconnect devices** right away.
To remove a duplicate or incorrect report, choose **Browse records**. Filter by record
type or search by team number, event, match or scout. Check the event and time to
distinguish similar reports. Select the records you want to remove and review **Selected for
deletion**. Enter a reason, confirm the warning and choose **Delete shared records**.
Large selections are deleted in groups of five. If deletion stops, completed groups stay deleted.
Review the remaining selection on this screen and confirm again to retry.
Each device removes those records the next time it syncs. If a match needs to be scouted again,
have the scout tap **Sync now** first.

### Back up and restore

In **Backup & Restore**, choose **Download backup** before deleting records and at the end of each
day. Keep the file private. To undo a mistake, [restore the space from that
file](BROWSER_RECOVERY.md#restore-a-space).

### Scouting on the owner’s device

If you joined this space as a scout in the same browser, look for **This device**.
You can leave it in **Scouting only** and use your owner account in **Manage Sync**.
If you give the scout permission to manage data, anyone using that browser keeps
that access after you sign out as owner, until it expires or you remove it.

Before disconnecting your own scout, send any outstanding reports with **Sync now**.
You’ll need an invite to rejoin as a scout. You’ll still own the team space.

### Let a trusted teammate manage data

1. Ask them to open **My Device → Show device ID** on a device that has joined.
2. In **Manage Sync → Device permissions**, choose **Device to manage** or tap a
   name under **Scouting only** or **Can manage data**. Check the full ID on the
   device card. Choose **Refresh status** if the device just joined.
3. Choose **Allow managing data**, select how long access should last and choose
   **Confirm access**. This gives the device permission to delete shared records,
   disconnect devices, download backups and review restore conflicts.
4. Ask your teammate to tap **Sync now** on **My Device**, then open **Delete
   records or disconnect devices**. They can keep using their usual scout sign-in.

Choose **Remove permission** to end access early. The device can still scout and
sync. To stop it syncing too, use **Disconnect one device**. Signing out of Manage
Sync leaves device permissions in place.

## Troubleshooting

### Why are delete and disconnect controls locked?

If you own the space, check your Google account and [publish the latest Firestore
rules](#3-install-maneuvers-access-rules), then refresh the page. If you’re using
a scout device, tap **Sync now** and ask the owner to check your device ID and
whether your access has expired.

Only the owner can use **Disconnect everyone**. It invalidates old invites and requires
every scout to rejoin.

### Other common issues

| What happened? | What to do |
| --- | --- |
| The camera won’t open. | Allow camera access for the Maneuver site, or ask the lead for the invite file or text. |
| Maneuver can’t read my invite. | Paste the full text or scan again. Ask your lead for the current invite if the old one was replaced. |
| A match is missing. | Check the team space and event on both devices. Sync the sending device, then the receiving device. Check the event and team filters in **Team Stats**. |
| Google sign-in won’t open. | Allow pop-ups for your Maneuver site and try again. |
| Sign-in says the domain is unauthorized. | [Add the exact site name in Firebase](#authorize-the-maneuver-site), including `www` if shown. |
| A scout sees **Offline edits saved on this device**. | The team deleted or restored that record before the edit was sent. Keep the browser’s data, then have the owner choose **Check pending edits** under **Backup & Restore**. |
| I can’t find my team space. | Check the project ID and the Google account that created the space before creating another one. |
| Firebase says permission denied. | Ask the lead to check the project ID, both sign-in providers, the **(default)** database, and the [published rules](#3-install-maneuvers-access-rules). |

For help with [device access and recovery](OPERATIONS.md), contact your team lead.
The person responsible for Firebase can review [who can create spaces](FIREBASE_SETUP.md#1-create-the-team-firebase-project)
and [cleanup of expired access records](FIREBASE_SETUP.md#5-enable-proof-ttl-policies)
before the first event. Review billing with your team before enabling automatic cleanup.
