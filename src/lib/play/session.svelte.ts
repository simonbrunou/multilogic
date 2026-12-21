import { untrack } from 'svelte';
import { SvelteDate } from 'svelte/reactivity';
import type { Difficulty, PuzzleType } from '../../engine/core/types';
import { daily, todayISO } from '../daily';
import type { GameStore } from '../game.svelte';
import { locale } from '../i18n';
import { generateInstance } from '../load-instance';
import { decodeShare, shareText } from '../share';
import { browserStorage, type Board, type Snapshot } from '../storage';
import type { GrecoStore } from './greco.svelte';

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

  let revision = 0;

  async function persist(reason: 'new' | 'leave' | 'edit') {
    if (!active || !board) return;
    const current = ++revision;
    const target = active.link ? 'daily' : difficulty;
    const next = store.snapshot(board, target);
    if (!next.solved && reason !== 'leave') solved = false;
    const collision = await active.slot?.persist(next, reason);
    // Let the save finish before offering to share or start another game.
    if (revision === current && reason !== 'leave') {
      solved = next.solved;
      if (reason === 'edit' && collision) follow();
    }
    return collision;
  }

  function follow() {
    if (loading || error || !board) return;
    try {
      active?.slot?.follow(save => {
        const elapsedMs = Math.max(save.elapsedMs, store.elapsedNow());
        store.restore({ ...save, elapsedMs });
        solved = save.solved;
        return elapsedMs;
      }, ms => store.advanceClock(ms));
    } catch { /* An invalid save from another tab does not replace this game. */ }
  }

  function resume(save: Snapshot): boolean {
    if (!active) return false;
    try {
      const current = { type: active.type, instance: save.instance, solution: 'solution' in save ? save.solution : '' };
      store.loadBoard(current);
      store.restore(save);
      if (save.solved) store.stopTimer();
      if (!active.link) difficulty = save.difficulty as Difficulty;
      board = current;
      solved = save.solved;
      loading = false;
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
      if (collision) {
        const latest = slot?.refresh();
        if (latest) resume(latest);
      }
    } catch {
      if (!signal.aborted) error = true;
    } finally {
      if (!signal.aborted) loading = false;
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
    const slot = storage?.open(link?.slot ?? 'play:' + type, type, !!link);
    active = { type, slot, link };
    const sync = (event: StorageEvent) => { if (event.key === slot?.key) follow(); };
    window.addEventListener('storage', sync);
    error = false;
    store.onEdit = () => { void persist('edit'); };
    if (!slot?.saved || !resume(slot.saved)) void newGame(link ? 'medium' : 'easy');
    return () => {
      window.removeEventListener('storage', sync);
      request?.abort();
      store.stopTimer();
      store.onEdit = undefined;
      void persist('leave');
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
