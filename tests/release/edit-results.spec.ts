import { expect, test, type Page } from '@playwright/test';
import { board, date, holdSave, nearlyFinished, original, saveOrder, shareWinningTime, wins } from './session-fixtures';

test.use({ serviceWorkers: 'block' });

const slot = 'daily:sudoku:' + date;
const url = '/daily/sudoku#sudoku:' + date;
const cell = (page: Page) => page.locator('[data-cell="0"]');
const at = (seconds: number) => new Date(Date.parse(date + 'T12:00:00Z') + seconds * 1000);

async function start(page: Page, other: Page, joinAt = 0) {
  await page.clock.setFixedTime(at(0));
  await nearlyFinished(page, slot, 'daily', 0);
  for (const tab of [page, other]) {
    if (tab === other && joinAt) await page.clock.setFixedTime(at(joinAt));
    await tab.goto(url);
    await cell(tab).click();
  }
}

// Delay only the result returned to the editor. Both tabs still use the
// browser's locks, localStorage and storage events.
async function holdResult(page: Page) {
  return page.evaluateHandle(key => {
    let finish!: () => void;
    let release!: () => void;
    const decided = new Promise<void>(resolve => { finish = resolve; });
    const pause = new Promise<void>(resolve => { release = resolve; });
    const request = navigator.locks.request;
    LockManager.prototype.request = new Proxy(request, {
      async apply(target, receiver, args) {
        if (args[0] !== 'ml:save') return Reflect.apply(target, receiver, args);
        LockManager.prototype.request = request;
        const result = await Reflect.apply(target, receiver, args);
        finish();
        await pause;
        return result;
      }
    });
    const changes: number[] = [];
    window.addEventListener('storage', event => {
      if (event.key === key && event.newValue) changes.push(JSON.parse(event.newValue).data.cells[0]);
    });
    return { decided, release, changes };
  }, 'ml:game:' + slot);
}

test('a tab follows a move received while its successful edit returns and keeps the next edit', async ({ context, page }) => {
  const other = await context.newPage();
  await start(page, other);
  const result = await holdResult(page);
  await page.keyboard.press('1');
  await result.evaluate(state => state.decided);
  await expect(cell(other)).toHaveText('1');
  await other.keyboard.press('2');
  await expect.poll(() => result.evaluate(state => state.changes)).toEqual([2]);
  await result.evaluate(state => state.release());
  await expect(cell(page)).toHaveText('2');
  await page.keyboard.press('3');
  await expect(cell(other)).toHaveText('3');
  await page.reload();
  await expect(cell(page)).toHaveText('3');
  expect(await wins(page, 'daily')).toBe(0);
});

async function competingEdits(page: Page, other: Page, input: string) {
  await start(page, other);
  const result = await holdResult(other);
  const gate = await holdSave(page);
  await gate.evaluate(state => state.acquired);
  await page.keyboard.press('1');
  await other.keyboard.press(input);
  expect(await saveOrder(page)).toEqual([true, false]);
  await gate.evaluate(state => state.release());
  await result.evaluate(state => state.decided);
  return result;
}

for (const action of ['move', 'win', 'other win']) {
  const title = action === 'other win'
    ? 'a rejected win displays the time saved by a later winner'
    : 'a rejected ' + action + ' returns to the position restored by Undo in another tab';
  test(title, async ({ context, page }) => {
    const other = await context.newPage();
    const result = await competingEdits(page, other, action === 'move' ? '2' : original.solution[0]);
    if (action === 'other win') {
      await page.clock.setFixedTime(at(10));
      await expect(page.getByRole('timer')).toContainText('0:10');
      await page.keyboard.press(original.solution[0]);
    } else {
      await page.getByRole('button', { name: 'Undo' }).click();
    }
    const last = action === 'other win' ? Number(original.solution[0]) : 0;
    await expect.poll(() => result.evaluate(state => state.changes)).toEqual([1, last]);
    await result.evaluate(state => state.release());
    if (action === 'other win') {
      await expect(other.locator('.solved .time')).toContainText('0:10');
    } else {
      await expect(cell(other)).toHaveText('');
      await expect(other.locator('.solved')).toHaveCount(0);
      expect(await wins(other, 'daily')).toBe(0);
      await other.clock.setFixedTime(at(45));
      await expect(other.getByRole('timer')).toContainText('0:45');
      await other.keyboard.press(original.solution[0]);
      await expect(other.locator('.solved .time')).toContainText('0:45');
    }
    await other.reload();
    await expect(other.locator('.solved .time')).toContainText(last ? '0:10' : '0:45');
    expect(await wins(other, 'daily')).toBe(1);
  });
}

