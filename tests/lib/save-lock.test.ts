import { afterEach, expect, it, vi } from 'vitest';
import { writeBeforeExit } from '../../src/lib/save-lock';

const key = 'ml:game:daily:sudoku:2026-12-20';

function tab() {
  const values = new Map<string, string>();
  return {
    getItem: (name: string) => values.get(name) ?? null,
    setItem: (name: string, value: string) => { values.set(name, value); },
    removeItem: (name: string) => { values.delete(name); }
  };
}

// The tests submit one save at a time. A nonblocking exclusive request
// cannot acquire a name held by a shared lock in another tab.
function browser() {
  const held = new Map<string, () => void>();
  type Grant = (lock: { name: string } | null) => unknown;
  const request = async (name: string, options: LockOptions | Grant, grant?: Grant) => {
    if (typeof options === 'function') return options({ name });
    if (options.steal) held.get(name)?.();
    if (options.mode !== 'shared') return grant!(held.has(name) ? null : { name });
    let revoke!: () => void;
    const stolen = new Promise<never>((_, reject) => {
      revoke = () => { held.delete(name); reject(new DOMException('Stolen', 'AbortError')); };
    });
    held.set(name, revoke);
    try { return await Promise.race([grant!({ name }), stolen]); }
    finally { if (held.get(name) === revoke) held.delete(name); }
  };
  const query = async () => ({ held: Array.from(held.keys(), name => ({ name })) });
  const locks = { request, query };
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('navigator', { locks });
  return { held, locks };
}

