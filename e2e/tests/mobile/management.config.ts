// Isolated Playwright config for the T036 daily-management suite (037-F US5).
//
// It serves the packaged client mobile/dist on loopback only (serve-dist.mjs)
// and never starts the shared Next.js app. The spec installs a test-only
// synthetic Capacitor bridge at the native boundary (management-fixture.ts)
// that adds the PosPayManagement plugin on a seeded two-branch company ledger
// persisted in page storage, so a reload is a restart. Run:
//   npx playwright test -c e2e/tests/mobile/management.config.ts
import path from 'node:path'
import { defineConfig, devices } from '@playwright/test'

process.env.MOBILE_ONBOARDING_E2E = '1'

const PORT = Number(process.env.MOBILE_MANAGEMENT_PORT || 4327)
const BASE_URL = `http://127.0.0.1:${PORT}`

export default defineConfig({
  testDir: '.',
  testMatch: /management\.spec\.ts$/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  reporter: [['list']],
  outputDir: path.resolve(__dirname, '../../..', 'test-results/mobile-management'),
  use: {
    baseURL: BASE_URL,
    trace: 'off',
    screenshot: 'off',
    video: 'off',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
  projects: [
    {
      name: 'mobile-management',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command: 'node e2e/tests/mobile/serve-dist.mjs',
    url: `${BASE_URL}/index.html`,
    reuseExistingServer: false,
    timeout: 30_000,
    cwd: path.resolve(__dirname, '../../..'),
    env: { MOBILE_ONBOARDING_PORT: String(PORT) },
  },
})
