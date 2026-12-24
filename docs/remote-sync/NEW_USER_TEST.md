# Remote Sync emulator walkthrough

For the current shared app with your own Firebase project, use the
[team Firebase walkthrough](TEAM_FIREBASE_WALKTHROUGH.md). The steps below are for
the development emulator only. Use the URL printed by your Vite development server.

Use this checklist on the local demo. Allow about 15 minutes. The goal is to see the same
invite on two devices and prove that data reaches another scout.

## Set up two independent browsers

- **A** — Open a fresh Chrome profile. Use this for the team lead and Scout A.
- **B** — Use Edge or a separate browser profile for Scout B. Two tabs in one profile
  share data and can give a false pass.
- Keep both browsers on the computer running the demo. The address `127.0.0.1` on a phone
  points to the phone itself. To check the phone layout, use the browser's device toolbar.
- Use fictional data. If you see a warning about removing existing work, choose **Keep my
  work** and switch to a fresh profile.

For a usability test, give the student only the goal of each section. Keep the steps as
the observer's answer key. Record where they hesitate, ask for help, or choose the wrong action.

## 1. Create a space and invite scouts

1. In A, open [Manage Sync](http://127.0.0.1:4173/remote-sync/manage). Check for **You’re in test mode**.
2. Enter a unique made-up email and a test password of at least six characters. Choose
   **Create test account**. Keep the login for step 2.
3. Name the space **Mustangs Practice**. Use team **3314** and season **2026**.
4. Open **Suggested events**. Search for **Rocket City Regional** and select it. Then
   search for **New York Tech Valley Regional**, select it, and tap **Done**.
5. Choose **Create space and get QR code**. Use **Copy invite** or **Download invite**.

**Pass** — The space name and QR appear. Both event names are selected. No event codes
were required. Keep the invite private.

## 2. Find the same invite again

1. In B, open [Manage Sync](http://127.0.0.1:4173/remote-sync/manage). Enter the same login and
   choose **Sign in to test account**.
2. **Mustangs Practice** opens by itself. If this account owns other spaces, select it under
   **Your team spaces**. Choose **Show invite details**.
3. Compare the QR codes and invite text in A and B. Refresh B and check that the space opens again.
4. Sign out of Manage Sync in B. Keep A signed in.

**Pass** — Both browsers show the same invite, including after a refresh. Nobody needs
to make a new invite. A space created before saved invites were supported may lack a
retrievable QR code. Use a new practice space for this test.

## 3. Join both scouts

1. In A, open [Remote Sync](http://127.0.0.1:4173/remote-sync) in another tab. Choose
   **Paste invite instead**, paste the invite, and choose **Check invite**.
2. Confirm the space and both event names. Set **Device name** to **Scout A**.
3. Choose **Join team space** and then **Sync now**.
4. Repeat in B as **Scout B**. Try **Open invite file** with the downloaded invite if
   you want to test a second join method. Scouts don't need the owner's login.
5. In A, go back to Manage Sync and choose **Refresh status**.

**Pass** — Both scouts see **Connected to Mustangs Practice**. Manage Sync shows **2 joined
devices** in this fresh space.

## 4. Prove that a scout profile transfers

1. On A, open the sidebar, select **Select Scout → Add New Scout**, enter **Riley Test**,
   and choose **Add**. Close the sidebar.
2. Choose **Sync now** in A. Wait for **0 unsent changes**. Then choose **Sync now** in B.
3. In B, open the [Scout Management Dashboard](http://127.0.0.1:4173/scout-management).

**Pass** — **Riley Test** appears on B's leaderboard without being entered there. The
sidebar scout list is local. The dashboard is the receiving check. A manual sync can report
zero changes when automatic sync already transferred the profile.

## 5. Prove that an offline match reaches the team

1. In A, open [Game Start](http://127.0.0.1:4173/game-start). Select **Riley Test** if
   needed. Choose **Rocket City Regional**, qualification match **1**, **Red Alliance**,
   and a team such as **3314** using the custom team field.
2. With the app loaded, set A's browser developer tools **Network** to **Offline**. Keep
   the tab open. Choose **Start Scouting**, complete the match screens, and select
   **Submit Match Data**.
3. Check for a saved report or unsent change in A. In B, sync and confirm this new match
   has not appeared yet.
4. Restore A's network to **No throttling**. Keep the app open. Check **Remote sync**,
   using **Sync now** if needed. Once A has no unsent changes, sync B.
5. In B, open [Team Stats](http://127.0.0.1:4173/team-stats), select the team and event,
   and check for match 1. Sync once more and check for duplicates.

**Pass** — The match survives the outage and appears exactly once on B. A rising shared
record count alone does not prove that B received it. Pit Scouting currently saves locally,
so a pit report cannot substitute for this test.

## 6. Check the event picker and safety controls

- In B, open **Events to sync**, remove **New York Tech Valley Regional**, choose **Done**
  and **Save events**. Refresh. Only Rocket City should remain. Use **All events → Done →
  Save events** to widen the selection. Keep any unsent work if a warning appears.
- Tap **Disconnect → Cancel**. The scout should remain connected.
- At 320 and 390 pixels wide, check that the invite text scrolls inside its box and the
  event picker, review, and join controls fit without sideways page scrolling.
- Optional, on a disposable practice space only, explicitly replace the invite in Manage Sync.
  Both existing scouts should stay connected. In a third fresh browser profile, check that
  the old invite fails when you try to join and the replacement succeeds. Checking the
  invite alone only previews it.

## Record the result

For each section, note **passed unaided**, **passed with help**, or **failed**. Record the
first confusing label and what the tester expected to happen. Leave private invite text,
QR codes, and passwords out of notes and screenshots.
