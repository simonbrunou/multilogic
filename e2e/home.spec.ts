import { test, expect } from '@playwright/test';

test('free play links and language selection fit a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/');
  const games = page.getByRole('navigation', { name: 'Choisissez un casse-tête' });
  await expect(games.getByRole('link')).toHaveCount(5);
  for (const id of ['sudoku', 'tectonic', 'kakuro', 'grecolatin', 'yakuso']) {
    await expect(games.locator(`a[href="/play/${id}"]`)).toBeVisible();
  }
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 320);
  await page.getByRole('combobox', { name: 'Langue' }).selectOption('en');
  await expect(page.getByRole('heading', { name: 'Free play' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Daily challenges' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Language' })).toHaveValue('en');
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 320);
});

test('daily progress matches the daily list and resets at midnight UTC', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-03-20T23:59:00Z') });
  await page.goto('/');
  await expect(page.getByText('0/5 résolu')).toBeVisible();
  await page.evaluate(() => {
    localStorage.setItem('ml:game:daily:grecolatin:2026-03-20', JSON.stringify({
      version: 3, data: { solved: true }
    }));
  });
  await page.reload();
  await expect(page.getByText('1/5 résolu')).toBeVisible();
  await page.getByRole('link', { name: 'Voir les défis' }).click();
  await expect(page.getByRole('link', { name: /Gréco-latin/ })).toContainText('✓');
  await page.getByRole('link', { name: /Casse-têtes/ }).click();
  await expect(page.locator('time')).toHaveAttribute('datetime', '2026-03-20');
  await page.clock.fastForward(61_000);
  await expect(page.locator('time')).toHaveAttribute('datetime', '2026-03-21');
  await expect(page.getByText('0/5 résolu')).toBeVisible();
});

test('shuffle opens a free play board', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Au hasard' }).click();
  await expect(page).toHaveURL(/\/play\/(sudoku|tectonic|kakuro|grecolatin|yakuso)$/);
  await expect(page.getByRole('grid')).toBeVisible({ timeout: 30000 });
});

test('dark mode selected in settings persists on the gallery', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Paramètres' }).click();
  await page.getByRole('checkbox', { name: 'Mode sombre' }).check();
  await page.getByRole('link', { name: /Casse-têtes/ }).click();
  await expect(page.getByRole('heading', { name: 'Jeu libre' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Jeu libre' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});
