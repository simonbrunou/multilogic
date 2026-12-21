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

// The tests submit one save at a time. Shared locks stay visible until the
// writer's callback returns, as they do between two browser lock requests.
function browser() {
  const held = new Set<string>();
  const request = async (name: string, options: unknown, grant?: (lock: { name: string }) => Promise<void>) => {
    if (typeof options === 'function') return options();
    held.add(name);
    try { await grant!({ name }); } finally { held.delete(name); }
  };
  const query = async () => ({ held: Array.from(held, name => ({ name })) });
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
  await Promise.resolve();
  expect(held.size).toBe(0);
});

it('uses the current value after a direct write and retires superseded locks', async () => {
  const { held } = browser();
  const writer = tab();
  const reader = tab();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  for (const move of ['one', 'two']) {
    await writeBeforeExit(writer, key, () => { writer.setItem(key, move); return null; });
    expect(held.size).toBe(1);
  }
  reader.setItem(key, 'direct');
  const read = vi.fn(() => reader.getItem(key));
  const pending = writeBeforeExit(reader, key, read);
  await new Promise(resolve => setImmediate(resolve));
  expect(read).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(500);
  expect(await pending).toBe('direct');
  writer.setItem(key, 'direct');
  window.dispatchEvent(new Event('storage'));
  await Promise.resolve();
  expect(held.size).toBe(0);
  await writeBeforeExit(reader, key, () => { reader.setItem(key, 'next'); return null; });
  expect(held.size).toBe(1);
  await vi.runAllTimersAsync();
  expect(held.size).toBe(0);
});

for (const stage of ['discovery', 'publication']) {
  it('flushes once and releases the save lock on pagehide during ' + stage, async () => {
    const { locks, held } = browser();
    const writer = tab();
    let resume!: () => void;
    const gate = new Promise<void>(resolve => { resume = resolve; });
    let pause!: () => void;
    const paused = new Promise<void>(resolve => { pause = resolve; });
    if (stage === 'discovery') {
      locks.query = async () => { pause(); await gate; return { held: [] }; };
    } else {
      const request = locks.request;
      locks.request = async (name, options, grant) => {
        if (grant) { pause(); await gate; }
        return request(name, options, grant);
      };
    }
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
