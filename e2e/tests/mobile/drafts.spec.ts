// T017 (037-C US2, FR-007/FR-008): isolated client proof for draft-only
// editing, revised quotes, stock refusal and same-branch supervisor review.
//
// Runs the packaged mobile/dist (served on loopback by serve-dist.mjs) with a
// test-only synthetic Capacitor bridge installed at the native boundary
// (drafts-fixture.ts), which adds the PosPayDraft plugin and a seeded demo
// register. It proves the client flows: the cart is saved as a local draft and
// quoted before confirmation, a changed price needs explicit acceptance, an
// insufficient stock quote blocks confirmation, a sealed draft leaves the
// cashier's reach and only an isolated supervisor session can review and
// audited-discard it. It is NOT a native Android run and touches no network,
// database or production path.
//
// Run: npx playwright test -c e2e/tests/mobile/drafts.config.ts
import { expect, test, type Page } from '@playwright/test'
import { defaultSeed, TENANT_ALPHA, type OnboardingSeed } from './onboarding-fixture'
import {
  DEMO_SHIFT, ITEM_JUICE, ITEM_WATER, SEALED_DRAFT_ID, syntheticDraftBridgeInit, type DraftSeed,
} from './drafts-fixture'

const PASSWORD = 'Synthetic-Pass-037'
const SUPERVISOR = { email: 'supervisor@example.test', password: 'Supervisor-Pass-037' }

type DraftsSeed = OnboardingSeed & DraftSeed

function cashierSeed(overrides: Partial<DraftsSeed> = {}): DraftsSeed {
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
    supervisors: [SUPERVISOR],
    ...overrides,
  }
}

async function openApp(page: Page, seed: DraftsSeed) {
  await page.addInitScript((value) => { (window as unknown as { __pospaySeed: unknown }).__pospaySeed = value }, seed)
  await page.addInitScript(syntheticDraftBridgeInit)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'language', { configurable: true, get: () => 'en-US' })
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['en-US'] })
  })
  await page.goto('/index.html')
}

async function draftCalls(page: Page) {
  return page.evaluate(() => (window as unknown as {
    __pospayDraftState: { calls: Array<{ method: string; input: Record<string, unknown> }>; drafts: Record<string, unknown> }
  }).__pospayDraftState.calls)
}

async function draftStore(page: Page) {
  return page.evaluate(() => (window as unknown as {
    __pospayDraftState: { drafts: Record<string, { state: string; revision: number; lines: Array<{ itemId: string; quantity: number; price: string }> }> }
  }).__pospayDraftState.drafts)
}

async function addWater(page: Page) {
  const row = page.locator('.pos-row', { hasText: ITEM_WATER.name })
  await row.getByRole('button', { name: 'Add' }).click()
  await expect(page.locator('.pos-total-row')).toContainText('KWD 1.500')
}

async function openShift(page: Page) {
  await page.getByLabel('Opening cash').fill('10.000')
  await page.getByRole('button', { name: 'Open shift' }).click()
  await expect(page.getByText('The shift is open. Checkout is enabled.')).toBeVisible()
}

