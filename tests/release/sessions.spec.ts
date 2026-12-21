import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import type { SavedGame, SavedGreco } from '../../src/lib/storage';

const date = '2026-12-20';
const saves = JSON.parse(readFileSync('tests/compat/saves.json', 'utf8'));
const original: SavedGame = saves['daily:sudoku:' + date].data;

async function nearlyFinished(page: Page, slot: string, difficulty: string, elapsedMs = original.elapsedMs) {
  const cells = Array.from(original.solution, Number);
  cells[0] = 0;
  const data = { ...original, cells, notes: [], difficulty, elapsedMs };
  await page.goto('/');
  await page.evaluate(({ slot, data }) => {
    localStorage.setItem('ml:game:' + slot, JSON.stringify({ version: 3, data }));
  }, { slot, data });
}

async function board<T = SavedGame>(page: Page, slot: string): Promise<T> {
  return page.evaluate(k => JSON.parse(localStorage.getItem('ml:game:' + k)!).data, slot);
}

async function wins(page: Page, difficulty: string): Promise<number> {
  return page.evaluate(d => JSON.parse(localStorage.getItem('ml:stats') ?? '{}')['sudoku:' + d]?.solved ?? 0, difficulty);
}

test.use({ serviceWorkers: 'block' });

for (const type of ['sudoku', 'grecolatin']) {
  test(type + ' shared edits keep the longer timer in both tabs', async ({ context, page }) => {
    const url = '/daily/' + type + '#' + type + ':' + date;
    const slot = 'daily:' + type + ':' + date;
    await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
    if (type === 'sudoku') await nearlyFinished(page, slot, 'daily', 0);
    await page.goto(url);
    const cell = page.locator('[data-cell="0"]');
    await cell.click();
    await page.clock.setFixedTime(new Date(date + 'T12:00:30Z'));
    await expect(page.getByRole('timer')).toContainText('0:30');
    const later = await context.newPage();
    await later.goto(url);
    const remote = later.locator('[data-cell="0"]');
    await remote.click();
    await expect(later.getByRole('timer')).toContainText('0:00');
    if (type === 'sudoku') await later.keyboard.press('1');
    else await later.locator('.sym-btn').first().click();
    await expect(type === 'sudoku' ? cell : cell.locator('.digit-token')).toHaveText('1');
    await expect(page.getByRole('timer')).toContainText('0:30');
    await expect(later.getByRole('timer')).toContainText('0:30');
    expect((await board(page, slot)).elapsedMs).toBe(30000);

    if (type === 'sudoku') await page.keyboard.press('2');
    else await page.locator('.sym-btn').nth(1).click();
    await expect(type === 'sudoku' ? remote : remote.locator('.digit-token')).toHaveText('2');
    await expect(later.getByRole('timer')).toContainText('0:30');
    expect((await board(page, slot)).elapsedMs).toBe(30000);
    if (type === 'sudoku') {
      await page.keyboard.press(original.solution[0]);
      await expect(page.locator('.solved')).toBeVisible();
      await page.reload();
      await expect(page.locator('.solved')).toBeVisible();
      const stats = await page.evaluate(() => JSON.parse(localStorage.getItem('ml:stats')!)['sudoku:daily']);
      expect(stats).toEqual({ solved: 1, totalMs: 30000, bestMs: 30000 });
    }
    await expect(page.getByRole('timer')).toContainText('0:30');
  });
}

