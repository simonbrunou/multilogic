import { call } from '#game';
import type { PuzzleType } from '../engine/core/types';

/** YYYY-MM-DD in UTC for a given Date. */
export function todayISO(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function daily(type: string, date: string): { slot: string; seed: string; hash: string } {
  return call('daily', { type, date });
}

export function dailySeed(type: string, date: string): string {
  return daily(type, date).seed;
}

export function dailySlot(type: PuzzleType, date: string): string {
  return daily(type, date).slot;
}
