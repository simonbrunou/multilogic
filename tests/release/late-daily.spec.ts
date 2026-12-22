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

async function joinWithoutReads(page: Page) {
  await page.clock.setFixedTime(at(0));
  // The first player cannot send a correction in response to a peer edit.
  await missEvents(page);
  await page.goto(url);
  await expect(page.getByRole('grid')).toBeVisible();
  await page.clock.setFixedTime(at(30));
  await expect(page.getByRole('timer')).toContainText('0:30');
  const peer = await page.context().newPage();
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
  return { peer, recover };
}

for (const recovery of ['first digit', 'winning digit', 'retry on departure']) {
  test('a daily clock survives unreadable storage until the ' + recovery, async ({ page }) => {
    const { peer, recover } = await joinWithoutReads(page);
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

for (const retry of ['Undo', 'pagehide', 'pagehide after Undo', 'pagehide after Redo']) {
  test('the board shows the accepted finish time on a retry at ' + retry, async ({ page }) => {
    const { peer, recover } = await joinWithoutReads(page);
    await firstThree(peer);
    await enter(peer, 29, '2');
    await drain(peer);
    await expect(peer.locator('.solved .time')).toHaveText('Time 0:05');
    const undo = peer.getByRole('button', { name: 'Undo', exact: true });
    const redo = peer.getByRole('button', { name: 'Redo', exact: true });
    await peer.clock.setFixedTime(at(45));
    if (retry === 'Undo') await recover();
    if (retry !== 'pagehide') {
      await undo.click();
      await drain(peer);
      await expect(peer.locator('.solved')).toBeHidden();
    }
    if (retry === 'pagehide after Redo') {
      await peer.clock.setFixedTime(at(47));
      await redo.click();
      await drain(peer);
      await expect(peer.locator('.solved .time')).toHaveText('Time 0:05');
    }
    if (retry !== 'Undo') {
      expect(await page.evaluate(() => localStorage.getItem('ml:stats'))).toBeNull();
      await peer.clock.setFixedTime(at(50));
      await recover();
      await peer.evaluate(() => {
        window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      });
    }
    const solved = retry === 'pagehide' || retry === 'pagehide after Redo';
    expect(await board(peer, slot)).toMatchObject({ elapsedMs: 35000, solved, recorded: true });
    await expect(peer.getByRole('timer')).toContainText('0:35');
    if (!solved) {
      await expect(peer.locator('.solved')).toBeHidden();
      await redo.click();
      await drain(peer);
    }
    await expect(undo).toBeEnabled();
    await expect(peer.locator('.solved .time')).toHaveText('Time 0:35');
    expect(await shareWinningTime(peer)).toContain(' · 0:35 · ');
    await peer.clock.setFixedTime(at(55));
    await undo.click();
    await drain(peer);
    await expect(peer.locator('[data-cell="29"]')).toHaveText('');
    await expect(peer.locator('.solved')).toBeHidden();
    await expect(peer.getByRole('timer')).toContainText('0:35');
    await redo.click();
    await drain(peer);
    await expect(peer.locator('[data-cell="29"]')).toHaveText('2');
    await expect(peer.locator('.solved .time')).toHaveText('Time 0:35');
    await peer.reload();
    await expect(peer.locator('.solved .time')).toHaveText('Time 0:35');
    const stats = await peer.evaluate(() => JSON.parse(localStorage.getItem('ml:stats')!)['kakuro:daily']);
    expect(stats).toEqual({ solved: 1, totalMs: 35000, bestMs: 35000 });
  });
}

async function blockFirstSave(page: Page, denyReads: boolean) {
  await page.addInitScript(({ key, denyReads }) => {
    if (sessionStorage.getItem('tried')) return;
    sessionStorage.setItem('tried', 'yes');
    const method = denyReads ? 'getItem' : 'setItem';
    const blocked = new Proxy(Storage.prototype[method], {
      apply(target, receiver, args) {
        if (receiver !== localStorage || args[0] !== key || document.body.dataset.retry) {
          return Reflect.apply(target, receiver, args);
        }
        document.body.dataset.failed = method;
        throw new DOMException('Unavailable', denyReads ? 'SecurityError' : 'QuotaExceededError');
      }
    });
    Object.defineProperty(Storage.prototype, method, { value: blocked });
  }, { key, denyReads });
}

async function failFirstSave(page: Page, denyReads: boolean) {
  await blockFirstSave(page, denyReads);
  await page.goto(url);
  await expect(page.getByRole('grid')).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-failed', denyReads ? 'getItem' : 'setItem');
}

for (const failure of ['denied reads', 'full storage']) {
  test('Redo survives a rejected retry after starting with ' + failure, async ({ context, page }) => {
    await page.clock.setFixedTime(at(0));
    const peer = await context.newPage();
    await peer.goto('/');
    await missEvents(page);
    await failFirstSave(page, failure === 'denied reads');
    await page.clock.setFixedTime(at(10));
    await firstThree(page);
    await enter(page, 29, '2');
    await drain(page);
    await expect(page.locator('.solved .time')).toHaveText('Time 0:10');
    const digits = [[22, 3], [23, 1], [28, 6], [29, 2]];
    await page.clock.setFixedTime(at(12));
    for (const [index] of digits.toReversed()) {
      await page.getByRole('button', { name: 'Undo' }).click();
      await drain(page);
      await expect(page.locator('[data-cell="' + index + '"]')).toHaveText('');
    }
    expect(await peer.evaluate(k => localStorage.getItem(k), key)).toBeNull();
    await page.clock.setFixedTime(at(20));
    await peer.goto(url);
    await enter(peer, 29, '4');
    await drain(peer);
    await page.clock.setFixedTime(at(30));
    await page.evaluate(() => {
      document.body.dataset.retry = 'yes';
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    });
    expect((await board(peer, slot)).cells[29]).toBe(4);
    await peer.getByRole('button', { name: 'Undo' }).click();
    await drain(peer);
    expect((await board(peer, slot)).cells[29]).toBe(0);
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    await page.clock.setFixedTime(at(50));
    await expect(page.getByRole('timer')).toContainText('0:50');
    expect(await page.evaluate(() => localStorage.getItem('ml:stats'))).toBeNull();
    for (const [index, digit] of digits) {
      await page.getByRole('button', { name: 'Redo' }).click();
      await drain(page);
      await expect(page.locator('[data-cell="' + index + '"]')).toHaveText(String(digit));
      expect((await board(page, slot)).cells[index]).toBe(digit);
    }
    await expect(page.locator('.solved .time')).toHaveText('Time 0:50');
    expect(await shareWinningTime(page)).toContain(' · 0:50 · ');
    await page.reload();
    await expect(page.locator('.solved .time')).toHaveText('Time 0:50');
    const stats = await page.evaluate(() => JSON.parse(localStorage.getItem('ml:stats')!)['kakuro:daily']);
    expect(stats).toEqual({ solved: 1, totalMs: 50000, bestMs: 50000 });
  });
}

for (const scenario of ['equal clocks', 'a longer clock', 'a failed win']) {
  test('Redo survives both active tabs undoing after a failed first save with ' + scenario, async ({ context, page }) => {
    await page.clock.setFixedTime(at(0));
    const other = await context.newPage();
    const won = scenario === 'a failed win';
    await failFirstSave(other, !won);
    await page.goto(url);
    await expect(page.getByRole('grid')).toBeVisible();
    await drain(page);
    const original = await board(page, slot);
    const undo = other.getByRole('button', { name: 'Undo', exact: true });
    if (won) {
      await page.clock.setFixedTime(at(10));
      await firstThree(other);
      await enter(other, 29, '2');
      await drain(other);
      await expect(other.locator('.solved .time')).toHaveText('Time 0:10');
      await page.clock.setFixedTime(at(12));
      await undo.click();
      await undo.click();
      await drain(other);
    }
    const gate = await holdSave(page);
    await gate.evaluate(lock => lock.acquired);
    await other.evaluate(() => { document.body.dataset.retry = 'yes'; });
    const equal = scenario === 'equal clocks';
    await page.clock.setFixedTime(at(equal ? 0 : 20));
    await enter(page, 29, '4');
    if (won) await undo.click();
    else await enter(other, 22, '3');
    await expect(other.locator('[data-cell="22"]')).toHaveText('3');
    await page.clock.setFixedTime(at(equal ? 0 : 30));
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await undo.click();
    await expect.poll(() => saveOrder(page)).toEqual([true, false, true, false]);
    await gate.evaluate(lock => lock.release());
    await drain(other);
    await expect(other.locator('[data-cell="22"]')).toHaveText('');
    expect(await board(other, slot)).toEqual({ ...original, elapsedMs: equal ? 0 : 30000 });
    expect(await other.evaluate(() => localStorage.getItem('ml:stats'))).toBeNull();

    await other.clock.setFixedTime(at(50));
    await expect(other.getByRole('timer')).toContainText('0:50');
    const digits = won ? [[22, 3], [23, 1], [28, 6], [29, 2]] : [[22, 3]];
    for (const [index, digit] of digits) {
      await other.getByRole('button', { name: 'Redo', exact: true }).click();
      await drain(other);
      await expect(other.locator('[data-cell="' + index + '"]')).toHaveText(String(digit));
      expect((await board(other, slot)).cells[index]).toBe(digit);
    }
    if (won) {
      await expect(other.locator('.solved .time')).toHaveText('Time 0:50');
      expect(await shareWinningTime(other)).toContain(' · 0:50 · ');
    }
    await other.reload();
    await expect(other.locator('[data-cell="22"]')).toHaveText('3');
    if (won) {
      await expect(other.locator('.solved .time')).toHaveText('Time 0:50');
      const stats = await other.evaluate(() => JSON.parse(localStorage.getItem('ml:stats')!)['kakuro:daily']);
      expect(stats).toEqual({ solved: 1, totalMs: 50000, bestMs: 50000 });
    }
  });
}

test('a queued Redo survives both active tabs undoing before the save lock is released', async ({ context, page }) => {
  await page.clock.setFixedTime(at(0));
  const other = await context.newPage();
  await page.goto(url);
  await expect(page.getByRole('grid')).toBeVisible();
  await failFirstSave(other, true);
  const gate = await holdSave(page);
  await gate.evaluate(lock => lock.acquired);
  await other.evaluate(() => { document.body.dataset.retry = 'yes'; });
  await enter(page, 29, '4');
  await enter(other, 22, '3');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await other.getByRole('button', { name: 'Undo', exact: true }).click();
  await other.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect.poll(() => saveOrder(page)).toEqual([true, false, true, false, false]);
  await gate.evaluate(lock => lock.release());
  await drain(other);
  await expect.poll(async () => (await board(other, slot)).cells[22]).toBe(3);
  await other.reload();
  await expect(other.locator('[data-cell="22"]')).toHaveText('3');
  await expect(other.locator('[data-cell="29"]')).toHaveText('');
});

async function denyAnotherRead(page: Page, other: Page, queuedRedo: boolean) {
  await page.clock.setFixedTime(at(0));
  await page.goto(url);
  await expect(page.getByRole('grid')).toBeVisible();
  await drain(page);
  await failFirstSave(other, true);
  await other.evaluate(() => {
    document.body.dataset.retry = 'yes';
    delete document.body.dataset.failed;
  });

  // Release the moves in order. Pause just before the read that will fail.
  const gate = await holdSave(page);
  await gate.evaluate(lock => lock.acquired);
  await page.clock.setFixedTime(at(20));
  await enter(page, 29, '4');
  await enter(other, 22, '3');
  await page.clock.setFixedTime(at(30));
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  const undo = other.getByRole('button', { name: 'Undo', exact: true });
  if (queuedRedo) await undo.click();
  const pause = await holdSave(page);
  if (queuedRedo) await other.getByRole('button', { name: 'Redo', exact: true }).click();
  else await undo.click();
  const order = queuedRedo ? [true, false, true, false, true, false] : [true, false, true, true, false];
  await expect.poll(() => saveOrder(page)).toEqual(order);
  await gate.evaluate(lock => lock.release());
  await pause.evaluate(lock => lock.acquired);
  await expect.poll(async () => (await board(other, slot)).elapsedMs).toBe(30000);
  await other.evaluate(() => { delete document.body.dataset.retry; });
  await pause.evaluate(lock => lock.release());
  await drain(other);
  await expect(other.locator('body')).toHaveAttribute('data-failed', 'getItem');
  await expect(other.locator('[data-cell="22"]')).toHaveText(queuedRedo ? '3' : '');
  expect((await board(page, slot)).cells[22]).toBe(0);
  await other.evaluate(() => { document.body.dataset.retry = 'yes'; });
}

for (const action of ['Redo', 'a new digit', 'a digit after queued Redo', 'departure after queued Redo']) {
  test('the edit survives a second denied read with ' + action, async ({ context, page }) => {
    const other = await context.newPage();
    const queued = action.includes('queued');
    await denyAnotherRead(page, other, queued);
    await page.clock.setFixedTime(at(50));
    if (action === 'Redo') await other.getByRole('button', { name: 'Redo', exact: true }).click();
    else if (action.startsWith('departure')) {
      await other.evaluate(() => {
        window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      });
    } else await enter(other, 23, '1');
    await drain(other);
    const expected = [queued || action === 'Redo' ? 3 : 0, action.includes('digit') ? 1 : 0];
    await expect.poll(async () => (await board(page, slot)).cells.slice(22, 24)).toEqual(expected);
    expect(await page.evaluate(() => localStorage.getItem('ml:stats'))).toBeNull();
    await other.reload();
    await expect(other.locator('[data-cell="22"]')).toHaveText(expected[0] ? '3' : '');
    await expect(other.locator('[data-cell="23"]')).toHaveText(expected[1] ? '1' : '');
  });
}

// Let the browser revoke the real lock. Deliver its rejection to the
// departing tab only after that tab has had a chance to write.
async function delayRevocation(tab: Page) {
  await tab.addInitScript(key => {
    navigator.locks.request = new Proxy(navigator.locks.request, {
      apply(request, receiver, args) {
        const pending = Reflect.apply(request, receiver, args) as Promise<unknown>;
        if (args[0] !== 'ml:unsaved:' + key) return pending;
        return pending.catch(async error => {
          document.body.dataset.revoked = 'yes';
          await new Promise<void>(resolve => window.addEventListener('deliver-revocation', () => resolve(), { once: true }));
          throw error;
        });
      }
    });
  }, key);
}

for (const { removed, delayed, result } of [
  { removed: true, delayed: false, result: 'keeps a pruned slot empty' },
  { removed: false, delayed: false, result: 'saves the unfinished board' },
  { removed: true, delayed: true, result: 'keeps a pruned slot empty before lock revocation arrives' }
]) {
  test('leaving an unsaved daily while writes are queued ' + result, async ({ context, page }) => {
    await page.clock.setFixedTime(at(0));
    await missEvents(page);
    if (delayed) await delayRevocation(page);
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
      if (delayed) await expect(page.locator('body')).toHaveAttribute('data-revoked', 'yes');
    }
    await gate.evaluate(lock => lock.release());
    await drain(page);
    if (delayed) await page.evaluate(() => window.dispatchEvent(new Event('deliver-revocation')));
    if (removed) {
      expect(await page.evaluate(k => localStorage.getItem(k), key)).toBeNull();
      const stats = await page.evaluate(() => JSON.parse(localStorage.getItem('ml:stats')!)['kakuro:daily']);
      expect(stats).toEqual({ solved: 1, totalMs: 35000, bestMs: 35000 });
    } else {
      expect(await board(page, slot)).toMatchObject({ elapsedMs: 35000, solved: false, recorded: false });
    }
  });
}

// Both tabs finish while the first player's initial save is still missing.
// The peer saves and removes a win before the departing tab retries its finish.
async function pendingWin(page: Page, denied: boolean) {
  await page.clock.setFixedTime(at(0));
  await missEvents(page);
  await delayRevocation(page);
  await failFirstSave(page, denied);
  await page.clock.setFixedTime(at(10));
  await firstThree(page);
  await enter(page, 29, '2');
  await drain(page);
  await expect(page.locator('.solved .time')).toHaveText('Time 0:10');
}

async function pruneWin(page: Page, peer: Page) {
  await expect(peer.locator('.solved .time')).toHaveText('Time 0:35');
  expect(await board(peer, slot)).toMatchObject({ elapsedMs: 35000, solved: true, recorded: true });
  await peer.clock.setFixedTime(at(86400));
  await peer.goto('/daily/kakuro');
  await expect(page.locator('body')).toHaveAttribute('data-deleted', 'yes');
  await expect(page.locator('body')).toHaveAttribute('data-revoked', 'yes');
}

for (const timing of ['before departure', 'while the first win waits', 'during a denied read', 'before pagehide']) {
  test('an unseen daily win counts once when pruned ' + timing, async ({ context, page }) => {
    const denied = timing === 'during a denied read';
    const overlap = timing === 'while the first win waits';
    const hide = timing === 'before pagehide';
    await pendingWin(page, denied);
    const holder = await context.newPage();
    await holder.goto('/');
    expect(await holder.evaluate(k => localStorage.getItem(k), key)).toBeNull();
    await page.clock.setFixedTime(at(30));
    const peer = await context.newPage();
    if (overlap) await failFirstSave(peer, false);
    else await peer.goto(url);
    await firstThree(peer);
    await page.clock.setFixedTime(at(35));
    const first = await holdSave(holder);
    await first.evaluate(lock => lock.acquired);
    await peer.evaluate(() => { document.body.dataset.retry = 'yes'; });
    await enter(peer, 29, '2');
    await expect.poll(() => saveOrder(holder)).toEqual([false]);
    const last = await holdSave(holder);
    await expect.poll(() => saveOrder(holder)).toEqual([false, true]);
    if (overlap) {
      expect(await holder.evaluate(k => localStorage.getItem(k), key)).toBeNull();
      await leave(page);
      await expect.poll(() => saveOrder(holder)).toEqual([false, true, false]);
    }
    await first.evaluate(lock => lock.release());
    await last.evaluate(lock => lock.acquired);
    if (denied) await leave(page);
    await pruneWin(page, peer);
    await page.evaluate(() => { document.body.dataset.retry = 'yes'; });
    if (hide) await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
    if (timing === 'before departure') await leave(page);
    await last.evaluate(lock => lock.release());
    await drain(page);
    await page.evaluate(() => window.dispatchEvent(new Event('deliver-revocation')));
    const afterRetry = await page.evaluate(k => localStorage.getItem(k), key);
    await page.goto(url);
    await expect(page.getByRole('grid')).toBeVisible();
    await page.reload();
    await expect(page.getByRole('grid')).toBeVisible();
    const stats = await page.evaluate(() => JSON.parse(localStorage.getItem('ml:stats')!)['kakuro:daily']);
    expect(stats).toEqual({ solved: 1, totalMs: 35000, bestMs: 35000 });
    expect(afterRetry).toBeNull();
    expect(await board(page, slot)).toMatchObject({ elapsedMs: 0, solved: false, recorded: false });
  });
}

// Model a write from a client that saves only version and data.
async function untagDaily(tab: Page) {
  await tab.evaluate(k => {
    const { version, data } = JSON.parse(localStorage.getItem(k)!);
    localStorage.setItem(k, JSON.stringify({ version, data }));
  }, key);
}

async function startPriorDaily(page: Page, writer: Page, unsaved: boolean) {
  await missEvents(page);
  if (unsaved) return failFirstSave(page, false);
  await writer.goto(url);
  await expect(writer.getByRole('grid')).toBeVisible();
  await drain(writer);
  await writer.goto('/');
  await untagDaily(writer);
  await page.goto(url);
  await expect(page.getByRole('grid')).toBeVisible();
}

async function denyMarker(tab: Page) {
  await tab.addInitScript(marker => {
    const read = Storage.prototype.getItem;
    Storage.prototype.getItem = function (k) {
      if (this === localStorage && k === marker && !sessionStorage.getItem('allow-marker')) {
        document.body.dataset.denied = 'yes';
        throw new DOMException('Unavailable', 'SecurityError');
      }
      return read.call(this, k);
    };
  }, 'ml:pruned:' + slot);
}

for (const condition of ['two untagged saves', 'a late marker read', 'an unsaved start without revocation']) {
  test('two tabs share only the replay time with ' + condition, async ({ context, page }) => {
    const unsaved = condition === 'an unsaved start without revocation';
    const denied = condition === 'a late marker read';
    await page.clock.setFixedTime(at(0));
    const writer = await context.newPage();
    await startPriorDaily(page, writer, unsaved);
    await page.clock.setFixedTime(at(30));
    await writer.goto(url);
    await expect(writer.getByRole('grid')).toBeVisible();
    await page.clock.setFixedTime(at(35));
    await firstThree(writer);
    await enter(writer, 29, '2');
    await drain(writer);
    await expect(writer.locator('.solved .time')).toHaveText('Time 0:35');

    await page.clock.setFixedTime(at(86400));
    if (unsaved) await writer.addInitScript(() => {
      if (sessionStorage.getItem('pruned-without-locks')) return;
      sessionStorage.setItem('pruned-without-locks', 'yes');
      Object.defineProperty(navigator, 'locks', { value: undefined });
    });
    await writer.goto('/daily/kakuro');
    await expect(writer.getByRole('grid')).toBeVisible();
    await expect(page.locator('body')).toHaveAttribute('data-deleted', 'yes');

    await writer.goto('/');
    await writer.goto(url);
    await expect(writer.getByRole('grid')).toBeVisible();
    await drain(writer);
    await writer.goto('/');
    if (!unsaved) await untagDaily(writer);
    const replay = await context.newPage();
    await replay.goto(url);
    await expect(replay.getByRole('grid')).toBeVisible();
    await page.clock.setFixedTime(at(86403));
    if (denied) await denyMarker(writer);
    await writer.goto(url);
    await expect(writer.getByRole('grid')).toBeVisible();
    await page.clock.setFixedTime(at(86405));
    await firstThree(writer);
    if (denied) {
      await expect(writer.locator('body')).toHaveAttribute('data-denied', 'yes');
      await writer.evaluate(() => sessionStorage.setItem('allow-marker', 'yes'));
    }
    await enter(writer, 29, '2');
    await drain(writer);
    await expect(writer.locator('.solved .time')).toHaveText('Time 0:05');
    expect(await shareWinningTime(writer)).toContain(' · 0:05 · ');
    await writer.reload();
    await expect(writer.locator('.solved .time')).toHaveText('Time 0:05');
    expect(await board(writer, slot)).toMatchObject({ elapsedMs: 5000, recorded: true, solved: true });
    const stats = await writer.evaluate(() => JSON.parse(localStorage.getItem('ml:stats')!)['kakuro:daily']);
    expect(stats).toEqual({ solved: 2, bestMs: 5000, totalMs: 40000 });
  });
}

async function shareUnsavedStart(page: Page, delayed: boolean) {
  if (!delayed) return failFirstSave(page, false);
  await denyMarker(page);
  await blockFirstSave(page, false);
  await page.goto(url);
  await expect(page.getByRole('grid')).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-denied', 'yes');
  await page.clock.setFixedTime(at(10));
  await page.evaluate(() => sessionStorage.setItem('allow-marker', 'yes'));
  await enter(page, 22, '3');
  await drain(page);
  await expect(page.locator('body')).toHaveAttribute('data-failed', 'setItem');
}

for (const recovery of ['starting tab', 'winning move', 'retry on departure', 'no peer']) {
  test('the first daily save keeps the time after a late marker read, ' + recovery, async ({ context, page }) => {
    await page.clock.setFixedTime(at(0));
    if (recovery === 'no peer') await page.goto('/');
    else await shareUnsavedStart(page, recovery === 'starting tab');
    await page.clock.setFixedTime(at(30));
    const winner = await context.newPage();
    if (recovery === 'starting tab') await failFirstSave(winner, false);
    else {
      await denyMarker(winner);
      await winner.goto(url);
      await expect(winner.getByRole('grid')).toBeVisible();
      await expect(winner.locator('body')).toHaveAttribute('data-denied', 'yes');
    }
    await winner.clock.setFixedTime(at(35));
    await firstThree(winner);
    expect(await page.evaluate(k => localStorage.getItem(k), key)).toBeNull();
    const allow = () => winner.evaluate(() => {
      sessionStorage.setItem('allow-marker', 'yes');
      document.body.dataset.retry = 'yes';
    });
    const retry = recovery === 'retry on departure';
    if (!retry) await allow();
    await enter(winner, 29, '2');
    await drain(winner);
    if (retry) {
      await expect(winner.locator('.solved .time')).toBeVisible();
      expect(await page.evaluate(() => localStorage.getItem('ml:stats'))).toBeNull();
      await winner.clock.setFixedTime(at(45));
      await allow();
      await leave(winner);
      await drain(winner);
      await winner.goto(url);
    }
    const ms = recovery === 'no peer' ? 5000 : 35000;
    const time = ms === 5000 ? '0:05' : '0:35';
    await expect(winner.locator('.solved .time')).toHaveText('Time ' + time);
    expect(await shareWinningTime(winner)).toContain(' · ' + time + ' · ');
    expect(await board(winner, slot)).toMatchObject({ elapsedMs: ms, solved: true, recorded: true });
    const stats = await winner.evaluate(() => JSON.parse(localStorage.getItem('ml:stats')!)['kakuro:daily']);
    expect(stats).toEqual({ solved: 1, totalMs: ms, bestMs: ms });
    await winner.reload();
    await expect(winner.locator('.solved .time')).toHaveText('Time ' + time);
  });
}

test('leaving an unsaved daily extends the time on a missed peer move', async ({ context, page }) => {
  await page.clock.setFixedTime(at(0));
  await missEvents(page);
  await failFirstSave(page, false);
  const peer = await context.newPage();
  await page.clock.setFixedTime(at(30));
  await peer.goto(url);
  await enter(peer, 22, '4');
  await drain(peer);
  await leave(peer);
  await drain(peer);
  const before = await board(peer, slot);
  expect(before.elapsedMs).toBe(30000);
  expect(before.cells[22]).toBe(4);
  await page.clock.setFixedTime(at(35));
  await expect(page.locator('[data-cell="22"]')).toHaveText('');
  await expect(page.getByRole('timer')).toContainText('0:35');
  await page.evaluate(() => { document.body.dataset.retry = 'yes'; });
  await leave(page);
  await drain(page);
  expect(await board(peer, slot)).toEqual({ ...before, elapsedMs: 35000 });
  await peer.goto(url);
  await expect(peer.locator('[data-cell="22"]')).toHaveText('4');
  await expect(peer.getByRole('timer')).toContainText('0:35');
});