test.describe('T017 draft-only editing and quotes', () => {
  test('saves the cart as a local draft, quotes it before confirmation and sells only after explicit confirmation', async ({ page }) => {
    await openApp(page, cashierSeed())
    await expect(page.getByRole('heading', { name: 'Point of sale' })).toBeVisible()
    await openShift(page)

    await addWater(page)
    // The cart is persisted as a local draft revision and quoted; no sale is created by editing.
    await expect.poll(async () => Object.keys(await draftStore(page)).length).toBe(1)
    const saved = Object.values(await draftStore(page))[0]
    expect(saved).toMatchObject({ state: 'editable', revision: expect.any(Number) })
    expect(saved.lines).toEqual([{ itemId: ITEM_WATER.id, quantity: 1, price: '1.500' }])
    const calls = await draftCalls(page)
    expect(calls.some((call) => call.method === 'bind')).toBe(true)
    expect(calls.some((call) => call.method === 'save')).toBe(true)
    expect(calls.some((call) => call.method === 'sale.sale')).toBe(false)

    // Adding another item advances the saved revision before it is displayed.
    await page.locator('.pos-row', { hasText: ITEM_JUICE.name }).getByRole('button', { name: 'Add' }).click()
    await expect.poll(async () => Object.values(await draftStore(page))[0]?.lines.length).toBe(2)
    const revised = Object.values(await draftStore(page))[0]
    expect(revised.revision).toBeGreaterThan(saved.revision)

    // Confirmation quotes the cart first, then records the simulated sale.
    await page.getByRole('button', { name: 'Confirm simulated payment' }).click()
    await expect(page.getByRole('heading', { name: 'Receipt' })).toBeVisible()
    await expect(page.getByText('The sale is committed and stock is updated.')).toBeVisible()
    const after = await draftCalls(page)
    const quoteIndex = after.findIndex((call) => call.method === 'quote')
    const saleIndex = after.findIndex((call) => call.method === 'sale.sale')
    expect(quoteIndex).toBeGreaterThan(-1)
    expect(saleIndex).toBeGreaterThan(quoteIndex)
    expect(after[saleIndex].input).toMatchObject({
      payment: 'simulated', total: '3.750',
      lines: [{ itemId: ITEM_WATER.id, quantity: 1 }, { itemId: ITEM_JUICE.id, quantity: 1 }],
    })
  })

  test('requires explicit acceptance of a revised price and never auto-confirms it', async ({ page }) => {
    await openApp(page, cashierSeed({ quoteMode: 'changed' }))
    await expect(page.getByRole('heading', { name: 'Point of sale' })).toBeVisible()
    await openShift(page)
    await addWater(page)

    await page.getByRole('button', { name: 'Confirm simulated payment' }).click()
    await expect(page.getByRole('heading', { name: 'Revised terms' })).toBeVisible()
    await expect(page.getByText('Prices or stock changed since this cart was saved.')).toBeVisible()
    // The revised price is shown, but nothing was sold or auto-accepted.
    await expect(page.locator('.draft-review')).toContainText('KWD 1.750')
    let calls = await draftCalls(page)
    expect(calls.some((call) => call.method === 'sale.sale')).toBe(false)

    // Dismissing keeps the cart unconfirmed and the sale untouched.
    await page.locator('.draft-review').getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByRole('heading', { name: 'Revised terms' })).toHaveCount(0)
    calls = await draftCalls(page)
    expect(calls.some((call) => call.method === 'sale.sale')).toBe(false)

    // Accepting applies the revised terms to the cart; confirmation stays separate.
    await page.getByRole('button', { name: 'Confirm simulated payment' }).click()
    await expect(page.getByRole('heading', { name: 'Revised terms' })).toBeVisible()
    await page.getByRole('button', { name: 'Accept revised terms' }).click()
    await expect(page.getByRole('heading', { name: 'Revised terms' })).toHaveCount(0)
    await expect(page.locator('.pos-total-row')).toContainText('KWD 1.750')
    calls = await draftCalls(page)
    expect(calls.some((call) => call.method === 'sale.sale')).toBe(false)

    await page.getByRole('button', { name: 'Confirm simulated payment' }).click()
    await expect(page.getByRole('heading', { name: 'Receipt' })).toBeVisible()
  })

  test('blocks confirmation when stock is insufficient', async ({ page }) => {
    await openApp(page, cashierSeed({ quoteMode: 'insufficient' }))
    await expect(page.getByRole('heading', { name: 'Point of sale' })).toBeVisible()
    await openShift(page)
    await addWater(page)

    await page.getByRole('button', { name: 'Confirm simulated payment' }).click()
    await expect(page.getByRole('heading', { name: 'Not enough stock' })).toBeVisible()
    await expect(page.getByText('This branch cannot supply the requested quantities.')).toBeVisible()
    // The confirmation button stays disabled while the refusal is displayed.
    await expect(page.getByRole('button', { name: 'Confirm simulated payment' })).toBeDisabled()
    const calls = await draftCalls(page)
    expect(calls.some((call) => call.method === 'sale.sale')).toBe(false)
  })

  test('keeps a locked cart available for revalidation when the shift opens', async ({ page }) => {
    await openApp(page, cashierSeed({
      drafts: {
        [SEALED_DRAFT_ID]: {
          state: 'locked', revision: 2, shiftId: DEMO_SHIFT.id,
          lines: [{ itemId: ITEM_WATER.id, quantity: 2, price: '1.500' }],
        },
      },
    }))
    const revalidate = page.getByRole('button', { name: 'Revalidate cart' })
    await expect(revalidate).toBeVisible()
    await openShift(page)
    await expect(revalidate).toBeVisible()
    expect((await draftCalls(page)).some(({ method }) => method === 'discard' || method === 'reveal')).toBe(false)
  })

  test('restores an editable draft from the store', async ({ page }) => {
    await openApp(page, cashierSeed({
      drafts: {
        [SEALED_DRAFT_ID]: {
          state: 'editable', revision: 2, shiftId: DEMO_SHIFT.id,
          lines: [{ itemId: ITEM_WATER.id, quantity: 2, price: '1.500' }],
        },
      },
    }))
    await expect(page.getByRole('heading', { name: 'Point of sale' })).toBeVisible()
    await openShift(page)

    // The stored draft is revealed and its quantity applied to the cart.
    await expect(page.locator('.pos-total-row')).toContainText('KWD 3.000')
    const calls = await draftCalls(page)
    expect(calls.some((call) => call.method === 'reveal')).toBe(true)
  })
})

