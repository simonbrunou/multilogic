import type { Snapshot } from '../storage';

// A returning tab can win before another page receives a storage event.
// Keep the earliest active start available for the same unfinished game.
export function liveClock(slot: string, save: Snapshot, start: number, resumed: boolean) {
  if (save.solved || save.recorded) return;
  const prefix = 'ml:playing:' + JSON.stringify([slot, save.difficulty, save.instance]) + ':';
  let release: (() => void) | undefined;
  let finish: number | undefined;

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
    // Restoring an unfinished position after a rejected win restarts play.
    finish = undefined;
    if (since >= start) return;
    start = since;
    if (release) publish();
  }

  async function join() {
    if (release) return;
    publish();
    if (!resumed || !release) return;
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
    atEdit(ms: number, solved: boolean) {
      // Undo can arrive while a win is waiting to save. The displayed clock
      // has already stopped, so later edits must use that same finish time.
      const elapsed = Math.max(ms, finish ?? Date.now() - start);
      if (solved) finish = elapsed;
      return elapsed;
    },
    close() {
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('pageshow', join);
      leave();
    }
  };
}
