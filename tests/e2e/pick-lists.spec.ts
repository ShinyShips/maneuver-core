import { expect, test, type Page } from '@playwright/test';

const EVENT = '2027test';
const list = (teams: number[], rest: object = {}) => ({
  id: 'main',
  name: 'Primary Pick List',
  role: null,
  teams,
  ...rest,
});

/** Opens Pick Lists on a device with these teams at its event, and maybe a record already. */
async function open(page: Page, teams: number[], record?: object, tab = 'Alliances') {
  await page.goto('/');
  await page.evaluate(
    ({ event, teams, record }) => {
      localStorage.setItem('eventKey', event);
      localStorage.setItem('myTeamNumber', String(teams[2]));
      localStorage.setItem(`tba_event_teams_${event}`, JSON.stringify({ teamNumbers: teams }));
      if (record) {
        const lists = { record: { eventKey: event, ...record }, history: [] };
        localStorage.setItem('pickLists', JSON.stringify(lists));
      }
    },
    { event: EVENT, teams, record }
  );
  await page.goto('/pick-list');
  await page.getByRole('tab', { name: tab }).click();
}

const spot = (page: Page, alliance: number, pick: string, team: number | 'open') =>
  page.getByRole('button', { name: `Alliance ${alliance}, ${pick}: ${team}`, exact: true });

/** For a button that may have just moved under the finger. */
async function tap(page: Page, name: string) {
  // The page takes a faster tap for an accidental double tap, and ignores it.
  await page.waitForTimeout(500);
  await page.getByRole('button', { name, exact: true }).click({ timeout: 5000 });
}

/** The + beside a team, checking which spot it says it will fill. */
const add = (page: Page, team: number, alliance: number, pick: string) =>
  tap(page, `Add team ${team} to Alliance ${alliance}, ${pick}`);

const alliances = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('pickLists')!).record.selection.alliances);

