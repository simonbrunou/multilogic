import { expect, test, type Page } from '@playwright/test';
import { board, date, nearlyFinished, original, wins } from './session-fixtures';

test.use({ serviceWorkers: 'block' });

const slot = 'daily:sudoku:' + date;
const url = '/daily/sudoku#sudoku:' + date;

async function resumeDaily(page: Page) {
  await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
  await nearlyFinished(page, slot, 'daily', 0);
  await page.goto(url);
}

async function holdSave(page: Page) {
  return page.evaluateHandle(() => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const acquired = new Promise<void>(ready => {
      void navigator.locks.request('ml:save', () => { ready(); return gate; });
    });
    return { acquired, release };
  });
}

async function shareWinningTime(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (text: string) => { document.body.dataset.shared = text; } }
    });
  });
  await page.locator('.solved button').click();
  return page.locator('body').getAttribute('data-shared');
}

for (const order of ['before', 'after']) {
  test('a win queued ' + order + ' the other tab sees a move uses one time for stats, Share and reload', async ({ context, page }) => {
    await resumeDaily(page);
    const cell = page.locator('[data-cell="0"]');
    await expect(cell).toBeVisible();
    await page.clock.setFixedTime(new Date(date + 'T12:00:30Z'));
    await expect(page.getByRole('timer')).toContainText('0:30');
    const editor = await context.newPage();
    await editor.goto(url);
    await editor.locator('[data-cell="0"]').click();
    await expect(editor.getByRole('timer')).toContainText('0:00');

    const first = await holdSave(page);
    await first.evaluate(lock => lock.acquired);
    await editor.keyboard.press('1');
    // Let the first move through, but keep the win and any clock write queued.
    const second = await holdSave(page);
    if (order === 'before') await editor.keyboard.press(original.solution[0]);
    await first.evaluate(lock => lock.release());
    await second.evaluate(lock => lock.acquired);
    await expect(cell).toHaveText('1');
    await expect(page.getByRole('timer')).toContainText('0:30');
    if (order === 'after') await editor.keyboard.press(original.solution[0]);
    expect((await board(page, slot)).solved).toBe(false);
    await second.evaluate(lock => lock.release());

    const banner = editor.locator('.solved .time');
    await expect(banner).toBeVisible();
    expect((await board(page, slot)).elapsedMs).toBe(30000);
    const stats = await editor.evaluate(() => JSON.parse(localStorage.getItem('ml:stats')!)['sudoku:daily']);
    expect(stats).toEqual({ solved: 1, totalMs: 30000, bestMs: 30000 });
    expect(await banner.innerText()).toContain('0:30');
    expect(await shareWinningTime(editor)).toContain(' · 0:30 · ');
    await editor.reload();
    await expect(banner).toContainText('0:30');
  });
}

for (const action of ['win', 'undo']) {
  test('a longer time saved during a queued ' + action + ' reaches the editor before reload', async ({ context, page }) => {
    await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
    await nearlyFinished(page, slot, 'daily', 0);
    const editor = await context.newPage();
    await editor.goto(url);
    const cell = editor.locator('[data-cell="0"]');
    await cell.click();
    await editor.keyboard.press('1');
    await expect.poll(async () => (await board(page, slot)).cells[0]).toBe(1);

    const lock = await holdSave(page);
    await lock.evaluate(state => state.acquired);
    if (action === 'win') await editor.keyboard.press(original.solution[0]);
    else await editor.getByRole('button', { name: 'Undo' }).click();
    // Complete a clock-only update while the editor's next write is pending.
    await page.evaluate(key => {
      const current = JSON.parse(localStorage.getItem(key)!);
      current.data.elapsedMs = 45000;
      localStorage.setItem(key, JSON.stringify(current));
    }, 'ml:game:' + slot);
    await lock.evaluate(state => state.release());
    await editor.evaluate(() => navigator.locks.request('ml:save', () => {}));
    const saved = await board(page, slot);
    expect(saved.cells[0]).toBe(action === 'win' ? Number(original.solution[0]) : 0);
    expect(saved.elapsedMs).toBe(45000);
    expect(await editor.getByRole('timer').innerText()).toContain('0:45');
    if (action === 'win') {
      expect(await shareWinningTime(editor)).toContain(' · 0:45 · ');
      await editor.clock.setFixedTime(new Date(date + 'T12:01:00Z'));
      await editor.reload();
      await expect(editor.locator('.solved .time')).toContainText('0:45');
    } else {
      await editor.getByRole('button', { name: 'Redo' }).click();
      await expect(cell).toHaveText('1');
    }
  });
}

test('a later finish in a second tab shows and shares the recorded win', async ({ context, page }) => {
  await resumeDaily(page);
  await page.locator('[data-cell="0"]').click();
  const second = await context.newPage();
  await second.goto(url);
  await second.locator('[data-cell="0"]').click();
  await page.clock.setFixedTime(new Date(date + 'T12:00:30Z'));
  await expect(page.getByRole('timer')).toContainText('0:30');
  await page.keyboard.press(original.solution[0]);
  await expect(page.locator('.solved .time')).toContainText('0:30');
  const firstShare = await shareWinningTime(page);
  await second.getByRole('button', { name: 'Hint' }).click();
  await second.clock.setFixedTime(new Date(date + 'T12:00:50Z'));
  await expect(second.getByRole('timer')).toContainText('0:50');
  await second.keyboard.press(original.solution[0]);
  await expect(second.locator('.solved .time')).toBeVisible();
  expect(firstShare).toContain(' · 0:30 · ');
  expect(await shareWinningTime(second)).toBe(firstShare);
  await expect(second.locator('.solved .time')).toContainText('0:30');
  expect((await board(page, slot)).elapsedMs).toBe(30000);
  expect(await wins(page, 'daily')).toBe(1);
});

