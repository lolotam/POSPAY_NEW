/** @jest-environment node */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { NextRequest, NextResponse } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType

jest.mock('@/lib/db/pool', () => {
  const makePool = () => {
    const pool = pgliteAsPool(pglite)
    return {
      ...pool,
      query: async (q: string | { text: string; values?: unknown[]; rowMode?: 'array' }, v?: unknown[]) =>
        (await pool.connect()).query(q, v),
    }
  }
  return {
    getSharedPool: makePool,
    getTenantPool: makePool,
    closeSharedPool: jest.fn(),
  }
})

jest.mock('@/lib/auth', () => {
  const actual = jest.requireActual('@/lib/auth/resolve-user')
  return {
    authWithCompany: jest.fn(),
    resolveUserId: actual.resolveUserId,
    resolveUserIdRequired: actual.resolveUserIdRequired,
  }
})

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import * as autoPost from '@/lib/accounting/auto-post'
import { requireQuota } from '@/lib/db/storage-quota'
import { closeAllPools, db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { POST as addSalePayment } from '@/app/api/sales/[id]/payments/route'
import { POST as redeemGiftCard } from '@/app/api/gift-cards/[id]/redeem/route'

// Station 1.8: the branch of the company that the fixtures below use.
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockRequireQuota = requireQuota as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const ACCOUNT_ONLY_ID = '22222222-2222-4222-8222-222222222299'
const WAREHOUSE_ID = '33333333-3333-4333-8333-333333333333'
const CUSTOMER_ID = '44444444-4444-4444-8444-444444444444'
const KEY_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const KEY_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2'
const POS_PROFILE_ID = '44444444-4444-4444-8444-444444444401'
const SHIFT_ID = '55555555-5555-4555-8555-555555555501'
const COLLECTOR_SHIFT_ID = '55555555-5555-4555-8555-555555555502'

let advanceAccountId: string
let giftCardAccountId: string
let settingsId: string

function buildSession(overrides: Partial<{ id: string; accountId: string | null }> = {}) {
  return {
    user: {
      id: overrides.id ?? USER_ID,
      accountId: overrides.accountId ?? null,
      email: 'cashier@example.com',
      name: 'Cashier',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'pay-gc-store',
      tenantName: 'Pay GC Store',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

async function seedLedger() {
  const [fy] = await db
    .insert(schema.fiscalYears)
    .values({
      tenantId: TENANT_ID,
      name: '2020-2035',
      startDate: '2020-01-01',
      endDate: '2035-12-31',
      isClosed: false,
    })
    .returning()

  const [receivable, income, cash, payable, advance, stock, cogs, giftCard] = await db
    .insert(schema.chartOfAccounts)
    .values([
      { tenantId: TENANT_ID, currency: 'KWD', name: 'Accounts Receivable', accountNumber: '1100', rootType: 'asset', accountType: 'receivable' },
      { tenantId: TENANT_ID, currency: 'KWD', name: 'Sales Revenue', accountNumber: '4100', rootType: 'income', accountType: 'income_account' },
      { tenantId: TENANT_ID, currency: 'KWD', name: 'Cash', accountNumber: '1200', rootType: 'asset', accountType: 'cash' },
      { tenantId: TENANT_ID, currency: 'KWD', name: 'Accounts Payable', accountNumber: '2100', rootType: 'liability', accountType: 'payable' },
      { tenantId: TENANT_ID, currency: 'KWD', name: 'Customer Advances', accountNumber: '2300', rootType: 'liability', accountType: 'current_liability' },
      { tenantId: TENANT_ID, currency: 'KWD', name: 'Inventory', accountNumber: '1400', rootType: 'asset', accountType: 'stock' },
      { tenantId: TENANT_ID, currency: 'KWD', name: 'Cost of Goods Sold', accountNumber: '5100', rootType: 'expense', accountType: 'cost_of_goods_sold' },
      { tenantId: TENANT_ID, currency: 'KWD', name: 'Gift Card Liability', accountNumber: '2400', rootType: 'liability', accountType: 'current_liability' },
    ])
    .returning()

  advanceAccountId = advance.id
  giftCardAccountId = giftCard.id

  const [settings] = await db
    .insert(schema.accountingSettings)
    .values({
      tenantId: TENANT_ID,
      defaultReceivableAccountId: receivable.id,
      defaultIncomeAccountId: income.id,
      defaultCashAccountId: cash.id,
      defaultPayableAccountId: payable.id,
      defaultAdvanceReceivedAccountId: advance.id,
      defaultStockAccountId: stock.id,
      defaultCOGSAccountId: cogs.id,
      defaultGiftCardLiabilityAccountId: giftCard.id,
      currentFiscalYearId: fy.id,
      autoPostSales: true,
    })
    .returning()

  settingsId = settings.id
}

async function seedPendingSale(total = '20.000', invoiceNo = 'INV-000001') {
  const [sale] = await db
    .insert(schema.sales)
    .values({
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      invoiceNo,
      customerId: CUSTOMER_ID,
      customerName: 'Walk-in Customer',
      warehouseId: WAREHOUSE_ID,
      subtotal: total,
      discountAmount: '0.000',
      taxAmount: '0.000',
      total,
      paidAmount: '0.000',
      paymentMethod: 'credit',
      status: 'pending',
      createdBy: USER_ID,
    })
    .returning()
  return sale
}

async function seedActiveGiftCard(balance = '50.000', cardNumber = 'GC-1001') {
  const [card] = await db
    .insert(schema.giftCards)
    .values({
      tenantId: TENANT_ID,
      cardNumber,
      initialBalance: balance,
      currentBalance: balance,
      status: 'active',
      createdBy: USER_ID,
    })
    .returning()
  return card
}

function paymentRequest(saleId: string, body: Record<string, unknown>, idempotencyKey?: string): NextRequest {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (idempotencyKey !== undefined) {
    headers['Idempotency-Key'] = idempotencyKey
  }
  return new NextRequest(`http://localhost/api/sales/${saleId}/payments`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
}

function redeemRequest(cardId: string, body: Record<string, unknown>, idempotencyKey?: string): NextRequest {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (idempotencyKey !== undefined) {
    headers['Idempotency-Key'] = idempotencyKey
  }
  return new NextRequest(`http://localhost/api/gift-cards/${cardId}/redeem`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
}

/**
 * The open shift of a cashier (owner decision B of 2026-12-11).
 *
 * A cash collection taken later belongs to the drawer of the collector, so
 * the collector needs an open shift of their own. The fixture opens one shift
 * on the register of the branch.
 */
async function openShiftFor(userId: string, shiftId: string) {
  // The assignment of the cashier on the register of the shift. The row
  // is written once: a test that opens a shift again keeps it.
  await db
    .insert(schema.posProfileUsers)
    .values({
      tenantId: TENANT_ID,
      posProfileId: POS_PROFILE_ID,
      userId,
      isDefault: true,
    })
    .onConflictDoNothing()

  await db.insert(schema.posOpeningEntries).values({
    id: shiftId,
    tenantId: TENANT_ID,
    branchId: BRANCH_ID,
    entryNumber: shiftId === SHIFT_ID ? 'OPEN-000001' : 'OPEN-000002',
    posProfileId: POS_PROFILE_ID,
    userId,
    warehouseId: WAREHOUSE_ID,
    status: 'open',
    openingTime: new Date('2026-12-01T08:00:00Z'),
  })
}

describe('POST /api/sales/[id]/payments and POST /api/gift-cards/[id]/redeem idempotency (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await db.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Pay GC Store',
      slug: 'pay-gc-store',
      email: 'store@example.com',
      currency: 'KWD',
      businessType: 'retail',
    })
    // Station 1.8: every operational row carries a branch stamp, so the
    // fixture seeds the default hierarchy of the company first.
    await db.insert(schema.activities).values({
      id: BRANCH_ID,
      tenantId: TENANT_ID,
      name: 'retail',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })
    await db.insert(schema.branches).values({
      id: BRANCH_ID,
      tenantId: TENANT_ID,
      activityId: BRANCH_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })


    await db.insert(schema.users).values({
      id: USER_ID,
      tenantId: TENANT_ID,
      email: 'cashier@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Cashier',
      role: 'owner',
    })

    await db.insert(schema.accounts).values({
      id: ACCOUNT_ONLY_ID,
      email: 'account-only@example.com',
      passwordHash: 'hash',
      fullName: 'Account Only User',
      phone: '+96500001111',
    })

    await db.insert(schema.accountTenants).values({
      accountId: ACCOUNT_ONLY_ID,
      tenantId: TENANT_ID,
      role: 'cashier',
      isActive: true,
    })

    await db.insert(schema.warehouses).values({
      id: WAREHOUSE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
    })

    await db.insert(schema.customers).values({
      id: CUSTOMER_ID,
      tenantId: TENANT_ID,
      name: 'Walk-in Customer',
      balance: '0.000',
    })

    await db.insert(schema.posProfiles).values({
      id: POS_PROFILE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      warehouseId: WAREHOUSE_ID,
      name: 'Main POS',
      status: 'active',
      allowRateChange: true,
      allowDiscountChange: true,
      maxDiscountPercent: '100',
    })
  }, 240_000)

  beforeEach(async () => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(buildSession())
    mockRequireQuota.mockResolvedValue(null)

    await db.delete(schema.idempotencyKeys)
    await db.delete(schema.documentCounters)
    await db.delete(schema.glEntries)
    await db.delete(schema.accountingSettings)
    await db.delete(schema.chartOfAccounts)
    await db.delete(schema.fiscalYears)
    await db.delete(schema.giftCardTransactions)
    await db.delete(schema.giftCards)
    await db.delete(schema.customerCreditTransactions)
    await db.delete(schema.payments)
    await db.delete(schema.saleItems)
    await db.delete(schema.stockMovements)
    await db.delete(schema.activityLogs)
    await db.delete(schema.sales)
    // The shifts of the previous test go with it: a shift of the previous test
    // may name a user this test provisions again.
    await db.delete(schema.posOpeningEntries)
    await db.delete(schema.users).where(eq(schema.users.accountId, ACCOUNT_ONLY_ID))
    await db
      .update(schema.customers)
      .set({ balance: '0.000' })
      .where(eq(schema.customers.id, CUSTOMER_ID))

    await seedLedger()

    // The cashier opens a shift before the collection: the cash of the
    // collection belongs to the drawer of that shift (owner decision B).
    await openShiftFor(USER_ID, SHIFT_ID)
  })

  afterAll(async () => {
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  describe('POST /api/sales/[id]/payments', () => {
    it('records one payment and reduces balance once when the same key is sent twice, storing sale id in resource_id', async () => {
      const sale = await seedPendingSale('20.000')
      const body = { amount: 8, method: 'cash' }

      const first = await addSalePayment(paymentRequest(sale.id, body, KEY_1), {
        params: Promise.resolve({ id: sale.id }),
      })
      expect(first.status).toBe(200)
      expect(first.headers.get('Idempotent-Replay')).toBeNull()
      const firstJson = await first.json()
      expect(firstJson.totalPaid).toBe(8)
      expect(firstJson.balanceDue).toBe(12)

      const second = await addSalePayment(paymentRequest(sale.id, body, KEY_1), {
        params: Promise.resolve({ id: sale.id }),
      })
      expect(second.status).toBe(200)
      expect(second.headers.get('Idempotent-Replay')).toBe('true')
      expect(await second.json()).toEqual(firstJson)

      const paymentRows = await db.select().from(schema.payments).where(eq(schema.payments.saleId, sale.id))
      expect(paymentRows).toHaveLength(1)
      expect(paymentRows[0].amount).toBe('8.000')

      const [updatedSale] = await db.select().from(schema.sales).where(eq(schema.sales.id, sale.id))
      expect(updatedSale.paidAmount).toBe('8.000')
      expect(updatedSale.status).toBe('partial')

      const [keyRow] = await db.select().from(schema.idempotencyKeys).where(eq(schema.idempotencyKeys.key, KEY_1))
      expect(keyRow.scope).toBe('payment.create')
      expect(keyRow.status).toBe('done')
      expect(keyRow.resourceId).toBe(sale.id)
    })

    it('returns 422 and creates no second payment when the same key is reused with a different amount', async () => {
      const sale = await seedPendingSale('20.000')

      const first = await addSalePayment(paymentRequest(sale.id, { amount: 8, method: 'cash' }, KEY_1), {
        params: Promise.resolve({ id: sale.id }),
      })
      expect(first.status).toBe(200)

      const second = await addSalePayment(paymentRequest(sale.id, { amount: 5, method: 'cash' }, KEY_1), {
        params: Promise.resolve({ id: sale.id }),
      })
      expect(second.status).toBe(422)

      const paymentRows = await db.select().from(schema.payments).where(eq(schema.payments.saleId, sale.id))
      expect(paymentRows).toHaveLength(1)
      expect(paymentRows[0].amount).toBe('8.000')

      const [updatedSale] = await db.select().from(schema.sales).where(eq(schema.sales.id, sale.id))
      expect(updatedSale.paidAmount).toBe('8.000')
    })

    it('rolls back key and payment on missing advance account for overpayment, then succeeds on retry with the same key', async () => {
      const sale = await seedPendingSale('20.000')
      await db
        .update(schema.accountingSettings)
        .set({ defaultAdvanceReceivedAccountId: null })
        .where(eq(schema.accountingSettings.id, settingsId))

      const body = { amount: 25, method: 'cash', addOverpaymentToCredit: true }
      const failed = await addSalePayment(paymentRequest(sale.id, body, KEY_1), {
        params: Promise.resolve({ id: sale.id }),
      })
      expect(failed.status).toBe(400)
      const failedJson = (await failed.json()) as { code?: string }
      expect(failedJson.code).toBe('GL_ACCOUNTS_MISSING')

      expect(await db.select().from(schema.idempotencyKeys)).toHaveLength(0)
      expect(await db.select().from(schema.payments)).toHaveLength(0)
      expect(await db.select().from(schema.customerCreditTransactions)).toHaveLength(0)
      expect(await db.select().from(schema.glEntries)).toHaveLength(0)

      await db
        .update(schema.accountingSettings)
        .set({ defaultAdvanceReceivedAccountId: advanceAccountId })
        .where(eq(schema.accountingSettings.id, settingsId))

      const retried = await addSalePayment(paymentRequest(sale.id, body, KEY_1), {
        params: Promise.resolve({ id: sale.id }),
      })
      expect(retried.status).toBe(200)
      expect(retried.headers.get('Idempotent-Replay')).toBeNull()

      expect(await db.select().from(schema.payments)).toHaveLength(1)
      expect(await db.select().from(schema.customerCreditTransactions)).toHaveLength(1)
      const [updatedSale] = await db.select().from(schema.sales).where(eq(schema.sales.id, sale.id))
      expect(updatedSale.status).toBe('completed')
      expect(updatedSale.paidAmount).toBe('20.000')

      const [keyRow] = await db.select().from(schema.idempotencyKeys).where(eq(schema.idempotencyKeys.key, KEY_1))
      expect(keyRow.status).toBe('done')
      expect(keyRow.resourceId).toBe(sale.id)
    })

    it('writes resolved tenant users.id in payment actor fields (receivedBy and createdBy) when session id is an account id (K7)', async () => {
      const sale = await seedPendingSale('10.000')
      await db
        .update(schema.customers)
        .set({ balance: '10.000' })
        .where(eq(schema.customers.id, CUSTOMER_ID))

      mockAuthWithCompany.mockResolvedValue(
        buildSession({ id: ACCOUNT_ONLY_ID, accountId: ACCOUNT_ONLY_ID }),
      )

      // Invalid body must not provision a user before validation.
      const invalidRes = await addSalePayment(paymentRequest(sale.id, { amount: -5 }, KEY_2), {
        params: Promise.resolve({ id: sale.id }),
      })
      expect(invalidRes.status).toBe(400)
      expect(
        await db.select().from(schema.users).where(eq(schema.users.accountId, ACCOUNT_ONLY_ID)),
      ).toHaveLength(0)

      // The collector of a cash collection needs an open shift of their own
      // (owner decision B). The request below is refused for that reason, and
      // it resolves the tenant user of the account first: the shift is opened
      // for that user, so the collection that follows is taken in a drawer.
      const refused = await addSalePayment(
        paymentRequest(sale.id, { amount: 6, method: 'cash' }),
        { params: Promise.resolve({ id: sale.id }) },
      )
      expect(refused.status).toBe(400)
      expect((await refused.json()).code).toBe('OPEN_SHIFT_REQUIRED')

      const [collector] = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.accountId, ACCOUNT_ONLY_ID))
      expect(collector).toBeDefined()
      await openShiftFor(collector.id, COLLECTOR_SHIFT_ID)

      const res = await addSalePayment(
        paymentRequest(sale.id, { amount: 6, creditAmount: 4, method: 'cash' }, KEY_1),
        { params: Promise.resolve({ id: sale.id }) },
      )
      expect(res.status).toBe(200)

      const [resolvedUser] = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.accountId, ACCOUNT_ONLY_ID))
      expect(resolvedUser).toBeDefined()
      expect(resolvedUser.id).not.toBe(ACCOUNT_ONLY_ID)

      const paymentRows = await db.select().from(schema.payments).where(eq(schema.payments.saleId, sale.id))
      expect(paymentRows).toHaveLength(2)
      for (const row of paymentRows) {
        expect(row.receivedBy).toBe(resolvedUser.id)
      }

      const [creditTx] = await db.select().from(schema.customerCreditTransactions)
      expect(creditTx.createdBy).toBe(resolvedUser.id)

      const [keyRow] = await db.select().from(schema.idempotencyKeys).where(eq(schema.idempotencyKeys.key, KEY_1))
      expect(keyRow.userId).toBe(resolvedUser.id)
    })

    it('replays a committed payment even after quota is exhausted and accounting settings are removed (K6)', async () => {
      const sale = await seedPendingSale('20.000')
      const body = { amount: 10, method: 'cash' }

      const first = await addSalePayment(paymentRequest(sale.id, body, KEY_1), {
        params: Promise.resolve({ id: sale.id }),
      })
      expect(first.status).toBe(200)
      const firstJson = await first.json()

      expect(mockRequireQuota).toHaveBeenCalledWith(expect.any(String), 'essential', undefined,
        expect.objectContaining({ select: expect.any(Function) }))
      mockRequireQuota.mockResolvedValue(
        NextResponse.json({ error: 'Storage quota exceeded' }, { status: 403 }),
      )
      await db.delete(schema.accountingSettings)

      const replay = await addSalePayment(paymentRequest(sale.id, body, KEY_1), {
        params: Promise.resolve({ id: sale.id }),
      })
      expect(replay.status).toBe(200)
      expect(replay.headers.get('Idempotent-Replay')).toBe('true')
      expect(await replay.json()).toEqual(firstJson)
      expect(await db.select().from(schema.payments)).toHaveLength(1)
    })
  })

  describe('POST /api/gift-cards/[id]/redeem', () => {
    it('redeems once when the same key is sent twice and stores the transaction id in resource_id', async () => {
      const card = await seedActiveGiftCard('50.000')
      const body = { amount: 15 }

      const first = await redeemGiftCard(redeemRequest(card.id, body, KEY_1), {
        params: Promise.resolve({ id: card.id }),
      })
      expect(first.status).toBe(200)
      expect(first.headers.get('Idempotent-Replay')).toBeNull()
      const firstJson = await first.json()
      expect(firstJson.newBalance).toBe(35)

      const second = await redeemGiftCard(redeemRequest(card.id, body, KEY_1), {
        params: Promise.resolve({ id: card.id }),
      })
      expect(second.status).toBe(200)
      expect(second.headers.get('Idempotent-Replay')).toBe('true')
      expect(await second.json()).toEqual(firstJson)

      const [updatedCard] = await db.select().from(schema.giftCards).where(eq(schema.giftCards.id, card.id))
      expect(updatedCard.currentBalance).toBe('35.000')
      expect(updatedCard.status).toBe('active')

      const txRows = await db
        .select()
        .from(schema.giftCardTransactions)
        .where(eq(schema.giftCardTransactions.giftCardId, card.id))
      expect(txRows).toHaveLength(1)
      expect(txRows[0].amount).toBe('15.000')
      expect(txRows[0].balanceAfter).toBe('35.000')

      const [keyRow] = await db.select().from(schema.idempotencyKeys).where(eq(schema.idempotencyKeys.key, KEY_1))
      expect(keyRow.scope).toBe('gift-card.redeem')
      expect(keyRow.status).toBe('done')
      expect(keyRow.resourceId).toBe(txRows[0].id)
    })

    it('rolls back balance, transaction, and key on forced GL failure for standalone redeem, then posts once on retry (K10)', async () => {
      const card = await seedActiveGiftCard('50.000')
      const body = { amount: 20 }

      const glSpy = jest
        .spyOn(autoPost, 'postGiftCardRedemptionToGL')
        .mockRejectedValueOnce(new Error('Forced GL posting failure'))

      try {
        const failed = await redeemGiftCard(redeemRequest(card.id, body, KEY_1), {
          params: Promise.resolve({ id: card.id }),
        })
        expect(failed.status).toBe(500)
      } finally {
        glSpy.mockRestore()
      }

      const [unchangedCard] = await db.select().from(schema.giftCards).where(eq(schema.giftCards.id, card.id))
      expect(unchangedCard.currentBalance).toBe('50.000')
      expect(unchangedCard.status).toBe('active')
      expect(await db.select().from(schema.giftCardTransactions)).toHaveLength(0)
      expect(await db.select().from(schema.idempotencyKeys)).toHaveLength(0)
      expect(await db.select().from(schema.glEntries)).toHaveLength(0)

      const retried = await redeemGiftCard(redeemRequest(card.id, body, KEY_1), {
        params: Promise.resolve({ id: card.id }),
      })
      expect(retried.status).toBe(200)
      expect(retried.headers.get('Idempotent-Replay')).toBeNull()

      const [updatedCard] = await db.select().from(schema.giftCards).where(eq(schema.giftCards.id, card.id))
      expect(updatedCard.currentBalance).toBe('30.000')

      const txRows = await db.select().from(schema.giftCardTransactions)
      expect(txRows).toHaveLength(1)

      const glRows = await db
        .select()
        .from(schema.glEntries)
        .where(eq(schema.glEntries.voucherId, txRows[0].id))
      expect(glRows).toHaveLength(2)
      expect(glRows.every(row => row.voucherType === 'gift_card_redemption')).toBe(true)

      const [keyRow] = await db.select().from(schema.idempotencyKeys).where(eq(schema.idempotencyKeys.key, KEY_1))
      expect(keyRow.status).toBe('done')
      expect(keyRow.resourceId).toBe(txRows[0].id)
    })

    it('redeems a sale-linked gift card without creating standalone GL entries', async () => {
      const sale = await seedPendingSale('25.000')
      const card = await seedActiveGiftCard('50.000')

      // Missing gift-card liability account must not block a sale-linked redemption.
      await db
        .update(schema.accountingSettings)
        .set({ defaultGiftCardLiabilityAccountId: null })
        .where(eq(schema.accountingSettings.id, settingsId))

      const res = await redeemGiftCard(redeemRequest(card.id, { amount: 12, saleId: sale.id }, KEY_1), {
        params: Promise.resolve({ id: card.id }),
      })
      expect(res.status).toBe(200)

      const [updatedCard] = await db.select().from(schema.giftCards).where(eq(schema.giftCards.id, card.id))
      expect(updatedCard.currentBalance).toBe('38.000')

      const txRows = await db.select().from(schema.giftCardTransactions)
      expect(txRows).toHaveLength(1)
      expect(txRows[0].saleId).toBe(sale.id)
      expect(txRows[0].amount).toBe('12.000')

      expect(
        await db
          .select()
          .from(schema.glEntries)
          .where(eq(schema.glEntries.voucherType, 'gift_card_redemption')),
      ).toHaveLength(0)

      // Restore for cleanliness across assertions if extended later.
      await db
        .update(schema.accountingSettings)
        .set({ defaultGiftCardLiabilityAccountId: giftCardAccountId })
        .where(eq(schema.accountingSettings.id, settingsId))
    })

    it('returns 401 when redeeming without a session', async () => {
      const card = await seedActiveGiftCard('50.000')
      mockAuthWithCompany.mockResolvedValueOnce(null)

      const res = await redeemGiftCard(redeemRequest(card.id, { amount: 10 }, KEY_1), {
        params: Promise.resolve({ id: card.id }),
      })
      expect(res.status).toBe(401)
      expect(await db.select().from(schema.giftCardTransactions)).toHaveLength(0)
    })
  })
})
