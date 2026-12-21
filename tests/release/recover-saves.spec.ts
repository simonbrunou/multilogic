import { expect, test, type Page } from '@playwright/test';
import { board, date, holdSave, nearlyFinished, original, saveOrder, shareWinningTime, wins } from './session-fixtures';

test.use({ serviceWorkers: 'block' });

const slot = 'daily:sudoku:' + date;
const url = '/daily/sudoku#sudoku:' + date;
const at = (seconds: number) => new Date(Date.parse(date + 'T12:00:00Z') + seconds * 1000);
const first = (page: Page) => page.locator('[data-cell="0"]');

async function open(page: Page, peer?: Page) {
  await page.clock.setFixedTime(at(0));
  await nearlyFinished(page, slot, 'daily', 0);
  await page.goto(url);
  await first(page).click();
  if (peer) {
    await peer.goto(url);
    await first(peer).click();
  }
  await page.clock.setFixedTime(at(10));
  await expect(page.getByRole('timer')).toContainText('0:10');
}

async function failNextWrite(page: Page, key: string) {
  await page.evaluate(key => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, value) {
      if (this !== localStorage || k !== key) return set.call(this, k, value);
      Storage.prototype.setItem = set;
      document.body.dataset.failed = k;
      throw new DOMException('Full', 'QuotaExceededError');
    };
  }, key);
}

async function drain(page: Page) {
  await page.evaluate(() => navigator.locks.request('ml:save', () => {}));
}

for (const exit of ['navigation', 'reload']) {
  for (const action of ['move', 'win', 'statistics']) {
    test(exit + ' retries a failed ' + action + ' save when storage recovers', async ({ page }) => {
      await open(page);
      const win = action !== 'move';
      const key = action === 'statistics' ? 'ml:stats' : 'ml:game:' + slot;
      await failNextWrite(page, key);
      const digit = win ? original.solution[0] : '1';
      await page.keyboard.press(digit);
      await drain(page);
      await expect(page.locator('body')).toHaveAttribute('data-failed', key);
      await expect(first(page)).toHaveText(digit);
      expect((await board(page, slot)).recorded).toBe(action === 'statistics');
      expect(await wins(page, 'daily')).toBe(0);
      if (win) expect(await shareWinningTime(page)).toContain(' · 0:10 · ');
      await page.clock.setFixedTime(at(15));
      if (exit === 'reload') {
        await page.reload();
      } else {
        await page.locator('header a[href="/daily"]').click();
        await expect(page.locator('a[href="/daily/sudoku"]')).toBeVisible();
        await drain(page);
        await page.locator('a[href="/daily/sudoku"]').click();
      }
      await expect(first(page)).toHaveText(digit);
      if (win) await expect(page.locator('.solved .time')).toContainText('0:10');
      const saved = await board(page, slot);
      const elapsedMs = win || exit === 'reload' ? 10000 : 15000;
      expect(saved).toMatchObject({ elapsedMs, recorded: win, solved: win });
      expect(await wins(page, 'daily')).toBe(Number(win));
      await page.reload();
      await expect(first(page)).toHaveText(digit);
      expect(await board(page, slot)).toEqual(saved);
      expect(await wins(page, 'daily')).toBe(Number(win));
    });
  }
}

test('Undo denied a save lock keeps the queued win and its original time', async ({ context, page }) => {
  await open(page);
  const holder = await context.newPage();
  await holder.goto('/');
  const gate = await holdSave(holder);
  await gate.evaluate(state => state.acquired);
  await page.keyboard.press(original.solution[0]);
  await expect.poll(() => saveOrder(holder)).toEqual([false]);
  await page.evaluate(() => {
    const request = navigator.locks.request;
    LockManager.prototype.request = new Proxy(request, {
      apply(target, receiver, args) {
        if (args[0] !== 'ml:save') return Reflect.apply(target, receiver, args);
        LockManager.prototype.request = request;
        document.body.dataset.denied = 'true';
        return Promise.reject(new DOMException('Denied', 'SecurityError'));
      }
    });
  });
  await page.clock.setFixedTime(at(12));
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-denied', 'true');
  await expect(first(page)).toHaveText('');
  await gate.evaluate(state => state.release());
  await drain(page);
  expect(await wins(page, 'daily')).toBe(1);
  const saved = await board(page, slot);
  expect(saved).toMatchObject({ elapsedMs: 10000, solved: false, recorded: true });
  expect(saved.cells[0]).toBe(0);
  await page.reload();
  await first(page).click();
  await page.clock.setFixedTime(at(30));
  await page.keyboard.press(original.solution[0]);
  await expect(page.locator('.solved .time')).toContainText('0:10');
  expect(await wins(page, 'daily')).toBe(1);
});

