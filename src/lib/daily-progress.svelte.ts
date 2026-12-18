import { onMount } from 'svelte';
import { SvelteDate } from 'svelte/reactivity';
import { todayISO } from './daily';
import { createStorage } from './storage';
import type { PuzzleType } from '../engine/core/types';

export const puzzles: PuzzleType[] = ['sudoku', 'tectonic', 'kakuro', 'grecolatin', 'yakuso'];

function solvedToday(date: string): PuzzleType[] {
  try {
    const storage = createStorage(localStorage);
    return puzzles.filter((id) => storage.loadGame(`daily:${id}:${date}`)?.solved);
  } catch {
    // Browsers can deny access to local storage.
    return [];
  }
}

export function dailyProgress() {
  let date = $state(todayISO(new SvelteDate()));
  let solved = $state<PuzzleType[]>([]);

  onMount(() => {
    let midnight: ReturnType<typeof setTimeout>;
    function refresh() {
      const now = new SvelteDate();
      date = todayISO(now);
      solved = solvedToday(date);
      clearTimeout(midnight);
      const nextDay = now.setUTCHours(24, 0, 0, 0);
      midnight = setTimeout(refresh, nextDay - Date.now());
    }
    refresh();
    window.addEventListener('focus', refresh);
    window.addEventListener('storage', refresh);
    return () => {
      clearTimeout(midnight);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('storage', refresh);
    };
  });

  return {
    get date() { return date; },
    get solved() { return solved; }
  };
}
