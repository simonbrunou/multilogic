import { expect, test, type Page } from '@playwright/test';
import { board, date, holdSave, nearlyFinished, original, saveOrder, shareWinningTime, wins } from './session-fixtures';
import type { SavedGreco } from '../../src/lib/storage';

test.use({ serviceWorkers: 'block' });

const slot = 'daily:sudoku:' + date;
const url = '/daily/sudoku#sudoku:' + date;
const at = (seconds: number) => new Date(Date.parse(date + 'T12:00:00Z') + seconds * 1000);
const first = (page: Page) => page.locator('[data-cell="0"]');

async function open(page: Page, peer?: Page, seconds: 0 | 10 = 10) {
  await page.clock.setFixedTime(at(0));
  await nearlyFinished(page, slot, 'daily', 0);
  await page.goto(url);
  await first(page).click();
  if (peer) {
    await peer.goto(url);
    await first(peer).click();
  }
  await page.clock.setFixedTime(at(seconds));
  await expect(page.getByRole('timer')).toContainText(seconds ? '0:10' : '0:00');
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

test('a successful edit retries Statistics before the player leaves a failed replay', async ({ page }) => {
  await open(page);
  const stats = await page.evaluateHandle(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, value) {
      if (this === localStorage && k === 'ml:stats') throw new DOMException('Full', 'QuotaExceededError');
      set.call(this, k, value);
    };
    return () => { Storage.prototype.setItem = set; };
  });
  await page.keyboard.press(original.solution[0]);
  await expect(page.locator('.solved .time')).toContainText('0:10');
  await page.getByRole('button', { name: 'Undo' }).click();
  await drain(page);
  await first(page).click();
  await failNextWrite(page, 'ml:game:' + slot);
  await page.keyboard.press(original.solution[0]);
  await expect(page.locator('.solved .time')).toContainText('0:10');
  await expect(page.locator('body')).toHaveAttribute('data-failed', 'ml:game:' + slot);
  expect(await wins(page, 'daily')).toBe(0);
  await stats.evaluate(restore => restore());
  await first(page).click();
  await page.keyboard.press('2');
  await drain(page);
  expect((await board(page, slot)).cells[0]).toBe(2);
  expect(await wins(page, 'daily')).toBe(1);
  await page.reload();
  await expect(first(page)).toHaveText('2');
  expect(await wins(page, 'daily')).toBe(1);
});

test('a peer can Undo its replay back to the position before a failed replay', async ({ context, page }) => {
  await open(page);
  await page.keyboard.press(original.solution[0]);
  await expect(page.locator('.solved .time')).toContainText('0:10');
  await page.getByRole('button', { name: 'Undo' }).click();
  await drain(page);
  const before = await board(page, slot);
  const peer = await context.newPage();
  await peer.goto(url);
  await first(peer).click();
  await first(page).click();
  await failNextWrite(page, 'ml:game:' + slot);
  await page.keyboard.press(original.solution[0]);
  await expect(page.locator('.solved .time')).toContainText('0:10');
  expect(await board(page, slot)).toEqual(before);
  await page.evaluate(key => {
    window.addEventListener('storage', e => {
      if (e.key === key && e.newValue) document.body.dataset.peerSolved = String(JSON.parse(e.newValue).data.solved);
    });
  }, 'ml:game:' + slot);
  await peer.keyboard.press(original.solution[0]);
  await expect(page.locator('body')).toHaveAttribute('data-peer-solved', 'true');
  await peer.getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-peer-solved', 'false');
  expect(await board(page, slot)).toEqual(before);
  await expect(first(page)).toHaveText('');
  await expect(page.locator('.solved')).toHaveCount(0);
  expect(await wins(page, 'daily')).toBe(1);
});

function fillSudoku(tab: Page, firstCell: number) {
  return tab.evaluate(({ instance, solution, firstCell }) => {
    for (let i = firstCell; i < instance.length; i++) {
      if (instance[i] !== '0') continue;
      document.querySelector<HTMLElement>('[data-cell="' + i + '"]')!.click();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: solution[i] }));
    }
  }, { ...original, firstCell });
}

async function prepareUnsavedDaily(tab: Page) {
  await tab.addInitScript(key => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, value) {
      if (this === localStorage && k === key && !document.body.dataset.allowSave) {
        document.body.dataset.blocked = JSON.parse(value).data.cells.join('');
        throw new DOMException('Full', 'QuotaExceededError');
      }
      set.call(this, k, value);
    };
  }, 'ml:game:' + slot);
  await tab.goto(url);
  await first(tab).click();
  await fillSudoku(tab, 1);
  await drain(tab);
  await expect(tab.locator('body')).toHaveAttribute('data-blocked', '0' + original.solution.slice(1));
  await first(tab).click();
}

test('a daily with no initial save times the winning edit between display updates', async ({ page }) => {
  await page.clock.setFixedTime(at(0));
  await prepareUnsavedDaily(page);
  await page.evaluate(({ ms, digit }) => {
    Date.now = () => ms;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: digit }));
  }, { ms: at(10).getTime(), digit: original.solution[0] });
  await expect(page.locator('.solved .time')).toContainText('0:10');
  expect(await shareWinningTime(page)).toContain(' · 0:10 · ');
  expect(await wins(page, 'daily')).toBe(0);
});