test('a clock correction survives reload and keeps undo and the winning time in the editing tab', async ({ context, page }) => {
  const slot = 'daily:sudoku:' + date;
  const url = '/daily/sudoku#sudoku:' + date;
  await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
  await nearlyFinished(page, slot, 'daily', 0);
  await page.goto(url);
  const cell = page.locator('[data-cell="0"]');
  await cell.click();
  await page.clock.setFixedTime(new Date(date + 'T12:00:30Z'));
  await expect(page.getByRole('timer')).toContainText('0:30');

  const editor = await context.newPage();
  await editor.goto(url);
  const edited = editor.locator('[data-cell="0"]');
  await edited.click();
  await expect(editor.getByRole('timer')).toContainText('0:00');
  await editor.keyboard.press('1');
  await expect(cell).toHaveText('1');
  await page.reload();
  await expect(cell).toHaveText('1');
  await expect(page.getByRole('timer')).toContainText('0:30');
  await expect(editor.getByRole('timer')).toContainText('0:30');
  await editor.getByRole('button', { name: 'Undo' }).click();
  await expect(edited).toHaveText('');
  await expect(cell).toHaveText('');
  await editor.keyboard.press(original.solution[0]);
  await expect(editor.locator('.solved')).toBeVisible();
  await editor.reload();
  await expect(editor.locator('.solved')).toBeVisible();
  const stats = await editor.evaluate(() => JSON.parse(localStorage.getItem('ml:stats')!)['sudoku:daily']);
  expect(stats).toEqual({ solved: 1, totalMs: 30000, bestMs: 30000 });
});

test('a failed Greco-Latin hint in another tab keeps both halves and the latest move', async ({ context, page }) => {
  const slot = 'daily:grecolatin:2026-12-17';
  const url = '/daily/grecolatin#grecolatin:2026-12-17';
  const saved = () => board<SavedGreco>(page, slot);
  await page.goto(url);
  await page.locator('[data-cell="17"]').click();
  await page.locator('.sym-btn').nth(1).click();
  await page.locator('.let-btn').nth(4).click();
  await expect.poll(async () => (await saved()).letters[17]).toBe(4);
  const other = await context.newPage();
  await other.goto(url);
  await expect(other.locator('[data-cell="17"]')).toHaveAccessibleName(/E2$/);
  await page.locator('[data-cell="0"]').click();
  await page.locator('.sym-btn').first().click();
  await expect.poll(async () => (await saved()).digits[0]).toBe(0);
  await other.locator('.hint-btn').click();
  await other.evaluate(() => navigator.locks.request('ml:save', () => {}));
  expect((await saved()).hintsUsed).toBe(0);
  expect((await saved()).digits[0]).toBe(0);
  await expect(other.locator('[data-cell="0"] .digit-token')).toHaveText('1');
  await page.reload();
  await expect(page.locator('[data-cell="0"] .digit-token')).toHaveText('1');
  await expect(page.locator('[data-cell="17"]')).toHaveAccessibleName(/E2$/);
});

test('tabs on an unfinished Sudoku share moves and keep the selected cell and notes mode', async ({ context, page }) => {
  const url = '/daily/sudoku#sudoku:' + date;
  const slot = 'daily:sudoku:' + date;
  await page.goto(url);
  await page.locator('[data-cell="0"]').click();
  const other = await context.newPage();
  await other.goto(url);
  await other.getByRole('button', { name: /notes/i }).click();
  await other.locator('[data-cell="1"]').click();
  await page.keyboard.press('8');
  await expect(other.locator('[data-cell="0"]')).toHaveText('8');
  await other.keyboard.press('1');
  await expect.poll(async () => (await board(page, slot)).notes).toEqual([[1, [1]]]);
  await expect(page.locator('[data-cell="1"]')).toHaveText('1');
  await page.keyboard.press('Backspace');
  await expect.poll(async () => (await board(page, slot)).cells[0]).toBe(0);
  await expect(other.locator('[data-cell="0"]')).toHaveText('');
  expect((await board(page, slot)).notes).toEqual([[1, [1]]]);
});

