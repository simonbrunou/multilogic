import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import type { PuzzleBundle } from '../../scripts/pregen';
import type { SavedGame, SavedGreco } from '../../src/lib/storage';

interface Daily {
  type: string;
  hash: string;
  slot: string;
  instance: string;
  solution: string;
  fallback: number;
}

const rows: Daily[] = JSON.parse(readFileSync('tests/compat/replays.json', 'utf8'));
const dailies = rows.filter(row => row.hash);
const saves: Record<string, { version: number; data: SavedGame | SavedGreco }> =
  JSON.parse(readFileSync('tests/compat/saves.json', 'utf8'));

async function openDaily(page: Page, row: Daily) {
  await page.goto('/daily/' + row.type + row.hash);
  const grid = page.getByRole('grid');
  await expect(grid).toHaveAccessibleName(/.+/);
  await expect(grid.locator('button[tabindex="0"]')).toHaveCount(1);
  const key = 'ml:game:' + row.slot;
  await page.waitForFunction(k => localStorage.getItem(k) !== null, key);
  return page.evaluate(k => JSON.parse(localStorage.getItem(k)!), key);
}

test('serves the packaged entry point and version 4 bundle', async ({ request }) => {
  const page = await request.get('/');
  expect(page.status()).toBe(200);
  expect(page.headers()['content-type']).toMatch(/^text\/html/);
  const html = await page.text();
  expect(html).toMatch(/^<!doctype html>/i);
  if (!process.env.ML_ORIGIN) expect(html).toBe(readFileSync('build/index.html', 'utf8'));
  const bundle = await request.get('/puzzles.bundle.json');
  expect(bundle.status()).toBe(200);
  expect(bundle.headers()['content-type']).toMatch(/^application\/json/);
  expect(createHash('sha256').update(await bundle.body()).digest('hex')).toBe(
    '83b3fea91441f85b23e5ad88732b3414f536c03f3a03cc5fc2fdd80793d19049'
  );
});

test('revalidates packaged PNGs by content', async ({ request }) => {
  const url = '/icon-192.png';
  const headers = { 'Accept-Encoding': 'identity' };
  const icon = await request.get(url, { headers });
  expect(icon.status()).toBe(200);
  expect(icon.headers()['content-type']).toBe('image/png');
  const bytes = await icon.body();
  const tag = `W/"${createHash('sha256').update(bytes).digest('base64url')}"`;
  expect(icon.headers().etag).toBe(tag);

  const get = (value: string) => request.get(url, { headers: { ...headers, 'If-None-Match': value } });
  for (const value of [tag, `"old,tag", ${tag.slice(2)}`, `, "old", , ${tag},`]) {
    const cached = await get(value);
    expect(cached.status()).toBe(304);
    expect(cached.headers()).toMatchObject({ etag: tag, 'cache-control': 'no-cache' });
    expect(await cached.body()).toHaveLength(0);
  }
  const head = await request.head(url, { headers: { ...headers, 'If-None-Match': '*' } });
  expect(head.status()).toBe(304);
  expect(head.headers().etag).toBe(tag);

  for (const value of ['W/"stale"', `${tag}, "unterminated`, `${tag}, , invalid`]) {
    const response = await get(value);
    expect(response.status()).toBe(200);
    expect((await response.body()).equals(bytes)).toBe(true);
  }
});