for (const changed of [false, true]) {
  const prior = changed ? 'another edit' : 'the original position';
  test('a stale finish after a counted win and Undo restores ' + prior, async ({ context, page }) => {
    const other = await context.newPage();
    await start(page, other);
    await page.clock.setFixedTime(at(10));
    await expect(page.getByRole('timer')).toContainText('0:10');
    await page.keyboard.press(original.solution[0]);
    await expect(page.locator('.solved .time')).toContainText('0:10');
    await page.getByRole('button', { name: 'Undo' }).click();
    if (changed) await page.keyboard.press('1');
    await expect.poll(() => board(other, slot)).toMatchObject({
      cells: [changed ? 1 : 0, ...Array.from(original.solution.slice(1), Number)],
      solved: false, recorded: true, elapsedMs: 10000
    });
    await other.clock.setFixedTime(at(45));
    await other.keyboard.press(original.solution[0]);
    await other.evaluate(() => navigator.locks.request('ml:save', () => {}));
    await expect(cell(other)).toHaveText(changed ? '1' : '');
    await expect(other.locator('.solved')).toHaveCount(0);
    await other.reload();
    await expect(cell(other)).toHaveText(changed ? '1' : '');
    await other.clock.setFixedTime(at(60));
    await cell(other).click();
    await other.keyboard.press(original.solution[0]);
    await expect(other.locator('.solved .time')).toContainText('0:10');
    const stats = await other.evaluate(() => JSON.parse(localStorage.getItem('ml:stats')!)['sudoku:daily']);
    expect(stats).toEqual({ solved: 1, totalMs: 10000, bestMs: 10000 });
  });
}

test('resuming a counted game after Undo retains the winning time on the next finish', async ({ page }) => {
  await page.clock.install({ time: at(-10) });
  await page.clock.pauseAt(at(0));
  await nearlyFinished(page, slot, 'daily', 0);
  await page.goto(url);
  await cell(page).click();
  await page.clock.runFor(10000);
  await page.keyboard.press(original.solution[0]);
  await expect(page.locator('.solved .time')).toContainText('0:10');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => board(page, slot)).toMatchObject({ recorded: true, solved: false, elapsedMs: 10000 });
  await page.reload();
  await cell(page).click();
  await page.clock.runFor(15000);
  await page.keyboard.press(original.solution[0]);
  await expect(page.locator('.solved .time')).toContainText('0:10');
  expect((await board(page, slot)).elapsedMs).toBe(10000);
  expect(await wins(page, 'daily')).toBe(1);
});

for (const bothUndo of [false, true]) {
  const where = bothUndo ? 'both tabs' : 'the second tab';
  test('the timer runs after Undo in ' + where + ' before a rejected win returns', async ({ context, page }) => {
    const other = await context.newPage();
    const result = await competingEdits(page, other, original.solution[0]);
    if (bothUndo) {
      await page.getByRole('button', { name: 'Undo' }).click();
      await expect.poll(() => result.evaluate(state => state.changes)).toEqual([1, 0]);
    }
    await other.getByRole('button', { name: 'Undo' }).click();
    await other.evaluate(() => navigator.locks.request('ml:save', () => {}));
    await result.evaluate(state => state.release());
    await expect(cell(other)).toHaveText(bothUndo ? '' : '1');
    await other.clock.setFixedTime(at(45));
    await expect(other.getByRole('timer')).toContainText('0:45');
    await other.keyboard.press(original.solution[0]);
    await expect(other.locator('.solved .time')).toContainText('0:45');
    expect((await board(other, slot)).elapsedMs).toBe(45000);
    expect(await wins(other, 'daily')).toBe(1);
  });
}

