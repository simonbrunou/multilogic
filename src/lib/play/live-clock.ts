import type { Snapshot } from '../storage';

type Slot = {
  key: string;
  readonly session: string | null | undefined;
  readonly pruneMarker: string | null | undefined;
  retire(): void;
};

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

function earliest(held: LockInfo[], prefix?: string, unsavedSlot?: string) {
  let first = Infinity;
  if (!prefix) return first;
  for (const { name, clientId } of held) {
    if (!name?.startsWith(prefix)) continue;
    if (unsavedSlot && !hasStart(held, unsavedSlot, clientId)) continue;
    const since = Number(name.slice(prefix.length));
    if (Number.isSafeInteger(since)) first = Math.min(first, since);
  }
  return first;
}

// A returning tab can win before another page receives a storage event.
// Keep the earliest active start available for the same unfinished game.
export function liveClock(slot: Slot, save: Snapshot, start: number, resumed: boolean) {
  if (save.solved || save.recorded) return;
  const daily = save.difficulty === 'daily';
  const board = [slot.key, save.difficulty, save.instance];
  let session = slot.session;
  let marker = slot.pruneMarker;
  let joined = false;
  let release: (() => void) | undefined;
  let unwatch: (() => void) | undefined;
  let candidates: LockInfo[] | undefined;

  // An older client can drop a session ID. An unsaved tab has none yet.
  // Match these starts by the last deletion, even if revocation failed.
  function prefix(id: Slot['session']) {
    const parts: (string | null)[] = [...board];
    if (daily && typeof id === 'string') parts.push(id);
    else if (daily) {
      const last = slot.pruneMarker;
      if (last === undefined) return;
      if (last !== null) parts.push(id === null ? null : '', last);
      else if (id === undefined) parts.push('');
    }
    return 'ml:playing:' + JSON.stringify(parts) + ':';
  }

  function match(held: LockInfo[], id: Slot['session']) {
    if (!daily) return earliest(held, prefix(id));
    const unsaved = earliest(held, prefix(undefined), slot.key);
    return id === undefined ? unsaved : Math.min(unsaved, earliest(held, prefix(id)));
  }

  function stopPublishing() {
    joined = false;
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
      const name = prefix(session);
      if (!name) return;
      let end!: () => void;
      const untilLeave = new Promise<void>(resolve => { end = resolve; });
      void locks.request(name + start, { mode: 'shared' }, () => untilLeave).catch(() => {});
      release?.();
      release = end;
    } catch { /* Denied locks leave the ordinary save and storage events in use. */ }
  }

  function advance(since: number) {
    if (since >= start) return;
    start = since;
    if (release) publish();
  }

  function syncStart(playing: boolean) {
    if (session === slot.session && marker === slot.pruneMarker) return;
    session = slot.session;
    marker = slot.pruneMarker;
    if (playing && candidates) start = Math.min(start, match(candidates, session));
    // The marker can become readable before the game. Keep watching for
    // deletion and keep the saved starts until we can match the session.
    if (session !== undefined) {
      candidates = undefined;
      stopWatching();
    }
    if (joined) publish();
  }

  async function join() {
    if (joined) return;
    joined = true;
    publish();
    if (!daily && !resumed) return;
    try {
      const held = (await navigator.locks.query()).held ?? [];
      if (!joined) return;
      // Revisit this snapshot if a denied read hid the session or marker.
      if (daily && (session === undefined || marker === undefined)) candidates = held;
      advance(match(held, session));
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
      const local = start;
      return (id: Slot['session']) => {
        const since = match(starts, id);
        return since < local ? at - since : 0;
      };
    },
    observe(saved: Snapshot | null) {
      // Another edit can still be queued. Count the wait from the first
      // observation of this time, without replacing the local position.
      if (saved && (saved.instance !== save.instance || saved.difficulty !== save.difficulty)) return false;
      const playing = !saved?.solved && !saved?.recorded;
      syncStart(playing);
      if (playing && saved) advance(Date.now() - saved.elapsedMs);
      return playing;
    },
    elapsed(ms: number) { return Math.max(ms, Date.now() - start); },
    close
  };
}
