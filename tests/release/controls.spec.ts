import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

for (const focus of ['locked cell', 'playable cell', 'toolbar']) {
  const expected = focus === 'locked cell' ? 'a replacement button' : 'the ' + focus;
  test('a shared Yakuso edit leaves focus on ' + expected, async ({ page, context }) => {
    const url = '/daily/yakuso#yakuso:2026-12-20';
    await page.goto(url);
    await page.locator('[data-cell="0"]').click();
    const other = await context.newPage();
    await other.goto(url);
    const grid = other.getByRole('grid');
    const current = grid.locator('button[aria-current="true"]');
    const target = grid.locator(focus === 'playable cell' ? '[data-cell="6"]' : '[data-cell="1"]');
    await target.press('Enter');
    await expect(target).toBeFocused();
    await expect(target).toHaveAttribute('aria-current', 'true');
    const notes = other.getByRole('button', { name: 'Notes', exact: true });
    if (focus === 'toolbar') await notes.focus();

    await page.keyboard.press('1');
    await expect(grid.locator('[data-cell="1"]')).toHaveCount(0);
    await expect(grid.locator('.auto-zero')).toHaveCount(3);
    await expect(grid.locator('button[tabindex="0"]')).toHaveCount(1);
    if (focus === 'toolbar') {
      await expect(notes).toBeFocused();
      return;
    }
    if (focus === 'playable cell') await expect(target).toBeFocused();
    await expect(current).toBeFocused();
    const before = await current.getAttribute('data-cell');
    await other.keyboard.press('ArrowRight');
    await expect(current).not.toHaveAttribute('data-cell', before!);
    await expect(current).toBeFocused();
  });
}

for (const type of ['sudoku', 'tectonic', 'kakuro', 'yakuso', 'grecolatin']) {
  test(type + ' has one tab stop and moves focus with the arrow keys', async ({ page }) => {
    await page.goto('/daily/' + type + '#' + type + ':2026-12-20');
    const grid = page.getByRole('grid');
    const stop = grid.locator('button[tabindex="0"]');
    await expect(stop).toHaveCount(1);
    const buttons = grid.locator(type === 'grecolatin' ? 'button:not(.given)' : 'button');
    const first = buttons.nth(0);
    const second = buttons.nth(1);
    await first.focus();
    await first.press('Enter');
    await expect(first).toHaveAttribute('aria-current', 'true');
    await first.press('ArrowRight');
    await expect(second).toBeFocused();
    await expect(second).toHaveAttribute('aria-current', 'true');
    await expect(second).toHaveAccessibleName(/.+/);
    await expect(stop).toHaveCount(1);
    await second.press('ArrowLeft');
    await expect(first).toBeFocused();
    await first.press('ArrowDown');
    const lower = await stop.getAttribute('data-cell');
    expect(lower).not.toBe(await first.getAttribute('data-cell'));
    await page.keyboard.press('ArrowUp');
    await expect(first).toBeFocused();
  });

  if (type !== 'grecolatin') {
    test(type + ' displays pencil marks as the player adds and removes them', async ({ page }) => {
      await page.goto('/daily/' + type + '#' + type + ':2026-12-20');
      const cell = page.getByRole('grid').locator('button:not(.given)').first();
      await cell.click();
      await page.getByRole('button', { name: 'Notes', exact: true }).click();
      await page.keyboard.press('2');
      await expect(cell.locator('.notes')).toHaveText('2');
      await page.keyboard.press('1');
      await expect(cell.locator('.notes')).toHaveText('12');
      await expect(cell).toHaveAccessibleName(/Notes 1, 2/);
      await page.keyboard.press('2');
      await expect(cell.locator('.notes')).toHaveText('1');
      await page.keyboard.press('1');
      await expect(cell.locator('.notes')).toHaveCount(0);
      await expect(cell).toHaveAccessibleName(/empty/);
    });
  }
}

test('Sudoku buttons stay inside the board at narrow and wide widths', async ({ page }) => {
  await page.goto('/daily/sudoku#sudoku:2026-12-20');
  const grid = page.getByRole('grid');
  await expect(grid.getByRole('button')).toHaveCount(81);
  for (const width of [320, 1024]) {
    await page.setViewportSize({ width, height: 800 });
    const overflow = await grid.evaluate(board => {
      const { right, bottom } = board.getBoundingClientRect();
      return Math.max(...Array.from(board.querySelectorAll('button'), cell => {
        const bounds = cell.getBoundingClientRect();
        return Math.max(bounds.right - right, bounds.bottom - bottom);
      }));
    });
    expect(overflow).toBeLessThanOrEqual(0);
  }
});

test('a full set of French pencil marks fits a narrow Sudoku cell', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.addInitScript(() => localStorage.setItem('ml:lang', 'fr'));
  await page.goto('/daily/sudoku#sudoku:2026-12-20');
  const cell = page.locator('[data-cell="0"]');
  await cell.click();
  await expect(cell).toHaveAccessibleName('ligne 1, colonne 1, vide');
  const size = await cell.boundingBox();
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  await page.keyboard.type('987654321');
  await expect(cell).toHaveAccessibleName('ligne 1, colonne 1, Notes 1, 2, 3, 4, 5, 6, 7, 8, 9');
  await expect(cell.locator('.notes')).toHaveText('123456789');
  expect(await cell.boundingBox()).toEqual(size);
  const fits = await cell.locator('.notes').evaluate(el =>
    el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth
  );
  expect(fits).toBe(true);
});

for (const [language, wall, across, down, both] of [
  ['en', 'block', 'clue: across 5', 'clue: down 26', 'clue: across 13, down 14'],
  ['fr', 'case noire', 'indice : horizontal 5', 'indice : vertical 26', 'indice : horizontal 13, vertical 14']
]) {
  test('Kakuro labels horizontal and vertical sums in ' + language, async ({ page }) => {
    await page.addInitScript(lang => localStorage.setItem('ml:lang', lang), language);
    await page.goto('/daily/kakuro#kakuro:2026-01-08');
    const grid = page.getByRole('grid');
    const clue = (name: string) => grid.getByRole('gridcell', { name, exact: true });
    await expect(clue(both).locator('text')).toHaveText(['13', '14']);
    await expect(clue(across).locator('text')).toHaveText(['5']);
    await expect(clue(down).locator('text')).toHaveText(['26']);
    await expect(clue(wall).first()).toBeVisible();
    await expect(clue(wall).locator('svg')).toHaveCount(0);
  });
}
