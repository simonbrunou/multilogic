import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import type { Snapshot } from '../../src/lib/storage';

const today = '2026-12-21';
const previous = '2026-12-20';
const saves = JSON.parse(readFileSync('tests/compat/saves.json', 'utf8'));

test.use({ serviceWorkers: 'block', timezoneId: 'America/Los_Angeles' });

async function values(page: Page, type: string, date: string) {
  return page.evaluate(key => {
    const save: Snapshot = JSON.parse(localStorage.getItem(key)!).data;
    return 'digits' in save ? save.digits : save.cells;
  }, 'ml:game:daily:' + type + ':' + date);
}

for (const type of ['sudoku', 'grecolatin']) {
  test(type + ' keeps a finished daily on immediate Forward to the list', async ({ page }) => {
    await page.clock.setFixedTime(new Date(today + 'T00:15:00Z'));
    const url = '/daily/' + type + '#' + type + ':' + previous;
    const slot = 'daily:' + type + ':' + previous;
    const key = 'ml:game:' + slot;
    const save = structuredClone(saves[slot]);
    const data: Snapshot = save.data;
    if ('cells' in data) {
      data.cells = Array.from(data.solution, Number);
      data.cells[0] = 0;
      data.notes = [];
    } else {
      // One valid construction for the December 20 clues, missing the first digit.
      data.digits = Array.from('1042323104042314231031042', Number);
      data.letters = Array.from('3402113402213404021302134', Number);
      data.digits[0] = -1;
    }
    await page.goto('/');
    await page.evaluate(({ key, save }) => localStorage.setItem(key, JSON.stringify(save)), { key, save });
    await page.goto(url);
    await page.locator('[data-cell="0"]').click();
    if ('cells' in data) await page.keyboard.press(data.solution[0]);
    else await page.locator('.sym-btn').nth(1).click();
    await expect(page.locator('.solved')).toBeVisible();
    const saved = () => page.evaluate(k => JSON.parse(localStorage.getItem(k) ?? 'null')?.data, key);
    const won = await saved();
    expect(won).toMatchObject({ solved: true, recorded: true });
    await page.locator('header a[href="/daily"]').click();
    const list = page.locator('a[href="/daily/' + type + '"]');
    await expect(list).toBeVisible();
    expect(await saved()).toEqual(won);

    // Leave as soon as the board mounts, before a second frame can settle navigation.
    await page.evaluate(() => new Promise<void>(resolve => {
      const observer = new MutationObserver(() => {
        if (document.querySelector('.solved') && document.querySelector('[role=grid]')) {
          observer.disconnect();
          history.forward();
          resolve();
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
      history.back();
    }));
    await expect(page).toHaveURL('/daily');
    await expect(list).toBeVisible();
    await page.evaluate(() => navigator.locks.request('ml:save', () => {}));
    expect(await saved()).toEqual(won);
    await page.goBack();
    await expect(page).toHaveURL(url);
    await expect(page.locator('.solved')).toBeVisible();
    expect(await page.evaluate(t => JSON.parse(localStorage.getItem('ml:stats')!)[t + ':daily'].solved, type)).toBe(1);
  });

  for (const link of ['today', 'dated']) {
    test(type + ' ' + link + ' keeps the UTC save slot through Back and Forward', async ({ page }) => {
      await page.clock.setFixedTime(new Date(today + 'T00:15:00Z'));
      const path = '/daily/' + type;
      const start = path + (link === 'dated' ? '#' + type + ':' + today : '');
      const shared = path + '#' + type + ':' + previous;
      const heading = page.getByRole('heading', { level: 1 });
      const grid = page.getByRole('grid');
      await page.goto(start);
      await expect(heading).toContainText(today);
      await expect(grid).toBeVisible();
      const digits = await values(page, type, today);
      const index = digits.indexOf(type === 'sudoku' ? 0 : -1);
      expect(index).toBeGreaterThanOrEqual(0);
      await page.goto(shared);
      await expect(heading).toContainText(previous);
      await expect(grid).toBeVisible();
      const earlier = await values(page, type, previous);

      await page.goBack();
      await expect(page).toHaveURL(start);
      await expect(heading).toContainText(today);
      const cell = page.locator('[data-cell="' + index + '"]');
      await cell.click();
      if (type === 'sudoku') await page.keyboard.press('8');
      else await page.locator('.sym-btn').first().click();
      digits[index] = type === 'sudoku' ? 8 : 0;
      await expect.poll(() => values(page, type, today)).toEqual(digits);
      await page.goForward();
      await expect(page).toHaveURL(shared);
      await expect(heading).toContainText(previous);
      await expect(grid).toBeVisible();
      expect(await values(page, type, previous)).toEqual(earlier);
      await page.goBack();
      await expect(heading).toContainText(today);
      await expect(type === 'sudoku' ? cell : cell.locator('.digit-token')).toHaveText(type === 'sudoku' ? '8' : '1');
    });
  }
}