test('a clock rewind before the first successful save keeps the displayed time on reload', async ({ page }) => {
  await page.clock.install({ time: at(-10) });
  await page.clock.pauseAt(at(0));
  await prepareUnsavedDaily(page);
  await page.clock.runFor(30000);
  await expect(page.getByRole('timer')).toContainText('0:30');
  await page.clock.setSystemTime(at(10));
  await page.clock.runFor(500);
  await expect(page.getByRole('timer')).toContainText('0:30');
  await page.evaluate(() => { document.body.dataset.allowSave = 'yes'; });
  await page.reload();
  await expect(first(page)).toHaveText('');
  const saved = await board(page, slot);
  expect(saved.cells.join('')).toBe('0' + original.solution.slice(1));
  expect(saved.elapsedMs).toBe(30000);
});

async function sharePeerWin(page: Page, peer: Page) {
  await page.clock.setFixedTime(at(0));
  await prepareUnsavedDaily(page);
  await prepareUnsavedDaily(peer);
  await page.clock.setFixedTime(at(10));
  await expect(page.getByRole('timer')).toContainText('0:10');
  await page.keyboard.press(original.solution[0]);
  await expect(page.locator('.solved .time')).toContainText('0:10');
  expect(await page.evaluate(k => localStorage.getItem(k), 'ml:game:' + slot)).toBeNull();
  for (const tab of [page, peer]) await tab.evaluate(() => { document.body.dataset.allowSave = 'yes'; });
  await peer.clock.setFixedTime(at(30));
  await expect(peer.getByRole('timer')).toContainText('0:30');
  await peer.keyboard.press(original.solution[0]);
  await expect(peer.locator('.solved .time')).toContainText('0:30');
  await expect(page.locator('.solved .time')).toContainText('0:30');
  expect(await shareWinningTime(page)).toContain(' · 0:30 · ');
}

test('a daily with no initial save follows a peer win and Undo', async ({ context, page }) => {
  const peer = await context.newPage();
  await sharePeerWin(page, peer);
  await peer.getByRole('button', { name: 'Undo' }).click();
  await expect(first(page)).toHaveText('');
  await expect(page.locator('.solved')).toHaveCount(0);
  expect(await wins(page, 'daily')).toBe(1);
});

test('replaying a pruned daily after a peer win leaves the slot empty and counts once', async ({ context, page }) => {
  const peer = await context.newPage();
  await sharePeerWin(page, peer);
  await peer.clock.setFixedTime(at(86400));
  await peer.goto('/daily/sudoku');
  await expect(peer.getByRole('grid')).toBeVisible();
  const stored = () => page.evaluate(k => localStorage.getItem(k), 'ml:game:' + slot);
  await expect.poll(stored).toBeNull();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(first(page)).toHaveText('');
  await first(page).click();
  await page.keyboard.press(original.solution[0]);
  await expect(page.locator('.solved .time')).toContainText('0:30');
  await drain(page);
  const stats = await page.evaluate(() => JSON.parse(localStorage.getItem('ml:stats')!)['sudoku:daily']);
  expect(stats).toEqual({ solved: 1, totalMs: 30000, bestMs: 30000 });
  expect(await stored()).toBeNull();
  const fresh = await context.newPage();
  await fresh.goto(url);
  await expect(first(fresh)).toHaveText('');
  expect(await board(fresh, slot)).toMatchObject({ instance: original.instance, recorded: false, solved: false });
  expect(await wins(fresh, 'daily')).toBe(1);
});

test('a tab denied the peer win still respects its deletion before the first local save', async ({ context, page }) => {
  const peer = await context.newPage();
  await page.clock.setFixedTime(at(0));
  await prepareUnsavedDaily(page);
  await prepareUnsavedDaily(peer);
  const key = 'ml:game:' + slot;
  await page.evaluate(key => {
    const read = Storage.prototype.getItem;
    Storage.prototype.getItem = function (k) {
      if (this === localStorage && k === key) throw new DOMException('Denied', 'SecurityError');
      return read.call(this, k);
    };
    window.addEventListener('storage', event => {
      if (event.key !== key) return;
      if (event.newValue === null) {
        Storage.prototype.getItem = read;
        document.body.dataset.allowSave = 'yes';
      } else document.body.dataset.peerSaved = 'yes';
    });
  }, key);
  await peer.evaluate(() => { document.body.dataset.allowSave = 'yes'; });
  await peer.keyboard.press(original.solution[0]);
  await expect(peer.locator('.solved')).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-peer-saved', 'yes');
  await peer.clock.setFixedTime(at(86400));
  await peer.goto('/daily/sudoku');
  await expect(page.locator('body')).toHaveAttribute('data-allow-save', 'yes');
  await expect(first(page)).toHaveText('');
  await page.keyboard.press(original.solution[0]);
  await expect(page.locator('.solved')).toBeVisible();
  await drain(page);
  expect(await wins(page, 'daily')).toBe(1);
  expect(await page.evaluate(k => localStorage.getItem(k), key)).toBeNull();
});