for (const [slot, url, difficulty] of [
  ['daily:sudoku:' + date, '/daily/sudoku#sudoku:' + date, 'daily'],
  ['play:sudoku', '/play/sudoku', 'hard']
]) {
  test('the highlight errors setting controls conflict colors in ' + slot, async ({ page }) => {
    await nearlyFinished(page, slot, difficulty);
    await page.goto('/settings');
    const highlight = page.getByRole('checkbox', { name: 'Highlight errors' });
    await highlight.uncheck();
    await page.goto(url);
    const cell = page.locator('[data-cell="0"]');
    await cell.click();
    await page.keyboard.press('5');
    await expect(cell).toContainText('5');
    await expect.poll(async () => (await board(page, slot)).cells[0]).toBe(5);
    expect(await page.locator('.cell.conflict').count()).toBe(0);
    await expect(page.locator('.solved')).toHaveCount(0);

    await page.goto('/settings');
    await expect(highlight).not.toBeChecked();
    await highlight.check();
    await page.goto(url);
    await expect(cell).toContainText('5');
    await expect(cell).toHaveClass(/conflict/);
    await cell.click();
    await page.keyboard.press(original.solution[0]);
    await expect(page.locator('.solved')).toBeVisible();
    await expect(page.locator('.cell.conflict')).toHaveCount(0);
  });

  test('a second tab cannot overwrite or count the same win in ' + slot, async ({ page, context }) => {
    await nearlyFinished(page, slot, difficulty);
    const other = await context.newPage();
    for (const tab of [page, other]) {
      await tab.goto(url);
      await tab.locator('[data-cell="0"]').click();
    }
    await page.keyboard.press(original.solution[0]);
    await expect(page.locator('.solved')).toBeVisible();
    await expect.poll(() => wins(page, difficulty)).toBe(1);
    const won = await board(page, slot);
    expect(won).toMatchObject({ solved: true, recorded: true, hintsUsed: original.hintsUsed });

    await other.keyboard.press('1');
    await expect(other.locator('[data-cell="0"]')).toContainText('1');
    await other.evaluate(() => navigator.locks.request('ml:save', () => {}));
    expect(await board(page, slot)).toEqual(won);
    await other.keyboard.press(original.solution[0]);
    await expect(other.locator('.solved')).toBeVisible();
    await other.goto('/');
    await page.reload();
    await expect(page.locator('.solved')).toBeVisible();
    expect(await wins(page, difficulty)).toBe(1);
    expect(await board(page, slot)).toEqual(won);
  });
}

test('undo, reload and a second finish preserve the original count', async ({ page }) => {
  const slot = 'play:sudoku';
  await nearlyFinished(page, slot, 'expert');
  await page.goto('/play/sudoku');
  await page.locator('[data-cell="0"]').click();
  await page.keyboard.press(original.solution[0]);
  await expect.poll(() => wins(page, 'expert')).toBe(1);
  await page.getByRole('button', { name: /undo/i }).click();
  await expect.poll(async () => (await board(page, slot)).solved).toBe(false);
  await page.reload();
  await page.locator('[data-cell="0"]').click();
  await page.keyboard.press(original.solution[0]);
  await expect(page.locator('.solved')).toBeVisible();
  await expect.poll(async () => (await board(page, slot)).solved).toBe(true);
  expect(await wins(page, 'expert')).toBe(1);
  expect((await board(page, slot)).recorded).toBe(true);
});

test('two simultaneous finishes share one recorded win', async ({ context, page }) => {
  await nearlyFinished(page, 'play:sudoku', 'hard');
  const pages = [page, await context.newPage()];
  await Promise.all(pages.map(async p => {
    await p.goto('/play/sudoku');
    await p.locator('[data-cell="0"]').click();
  }));
  await Promise.all(pages.map(p => p.keyboard.press(original.solution[0])));
  for (const p of pages) await expect(p.locator('.solved')).toBeVisible();
  expect(await wins(page, 'hard')).toBe(1);
  expect(await board(page, 'play:sudoku')).toMatchObject({ solved: true, recorded: true });
});

