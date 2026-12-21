import { expect, test, type Page } from '@playwright/test';
import { board, date, nearlyFinished, oneDigitLeft, original, wins } from './session-fixtures';
import type { SavedGreco } from '../../src/lib/storage';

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

async function finishAfterReturn(page: Page, other: Page, prior: '0:00' | '0:30', time = '12:00:45') {
  await page.locator('header a[href="/daily"]').click();
  const link = page.locator('a[href="/daily/sudoku"]');
  await expect(link).toBeVisible();
  await page.evaluate(() => navigator.locks.request('ml:save', () => {}));
  await expect(other.getByRole('timer')).toContainText(prior);
  await other.clock.setFixedTime(new Date(date + 'T' + time + 'Z'));
  await expect(other.getByRole('timer')).toContainText('0:45');
  await link.click();
  await page.locator('[data-cell="0"]').click();
  await page.keyboard.press(original.solution[0]);
  await expect(page.locator('.solved .time')).toBeVisible();
  expect((await board(page, slot)).elapsedMs).toBe(45000);
  expect(await shareWinningTime(page)).toContain(' · 0:45 · ');
  expect(await wins(page, 'daily')).toBe(1);
}

for (const source of ['leaving the board', 'a move in the first tab', 'a move in the second tab']) {
  test('a returning player keeps the time shared by ' + source, async ({ context, page }) => {
    await resumeDaily(page);
    const cell = page.locator('[data-cell="0"]');
    await cell.click();
    await page.clock.setFixedTime(new Date(date + 'T12:00:30Z'));
    await expect(page.getByRole('timer')).toContainText('0:30');
    const other = await context.newPage();
    await other.goto(url);
    const second = other.locator('[data-cell="0"]');
    await second.click();
    await expect(other.getByRole('timer')).toContainText('0:00');
    if (source !== 'leaving the board') {
      const first = source === 'a move in the first tab';
      await (first ? page : other).keyboard.press('1');
      await expect(first ? second : cell).toHaveText('1');
      await expect(other.getByRole('timer')).toContainText('0:30');
    }
    await finishAfterReturn(page, other, '0:30');
  });
}

test('a returning player keeps a correction received after both tabs opened', async ({ context, page }) => {
  await resumeDaily(page);
  await expect(page.getByRole('grid')).toBeVisible();
  const other = await context.newPage();
  await other.goto(url);
  await expect(other.getByRole('timer')).toContainText('0:00');
  await page.evaluate(key => {
    const saved = JSON.parse(localStorage.getItem(key)!);
    saved.data.elapsedMs = 30000;
    localStorage.setItem(key, JSON.stringify(saved));
  }, 'ml:game:' + slot);
  await expect(other.getByRole('timer')).toContainText('0:30');
  await finishAfterReturn(page, other, '0:30', '12:00:15');
});

test('the tab that follows a competing edit after a rejected win keeps timing the board', async ({ context, page }) => {
  await resumeDaily(page);
  await page.locator('[data-cell="0"]').click();
  const other = await context.newPage();
  await other.goto(url);
  const cell = other.locator('[data-cell="0"]');
  await cell.click();
  const lock = await holdSave(page);
  await lock.evaluate(state => state.acquired);
  await page.keyboard.press('1');
  await other.keyboard.press(original.solution[0]);
  await lock.evaluate(state => state.release());
  await expect(cell).toHaveText('1');
  await expect(other.locator('.solved')).toHaveCount(0);
  expect(await wins(page, 'daily')).toBe(0);
  await finishAfterReturn(page, other, '0:00');
});

test('a queued Greco-Latin win follows the earlier move and leaves both dimensions intact', async ({ context, page }) => {
  const key = 'daily:grecolatin:' + date;
  const start = { ...oneDigitLeft(), elapsedMs: 0 };
  await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
  await page.goto('/');
  await page.evaluate(({ key, start }) => {
    localStorage.setItem('ml:game:' + key, JSON.stringify({ version: 3, data: start }));
  }, { key, start });
  const other = await context.newPage();
  for (const tab of [page, other]) {
    await tab.goto('/daily/grecolatin#grecolatin:' + date);
    await tab.locator('[data-cell="0"]').click();
  }
  const lock = await holdSave(page);
  await lock.evaluate(state => state.acquired);
  await page.locator('.sym-btn').first().click();
  await other.locator('.sym-btn').nth(1).click();
  const order = await page.evaluate(async () => {
    const { held, pending } = await navigator.locks.query();
    const holder = held?.find(lock => lock.name === 'ml:save')?.clientId;
    return pending?.filter(lock => lock.name === 'ml:save').map(lock => lock.clientId === holder);
  });
  expect(order).toEqual([true, false]);
  await lock.evaluate(state => state.release());
  await other.evaluate(() => navigator.locks.request('ml:save', () => {}));
  const saved = await board<SavedGreco>(other, key);
  expect(saved).toEqual({ ...start, digits: [0, ...start.digits.slice(1)] });
  await expect(other.locator('[data-cell="0"] .digit-token')).toHaveText('1');
  await expect(other.locator('.solved')).toHaveCount(0);
  expect(await other.evaluate(() => localStorage.getItem('ml:stats'))).toBeNull();
});

