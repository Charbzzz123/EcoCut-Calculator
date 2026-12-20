import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e-hub',
  timeout: 30_000,
  expect: { timeout: 8_000 },
  workers: 1,
  forbidOnly: !!process.env['CI'],
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://127.0.0.1:4211',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm run ng -- serve --configuration hub-rehearsal --host 127.0.0.1 --port 4211',
    url: 'http://127.0.0.1:4211',
    timeout: 120_000,
    reuseExistingServer: false,
  },
});