test('a replaced free play board survives edits and navigation in the old tab', async ({ context, page }) => {
  const slot = 'play:sudoku';
  await nearlyFinished(page, slot, 'expert');
  const other = await context.newPage();
  for (const tab of [page, other]) await tab.goto('/play/sudoku');
  await other.locator('[data-cell="0"]').click();
  await page.locator('.diffs button').first().click();
  await page.getByRole('alertdialog').locator('.btn-primary').click();
  await expect.poll(async () => (await board(page, slot)).difficulty).toBe('easy');
  const fresh = await board(page, slot);
  await other.keyboard.press(original.solution[0]);
  await expect(other.locator('.solved')).toBeVisible();
  await other.locator('header a').click();
  await expect(other).toHaveURL('/');
  expect(await board(page, slot)).toEqual(fresh);
  expect(await wins(page, 'expert')).toBe(0);
});

test('only player edits require confirmation before changing Yakuso difficulty', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-20T00:15:00Z'));
  await page.addInitScript(() => { Math.random = () => 0.49282174; });
  await page.goto('/play/yakuso');
  const bands = page.locator('.diffs button');
  await bands.nth(2).click();
  await expect.poll(async () => (await board(page, 'play:yakuso')).difficulty).toBe('hard');
  await expect(page.locator('.auto-zero')).toHaveCount(5);
  const input = page.getByRole('grid').locator('button').first();
  await input.click();
  await page.keyboard.press('0');
  await bands.last().click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /undo/i }).click();
  await expect(input.locator('.zero')).toHaveCount(0);
  await bands.last().click();
  await expect(confirm).toHaveCount(0);
  await expect.poll(async () => (await board(page, 'play:yakuso')).difficulty).toBe('expert');
});

test('reverse tab stays in the difficulty dialog and Escape restores focus', async ({ page }) => {
  const slot = 'play:sudoku';
  await nearlyFinished(page, slot, 'expert');
  await page.goto('/play/sudoku');
  const trigger = page.locator('.diffs button').first();
  await trigger.press('Enter');
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeFocused();
  const actions = dialog.getByRole('button');
  await page.keyboard.press('Shift+Tab');
  await expect(actions.last()).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(actions.first()).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(actions.last()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect((await board(page, slot)).difficulty).toBe('expert');
});

test('Cancel and Start return keyboard focus to the chosen difficulty', async ({ page }) => {
  const slot = 'play:sudoku';
  await nearlyFinished(page, slot, 'expert');
  await page.goto('/play/sudoku');
  const easy = page.locator('.diffs button').first();
  const dialog = page.getByRole('alertdialog');
  for (const start of [false, true]) {
    await easy.press('Enter');
    await expect(dialog).toBeFocused();
    await page.keyboard.press('Tab');
    if (start) await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('grid')).toBeVisible();
    expect((await board(page, slot)).difficulty).toBe(start ? 'easy' : 'expert');
    await expect(easy).toBeFocused();
  }
  const medium = page.locator('.diffs button').nth(1);
  await medium.press('Enter');
  await expect.poll(async () => (await board(page, slot)).difficulty).toBe('medium');
  await expect(medium).toBeFocused();
});

test.describe('French Sudoku on a narrow touch screen', () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 640 } });

  for (const action of ['Start', 'New game', 'a difficulty without progress']) {
    test('tapping ' + action + ' keeps the whole new board in view', async ({ page }) => {
      const slot = 'play:sudoku';
      await page.clock.setFixedTime(new Date(date + 'T14:00:00Z'));
      await page.addInitScript(() => {
        localStorage.setItem('ml:lang', 'fr');
        Math.random = () => 0.49282174;
      });
      if (action !== 'a difficulty without progress') await nearlyFinished(page, slot, 'expert');
      await page.goto('/play/sudoku');
      const grid = page.getByRole('grid');
      await expect(grid).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
      const before = await board(page, slot);
      if (action === 'New game') {
        await page.locator('[data-cell="0"]').tap();
        await page.keyboard.press(original.solution[0]);
        await page.locator('.solved button').tap();
      } else {
        await page.locator('.diffs button').nth(action === 'Start' ? 0 : 1).tap();
        if (action === 'Start') await page.getByRole('alertdialog').locator('.btn-primary').tap();
      }
      await expect.poll(async () => (await board(page, slot)).instance).not.toBe(before.instance);
      await expect(grid).toBeInViewport({ ratio: 1 });
    });
  }
});