for (const type of ['sudoku', 'grecolatin']) {
  test(type + ' Undo before the winning save keeps the stopped time through the next finish', async ({ page }) => {
    const key = 'daily:' + type + ':' + date;
    if (type === 'sudoku') {
      await resumeDaily(page);
    } else {
      await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
      await page.goto('/');
      await page.evaluate(({ key, start }) => {
        localStorage.setItem('ml:game:' + key, JSON.stringify({ version: 3, data: start }));
      }, { key, start: { ...oneDigitLeft(), elapsedMs: 0 } });
      await page.goto('/daily/grecolatin#grecolatin:' + date);
    }
    await page.locator('[data-cell="0"]').click();
    await page.clock.setFixedTime(new Date(date + 'T12:00:10Z'));
    await expect(page.getByRole('timer')).toContainText('0:10');
    const lock = await holdSave(page);
    await lock.evaluate(state => state.acquired);
    if (type === 'sudoku') await page.keyboard.press(original.solution[0]);
    else await page.locator('.sym-btn').nth(1).click();
    await page.clock.setFixedTime(new Date(date + 'T12:00:30Z'));
    await page.getByRole('button', { name: /undo/i }).click();
    expect(await queuedSaves(page)).toBe(2);
    expect(await page.evaluate(() => localStorage.getItem('ml:stats'))).toBeNull();
    await lock.evaluate(state => state.release());
    await page.evaluate(() => navigator.locks.request('ml:save', () => {}));
    const undone = await board(page, key);
    const active = await page.evaluate(async () =>
      (await navigator.locks.query()).held?.some(lock => lock.name?.startsWith('ml:playing:')));
    await page.clock.setFixedTime(new Date(date + 'T12:00:45Z'));
    await expect(page.getByRole('timer')).toContainText('0:10');
    if (type === 'sudoku') await page.getByRole('button', { name: 'Redo' }).click();
    else await page.locator('.sym-btn').nth(1).click();
    await expect(page.locator('.solved .time')).toBeVisible();
    const stats = await page.evaluate(type => JSON.parse(localStorage.getItem('ml:stats')!)[type + ':daily'], type);
    expect(stats).toEqual({ solved: 1, totalMs: 10000, bestMs: 10000 });
    expect(undone).toMatchObject({ recorded: true, solved: false, elapsedMs: 10000 });
    expect(active).toBe(false);
    expect((await board(page, key)).elapsedMs).toBe(10000);
    expect(await shareWinningTime(page)).toContain(' · 0:10 · ');
    await page.reload();
    await expect(page.locator('.solved .time')).toContainText('0:10');
  });
}

async function queuedSaves(page: Page) {
  return page.evaluate(async () => (await navigator.locks.query()).pending?.filter(lock => lock.name === 'ml:save').length);
}

for (const action of ['move', 'empty undo', 'empty undo before another tab wins']) {
  test('a clock rewind during a queued ' + action + ' keeps the displayed time', async ({ context, page }) => {
    const noon = Date.parse(date + 'T12:00:00Z');
    await page.clock.install({ time: new Date(noon - 10000) });
    await page.clock.pauseAt(new Date(noon));
    await nearlyFinished(page, slot, 'daily', 0);
    await page.goto(url);
    await page.locator('[data-cell="0"]').click();
    await page.clock.runFor(10000);
    await expect(page.getByRole('timer')).toContainText('0:10');
    const lock = await holdSave(page);
    await lock.evaluate(state => state.acquired);
    if (action === 'move') await page.keyboard.press('1');
    else await page.getByRole('button', { name: 'Undo' }).click();
    await page.clock.runFor(20000);
    await expect(page.getByRole('timer')).toContainText('0:30');
    await page.clock.setSystemTime(new Date(noon + 15000));
    await page.clock.runFor(500);
    await expect(page.getByRole('timer')).toContainText('0:30');
    expect((await board(page, slot)).elapsedMs).toBe(0);
    const queuedWin = action === 'empty undo before another tab wins';
    if (!queuedWin) {
      await lock.evaluate(state => state.release());
      await page.evaluate(() => navigator.locks.request('ml:save', () => {}));
      expect((await board(page, slot)).cells[0]).toBe(action === 'move' ? 1 : 0);
      await expect.poll(async () => (await board(page, slot)).elapsedMs).toBe(30000);
    }
    const other = await context.newPage();
    await other.goto(url);
    await other.locator('[data-cell="0"]').click();
    await other.keyboard.press(original.solution[0]);
    if (queuedWin) {
      expect(await queuedSaves(page)).toBe(2);
      await lock.evaluate(state => state.release());
    }
    await expect(other.locator('.solved .time')).toBeVisible();
    expect((await board(other, slot)).elapsedMs).toBe(30000);
    await expect(other.locator('.solved .time')).toContainText('0:30');
    expect(await wins(page, 'daily')).toBe(1);
  });
}

test('a denied lock query still allows a saved move and a clock correction', async ({ context, page }) => {
  const errors: string[] = [];
  context.on('weberror', event => errors.push(event.error().message));
  await context.addInitScript(() => {
    if (!navigator.locks) return;
    navigator.locks.query = async () => {
      document.body.dataset.denied = 'true';
      throw new DOMException('Denied', 'SecurityError');
    };
  });
  await resumeDaily(page);
  await expect(page.getByRole('grid')).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-denied', 'true');
  await page.clock.setFixedTime(new Date(date + 'T12:00:30Z'));
  await expect(page.getByRole('timer')).toContainText('0:30');
  const other = await context.newPage();
  await other.goto(url);
  await other.locator('[data-cell="0"]').click();
  await expect(other.locator('body')).toHaveAttribute('data-denied', 'true');
  await other.keyboard.press('1');
  await expect(page.locator('[data-cell="0"]')).toHaveText('1');
  await expect(other.getByRole('timer')).toContainText('0:30');
  expect((await board(page, slot)).elapsedMs).toBe(30000);
  await other.keyboard.press(original.solution[0]);
  await expect(other.locator('.solved .time')).toContainText('0:30');
  expect(await wins(page, 'daily')).toBe(1);
  expect(errors).toEqual([]);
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
