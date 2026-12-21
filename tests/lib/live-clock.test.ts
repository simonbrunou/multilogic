import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { liveClock, retireUnsaved } from '../../src/lib/play/live-clock';
import type { SavedGame } from '../../src/lib/storage';

const daily: SavedGame = JSON.parse(readFileSync('tests/compat/saves.json', 'utf8'))['daily:sudoku:2026-12-20'].data;
const key = 'test:daily-clock:sudoku';

function slot(session?: string | null) {
  return { key, session, retire: vi.fn() };
}

// Each case gets its own EventTarget. The Node runtime provides Web Locks.
beforeEach(() => {
  vi.stubGlobal('window', new EventTarget());
  vi.spyOn(Date, 'now').mockReturnValue(35000);
});

afterEach(() => {
  window.dispatchEvent(new Event('pagehide'));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('matches a saved daily by session, even with an older identical board still open', async () => {
  const prior = liveClock(slot('prior'), daily, -86400000, true)!;
  await prior.ready;
  const active = liveClock(slot('current'), daily, 0, false)!;
  await active.ready;
  const same = liveClock(slot('current'), daily, 30000, true)!;
  await same.ready;
  expect(same.elapsed(0)).toBe(35000);
  const oldClient = liveClock(slot(null), daily, 30000, true)!;
  await oldClient.ready;
  expect(oldClient.elapsed(0)).toBe(5000);
});

it.each(['new', 'resumed'])('uses an active unsaved start for a %s daily', async opening => {
  const pending = slot();
  const active = liveClock(pending, daily, 0, false)!;
  await active.ready;
  const peer = liveClock(slot('first'), daily, 30000, opening === 'resumed')!;
  await peer.ready;
  expect(peer.elapsed(0)).toBe(35000);
  pending.session = 'first';
  expect(active.observe(daily)).toBe(true);
  // Let Node release the previous lock after the change of session.
  await new Promise<void>(resolve => setImmediate(resolve));
  const next = liveClock(slot('next'), daily, 30000, false)!;
  await next.ready;
  expect(next.elapsed(0)).toBe(5000);
  expect(pending.retire).not.toHaveBeenCalled();
});

it('retires unsaved starts on deletion without retiring a later game', async () => {
  const prior = slot();
  const active = liveClock(prior, daily, 0, false)!;
  await active.ready;
  retireUnsaved(key);
  await vi.waitFor(() => expect(prior.retire).toHaveBeenCalledOnce());
  const current = slot();
  const next = liveClock(current, daily, 30000, false)!;
  await next.ready;
  expect(next.elapsed(0)).toBe(5000);
  expect(current.retire).not.toHaveBeenCalled();
});

it('a new free game starts its own timer, even on an identical board', async () => {
  const free = { ...daily, difficulty: 'easy' };
  const old = liveClock(slot(), free, 0, true)!;
  await old.ready;
  const next = liveClock(slot(), free, 30000, false)!;
  await next.ready;
  expect(next.elapsed(0)).toBe(5000);
});

it('keeps the local time when the browser denies listing locks', async () => {
  vi.spyOn(navigator.locks, 'query').mockRejectedValue(new DOMException('Denied', 'SecurityError'));
  const clock = liveClock(slot(), daily, 30000, false)!;
  await clock.ready;
  expect(clock.elapsed(0)).toBe(5000);
  expect(clock.observe({ ...daily, elapsedMs: 20000 })).toBe(true);
  expect(clock.elapsed(0)).toBe(20000);
  clock.close();
});
