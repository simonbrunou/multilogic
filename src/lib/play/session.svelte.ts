import { untrack } from 'svelte';
import { SvelteDate } from 'svelte/reactivity';
import type { Difficulty, PuzzleType } from '../../engine/core/types';
import { deserializeInstance } from '../../engine/puzzles/grecolatin/rules';
import { daily, todayISO } from '../daily';
import { GameStore } from '../game.svelte';
import { locale } from '../i18n';
import { generateInstance } from '../load-instance';
import { decodeShare, shareText } from '../share';
import { browserStorage, type SavedGame, type SavedGreco } from '../storage';
import { GrecoStore } from './greco.svelte';
import { PLAY_UI } from './registry';

type Board = { instance: string; solution: string };
type Route = { type: PuzzleType; hash?: string };
type Storage = NonNullable<ReturnType<typeof browserStorage>>;
type Slot = ReturnType<Storage['open']>;

function loadNumbers(store: GameStore, type: PuzzleType, board: Board, save?: SavedGame) {
  const game = PLAY_UI[type]!.makeGame(board.instance, board.solution);
  if (save) game.restore(save.cells, save.notes);
  store.load(game, save?.elapsedMs, save?.hintsUsed);
}

function load(store: GameStore | GrecoStore, type: PuzzleType, board: Board, save?: SavedGame | SavedGreco) {
  if (store instanceof GrecoStore) {
    const { n, digitClues, letterClues } = deserializeInstance(board.instance);
    store.load(n, digitClues, letterClues);
    if (save && 'digits' in save) {
      store.restoreState(save.digits, save.letters, save.elapsedMs);
      store.hintsUsed = save.hintsUsed;
    }
  } else {
    loadNumbers(store, type, board, save && 'cells' in save ? save : undefined);
  }
  if (save?.solved) store.stopTimer();
}

function snapshot(
  store: GameStore | GrecoStore, type: PuzzleType, difficulty: string, board: Board
): SavedGame | SavedGreco {
  const common = {
    difficulty, instance: board.instance, elapsedMs: store.elapsedMs,
    hintsUsed: store.hintsUsed, recorded: false
  };
  if (store instanceof GrecoStore) {
    const { valid, complete } = store.result;
    return {
      ...common, type: 'grecolatin', digits: store.digits, letters: store.letters,
      solved: valid && complete
    };
  }
  const game = store.game!;
  const notes: SavedGame['notes'] = [];
  game.notes.forEach((digits, i) => { if (digits.size) notes.push([i, [...digits]]); });
  return { ...common, type, solution: board.solution, cells: game.cells, notes, solved: game.isSolved() };
}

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
    const next = snapshot(store, active.type, target, board);
    if (!next.solved && reason !== 'leave') solved = false;
    const collision = await active.slot?.persist(next, reason);
    // Let the save finish before offering to share or start another game.
    if (revision === current && reason !== 'leave') solved = next.solved;
    return collision;
  }

  function resume(save: SavedGame | SavedGreco): boolean {
    if (!active) return false;
    try {
      const current = { instance: save.instance, solution: 'solution' in save ? save.solution : '' };
      load(store, active.type, current, save);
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
      load(store, type, next);
      board = next;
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
    error = false;
    store.onEdit = () => { void persist('edit'); };
    if (!slot?.saved || !resume(slot.saved)) void newGame(link ? 'medium' : 'easy');
    return () => {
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
