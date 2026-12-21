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

function shareUnsaved(slot: Slot, untilLeave: Promise<void>, revoked: () => void) {
  let held = false;
  void navigator.locks.request(unsavedKey(slot.key), { mode: 'shared' }, () => {
    held = true;
    return untilLeave;
  }).catch(() => {
    if (held) revoked();
  });
}

function hasStart(held: LockInfo[], key: string, clientId?: string) {
  return clientId && held.some(lock => lock.name === unsavedKey(key) && lock.clientId === clientId);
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

  function leave() {
    release?.();
    release = undefined;
  }

  function close() {
    window.removeEventListener('pagehide', leave);
    window.removeEventListener('pageshow', join);
    leave();
  }

  function publish() {
    try {
      const locks = navigator.locks;
      if (!locks?.query) return;
      let end!: () => void;
      const untilLeave = new Promise<void>(resolve => { end = resolve; });
      void locks.request(prefix(session) + start, { mode: 'shared' }, () => untilLeave).catch(() => {});
      release?.();
      release = end;
      if (daily && session === undefined) {
        shareUnsaved(slot, untilLeave, () => {
          if (release !== end) return;
          slot.retire();
          close();
        });
      }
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
      // A daily can already be open in a tab whose first write failed.
      // Compare session IDs even if a previous game had identical clues.
      const current = prefix(session);
      const unsaved = prefix(undefined);
      let earliest = start;
      for (const { name, clientId } of held) {
        if (!name) continue;
        if (daily && name.startsWith(unsaved)) {
          if (!hasStart(held, slot.key, clientId)) continue;
        } else if (!name.startsWith(current)) continue;
        const since = Number(name.slice(name.lastIndexOf(':') + 1));
        if (Number.isSafeInteger(since)) earliest = Math.min(earliest, since);
      }
      advance(earliest);
    } catch { /* Listing locks can be unavailable even when requests work. */ }
  }

  window.addEventListener('pagehide', leave);
  window.addEventListener('pageshow', join);
  return {
    ready: join(),
    advance,
    observe(saved: Snapshot) {
      // Another edit can still be queued. Count the wait from the first
      // observation of this time, without replacing the local position.
      if (saved.instance !== save.instance || saved.difficulty !== save.difficulty) return false;
      if (session !== slot.session) {
        session = slot.session;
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
