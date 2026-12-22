import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

test('the development server loads the local Wasm build and generates a daily', async ({ page }) => {
  const wasm = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('.wasm'));
  const fallbacks: string[] = [];
  page.on('request', request => {
    if (request.url().endsWith('/puzzles.bundle.json')) fallbacks.push(request.url());
  });
  await page.goto('/daily/sudoku#sudoku:2026-12-20');
  const response = await wasm;
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toMatch(/^application\/wasm/);
  expect((await response.body()).equals(readFileSync('target/game.wasm'))).toBe(true);
  await expect(page.getByRole('grid')).toBeVisible();
  expect(fallbacks).toEqual([]);
});

test('the theme and language script runs before the app starts', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('ml:settings', JSON.stringify({ theme: 'dark' }));
    localStorage.setItem('ml:lang', 'en');
  });
  await page.route('**/*', route =>
    route.request().resourceType() === 'script' ? route.abort() : route.continue()
  );
  await page.goto('/daily/sudoku#sudoku:2026-12-20');
  expect(await page.locator('html').getAttribute('data-theme')).toBe('dark');
  expect(await page.locator('html').getAttribute('lang')).toBe('en');
});
