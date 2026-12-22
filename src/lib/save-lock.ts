import type { StorageLike } from './game-slots';

function read(backend: StorageLike, key: string) {
  try { return backend.getItem(key); } catch { return undefined; }
}

// WebKit can grant ml:save before localStorage reflects the previous write.
// Mark each value we replaced. A reader can check its own value even when
// the browser allows requests but denies listing locks.
function marker(key: string, value: string | null) {
  return 'ml:replaced:' + JSON.stringify([key, value]);
}

function changed(backend: StorageLike, key: string, value: string | null, signal: AbortSignal) {
  return new Promise<void>(resolve => {
    function finish() {
      signal.removeEventListener('abort', finish);
      window.removeEventListener('storage', check);
      resolve();
    }
    function check() {
      if (signal.aborted || read(backend, key) !== value) finish();
    }
    window.addEventListener('storage', check);
    signal.addEventListener('abort', finish);
    check();
  });
}

async function waitForCurrent(backend: StorageLike, key: string, signal: AbortSignal) {
  while (!signal.aborted) {
    const value = read(backend, key);
    if (value === undefined) return;
    const replaced = await navigator.locks.request(marker(key, value), { ifAvailable: true }, lock => lock === null);
    // More than one write may have run since the last storage event.
    if (value !== read(backend, key)) continue;
    if (!replaced) return value;
    await changed(backend, key, value, signal);
  }
}

async function waitForStorage(backend: StorageLike, keys: string[], signal: AbortSignal) {
  const wait = new AbortController();
  const stop = () => wait.abort();
  // Direct writes from older releases can restore a marked value.
  const timer = setTimeout(stop, 500);
  signal.addEventListener('abort', stop);
  try {
    while (!wait.signal.aborted) {
      const checked = await Promise.all(keys.map(key => waitForCurrent(backend, key, wait.signal).catch(() => undefined)));
      // The board can change while statistics are pending, or vice versa.
      // Check the pair together, keeping the original deadline.
      if (checked.every((value, i) => value === undefined || value === read(backend, keys[i]))) break;
    }
  } finally {
    signal.removeEventListener('abort', stop);
    clearTimeout(timer);
  }
}

function markReplaced(backend: StorageLike, key: string, value: string | null, signal: AbortSignal) {
  return new Promise<void>(ready => {
    let release: (() => void) | undefined;
    // Wait for the grant, not the lifetime of the marker.
    void navigator.locks.request(marker(key, value), { mode: 'shared', ifAvailable: true }, lock => {
      ready();
      if (!lock || signal.aborted) return;
      return new Promise<void>(resolve => {
        const timer = setTimeout(close, 1000);
        function close() {
          clearTimeout(timer);
          window.removeEventListener('pagehide', close);
          window.removeEventListener('storage', restored);
          resolve();
        }
        function restored() {
          if (read(backend, key) === value) close();
        }
        release = close;
        window.addEventListener('pagehide', close);
        window.addEventListener('storage', restored);
      });
    }).catch(() => { release?.(); ready(); });
  });
}

async function publish(backend: StorageLike, key: string, before: ReturnType<typeof read>, signal: AbortSignal) {
  const after = read(backend, key);
  if (before === undefined || after === undefined || before === after) return;
  // Undo can restore the exact bytes that an earlier edit replaced.
  // Revoke only our temporary marker for those bytes, never the save lock.
  await Promise.all([
    navigator.locks.request(marker(key, after), { steal: true }, () => {}).catch(() => {}),
    markReplaced(backend, key, before, signal)
  ]);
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
    const keys = [key, 'ml:stats'];
    await waitForStorage(backend, keys, signal);
    if (signal.aborted) return apply();
    const before = keys.map(k => read(backend, k));
    const saved = apply();
    await Promise.all([postedMessage(signal), ...keys.map((k, i) => publish(backend, k, before[i], signal))]);
    return saved;
  }
  function locked() {
    if (signal.aborted || !globalThis.window) return apply();
    // Neither a storage wait nor a pending grant can keep a suspended page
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
