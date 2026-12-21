import type { StorageLike } from './game-slots';

// In WebKit a second tab can acquire ml:save before its localStorage sees
// the previous write. Advertise the exact serialized value briefly in the
// same lock manager. Read saved values only from localStorage.
const published = new Map<string, () => void>();

function read(backend: StorageLike, key: string) {
  try { return backend.getItem(key); } catch { return undefined; }
}

function lastWrite(held: LockInfo[], prefix: string) {
  let order = 0;
  let value: string | undefined;
  for (const { name } of held) {
    if (!name?.startsWith(prefix)) continue;
    const split = name.indexOf(':', prefix.length);
    if (split === -1) continue;
    const sequence = Number(name.slice(prefix.length, split));
    if (!Number.isSafeInteger(sequence) || sequence <= order) continue;
    order = sequence;
    value = name.slice(split + 1);
  }
  return { order, value };
}

function waitForValue(backend: StorageLike, key: string, value: string, signal: AbortSignal) {
  return new Promise<void>(resolve => {
    // Older clients, clearing storage and page exit can replace the value.
    // Always return to the actual storage value if it no longer matches.
    const timer = setTimeout(finish, 500);
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      window.removeEventListener('storage', check);
      resolve();
    }
    function check() {
      const current = read(backend, key);
      if (current === undefined || current === value) finish();
    }
    window.addEventListener('storage', check);
    signal.addEventListener('abort', finish);
    check();
  });
}

function publish(backend: StorageLike, key: string, name: string, value: string, signal: AbortSignal) {
  return new Promise<void>(ready => {
    // Wait for the grant, never for the lifetime of the advertisement.
    void navigator.locks.request(name + value, { mode: 'shared', ifAvailable: true }, lock => {
      ready();
      if (!lock || signal.aborted) return;
      published.get(key)?.();
      return new Promise<void>(resolve => {
        const timer = setTimeout(release, 1000);
        function release() {
          clearTimeout(timer);
          published.delete(key);
          window.removeEventListener('pagehide', release);
          window.removeEventListener('storage', changed);
          resolve();
        }
        function changed() {
          if (read(backend, key) !== value) release();
        }
        published.set(key, release);
        window.addEventListener('pagehide', release);
        window.addEventListener('storage', changed);
      });
    }).catch(() => ready());
  });
}

async function waitForPublishedSaves(backend: StorageLike, slot: string, signal: AbortSignal) {
  try {
    const { held } = await navigator.locks.query();
    if (!held || signal.aborted) return;
    const keys = [slot, 'ml:stats'].map(key => {
      const prefix = 'ml:written:' + JSON.stringify(key) + ':';
      const { order, value } = lastWrite(held, prefix);
      return { key, value, name: prefix + (order + 1) + ':' };
    });
    await Promise.all(keys.map(({ key, value }) =>
      value === undefined ? undefined : waitForValue(backend, key, value, signal)));
    if (signal.aborted) return;
    const prior = keys.map(({ key, name }) => ({ key, name, before: backend.getItem(key) }));
    return () => Promise.all(prior.map(({ key, name, before }) => {
      const current = read(backend, key);
      if (typeof current === 'string' && current !== before) return publish(backend, key, name, current, signal);
    }));
  } catch { /* The browser can deny lock discovery or storage access. */ }
}

function postedMessage(signal: AbortSignal) {
  // Let Firefox finish the writer's task before releasing the save lock,
  // including when the browser denies lock discovery.
  return new Promise<void>(resolve => {
    const { port1, port2 } = new MessageChannel();
    function finish() {
      signal.removeEventListener('abort', finish);
      port1.close();
      port2.close();
      resolve();
    }
    signal.addEventListener('abort', finish);
    port1.onmessage = finish;
    port2.postMessage(null);
  });
}

// A page can unload while the lock is pending. Finish that write synchronously
// on pagehide, and never apply it again if the browser restores the page.
export async function writeBeforeExit<T>(backend: StorageLike, key: string, commit: () => T): Promise<T> {
  const exit = new AbortController();
  const { signal } = exit;
  let result: { value: T } | undefined;
  let release: ((value: T) => void) | undefined;
  function apply() {
    result ??= { value: commit() };
    return result.value;
  }
  function flush() {
    exit.abort();
    const saved = apply();
    release?.(saved);
  }
  async function write() {
    const publishChanges = typeof navigator.locks.query === 'function'
      ? await waitForPublishedSaves(backend, key, signal)
      : undefined;
    if (signal.aborted) return apply();
    const saved = apply();
    await Promise.all([postedMessage(signal), publishChanges?.()]);
    return saved;
  }
  function locked() {
    if (signal.aborted || !globalThis.window) return apply();
    // Neither a lock query nor a pending grant can keep a suspended page
    // holding ml:save after we have flushed its last edit.
    const flushed = new Promise<T>(resolve => { release = resolve; });
    return Promise.race([flushed, write()]);
  }
  try {
    if (globalThis.navigator?.locks) {
      globalThis.window?.addEventListener('pagehide', flush, { once: true });
      return await navigator.locks.request('ml:save', locked);
    }
  } catch (e) {
    if (!(e instanceof DOMException)) throw e;
  } finally {
    globalThis.window?.removeEventListener('pagehide', flush);
  }
  return apply();
}