test('a single move uses the oldest open timer for this slot, even without a prior edit', async ({ context, page }) => {
  await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
  await nearlyFinished(page, 'play:sudoku', 'hard', 0);
  await nearlyFinished(page, slot, 'daily', 0);
  await page.goto('/play/sudoku');
  await expect(page.getByRole('grid')).toBeVisible();
  for (const seconds of ['15', '30']) {
    await page.clock.setFixedTime(new Date(date + 'T12:00:' + seconds + 'Z'));
    const peer = await context.newPage();
    await peer.goto(url);
    await expect(peer.getByRole('grid')).toBeVisible();
  }
  await page.clock.setFixedTime(new Date(date + 'T12:01:00Z'));
  await expect(page.getByRole('timer')).toContainText('1:00');
  const winner = await context.newPage();
  await winner.goto(url);
  await winner.locator('[data-cell="0"]').click();
  await winner.keyboard.press(original.solution[0]);
  await expect(winner.locator('.solved .time')).toBeVisible();
  expect((await board(page, slot)).elapsedMs).toBe(45000);
  expect(await shareWinningTime(winner)).toContain(' · 0:45 · ');
  expect(await wins(page, 'daily')).toBe(1);
  expect(await wins(page, 'hard')).toBe(0);
});

for (const replacement of ['instance', 'difficulty']) {
  test('a different ' + replacement + ' in the same slot starts with its own timer', async ({ context, page }) => {
    const freeSlot = 'play:sudoku';
    await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
    await nearlyFinished(page, freeSlot, 'hard', 0);
    await page.goto('/play/sudoku');
    await expect(page.getByRole('grid')).toBeVisible();
    await page.clock.setFixedTime(new Date(date + 'T12:00:30Z'));
    await expect(page.getByRole('timer')).toContainText('0:30');

    const other = await context.newPage();
    await other.goto('/');
    const game = await board(page, freeSlot);
    if (replacement === 'instance') game.instance = '0' + game.solution[1] + game.instance.slice(2);
    else game.difficulty = 'easy';
    await other.evaluate(data => {
      localStorage.setItem('ml:game:play:sudoku', JSON.stringify({ version: 3, data }));
    }, game);
    await other.goto('/play/sudoku');
    await other.locator('[data-cell="0"]').click();
    await other.keyboard.press(original.solution[0]);
    await expect(other.locator('.solved .time')).toContainText('0:00');
    expect((await board(other, freeSlot)).elapsedMs).toBe(0);
    expect(await wins(other, game.difficulty)).toBe(1);
    await expect(page.getByRole('timer')).toContainText('0:30');
  });
}

test('time on the daily list does not count towards a later win', async ({ context, page }) => {
  await resumeDaily(page);
  await expect(page.getByRole('grid')).toBeVisible();
  await page.clock.setFixedTime(new Date(date + 'T12:00:30Z'));
  await expect(page.getByRole('timer')).toContainText('0:30');
  expect((await board(page, slot)).elapsedMs).toBe(0);
  await page.locator('header a[href="/daily"]').click();
  await expect(page).toHaveURL('/daily');
  await expect.poll(async () => (await board(page, slot)).elapsedMs).toBe(30000);

  await page.clock.setFixedTime(new Date(date + 'T12:01:30Z'));
  const other = await context.newPage();
  await other.goto(url);
  await other.locator('[data-cell="0"]').click();
  await other.keyboard.press(original.solution[0]);
  await expect(other.locator('.solved .time')).toContainText('0:30');
  expect((await board(page, slot)).elapsedMs).toBe(30000);
});

test('a denied lock query still allows a saved move and a clock correction', async ({ context, page }) => {
  await context.addInitScript(() => {
    navigator.locks.query = async () => { throw new DOMException('Denied', 'SecurityError'); };
  });
  await resumeDaily(page);
  await expect(page.getByRole('grid')).toBeVisible();
  await page.clock.setFixedTime(new Date(date + 'T12:00:30Z'));
  await expect(page.getByRole('timer')).toContainText('0:30');
  const other = await context.newPage();
  await other.goto(url);
  await other.locator('[data-cell="0"]').click();
  await other.keyboard.press('1');
  await expect(page.locator('[data-cell="0"]')).toHaveText('1');
  await expect(other.getByRole('timer')).toContainText('0:30');
  expect((await board(page, slot)).elapsedMs).toBe(30000);
  await other.keyboard.press(original.solution[0]);
  await expect(other.locator('.solved .time')).toContainText('0:30');
  expect(await wins(page, 'daily')).toBe(1);
});

test('a clock moving backwards keeps the displayed time for a win in another tab', async ({ context, page }) => {
  await resumeDaily(page);
  await expect(page.getByRole('grid')).toBeVisible();
  await page.clock.setFixedTime(new Date(date + 'T12:00:30Z'));
  await expect(page.getByRole('timer')).toContainText('0:30');
  expect((await board(page, slot)).elapsedMs).toBe(0);
  await page.clock.setFixedTime(new Date(date + 'T12:00:10Z'));
  await expect.poll(async () => (await board(page, slot)).elapsedMs).toBe(30000);
  const other = await context.newPage();
  await other.goto(url);
  await other.locator('[data-cell="0"]').click();
  await other.keyboard.press(original.solution[0]);
  await expect(other.locator('.solved .time')).toContainText('0:30');
  const stats = await other.evaluate(() => JSON.parse(localStorage.getItem('ml:stats')!)['sudoku:daily']);
  expect(stats).toEqual({ solved: 1, totalMs: 30000, bestMs: 30000 });
});
