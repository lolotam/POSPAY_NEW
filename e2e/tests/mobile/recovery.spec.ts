// T019 (037-D US2, FR-009/FR-010): isolated client proof for lost responses,
// repeat taps, restart and lost local index.
//
// Runs the packaged mobile/dist (served on loopback by serve-dist.mjs) with a
// test-only synthetic Capacitor bridge installed at the native boundary
// (recovery-fixture.ts), which adds PosPayOperations and a seeded demo
// register whose native stores and server records persist in page storage, so
// a reload is a restart. It proves the client flows: a lost confirmation
// response locks collection until the authoritative status is checked, repeat
// taps produce one write, a restart recovers the committed outcome read-only
// without confirming again, and a lost local operation index is rediscovered
// from the server without repeating a collection. It is NOT a native Android
// run and touches no network, database or production path.
//
// Run: npx playwright test -c e2e/tests/mobile/recovery.config.ts
import { expect, test, type Page } from '@playwright/test'
import { defaultSeed, TENANT_ALPHA, type OnboardingSeed } from './onboarding-fixture'
import {
  ITEM_WATER, syntheticRecoveryBridgeInit, type RecoverySeed,
} from './recovery-fixture'

const PASSWORD = 'Synthetic-Pass-037'
const OPERATION_ID = '37000000-0000-4000-8000-0000000000a1'

type RecoveryAppSeed = OnboardingSeed & RecoverySeed

type Snapshot = {
  sales: Array<{ saleId: string; operationId: string; total: string }>
  operations: Record<string, { state: string; resultRef?: string }>
  drafts: Record<string, { draftId: string; state: string; revision: number }>
  index: Record<string, { operationId: string; state: string; workRef: string }>
  calls: Array<{ method: string; input: Record<string, unknown> }>
  counters: { reserve: number; status: number; discover: number; close: number; confirm: number; pending: number; forget: number; sale: number }
}

function cashierSeed(overrides: Partial<RecoveryAppSeed> = {}): RecoveryAppSeed {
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
    ...overrides,
  }
}

async function openApp(page: Page, seed: RecoveryAppSeed) {
  await page.addInitScript((value) => { (window as unknown as { __pospaySeed: unknown }).__pospaySeed = value }, seed)
  await page.addInitScript(syntheticRecoveryBridgeInit)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'language', { configurable: true, get: () => 'en-US' })
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['en-US'] })
  })
  await page.goto('/index.html')
}

async function snapshot(page: Page): Promise<Snapshot> {
  return page.evaluate(() => (window as unknown as {
    __pospayRecovery: { snapshot: () => Snapshot }
  }).__pospayRecovery.snapshot())
}

async function addWater(page: Page) {
  const row = page.locator('.pos-row', { hasText: ITEM_WATER.name })
  await row.getByRole('button', { name: 'Add' }).click()
  await expect(page.locator('.pos-total-row').first()).toContainText('KWD 1.500')
}

/** Starts a cash sale and reserves its operation: the payment surface is shown. */
async function reserveCashSale(page: Page) {
  await addWater(page)
  await page.getByRole('button', { name: 'Confirm simulated payment' }).click()
  await expect(page.getByRole('heading', { name: 'Payment' })).toBeVisible()
}

/** Collects the exact total in cash on the payment surface. */
async function enterCashTender(page: Page) {
  await page.getByRole('button', { name: 'Add tender' }).click()
  await page.getByLabel('Cash tendered (gross)').fill('1.500')
  await expect(page.getByRole('button', { name: 'Confirm payment' })).toBeEnabled()
}

