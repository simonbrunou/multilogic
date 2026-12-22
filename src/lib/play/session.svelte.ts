import { untrack } from 'svelte';
import { SvelteDate } from 'svelte/reactivity';
import type { Difficulty, PuzzleType } from '../../engine/core/types';
import { daily, todayISO } from '../daily';
import type { GameStore } from '../game.svelte';
import { locale } from '../i18n';
import { generateInstance } from '../load-instance';
import { decodeShare, shareText } from '../share';
import { browserStorage, type Board, type RejectedEdit, type Snapshot } from '../storage';
import type { GrecoStore } from './greco.svelte';
import { liveClock } from './live-clock';

type Route = { type: PuzzleType; hash?: string };
type Storage = NonNullable<ReturnType<typeof browserStorage>>;
type Slot = ReturnType<Storage['open']>;

/** Bind the active route to one board, one save slot and at most one worker. */
export function playSession(store: GameStore | GrecoStore, route: () => Route | null) {
  let loading = $state(true);
  let error = $state(false);
  let solved = $state(false);
  let highlightErrors = $state(true);
  let difficulty = $state<Difficulty>('easy');
  let date = $state(todayISO(new SvelteDate()));
  let active: { type: PuzzleType; slot?: Slot; link?: ReturnType<typeof daily> } | undefined;
  let board: Board | undefined;
  let request: AbortController | undefined;
  let clock: ReturnType<typeof liveClock>;

  let revision = 0;

  function leaveClock() {
    clock?.close();
    clock = undefined;
  }

  function startClock(slot: Slot, current: Board, resumed: boolean) {
    const saved = slot.saved;
    const link = active?.link;
    const position = resumed && saved ? saved : store.snapshot(current, link ? 'daily' : difficulty);
    return liveClock(slot, position, store.startedAt, resumed);
  }

  async function showBoard(slot: Slot | undefined, resumed: boolean) {
    if (slot && !slot.pruned && board) {
      const joining = startClock(slot, board, resumed);
      clock = joining;
      if (joining) {
        loading = true;
        await joining.ready;
        if (clock !== joining) return;
        if (slot.pruned) leaveClock();
      }
    }
    loading = false;
    follow();
  }

  function resumePlay() {
    if (!clock) return;
    // Undo can leave the timer stopped while a longer time arrives. The
    // slot remembers that time even if a later edit changes nothing.
    store.resumeTimer();
    const saved = active?.slot?.saved?.elapsedMs ?? 0;
    store.advanceClock(clock.elapsed(Math.max(saved, store.elapsedNow())));
  }

  function showEdit(next: Snapshot, accepted: number | undefined, collision?: Snapshot | null) {
    if (accepted !== undefined) {
      // Rust can accept a longer time while the edit waits for the save lock.
      // The winning clock has stopped. Update it before showing the banner.
      if (next.solved) store.elapsedMs = accepted;
      else store.advanceClock(accepted);
    }
    solved = next.solved;
    // A storage event can arrive while a successful save is returning too.
    follow(collision ? { attempted: next, stored: collision } : undefined);
    // Keep sharing the start while the finish can still lose to another
    // tab's move. The displayed time stays stopped during the retry.
    if (active?.slot?.pendingWin) return;
    if (solved || active?.slot?.saved?.recorded) leaveClock();
    // An intervening Undo can supersede a rejected finish without a restore.
    else resumePlay();
  }

  async function persist(reason: 'new' | 'leave' | 'edit') {
    if (!active || !board) return;
    const current = ++revision;
    const next = store.snapshot(board, active.link ? 'daily' : difficulty);
    const playing = clock;
    // A previous finish may be rejected. Time this action independently.
    // If the earlier win counted, Rust keeps its recorded time.
    if (playing && reason !== 'new') {
      next.elapsedMs = playing.elapsed(next.elapsedMs);
    }
    const time = playing?.timeAtInput();
    if (reason === 'leave') {
      clock = undefined;
      playing?.depart();
      return active.slot?.persist(next, reason, undefined, time).finally(playing?.close);
    }
    if (!next.solved && reason === 'edit') solved = false;
    let accepted: number | undefined;
    const collision = await active.slot?.persist(next, reason, ms => {
      accepted = ms;
      // Undo can supersede the banner before the win counts. Retire only
      // this game's clock and keep the time that actually went into stats.
      if (next.solved && playing && clock === playing) {
        store.elapsedMs = ms;
        leaveClock();
      }
    }, time);
    if (revision === current && reason === 'edit') showEdit(next, accepted, collision);
    return collision;
  }

  function follow(rejected?: RejectedEdit) {
    if (loading || error || !board) return;
    try {
      const win = active?.slot?.follow(save => {
        // A competing edit can cancel a finish even while the document is
        // cached. Include the wait before restarting at the new position.
        if (!save.recorded) resumePlay();
        const elapsedMs = save.recorded ? save.elapsedMs : Math.max(save.elapsedMs, store.elapsedNow());
        store.restore({ ...save, elapsedMs });
        if (save.recorded) {
          store.stopTimer();
          leaveClock();
        }
        solved = save.solved;
        return elapsedMs;
      }, ms => store.advanceClock(ms), rejected, resumePlay);
      if (active?.slot?.pruned) leaveClock();
      if (win) {
        store.elapsedMs = win.elapsedMs;
        store.hintsUsed = win.hintsUsed;
        if (!active?.slot?.pendingWin) leaveClock();
      }
    } catch { /* An invalid save from another tab does not replace this game. */ }
  }

  function resume(save: Snapshot): boolean {
    if (!active) return false;
    try {
      const current = { type: active.type, instance: save.instance, solution: 'solution' in save ? save.solution : '' };
      store.loadBoard(current);
      store.restore(save);
      if (save.solved || save.recorded) store.stopTimer();
      if (!active.link) difficulty = save.difficulty as Difficulty;
      board = current;
      solved = save.solved;
      return true;
    } catch {
      store.stopTimer();
      return false;
    }
  }

  async function newGame(band: Difficulty) {
    if (!active) return;
    const { type, link, slot } = active;
    request?.abort();
    request = new AbortController();
    const { signal } = request;
    leaveClock();
    store.stopTimer();
    loading = true;
    revision++;
    solved = false;
    error = false;
    board = undefined;
    difficulty = band;
    const seed = link?.seed ?? `${type}-${Date.now()}-${Math.random()}`;
    try {
      const timeout = link || type === 'grecolatin' ? 6000 : 4000;
      const next = await generateInstance(type, band, seed, timeout, signal);
      if (signal.aborted) return;
      const current = { type, ...next };
      store.loadBoard(current);
      board = current;
      // Generation can finish after another tab has saved this slot.
      const collision = await persist('new');
      if (signal.aborted) return;
      const latest = collision && slot?.refresh();
      await showBoard(slot, !!latest && resume(latest));
    } catch {
      if (signal.aborted) return;
      error = true;
      loading = false;
    }
  }

  function open({ type, hash }: Route) {
    const storage = browserStorage();
    highlightErrors = storage?.getSettings().highlightErrors ?? true;
    const today = todayISO(new SvelteDate());
    const shared = hash ? decodeShare(hash) : null;
    date = shared?.type === type ? shared.date : today;
    const link = hash === undefined ? undefined : daily(type, date);
    if (link) storage?.pruneDailies([today, date]);
    const slot: Slot | undefined = storage?.open(link?.slot ?? 'play:' + type, type, !!link, save => {
      if (active?.slot !== slot || !clock?.observe(save)) return;
      store.advanceClock(save?.elapsedMs ?? clock.elapsed(0));
    });
    active = { type, slot, link };
    const sync = (event: StorageEvent) => {
      if (!slot?.changed(event) || active?.slot !== slot) return;
      if (slot.pruned && clock && loading) {
        // A joining tab already publishes its start. Detach it before a
        // reopened link can inherit that time, even while the query waits.
        leaveClock();
        loading = false;
      }
      follow();
    };
    const onReturn = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      // The pagehide retry can count a win, including one followed by
      // Undo. Close the clock before it can publish its start again.
      if (slot?.saved?.recorded) leaveClock();
      follow();
    };
    window.addEventListener('pageshow', onReturn);
    window.addEventListener('storage', sync);
    error = false;
    store.onEdit = () => { void persist('edit'); };
    store.onStart = start => clock?.advance(start);
    store.onRewind = ms => {
      if (!loading && board) slot?.correctClock(ms, board.instance);
    };
    if (slot?.saved && resume(slot.saved)) void showBoard(slot, true);
    else void newGame(link ? 'medium' : 'easy');
    return () => {
      window.removeEventListener('pageshow', onReturn);
      request?.abort();
      store.stopTimer();
      store.onEdit = undefined;
      store.onStart = undefined;
      store.onRewind = undefined;
      // Keep observing deletions until the final queued save has run.
      void persist('leave').finally(() => window.removeEventListener('storage', sync));
      active = undefined;
      board = undefined;
    };
  }

  $effect(() => {
    const next = route();
    if (next) return untrack(() => open(next));
  });

  async function share() {
    if (!active?.link) return;
    const { type, link } = active;
    const text = shareText({ type, date, timeMs: store.elapsedMs, hints: store.hintsUsed }, locale());
    const url = location.origin + '/daily/' + type + link.hash;
    try { await navigator.clipboard.writeText(text + '\n' + url); } catch { /* clipboard unavailable */ }
  }

  return {
    get date() { return date; },
    get difficulty() { return difficulty; },
    get loading() { return loading; },
    get highlightErrors() { return highlightErrors; },
    get solved() { return solved; },
    get error() { return error; },
    newGame, share
  };
}
