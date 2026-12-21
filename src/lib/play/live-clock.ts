import type { Snapshot } from '../storage';

type Slot = { key: string; readonly session: string | null | undefined; retire(): void };

const unsavedKey = (key: string) => 'ml:unsaved:' + key;

// Storage events can wait behind a dialog. A reopened daily can ignore
// the unsaved start as soon as the browser revokes this lock.
export function retireUnsaved(key: string) {
  try {
    void globalThis.navigator?.locks?.request(unsavedKey(key), { steal: true }, () => {}).catch(() => {});
  } catch { /* A storage event can still retire the clock. */ }
}

function shareUnsaved(key: string, revoked: () => void) {
  let release!: () => void;
  const untilSaved = new Promise<void>(resolve => { release = resolve; });
  let held = false;
  void navigator.locks.request(unsavedKey(key), { mode: 'shared' }, () => {
    held = true;
    return untilSaved;
  }).catch(() => {
    if (held) revoked();
  });
  return release;
}

function hasStart(held: LockInfo[], key: string, clientId?: string) {
  return clientId && held.some(lock => lock.name === unsavedKey(key) && lock.clientId === clientId);
}

function activeStarts(held: LockInfo[], key: string, unsaved?: string) {
  const starts = new Map<string, number>();
  for (const { name, clientId } of held) {
    if (!name?.startsWith('ml:playing:')) continue;
    const end = name.lastIndexOf(':') + 1;
    const prefix = name.slice(0, end);
    if (prefix === unsaved && !hasStart(held, key, clientId)) continue;
    const since = Number(name.slice(end));
    if (Number.isSafeInteger(since)) starts.set(prefix, Math.min(starts.get(prefix) ?? since, since));
  }
  return starts;
}

// A returning tab can win before another page receives a storage event.
// Keep the earliest active start available for the same unfinished game.
export function liveClock(slot: Slot, save: Snapshot, start: number, resumed: boolean) {
  if (save.solved || save.recorded) return;
  const daily = save.difficulty === 'daily';
  const board = [slot.key, save.difficulty, save.instance];
  // Keep the original key for free play and untagged saves. An empty
  // fourth field denotes a daily that has yet to find or write its save.
  function prefix(id: string | null | undefined) {
    const parts = daily && id !== null ? [...board, id ?? ''] : board;
    return 'ml:playing:' + JSON.stringify(parts) + ':';
  }
  let session = slot.session;
  let release: (() => void) | undefined;
  let unwatch: (() => void) | undefined;
  let candidates: Map<string, number> | undefined;

  function stopPublishing() {
    release?.();
    release = undefined;
  }

  function stopWatching() {
    unwatch?.();
    unwatch = undefined;
  }

  function leave() {
    stopPublishing();
    stopWatching();
  }

  function close() {
    window.removeEventListener('pagehide', leave);
    window.removeEventListener('pageshow', join);
    leave();
  }

  // A queued final save still needs to know if another tab prunes the
  // daily. Keep that listener until the save finishes or pagehide runs.
  function depart() {
    window.removeEventListener('pageshow', join);
    stopPublishing();
  }

  function watch() {
    const end = shareUnsaved(slot.key, () => {
      if (unwatch !== end) return;
      slot.retire();
      close();
    });
    unwatch = end;
  }

  function publish() {
    try {
      const locks = navigator.locks;
      if (!locks) return;
      if (daily && session === undefined && !unwatch) watch();
      if (!locks.query) return;
      let end!: () => void;
      const untilLeave = new Promise<void>(resolve => { end = resolve; });
      void locks.request(prefix(session) + start, { mode: 'shared' }, () => untilLeave).catch(() => {});
      release?.();
      release = end;
    } catch { /* Denied locks leave the ordinary save and storage events in use. */ }
  }

  function advance(since: number) {
    if (since >= start) return;
    start = since;
    if (release) publish();
  }

  async function join() {
    if (release) return;
    publish();
    if ((!daily && !resumed) || !release) return;
    try {
      const held = (await navigator.locks.query()).held ?? [];
      if (!release) return;
      const unsaved = daily ? prefix(undefined) : undefined;
      const starts = activeStarts(held, slot.key, unsaved);
      // A denied read can leave this tab without the ID of an open daily.
      // Keep other starts separate until the first successful read.
      if (daily && session === undefined) candidates = starts;
      advance(starts.get(prefix(session)) ?? start);
      if (unsaved) advance(starts.get(unsaved) ?? start);
    } catch { /* Listing locks can be unavailable even when requests work. */ }
  }

  window.addEventListener('pagehide', leave);
  window.addEventListener('pageshow', join);
  return {
    ready: join(),
    advance,
    depart,
    timeAtInput() {
      const starts = candidates;
      if (!starts) return;
      // Use the time of this action even if the first readable save
      // arrives after the player finishes or leaves.
      const at = Date.now();
      return (id: string | null) => at - (starts.get(prefix(id)) ?? at);
    },
    observe(saved: Snapshot) {
      // Another edit can still be queued. Count the wait from the first
      // observation of this time, without replacing the local position.
      if (saved.instance !== save.instance || saved.difficulty !== save.difficulty) return false;
      if (session !== slot.session) {
        session = slot.session;
        if (!saved.solved && !saved.recorded) start = Math.min(start, candidates?.get(prefix(session)) ?? start);
        candidates = undefined;
        stopWatching();
        if (release) publish();
      }
      if (saved.solved || saved.recorded) return false;
      advance(Date.now() - saved.elapsedMs);
      return true;
    },
    elapsed(ms: number) { return Math.max(ms, Date.now() - start); },
    close
  };
}
