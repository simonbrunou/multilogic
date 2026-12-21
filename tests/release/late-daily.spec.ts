import { expect, test, type Page } from '@playwright/test';
import { board, date, holdSave, saveOrder, shareWinningTime } from './session-fixtures';

test.use({ serviceWorkers: 'block' });

const slot = 'daily:kakuro:' + date;
const key = 'ml:game:' + slot;
const url = '/daily/kakuro#kakuro:' + date;
const at = (seconds: number) => new Date(Date.parse(date + 'T12:00:00Z') + seconds * 1000);

async function enter(tab: Page, cell: number, digit: string) {
  await tab.locator('[data-cell="' + cell + '"]').click();
  await tab.keyboard.press(digit);
}

async function drain(tab: Page) {
  await tab.evaluate(() => navigator.locks.request('ml:save', () => {}));
}

async function firstThree(tab: Page) {
  await enter(tab, 22, '3');
  await enter(tab, 23, '1');
  await enter(tab, 28, '6');
  await drain(tab);
}

async function missEvents(tab: Page) {
  await tab.addInitScript(key => {
    window.addEventListener('storage', e => {
      if (e.key !== key) return;
      e.stopImmediatePropagation();
      if (e.newValue === null) document.body.dataset.deleted = 'yes';
    }, { capture: true });
  }, key);
}

async function leave(tab: Page) {
  await tab.locator('header a[href="/daily"]').click();
  await expect(tab.locator('a[href="/daily/kakuro"]')).toBeVisible();
}

for (const recovery of ['first digit', 'winning digit', 'retry on departure']) {
  test('a daily clock survives unreadable storage until the ' + recovery, async ({ context, page }) => {
    await page.clock.setFixedTime(at(0));
    // The first player cannot send a correction in response to a peer edit.
    await missEvents(page);
    await page.goto(url);
    await expect(page.getByRole('grid')).toBeVisible();
    await page.clock.setFixedTime(at(30));
    await expect(page.getByRole('timer')).toContainText('0:30');
    const peer = await context.newPage();
    await peer.addInitScript(key => {
      if (sessionStorage.getItem('tried')) return;
      sessionStorage.setItem('tried', 'yes');
      const read = Storage.prototype.getItem;
      Storage.prototype.getItem = function (k) {
        if (k === key && this === localStorage && !document.body.dataset.readable) {
          document.body.dataset.denied = 'yes';
          throw new DOMException('Unavailable', 'SecurityError');
        }
        return read.call(this, k);
      };
    }, key);
    await peer.goto(url);
    await expect(peer.getByRole('grid')).toBeVisible();
    await expect(peer.locator('body')).toHaveAttribute('data-denied', 'yes');
    const recover = () => peer.evaluate(() => { document.body.dataset.readable = 'yes'; });
    await peer.clock.setFixedTime(at(35));
    if (recovery === 'first digit') await recover();
    await firstThree(peer);
    const before = await board(page, slot);
    expect(before.elapsedMs).toBe(recovery === 'first digit' ? 35000 : 0);

    if (recovery === 'retry on departure') {
      await enter(peer, 29, '2');
      await expect(peer.locator('.solved .time')).toBeVisible();
      await drain(peer);
      expect(await page.evaluate(() => localStorage.getItem('ml:stats'))).toBeNull();
      await peer.clock.setFixedTime(at(45));
      await recover();
      await leave(peer);
      await drain(peer);
      expect(await board(peer, slot)).toMatchObject({ solved: true, recorded: true });
      await peer.goto(url);
    } else {
      await recover();
      const gate = await holdSave(page);
      await gate.evaluate(lock => lock.acquired);
      await enter(peer, 29, '2');
      await expect.poll(() => saveOrder(page)).toEqual([false]);
      await peer.clock.setFixedTime(at(45));
      await gate.evaluate(lock => lock.release());
    }
    await expect(peer.locator('.solved .time')).toHaveText('Time 0:35');
    expect(await shareWinningTime(peer)).toContain(' · 0:35 · ');
    expect(await board(peer, slot)).toMatchObject({ elapsedMs: 35000, solved: true, recorded: true });
    const stats = await peer.evaluate(() => JSON.parse(localStorage.getItem('ml:stats')!)['kakuro:daily']);
    expect(stats).toEqual({ solved: 1, totalMs: 35000, bestMs: 35000 });
    await peer.reload();
    await expect(peer.locator('.solved .time')).toHaveText('Time 0:35');
  });
}

for (const removed of [true, false]) {
  const result = removed ? 'keeps a pruned slot empty' : 'saves the unfinished board';
  test('leaving an unsaved daily while writes are queued ' + result, async ({ context, page }) => {
    await page.clock.setFixedTime(at(0));
    await missEvents(page);
    await page.addInitScript(key => {
      const put = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, value) {
        if (k !== key || this !== localStorage) return put.call(this, k, value);
        Storage.prototype.setItem = put;
        document.body.dataset.failed = 'yes';
        throw new DOMException('Full', 'QuotaExceededError');
      };
    }, key);
    await page.goto(url);
    await expect(page.getByRole('grid')).toBeVisible();
    await expect(page.locator('body')).toHaveAttribute('data-failed', 'yes');
    const holder = await context.newPage();
    await holder.goto('/');
    await page.clock.setFixedTime(at(35));
    const peer = await context.newPage();
    if (removed) {
      await peer.goto(url);
      await firstThree(peer);
      await enter(peer, 29, '2');
      await expect(peer.locator('.solved .time')).toHaveText('Time 0:35');
      await drain(peer);
    }
    const gate = await holdSave(holder);
    await gate.evaluate(lock => lock.acquired);
    await leave(page);
    await expect.poll(() => saveOrder(holder)).toEqual([false]);
    await expect.poll(() => holder.evaluate(async k =>
      (await navigator.locks.query()).held?.some(lock => lock.name?.startsWith('ml:playing:') && lock.name.includes(k)), key)
    ).toBe(false);
    if (removed) {
      await peer.clock.setFixedTime(at(86400));
      await peer.goto('/daily/kakuro');
      await expect(page.locator('body')).toHaveAttribute('data-deleted', 'yes');
    }
    await gate.evaluate(lock => lock.release());
    await drain(page);
    if (removed) {
      expect(await page.evaluate(k => localStorage.getItem(k), key)).toBeNull();
      const stats = await page.evaluate(() => JSON.parse(localStorage.getItem('ml:stats')!)['kakuro:daily']);
      expect(stats).toEqual({ solved: 1, totalMs: 35000, bestMs: 35000 });
    } else {
      expect(await board(page, slot)).toMatchObject({ elapsedMs: 35000, solved: false, recorded: false });
    }
  });
}
