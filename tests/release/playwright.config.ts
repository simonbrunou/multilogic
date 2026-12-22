import { defineConfig } from '@playwright/test';

const origin = process.env.ML_ORIGIN;
const baseURL = origin || 'http://127.0.0.1:4189';

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  workers: 1,
  use: { baseURL, locale: 'en', reducedMotion: 'reduce' },
  webServer: origin ? undefined : {
    command: 'bun serve.js',
    cwd: process.cwd(),
    env: { HOST: '127.0.0.1', PORT: '4189' },
    url: baseURL,
    reuseExistingServer: false
  }
});
