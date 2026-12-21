import { call } from '#game';
import type { PuzzleType } from '../engine/core/types';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

// Version 3 added the hint count and the flag that a win was counted.
const SCHEMA_VERSION = 3;

/** What the grid-based puzzles (sudoku/tectonic/kakuro/yakuso) persist to resume a board. */
export interface SavedGame {
  type: string;
  difficulty: string;
  instance: string;
  solution: string;
  cells: number[];
  notes: [number, number[]][];
  elapsedMs: number;
  hintsUsed: number;
  solved: boolean;
  /** Whether this board's solve was already counted, so a resume never double-records it. */
  recorded: boolean;
}

/** Greco-Latin tracks both dimensions independently. */
export interface SavedGreco {
  type: 'grecolatin';
  difficulty: string;
  instance: string;
  digits: number[];
  letters: number[];
  elapsedMs: number;
  hintsUsed: number;
  solved: boolean;
  recorded: boolean;
}

interface Envelope<T> {
  version: number;
  data: T;
}

export interface Stats {
  solved: number;
  bestMs: number | null;
  totalMs: number;
}

export interface Settings {
  highlightErrors: boolean;
  autoNotes: boolean;
  theme: 'light' | 'dark';
}

const DEFAULT_SETTINGS: Settings = { highlightErrors: true, autoNotes: false, theme: 'light' };

type Snapshot = SavedGame | SavedGreco;
type Reason = 'new' | 'edit' | 'leave';
interface Write { save: Snapshot; count: boolean }

// Browsers can deny the localStorage getter even before the first read.
export function browserStorage() {
  try { return createStorage(localStorage); } catch { return null; }
}

export function createStorage(backend: StorageLike) {
  function read<T>(key: string): T | null {
    try {
      const raw = backend.getItem(key);
      return raw === null ? null : JSON.parse(raw);
    } catch { return null; }
  }

  function write(key: string, value: unknown): boolean {
    try {
      backend.setItem(key, JSON.stringify(value));
      return true;
    } catch { return false; }
  }

  function saveGame<T>(slot: string, game: T): boolean {
    return write('ml:game:' + slot, { version: SCHEMA_VERSION, data: game });
  }

  function loadGame<T = SavedGame>(slot: string): T | null {
    const env = read<Envelope<T>>('ml:game:' + slot);
    return env?.version === SCHEMA_VERSION ? env.data : null;
  }

  function recordSolve(type: string, difficulty: string, ms: number): void {
    const all = read<Record<string, Stats>>('ml:stats');
    const key = type + ':' + difficulty;
    const updated = call<Stats>('stats', [all?.[key], ms]);
    write('ml:stats', { ...all, [key]: updated });
  }

  function open(slot: string, type: PuzzleType, daily: boolean) {
    const latest = () => call<Snapshot | null>('resume', [loadGame(slot), type, daily]);
    let seen = latest();

    function commit(next: Snapshot, reason: Reason): Snapshot | null {
      const stored = latest();
      const change = call<Write | null>('checkpoint', { seen, stored, next, reason });
      if (!change) return stored;
      if (!saveGame(slot, change.save)) return null;
      seen = change.save;
      if (change.count) recordSolve(type, seen.difficulty, seen.elapsedMs);
      return null;
    }

    return {
      get saved() { return seen; },
      refresh() { seen = latest(); return seen; },
      async persist(next: Snapshot, reason: Reason): Promise<Snapshot | null> {
        // Slots share a statistics record. Serialize the entire read/decide/write
        // sequence across tabs when the browser provides Web Locks.
        const apply = () => commit(next, reason);
        try {
          if (typeof navigator !== 'undefined' && navigator.locks) {
            return await navigator.locks.request('ml:save', apply);
          }
        } catch (e) {
          if (!(e instanceof DOMException)) throw e;
        }
        return apply();
      }
    };
  }

  function clearGame(slot: string): void {
    try { backend.removeItem('ml:game:' + slot); } catch { /* storage disabled */ }
  }

  function pruneDailies(keepDates: string[]): void {
    const b = backend as StorageLike & { length?: number; key?(i: number): string | null };
    try {
      if (typeof b.length !== 'number' || typeof b.key !== 'function') return;
      const stale: string[] = [];
      const prefix = 'ml:game:';
      for (let i = 0; i < b.length; i++) {
        const key = b.key(i);
        if (!key?.startsWith(prefix + 'daily:')) continue;
        const slot = key.slice(prefix.length);
        if (call<boolean>('stale', [slot, keepDates, loadGame(slot)])) stale.push(slot);
      }
      stale.forEach(clearGame);
    } catch { /* enumeration unavailable */ }
  }

  return {
    saveGame, loadGame, clearGame, pruneDailies, recordSolve, open,
    getStats(type: string, difficulty: string): Stats {
      const all = read<Record<string, Stats>>('ml:stats');
      return call('stats', [all?.[type + ':' + difficulty], null]);
    },
    getSettings(): Settings {
      return { ...DEFAULT_SETTINGS, ...read<Partial<Settings>>('ml:settings') };
    },
    setSettings(s: Settings): void {
      write('ml:settings', s);
    }
  };
}