test.describe('cold start', () => {
  test.use({ serviceWorkers: 'block' });

  test('generates the original live dailies behind old links', async ({ page }) => {
    const workers: string[] = [];
    page.on('worker', worker => workers.push(worker.url()));
    for (const row of dailies) {
      const save = await openDaily(page, row);
      expect(save.version).toBe(3);
      expect(save.data.instance).toBe(row.instance);
      if (row.solution) expect(save.data.solution).toBe(row.solution);
    }
    expect(workers.filter(url => url.includes('generate.worker'))).toHaveLength(5);
  });

  test('preserves JavaScript seeds with unpaired UTF-16 code units', async ({ page }) => {
    const start = page.waitForEvent('worker');
    await openDaily(page, dailies[0]);
    const results = await page.evaluate(async script => {
      const worker = new Worker(script, { type: 'module' });
      const results = [];
      try {
        for (const seed of ['\ud800', '\udfff', 'élève|🔎']) {
          results.push(await new Promise((resolve, reject) => {
            worker.onmessage = event => resolve(event.data);
            worker.onerror = event => reject(new Error(event.message));
            worker.postMessage({ kind: 'generate', puzzle: 'sudoku', difficulty: 'medium', id: 1, seed });
          }));
        }
        return results;
      } finally {
        worker.terminate();
      }
    }, (await start).url());
    // The original TypeScript worker produced three distinct boards.
    expect(results).toMatchObject([
      { kind: 'result', instance: '004000000208010000005028600000007008800000007090030401046709082300006050000000000' },
      { kind: 'result', instance: '000800000069007001800900050700004900090000000004010020502030006000072400400000500' },
      { kind: 'result', instance: '007000030001040900000032040700008002000704300090000000400000100603000809020000005' }
    ]);
  });

  test('answers the first request while Wasm loads and honors cancellation', async ({ page, request }) => {
    const row = dailies.find(daily => daily.type === 'yakuso')!;
    const start = page.waitForEvent('worker');
    await openDaily(page, row);
    const url = (await start).url();
    const next = page.waitForResponse(response => response.url().endsWith('.wasm'));
    const messages = await page.evaluate(async script => {
      const worker = new Worker(script, { type: 'module' });
      const request = { kind: 'generate', puzzle: 'yakuso', difficulty: 'medium', seed: 'yakuso|daily|2026-12-20' };
      const results: { id: number; kind: string; instance: string }[] = [];
      try {
        return await new Promise<typeof results>((resolve, reject) => {
          worker.onmessage = event => {
            results.push(event.data);
            if (results.length === 2) resolve(results);
          };
          worker.onerror = event => reject(new Error(event.message));
          worker.postMessage({ ...request, id: 1 });
          worker.postMessage({ ...request, id: 2 });
          worker.postMessage({ kind: 'cancel', id: 2 });
          worker.postMessage({ ...request, id: 3 });
        });
      } finally {
        worker.terminate();
      }
    }, url);
    expect(messages.map(m => m.id).sort()).toEqual([1, 3]);
    for (const result of messages) expect(result).toMatchObject({ kind: 'result', instance: row.instance });
    const response = await next;
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toMatch(/^application\/wasm/);
    const bytes = await (await request.get(response.url())).body();
    expect([...bytes.subarray(0, 4)]).toEqual([0, 97, 115, 109]);
    expect(WebAssembly.validate(new Uint8Array(bytes))).toBe(true);
  });

  test('selects baked boards when the worker cannot load', async ({ page, context, request }) => {
    const bundle: PuzzleBundle = await (await request.get('/puzzles.bundle.json')).json();
    let blocked = 0;
    await context.route('**/*generate.worker*', route => {
      blocked++;
      return route.abort();
    });
    for (const row of dailies) {
      const baked = bundle.puzzles[row.fallback];
      expect(baked.instance).not.toBe(row.instance);
      const save = await openDaily(page, row);
      expect(save.data.instance).toBe(baked.instance);
      if (baked.solution) expect(save.data.solution).toBe(baked.solution);
    }
    expect(blocked).toBe(5);
  });

  test('resumes version 3 numeric and two-part saves without generating new boards', async ({ page }) => {
    const workers: string[] = [];
    page.on('worker', worker => workers.push(worker.url()));
    await page.clock.setFixedTime(new Date('2026-12-20T14:00:00Z'));
    await page.goto('/');
    await page.evaluate(entries => {
      for (const [slot, value] of Object.entries(entries)) {
        localStorage.setItem('ml:game:' + slot, JSON.stringify(value));
      }
    }, saves);
    for (const row of dailies) {
      expect(await openDaily(page, row)).toEqual(saves[row.slot]);
    }
    expect(workers).toHaveLength(0);
  });
});

test('opens every daily deep link offline after first installation', async ({ page, context }) => {
  await page.goto('/');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  for (const row of dailies) {
    const save = await openDaily(page, row);
    expect(save.data.instance).toBe(row.instance);
  }
});

test('each Greco-Latin hint fills a missing digit or letter and can be undone', async ({ page }) => {
  const row = dailies.find(daily => daily.type === 'grecolatin')!;
  const key = 'ml:game:' + row.slot;
  const read = () => page.evaluate(k => JSON.parse(localStorage.getItem(k)!).data as SavedGreco, key);
  const symbols = (save: SavedGreco) => [...save.digits, ...save.letters];
  let previous: SavedGreco = (await openDaily(page, row)).data;
  for (let count = 1; count <= 3; count++) {
    await page.locator('.hint-btn').click();
    await expect.poll(async () => (await read()).hintsUsed).toBe(count);
    const current = await read();
    const before = symbols(previous);
    const after = symbols(current);
    expect(after).not.toEqual(before);
    for (const [i, symbol] of before.entries()) {
      if (symbol >= 0) expect(after[i]).toBe(symbol);
    }
    previous = current;
  }
  await page.locator('.undo-btn').click();
  await expect.poll(async () => symbols(await read())).not.toEqual(symbols(previous));
  expect((await read()).hintsUsed).toBe(3);
});

