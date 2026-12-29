// T041 (037-G US6, FR-019): isolated client proof for item entry through the
// native camera, an external keyboard-mode scanner and the manual barcode field.
//
// Runs the packaged mobile/dist (served on loopback by serve-dist.mjs) with a
// test-only synthetic Capacitor bridge installed at the native boundary
// (scan-fixture.ts), which adds PosPayDevice.scan({version:1}) and
// PosPaySale.lookup({version:1, barcode}) on top of the recovery fixture's
// seeded demo register. It proves the client flows: a camera scan looks up the
// barcode under the current branch scope and adds the item, a denied or
// unreadable scan leaves keyboard-mode and manual entry usable, a capability
// that turns unsupported after a granted scan reports the current state, and a
// barcode of another branch is refused without changing the cart. It is NOT a
// native Android run and touches no network, database or production path.
//
// Interface contract for T043 (mobile/src/features/pos/Scan.tsx in the store
// register):
// - A region named "Barcode scanning" holding a "Scan barcode" button and a
//   textbox labelled "Barcode". The textbox accepts manual typing and an
//   external keyboard-mode scanner (characters + Enter); Enter submits the
//   lookup. PosPayDevice.scan is called with {version:1} only on the button.
// - Scan result {status:'scanned', barcode} looks the barcode up through
//   PosPaySale.lookup({version:1, barcode}) and adds the returned item to the
//   cart; {status:'denied'} shows "Camera access denied. Type the barcode or
//   use a hardware scanner instead."; {status:'unsupported'} shows "Camera
//   unavailable on this device. Type the barcode instead."; {status:'unreadable'}
//   shows "The barcode could not be read. Type the barcode instead.".
//   Every result is reported as it arrives; a previous grant is never kept.
// - A lookup refusal for an unknown or out-of-scope barcode shows "No item
//   matches this barcode in this branch." and never changes the cart.
//
// Run: npx playwright test -c e2e/tests/mobile/scan.config.ts
import { expect, test, type Page } from '@playwright/test'
import { defaultSeed, TENANT_ALPHA, type OnboardingSeed } from './onboarding-fixture'
import type { RecoverySeed } from './recovery-fixture'
import {
  FOREIGN_BARCODE, JUICE_BARCODE, WATER_BARCODE, syntheticScanBridgeInit, type ScanSeed,
} from './scan-fixture'

const PASSWORD = 'Synthetic-Pass-037'

type ScanAppSeed = OnboardingSeed & RecoverySeed & ScanSeed

type ScanSnapshot = {
  calls: Array<{ method: string; input: Record<string, unknown> }>
}

function cashierSeed(overrides: Partial<ScanAppSeed> = {}): ScanAppSeed {
  return {
    ...defaultSeed(),
    authenticated: true,
    language: 'en',
    landing: 'pos',
    tenantId: TENANT_ALPHA.id,
    branchId: TENANT_ALPHA.branchId,
    companies: [{
      id: TENANT_ALPHA.id, name: TENANT_ALPHA.name, role: 'cashier',
      branches: [{ id: TENANT_ALPHA.branchId, name: TENANT_ALPHA.branchName }],
    }],
    accounts: [{ email: 'cashier@example.test', password: PASSWORD, language: 'en' }],
    openShift: true,
    ...overrides,
  }
}

async function openApp(page: Page, seed: ScanAppSeed) {
  await page.addInitScript((value) => { (window as unknown as { __pospaySeed: unknown }).__pospaySeed = value }, seed)
  await page.addInitScript(syntheticScanBridgeInit)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'language', { configurable: true, get: () => 'en-US' })
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['en-US'] })
  })
  await page.goto('/index.html')
}

async function scanSnapshot(page: Page): Promise<ScanSnapshot> {
  return page.evaluate(() => (window as unknown as {
    __pospayScan: { snapshot: () => ScanSnapshot }
  }).__pospayScan.snapshot())
}

function scanner(page: Page) {
  const region = page.getByRole('region', { name: 'Barcode scanning' })
  return {
    region,
    button: region.getByRole('button', { name: 'Scan barcode' }),
    field: region.getByRole('textbox', { name: 'Barcode' }),
  }
}

function cart(page: Page) {
  return page.getByRole('region', { name: 'Cart' })
}