test('partial recovery keeps the last Undo when only the win fits at first', async ({ page }) => {
  await open(page);
  const space = await page.evaluateHandle(key => {
    const set = Storage.prototype.setItem;
    const quota = { allowWin: false, restore() { Storage.prototype.setItem = set; } };
    Storage.prototype.setItem = function (k, value) {
      if (this === localStorage && k === key && !(quota.allowWin && JSON.parse(value).data.solved)) {
        throw new DOMException('Full', 'QuotaExceededError');
      }
      set.call(this, k, value);
    };
    return quota;
  }, 'ml:game:' + slot);
  const undo = page.getByRole('button', { name: 'Undo' });
  await page.keyboard.press(original.solution[0]);
  await expect(page.locator('.solved .time')).toContainText('0:10');
  await undo.click();
  await drain(page);
  expect((await board(page, slot)).recorded).toBe(false);
  await space.evaluate(quota => { quota.allowWin = true; });
  await first(page).click();
  await page.keyboard.press('1');
  await expect(first(page)).toHaveText('1');
  await drain(page);
  await undo.click();
  await drain(page);
  await expect(first(page)).toHaveText('');
  expect(await board(page, slot)).toMatchObject({ recorded: true, solved: true });
  await space.evaluate(quota => quota.restore());
  await page.reload();
  await expect(first(page)).toHaveText('');
  expect(await board(page, slot)).toMatchObject({ recorded: true, solved: false, elapsedMs: 10000 });
  expect(await wins(page, 'daily')).toBe(1);
});

for (const action of ['clock', 'win', 'win and Undo']) {
  const title = action === 'clock'
    ? 'a failed finish keeps its time when another tab saves only the clock'
    : 'a failed finish follows a competing ' + action + ' after recovery';
  test(title, async ({ context, page }) => {
    const peer = await context.newPage();
    await open(page, peer);
    await failNextWrite(page, 'ml:game:' + slot);
    await page.keyboard.press(original.solution[0]);
    await drain(page);
    await expect(page.locator('.solved .time')).toContainText('0:10');
    expect((await board(page, slot)).solved).toBe(false);
    await peer.clock.setFixedTime(at(30));
    await expect(peer.getByRole('timer')).toContainText('0:30');
    const undone = action === 'win and Undo';
    if (action === 'clock') {
      await peer.locator('header a[href="/daily"]').click();
      await expect.poll(() => board(page, slot)).toMatchObject({ elapsedMs: 30000, solved: false });
      expect(await shareWinningTime(page)).toContain(' · 0:10 · ');
      await page.locator('header a[href="/daily"]').click();
      await expect(page.locator('a[href="/daily/sudoku"]')).toBeVisible();
      await drain(page);
      await page.goto(url);
    } else {
      await peer.keyboard.press(original.solution[0]);
      await expect(peer.locator('.solved .time')).toContainText('0:30');
      if (undone) {
        await peer.getByRole('button', { name: 'Undo' }).click();
        await expect(first(page)).toHaveText('');
        await expect(page.locator('.solved')).toHaveCount(0);
      } else {
        await expect(page.locator('.solved .time')).toContainText('0:30');
        expect(await shareWinningTime(page)).toContain(' · 0:30 · ');
      }
    }
    await page.reload();
    await expect(first(page)).toHaveText(undone ? '' : original.solution[0]);
    const elapsedMs = action === 'clock' ? 10000 : 30000;
    expect(await board(page, slot)).toMatchObject({ elapsedMs, recorded: true, solved: !undone });
    const stats = await page.evaluate(() => JSON.parse(localStorage.getItem('ml:stats')!)['sudoku:daily']);
    expect(stats).toEqual({ solved: 1, totalMs: elapsedMs, bestMs: elapsedMs });
  });
}

test('a returning tab keeps the active timer after a competing move cancels a failed win', async ({ context, page }) => {
  const peer = await context.newPage();
  await open(page, peer);
  await failNextWrite(page, 'ml:game:' + slot);
  await page.keyboard.press(original.solution[0]);
  await expect(page.locator('.solved .time')).toContainText('0:10');
  expect((await board(page, slot)).solved).toBe(false);
  await page.clock.setFixedTime(at(30));
  await peer.keyboard.press('1');
  await expect(first(page)).toHaveText('1');
  await expect(page.locator('.solved')).toHaveCount(0);
  await expect(page.getByRole('timer')).toContainText('0:30');
  await peer.locator('header a[href="/daily"]').click();
  const link = peer.locator('a[href="/daily/sudoku"]');
  await expect(link).toBeVisible();
  await drain(peer);
  await page.clock.setFixedTime(at(60));
  await expect(page.getByRole('timer')).toContainText('1:00');
  await link.click();
  await first(peer).click();
  await page.clock.setFixedTime(at(70));
  await peer.keyboard.press(original.solution[0]);
  await expect(peer.locator('.solved .time')).toContainText('1:10');
  expect(await shareWinningTime(peer)).toContain(' · 1:10 · ');
  expect(await board(peer, slot)).toMatchObject({ elapsedMs: 70000, recorded: true, solved: true });
  expect(await wins(peer, 'daily')).toBe(1);
});
