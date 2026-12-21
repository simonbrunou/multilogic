import type { Snapshot } from '../storage';

// A shared lock lasts for the active page. A joining tab can read the start
// time even if the earlier tab has not yet handled its first storage event.
export function liveClock(slot: string, save: Snapshot, elapsed: () => number, resumed: boolean) {
  if (save.solved || save.recorded) return;
  const prefix = 'ml:playing:' + JSON.stringify([slot, save.difficulty, save.instance]) + ':';
  let earlier = Infinity;
  let release: (() => void) | undefined;

  function leave() {
    release?.();
    release = undefined;
  }

  async function join() {
    try {
      const locks = navigator.locks;
      if (!locks?.query || release) return;
      const local = Date.now() - elapsed();
      const untilLeave = new Promise<void>(resolve => { release = resolve; });
      const peers = resumed ? locks.query() : undefined;
      void locks.request(prefix + local, { mode: 'shared' }, () => untilLeave).catch(() => {});
      if (!peers) return;
      for (const { name } of (await peers).held ?? []) {
        if (!name?.startsWith(prefix)) continue;
        const start = Number(name.slice(prefix.length));
        if (Number.isSafeInteger(start) && start < local) earlier = Math.min(earlier, start);
      }
    } catch { /* Denied locks leave the ordinary save and storage events in use. */ }
  }

  window.addEventListener('pagehide', leave);
  window.addEventListener('pageshow', join);
  return {
    ready: join(),
    atEdit(ms: number) { return Math.max(ms, Date.now() - earlier); },
    close() {
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('pageshow', join);
      leave();
    }
  };
}