test.describe('T041 scanner item entry (FR-019)', () => {
  test('a camera scan resolves the barcode in the current branch and adds the item to the cart', async ({ page }) => {
    await openApp(page, cashierSeed({ scan: { status: 'scanned', barcode: WATER_BARCODE } }))
    await expect(page.getByRole('heading', { name: 'Point of sale' })).toBeVisible()

    await scanner(page).button.click()

    // The scanned barcode is looked up in the current branch and added once.
    await expect(cart(page)).toContainText('Demo Water')
    await expect(page.locator('.pos-total-row').first()).toContainText('KWD 1.500')
    const calls = (await scanSnapshot(page)).calls
    expect(calls.filter((call) => call.method === 'scan')).toEqual([{ method: 'scan', input: { version: 1 } }])
    expect(calls.filter((call) => call.method === 'lookup')).toEqual([
      { method: 'lookup', input: { version: 1, barcode: WATER_BARCODE } },
    ])
  })

  test('a denied camera leaves the keyboard-mode scanner and manual field usable', async ({ page }) => {
    await openApp(page, cashierSeed({ scan: { status: 'denied' } }))
    await expect(page.getByRole('heading', { name: 'Point of sale' })).toBeVisible()

    await scanner(page).button.click()
    await expect(page.getByText('Camera access denied. Type the barcode or use a hardware scanner instead.')).toBeVisible()
    // Nothing was looked up by the refused scan.
    expect((await scanSnapshot(page)).calls.some((call) => call.method === 'lookup')).toBe(false)

    // An external scanner types into the focused field in keyboard mode and ends with Enter.
    const field = scanner(page).field
    await expect(field).toBeEnabled()
    await field.click()
    await field.pressSequentially(JUICE_BARCODE, { delay: 5 })
    await field.press('Enter')
    await expect(cart(page)).toContainText('Demo Juice')
    await expect(page.locator('.pos-total-row').first()).toContainText('KWD 2.250')

    // The same field also accepts manual entry.
    await field.fill(WATER_BARCODE)
    await field.press('Enter')
    await expect(cart(page)).toContainText('Demo Water')
    await expect(page.locator('.pos-total-row').first()).toContainText('KWD 3.750')
    const lookups = (await scanSnapshot(page)).calls.filter((call) => call.method === 'lookup')
    expect(lookups.map((call) => call.input.barcode)).toEqual([JUICE_BARCODE, WATER_BARCODE])
  })

  test('an unreadable camera result leaves manual lookup available', async ({ page }) => {
    await openApp(page, cashierSeed({ scan: { status: 'unreadable' } }))
    await expect(page.getByRole('heading', { name: 'Point of sale' })).toBeVisible()

    await scanner(page).button.click()
    await expect(page.getByText('The barcode could not be read. Type the barcode instead.')).toBeVisible()
    expect((await scanSnapshot(page)).calls.some((call) => call.method === 'lookup')).toBe(false)

    const field = scanner(page).field
    await field.fill(WATER_BARCODE)
    await field.press('Enter')
    await expect(cart(page)).toContainText('Demo Water')
    await expect(page.locator('.pos-total-row').first()).toContainText('KWD 1.500')
  })

  test('a capability that turns unsupported after a granted scan reports the current state and keeps manual entry working', async ({ page }) => {
    await openApp(page, cashierSeed({
      cameraPermission: true,
      scan: { status: 'scanned', barcode: WATER_BARCODE },
    }))
    await expect(page.getByRole('heading', { name: 'Point of sale' })).toBeVisible()

    await scanner(page).button.click()
    await expect(cart(page)).toContainText('Demo Water')
    await expect(page.locator('.pos-total-row').first()).toContainText('KWD 1.500')

    // The granted capability is stale: the next scan reports the device as unsupported.
    await page.evaluate(() => {
      (window as unknown as { __pospaySeed: { scan: unknown } }).__pospaySeed.scan = { status: 'unsupported' }
    })
    await scanner(page).button.click()
    await expect(page.getByText('Camera unavailable on this device. Type the barcode instead.')).toBeVisible()
    expect((await scanSnapshot(page)).calls.filter((call) => call.method === 'lookup')).toHaveLength(1)
    await expect(page.locator('.pos-total-row').first()).toContainText('KWD 1.500')

    // Manual entry still works after the capability change.
    const field = scanner(page).field
    await field.fill(JUICE_BARCODE)
    await field.press('Enter')
    await expect(cart(page)).toContainText('Demo Juice')
    await expect(page.locator('.pos-total-row').first()).toContainText('KWD 3.750')
  })

  test('a barcode of another branch is refused without changing the cart', async ({ page }) => {
    await openApp(page, cashierSeed({ scan: { status: 'denied' } }))
    await expect(page.getByRole('heading', { name: 'Point of sale' })).toBeVisible()

    const field = scanner(page).field
    await field.fill(FOREIGN_BARCODE)
    await field.press('Enter')
    await expect(page.getByText('No item matches this barcode in this branch.')).toBeVisible()
    await expect(cart(page)).toContainText('The cart is empty. Add items to start a sale.')
    await expect(cart(page)).not.toContainText('Other Branch Cola')

    // A barcode inside the current branch still resolves afterwards.
    await field.fill(WATER_BARCODE)
    await field.press('Enter')
    await expect(cart(page)).toContainText('Demo Water')
    await expect(page.locator('.pos-total-row').first()).toContainText('KWD 1.500')
  })
})
