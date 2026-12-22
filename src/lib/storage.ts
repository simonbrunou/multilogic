import { call } from '#game';
import { retireUnsaved } from './play/live-clock';
import { writeBeforeExit } from './save-lock';
import type { PuzzleType } from '../engine/core/types';
import { loadSlot, readEnvelope, readJson, SCHEMA_VERSION, type StorageLike } from './game-slots';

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
interface Write { save: Snapshot; count: boolean; existing?: boolean }
type InputTime = (session: string | null | undefined) => number;
interface Unwritten {
  accepted?: Accepted;
  time?: InputTime;
  before: Snapshot | null;
  initial?: Snapshot;
  next: Snapshot;
  reason: 'edit' | 'new';
  afterWin?: Snapshot;
}
interface Attempt {
  accepted?: Accepted;
  retrying?: Unwritten;
  time?: InputTime;
}

function withElapsed(save: Snapshot, elapsedMs = 0): Snapshot {
  return elapsedMs > save.elapsedMs ? { ...save, elapsedMs } : save;
}

function newId() {
  return crypto.getRandomValues(new Uint32Array(3)).join('.');
}

// A replay can change the hint count. Display the latest position with
// the first finish time on a win. Undo hides that result.
function pendingPosition(failed: Unwritten) {
  const position = failed.afterWin ?? failed.next;
  return position.solved ? { ...position, elapsedMs: failed.next.elapsedMs } : position;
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

  function saveGame<T>(slot: string, game: T, session?: string): boolean {
    return write('ml:game:' + slot, { version: SCHEMA_VERSION, data: game, session });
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

  function open(slot: string, type: PuzzleType, daily: boolean, observe?: (save: Snapshot | null) => void) {
    const key = 'ml:game:' + slot;
    // A peer can create, win and prune this daily before our first write.
    // In that case both reads of the game itself can return null.
    function lastPrune() {
      const value = read<unknown>('ml:pruned:' + slot);
      return typeof value === 'string' || value === undefined ? value : null;
    }
    let atOpen = daily ? lastPrune() : null;
    // Undefined until this tab reads or writes a daily save. Null means
    // an untagged version 3 save, including one written after rollback.
    let session: string | null | undefined;

    function readBoard(missing?: () => void) {
      const env = readEnvelope(backend, slot, missing);
      if (!env) return env;
      const save = call<Snapshot | null>('resume', [env.data, type, daily]);
      if (save && daily) {
        const id = typeof env.session === 'string' && env.session ? env.session : null;
        if (session !== undefined && id && session !== id) {
          // A fresh game replaced ours before the deletion event arrived.
          missing?.();
          return null;
        }
        session = id;
      }
      return save;
    }

    function writeBoard(save: Snapshot) {
      const id = daily && session === undefined ? newId() : session;
      if (!saveGame(slot, save, id ?? undefined)) return false;
      session = id;
      return true;
    }

    let seen = readBoard() ?? null;
    // Keep the old position as the write guard for a replacement. Its
    // clock and recorded flag belong to the game the player left.
    let state: 'current' | 'replacing' | 'rejected' | 'pruned' = 'current';
    let hadSave = seen !== null;
    // Applying an edit can precede its return to the editor.
    let issued = 0;
    let applied = 0;
    let returned = 0;
    let pendingTime = 0;
    const pending = new Map<number, () => Snapshot | null>();
    let unwritten: Unwritten | undefined;
    // When the first save fails, keep the initial board and the latest
    // rejected edit until the editor compares them with the current save.
    let rejectedStart: { initial: Snapshot; attempted: Snapshot } | undefined;
    let rejectedOnHide: RejectedEdit | undefined;
    let sharedWin: Snapshot | undefined;
    const scores: { difficulty: string; elapsedMs: number }[] = [];

    function missing() {
      if (daily && hadSave) retire();
    }

    function retire() {
      // The same link can open a fresh game after pruning. Keep only the
      // statistics still owed for a win saved before this deletion.
      state = 'pruned';
      unwritten = undefined;
      pendingTime = 0;
    }

    function recheck() {
      if (state === 'pruned') return null;
      if (daily) {
        const now = lastPrune();
        if (now === undefined) return undefined;
        // A board read at entry still has its own write checks. With no
        // readable board or marker we cannot assume a deletion is old.
        if (atOpen === undefined) atOpen = session === undefined ? null : now;
        if (now !== atOpen) {
          retire();
          return null;
        }
      }
      return readBoard(missing);
    }

    function latest() {
      const waiting = atOpen === undefined;
      const saved = recheck();
      if (saved) {
        hadSave = true;
        if (state === 'current') observe?.(saved);
      } else if (waiting && atOpen === null && session === undefined && state === 'current') {
        // The clock can share its unsaved start even if writes still fail.
        observe?.(null);
      }
      return saved;
    }

    function countWins() {
      while (scores.length) {
        const { difficulty, elapsedMs } = scores[0];
        if (!recordSolve(type, difficulty, elapsedMs)) break;
        scores.shift();
      }
    }

    function accept(change: Write, { accepted, retrying }: Attempt) {
      rejectedStart = undefined;
      seen = change.save;
      state = 'current';
      hadSave = true;
      observe?.(seen);
      if (change.count) {
        scores.push({ difficulty: seen.difficulty, elapsedMs: seen.elapsedMs });
        countWins();
      }
      // Undo can already be on screen when the first finish counts.
      accepted?.(seen.elapsedMs);
      if (retrying?.afterWin) commit(retrying.afterWin, 'edit');
    }

    function checkpoint(next: Snapshot, reason: Reason | 'clock', stored: Snapshot | null | undefined, { retrying, time }: Attempt) {
      // Another tab can create the same game while the first save fails.
      // Ask Rust to check an edit against the initial position in that case.
      const joining = stored && retrying?.initial;
      // Leaving can extend the peer's clock after a rejected first save.
      // Never use this fallback to authorize an edit.
      const departing = daily && reason === 'leave' ? rejectedStart?.initial : null;
      const before = joining ?? (retrying ? retrying.before : seen ?? departing ?? null);
      const action = joining ? 'join' : reason;
      // An empty slot can have an earlier unsaved start in another tab.
      const recovered = daily && stored !== undefined ? time?.(session) : undefined;
      const retryWin = (joining || reason === 'edit') && retrying?.next.solved && next.solved;
      // A denied read can only produce a pending local position. Keep it
      // even if an event announced another tab's first save. A retry must
      // read the slot and check the original position before writing.
      return call<Write | null>('checkpoint', {
        seen: before, stored: stored === undefined ? before : stored,
        hadSave: stored !== undefined && hadSave, next: withElapsed(next, recovered), reason: retryWin ? 'retrywin' : action
      });
    }

    // A queued Redo can run before the editor handles the result of Undo.
    // Check that Undo against a fresh read before evaluating the newer edit.
    function checkQueuedUndo(stored: Snapshot | null | undefined) {
      if (!rejectedStart || seen || !stored) return;
      const update = comparePosition(stored, undefined, { attempted: rejectedStart.attempted, stored });
      if (update === 'adopt' || update === 'clock') {
        seen = stored;
        rejectedStart = undefined;
      }
    }

    function reject(next: Snapshot, stored: Snapshot | null | undefined, retrying?: Unwritten) {
      const initial = retrying?.initial ?? rejectedStart?.initial;
      if (stored && initial) rejectedStart = { initial, attempted: next };
      if (state === 'replacing') state = 'rejected';
      return stored ?? null;
    }

    // A read can fail during Undo or during the queued edit after it.
    // Keep the initial position for comparison if Undo reached it.
    // A later read must still match before we can write.
    function deferredStart(next: Snapshot, reason: 'edit' | 'new', retrying?: Unwritten) {
      if (retrying?.initial) return retrying.initial;
      if (seen) return;
      if (reason === 'new') return next;
      if (!rejectedStart) return;
      const { initial, attempted } = rejectedStart;
      if ([attempted, next].some(edit => call<boolean>('matchesStart', [initial, edit]))) return initial;
    }

    function keepFirstWin(failed: Unwritten) {
      if (!failed.next.solved) return false;
      // A finish based on a rejected move cannot claim a later Undo.
      if (rejectedStart && !failed.before && !failed.initial) return false;
      return failed.reason === 'new' || !failed.before?.recorded;
    }

    function commit(next: Snapshot, reason: Reason | 'clock', attempt: Attempt = {}): Snapshot | null {
      const { accepted, retrying, time } = attempt;
      if (state !== 'current' && reason !== 'new') return null;
      const stored = latest();
      if (state === 'pruned') return null;
      if (reason === 'edit' && !retrying) checkQueuedUndo(stored);
      const change = checkpoint(next, reason, stored, attempt);
      if (change === null) return reject(next, stored, retrying);
      if (stored === undefined || (!change.existing && !writeBoard(change.save))) {
        if (reason === 'new' || reason === 'edit') {
          const initial = deferredStart(change.save, reason, retrying);
          unwritten = { before: seen, ...retrying, initial, next: change.save, reason, time, accepted };
        }
        return null;
      }
      accept(change, attempt);
      return null;
    }

    function retry() {
      countWins();
      if (!unwritten) return;
      const failed = unwritten;
      unwritten = undefined;
      // Recheck the position this tab originally saw. A rejected edit must
      // never become eligible just because the editor followed another tab.
      const collision = commit(failed.next, failed.reason, {
        retrying: failed,
        time: failed.time,
        accepted: failed.accepted
      });
      if (collision) return { attempted: pendingPosition(failed), stored: collision };
    }

    function flushFailed() {
      // A queued edit has its own pagehide handler and may undo this one.
      // Keep both positions. On a cached return a fresh read can fail
      // or the other tab's counted win may already have been pruned.
      if (applied === issued) rejectedOnHide = retry() ?? rejectedOnHide;
    }

    function saveInput(next: Snapshot, reason: Reason, accepted?: Accepted, time?: InputTime) {
      rejectedOnHide = undefined;
      let replaced: Unwritten | undefined;
      if (unwritten && reason === 'edit') {
        // The latest edit replaces every earlier move except a first win.
        // If only that win fits now, keep just this edit for the next retry.
        unwritten.afterWin = undefined;
        if (!keepFirstWin(unwritten)) {
          replaced = unwritten;
          unwritten = undefined;
        }
      }
      // Replacing a failed edit still needs to retry outstanding scores.
      retry();
      if (reason === 'new') {
        rejectedStart = undefined;
        unwritten = undefined;
        if (state !== 'pruned' && seen !== null) state = 'replacing';
      }
      if (!unwritten) return commit(next, replaced?.reason ?? reason, { accepted, retrying: replaced, time });
      // Preserve a first finish and the newest position after Undo until
      // both can be written in that order.
      if (reason === 'edit') unwritten.afterWin = next;
      return null;
    }

    function correctClock(elapsedMs: number, instance?: string) {
      const position = unwritten?.next ?? (state === 'current' ? seen : null);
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

    // Rust can accept a matching position without restoring the grid.
    // A different position still needs the ordinary progress checks.
    function comparePosition(saved: Snapshot, editor?: Snapshot, conflict?: RejectedEdit) {
      return call<'progress' | 'clock' | 'resume' | 'adopt' | 'win' | null>('follow', {
        seen: sharedWin ?? seen ?? unwritten?.initial ?? null,
        initial: conflict ? rejectedStart?.initial : undefined,
        saved,
        rejected: conflict?.attempted,
        returning: conflict !== undefined && conflict === rejectedOnHide,
        pending: editor ?? sharedWin
      });
    }

    return {
      key,
      get pruneMarker() { return atOpen; },
      retire,
      correctClock,
      changed(event: StorageEvent) {
        if (event.storageArea !== backend || (event.key !== key && event.key !== null)) return false;
        // An insertion can be the only evidence of a save while reads
        // are denied. Never load a position from the event itself.
        if (event.oldValue !== null || event.newValue !== null) hadSave = true;
        if (event.newValue === null && (event.oldValue !== null || event.key === null)) missing();
        return true;
      },
      get session() { return session; },
      get pruned() { return state === 'pruned'; },
      get saved() { return state === 'current' ? seen : null; },
      get pendingWin() { return !!unwritten?.next.solved; },
      refresh() {
        rejectedStart = undefined;
        unwritten = undefined;
        sharedWin = undefined;
        if (state === 'pruned') return null;
        state = 'current';
        seen = latest() ?? null;
        return seen;
      },
      follow(
        restore: (snapshot: Snapshot) => number | void,
        advanceClock?: (ms: number) => void,
        rejected?: RejectedEdit,
        resume?: () => void
      ) {
        // Observe the clock during a queued edit but wait for the newest
        // result before following the position, including a later Undo.
        // If a daily disappeared, the decision still has the counted win.
        const conflict = rejected ?? rejectedOnHide;
        const saved = latest() ?? conflict?.stored;
        if (returned < issued) return;
        const editor = unwritten && pendingPosition(unwritten);
        const localWin = editor?.solved ? editor : undefined;
        if (!saved || state === 'replacing' || state === 'rejected') return localWin;
        const update = comparePosition(saved, editor, conflict);
        rejectedOnHide = undefined;
        rejectedStart = undefined;
        if (!update) return localWin;
        // Share the counted result without letting a stale tab edit the win.
        if (update === 'win') {
          unwritten = undefined;
          // Keep the original write guard, but follow Undo by the winner.
          sharedWin = saved;
          return saved;
        }
        if (update !== 'progress') {
          // An 'adopt' result only sets the guard for the next edit.
          if (update === 'clock') advanceClock?.(saved.elapsedMs);
          seen = saved;
          if (update === 'resume' && state === 'current') resume?.();
          return localWin;
        }
        const elapsedMs = restore(saved);
        unwritten = undefined;
        sharedWin = undefined;
        seen = saved;
        if (elapsedMs !== undefined) correctClock(elapsedMs);
      },
      async persist(next: Snapshot, reason: Reason, accepted?: Accepted, time?: InputTime) {
        // Remember a peer's daily before waiting for the save lock. If the
        // peer prunes it, both the storage event and lock revocation can
        // arrive after this tab retries its first write.
        if (reason === 'leave' && daily && session === undefined && recheck()) hadSave = true;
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
          const save = withElapsed(next, rewind);
          const collision = saveInput(save, reason, accepted, time);
          if (reason === 'leave' || (!unwritten && !scores.length)) {
            globalThis.window?.removeEventListener('pagehide', flushFailed);
          } else {
            globalThis.window?.addEventListener('pagehide', flushFailed);
          }
          if (collision && rewind && reason === 'edit') {
            // An empty Undo writes nothing. Try the guarded clock update
            // before a waiting win can read this position.
            return commit(save, 'clock', { accepted, time });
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
    const key = 'ml:game:' + slot;
    try {
      if (!slot.startsWith('daily:')) return backend.removeItem(key);
      const pruned = 'ml:pruned:' + slot;
      const id = newId();
      const marked = write(pruned, id);
      backend.removeItem(key);
      // Removing the board can free space for the marker.
      if (!marked) write(pruned, id);
      retireUnsaved(key);
    } catch { /* storage disabled */ }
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