async function finishGreco(page: Page, time?: Date) {
  await page.evaluate(ms => {
    if (ms !== undefined) Date.now = () => ms;
    for (let i = 0; i < 50; i++) document.querySelector<HTMLElement>('.hint-btn')!.click();
  }, time?.getTime());
  await drain(page);
  await expect(page.locator('.solved .time')).toBeVisible();
}

for (const previous of ['unfinished', 'won']) {
  test('two failed saves keep a new clock separate from the ' + previous + ' game', async ({ page }) => {
    const free = 'play:grecolatin';
    const key = 'ml:game:' + free;
    await page.clock.setFixedTime(at(0));
    await page.goto('/play/grecolatin');
    await expect(page.getByRole('grid')).toBeVisible();
    await page.clock.setFixedTime(at(120));
    await expect(page.getByRole('timer')).toContainText('2:00');
    if (previous === 'won') await finishGreco(page);
    else await page.locator('.hint-btn').click();
    await drain(page);
    const prior = await board<SavedGreco>(page, free);
    expect(prior).toMatchObject({ difficulty: 'easy', elapsedMs: 120000, recorded: previous === 'won' });
    await failNextWrite(page, key);
    await page.locator('.diffs button').last().click();
    await expect(page.locator('body')).toHaveAttribute('data-failed', key);
    await expect(page.getByRole('timer')).toContainText('0:00');
    await page.evaluate(() => { delete document.body.dataset.failed; });
    await page.clock.setFixedTime(at(125));
    await expect(page.getByRole('timer')).toContainText('0:05');
    await failNextWrite(page, key);
    await page.locator('.hint-btn').click();
    await drain(page);
    await expect(page.locator('body')).toHaveAttribute('data-failed', key);
    expect(await board(page, free)).toEqual(prior);
    await finishGreco(page, at(130));
    expect(await board(page, free)).toMatchObject({ difficulty: 'expert', elapsedMs: 10000, recorded: true });
    const stats = await page.evaluate(() => JSON.parse(localStorage.getItem('ml:stats')!)['grecolatin:expert']);
    expect(stats).toEqual({ solved: 1, totalMs: 10000, bestMs: 10000 });
    await expect(page.locator('.solved .time')).toContainText('0:10');
    await page.reload();
    await expect(page.locator('.solved .time')).toContainText('0:10');
  });
}

test('restarting the same Kakuro after a denied read keeps the next edit and the win', async ({ page }) => {
  const free = 'play:kakuro';
  await page.addInitScript(() => {
    Object.defineProperty(window, 'Worker', { value: class { constructor() { throw new Error('offline'); } } });
  });
  await page.clock.setFixedTime(at(0));
  await page.goto('/play/kakuro');
  const medium = page.locator('.diffs button').nth(1);
  await medium.click();
  await expect.poll(() => board(page, free)).toMatchObject({ difficulty: 'medium', elapsedMs: 0 });
  const original = await board(page, free);
  const digits = original.solution.split(',').map(Number);
  const playable = digits.flatMap((digit, i) => digit ? [i] : []);
  expect(playable.length).toBeGreaterThan(1);
  await page.clock.setFixedTime(at(3));
  await expect(page.getByRole('timer')).toContainText('0:03');
  const reads = await blockReads(page, 'ml:game:' + free);
  await medium.click();
  await expect(page.getByRole('timer')).toContainText('0:00');
  await drain(page);
  await expect(page.locator('body')).toHaveAttribute('data-read-denied', 'yes');
  await reads.evaluate(restore => restore());
  expect(await board(page, free)).toEqual(original);

  async function play(index: number) {
    await page.locator('[data-cell="' + index + '"]').click();
    await page.keyboard.press(String(digits[index]));
  }
  await page.clock.setFixedTime(at(8));
  await play(playable[0]);
  await drain(page);
  const saved = await board(page, free);
  expect(saved.cells[playable[0]]).toBe(digits[playable[0]]);
  expect(saved.elapsedMs).toBe(5000);
  await page.clock.setFixedTime(at(13));
  for (const index of playable.slice(1)) await play(index);
  await expect(page.locator('.solved .time')).toContainText('0:10');
  await page.reload();
  await expect(page.locator('.solved .time')).toContainText('0:10');
  expect(await board(page, free)).toMatchObject({ instance: original.instance, recorded: true, elapsedMs: 10000 });
  const stats = await page.evaluate(() => JSON.parse(localStorage.getItem('ml:stats')!)['kakuro:medium']);
  expect(stats).toEqual({ solved: 1, totalMs: 10000, bestMs: 10000 });
});

function blockReads(page: Page, key: string) {
  return page.evaluateHandle(key => {
    const read = Storage.prototype.getItem;
    Storage.prototype.getItem = function (k) {
      if (this === localStorage && k === key) {
        document.body.dataset.readDenied = 'yes';
        throw new DOMException('Denied', 'SecurityError');
      }
      return read.call(this, k);
    };
    return () => { Storage.prototype.getItem = read; };
  }, key);
}

function returnToPage(page: Page) {
  return page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });
}

