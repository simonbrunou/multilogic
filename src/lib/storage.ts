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
interface Unwritten {
  before: Snapshot | null;
  next: Snapshot;
  reason: 'edit' | 'new';
  afterWin?: Snapshot;
}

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
    return loadSlot<T>(backend, slot) ?? null;
  }

  function recordSolve(type: string, difficulty: string, ms: number): boolean {
    const all = read<Record<string, Stats>>('ml:stats');
    if (all === undefined) return false;
    const key = type + ':' + difficulty;
    const updated = call<Stats>('stats', [all?.[key], ms]);
    return write('ml:stats', { ...all, [key]: updated });
  }

  function open(slot: string, type: PuzzleType, daily: boolean, observe?: (save: Snapshot) => void) {
    const key = 'ml:game:' + slot;
    function readBoard() {
      const save = loadSlot(backend, slot);
      if (save === undefined) return undefined;
      return call<Snapshot | null>('resume', [save, type, daily]);
    }
    let seen = readBoard() ?? null;
    // Keep the old position as the write guard for a replacement. Its
    // clock and recorded flag belong to the game the player left.
    let replacing = false;
    let hadSave = seen !== null;
    function latest() {
      const saved = readBoard();
      if (saved) {
        hadSave = true;
        if (!replacing) observe?.(saved);
      }
      return saved;
    }
    // Applying an edit can precede its return to the editor.
    let issued = 0;
    let applied = 0;
    let returned = 0;
    let pendingTime = 0;
    const pending = new Map<number, () => Snapshot | null>();
    let unwritten: Unwritten | undefined;
    let sharedWin: Snapshot | undefined;
    const scores: { difficulty: string; elapsedMs: number }[] = [];

    function countWins() {
      while (scores.length) {
        const { difficulty, elapsedMs } = scores[0];
        if (!recordSolve(type, difficulty, elapsedMs)) break;
        scores.shift();
      }
    }

    function commit(next: Snapshot, reason: Reason | 'clock', accepted?: Accepted, retrying?: Unwritten): Snapshot | null {
      if (replacing && reason !== 'new') return null;
      const stored = latest();
      const before = retrying ? retrying.before : seen;
      const retryWin = reason === 'edit' && retrying?.next.solved && next.solved;
      // On a denied read, compute the local result from the last known
      // position. Only a successful read can authorize a write.
      const change = call<Write | null>('checkpoint', {
        seen: before, stored: stored === undefined ? before : stored, hadSave, next, reason: retryWin ? 'retrywin' : reason
      });
      if (change === null) return stored ?? null;
      if (stored === undefined || !saveGame(slot, change.save)) {
        if (reason === 'new' || reason === 'edit') {
          unwritten = { before, next: change.save, reason, afterWin: retrying?.afterWin };
        }
        return null;
      }
      seen = change.save;
      replacing = false;
      hadSave = true;
      observe?.(seen);
      if (change.count) {
        scores.push({ difficulty: seen.difficulty, elapsedMs: seen.elapsedMs });
        countWins();
      }
      accepted?.(seen.elapsedMs);
      return null;
    }

    function retry() {
      countWins();
      if (!unwritten) return;
      const failed = unwritten;
      unwritten = undefined;
      // Recheck the position this tab originally saw. A rejected edit must
      // never become eligible just because the editor followed another tab.
      commit(failed.next, failed.reason, () => {
        if (failed.afterWin) commit(failed.afterWin, 'edit');
      }, failed);
    }

    function flushFailed() {
      // A queued edit has its own pagehide handler and may undo this one.
      if (applied === issued) retry();
    }

    function saveInput(next: Snapshot, reason: Reason, accepted?: Accepted) {
      let replaced: Unwritten | undefined;
      if (unwritten && reason === 'edit') {
        // The latest edit replaces every earlier move except a first win.
        // If only that win fits now, keep just this edit for the next retry.
        unwritten.afterWin = undefined;
        if (!unwritten.next.solved || (unwritten.reason === 'edit' && unwritten.before?.recorded)) {
          replaced = unwritten;
          unwritten = undefined;
        }
      }
      // Replacing a failed edit still needs to retry outstanding scores.
      retry();
      if (reason === 'new') {
        unwritten = undefined;
        replacing = seen !== null;
      }
      if (!unwritten) return commit(next, replaced?.reason ?? reason, accepted, replaced);
      // Preserve a first finish and the newest position after Undo until
      // both can be written in that order.
      if (reason === 'edit') unwritten.afterWin = next;
      return null;
    }

    function correctClock(elapsedMs: number, instance?: string) {
      const position = unwritten?.next ?? (replacing ? null : seen);
      if (!position || position.solved || position.recorded || elapsedMs <= position.elapsedMs) return;
      if (instance !== undefined && position.instance !== instance) return;
      if (applied < issued) {
        // A rewind can arrive while a move is waiting for the save lock.
        // Include the longest displayed time in that move's guarded write.
        pendingTime = Math.max(pendingTime, elapsedMs);
        return;
      }
      if (unwritten) {
        unwritten.next = { ...position, elapsedMs };
        return;
      }
      // Capture the position now. Rust rejects this write if another move
      // changes the position while it waits for the lock.
      const correction = { ...position, elapsedMs };
      void writeBeforeExit(backend, key, () => commit(correction, 'clock'));
    }

    return {
      key,
      correctClock,
      changed(event: StorageEvent) {
        if (event.key !== key || event.storageArea !== backend) return false;
        // A daily can be pruned before this tab can read the winning save.
        // A deletion still tells us the slot was previously occupied.
        if (event.oldValue !== null) hadSave = true;
        return true;
      },
      get saved() { return replacing ? null : seen; },
      get pendingWin() { return !!unwritten?.next.solved; },
      refresh() {
        unwritten = undefined;
        sharedWin = undefined;
        replacing = false;
        seen = latest() ?? null;
        return seen;
      },
      follow(
        restore: (snapshot: Snapshot) => number | void,
        advanceClock?: (ms: number) => void,
        rejected?: RejectedEdit
      ) {
        // Observe the clock during a queued edit but wait for the newest
        // result before following the position, including a later Undo.
        // If a daily disappeared, the decision still has the counted win.
        const saved = latest() ?? rejected?.stored;
        if (returned < issued) return;
        // A replay can use another hint. Keep the first finish time with
        // the visible result, and hide it after Undo.
        const editor = unwritten?.afterWin ?? unwritten?.next;
        const localWin = editor?.solved && unwritten ? { ...editor, elapsedMs: unwritten.next.elapsedMs } : undefined;
        if (!saved || replacing) return localWin;
        // Compare Undo with the result on screen. The original position
        // remains the write guard even if the first save never succeeded.
        const update = call<'progress' | 'clock' | 'win' | null>('follow', {
          seen: sharedWin ?? seen, saved, rejected: rejected?.attempted,
          pending: editor ?? sharedWin
        });
        if (!update) return localWin;
        // Share the counted result without letting a stale tab edit the win.
        if (update === 'win') {
          unwritten = undefined;
          // Keep the original write guard, but follow Undo by the winner.
          sharedWin = saved;
          return saved;
        }
        if (update === 'clock') {
          advanceClock?.(saved.elapsedMs);
          seen = saved;
          return localWin;
        }
        const elapsedMs = restore(saved);
        unwritten = undefined;
        sharedWin = undefined;
        seen = saved;
        if (elapsedMs !== undefined) correctClock(elapsedMs);
      },
      async persist(next: Snapshot, reason: Reason, accepted?: Accepted) {
        if (reason === 'new') pendingTime = 0;
        if (reason !== 'leave') sharedWin = undefined;
        const edit = ++issued;
        function apply() {
          pending.delete(edit);
          if (edit <= applied) return latest() ?? null;
          // Once this write runs it can no longer carry another correction.
          applied = edit;
          const rewind = pendingTime;
          pendingTime = 0;
          const save = rewind > next.elapsedMs ? { ...next, elapsedMs: rewind } : next;
          const collision = saveInput(save, reason, accepted);
          if (reason === 'leave' || (!unwritten && !scores.length)) {
            globalThis.window?.removeEventListener('pagehide', flushFailed);
          } else {
            globalThis.window?.addEventListener('pagehide', flushFailed);
          }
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
            // A denied lock can put Undo or departure ahead of a win.
            // Apply queued inputs first. Late grants skip completed edits.
            for (const [id, finish] of pending) if (id < edit) finish();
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
