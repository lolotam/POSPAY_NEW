// Isolated packaged-client barcode tests with a synthetic Capacitor boundary.
import path from 'node:path'
import { defineConfig, devices } from '@playwright/test'

process.env.MOBILE_ONBOARDING_E2E = '1'

const PORT = Number(process.env.MOBILE_SCAN_PORT || 4331)
const BASE_URL = `http://127.0.0.1:${PORT}`

export default defineConfig({
  testDir: '.',
  testMatch: /scan\.spec\.ts$/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  reporter: [['list']],
  outputDir: path.resolve(__dirname, '../../..', 'test-results/mobile-scan'),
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
      name: 'mobile-scan',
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
