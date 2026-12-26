# Manual two-device test

Use this to check Remote sync by hand after a change to joining, syncing or Manage Sync. It uses the
local emulators and made-up data, and takes about 15 minutes. To use Remote sync with a real team, follow
the [team walkthrough](TEAM_FIREBASE_WALKTHROUGH.md) instead.

## Before you start

1. [Start the emulators and the dev server](DEVELOPMENT.md#run-it-locally). The links below assume the
   default address, `http://localhost:5173`.
2. Open two separate browsers or browser profiles on that computer. Two tabs in one profile share data, so
   the test could pass by mistake.
   - **Browser A** is the team lead and Scout A.
   - **Browser B** is Scout B.

If you see a warning about removing existing work, choose **Keep my work** and use a fresh profile.

## 1. Create a space

1. In A, open [Manage Sync](http://localhost:5173/remote-sync/manage) and check that it says you're in
   test mode.
2. Enter a made-up email and a password of at least six characters. Choose **Create test account**.
3. Name the space **Practice Space**. Under **Suggested events**, select **Rocket City Regional** and
   **New York Tech Valley Regional**, then choose **Done**.
4. Choose **Create space and get QR code**, then **Copy invite** or **Download invite**.

**Pass:** the space name and QR code appear, with both events selected.

## 2. Find the invite again

1. In B, open Manage Sync, enter the same login and choose **Sign in to test account**.
2. The space opens by itself. Choose **Show invite details** and compare the invite with A's.
3. Refresh B and check the invite again. Then sign out of Manage Sync in B.

**Pass:** both browsers show the same invite, including after the refresh.

## 3. Join both scouts

1. In A, open [Remote Sync](http://localhost:5173/remote-sync) in another tab. Choose **Paste invite
   instead**, paste the invite and choose **Check invite**.
2. Check the space and events, set **Device name** to **Scout A** and choose **Join team space**.
3. Do the same in B as **Scout B**. Use **Open invite file** if you want to test that path too.
4. In A, go back to Manage Sync and choose **Refresh status**.

**Pass:** both scouts say **Connected to Practice Space**, and Manage Sync shows two joined devices.

## 4. Sync a scout profile

1. In A, open the sidebar, choose **Select Scout → Add New Scout** and add **Riley Test**.
2. Choose **Sync now** in A, wait for **0 changes** under **Unsent**, then choose **Sync now** in B.
3. In B, open [Scout Management](http://localhost:5173/scout-management).

**Pass:** Riley Test is on B's leaderboard. The sidebar's scout list is local to each device, so don't
check there. **Sync now** may report no changes if automatic sync got there first.

## 5. Sync a match scouted offline

1. In A, open [Game Start](http://localhost:5173/game-start). Choose Riley Test, **Rocket City Regional**,
   qualification match 1, the red alliance and any team number.
2. In A's developer tools, set **Network** to **Offline** and keep the tab open. Scout the match and
   choose **Submit Match Data**.
3. Sync B and check that the match isn't there yet.
4. Set A's network back to normal. Choose **Sync now** in A until nothing is unsent, then in B.
5. In B, open [Team Stats](http://localhost:5173/team-stats) and select the team and event. Sync once more.

**Pass:** match 1 appears in B exactly once.

6. In A, open **Pit Scouting**, fill in a team, add a photo and submit. Choose **Sync now** in A, wait a
   few seconds, then choose it in B.
7. In B, open **Pit Scouting**, enter the same team and event, and load the existing report. If the photo
   is missing, sync B once more.

**Pass:** B shows A's answers and photo. In **My Device**, **Recent changes** says the report was sent in A
and names A's device in B.

## 6. Check events, disconnecting and small screens

- In B, open **Events to sync**, remove one event and choose **Done → Save events**. Refresh and check that
  the change was kept. Then choose **All events** and save again.
- Choose **Disconnect → Cancel**. The scout should stay connected.
- At 320 and 390 pixels wide, check that the invite text, event picker and join controls fit without
  sideways scrolling.
- In Manage Sync, make a new invite. Both scouts should stay connected. In a third browser profile, the
  old invite should fail when you choose **Join team space**, and the new one should work.
