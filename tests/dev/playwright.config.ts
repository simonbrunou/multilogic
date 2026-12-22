import { defineConfig } from '@playwright/test';

const origin = 'http://127.0.0.1:4196';

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  workers: 1,
  use: { baseURL: origin, serviceWorkers: 'block' },
  webServer: {
    cwd: process.cwd(),
    command: 'bun run dev --host 127.0.0.1 --port 4196 --strictPort',
    url: origin,
    reuseExistingServer: false
  }
});
