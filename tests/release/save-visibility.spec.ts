import { expect, test, type Page } from '@playwright/test';
import { board, date, holdSave, nearlyFinished, original, saveOrder, wins } from './session-fixtures';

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

for (const part of ['board', 'statistics']) {
  test('a second tab reads the latest ' + part + ' before saving a win', async ({ context, page }) => {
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
