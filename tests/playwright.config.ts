import { defineConfig, devices } from '@playwright/test'

/**
 * End-to-end tests: real Chromium against the built Folio server (`scripts/serve.ts`) and Postgres 18. Driven by
 * `tests/e2e/run.ts`, which starts the stub server and Folio on loopback ports and exports `E2E_BASE_URL`.
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.test.ts',
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  forbidOnly: true,
  retries: 0,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  outputDir: '../.vitest/e2e-results',
  reporter: [['list'], ['html', { outputFolder: '../.vitest/reports/e2e', open: 'never' }]],
  use: {
    baseURL: process.env.E2E_BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  globalSetup: './e2e/support/global-setup.ts',
})