for (const outcome of ['win', 'Undo', 'peer win', 'peer move']) {
  test('a cached return after a failed finish reconciles the result for ' + outcome, async ({ context, page }) => {
    const peer = await context.newPage();
    await open(page, peer);
    const reads = await blockReads(page, 'ml:game:' + slot);
    await page.keyboard.press(original.solution[0]);
    await drain(page);
    await expect(page.locator('.solved .time')).toContainText('0:10');
    expect(await wins(peer, 'daily')).toBe(0);
    if (outcome === 'Undo') {
      await page.getByRole('button', { name: 'Undo' }).click();
      await drain(page);
    }
    if (outcome.startsWith('peer')) {
      await page.evaluate(() => { delete document.body.dataset.readDenied; });
      await peer.clock.setFixedTime(at(20));
      await peer.keyboard.press(outcome === 'peer win' ? original.solution[0] : '1');
      await drain(peer);
      await expect(page.locator('body')).toHaveAttribute('data-read-denied', 'yes');
    }
    await peer.clock.setFixedTime(at(30));
    await reads.evaluate(restore => restore());
    await returnToPage(page);
    await drain(page);
    if (outcome === 'peer move') {
      await expect(first(page)).toHaveText('1');
      await expect(page.locator('.solved')).toHaveCount(0);
      await expect(page.getByRole('timer')).toContainText('0:30');
      await page.clock.setFixedTime(at(35));
      await first(page).click();
      await page.keyboard.press(original.solution[0]);
      await expect(page.locator('.solved .time')).toContainText('0:35');
    } else {
      const expected = outcome === 'peer win' ? '0:20' : '0:10';
      if (outcome === 'Undo') {
        await expect(first(page)).toHaveText('');
        await expect(page.locator('.solved')).toHaveCount(0);
      } else {
        await expect(page.locator('.solved .time')).toContainText(expected);
        expect(await shareWinningTime(page)).toContain(' · ' + expected + ' · ');
      }
      await expect(page.getByRole('timer')).toContainText(expected);
    }
    // Only the unfinished peer can still be publishing a start.
    const active = () => page.evaluate(async () =>
      (await navigator.locks.query()).held?.filter(lock => lock.name?.startsWith('ml:playing:')).length);
    await expect.poll(active).toBe(outcome === 'peer win' ? 0 : 1);
    expect(await wins(page, 'daily')).toBe(1);
    const saved = await board(page, slot);
    await page.reload();
    await expect(page.getByRole('grid')).toBeVisible();
    expect(await board(page, slot)).toEqual(saved);
    expect(await wins(page, 'daily')).toBe(1);
  });
}

for (const outcome of ['pruned win', 'denied win', 'denied move', 'later Undo']) {
  test('a rejected pagehide retry uses the last available result for ' + outcome, async ({ context, page }) => {
    const peer = await context.newPage();
    await open(page, peer);
    const key = 'ml:game:' + slot;
    const blocked = await blockReads(page, key);
    await page.keyboard.press(original.solution[0]);
    await drain(page);
    await expect(page.locator('.solved .time')).toContainText('0:10');
    await page.evaluate(() => { delete document.body.dataset.readDenied; });
    await peer.clock.setFixedTime(at(20));
    const move = outcome === 'denied move';
    await peer.keyboard.press(move ? '1' : original.solution[0]);
    await drain(peer);
    await expect(page.locator('body')).toHaveAttribute('data-read-denied', 'yes');
    await peer.clock.setFixedTime(at(30));
    await blocked.evaluate(restore => restore());
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
    expect(await board(peer, slot)).toMatchObject({ elapsedMs: 20000, recorded: !move });

    const denied = outcome.startsWith('denied') && await blockReads(page, key);
    if (outcome === 'pruned win') {
      await peer.clock.setFixedTime(at(86400));
      await peer.goto('/daily/sudoku');
      await expect(peer.getByRole('grid')).toBeVisible();
      await page.waitForFunction(k => !localStorage.getItem(k), key);
    } else if (outcome === 'later Undo') {
      await peer.getByRole('button', { name: 'Undo' }).click();
      await drain(peer);
    }
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    await drain(page);
    if (denied) await denied.evaluate(restore => restore());
    if (move || outcome === 'later Undo') {
      await expect(page.locator('.solved')).toHaveCount(0);
      await expect(first(page)).toHaveText(move ? '1' : '');
      await expect(page.getByRole('timer')).toContainText(move ? '0:30' : '0:20');
    } else {
      await expect(page.locator('.solved .time')).toContainText('0:20');
      expect(await shareWinningTime(page)).toContain(' · 0:20 · ');
    }
    expect(await wins(peer, 'daily')).toBe(move ? 0 : 1);
    if (outcome === 'pruned win') expect(await peer.evaluate(k => localStorage.getItem(k), key)).toBeNull();
  });
}

