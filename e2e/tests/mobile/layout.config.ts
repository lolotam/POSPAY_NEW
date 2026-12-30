// Isolated Playwright config for the T042 layout, locale, theme, accessibility
// and overflow suite (037-H US6, FR-022/FR-023).
//
// It serves the packaged client mobile/dist on loopback only (serve-dist.mjs)
// and never starts the shared Next.js app. The spec installs test-only
// synthetic Capacitor bridges at the native boundary (the existing onboarding,
// recovery, store/restaurant and management fixtures) so no network, database,
// account or production path is touched. Run:
//   npx playwright test -c e2e/tests/mobile/layout.config.ts
import path from 'node:path'
import { defineConfig, devices } from '@playwright/test'

process.env.MOBILE_ONBOARDING_E2E = '1'

const PORT = Number(process.env.MOBILE_LAYOUT_PORT || 4332)
const BASE_URL = `http://127.0.0.1:${PORT}`

export default defineConfig({
  testDir: '.',
  testMatch: /layout\.spec\.ts$/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  reporter: [['list']],
  outputDir: path.resolve(__dirname, '../../..', 'test-results/mobile-layout'),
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
      name: 'mobile-layout',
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