test('precaches one working Wasm module for both the page and its worker', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const modules = await page.evaluate(async () => {
    const cache = await caches.open((await caches.keys()).find(k => k.startsWith('ml-cache-'))!);
    const files = (await cache.keys()).filter(req => req.url.endsWith('.wasm'));
    return Promise.all(files.map(async req => {
      const file = (await cache.match(req))!;
      return [file.status, file.headers.get('content-type'), WebAssembly.validate(await file.arrayBuffer())];
    }));
  });
  expect(modules).toEqual([[200, 'application/wasm', true]]);
});

test('missing build assets do not return the application shell', async ({ request }) => {
  for (const ext of ['wasm', 'js']) {
    const response = await request.get('/_app/immutable/assets/missing.' + ext);
    expect(response.status()).toBe(404);
    expect(response.headers()['content-type']).not.toMatch(/^text\/html/);
  }
});

test.describe('missing Wasm', () => {
  test.use({ serviceWorkers: 'block' });

  test('a failed download allows a reload without losing the saved board', async ({ page }) => {
    const row = dailies.find(daily => daily.type === 'sudoku')!;
    await page.goto('/');
    await page.evaluate(({ key, save }) => localStorage.setItem(key, JSON.stringify(save)), {
      key: 'ml:game:' + row.slot, save: saves[row.slot]
    });
    await page.route('**/*.wasm', route => route.abort());
    await page.goto('/daily/' + row.type + row.hash);
    const retry = page.getByRole('button', { name: 'Reload' });
    await expect(retry).toBeVisible();
    await page.unroute('**/*.wasm');
    await retry.click();
    await expect(page.getByRole('grid')).toBeVisible();
    const save = await page.evaluate(k => JSON.parse(localStorage.getItem(k)!), 'ml:game:' + row.slot);
    expect(save).toEqual(saves[row.slot]);
  });

  test('a missing worker module falls back after the page loads', async ({ page, context, request }) => {
    const row = dailies.find(daily => daily.type === 'sudoku')!;
    const bundle: PuzzleBundle = await (await request.get('/puzzles.bundle.json')).json();
    let downloads = 0;
    await context.route('**/*.wasm', route => ++downloads === 1 ? route.continue() : route.abort());
    const save = await openDaily(page, row);
    expect(downloads).toBe(2);
    expect(save.data.instance).toBe(bundle.puzzles[row.fallback].instance);
  });
});

test.describe('puzzle lists', () => {
  test.use({ serviceWorkers: 'block' });

  test('home and daily progress work before the game module downloads', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-20T14:00:00Z'));
    await page.addInitScript(() => {
      localStorage.setItem('ml:game:daily:sudoku:2026-12-20', JSON.stringify({
        version: 3, data: { solved: true }
      }));
    });
    let requests = 0;
    await page.route('**/*.wasm', async route => { requests++; await route.abort(); });
    await page.goto('/');
    await expect(page.locator('.games a')).toHaveCount(5);
    await expect(page.locator('.progress .done')).toHaveCount(1);
    await page.goto('/daily');
    await expect(page.locator('a[href="/daily/sudoku"] .done')).toBeVisible();
    expect(requests).toBe(0);
    await page.locator('a[href="/daily/yakuso"]').click();
    await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible();
    await page.unroute('**/*.wasm');
    await page.getByRole('button', { name: 'Reload' }).click();
    await expect(page.getByRole('grid')).toBeVisible();
  });
});

test('Brotli, gzip and uncompressed responses decode to the same module', async ({ request, page }) => {
  const response = page.waitForResponse(r => r.url().endsWith('.wasm'));
  await page.goto('/daily/sudoku#sudoku:2026-12-20');
  const url = (await response).url();
  const get = (value: string) => request.get(url, { headers: { 'Accept-Encoding': value } });
  const original = await get('identity');
  expect(original.status()).toBe(200);
  expect(original.headers()['content-encoding']).toBeUndefined();
  const bytes = await original.body();
  expect(WebAssembly.validate(new Uint8Array(bytes))).toBe(true);
  for (const [accept, encoding] of [['br, gzip', 'br'], ['gzip, br;q=0', 'gzip'], ['br;q=0, gzip;q=0', undefined]] as const) {
    const file = await get(accept);
    expect(file.status()).toBe(200);
    expect(file.headers()['content-type']).toMatch(/^application\/wasm/);
    expect(file.headers().vary).toMatch(/accept-encoding/i);
    expect(file.headers()['content-encoding']).toBe(encoding);
    expect((await file.body()).equals(bytes)).toBe(true);
  }
});