for (const timing of ['same time', 'later time']) {
  test('a rejected finish keeps Redo and restarts the timer when both tabs undo, ' + timing, async ({ context, page }) => {
    const peer = await context.newPage();
    const later = timing === 'later time';
    await open(page, peer, later ? 10 : 0);
    const initial = await board(peer, slot);
    const blocked = await blockReads(page, 'ml:game:' + slot);
    await page.keyboard.press(original.solution[0]);
    await drain(page);
    await expect(page.locator('.solved .time')).toContainText(later ? '0:10' : '0:00');
    await page.clock.setFixedTime(at(later ? 12 : 0));
    await page.getByRole('button', { name: 'Undo' }).click();
    await drain(page);
    await expect(first(page)).toHaveText('');
    await page.evaluate(() => { delete document.body.dataset.readDenied; });
    await peer.clock.setFixedTime(at(later ? 20 : 0));
    await peer.keyboard.press('1');
    await drain(peer);
    await expect(page.locator('body')).toHaveAttribute('data-read-denied', 'yes');
    await peer.clock.setFixedTime(at(later ? 30 : 0));
    await blocked.evaluate(restore => restore());
    // The failed finish collides with the peer's digit on departure.
    // Simulate a cached document that misses the peer's Undo.
    const back = await page.evaluateHandle(() => {
      const skip = (event: StorageEvent) => event.stopImmediatePropagation();
      window.addEventListener('storage', skip, true);
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
      return () => {
        window.removeEventListener('storage', skip, true);
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      };
    });
    expect((await board(peer, slot)).cells[0]).toBe(1);
    await peer.getByRole('button', { name: 'Undo' }).click();
    await drain(peer);
    expect(await board(peer, slot)).toEqual({ ...initial, elapsedMs: later ? 30000 : 0 });
    await back.evaluate(show => show());
    await expect(first(page)).toHaveText('');
    await expect(page.locator('.solved')).toHaveCount(0);
    expect(await wins(page, 'daily')).toBe(0);
    for (const seconds of [45, 50]) {
      await page.clock.setFixedTime(at(seconds));
      await expect(page.getByRole('timer')).toContainText('0:' + seconds);
    }
    await page.getByRole('button', { name: 'Redo' }).click();
    await drain(page);
    await expect(page.locator('.solved .time')).toContainText('0:50');
    expect(await shareWinningTime(page)).toContain(' · 0:50 · ');
    await page.reload();
    await expect(page.locator('.solved .time')).toContainText('0:50');
    expect(await wins(page, 'daily')).toBe(1);
  });
}

for (const active of [true, false]) {
  const presence = active ? 'stays' : 'leaves';
  test('two unsaved daily games use the active start when the first player ' + presence, async ({ context, page }) => {
    await page.clock.setFixedTime(at(0));
    await page.goto('/daily');
    const link = page.locator('a[href="/daily/sudoku"]');
    await expect(link).toBeVisible();
    const key = 'ml:game:' + slot;
    await failNextWrite(page, key);
    await link.click();
    await expect(first(page)).toBeVisible();
    await expect(page.locator('body')).toHaveAttribute('data-failed', key);
    await page.clock.setFixedTime(at(30));
    await expect(page.getByRole('timer')).toContainText('0:30');
    if (!active) {
      await failNextWrite(page, key);
      await page.goto('/robots.txt');
    }
    const peer = await context.newPage();
    await prepareUnsavedDaily(peer);
    expect(await peer.evaluate(k => localStorage.getItem(k), key)).toBeNull();
    await peer.evaluate(() => { document.body.dataset.allowSave = 'yes'; });
    await peer.clock.setFixedTime(at(35));
    await peer.keyboard.press(original.solution[0]);
    const time = active ? '0:35' : '0:05';
    await expect(peer.locator('.solved .time')).toContainText(time);
    expect(await shareWinningTime(peer)).toContain(' · ' + time + ' · ');
    expect(await wins(peer, 'daily')).toBe(1);
    await peer.reload();
    await expect(peer.locator('.solved .time')).toContainText(time);
  });
}

for (const action of ['first edit', 'reload', 'delayed departure']) {
  test('a fresh daily ignores an old clock before deletion reaches another tab, ' + action, async ({ context, page }) => {
    const winner = await context.newPage();
    const key = 'ml:game:' + slot;
    await page.addInitScript(k => {
      window.addEventListener('storage', event => {
        if (event.key === k && document.body.dataset.delay) {
          event.stopImmediatePropagation();
          document.body.dataset.delayed = event.newValue ? 'reopened' : 'removed';
        }
      }, { capture: true });
    }, key);
    await open(page, winner);
    await winner.clock.setFixedTime(at(30));
    await winner.keyboard.press(original.solution[0]);
    await expect(winner.locator('.solved .time')).toHaveText('Time 0:30');
    await drain(winner);
    await page.evaluate(() => { document.body.dataset.delay = 'yes'; });
    await winner.clock.setFixedTime(at(86400));
    await winner.goto('/daily/sudoku');
    await expect(winner.getByRole('grid')).toBeVisible();
    await expect(page.locator('body')).toHaveAttribute('data-delayed', 'removed');
    const playing = () => winner.evaluate(async k =>
      (await navigator.locks.query()).held?.filter(lock => lock.name?.startsWith('ml:playing:') && lock.name.includes(k)).length, key);
    expect(await playing()).toBe(1);
    const fresh = await context.newPage();
    await fresh.goto(url);
    await first(fresh).click();
    await expect(page.locator('body')).toHaveAttribute('data-delayed', 'reopened');
    expect(await board(fresh, slot)).toMatchObject({ elapsedMs: 0, solved: false, recorded: false });
    if (action === 'reload') {
      await fresh.reload();
      await first(fresh).click();
    }
    expect(await playing()).toBe(2);
    if (action === 'delayed departure') {
      await page.locator('header a[href="/daily"]').click();
      await expect(page.locator('a[href="/daily/sudoku"]')).toBeVisible();
      await drain(page);
      expect((await board(fresh, slot)).elapsedMs).toBe(0);
    }
    await fresh.clock.setFixedTime(at(86405));
    await fillSudoku(fresh, 0);
    await expect(fresh.locator('.solved .time')).toHaveText('Time 0:05');
    expect(await shareWinningTime(fresh)).toContain(' · 0:05 · ');
    const stats = await fresh.evaluate(() => JSON.parse(localStorage.getItem('ml:stats')!)['sudoku:daily']);
    expect(stats).toEqual({ solved: 2, totalMs: 35000, bestMs: 5000 });
    await fresh.reload();
    await expect(fresh.locator('.solved .time')).toHaveText('Time 0:05');
  });
}

