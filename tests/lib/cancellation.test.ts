import { expect, it, vi } from 'vitest';
import { createPuzzleService, type Transport } from '../../src/lib/puzzle-service';
import type { ProgressResponse, WorkerRequest, WorkerResponse } from '../../src/worker/protocol';

it('cancels a request after progress and ignores a late worker result', async () => {
  const sent: WorkerRequest[] = [];
  let receive!: (r: WorkerResponse) => void;
  const transport: Transport = {
    post: req => { sent.push(req); },
    onMessage: handler => { receive = handler; }
  };
  const cancel = new AbortController();
  const service = createPuzzleService(transport);
  const request = service.request('yakuso', 'hard', 'sample', cancel.signal);
  const progress: ProgressResponse = { kind: 'progress', id: 1, percent: 50 };
  receive(progress);
  cancel.abort();
  receive({ kind: 'result', id: 1, instance: 'late', solution: 'late', achievedDifficulty: 'hard' });
  await expect(request).rejects.toMatchObject({ name: 'AbortError' });
  await expect(service.request('yakuso', 'hard', 'sample', cancel.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(sent.map(req => [req.kind, req.id])).toEqual([['generate', 1], ['cancel', 1]]);
});

it('a timeout still resolves with a baked board if posting the cancellation fails', async () => {
  vi.useFakeTimers();
  try {
    const transport: Transport = {
      post: req => { if (req.kind === 'cancel') throw new Error('disposed'); },
      onMessage: () => {}
    };
    const service = createPuzzleService(transport, {
      timeoutMs: 2000, bundle: { engineVersion: 4, puzzles: [{
        type: 'sudoku', achieved: 'easy', requested: 'easy', instance: 'a', solution: 'b'
      }] }
    });
    const request = service.request('sudoku', 'hard', 'slow');
    vi.advanceTimersByTime(2000);
    await expect(request).resolves.toMatchObject({ instance: 'a', source: 'baked' });
  } finally { vi.useRealTimers(); }
});

it('rejects a synchronous transport error without leaking a timeout', async () => {
  vi.useFakeTimers();
  try {
    const service = createPuzzleService({
      post: () => { throw new Error('unavailable'); }, onMessage: () => {}
    });
    await expect(service.request('yakuso', 'easy', 'a')).rejects.toThrow('unavailable');
    expect(vi.getTimerCount()).toBe(0);
  } finally { vi.useRealTimers(); }
});