test('a new game leaves focus on a control the player chose during generation', async ({ page }) => {
  await page.addInitScript(() => {
    window.Worker = class extends Worker {
      override postMessage(message: unknown) {
        window.addEventListener('generate', () => super.postMessage(message), { once: true });
      }
    };
  });
  await nearlyFinished(page, 'play:sudoku', 'expert');
  await page.goto('/play/sudoku');
  await page.locator('.diffs button').first().press('Enter');
  await page.getByRole('alertdialog').locator('.btn-primary').press('Enter');
  await expect(page.getByRole('grid')).toHaveCount(0);
  const rules = page.locator('summary');
  await rules.focus();
  await page.evaluate(() => window.dispatchEvent(new Event('generate')));
  await expect(page.getByRole('grid')).toBeVisible();
  await expect(rules).toBeFocused();
});

test('a failed Start focuses Try again and a retry focuses the new difficulty', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'Worker', { value: class { constructor() { throw new Error('blocked'); } } });
  });
  await page.route('**/puzzles.bundle.json', route => route.fulfill({ status: 503 }), { times: 1 });
  await nearlyFinished(page, 'play:sudoku', 'expert');
  await page.goto('/play/sudoku');
  const easy = page.locator('.diffs button').first();
  await easy.press('Enter');
  await page.getByRole('alertdialog').locator('.btn-primary').press('Enter');
  const retry = page.getByRole('button', { name: 'Try again' });
  await expect(retry).toBeFocused();
  expect((await board(page, 'play:sudoku')).difficulty).toBe('expert');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('grid')).toBeVisible();
  await expect(easy).toBeFocused();
  expect((await board(page, 'play:sudoku')).difficulty).toBe('easy');
});

test('a blocked worker constructor uses the bundled board', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'Worker', { value: class { constructor() { throw new Error('blocked'); } } });
  });
  const result = await page.request.get('/puzzles.bundle.json');
  const bundle = await result.json();
  await page.goto('/daily/sudoku#sudoku:' + date);
  await expect(page.getByRole('grid')).toBeVisible();
  const saved = await board(page, 'daily:sudoku:' + date);
  expect(saved.instance).not.toEqual(original.instance);
  expect(bundle.puzzles).toContainEqual(expect.objectContaining({ type: 'sudoku', instance: saved.instance }));
});

test('the game remains usable if local storage is denied', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() { throw new DOMException('disabled', 'SecurityError'); }
    });
  });
  await page.goto('/daily/sudoku#sudoku:' + date);
  const cell = page.locator('[data-cell="0"]');
  await cell.click();
  await page.keyboard.press(original.solution[0]);
  await expect(cell).toContainText(original.solution[0]);
});

for (const finish of [false, true]) {
  const action = finish ? 'win' : 'move';
  test('reload keeps a queued ' + action + ' while another tab holds the save lock', async ({ context, page }) => {
    const slot = 'play:sudoku';
    await nearlyFinished(page, slot, 'expert');
    await page.goto('/play/sudoku');
    const cell = page.locator('[data-cell="0"]');
    await cell.click();
    const other = await context.newPage();
    await other.goto('/');
    await other.evaluate(() => new Promise<void>(ready => {
      void navigator.locks.request('ml:save', () => new Promise<void>(resolve => {
        window.addEventListener('release-save', () => resolve(), { once: true });
        ready();
      }));
    }));
    const key = finish ? original.solution[0] : '1';
    try {
      await page.keyboard.press(key);
      await expect(cell).toContainText(key);
      expect((await board(other, slot)).cells[0]).toBe(0);
      await page.reload();
    } finally {
      await other.evaluate(() => window.dispatchEvent(new Event('release-save')));
    }
    await expect(cell).toContainText(key);
    expect((await board(page, slot)).cells[0]).toBe(Number(key));
    expect(await wins(page, 'expert')).toBe(Number(finish));
  });
}
