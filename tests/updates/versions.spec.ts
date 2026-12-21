import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readdirSync, readFileSync } from 'node:fs';
import { cp, mkdir, rename, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { expect, test as base, type Page } from '@playwright/test';

const previous = process.env.ML_PREVIOUS_BUILD;
if (!previous) throw new Error('Set ML_PREVIOUS_BUILD to the previous static build directory.');

function version(dir: string) {
  return JSON.parse(readFileSync(join(dir, '_app/version.json'), 'utf8')).version as string;
}

const old = resolve(previous);
const candidate = resolve('build');
const data = JSON.parse(readFileSync('tests/compat/saves.json', 'utf8'));
const sudoku = 'daily:sudoku:2026-12-20';
const greco = 'daily:grecolatin:2026-12-20';
const origin = 'http://127.0.0.1:4197';

// Switch only the symlink in the test's own directory. Both tabs and both
// packages keep the same origin, profile, HTTP cache and localStorage.
const test = base.extend<{ publish: (dir: string) => Promise<void> }>({
  publish: async ({ request }, use, info) => {
    expect(version(candidate)).not.toBe(version(old));
    const cwd = info.outputPath('site');
    await mkdir(cwd, { recursive: true });
    const server = spawn('bun', [resolve('serve.js')], {
      cwd, env: { ...process.env, HOST: '127.0.0.1', PORT: '4197' }
    });
    try {
      await Promise.race([
        once(server.stdout, 'data'),
        once(server, 'exit').then(() => { throw new Error('Test server exited during startup'); })
      ]);
      await use(async dir => {
        await symlink(dir, join(cwd, 'next'));
        await rename(join(cwd, 'next'), join(cwd, 'build'));
        const response = await request.get(origin);
        expect(response.status()).toBe(200);
        expect(response.headers()['content-type']).toMatch(/^text\/html/);
        const body = await response.text();
        expect(body).toMatch(/^<!doctype html>/i);
        expect(body).toEqual(readFileSync(join(dir, 'index.html'), 'utf8'));
      });
    } finally {
      if (server.exitCode === null) {
        server.kill();
        await once(server, 'exit');
      }
    }
  }
});

async function visibleVersion(page: Page) {
  return page.evaluate(() => Array.from(document.scripts, s => s.textContent)
    .join('\n').match(/version: "([^"]+)"/)?.[1]);
}

async function activated(page: Page, dir: string) {
  await expect.poll(() => visibleVersion(page)).toBe(version(dir));
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await expect.poll(() => page.evaluate(async () => (await caches.keys()).filter(k => k.startsWith('ml-cache-'))))
    .toEqual(['ml-cache-' + version(dir)]);
  await expect(page.locator('.update')).toHaveCount(0);
}

async function update(page: Page) {
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    await registration.update();
  });
  await expect(page.locator('.update button')).toBeVisible();
}

async function saved(page: Page) {
  return page.evaluate(() => Object.fromEntries(Object.keys(localStorage)
    .filter(k => k.startsWith('ml:'))
    .map(k => [k, k === 'ml:lang' ? localStorage[k] : JSON.parse(localStorage[k])])));
}

async function open(page: Page, type: string) {
  await page.goto(origin + '/daily/' + type + '#' + type + ':2026-12-20');
  await expect(page.getByRole('grid')).toBeVisible();
}

test('first install stays on the page and the next controller reloads it', async ({ page, publish }) => {
  await publish(candidate);
  let loads = 0;
  page.on('load', () => { loads++; });
  await open(page, 'sudoku');
  await activated(page, candidate);
  expect(loads).toBe(1);
  await publish(old);
  await update(page);
  await Promise.all([page.waitForEvent('load'), page.locator('.update button').click()]);
  await activated(page, old);
  await expect(page.getByRole('grid')).toBeVisible();
  expect(loads).toBe(2);
});

// The pre-Wasm client captured its initial controller only once. If it
// installed the site itself, accepting an update can leave the button disabled.
const legacy = !readdirSync(old, { recursive: true, encoding: 'utf8' }).some(path => path.endsWith('.wasm'));

