// Isolated Playwright config for the T031 store and restaurant suite (037-E1,
// FR-015, FR-016, FR-008 reconnect).
//
// It serves the packaged client mobile/dist on loopback only (serve-dist.mjs)
// and never starts the shared Next.js app. The spec installs a test-only
// synthetic Capacitor bridge at the native boundary (store-restaurant-fixture.ts)
// that adds PosPayRestaurant on a seeded branch ledger. Run:
//   npx playwright test -c e2e/tests/mobile/store-restaurant.config.ts
import path from 'node:path'
import { defineConfig, devices } from '@playwright/test'

process.env.MOBILE_ONBOARDING_E2E = '1'

const PORT = Number(process.env.MOBILE_STORE_RESTAURANT_PORT || 4323)
const BASE_URL = `http://127.0.0.1:${PORT}`

export default defineConfig({
  testDir: '.',
  testMatch: /store-restaurant\.spec\.ts$/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  reporter: [['list']],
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
      name: 'mobile-store-restaurant',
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