test.describe('T017 sealed draft and supervisor review', () => {
  test('a sealed draft is hidden from the cashier and only an isolated supervisor session can review and discard it', async ({ page }) => {
    await openApp(page, cashierSeed({
      drafts: {
        [SEALED_DRAFT_ID]: {
          state: 'sealed', revision: 4, shiftId: DEMO_SHIFT.id,
          lines: [{ itemId: ITEM_WATER.id, quantity: 3, price: '1.500' }],
          sealedAt: Date.now(),
        },
      },
    }))
    await expect(page.getByRole('heading', { name: 'Point of sale' })).toBeVisible()
    // The cashier's register never lists or reveals the sealed cart.
    const cashierCalls = await draftCalls(page)
    expect(cashierCalls.some((call) => call.method === 'reveal')).toBe(false)

    await page.getByRole('button', { name: 'Review locked carts' }).click()
    await expect(page.getByRole('heading', { name: 'Supervisor cart review' })).toBeVisible()
    await expect(page.getByText('Sign in with your supervisor account')).toBeVisible()

    // A wrong supervisor password is refused; nothing is listed.
    await page.getByLabel(/^Email$/i).fill(SUPERVISOR.email)
    await page.getByLabel(/^Password$/i).fill('Wrong-Supervisor-037')
    await page.getByRole('button', { name: 'Sign in to review' }).click()
    await expect(page.getByText('Email or password is incorrect.')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Locked carts' })).toHaveCount(0)

    // The supervisor signs in separately; the sealed handle surfaces in their branch.
    await page.getByLabel(/^Password$/i).fill(SUPERVISOR.password)
    await page.getByRole('button', { name: 'Sign in to review' }).click()
    await expect(page.getByRole('heading', { name: 'Locked carts' })).toBeVisible()
    await page.getByRole('button', { name: 'Open cart' }).click()

    // The review view is read-only, shows the cart and offers explicit disposal only.
    await expect(page.getByText('This view is read-only.')).toBeVisible()
    await expect(page.locator('.pos-receipt')).toContainText('KWD 1.500')
    await expect(page.getByText('Confirm simulated payment')).toHaveCount(0)

    // Discard needs an explicit confirmation and records the disposal once.
    await page.getByRole('button', { name: 'Discard cart' }).click()
    await expect(page.getByText('This permanently discards the sealed cart')).toBeVisible()
    await page.getByRole('button', { name: 'Confirm discard' }).click()
    // After the audited discard the handle is gone from the supervisor's list.
    await expect(page.getByRole('heading', { name: 'Locked carts' })).toBeVisible()
    await expect(page.getByText('No locked carts are waiting for review in your branch.')).toBeVisible()

    const state = await page.evaluate(() => (window as unknown as {
      __pospayDraftState: { disposed: Array<{ draftId: string; revision: number }>; drafts: Record<string, unknown>; calls: Array<{ method: string }> }
    }).__pospayDraftState)
    expect(state.disposed).toEqual([{ draftId: SEALED_DRAFT_ID, revision: 4 }])
    expect(state.drafts[SEALED_DRAFT_ID]).toBeUndefined()
    // Review never becomes a sale.
    expect(state.calls.some((call) => call.method === 'sale.sale')).toBe(false)
  })

  test('a cashier session cannot open the supervisor review with its own credential', async ({ page }) => {
    await openApp(page, cashierSeed({
      supervisors: [],
      drafts: {
        [SEALED_DRAFT_ID]: {
          state: 'sealed', revision: 1, shiftId: DEMO_SHIFT.id,
          lines: [{ itemId: ITEM_WATER.id, quantity: 1, price: '1.500' }],
        },
      },
    }))
    await expect(page.getByRole('heading', { name: 'Point of sale' })).toBeVisible()
    await page.getByRole('button', { name: 'Review locked carts' }).click()
    await page.getByLabel(/^Email$/i).fill('cashier@example.test')
    await page.getByLabel(/^Password$/i).fill(PASSWORD)
    await page.getByRole('button', { name: 'Sign in to review' }).click()
    await expect(page.getByText('Email or password is incorrect.')).toBeVisible()
    const state = await page.evaluate(() => (window as unknown as {
      __pospayDraftState: { supervisor: string | null; calls: Array<{ method: string }> }
    }).__pospayDraftState)
    expect(state.supervisor).toBeNull()
    expect(state.calls.some((call) => call.method === 'reviewOpen')).toBe(false)
  })
})