for (const entry of ['shared link', 'daily list']) {
  test('a first-install tab keeps its daily offline after updating via the ' + entry, async ({ page, context, publish }) => {
    await publish(old);
    let loads = 0;
    page.on('load', () => { loads++; });
    await page.clock.setFixedTime(new Date('2026-12-20T14:00:00Z'));
    if (entry === 'shared link') {
      await open(page, 'sudoku');
    } else {
      await page.goto(origin + '/daily');
      await activated(page, old);
      await page.locator('a[href="/daily/sudoku"]').click();
    }
    await activated(page, old);
    const link = origin + '/daily/sudoku' + (entry === 'shared link' ? '#sudoku:2026-12-20' : '');
    await expect(page).toHaveURL(link);
    const cell = page.locator('[data-cell="0"]');
    await cell.click();
    await page.keyboard.press('8');
    await expect.poll(async () => (await saved(page))['ml:game:' + sudoku].data.cells[0]).toBe(8);
    const before = await saved(page);
    await publish(candidate);
    await update(page);
    expect(loads).toBe(1);
    await context.setOffline(true);
    const button = page.locator('.update button');
    if (legacy) {
      await button.click();
      await expect.poll(() => page.evaluate(() => caches.keys())).toEqual(['ml-cache-' + version(candidate)]);
      if (await visibleVersion(page) === version(old)) {
        await expect(button).toBeDisabled();
        await page.reload();
      }
    } else {
      await Promise.all([page.waitForEvent('load'), button.click()]);
    }
    await activated(page, candidate);
    await expect(page).toHaveURL(link);
    await expect(cell).toHaveText('8');
    expect(await saved(page)).toEqual(before);
    expect(loads).toBe(2);
  });
}

const failures = ['missing', 'corrupt', 'empty'] as const;

async function breakModule(incomplete: string, failure: typeof failures[number]) {
  let modulePath = '';
  await cp(candidate, incomplete, {
    recursive: true, filter: (from, to) => {
      if (/\.wasm\.(gz|br)$/.test(from)) return false;
      if (!from.endsWith('.wasm')) return true;
      modulePath = to;
      return false;
    }
  });
  expect(modulePath).toBeTruthy();
  if (failure === 'corrupt') await writeFile(modulePath, '<!doctype html>');
  // A valid Wasm module with no game exports.
  if (failure === 'empty') await writeFile(modulePath, new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
  return incomplete;
}

for (const failure of failures) {
  test(failure + ' module keeps the previous build offline and allows a repaired update', async ({ page, context, publish }, info) => {
    const incomplete = await breakModule(info.outputPath('incomplete'), failure);
    await publish(old);
    await page.goto(origin);
    await activated(page, old);
    await publish(incomplete);
    const state = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      await registration.update();
      const installing = registration.installing;
      if (!installing) return registration.waiting?.state ?? 'no worker';
      return new Promise<string>(resolve => {
        function check() {
          if (installing!.state !== 'installing') resolve(installing!.state);
        }
        installing.addEventListener('statechange', check);
        check();
      });
    });
    expect(state).toBe('redundant');
    await activated(page, old);
    await context.setOffline(true);
    await open(page, 'sudoku');
    expect(await visibleVersion(page)).toBe(version(old));
    await context.setOffline(false);
    await publish(candidate);
    await update(page);
    await Promise.all([page.waitForEvent('load'), page.locator('.update button').click()]);
    await activated(page, candidate);
    await context.setOffline(true);
    await open(page, 'grecolatin');
    expect(await visibleVersion(page)).toBe(version(candidate));
  });
}

test.describe('first load without an installed worker', () => {
  test.use({ serviceWorkers: 'block' });
  for (const failure of failures) {
    test(failure + ' module recovers on Reload after the same URL is repaired', async ({ page, publish }, info) => {
      await publish(await breakModule(info.outputPath('incomplete'), failure));
      await page.goto(origin + '/daily/sudoku#sudoku:2026-12-20');
      const reload = page.getByRole('button', { name: 'Reload', exact: true });
      await expect(reload).toBeVisible();
      await publish(candidate);
      await reload.click();
      await expect(page.getByRole('grid')).toBeVisible();
      expect((await saved(page))['ml:game:' + sudoku].data.instance).toBe(data[sudoku].data.instance);
    });
  }
});