afterEach(() => {
  window.dispatchEvent(new Event('pagehide'));
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('waits for both a move and its statistics when storage events arrive separately', async () => {
  const { held } = browser();
  const writer = tab();
  const reader = tab();
  await writeBeforeExit(writer, key, () => {
    writer.setItem(key, 'won');
    writer.setItem('ml:stats', 'one');
    return null;
  });
  expect(held.size).toBe(2);

  const read = vi.fn(() => [reader.getItem(key), reader.getItem('ml:stats')]);
  const next = writeBeforeExit(reader, key, read);
  await new Promise(resolve => setImmediate(resolve));
  expect(read).not.toHaveBeenCalled();
  reader.setItem('ml:stats', 'one');
  window.dispatchEvent(new Event('storage'));
  await new Promise(resolve => setImmediate(resolve));
  expect(read).not.toHaveBeenCalled();
  reader.setItem(key, 'won');
  window.dispatchEvent(new Event('storage'));
  expect(await next).toEqual(['won', 'one']);
  expect(read).toHaveBeenCalledOnce();
  window.dispatchEvent(new Event('pagehide'));
  await new Promise(resolve => setImmediate(resolve));
  expect(held.size).toBe(0);
});

for (const [first, second] of [[key, 'ml:stats'], ['ml:stats', key]]) {
  it('rechecks ' + first + ' if its value changed while waiting for ' + second, async () => {
    browser();
    const writer = tab();
    const reader = tab();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    writer.setItem(first, 'original');
    reader.setItem(first, 'original');
    await writeBeforeExit(writer, key, () => writer.setItem(first, 'intermediate'));
    await writeBeforeExit(writer, key, () => writer.setItem(second, 'ready'));
    await writeBeforeExit(writer, key, () => writer.setItem(first, 'original'));

    const commit = vi.fn(() => [reader.getItem(first), reader.getItem(second)]);
    const saving = writeBeforeExit(reader, key, commit);
    await new Promise(resolve => setImmediate(resolve));
    expect(commit).not.toHaveBeenCalled();
    reader.setItem(first, 'intermediate');
    window.dispatchEvent(new Event('storage'));
    reader.setItem(second, 'ready');
    window.dispatchEvent(new Event('storage'));
    await new Promise(resolve => setImmediate(resolve));
    expect(commit).not.toHaveBeenCalled();
    reader.setItem(first, 'original');
    window.dispatchEvent(new Event('storage'));
    expect(await saving).toEqual(['original', 'ready']);
    expect(commit).toHaveBeenCalledOnce();
  });
}

it('uses the current value after a direct write and retires superseded locks', async () => {
  const { held } = browser();
  const writer = tab();
  const reader = tab();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  writer.setItem(key, 'direct');
  await writeBeforeExit(writer, key, () => { writer.setItem(key, 'two'); return null; });
  expect(held.size).toBe(1);
  // An older version can restore a value that the current tab just replaced.
  reader.setItem(key, 'direct');
  const read = vi.fn(() => reader.getItem(key));
  const pending = writeBeforeExit(reader, key, read);
  await new Promise(resolve => setImmediate(resolve));
  expect(read).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(500);
  expect(await pending).toBe('direct');
  writer.setItem(key, 'direct');
  window.dispatchEvent(new Event('storage'));
  await new Promise(resolve => setImmediate(resolve));
  expect(held.size).toBe(0);
  await writeBeforeExit(reader, key, () => { reader.setItem(key, 'next'); return null; });
  expect(held.size).toBe(1);
  await vi.runAllTimersAsync();
  expect(held.size).toBe(0);
});

it('checks intermediate values until a reader sees both edits, even without lock discovery', async () => {
  const { held, locks } = browser();
  locks.query = async () => { throw new DOMException('Denied', 'SecurityError'); };
  const writer = tab();
  const reader = tab();
  for (const move of ['one', 'two']) {
    await writeBeforeExit(writer, key, () => { writer.setItem(key, move); return null; });
  }
  const read = vi.fn(() => reader.getItem(key));
  const pending = writeBeforeExit(reader, key, read);
  await new Promise(resolve => setImmediate(resolve));
  expect(read).not.toHaveBeenCalled();
  expect(held.size).toBe(2);
  reader.setItem(key, 'one');
  window.dispatchEvent(new Event('storage'));
  await new Promise(resolve => setImmediate(resolve));
  expect(read).not.toHaveBeenCalled();
  reader.setItem(key, 'two');
  window.dispatchEvent(new Event('storage'));
  expect(await pending).toBe('two');
  expect(read).toHaveBeenCalledOnce();
});

it('can read the exact value restored by Undo without waiting for a timer', async () => {
  const { held } = browser();
  const writer = tab();
  const other = tab();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  writer.setItem(key, 'one');
  await writeBeforeExit(writer, key, () => writer.setItem(key, 'two'));
  other.setItem(key, 'two');
  await writeBeforeExit(other, key, () => other.setItem(key, 'one'));
  expect(held.size).toBe(1);
  writer.setItem(key, 'one');
  expect(await writeBeforeExit(writer, key, () => writer.getItem(key))).toBe('one');
  await vi.runAllTimersAsync();
  expect(held.size).toBe(0);
});

it('distinguishes a missing key from the stored string null', async () => {
  const { held } = browser();
  const writer = tab();
  const reader = tab();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  await writeBeforeExit(writer, key, () => writer.setItem(key, 'null'));
  expect(held.size).toBe(1);
  reader.setItem(key, 'null');
  expect(await writeBeforeExit(reader, key, () => reader.getItem(key))).toBe('null');
  await vi.runAllTimersAsync();
  expect(held.size).toBe(0);
});

it('flushes once if the page closes while waiting for a storage event', async () => {
  const { held } = browser();
  const writer = tab();
  const reader = tab();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  await writeBeforeExit(writer, key, () => writer.setItem(key, 'one'));
  const save = vi.fn(() => { reader.setItem(key, 'two'); return 'saved'; });
  const pending = writeBeforeExit(reader, key, save);
  await new Promise(resolve => setImmediate(resolve));
  expect(save).not.toHaveBeenCalled();
  window.dispatchEvent(new Event('pagehide'));
  expect(reader.getItem(key)).toBe('two');
  expect(await pending).toBe('saved');
  reader.setItem(key, 'newer');
  window.dispatchEvent(new Event('storage'));
  await vi.runAllTimersAsync();
  expect(reader.getItem(key)).toBe('newer');
  expect(save).toHaveBeenCalledOnce();
  expect(held.size).toBe(0);
});

for (const stage of ['discovery', 'reuse', 'publication']) {
  it('flushes once and releases the save lock on pagehide during ' + stage, async () => {
    const { locks, held } = browser();
    const writer = tab();
    let resume!: () => void;
    const gate = new Promise<void>(resolve => { resume = resolve; });
    let pause!: () => void;
    const paused = new Promise<void>(resolve => { pause = resolve; });
    const request = locks.request;
    locks.request = async (name, options, grant) => {
      if (typeof options !== 'function') {
        const step = options.steal ? 'reuse' : options.mode === 'shared' ? 'publication' : 'discovery';
        if (stage === step) { pause(); await gate; }
      }
      return request(name, options, grant);
    };
    const write = vi.fn(() => { writer.setItem(key, 'move'); return null; });
    const returned = vi.fn();
    const saving = writeBeforeExit(writer, key, write).then(returned);
    await paused;
    window.dispatchEvent(new Event('pagehide'));
    expect(writer.getItem(key)).toBe('move');
    await new Promise(resolve => setImmediate(resolve));
    const released = returned.mock.calls.length;
    writer.setItem(key, 'newer');
    resume();
    await saving;
    await new Promise(resolve => setImmediate(resolve));
    expect(released).toBe(1);
    expect(write).toHaveBeenCalledOnce();
    expect(writer.getItem(key)).toBe('newer');
    expect(held.size).toBe(0);
  });
}

it('keeps the save when access to storage changes just after the write', async () => {
  const { held } = browser();
  const writer = tab();
  const read = writer.getItem;
  const commit = vi.fn(() => {
    writer.setItem(key, 'move');
    writer.getItem = () => { throw new Error('Storage disabled'); };
    return 'saved';
  });
  expect(await writeBeforeExit(writer, key, commit)).toBe('saved');
  expect(commit).toHaveBeenCalledOnce();
  expect(read(key)).toBe('move');
  expect(held.size).toBe(0);
});

it('does not repeat a save when requesting a shared lock fails', async () => {
  const { held, locks } = browser();
  const writer = tab();
  const request = locks.request;
  locks.request = async (name, options, grant) => {
    if (grant) throw new DOMException('Denied', 'SecurityError');
    return request(name, options);
  };
  const write = vi.fn(() => { writer.setItem(key, 'move'); });
  await writeBeforeExit(writer, key, write);
  expect(write).toHaveBeenCalledOnce();
  expect(writer.getItem(key)).toBe('move');
  expect(held.size).toBe(0);
});
