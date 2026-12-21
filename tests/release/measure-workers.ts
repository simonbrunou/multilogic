// Compare packaged workers without a fallback board concealing a broken request.
import { strict as assert } from 'node:assert';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Browser } from '@playwright/test';
import type { GenerateRequest, WorkerResponse } from '../../src/worker/protocol';

interface Row {
  type: GenerateRequest['puzzle'];
  difficulty: GenerateRequest['difficulty'];
  date?: string;
  seed: string;
  instance: string;
  solution: string;
  achieved: GenerateRequest['difficulty'];
}

const examples: Row[] = JSON.parse(readFileSync('tests/compat/replays.json', 'utf8'));
const origin = 'http://127.0.0.1:4195';

async function measure(browser: Browser, cwd: string) {
  const server = spawn('bun', ['serve.js'], {
    cwd, env: { ...process.env, HOST: '127.0.0.1', PORT: '4195' }
  });
  const context = await browser.newContext({ serviceWorkers: 'block' });
  try {
    await Promise.race([
      once(server.stdout, 'data'),
      once(server, 'exit').then(() => { throw new Error('Failed to start package server'); })
    ]);
    const home = await context.request.get(origin);
    assert.equal(home.status(), 200);
    assert.match(home.headers()['content-type'], /^text\/html/);
    assert.equal(await home.text(), readFileSync(join(cwd, 'build/index.html'), 'utf8'));
    const page = await context.newPage();
    // Observe the actual URL and constructor options. Older packages use classic workers.
    await page.addInitScript(() => {
      const Original = window.Worker;
      window.Worker = class extends Original {
        constructor(url: string | URL, options?: WorkerOptions) {
          super(url, options);
          Object.assign(window, { generator: { url: String(url), options } });
        }
      };
    });
    const first = examples.find(row => row.date)!;
    await page.goto(origin + '/daily/' + first.type + '#' + first.type + ':' + first.date);
    await page.getByRole('grid').waitFor();
    const samples = [];
    for (const [id, row] of examples.entries()) {
      const request: GenerateRequest = {
        kind: 'generate', puzzle: row.type, difficulty: row.difficulty, seed: row.seed, id
      };
      const deadline = row.date || row.type === 'grecolatin' ? 6000 : 4000;
      const { result, ms } = await page.evaluate(async ({ request, deadline }) => {
        const { url, options } = (window as Window & typeof globalThis & {
          generator: { url: string; options?: WorkerOptions }
        }).generator;
        const start = performance.now();
        const worker = new Worker(url, options);
        try {
          const result = await new Promise<WorkerResponse | null>((resolve, reject) => {
            const timer = setTimeout(() => resolve(null), deadline);
            worker.onmessage = ({ data }) => {
              if (data.kind === 'progress') return;
              clearTimeout(timer);
              resolve(data);
            };
            worker.onerror = event => reject(new Error(event.message));
            worker.postMessage(request);
          });
          return { result, ms: performance.now() - start };
        } finally {
          worker.terminate();
        }
      }, { request, deadline });
      if (result !== null) {
        assert.deepEqual(result, {
          kind: 'result', id, instance: row.instance, solution: row.solution, achievedDifficulty: row.achieved
        });
      }
      samples.push({ id, type: row.type, ms, timeout: result === null });
    }
    const { version } = JSON.parse(readFileSync(join(cwd, 'build/_app/version.json'), 'utf8'));
    return { version, samples };
  } finally {
    await context.close();
    if (server.exitCode === null) {
      server.kill();
      await once(server, 'exit');
    }
  }
}

const browser = await chromium.launch();
try {
  const roots = process.argv.slice(2);
  for (const root of roots.length ? roots : ['.']) {
    const run = await measure(browser, root);
    console.log(JSON.stringify({ chromium: browser.version(), ...run }));
    if (run.samples.some(value => value.timeout)) process.exitCode = 1;
  }
} finally {
  await browser.close();
}
