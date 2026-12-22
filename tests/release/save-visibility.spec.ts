import { expect, test, type Page } from '@playwright/test';
import { board, date, holdSave, nearlyFinished, original, saveOrder, shareWinningTime, wins } from './session-fixtures';

test.use({ serviceWorkers: 'block' });

const slot = 'daily:sudoku:' + date;
const url = '/daily/sudoku#sudoku:' + date;

// WebKit can grant the save lock before localStorage reflects the prior write.
// Let the reader see the old value until it tries to read inside its turn.
async function delayRead(page: Page, key: string) {
  return page.evaluateHandle(key => {
    const read = Storage.prototype.getItem;
    const oldValue = localStorage.getItem(key);
    let tried!: () => void;
    const attempted = new Promise<void>(resolve => { tried = resolve; });
    Storage.prototype.getItem = function (name) {
      if (this !== localStorage || name !== key) return read.call(this, name);
      tried();
      return oldValue;
    };
    return {
      attempted,
      deliver() {
        Storage.prototype.getItem = read;
        const newValue = localStorage.getItem(key);
        window.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue, storageArea: localStorage }));
      }
    };
  }, key);
}

function denyDiscovery() {
  if (navigator.locks) LockManager.prototype.query = async () => { throw new DOMException('Denied', 'SecurityError'); };
}

for (const part of ['board', 'statistics']) {
  for (const denied of ['', 'writer', 'reader', 'both']) {
    const who = denied ? ' with lock discovery denied for ' + denied : '';
    test('a second tab reads the latest ' + part + ' before saving a win' + who, async ({ context, page }) => {
      const other = await context.newPage();
      const competing = part === 'board';
      await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
      await nearlyFinished(page, slot, 'daily', 0);
      if (!competing) await nearlyFinished(other, 'play:sudoku', 'hard', 0);
      await page.goto(url);
      await other.goto(competing ? url : '/play/sudoku');
      for (const tab of [page, other]) await tab.locator('[data-cell="0"]').click();

      const lock = await holdSave(page);
      await lock.evaluate(state => state.acquired);
      const lag = await delayRead(other, competing ? 'ml:game:' + slot : 'ml:stats');
      await page.keyboard.press(competing ? '1' : original.solution[0]);
      await other.keyboard.press(original.solution[0]);
      const order = await saveOrder(page);
      expect(order).toEqual([true, false]);
      if (denied === 'writer' || denied === 'both') await page.evaluate(denyDiscovery);
      if (denied === 'reader' || denied === 'both') await other.evaluate(denyDiscovery);
      await lock.evaluate(state => state.release());
      await lag.evaluate(state => state.attempted);
      await lag.evaluate(state => state.deliver());
      await other.evaluate(() => navigator.locks.request('ml:save', () => {}));

      if (competing) {
        expect((await board(other, slot)).cells[0]).toBe(1);
        expect(await wins(other, 'daily')).toBe(0);
        await expect(other.locator('[data-cell="0"]')).toHaveText('1');
        await expect(other.locator('.solved')).toHaveCount(0);
      } else {
        expect(await wins(other, 'daily')).toBe(1);
        expect(await wins(other, 'hard')).toBe(1);
        expect((await board(other, slot)).recorded).toBe(true);
        expect((await board(other, 'play:sudoku')).recorded).toBe(true);
      }
    });
  }
}

test('a queued correction reaches a winning tab when neither tab can list locks', async ({ context, page }) => {
  await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
  await nearlyFinished(page, slot, 'daily', 0);
  await page.goto(url);
  await expect(page.getByRole('grid')).toBeVisible();
  await page.clock.setFixedTime(new Date(date + 'T12:00:30Z'));
  await expect(page.getByRole('timer')).toContainText('0:30');

  const other = await context.newPage();
  await other.addInitScript(denyDiscovery);
  await other.goto(url);
  await other.locator('[data-cell="0"]').click();
  await expect(other.getByRole('timer')).toContainText('0:00');
  const first = await holdSave(page);
  await first.evaluate(state => state.acquired);
  await other.keyboard.press('1');
  const second = await holdSave(page);
  await first.evaluate(state => state.release());
  await second.evaluate(state => state.acquired);
  await expect(page.locator('[data-cell="0"]')).toHaveText('1');
  const lag = await delayRead(other, 'ml:game:' + slot);
  await other.keyboard.press(original.solution[0]);
  expect(await saveOrder(page)).toEqual([true, false]);
  await page.evaluate(denyDiscovery);
  await second.evaluate(state => state.release());
  await lag.evaluate(state => state.attempted);
  await lag.evaluate(state => state.deliver());
  await expect(other.locator('.solved .time')).toBeVisible();
  expect((await board(other, slot)).elapsedMs).toBe(30000);
  await expect(other.locator('.solved .time')).toContainText('0:30');
  const stats = await other.evaluate(() => JSON.parse(localStorage.getItem('ml:stats')!)['sudoku:daily']);
  expect(stats).toEqual({ solved: 1, totalMs: 30000, bestMs: 30000 });
  expect(await shareWinningTime(other)).toContain(' · 0:30 · ');
  await other.reload();
  await expect(other.locator('.solved .time')).toContainText('0:30');
});

test('a tab can edit again after restoring an earlier value before the first tab sees it', async ({ context, page }) => {
  const errors: string[] = [];
  context.on('weberror', event => errors.push(event.error().message));
  const noon = Date.parse(date + 'T12:00:00Z');
  await page.clock.install({ time: new Date(noon - 10000) });
  await page.clock.pauseAt(new Date(noon));
  await nearlyFinished(page, slot, 'daily', 0);
  const other = await context.newPage();
  for (const tab of [page, other]) {
    await tab.goto(url);
    await tab.locator('[data-cell="0"]').click();
  }
  const key = 'ml:game:' + slot;
  async function edit(tab: Page, digit: string) {
    await tab.keyboard.press(digit);
    await tab.evaluate(() => navigator.locks.request('ml:save', () => {}));
    return tab.evaluate(key => localStorage.getItem(key), key);
  }
  const first = await edit(page, '1');
  await expect(other.locator('[data-cell="0"]')).toHaveText('1');
  await edit(page, '2');
  await expect(other.locator('[data-cell="0"]')).toHaveText('2');
  // Delay the first tab's storage update. Neither tab's expiry timer can run.
  const lag = await delayRead(page, key);
  expect(await edit(other, '1')).toBe(first);
  await edit(other, '3');
  expect((await board(other, slot)).cells[0]).toBe(3);
  await lag.evaluate(state => state.deliver());
  await expect(page.locator('[data-cell="0"]')).toHaveText('3');
  expect(errors).toEqual([]);
});
