import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './e2e/tests',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: [
    ['html', { open: 'never' }],
    ['list'],
  ],
  use: {
    baseURL: process.env.TEST_BASE_URL || 'http://localhost:3000',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
  projects: [
    {
      name: 'setup',
      testMatch: /global-setup\.ts/,
      teardown: 'teardown',
    },
    {
      name: 'teardown',
      testMatch: /global-teardown\.ts/,
    },
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      dependencies: ['setup'],
      testIgnore: [/workflows[\\/]/, /mobile[\\/]layout\.spec\.ts$/],
    },
    {
      name: 'workflows',
      testDir: './e2e/tests/workflows',
      testMatch: /\d{2}-.*\.spec\.ts$/,
      use: { ...devices['Desktop Chrome'] },
      timeout: 180_000,
    },
    {
      name: 'ui-workflows',
      testDir: './e2e/tests/ui-workflows',
      testMatch: /\d{2}-.*\.spec\.ts$/,
      use: {
        ...devices['Desktop Chrome'],
        actionTimeout: 20_000,
        navigationTimeout: 45_000,
      },
      timeout: 300_000,
    },
  ],
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:3000',
    reuseExistingServer: true,
    timeout: 120_000,
    // The tenant pages and the login live on localhost in the tests: the app
    // and landing domains of .env would send the login to app.localhost.
    env: {
      NEXT_PUBLIC_APP_DOMAIN: '',
      NEXT_PUBLIC_LANDING_DOMAIN: '',
      // No Next dev indicator badge over the controls (next.config.ts).
      PLAYWRIGHT_E2E: '1',
    },
  },
})