test('pruning retires an unsaved daily even when that tab missed every storage event', async ({ context, page }) => {
  const key = 'ml:game:' + slot;
  await page.clock.setFixedTime(at(0));
  await page.addInitScript(k => {
    window.addEventListener('storage', event => {
      if (event.key === k) {
        event.stopImmediatePropagation();
        if (event.newValue === null) document.body.dataset.removed = 'yes';
      }
    }, { capture: true });
  }, key);
  await page.goto('/daily');
  const link = page.locator('a[href="/daily/sudoku"]');
  await expect(link).toBeVisible();
  await failNextWrite(page, key);
  await link.click();
  await expect(first(page)).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-failed', key);

  const winner = await context.newPage();
  await winner.clock.setFixedTime(at(30));
  await winner.goto(url);
  await first(winner).click();
  await fillSudoku(winner, 0);
  await expect(winner.locator('.solved .time')).toHaveText('Time 0:30');
  await winner.clock.setFixedTime(at(86400));
  await winner.goto('/daily/sudoku');
  await expect(winner.getByRole('grid')).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-removed', 'yes');

  const fresh = await context.newPage();
  await fresh.goto(url);
  await first(fresh).click();
  await fresh.clock.setFixedTime(at(86405));
  await fresh.keyboard.press(original.solution[0]);
  await drain(fresh);
  expect((await board(fresh, slot)).elapsedMs).toBe(5000);
  await page.locator('header a[href="/daily"]').click();
  await expect(link).toBeVisible();
  await drain(page);
  expect((await board(fresh, slot)).elapsedMs).toBe(5000);
  expect(await wins(fresh, 'daily')).toBe(1);
});

test('a reload sees the active unsaved clock after a denied insertion read', async ({ context, page }) => {
  const peer = await context.newPage();
  await shareAnUntouchedDaily(page, peer, true);
  await peer.reload();
  await first(peer).click();
  await peer.clock.setFixedTime(at(35));
  await fillSudoku(peer, 0);
  await expect(peer.locator('.solved .time')).toHaveText('Time 0:35');
  expect(await shareWinningTime(peer)).toContain(' · 0:35 · ');
  expect(await board(peer, slot)).toMatchObject({ elapsedMs: 35000, recorded: true });
  expect(await wins(peer, 'daily')).toBe(1);
});

async function shareAnUntouchedDaily(page: Page, peer: Page, denyRead: boolean) {
  const key = 'ml:game:' + slot;
  await page.clock.setFixedTime(at(0));
  await page.goto('/daily');
  const link = page.locator('a[href="/daily/sudoku"]');
  await expect(link).toBeVisible();
  await failNextWrite(page, key);
  await link.click();
  await first(page).click();
  await drain(page);
  await expect(page.locator('body')).toHaveAttribute('data-failed', key);
  expect(await page.evaluate(k => localStorage.getItem(k), key)).toBeNull();
  await page.clock.setFixedTime(at(30));
  await expect(page.getByRole('timer')).toContainText('0:30');
  await page.evaluate(key => {
    window.addEventListener('storage', e => {
      if (e.key === key && e.oldValue === null && e.newValue) document.body.dataset.inserted = 'yes';
    });
  }, key);
  const reads = denyRead && await blockReads(page, key);
  await peer.goto(url);
  await first(peer).click();
  await expect(page.locator('body')).toHaveAttribute('data-inserted', 'yes');
  if (reads) {
    await expect(page.locator('body')).toHaveAttribute('data-read-denied', 'yes');
    await reads.evaluate(restore => restore());
  }
  expect((await board(peer, slot)).cells.join('')).toBe(original.instance);
}

