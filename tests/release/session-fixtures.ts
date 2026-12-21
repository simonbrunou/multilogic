import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import type { SavedGame } from '../../src/lib/storage';

export const date = '2026-12-20';
const saves = JSON.parse(readFileSync('tests/compat/saves.json', 'utf8'));
export const original: SavedGame = saves['daily:sudoku:' + date].data;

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