for (const missing of ['pruned save', 'denied read']) {
  test('a ' + missing + ' after the decision still shares the counted win', async ({ context, page }) => {
    const other = await context.newPage();
    await start(page, other);
    await page.clock.setFixedTime(at(10));
    await expect(page.getByRole('timer')).toContainText('0:10');
    await page.keyboard.press(original.solution[0]);
    const winner = await shareWinningTime(page);
    expect(winner).toContain(' · 0:10 · ');
    await expect.poll(() => board(other, slot)).toMatchObject({ recorded: true, elapsedMs: 10000 });
    await other.getByRole('button', { name: 'Hint' }).click();
    await other.evaluate(() => navigator.locks.request('ml:save', () => {}));
    await other.clock.setFixedTime(at(45));
    await expect(other.getByRole('timer')).toContainText('0:45');
    const result = await holdResult(other);
    await cell(other).click();
    await other.keyboard.press(original.solution[0]);
    await result.evaluate(state => state.decided);
    await expect(other.locator('.solved')).toHaveCount(0);

    if (missing === 'pruned save') {
      await page.clock.setFixedTime(at(86400));
      await page.goto('/daily/sudoku');
      await expect(page.getByRole('grid')).toBeVisible();
      await other.waitForFunction(k => !localStorage.getItem(k), 'ml:game:' + slot);
    } else {
      await other.evaluate(k => {
        const get = Storage.prototype.getItem;
        Storage.prototype.getItem = function (key) {
          if (key !== k || this !== localStorage) return get.call(this, key);
          Storage.prototype.getItem = get;
          throw new DOMException('Denied', 'SecurityError');
        };
      }, 'ml:game:' + slot);
    }
    await result.evaluate(state => state.release());
    expect(await shareWinningTime(other)).toBe(winner);
    await expect(other.locator('.solved .time')).toContainText('0:10');
    expect(await wins(other, 'daily')).toBe(1);
    if (missing === 'pruned save') {
      expect(await other.evaluate(k => localStorage.getItem(k), 'ml:game:' + slot)).toBeNull();
    } else {
      await other.reload();
      expect(await shareWinningTime(other)).toBe(winner);
    }
  });
}

const returns = [
  { joinAt: 0, undo: 'none' },
  { joinAt: 0, undo: 'second' },
  { joinAt: 10, undo: 'none' },
  { joinAt: 10, undo: 'second' },
  { joinAt: 10, undo: 'both' }
] as const;

async function leave(tab: Page) {
  await tab.locator('header a[href="/daily"]').click();
  await expect(tab.locator('a[href="/daily/sudoku"]')).toBeVisible();
}

async function queueFinish(page: Page, other: Page, undo: typeof returns[number]['undo'], after?: 'edit' | 'redo') {
  const gate = await holdSave(page);
  await gate.evaluate(state => state.acquired);
  await page.keyboard.press('1');
  await other.keyboard.press(original.solution[0]);
  if (undo === 'both') await page.getByRole('button', { name: 'Undo' }).click();
  if (undo !== 'none') await other.getByRole('button', { name: 'Undo' }).click();
  if (after) {
    await cell(other).click();
    await other.keyboard.press('3');
    if (after === 'redo') await other.getByRole('button', { name: 'Redo' }).click();
  }
  await leave(page);
  const order = {
    none: [true, false, true],
    second: [true, false, false, true],
    both: [true, false, true, false, true],
    edit: [true, false, true, false, false, true],
    redo: [true, false, true, false, false, false, true]
  };
  expect(await saveOrder(page)).toEqual(order[after ?? undo]);
  return gate;
}