for (const access of ['readable', 'unreadable']) {
  for (const action of ['leaves', 'stays']) {
    test('a second tab keeps the time when the first player ' + action + ' after an initially ' + access + ' insertion', async ({ context, page }) => {
      const peer = await context.newPage();
      await shareAnUntouchedDaily(page, peer, access === 'unreadable');
      if (action === 'leaves') {
        await page.locator('header a[href="/daily"]').click();
        await expect(page.locator('a[href="/daily/sudoku"]')).toBeVisible();
        await drain(page);
        await expect.poll(() => board(peer, slot)).toMatchObject({ elapsedMs: 30000 });
        await peer.reload();
        await first(peer).click();
      }
      await peer.clock.setFixedTime(at(35));
      await fillSudoku(peer, 0);
      await expect(peer.locator('.solved .time')).toContainText('0:35');
      expect(await shareWinningTime(peer)).toContain(' · 0:35 · ');
      await peer.reload();
      await expect(peer.locator('.solved .time')).toContainText('0:35');
      expect(await board(peer, slot)).toMatchObject({ elapsedMs: 35000, recorded: true });
      const stats = await peer.evaluate(() => JSON.parse(localStorage.getItem('ml:stats')!)['sudoku:daily']);
      expect(stats).toEqual({ solved: 1, totalMs: 35000, bestMs: 35000 });
    });
  }

  test('pagehide and pageshow keep the next digit after an initially ' + access + ' insertion', async ({ context, page }) => {
    const peer = await context.newPage();
    await shareAnUntouchedDaily(page, peer, access === 'unreadable');
    await returnToPage(page);
    const target = page.locator('[data-cell="4"]');
    await target.click();
    await page.keyboard.press('9');
    await drain(page);
    await expect(peer.locator('[data-cell="4"]')).toHaveText('9');
    await expect(target).toHaveText('9');
    await page.getByRole('button', { name: 'Undo' }).click();
    await drain(page);
    await expect(target).toHaveText('');
    await page.getByRole('button', { name: 'Redo' }).click();
    await drain(page);
    await page.reload();
    await expect(target).toHaveText('9');
    expect((await board(page, slot)).cells[4]).toBe(9);
    expect(await wins(page, 'daily')).toBe(0);
  });
}

test('pageshow restores a peer digit missed before storage recovered', async ({ context, page }) => {
  const peer = await context.newPage();
  await shareAnUntouchedDaily(page, peer, true);
  await page.evaluate(() => { delete document.body.dataset.readDenied; });
  const reads = await blockReads(page, 'ml:game:' + slot);
  await peer.keyboard.press('1');
  await drain(peer);
  await expect(page.locator('body')).toHaveAttribute('data-read-denied', 'yes');
  await expect(first(page)).toHaveText('');
  await reads.evaluate(restore => restore());
  await returnToPage(page);
  await expect(first(page)).toHaveText('1');
  await page.locator('[data-cell="4"]').click();
  await page.keyboard.press('9');
  await drain(page);
  await page.reload();
  await expect(first(page)).toHaveText('1');
  await expect(page.locator('[data-cell="4"]')).toHaveText('9');
});

test('a denied read of the first peer save still lets the next digit survive reload', async ({ context, page }) => {
  const peer = await context.newPage();
  await page.clock.setFixedTime(at(0));
  await prepareUnsavedDaily(page);
  const reads = await blockReads(page, 'ml:game:' + slot);
  await page.evaluate(() => { document.body.dataset.allowSave = 'yes'; });
  await peer.goto(url);
  await first(peer).click();
  await expect(page.locator('body')).toHaveAttribute('data-read-denied', 'yes');
  await page.keyboard.press('2');
  await drain(page);
  await expect(first(page)).toHaveText('2');
  expect((await board(peer, slot)).cells[0]).toBe(0);
  await reads.evaluate(restore => restore());
  await peer.keyboard.press('1');
  await expect(first(page)).toHaveText('1');
  const next = page.locator('[data-cell="4"]');
  await next.click();
  await page.keyboard.press('9');
  await drain(page);
  await page.reload();
  await expect(first(page)).toHaveText('1');
  await expect(next).toHaveText('9');
  expect(await wins(page, 'daily')).toBe(0);
});

test('the next digit survives recovery if the peer only opened the same daily', async ({ context, page }) => {
  const peer = await context.newPage();
  await page.clock.setFixedTime(at(0));
  await prepareUnsavedDaily(page);
  const reads = await blockReads(page, 'ml:game:' + slot);
  await peer.goto(url);
  await first(peer).click();
  await expect(page.locator('body')).toHaveAttribute('data-read-denied', 'yes');
  expect((await board(peer, slot)).cells.join('')).toBe(original.instance);
  await reads.evaluate(restore => restore());
  await page.evaluate(() => { document.body.dataset.allowSave = 'yes'; });
  await page.keyboard.press('2');
  await drain(page);
  await expect(first(peer)).toHaveText('2');
  await page.reload();
  await expect(first(page)).toHaveText('2');
  expect((await board(page, slot)).cells.join('')).toBe('2' + original.solution.slice(1));
  expect(await wins(page, 'daily')).toBe(0);
});

test('a win during denied reads follows the counted time and Undo after recovery', async ({ context, page }) => {
  const peer = await context.newPage();
  await page.clock.setFixedTime(at(0));
  await prepareUnsavedDaily(page);
  await prepareUnsavedDaily(peer);
  const reads = await blockReads(page, 'ml:game:' + slot);
  for (const tab of [page, peer]) await tab.evaluate(() => { document.body.dataset.allowSave = 'yes'; });
  await peer.clock.setFixedTime(at(10));
  await peer.keyboard.press('1');
  await expect(page.locator('body')).toHaveAttribute('data-read-denied', 'yes');
  await page.clock.setFixedTime(at(20));
  await page.keyboard.press(original.solution[0]);
  await expect(page.locator('.solved .time')).toContainText('0:20');
  expect(await wins(peer, 'daily')).toBe(0);
  await reads.evaluate(restore => restore());
  await peer.clock.setFixedTime(at(30));
  await first(peer).click();
  await peer.keyboard.press(original.solution[0]);
  await expect(page.locator('.solved .time')).toContainText('0:30');
  expect(await shareWinningTime(page)).toContain(' · 0:30 · ');
  await peer.getByRole('button', { name: 'Undo' }).click();
  await expect(first(page)).toHaveText('1');
  await expect(page.locator('.solved')).toHaveCount(0);
  await page.reload();
  await expect(first(page)).toHaveText('1');
  expect(await board(page, slot)).toMatchObject({ elapsedMs: 30000, recorded: true, solved: false });
  expect(await wins(page, 'daily')).toBe(1);
});

