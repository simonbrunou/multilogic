import { expect, test, type Page } from '@playwright/test';
import type { Snapshot } from '../../src/lib/storage';

const today = '2026-12-21';
const previous = '2026-12-20';

test.use({ serviceWorkers: 'block', timezoneId: 'America/Los_Angeles' });

async function values(page: Page, type: string, date: string) {
  return page.evaluate(key => {
    const save: Snapshot = JSON.parse(localStorage.getItem(key)!).data;
    return 'digits' in save ? save.digits : save.cells;
  }, 'ml:game:daily:' + type + ':' + date);
}

for (const type of ['sudoku', 'grecolatin']) {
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