test.describe('pick lists', () => {
  for (const [width, height] of [
    [375, 812],
    [1180, 820],
    [1440, 900],
  ] as const) {
    for (const digits of [1, 5]) {
      test(`shows every alliance beside the teams at ${width} x ${height} with ${digits}-digit teams`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height });
        // There are only nine 1-digit teams, so the rest have two.
        const number = (index: number) => (digits === 5 ? 20_000 + index * 37 : index + 1);
        const teams = Array.from({ length: 40 }, (_, index) => number(index));
        const taken = Array.from({ length: 8 }, (_, index) => [
          teams[index],
          teams[index + 8],
          index > 3 ? teams[index + 16] : null,
          null,
        ]);
        await open(page, teams, {
          lists: [list(teams.slice(20, 30))],
          selection: {
            alliances: taken,
            turn: { round: 2, alliance: 4 },
            hasThirdRound: false,
            declined: [],
            latestPick: null,
          },
        });
        await expect(spot(page, 8, 'Pick 2', teams[23]!)).toBeInViewport({ ratio: 1 });

        const layout = await page.evaluate(() => {
          const visible = [...document.querySelectorAll('nav')]
            .map(nav => nav.closest('.fixed')?.getBoundingClientRect())
            .filter(box => box && box.height > 0 && box.top > innerHeight / 2);
          const floor = Math.min(innerHeight, ...visible.map(box => box!.top));
          const boxes = (selector: string) =>
            [...document.querySelectorAll(selector)].map(node => node.getBoundingClientRect());
          const inset = document.querySelector('[data-slot=sidebar-inset]')!;
          return {
            rows: boxes('[role=table][aria-label=Alliances] [role=row]').filter(
              box => box.top >= 0 && box.bottom <= floor
            ).length,
            teams: boxes('section[aria-label="Available Teams"] li').filter(
              box => box.top >= 0 && box.bottom <= floor
            ).length,
            isSideways:
              document.scrollingElement!.scrollWidth > innerWidth ||
              inset.scrollWidth > inset.clientWidth,
            cutOff: [...document.querySelectorAll('[role=table][aria-label=Alliances] button')]
              .filter(button => button.scrollWidth > button.clientWidth + 1)
              .map(button => button.textContent),
          };
        });
        // The first row has the headings.
        expect(layout).toMatchObject({ rows: 9, isSideways: false, cutOff: [] });
        expect(layout.teams).toBeGreaterThanOrEqual(5);
      });
    }
  }

  test('follows a whole selection, through a reload and without internet', async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 375, height: 812 });
    await open(
      page,
      Array.from({ length: 34 }, (_, index) => 101 + index)
    );

    await add(page, 101, 1, 'Captain');
    await add(page, 111, 1, 'Pick 1');
    await add(page, 102, 2, 'Captain');
    // 112 says no.
    await add(page, 112, 2, 'Pick 1');
    await page.getByRole('button', { name: /^Declined/ }).click();
    await add(page, 113, 2, 'Pick 1');
    await add(page, 103, 3, 'Captain');
    await add(page, 114, 3, 'Pick 1');
    await add(page, 104, 4, 'Captain');

    // The next two captains are known, and alliance 4 picks the first of them.
    await spot(page, 5, 'Captain', 'open').click();
    await add(page, 105, 5, 'Captain');
    await spot(page, 6, 'Captain', 'open').click();
    await add(page, 106, 6, 'Captain');
    await spot(page, 5, 'Captain', 105).click();
    await tap(page, 'Alliance 4 picks captain 105');
    await expect(spot(page, 5, 'Captain', 106)).toBeVisible();
    await add(page, 115, 5, 'Pick 1');

    // Alliance 6 runs out of time, so 7 and 8 go first.
    await add(page, 107, 6, 'Captain');
    await spot(page, 7, 'Captain', 'open').click();
    await add(page, 108, 7, 'Captain');
    await spot(page, 7, 'Pick 1', 'open').click();
    await add(page, 116, 7, 'Pick 1');
    await add(page, 109, 8, 'Captain');
    await add(page, 117, 8, 'Pick 1');
    await add(page, 118, 6, 'Pick 1');

    // Round 2 goes back up the table.
    await add(page, 119, 8, 'Pick 2');
    await add(page, 120, 7, 'Pick 2');
    await add(page, 121, 6, 'Pick 2');
    await add(page, 122, 5, 'Pick 2');

    await page.reload();
    await page.getByRole('tab', { name: 'Alliances' }).click();
    await expect(spot(page, 5, 'Pick 2', 122)).toBeVisible();
    await page.context().setOffline(true);
    await page.getByRole('button', { name: /^Undo\s*122 to 5/ }).click();
    await add(page, 123, 5, 'Pick 2');

    // 8 really picked 130, which doesn't change whose turn it is.
    await spot(page, 8, 'Pick 2', 119).click();
    await tap(page, 'Change this pick');
    await add(page, 130, 8, 'Pick 2');
    await add(page, 124, 4, 'Pick 2');
    await add(page, 125, 3, 'Pick 2');
    await add(page, 126, 2, 'Pick 2');
    await add(page, 127, 1, 'Pick 2');

    await expect(page.getByText('All picks made')).toBeVisible();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    expect(await alliances(page)).toEqual([
      [101, 111, 127, null],
      [102, 113, 126, null],
      [103, 114, 125, null],
      [104, 105, 124, null],
      [106, 115, 123, null],
      [107, 118, 121, null],
      [108, 116, 120, null],
      [109, 117, 130, null],
    ]);
  });

  test('puts a list in order with only a keyboard', async ({ page }) => {
    await open(page, [1, 2, 3], { lists: [list([1, 2, 3])] }, 'Pick Lists');
    await page.getByRole('button', { name: 'Move team 1, 1st of 3' }).focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('button', { name: 'Move team 1, 3rd of 3' })).toBeFocused();
    await page.reload();
    await page.getByRole('tab', { name: 'Pick Lists' }).click();
    await expect(page.getByRole('button', { name: 'Move team 2, 1st of 3' })).toBeVisible();
  });

  test('sends lists to another device as a file, and adds nothing twice', async ({
    page,
    browser,
  }) => {
    const lists = [list([3, 1]), list([2], { id: 'd', name: 'Defense', role: 'defense' })];
    await open(page, [1, 2, 3], { lists, notes: { 2: 'Tippy' }, doNotPick: [1] }, 'Pick Lists');
    await page.getByRole('button', { name: 'List options' }).click();
    await page.getByRole('button', { name: 'Share as file' }).click();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download Pick Lists as JSON' }).click();
    const file = await (await download).path();

    const context = await browser.newContext();
    const other = await context.newPage();
    await other.goto(new URL('/json-transfer', page.url()).href);
    await other.getByRole('button', { name: 'Upload JSON Data' }).click();
    for (const message of [/^Added Primary Pick List, Defense/, /^You already have/]) {
      await other.locator('#jsonFileInput').setInputFiles({
        name: 'lists.json',
        mimeType: 'application/json',
        buffer: await import('node:fs/promises').then(({ readFile }) => readFile(file)),
      });
      await other.getByRole('button', { name: 'Add Pick Lists' }).click();
      await expect(other.getByText(message)).toBeVisible();
    }
    const saved = await other.evaluate(() => JSON.parse(localStorage.getItem('pickLists')!).record);
    expect(saved).toMatchObject({
      eventKey: EVENT,
      lists: [
        { name: 'Primary Pick List', role: null, teams: [3, 1] },
        { name: 'Defense', role: 'defense', teams: [2] },
      ],
      notes: { 2: 'Tippy' },
      doNotPick: [1],
    });
    await context.close();
  });
});
