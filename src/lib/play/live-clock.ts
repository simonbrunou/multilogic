import type { Snapshot } from '../storage';

// A returning tab can win before another page receives a storage event.
// Keep the earliest active start available for the same unfinished game.
export function liveClock(slot: string, save: Snapshot, start: number, checkPeers: boolean) {
  if (save.solved || save.recorded) return;
  const prefix = 'ml:playing:' + JSON.stringify([slot, save.difficulty, save.instance]) + ':';
  let release: (() => void) | undefined;

  function leave() {
    release?.();
    release = undefined;
  }

  function publish() {
    try {
      const locks = navigator.locks;
      if (!locks?.query) return;
      let end!: () => void;
      const untilLeave = new Promise<void>(resolve => { end = resolve; });
      void locks.request(prefix + start, { mode: 'shared' }, () => untilLeave).catch(() => {});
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
    if (!checkPeers || !release) return;
    try {
      const held = (await navigator.locks.query()).held ?? [];
      let earliest = start;
      for (const { name } of held) {
        if (!name?.startsWith(prefix)) continue;
        const since = Number(name.slice(prefix.length));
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
      if (saved.solved || saved.recorded || saved.instance !== save.instance || saved.difficulty !== save.difficulty) return false;
      advance(Date.now() - saved.elapsedMs);
      return true;
    },
    elapsed(ms: number) { return Math.max(ms, Date.now() - start); },
    close() {
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('pageshow', join);
      leave();
    }
  };
}
