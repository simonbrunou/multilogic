import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { liveClock, retireUnsaved } from '../../src/lib/play/live-clock';
import type { SavedGame } from '../../src/lib/storage';

const daily: SavedGame = JSON.parse(readFileSync('tests/compat/saves.json', 'utf8'))['daily:sudoku:2026-12-20'].data;
const key = 'test:daily-clock:sudoku';

function slot(session?: string | null) {
  return { key, session, pruneMarker: null, retire: vi.fn() };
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

it.each([
  { id: 'matching', label: 'tagged' },
  { id: null, label: 'untagged' }
])('adopts an earlier start only after reading the matching $label daily', async ({ id }) => {
  const prior = liveClock(slot('prior'), daily, -86400000, true)!;
  await prior.ready;
  const peer = liveClock(slot(id), daily, 0, true)!;
  await peer.ready;
  const pending = slot();
  const active = liveClock(pending, daily, 30000, false)!;
  await active.ready;
  expect(active.elapsed(0)).toBe(5000);
  const time = active.timeAtInput()!;
  vi.mocked(Date.now).mockReturnValue(45000);
  pending.session = id;
  expect(active.observe(daily)).toBe(true);
  expect(active.elapsed(0)).toBe(45000);
  expect(active.timeAtInput()).toBeUndefined();
  expect(time(id)).toBe(35000);
  expect(time('different')).toBe(0);
});

it('ignores a saved start if a previously unreadable slot contains a different session', async () => {
  const prior = liveClock(slot('prior'), daily, -86400000, true)!;
  await prior.ready;
  const pending = slot();
  const active = liveClock(pending, daily, 30000, false)!;
  await active.ready;
  pending.session = 'current';
  expect(active.observe(daily)).toBe(true);
  expect(active.elapsed(0)).toBe(5000);
});

it('stops sharing a departing timer but still retires its pending save on deletion', async () => {
  const prior = slot();
  const active = liveClock(prior, daily, 0, false)!;
  await active.ready;
  active.depart();
  const advertised = async () => (await navigator.locks.query()).held?.some(lock =>
    lock.name?.startsWith('ml:playing:') && lock.name.includes(key));
  await vi.waitFor(async () => expect(await advertised()).toBe(false));
  retireUnsaved(key);
  await vi.waitFor(() => expect(prior.retire).toHaveBeenCalledOnce());
  active.close();
});

it.each([
  { prior: null, current: 'one', label: 'a first deletion' },
  { prior: 'one', current: 'two', label: 'a later deletion' },
  { prior: null, current: undefined, label: 'an unreadable marker' }
])('separates untagged daily clocks after $label', async ({ prior, current }) => {
  const previous = liveClock({ ...slot(null), pruneMarker: prior }, daily, -86400000, true)!;
  await previous.ready;
  const replay = liveClock({ ...slot(null), pruneMarker: current }, daily, 0, true)!;
  await replay.ready;
  expect(replay.elapsed(0)).toBe(35000);
  const peer = liveClock({ ...slot(null), pruneMarker: current }, daily, 30000, true)!;
  await peer.ready;
  const ms = current ? 35000 : 5000;
  expect(peer.elapsed(0)).toBe(ms);

  const pending = { ...slot(), pruneMarker: current };
  const unreadable = liveClock(pending, daily, 30000, false)!;
  await unreadable.ready;
  const atInput = unreadable.timeAtInput()!;
  pending.session = null;
  expect(unreadable.observe(daily)).toBe(true);
  expect(unreadable.elapsed(0)).toBe(ms);
  expect(atInput(null)).toBe(current ? 35000 : 0);
});

it('keeps an untagged replay separate from a session named like its deletion marker', async () => {
  const old = liveClock(slot('same'), daily, -86400000, true)!;
  await old.ready;
  const next = liveClock({ ...slot(null), pruneMarker: 'same' }, daily, 30000, true)!;
  await next.ready;
  expect(next.elapsed(0)).toBe(5000);
});

it.each([null, 'again'])('matches a late marker %s to the replay at input time', async marker => {
  const previous = liveClock({ ...slot(null), pruneMarker: 'old' }, daily, -86400000, true)!;
  await previous.ready;
  const replay = liveClock({ ...slot(null), pruneMarker: marker }, daily, 0, true)!;
  await replay.ready;
  const pending = { ...slot(null), pruneMarker: undefined as string | null | undefined };
  const peer = liveClock(pending, daily, 30000, true)!;
  await peer.ready;
  expect(peer.elapsed(0)).toBe(5000);
  const atInput = peer.timeAtInput()!;
  vi.mocked(Date.now).mockReturnValue(45000);
  pending.pruneMarker = marker;
  expect(peer.observe(daily)).toBe(true);
  expect(peer.elapsed(0)).toBe(45000);
  expect(atInput(null)).toBe(35000);
  replay.close();
  await new Promise<void>(resolve => setImmediate(resolve));
  const next = liveClock({ ...slot(null), pruneMarker: marker }, daily, 42000, true)!;
  await next.ready;
  expect(next.elapsed(0)).toBe(45000);
});

it('matches unsaved starts on the same side of a deletion even if revocation fails', async () => {
  const previous = liveClock(slot(), daily, -86400000, false)!;
  await previous.ready;
  const replay = liveClock({ ...slot(), pruneMarker: 'new' }, daily, 0, false)!;
  await replay.ready;
  expect(replay.elapsed(0)).toBe(35000);
  const peer = liveClock({ ...slot('tag'), pruneMarker: 'new' }, daily, 30000, true)!;
  await peer.ready;
  expect(peer.elapsed(0)).toBe(35000);
});

it('does not publish a departing timer when the deletion marker becomes readable', async () => {
  const pending = { ...slot(null), pruneMarker: undefined as string | undefined };
  const leaving = liveClock(pending, daily, 0, true)!;
  await leaving.ready;
  leaving.depart();
  pending.pruneMarker = 'new';
  expect(leaving.observe(daily)).toBe(true);
  const peer = liveClock({ ...slot(null), pruneMarker: 'new' }, daily, 30000, true)!;
  await peer.ready;
  expect(peer.elapsed(0)).toBe(5000);
  leaving.close();
});

it('keeps waiting for a saved start when only the marker becomes readable', async () => {
  const prior = liveClock(slot(null), daily, -86400000, true)!;
  await prior.ready;
  const peer = liveClock(slot('same'), daily, 0, true)!;
  await peer.ready;
  const pending = { ...slot(), pruneMarker: undefined as string | null | undefined };
  const joined = liveClock(pending, daily, 30000, false)!;
  await joined.ready;
  pending.pruneMarker = null;
  expect(joined.observe(null)).toBe(true);
  expect(joined.elapsed(0)).toBe(5000);
  const win = joined.timeAtInput()!;
  expect(win(undefined)).toBe(0);
  vi.mocked(Date.now).mockReturnValue(45000);
  pending.session = 'same';
  expect(joined.observe(daily)).toBe(true);
  expect(joined.elapsed(0)).toBe(45000);
  expect(win('same')).toBe(35000);
  expect(joined.timeAtInput()).toBeUndefined();
});

it('keeps watching the unsaved game after a late marker read', async () => {
  const pending = { ...slot(), pruneMarker: undefined as string | null | undefined };
  const joined = liveClock(pending, daily, 0, false)!;
  await joined.ready;
  pending.pruneMarker = null;
  joined.observe(null);
  const peer = liveClock(slot(), daily, 30000, false)!;
  await peer.ready;
  expect(peer.elapsed(0)).toBe(35000);
  retireUnsaved(key);
  await vi.waitFor(() => expect(pending.retire).toHaveBeenCalledOnce());
});