test('two tabs defer an upgrade, accept it and roll back with v3 saves', async ({ page, context, publish }) => {
  const other = await context.newPage();
  const tabs = [page, other];
  await publish(old);
  for (const tab of tabs) await tab.clock.setFixedTime(new Date('2026-12-20T14:00:00Z'));
  await page.goto(origin);
  await activated(page, old);
  const completed = structuredClone(data[sudoku]);
  Object.assign(completed.data, {
    solved: true, recorded: true, difficulty: 'hard',
    cells: Array.from(completed.data.solution as string, Number), notes: []
  });
  const seed = {
    ['ml:game:' + sudoku]: data[sudoku], ['ml:game:' + greco]: data[greco],
    'ml:game:play:sudoku': completed,
    'ml:stats': { 'sudoku:hard': { solved: 1, totalMs: 3765, bestMs: 3765 } },
    'ml:settings': { theme: 'dark', autoNotes: false, highlightErrors: true }
  };
  await page.evaluate(entries => {
    for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, JSON.stringify(v));
    localStorage.setItem('ml:lang', 'fr');
  }, seed);
  await open(page, 'sudoku');
  await open(other, 'grecolatin');
  expect(await saved(page)).toEqual({ ...seed, 'ml:lang': 'fr' });
  let active = old;
  for (const next of [candidate, old]) {
    await publish(next);
    await update(page);
    await expect(other.locator('.update button')).toBeVisible();
    for (const tab of tabs) expect(await visibleVersion(tab)).toBe(version(active));

    // While the worker waits, both live pages keep accepting input.
    const n = next === candidate ? 4 : 5;
    await page.locator('[data-cell="' + n + '"]').click();
    await page.keyboard.press(data[sudoku].data.solution[n]);
    await other.locator('[data-cell="' + n + '"]').click();
    await other.locator('.picker-row').first().getByRole('button').first().click();
    await expect.poll(async () => (await saved(page))['ml:game:' + sudoku].data.cells[n])
      .toBe(Number(data[sudoku].data.solution[n]));
    await expect.poll(async () => (await saved(other))['ml:game:' + greco].data.letters[n]).toBe(0);
    const before = await saved(page);
    await Promise.all([...tabs.map(tab => tab.waitForEvent('load')), other.locator('.update button').click()]);
    for (const tab of tabs) {
      await activated(tab, next);
      await expect(tab.getByRole('grid')).toBeVisible();
      await expect(tab.locator('html')).toHaveAttribute('lang', 'fr');
      await expect(tab.locator('html')).toHaveAttribute('data-theme', 'dark');
    }
    await expect(page.locator('[data-cell="' + n + '"]')).toContainText(data[sudoku].data.solution[n]);
    await expect(other.locator('[data-cell="' + n + '"] .letter-token')).toHaveText('A');
    expect(await saved(page)).toEqual(before);
    await context.setOffline(true);
    try {
      const probe = await context.newPage();
      await probe.goto(origin + '/play/sudoku');
      await expect(probe.locator('.solved')).toBeVisible();
      expect(await visibleVersion(probe)).toBe(version(next));
      expect(await saved(probe)).toEqual(before);
      await open(probe, 'kakuro');
      await expect.poll(async () => (await saved(probe))['ml:game:daily:kakuro:2026-12-20']?.data.instance)
        .toBe(data['daily:kakuro:2026-12-20'].data.instance);
      await probe.close();
    } finally {
      await context.setOffline(false);
    }
    active = next;
  }
});

test('a new deep link stays on the active release while an update waits', async ({ context, page, publish }) => {
  await publish(candidate);
  await page.goto(origin);
  await activated(page, candidate);
  await publish(old);
  await update(page);
  const later = await context.newPage();
  await open(later, 'tectonic');
  expect(await visibleVersion(later)).toBe(version(candidate));
  await expect(later.locator('.update button')).toBeVisible();
  await context.setOffline(true);
  await later.reload();
  await expect(later.getByRole('grid')).toBeVisible();
  expect(await visibleVersion(later)).toBe(version(candidate));
});