test.describe('T019 lost confirmation response and repeat taps', () => {
  test('a lost confirmation response locks collection, checks the same operation and retrieves the stored receipt once', async ({ page }) => {
    await openApp(page, cashierSeed({ openShift: true, faults: { confirmLostResponse: true } }))
    await expect(page.getByRole('heading', { name: 'Point of sale' })).toBeVisible()

    await reserveCashSale(page)
    await enterCashTender(page)
    await page.getByRole('button', { name: 'Confirm payment' }).click()

    // The service committed but the response was lost: the page locks
    // collection, reports the ambiguous outcome and offers only a status check.
    await expect(page.getByText('The result of the last action is unknown. Collection is locked; check the operation before continuing.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Check the operation' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Confirm payment' })).toHaveCount(0)
    const lost = await snapshot(page)
    expect(lost.sales).toHaveLength(1)
    expect(lost.counters.confirm).toBe(1)

    // The read-only status check finds the committed operation and offers the
    // authoritative receipt retrieval; nothing is written by the check.
    await page.getByRole('button', { name: 'Check the operation' }).click()
    await expect(page.getByText('The sale is committed on the service. The authoritative receipt can be retrieved.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Retrieve receipt' })).toBeVisible()
    const checked = await snapshot(page)
    expect(checked.sales).toHaveLength(1)
    expect(checked.counters.confirm).toBe(1)
    expect(checked.counters.status).toBeGreaterThanOrEqual(1)

    // Retrieving the receipt replays the same confirmation: the stored result
    // comes back and no second sale is written.
    await page.getByRole('button', { name: 'Retrieve receipt' }).click()
    await expect(page.getByRole('heading', { name: 'Receipt' })).toBeVisible()
    await expect(page.getByText('The sale is committed and stock is updated.')).toBeVisible()
    const replayed = await snapshot(page)
    expect(replayed.sales).toHaveLength(1)
    expect(replayed.sales[0].saleId).toBe(lost.sales[0].saleId)
    expect(replayed.counters.confirm).toBe(2)
    expect(replayed.sales[0].total).toBe('1.500')
  })

  test('repeat taps of the confirmation produce one write and one receipt', async ({ page }) => {
    await openApp(page, cashierSeed({ openShift: true }))
    await expect(page.getByRole('heading', { name: 'Point of sale' })).toBeVisible()

    await reserveCashSale(page)
    await enterCashTender(page)

    // Two synchronous taps land before React re-renders: the client may send
    // the same confirmation twice, but the service writes exactly one sale.
    await page.getByRole('button', { name: 'Confirm payment' }).evaluate((button: HTMLButtonElement) => {
      button.click()
      button.click()
    })
    await expect(page.getByRole('heading', { name: 'Receipt' })).toBeVisible()
    await expect(page.getByText('The sale is committed and stock is updated.')).toBeVisible()

    const after = await snapshot(page)
    expect(after.sales).toHaveLength(1)
    expect(after.counters.confirm).toBeGreaterThanOrEqual(1)
    expect(after.sales[0].total).toBe('1.500')
  })
})

test.describe('T019 restart and lost local index', () => {
  test('a restart after a lost response recovers the committed outcome read-only without confirming again', async ({ page }) => {
    await openApp(page, cashierSeed({ openShift: true, faults: { confirmLostResponse: true } }))
    await expect(page.getByRole('heading', { name: 'Point of sale' })).toBeVisible()
    await reserveCashSale(page)
    await enterCashTender(page)
    await page.getByRole('button', { name: 'Confirm payment' }).click()
    await expect(page.getByText('The result of the last action is unknown. Collection is locked; check the operation before continuing.')).toBeVisible()
    const before = await snapshot(page)
    expect(before.sales).toHaveLength(1)
    expect(before.counters.confirm).toBe(1)
    const resultRef = before.sales[0].saleId

    // Restart: the page reloads with the persisted native stores and server
    // records. Recovery is read-only: it checks the same operation by status.
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Point of sale' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Sale already committed' })).toBeVisible()
    await expect(page.getByText('A confirmation of this cart already committed on the service. The recorded sale reference:')).toBeVisible()
    await expect(page.getByText(resultRef)).toBeVisible()

    const after = await snapshot(page)
    expect(after.sales).toHaveLength(1)
    expect(after.sales[0].saleId).toBe(resultRef)
    expect(after.counters.confirm).toBe(1)
    expect(after.counters.status).toBeGreaterThanOrEqual(1)

    // Dismissing the recovered outcome forgets the terminal marker locally.
    await page.getByRole('button', { name: 'Dismiss' }).click()
    await expect(page.getByRole('heading', { name: 'Sale already committed' })).toHaveCount(0)
    await expect.poll(async () => (await snapshot(page)).counters.forget).toBe(1)
    const dismissed = await snapshot(page)
    expect(dismissed.sales).toHaveLength(1)
    expect(dismissed.index[OPERATION_ID]).toBeUndefined()
  })

  test('a lost local index rediscovers the outstanding operation from the server and never repeats the collection', async ({ page }) => {
    // The native operation index and draft are gone, but the server still
    // holds an unresolved operation of this scope: discovery must surface it.
    await openApp(page, cashierSeed({
      openShift: true,
      serverOperations: [{
        operationId: OPERATION_ID, kind: 'sale', workRef: '37000000-0000-4000-8000-0000000000f1', revision: 1, generation: 1,
        state: 'reserved',
        createdAt: '2026-12-28T10:00:00.000Z', updatedAt: '2026-12-28T10:00:00.000Z',
      }],
    }))
    await expect(page.getByRole('heading', { name: 'Point of sale' })).toBeVisible()

    // Discovery is a read-only recovery read: the outstanding operation is
    // surfaced from the server and no collection is repeated by the resume.
    await expect.poll(async () => (await snapshot(page)).counters.discover).toBeGreaterThanOrEqual(1)
    await expect.poll(async () => (await snapshot(page)).counters.status).toBeGreaterThanOrEqual(1)
    const resumed = await snapshot(page)
    expect(resumed.counters.confirm).toBe(0)
    expect(resumed.counters.reserve).toBe(0)
    expect(resumed.sales).toHaveLength(0)
    expect(resumed.operations[OPERATION_ID].state).toBe('reserved')

    // The rediscovered operation is shown as recovered, never as a fresh sale:
    // no new reserve is sent for it and it is not collected by the resume.
    await expect(page.getByRole('heading', { name: 'Recovered payments' })).toBeVisible()
    await expect(page.getByText(OPERATION_ID)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Close without effect' })).toBeVisible()
    const shown = await snapshot(page)
    expect(shown.counters.reserve).toBe(0)
    expect(shown.counters.confirm).toBe(0)
    expect(shown.sales).toHaveLength(0)

    // The one explicit no-effect write seals the generation; nothing is sold.
    await page.getByRole('button', { name: 'Close without effect' }).click()
    await expect(page.getByText('The pending payment was closed without any effect.')).toBeVisible()
    const closed = await snapshot(page)
    expect(closed.counters.close).toBe(1)
    expect(closed.counters.confirm).toBe(0)
    expect(closed.counters.reserve).toBe(0)
    expect(closed.sales).toHaveLength(0)
    expect(closed.operations[OPERATION_ID].state).toBe('closed_no_effect')
  })
})
