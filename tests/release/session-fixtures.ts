import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import type { SavedGame, SavedGreco } from '../../src/lib/storage';

export const date = '2026-12-20';
const saves = JSON.parse(readFileSync('tests/compat/saves.json', 'utf8'));
export const original: SavedGame = saves['daily:sudoku:' + date].data;

// One valid construction for the December 20 clues, missing the first digit.
export function oneDigitLeft(): SavedGreco {
  const digits = Array.from('1042323104042314231031042', Number);
  const letters = Array.from('3402113402213404021302134', Number);
  digits[0] = -1;
  return { ...saves['daily:grecolatin:' + date].data, digits, letters };
}

export async function nearlyFinished(page: Page, slot: string, difficulty: string, elapsedMs = original.elapsedMs) {
  const cells = Array.from(original.solution, Number);
  cells[0] = 0;
  const data = { ...original, cells, notes: [], difficulty, elapsedMs };
  await page.goto('/');
  await page.evaluate(({ slot, data }) => {
    localStorage.setItem('ml:game:' + slot, JSON.stringify({ version: 3, data }));
  }, { slot, data });
}

export async function board<T = SavedGame>(page: Page, slot: string): Promise<T> {
  return page.evaluate(k => JSON.parse(localStorage.getItem('ml:game:' + k)!).data, slot);
}

export async function wins(page: Page, difficulty: string): Promise<number> {
  return page.evaluate(d => JSON.parse(localStorage.getItem('ml:stats') ?? '{}')['sudoku:' + d]?.solved ?? 0, difficulty);
}

export async function holdSave(page: Page) {
  return page.evaluateHandle(() => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const acquired = new Promise<void>(ready => {
      void navigator.locks.request('ml:save', () => { ready(); return gate; });
    });
    return { acquired, release };
  });
}

export async function saveOrder(page: Page) {
  return page.evaluate(async () => {
    const { held, pending } = await navigator.locks.query();
    const holder = held?.find(lock => lock.name === 'ml:save')?.clientId;
    return pending?.filter(lock => lock.name === 'ml:save').map(lock => lock.clientId === holder);
  });
}

export async function shareWinningTime(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (text: string) => { document.body.dataset.shared = text; } }
    });
  });
  await page.locator('.solved button').click();
  return page.locator('body').getAttribute('data-shared');
}
