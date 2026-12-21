import { call } from '#game';
import { writeBeforeExit } from './save-lock';
import type { PuzzleType } from '../engine/core/types';
import { loadSlot, readJson, SCHEMA_VERSION, type StorageLike } from './game-slots';

export type { StorageLike } from './game-slots';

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

export type Snapshot = SavedGame | SavedGreco;
export type RejectedEdit = { attempted: Snapshot; stored: Snapshot };
export type Board = { type: PuzzleType; instance: string; solution: string };
type Reason = 'new' | 'edit' | 'leave';
type Accepted = (elapsedMs: number) => void;
interface Write { save: Snapshot; count: boolean }

// Browsers can deny the localStorage getter even before the first read.
export function browserStorage() {
  try { return createStorage(localStorage); } catch { return null; }
}

export function createStorage(backend: StorageLike) {
  const read = <T>(key: string) => readJson<T>(backend, key);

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
    return loadSlot<T>(backend, slot);
  }

  function recordSolve(type: string, difficulty: string, ms: number): void {
    const all = read<Record<string, Stats>>('ml:stats');
    const key = type + ':' + difficulty;
    const updated = call<Stats>('stats', [all?.[key], ms]);
    write('ml:stats', { ...all, [key]: updated });
  }

  function open(slot: string, type: PuzzleType, daily: boolean, observe?: (save: Snapshot) => void) {
    const key = 'ml:game:' + slot;
    const readBoard = () => call<Snapshot | null>('resume', [loadGame(slot), type, daily]);
    let seen = readBoard();
    function latest() {
      const saved = readBoard();
      if (saved) observe?.(saved);
      return saved;
    }
    // Keep an older result from blocking a newer one. If a denied request
    // writes directly, skip earlier edits still waiting for the lock.
    let issued = 0;
    let applied = 0;
    let returned = 0;
    let pendingTime = 0;
    const pending = new Map<number, () => Snapshot | null>();

    function commit(next: Snapshot, reason: Reason | 'clock', accepted?: Accepted): Snapshot | null {
      const stored = latest();
      const change = call<Write | null>('checkpoint', { seen, stored, next, reason });
      if (!change) return stored;
      if (!saveGame(slot, change.save)) return null;
      seen = change.save;
      observe?.(seen);
      if (change.count) recordSolve(type, seen.difficulty, seen.elapsedMs);
      accepted?.(seen.elapsedMs);
      return null;
    }

    function correctClock(elapsedMs: number) {
      if (!seen || seen.solved || seen.recorded || elapsedMs <= seen.elapsedMs) return;
      if (applied < issued) {
        // A rewind can arrive while a move is waiting for the save lock.
        // Include the longest displayed time in that move's guarded write.
        pendingTime = Math.max(pendingTime, elapsedMs);
        return;
      }
      // Capture the position now. Rust rejects this write if another move
      // changes the position while it waits for the lock.
      const correction = { ...seen, elapsedMs };
      void writeBeforeExit(backend, key, () => commit(correction, 'clock'));
    }

    return {
      key,
      correctClock,
      get saved() { return seen; },
      refresh() { seen = latest(); return seen; },
      follow(
        restore: (snapshot: Snapshot) => number | void,
        advanceClock?: (ms: number) => void,
        rejected?: RejectedEdit
      ) {
        // Observe the clock during a queued edit but wait for the newest
        // result before following the position, including a later Undo.
        // If a daily disappeared, the decision still has the counted win.
        const saved = latest() ?? rejected?.stored;
        if (returned < issued || !seen || !saved) return;
        const update = call<'progress' | 'clock' | 'win' | null>('follow', { seen, saved, rejected: rejected?.attempted });
        if (!update) return;
        // Share the counted result without letting a stale tab edit the win.
        if (update === 'win') return saved;
        if (update === 'clock') {
          advanceClock?.(saved.elapsedMs);
          seen = saved;
          return;
        }
        const elapsedMs = restore(saved);
        seen = saved;
        if (elapsedMs !== undefined) correctClock(elapsedMs);
      },
      async persist(next: Snapshot, reason: Reason, accepted?: Accepted) {
        if (reason === 'new') pendingTime = 0;
        const edit = ++issued;
        function apply() {
          pending.delete(edit);
          if (edit <= applied) return latest();
          // Once this write runs it can no longer carry another correction.
          applied = edit;
          const rewind = pendingTime;
          pendingTime = 0;
          const save = rewind > next.elapsedMs ? { ...next, elapsedMs: rewind } : next;
          const collision = commit(save, reason, accepted);
          if (collision && rewind && reason === 'edit') {
            // An empty Undo writes nothing. Try the guarded clock update
            // before a waiting win can read this position.
            return commit(save, 'clock', accepted);
          }
          return collision;
        }
        if (reason !== 'leave') pending.set(edit, apply);
        try {
          return await writeBeforeExit(backend, key, () => {
            // A denied departure lock can bypass queued edits. Finish them
            // in input order before saving only the time of departure.
            if (reason === 'leave') {
              for (const [id, finish] of pending) if (id < edit) finish();
            }
            return apply();
          });
        } finally {
          // Only the newest edit still owns the screen.
          returned = Math.max(returned, edit);
        }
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