for (const { joinAt, undo } of returns) {
  const action = { none: 'a rejected win', second: 'a rejected win and Undo', both: 'a rejected win and two Undos' };
  const suffix = joinAt ? ' after joining late' : '';
  test('returning to the daily keeps the time spent waiting for ' + action[undo] + suffix, async ({ context, page }) => {
    const other = await context.newPage();
    await start(page, other, joinAt);
    await page.clock.setFixedTime(at(10));
    await expect(page.getByRole('timer')).toContainText('0:10');
    await expect(other.getByRole('timer')).toContainText(joinAt ? '0:00' : '0:10');
    const gate = await queueFinish(page, other, undo);
    await other.clock.setFixedTime(at(30));
    await gate.evaluate(state => state.release());
    await other.evaluate(() => navigator.locks.request('ml:save', () => {}));
    await expect(cell(other)).toHaveText(undo === 'both' ? '' : '1');
    await other.clock.setFixedTime(at(45));
    await expect(other.getByRole('timer')).toContainText('0:45');
    await leave(other);
    await other.evaluate(() => navigator.locks.request('ml:save', () => {}));
    expect((await board(other, slot)).elapsedMs).toBe(45000);
    await other.locator('a[href="/daily/sudoku"]').click();
    await expect(other.getByRole('timer')).toContainText('0:45');
    await cell(other).click();
    await other.keyboard.press(original.solution[0]);
    await expect(other.locator('.solved .time')).toContainText('0:45');
    expect(await wins(other, 'daily')).toBe(1);
    expect(await shareWinningTime(other)).toContain(' · 0:45 · ');
    await other.reload();
    await expect(other.locator('.solved .time')).toContainText('0:45');
  });
}

for (const rewind of [true, false]) {
  const condition = rewind ? 'a clock rewind' : 'a denied lock query';
  for (const after of [undefined, 'edit', 'redo'] as const) {
    const position = after === 'redo' ? 'a new edit and an empty Redo' : after ? 'a new edit' : 'the original position';
    test('two Undos keep the saved time for ' + position + ' after ' + condition, async ({ context, page }) => {
      const other = await context.newPage();
      if (!rewind) {
        await other.addInitScript(() => {
          if (!navigator.locks) return;
          LockManager.prototype.query = async () => {
            document.body.dataset.denied = 'true';
            throw new DOMException('Denied', 'SecurityError');
          };
        });
      }
      await start(page, other, 20);
      if (!rewind) await expect(other.locator('body')).toHaveAttribute('data-denied', 'true');
      await other.clock.setFixedTime(at(40));
      await expect(page.getByRole('timer')).toContainText('0:40');
      await expect(other.getByRole('timer')).toContainText('0:20');
      const gate = await queueFinish(page, other, 'both', after);
      const releaseAt = rewind ? 20 : 40;
      await other.clock.setFixedTime(at(releaseAt));
      await gate.evaluate(state => state.release());
      await other.evaluate(() => navigator.locks.request('ml:save', () => {}));
      await expect.poll(async () => (await board(other, slot)).elapsedMs).toBe(40000);
      await expect(cell(other)).toHaveText(after ? '3' : '');
      await expect(other.getByRole('timer')).toContainText('0:40');
      await other.clock.setFixedTime(at(releaseAt + 5));
      await expect(other.getByRole('timer')).toContainText('0:45');
      await cell(other).click();
      await other.keyboard.press(original.solution[0]);
      await expect(other.locator('.solved .time')).toContainText('0:45');
      expect(await shareWinningTime(other)).toContain(' · 0:45 · ');
      expect((await board(other, slot)).elapsedMs).toBe(45000);
      expect(await wins(other, 'daily')).toBe(1);
    });
  }
}