test('a queued departure cannot recreate a daily after a denied read of the first win', async ({ context, page }) => {
  const peer = await context.newPage();
  const holder = await context.newPage();
  await holder.goto('/');
  await page.clock.setFixedTime(at(0));
  await prepareUnsavedDaily(page);
  await prepareUnsavedDaily(peer);
  await page.clock.setFixedTime(at(10));
  await page.keyboard.press(original.solution[0]);
  await expect(page.locator('.solved .time')).toContainText('0:10');
  const key = 'ml:game:' + slot;
  expect(await page.evaluate(k => localStorage.getItem(k), key)).toBeNull();
  const reads = await blockReads(page, key);
  for (const tab of [page, peer]) await tab.evaluate(() => { document.body.dataset.allowSave = 'yes'; });
  await peer.clock.setFixedTime(at(30));
  await peer.keyboard.press(original.solution[0]);
  await expect(peer.locator('.solved .time')).toContainText('0:30');
  await expect(page.locator('body')).toHaveAttribute('data-read-denied', 'yes');
  const gate = await holdSave(holder);
  await gate.evaluate(state => state.acquired);
  await page.locator('header a[href="/daily"]').click();
  await expect(page.locator('a[href="/daily/sudoku"]')).toBeVisible();
  expect(await saveOrder(holder)).toEqual([false]);
  await peer.clock.setFixedTime(at(86400));
  await peer.goto('/daily/sudoku');
  await expect.poll(() => holder.evaluate(k => localStorage.getItem(k), key)).toBeNull();
  await reads.evaluate(restore => restore());
  await gate.evaluate(state => state.release());
  await drain(page);
  await expect(peer.getByRole('grid')).toBeVisible();
  await page.reload();
  await expect(page.locator('a[href="/daily/sudoku"]')).toBeVisible();
  const stats = await page.evaluate(() => JSON.parse(localStorage.getItem('ml:stats')!)['sudoku:daily']);
  expect(stats).toEqual({ solved: 1, totalMs: 30000, bestMs: 30000 });
  expect(await page.evaluate(k => localStorage.getItem(k), key)).toBeNull();
});

async function delayClockQuery(page: Page) {
  await page.addInitScript(() => {
    const query = LockManager.prototype.query;
    LockManager.prototype.query = async function () {
      LockManager.prototype.query = query;
      const locks = await query.call(this);
      document.body.dataset.joining = 'yes';
      await new Promise(resolve => window.addEventListener('resume-query', resolve, { once: true }));
      return locks;
    };
  });
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-joining', 'yes');
}

for (const state of ['finished', 'unfinished', 'joining']) {
  test('a reopened daily starts its own clock while the ' + state + ' tab stays open', async ({ context, page }) => {
    const winner = await context.newPage();
    await open(page, winner);
    if (state === 'joining') await delayClockQuery(page);
    await winner.clock.setFixedTime(at(30));
    await winner.keyboard.press(original.solution[0]);
    await expect(winner.locator('.solved .time')).toContainText('0:30');
    if (state === 'finished') {
      await page.keyboard.press(original.solution[0]);
      await expect(page.locator('.solved .time')).toContainText('0:30');
    }
    await winner.clock.setFixedTime(at(86400));
    await winner.goto('/daily/sudoku');
    await expect(winner.getByRole('grid')).toBeVisible();
    const key = 'ml:game:' + slot;
    await expect.poll(() => page.evaluate(k => localStorage.getItem(k), key)).toBeNull();
    const fresh = await context.newPage();
    await fresh.goto(url);
    await first(fresh).click();
    await page.waitForFunction(k => !!localStorage.getItem(k), key);
    await drain(page);
    expect(await board(fresh, slot)).toMatchObject({ elapsedMs: 0, solved: false, recorded: false });
    await fresh.reload();
    await first(fresh).click();
    if (state === 'joining') {
      await page.evaluate(() => window.dispatchEvent(new Event('resume-query')));
      await expect(first(page)).toBeVisible();
    }
    await fresh.clock.setFixedTime(at(86405));
    await fillSudoku(fresh, 0);
    await expect(fresh.locator('.solved .time')).toContainText('0:05');
    expect(await shareWinningTime(fresh)).toContain(' · 0:05 · ');
    const stats = await fresh.evaluate(() => JSON.parse(localStorage.getItem('ml:stats')!)['sudoku:daily']);
    expect(stats).toEqual({ solved: 2, totalMs: 35000, bestMs: 5000 });
    await fresh.reload();
    await expect(fresh.locator('.solved .time')).toContainText('0:05');
    expect(await board(fresh, slot)).toMatchObject({ elapsedMs: 5000, recorded: true });
  });
}
