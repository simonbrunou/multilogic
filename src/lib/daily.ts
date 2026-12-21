import { call } from '#game';
import { dailySlot } from './game-slots';
export { dailySlot, todayISO } from './game-slots';

export function daily(type: string, date: string) {
  const link = call<{ seed: string; hash: string }>('daily', { type, date });
  return { ...link, slot: dailySlot(type, date) };
}

export function dailySeed(type: string, date: string): string {
  return daily(type, date).seed;
}
