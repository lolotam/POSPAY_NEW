/** @jest-environment node */

/**
 * Station 4.5, step 5: the ordinary sale posts its earnings inside its own
 * transaction (docs/pospay/specs/salon-4-5-plan.md, sections 1.2, 1.4, 1.8 and
 * the acceptance of step 5).
 *
 * The route is the real one: the test only seeds the company and reads the
 * database afterwards, so the marks of the invoice, the earnings, the expected
 * staff and every rollback are observed where they are written.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and, eq, sql } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let failNextLedgerInsert = false

type QueryConfig = string | { text: string; values?: unknown[]; rowMode?: 'array' }

let testPool: {
  connect: () => Promise<{
    query: (queryOrText: QueryConfig, values?: unknown[]) => Promise<unknown>
    release: () => void
  }>
  query: (queryOrText: QueryConfig, values?: unknown[]) => Promise<unknown>
}

function getTestPool() {
  if (!testPool) {
    throw new Error('PGlite testPool is not initialized yet')
  }
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  adjustFileStorage: jest.fn(async () => {}),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))

jest.mock('@/lib/ai/calculation-auditor', () => ({
  auditSaleCalculation: jest.fn(),
}))

jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditSaleIntegrity: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { POST as createSale } from '@/app/api/sales/route'
import type { CommissionPlanWire } from '@/lib/commissions/engine/plan-wire'
import { __setOperationClockSourceForTests } from '@/lib/commissions/posting-rules'
import { calculateItemTaxForCurrency } from '@/lib/utils/tax-template'

const PRODUCT_ITEM_ID = 'ffff2222-2222-4222-8222-111111114702'
const OVERRIDE_ID = '9999dddd-1111-4111-8111-111111114704'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111114701'

const ACT_SALON = 'aaaa1111-1111-4111-8111-111111114701'
const ACT_RETAIL = 'aaaa2222-2222-4222-8222-111111114702'
const BRANCH_SALON = 'bbbb1111-1111-4111-8111-111111114701'
const BRANCH_RETAIL = 'bbbb2222-2222-4222-8222-111111114702'
const WH_SALON = 'cccc1111-1111-4111-8111-111111114701'
const WH_RETAIL = 'cccc2222-2222-4222-8222-111111114702'

const USER_OWNER = 'dddd1111-1111-4111-8111-111111114701'
const USER_STYLIST_A = 'dddd2222-2222-4222-8222-111111114702'
const USER_STYLIST_B = 'dddd3333-3333-4333-8333-111111114703'
const USER_NO_PLAN = 'dddd4444-4444-4444-8444-111111114704'
const USER_NO_SALARY = 'dddd5555-5555-4555-8555-111111114705'

const CUSTOMER_ID = 'eeee1111-1111-4111-8111-111111114701'
const SERVICE_ITEM_ID = 'ffff1111-1111-4111-8111-111111114701'

const PLAN_ID = '9999aaaa-1111-4111-8111-111111114701'
const VERSION_A = '9999bbbb-1111-4111-8111-111111114702'
const VERSION_B = '9999cccc-1111-4111-8111-111111114703'
const PLAN_SALARY_MULTIPLE_ID = '9999aaaa-1111-4111-8111-111111114705'
const VERSION_SALARY_MULTIPLE = '9999bbbb-1111-4111-8111-111111114705'

// Owner decision A of 2026-12-11: a sale that takes cash needs the open shift
// of the cashier, so the fixture opens one register and one shift per branch
// the suites sell in.
const POS_PROFILE_SALON = 'aaaa3333-3333-4333-8333-111111114701'
const POS_PROFILE_RETAIL = 'aaaa3333-3333-4333-8333-111111114702'
const SHIFT_SALON = 'aaaa4444-4444-4444-8444-111111114701'
const SHIFT_RETAIL = 'aaaa4444-4444-4444-8444-111111114702'

function planBody(bps: number): CommissionPlanWire {
  return {
    base: { enabled: true, calc: { kind: 'PCT', bps } },
    tiers: { enabled: false },
    package_sale: { enabled: false },
    commissionableLines: 'services',
  }
}

function salaryMultiplePlanBody(): CommissionPlanWire {
  return {
    base: { enabled: false },
    tiers: {
      enabled: true,
      mode: 'MARGINAL',
      accumulator: 'AMOUNT',
      steps: [{ from: { kind: 'SALARY_MULTIPLE', value: '1.00' }, calc: { kind: 'PCT', bps: 1000 } }],
    },
    package_sale: { enabled: false },
    commissionableLines: 'services',
  }
}

function actAsOwner(userId = USER_OWNER) {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: 'owner@salon45.test',
      name: 'Owner',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'salon-45',
      tenantName: 'Salon 4.5',
      businessType: 'salon',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

function makeRequest(url: string, body: unknown, headers?: Record<string, string>): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

function salePayload(overrides: Record<string, unknown> = {}) {
  return {
    customerId: CUSTOMER_ID,
    warehouseId: WH_SALON,
    cartItems: [
      {
        itemId: SERVICE_ITEM_ID,
        name: 'Blowout',
        quantity: 1,
        unitPrice: 10,
        discount: 0,
        performers: [{ userId: USER_STYLIST_A, shareBps: 10000 }],
      },
    ],
    paymentMethod: 'cash',
    subtotal: 10,
    discount: 0,
    tax: 0,
    total: 10,
    amountPaid: 10,
    ...overrides,
  }
}

async function cleanState() {
  await withoutTenant(async (tx) => {
    await tx.delete(schema.salonCommissionEntries)
    await tx.delete(schema.salonCommissionPeriods)
    await tx.delete(schema.idempotencyKeys)
    await tx.delete(schema.saleItemPerformers)
    await tx.delete(schema.saleItems)
    await tx.delete(schema.payments)
    await tx.delete(schema.refunds)
    await tx.delete(schema.customerCreditTransactions)
    await tx.update(schema.customers).set({ balance: '0.000' }).where(eq(schema.customers.id, CUSTOMER_ID))
    await tx.delete(schema.sales)
    await tx.delete(schema.documentCounters)
    await tx.delete(schema.stockMovements)
    // The shift of the cashier is fixture state too: every test opens the one
    // it sells in.
    await tx.delete(schema.posOpeningBalances)
    await tx.delete(schema.posOpeningEntries)
    await tx.delete(schema.posProfileUsers)
    await tx.delete(schema.posProfiles)
  })
}

async function setActivation(present: boolean) {
  await withoutTenant(async (tx) => {
    await tx.delete(schema.salonCommissionActivations)
    if (present) {
      await tx.insert(schema.salonCommissionActivations).values({
        tenantId: TENANT_ID,
        epoch: 1,
        activatedAt: new Date('2026-01-01T00:00:00.000Z'),
        writerVersion: 'salon-4-5/1',
        poolZone: 'Asia/Kuwait',
      })
    }
  })
}

/**
 * The open shift of the cashier (owner decision A of 2026-12-11): the register
 * of the branch, the assignment of the cashier on it and the shift the cashier
 * works in. A sale that takes cash is taken in that shift.
 *
 * A cashier works in one shift at a time: the route takes the open shift of the
 * cashier, so opening the shift of another branch replaces the previous one.
 */
async function openShiftForCashier(input: {
  branchId: string
  warehouseId: string
  posProfileId: string
  shiftId: string
  entryNumber: string
}) {
  await withoutTenant(async (tx) => {
    await tx.delete(schema.posOpeningBalances)
    await tx.delete(schema.posOpeningEntries)
    await tx.delete(schema.posProfileUsers)
    await tx.delete(schema.posProfiles)
    await tx.insert(schema.posProfiles).values({
      id: input.posProfileId,
      tenantId: TENANT_ID,
      branchId: input.branchId,
      name: 'Salon POS',
      warehouseId: input.warehouseId,
      allowRateChange: true,
      allowDiscountChange: true,
      maxDiscountPercent: '100',
    })
    await tx.insert(schema.posProfileUsers).values({
      tenantId: TENANT_ID,
      posProfileId: input.posProfileId,
      userId: USER_OWNER,
    })
    await tx.insert(schema.posOpeningEntries).values({
      id: input.shiftId,
      tenantId: TENANT_ID,
      branchId: input.branchId,
      entryNumber: input.entryNumber,
      posProfileId: input.posProfileId,
      userId: USER_OWNER,
      warehouseId: input.warehouseId,
      status: 'open',
      openingTime: new Date('2026-01-01T00:00:00.000Z'),
    })
    // The cash the drawer of the shift holds when it opens: a cash refund is
    // refused when it is more than the cash of that drawer.
    await tx.insert(schema.posOpeningBalances).values({
      tenantId: TENANT_ID,
      openingEntryId: input.shiftId,
      paymentMethod: 'cash',
      openingAmount: '100.000',
    })
  })
}

describe('station 4.5 step 5: POST /api/sales posts the salon commission (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)

    testPool = {
      connect: async () => {
        const client = await basePool.connect()
        return {
          release: () => client.release(),
          async query(queryOrText: QueryConfig, values?: unknown[]) {
            const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
            if (failNextLedgerInsert && /insert\s+into\s+"?salon_commission_entries"?/i.test(text)) {
              failNextLedgerInsert = false
              throw new Error('Injected ledger insert failure')
            }
            return client.query(queryOrText, values)
          },
        }
      },
      async query(queryOrText: QueryConfig, values?: unknown[]) {
        const client = await testPool.connect()
        try {
          return await client.query(queryOrText, values)
        } finally {
          client.release()
        }
      },
    }

    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({
        id: TENANT_ID,
        name: 'Salon 4.5',
        slug: 'salon-45',
        email: 'owner@salon45.test',
        businessType: 'salon',
        currency: 'KWD',
        taxRate: '0',
        taxInclusive: false,
        timezone: 'Asia/Kuwait',
      })

      await tx.insert(schema.activities).values([
        { id: ACT_SALON, tenantId: TENANT_ID, name: 'Salon', businessType: 'salon', isDefault: true, isActive: true },
        { id: ACT_RETAIL, tenantId: TENANT_ID, name: 'Retail', businessType: 'retail', isDefault: false, isActive: true },
      ])

      await tx.insert(schema.branches).values([
        { id: BRANCH_SALON, tenantId: TENANT_ID, activityId: ACT_SALON, name: 'Salon branch', code: 'BR-S', isDefault: true, isActive: true, timezone: 'Asia/Kuwait' },
        { id: BRANCH_RETAIL, tenantId: TENANT_ID, activityId: ACT_RETAIL, name: 'Retail branch', code: 'BR-R', isDefault: false, isActive: true, timezone: 'Asia/Kuwait' },
      ])

      await tx.insert(schema.warehouses).values([
        { id: WH_SALON, tenantId: TENANT_ID, branchId: BRANCH_SALON, name: 'WH salon', code: 'WH-S', isDefault: true, isActive: true },
        { id: WH_RETAIL, tenantId: TENANT_ID, branchId: BRANCH_RETAIL, name: 'WH retail', code: 'WH-R', isDefault: false, isActive: true },
      ])

      await tx.insert(schema.users).values([
        { id: USER_OWNER, tenantId: TENANT_ID, email: 'owner@s45.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: USER_STYLIST_A, tenantId: TENANT_ID, email: 'a@s45.test', passwordHash: 'h', fullName: 'Stylist A', role: 'cashier', accessMode: 'company', isActive: true },
        { id: USER_STYLIST_B, tenantId: TENANT_ID, email: 'b@s45.test', passwordHash: 'h', fullName: 'Stylist B', role: 'cashier', accessMode: 'company', isActive: true },
        { id: USER_NO_PLAN, tenantId: TENANT_ID, email: 'c@s45.test', passwordHash: 'h', fullName: 'Stylist C', role: 'cashier', accessMode: 'company', isActive: true },
      ])

      await tx.insert(schema.customers).values({ id: CUSTOMER_ID, tenantId: TENANT_ID, name: 'Noura' })

      await tx.insert(schema.items).values({
        id: SERVICE_ITEM_ID,
        tenantId: TENANT_ID,
        name: 'Blowout',
        sellingPrice: '10.000',
        costPrice: '0',
        kind: 'service',
        durationMinutes: 30,
        trackStock: false,
        trackBatches: false,
        trackSerialNumbers: false,
      })

      await tx.insert(schema.commissionPlans).values({
        id: PLAN_ID,
        tenantId: TENANT_ID,
        name: 'Salon plan',
        plan: planBody(1000),
      })

      await tx.insert(schema.commissionPlanVersions).values([
        {
          id: VERSION_A,
          tenantId: TENANT_ID,
          planId: PLAN_ID,
          userId: USER_STYLIST_A,
          version: 1,
          effectiveFrom: '2020-01-01',
          plan: planBody(1000),
        },
        {
          id: VERSION_B,
          tenantId: TENANT_ID,
          planId: PLAN_ID,
          userId: USER_STYLIST_B,
          version: 1,
          effectiveFrom: '2020-01-01',
          plan: planBody(2000),
        },
      ])
    })

  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    failNextLedgerInsert = false
    // A test that moved the clock of an operation never leaks it into the next
    // one (heavy review round 1, P2 item 3).
    __setOperationClockSourceForTests(null)
    actAsOwner()
    await cleanState()
    await setActivation(true)
    await openShiftForCashier({
      branchId: BRANCH_SALON,
      warehouseId: WH_SALON,
      posProfileId: POS_PROFILE_SALON,
      shiftId: SHIFT_SALON,
      entryNumber: 'OPEN-SALON-1',
    })
  })

  afterEach(() => {
    __setOperationClockSourceForTests(null)
  })

  it('rejects forged header tax for an exempt salon customer with 400 before checking line evidence', async () => {
    await withoutTenant((tx) =>
      tx.update(schema.customers).set({ taxExempt: true }).where(eq(schema.customers.id, CUSTOMER_ID)),
    )
    try {
      const payload = salePayload()
      const response = await createSale(makeRequest('http://localhost/api/sales', salePayload({
        cartItems: [{ ...payload.cartItems[0], taxAmount: '0.500' }],
        taxExempt: false,
        tax: '0.500',
        total: '10.500',
        amountPaid: '10.500',
      }), { 'Idempotency-Key': '11111111-1111-4111-8111-111111114819' }))

      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({
        error: 'Tax calculation mismatch. Please refresh and try again.',
        code: 'TAX_TOTAL_MISMATCH',
      })
      await withoutTenant(async (tx) => {
        expect(await tx.select().from(schema.sales)).toHaveLength(0)
        expect(await tx.select().from(schema.salonCommissionEntries)).toHaveLength(0)
      })
    } finally {
      await withoutTenant((tx) =>
        tx.update(schema.customers).set({ taxExempt: false }).where(eq(schema.customers.id, CUSTOMER_ID)),
      )
    }
  })

  it('posts repeated return lines against the exact source after the original stylist leaves', async () => {
    const sold = await createSale(makeRequest('http://localhost/api/sales', salePayload({
      cartItems: [
        { itemId: SERVICE_ITEM_ID, name: 'Blowout', quantity: 0.300, unitPrice: 1, performers: [{ userId: USER_STYLIST_A, shareBps: 10000 }] },
        { itemId: SERVICE_ITEM_ID, name: 'Blowout', quantity: 0.300, unitPrice: 2, performers: [{ userId: USER_STYLIST_B, shareBps: 10000 }] },
      ],
      subtotal: 0.9, total: 0.9, amountPaid: 0.25,
    })))
    expect(sold.status).toBe(200)
    const { id: original } = await sold.json()
    const source = await withoutTenant(async (tx) => {
      const lines = await tx.select().from(schema.saleItems).where(eq(schema.saleItems.saleId, original))
      await tx.update(schema.users).set({ isActive: false }).where(eq(schema.users.id, USER_STYLIST_A))
      return lines.find((line) => line.unitPrice === '1.000')!
    })

    try {
      const returnLine = { itemId: SERVICE_ITEM_ID, name: 'Blowout', quantity: -0.100, unitPrice: 2 }
      const payload = salePayload({
        isReturn: true, returnAgainst: original, refundAmount: 0.2, refundMethod: 'cash',
        subtotal: -0.2, total: -0.2, amountPaid: 0,
      })
      const foreign = await createSale(makeRequest('http://localhost/api/sales', {
        ...payload, cartItems: [{ ...returnLine, originalSaleItemId: USER_STYLIST_A }],
      }, { 'Idempotency-Key': crypto.randomUUID() }))
      expect(await foreign.json()).toMatchObject({ code: 'SALON_SOURCE_LINK_INVALID' })
      const missing = await createSale(makeRequest('http://localhost/api/sales', {
        ...payload, cartItems: [returnLine],
      }, { 'Idempotency-Key': crypto.randomUUID() }))
      expect(await missing.json()).toMatchObject({ code: 'SALON_SOURCE_LINK_REQUIRED' })

      const line = { ...returnLine, originalSaleItemId: source.id }
      const ret = await createSale(makeRequest('http://localhost/api/sales', {
        ...payload, cartItems: [line, line],
      }, { 'Idempotency-Key': crypto.randomUUID() }))
      const cashReturn = await ret.json()
      expect(cashReturn).toMatchObject({ total: '0.200' })
      expect(ret.status).toBe(200)

      const final = await createSale(makeRequest('http://localhost/api/sales', {
        ...payload, cartItems: [line], total: -0.1, subtotal: -0.1,
        refundAmount: 0.1, refundMethod: 'credit',
      }, { 'Idempotency-Key': crypto.randomUUID() }))
      const creditReturn = await final.json()
      expect(creditReturn).toMatchObject({ total: '0.100' })
      expect(final.status).toBe(200)

      const refunds = await withoutTenant((tx) => tx.select().from(schema.refunds)
        .where(eq(schema.refunds.originalSaleId, original)))
      expect(refunds).toEqual(expect.arrayContaining([
        expect.objectContaining({ saleId: cashReturn.id, method: 'cash', amount: '0.200' }),
        expect.objectContaining({ saleId: creditReturn.id, method: 'credit', amount: '0.050' }),
      ]))
      expect(refunds).toHaveLength(2)
      const entries = await withoutTenant((tx) => tx.select().from(schema.salonCommissionEntries)
        .where(eq(schema.salonCommissionEntries.kind, 'return')).orderBy(schema.salonCommissionEntries.seq))
      expect(entries.map(({ userId, sourceLineId, commissionAmount, sessionDelta }) =>
        ({ userId, sourceLineId, commissionAmount, sessionDelta }))).toEqual([
        { userId: USER_STYLIST_A, sourceLineId: source.id, commissionAmount: '-0.010', sessionDelta: 0 },
        { userId: USER_STYLIST_A, sourceLineId: source.id, commissionAmount: '-0.010', sessionDelta: 0 },
        { userId: USER_STYLIST_A, sourceLineId: source.id, commissionAmount: '-0.010', sessionDelta: -1 },
      ])
    } finally {
      await withoutTenant((tx) => tx.update(schema.users).set({ isActive: true }).where(eq(schema.users.id, USER_STYLIST_A)))
    }
  })

  it('stamps the invoice, marks the expected staff and posts the earning of a salon line', async () => {
    const res = await createSale(
      makeRequest('http://localhost/api/sales', salePayload(), {
        'Idempotency-Key': '11111111-1111-4111-8111-111111114801',
      }),
    )
    expect(res.status).toBe(200)
    const created = (await res.json()) as { id: string }

    const state = await withoutTenant(async (tx) => {
      const [sale] = await tx.select().from(schema.sales).where(eq(schema.sales.id, created.id))
      const lines = await tx.select().from(schema.saleItems).where(eq(schema.saleItems.saleId, created.id))
      const entries = await tx
        .select()
        .from(schema.salonCommissionEntries)
        .where(eq(schema.salonCommissionEntries.sourceSaleId, created.id))
      const periods = await tx
        .select()
        .from(schema.salonCommissionPeriods)
        .where(eq(schema.salonCommissionPeriods.tenantId, TENANT_ID))
      return { sale, lines, entries, periods }
    })

    expect(state.sale.salonPostingEpoch).toBe(1)
    expect(state.sale.salonPostingWriter).toBe('pos')
    expect(state.sale.salonCommissionOwner).toBe('salon_v1')

    expect(state.lines).toHaveLength(1)
    expect(state.lines[0].salonCommissionExpectedCount).toBe(1)
    expect(state.lines[0].salonCommissionExpectedStaff).toEqual([
      { userId: USER_STYLIST_A, shareBps: 10000 },
    ])

    expect(state.entries).toHaveLength(1)
    expect(state.entries[0].kind).toBe('earn')
    expect(state.entries[0].userId).toBe(USER_STYLIST_A)
    expect(state.entries[0].baseDelta).toBe('10.000')
    expect(state.entries[0].commissionAmount).toBe('1.000')
    expect(state.entries[0].sessionDelta).toBe(1)
    expect(state.entries[0].seq).toBe(1)
    expect(state.entries[0].ruleKind).toBe('FOLLOW_PLAN')
    expect(state.entries[0].versionId).toBe(VERSION_A)

    expect(state.periods).toHaveLength(1)
    expect(state.periods[0].qualifyingAmount).toBe('10.000')
    expect(state.periods[0].sessions).toBe(1)
    expect(state.periods[0].lastSeq).toBe(1)
  })

  it('pays two employees of one line by their own plans and expects both of them', async () => {
    const res = await createSale(
      makeRequest(
        'http://localhost/api/sales',
        salePayload({
          cartItems: [
            {
              itemId: SERVICE_ITEM_ID,
              name: 'Blowout',
              quantity: 1,
              unitPrice: 10,
              discount: 0,
              performers: [
                { userId: USER_STYLIST_A, shareBps: 5000 },
                { userId: USER_STYLIST_B, shareBps: 5000 },
              ],
            },
          ],
        }),
        { 'Idempotency-Key': '11111111-1111-4111-8111-111111114802' },
      ),
    )
    expect(res.status).toBe(200)
    const created = (await res.json()) as { id: string }

    const state = await withoutTenant(async (tx) => {
      const lines = await tx.select().from(schema.saleItems).where(eq(schema.saleItems.saleId, created.id))
      const entries = await tx
        .select()
        .from(schema.salonCommissionEntries)
        .where(eq(schema.salonCommissionEntries.sourceSaleId, created.id))
      return { lines, entries }
    })

    expect(state.lines[0].salonCommissionExpectedCount).toBe(2)
    expect(state.lines[0].salonCommissionExpectedStaff).toEqual([
      { userId: USER_STYLIST_A, shareBps: 5000 },
      { userId: USER_STYLIST_B, shareBps: 5000 },
    ])

    const byUser = new Map(state.entries.map((entry) => [entry.userId, entry]))
    expect(byUser.get(USER_STYLIST_A)?.commissionAmount).toBe('0.500')
    expect(byUser.get(USER_STYLIST_B)?.commissionAmount).toBe('1.000')
    expect(byUser.get(USER_STYLIST_A)?.baseDelta).toBe('5.000')
    expect(byUser.get(USER_STYLIST_B)?.baseDelta).toBe('5.000')
  })

  it('marks an unassigned salon line with a checked expected count of zero and posts no earning', async () => {
    const res = await createSale(
      makeRequest(
        'http://localhost/api/sales',
        salePayload({
          cartItems: [
            {
              itemId: SERVICE_ITEM_ID,
              name: 'Blowout',
              quantity: 1,
              unitPrice: 10,
              discount: 0,
            },
          ],
        }),
        { 'Idempotency-Key': '11111111-1111-4111-8111-111111114803' },
      ),
    )
    expect(res.status).toBe(200)
    const created = (await res.json()) as { id: string }

    const state = await withoutTenant(async (tx) => {
      const lines = await tx.select().from(schema.saleItems).where(eq(schema.saleItems.saleId, created.id))
      const entries = await tx
        .select()
        .from(schema.salonCommissionEntries)
        .where(eq(schema.salonCommissionEntries.sourceSaleId, created.id))
      return { lines, entries }
    })

    expect(state.lines[0].salonCommissionExpectedCount).toBe(0)
    expect(state.lines[0].salonCommissionExpectedStaff).toEqual([])
    expect(state.entries).toEqual([])
  })

  it('refuses an assigned line without an eligible version with 409 NO_PLAN and writes nothing', async () => {
    const res = await createSale(
      makeRequest(
        'http://localhost/api/sales',
        salePayload({
          cartItems: [
            {
              itemId: SERVICE_ITEM_ID,
              name: 'Blowout',
              quantity: 1,
              unitPrice: 10,
              discount: 0,
              performers: [{ userId: USER_NO_PLAN, shareBps: 10000 }],
            },
          ],
        }),
        { 'Idempotency-Key': '11111111-1111-4111-8111-111111114804' },
      ),
    )

    expect(res.status).toBe(409)
    const body = (await res.json()) as { code: string; reason: string; lineId: string; userId: string }
    expect(body.code).toBe('NO_PLAN')
    expect(body.reason).toBe('NO_PLAN')
    expect(body.userId).toBe(USER_NO_PLAN)
    expect(typeof body.lineId).toBe('string')

    const state = await withoutTenant(async (tx) => ({
      sales: await tx.select().from(schema.sales),
      lines: await tx.select().from(schema.saleItems),
      performers: await tx.select().from(schema.saleItemPerformers),
      entries: await tx.select().from(schema.salonCommissionEntries),
      keys: await tx.select().from(schema.idempotencyKeys),
      periods: await tx.select().from(schema.salonCommissionPeriods),
    }))

    expect(state.sales).toEqual([])
    expect(state.lines).toEqual([])
    expect(state.performers).toEqual([])
    expect(state.entries).toEqual([])
    expect(state.keys).toEqual([])
    expect(state.periods).toEqual([])
  })

  it('refuses a salary-multiple tier with 409 NO_SALARY and writes nothing, then posts after an explicit zero monthly salary', async () => {
    await withoutTenant(async (tx) => {
      await tx.insert(schema.users).values({
        id: USER_NO_SALARY,
        tenantId: TENANT_ID,
        email: 'nosalary@s45.test',
        passwordHash: 'h',
        fullName: 'Stylist No Salary',
        role: 'cashier',
        accessMode: 'company',
        isActive: true,
      })
      await tx.insert(schema.commissionPlans).values({
        id: PLAN_SALARY_MULTIPLE_ID,
        tenantId: TENANT_ID,
        name: 'Salary multiple plan',
        plan: salaryMultiplePlanBody(),
      })
      await tx.insert(schema.commissionPlanVersions).values({
        id: VERSION_SALARY_MULTIPLE,
        tenantId: TENANT_ID,
        planId: PLAN_SALARY_MULTIPLE_ID,
        userId: USER_NO_SALARY,
        version: 1,
        effectiveFrom: '2020-01-01',
        plan: salaryMultiplePlanBody(),
      })
    })

    let acceptedSaleId: string | null = null
    const refusalKey = '11111111-1111-4111-8111-111111114820'
    try {
      const payload = () => salePayload({
        cartItems: [
          {
            itemId: SERVICE_ITEM_ID,
            name: 'Blowout',
            quantity: 1,
            unitPrice: 10,
            discount: 0,
            performers: [{ userId: USER_NO_SALARY, shareBps: 10000 }],
          },
        ],
      })
      const readCounts = () => withoutTenant(async (tx) => ({
        sales: (await tx.select().from(schema.sales).where(eq(schema.sales.tenantId, TENANT_ID))).length,
        saleItems: (await tx.select().from(schema.saleItems).where(eq(schema.saleItems.tenantId, TENANT_ID))).length,
        payments: (await tx.select().from(schema.payments).where(eq(schema.payments.tenantId, TENANT_ID))).length,
        entries: (await tx
          .select()
          .from(schema.salonCommissionEntries)
          .where(eq(schema.salonCommissionEntries.tenantId, TENANT_ID))).length,
        periods: (await tx
          .select()
          .from(schema.salonCommissionPeriods)
          .where(eq(schema.salonCommissionPeriods.tenantId, TENANT_ID))).length,
        idempotencyKeys: await tx
          .select({
            scope: schema.idempotencyKeys.scope,
            key: schema.idempotencyKeys.key,
          })
          .from(schema.idempotencyKeys)
          .where(eq(schema.idempotencyKeys.tenantId, TENANT_ID)),
        documentCounters: await tx
          .select({
            series: schema.documentCounters.series,
            lastValue: schema.documentCounters.lastValue,
          })
          .from(schema.documentCounters)
          .where(eq(schema.documentCounters.tenantId, TENANT_ID)),
      }))

      const before = await readCounts()
      const refused = await createSale(
        makeRequest('http://localhost/api/sales', payload(), {
          'Idempotency-Key': refusalKey,
        }),
      )

      expect(refused.status).toBe(409)
      const body = (await refused.json()) as {
        error: string
        code: string
        reason: string
        lineId: string
        userId: string
      }
      expect(body).toMatchObject({
        code: 'NO_SALARY',
        reason: 'NO_SALARY',
        lineId: expect.any(String),
        userId: USER_NO_SALARY,
      })
      expect(Object.keys(body).sort()).toEqual(['code', 'error', 'lineId', 'reason', 'userId'])
      expect(body.error).not.toMatch(/\d/)

      const afterRefusal = await readCounts()
      expect(afterRefusal).toEqual(before)
      expect(afterRefusal.idempotencyKeys).toEqual([])
      expect(afterRefusal.idempotencyKeys.filter((row) => row.key === refusalKey)).toEqual([])
      expect(afterRefusal.documentCounters).toEqual(before.documentCounters)
      expect(afterRefusal).toEqual({
        sales: 0,
        saleItems: 0,
        payments: 0,
        entries: 0,
        periods: 0,
        idempotencyKeys: [],
        documentCounters: [],
      })

      await withoutTenant(async (tx) => {
        await tx.insert(schema.employeeProfiles).values({
          tenantId: TENANT_ID,
          userId: USER_NO_SALARY,
          employmentStatus: 'active',
          baseSalary: '0.000',
          salaryFrequency: 'monthly',
        })
      })

      const accepted = await createSale(
        makeRequest('http://localhost/api/sales', payload(), {
          'Idempotency-Key': refusalKey,
        }),
      )
      expect(accepted.status).toBe(200)
      acceptedSaleId = ((await accepted.json()) as { id: string }).id

      const posted = await withoutTenant(async (tx) => ({
        periods: await tx
          .select()
          .from(schema.salonCommissionPeriods)
          .where(and(
            eq(schema.salonCommissionPeriods.tenantId, TENANT_ID),
            eq(schema.salonCommissionPeriods.userId, USER_NO_SALARY),
          )),
        entries: await tx
          .select()
          .from(schema.salonCommissionEntries)
          .where(and(
            eq(schema.salonCommissionEntries.tenantId, TENANT_ID),
            eq(schema.salonCommissionEntries.userId, USER_NO_SALARY),
          )),
      }))
      expect(posted.periods).toHaveLength(1)
      expect(posted.periods[0].salaryBasis).toBe('0.000')
      expect(posted.entries).toHaveLength(1)
      expect(posted.entries[0].kind).toBe('earn')
      expect(posted.entries[0].userId).toBe(USER_NO_SALARY)
      expect(posted.entries[0].commissionAmount).toBe('1.000')
    } finally {
      await withoutTenant(async (tx) => {
        if (acceptedSaleId) {
          await tx.delete(schema.salonCommissionEntries)
            .where(eq(schema.salonCommissionEntries.sourceSaleId, acceptedSaleId))
          await tx.delete(schema.saleItemPerformers)
            .where(eq(schema.saleItemPerformers.userId, USER_NO_SALARY))
          await tx.delete(schema.saleItems).where(eq(schema.saleItems.saleId, acceptedSaleId))
          await tx.delete(schema.payments).where(eq(schema.payments.saleId, acceptedSaleId))
          await tx.delete(schema.sales).where(eq(schema.sales.id, acceptedSaleId))
        }
        await tx.delete(schema.idempotencyKeys).where(and(
          eq(schema.idempotencyKeys.tenantId, TENANT_ID),
          eq(schema.idempotencyKeys.key, refusalKey),
        ))
        await tx.delete(schema.salonCommissionEntries)
          .where(eq(schema.salonCommissionEntries.userId, USER_NO_SALARY))
        await tx.delete(schema.salonCommissionPeriods)
          .where(eq(schema.salonCommissionPeriods.userId, USER_NO_SALARY))
        await tx.delete(schema.employeeProfiles)
          .where(eq(schema.employeeProfiles.userId, USER_NO_SALARY))
        await tx.delete(schema.commissionPlanVersions)
          .where(eq(schema.commissionPlanVersions.id, VERSION_SALARY_MULTIPLE))
        await tx.delete(schema.commissionPlans)
          .where(eq(schema.commissionPlans.id, PLAN_SALARY_MULTIPLE_ID))
        await tx.delete(schema.users).where(eq(schema.users.id, USER_NO_SALARY))
      })
    }
  })

  it('fails the checkout atomically when the company has no activation record', async () => {
    await setActivation(false)

    const res = await createSale(
      makeRequest('http://localhost/api/sales', salePayload(), {
        'Idempotency-Key': '11111111-1111-4111-8111-111111114805',
      }),
    )

    expect(res.status).toBeGreaterThanOrEqual(400)

    const state = await withoutTenant(async (tx) => ({
      sales: await tx.select().from(schema.sales),
      lines: await tx.select().from(schema.saleItems),
      entries: await tx.select().from(schema.salonCommissionEntries),
      keys: await tx.select().from(schema.idempotencyKeys),
      activations: await tx.select().from(schema.salonCommissionActivations),
    }))

    // No invoice at all: neither an epoch-1 one nor a silent epoch-0 one, and
    // the checkout never creates the record it is missing.
    expect(state.sales).toEqual([])
    expect(state.lines).toEqual([])
    expect(state.entries).toEqual([])
    expect(state.keys).toEqual([])
    expect(state.activations).toEqual([])
  })

  it('rolls the invoice, its lines, its performers, its tenders, its stock and its key back when the ledger insert fails', async () => {
    failNextLedgerInsert = true

    const res = await createSale(
      makeRequest('http://localhost/api/sales', salePayload(), {
        'Idempotency-Key': '11111111-1111-4111-8111-111111114806',
      }),
    )
    expect(res.status).toBeGreaterThanOrEqual(400)

    const state = await withoutTenant(async (tx) => ({
      sales: await tx.select().from(schema.sales),
      lines: await tx.select().from(schema.saleItems),
      performers: await tx.select().from(schema.saleItemPerformers),
      payments: await tx.select().from(schema.payments),
      movements: await tx.select().from(schema.stockMovements),
      counters: await tx.select().from(schema.documentCounters),
      entries: await tx.select().from(schema.salonCommissionEntries),
      keys: await tx.select().from(schema.idempotencyKeys),
    }))

    expect(state.sales).toEqual([])
    expect(state.lines).toEqual([])
    expect(state.performers).toEqual([])
    expect(state.payments).toEqual([])
    expect(state.movements).toEqual([])
    expect(state.counters).toEqual([])
    expect(state.entries).toEqual([])
    expect(state.keys).toEqual([])
  })

  it('posts nothing for a sale of a branch that is not a salon activity', async () => {
    // The cashier sells in the retail branch here, so the open shift of the
    // cashier is the one of that branch.
    await openShiftForCashier({
      branchId: BRANCH_RETAIL,
      warehouseId: WH_RETAIL,
      posProfileId: POS_PROFILE_RETAIL,
      shiftId: SHIFT_RETAIL,
      entryNumber: 'OPEN-RETAIL-1',
    })

    const res = await createSale(
      makeRequest(
        'http://localhost/api/sales',
        salePayload({
          warehouseId: WH_RETAIL,
          cartItems: [
            {
              itemId: SERVICE_ITEM_ID,
              name: 'Blowout',
              quantity: 1,
              unitPrice: 10,
              discount: 0,
              performers: [{ userId: USER_STYLIST_A, shareBps: 10000 }],
            },
          ],
        }),
        { 'Idempotency-Key': '11111111-1111-4111-8111-111111114807' },
      ),
    )
    expect(res.status).toBe(200)
    const created = (await res.json()) as { id: string }

    const state = await withoutTenant(async (tx) => {
      const [sale] = await tx.select().from(schema.sales).where(eq(schema.sales.id, created.id))
      const lines = await tx.select().from(schema.saleItems).where(eq(schema.saleItems.saleId, created.id))
      const entries = await tx
        .select()
        .from(schema.salonCommissionEntries)
        .where(eq(schema.salonCommissionEntries.sourceSaleId, created.id))
      return { sale, lines, entries }
    })

    expect(state.sale.salonPostingEpoch).toBe(1)
    expect(state.sale.salonCommissionOwner).not.toBe('salon_v1')
    expect(state.lines[0].salonCommissionExpectedCount).toBeNull()
    expect(state.lines[0].salonCommissionExpectedStaff).toBeNull()
    expect(state.entries).toEqual([])
  })

  it('writes the instant of the operation on the creation of the sale and on its earnings', async () => {
    // Heavy review round 1, P1-8: section 1.2, item 3 uses T for every earn row
    // AND for the creation instant of the sale. The clock is sampled after the
    // rule lock, so a checkout that waited across midnight writes the instant
    // it was granted, never now() of the statement that inserted the invoice.
    const instant = '2026-12-31T21:05:00.000Z'
    __setOperationClockSourceForTests(async () => instant)

    const res = await createSale(
      makeRequest('http://localhost/api/sales', salePayload(), {
        'Idempotency-Key': '11111111-1111-4111-8111-111111114811',
      }),
    )
    expect(res.status).toBe(200)
    const created = (await res.json()) as { id: string }

    const facts = await withoutTenant(async (tx) => {
      const sale = await tx.execute(sql`
        SELECT created_at = (${instant}::timestamptz AT TIME ZONE 'UTC') AS same
        FROM sales WHERE id = ${created.id}
      `)
      const entries = await tx.execute(sql`
        SELECT posted_at = ${instant}::timestamptz AS same, business_date::text AS business_date
        FROM salon_commission_entries WHERE source_sale_id = ${created.id}
      `)
      return { sale: sale.rows[0], entries: entries.rows }
    })

    expect(facts.sale).toEqual({ same: true })
    expect(facts.entries).toEqual([{ same: true, business_date: '2027-01-01' }])
  })

  it('refuses a product whose only rule is a standalone override with NO_PLAN', async () => {
    // Heavy review round 1, P2 item 1: a standalone override is the 4.4 rule of
    // a SERVICE. A catalog item that turned from service into product after
    // the override was written must not earn through it.
    await withoutTenant(async (tx) => {
      await tx.insert(schema.items).values({
        id: PRODUCT_ITEM_ID,
        tenantId: TENANT_ID,
        name: 'Shampoo',
        sellingPrice: '10.000',
        costPrice: '0',
        kind: 'product',
        trackStock: false,
        trackBatches: false,
        trackSerialNumbers: false,
      })
      await tx.insert(schema.commissionServiceOverrides).values({
        id: OVERRIDE_ID,
        tenantId: TENANT_ID,
        userId: USER_NO_PLAN,
        serviceId: PRODUCT_ITEM_ID,
        ruleKind: 'PCT',
        rulePctBps: 2000,
        effectiveFrom: '2020-01-01',
      })
    })

    try {
      const res = await createSale(
        makeRequest(
          'http://localhost/api/sales',
          salePayload({
            cartItems: [
              {
                itemId: PRODUCT_ITEM_ID,
                name: 'Shampoo',
                quantity: 1,
                unitPrice: 10,
                discount: 0,
                performers: [{ userId: USER_NO_PLAN, shareBps: 10000 }],
              },
            ],
          }),
          { 'Idempotency-Key': '11111111-1111-4111-8111-111111114812' },
        ),
      )

      expect(res.status).toBe(409)
      expect(await res.json()).toMatchObject({ code: 'NO_PLAN', userId: USER_NO_PLAN })

      const state = await withoutTenant(async (tx) => ({
        sales: await tx.select().from(schema.sales),
        entries: await tx.select().from(schema.salonCommissionEntries),
      }))
      expect(state.sales).toEqual([])
      expect(state.entries).toEqual([])
    } finally {
      await withoutTenant(async (tx) => {
        await tx.delete(schema.commissionServiceOverrides).where(eq(schema.commissionServiceOverrides.id, OVERRIDE_ID))
        await tx.delete(schema.items).where(eq(schema.items.id, PRODUCT_ITEM_ID))
      })
    }
  })

  it('posts a line whose template lists an exclusive tax before an inclusive one, and still refuses a contradicting breakdown', async () => {
    // Codex P1: the facts keep the order of the template, while the screen
    // computes its breakdown with the inclusive components first. A valid sale
    // must not fail because of the position of a component.
    const TEMPLATE_ID = '9999eeee-1111-4111-8111-111111114705'

    const template = await withoutTenant(async (tx) => {
      await tx.insert(schema.taxTemplates).values({
        id: TEMPLATE_ID,
        tenantId: TENANT_ID,
        name: 'Mixed order',
        isActive: true,
      })
      const rows = await tx
        .insert(schema.taxTemplateItems)
        .values([
          { tenantId: TENANT_ID, taxTemplateId: TEMPLATE_ID, taxName: 'Municipal', rate: '5.00', accountId: null, includedInPrice: false },
          { tenantId: TENANT_ID, taxTemplateId: TEMPLATE_ID, taxName: 'VAT', rate: '10.00', accountId: null, includedInPrice: true },
        ])
        .returning()
      await tx.update(schema.items).set({ taxTemplateId: TEMPLATE_ID }).where(eq(schema.items.id, SERVICE_ITEM_ID))

      // What the screen reads from the API: every component with its stable id.
      return {
        id: TEMPLATE_ID,
        name: 'Mixed order',
        items: rows.map((row) => ({
          taxComponentId: row.id,
          taxName: row.taxName,
          rate: Number(row.rate),
          accountId: row.accountId,
          includedInPrice: row.includedInPrice,
        })),
      }
    })

    try {
      // What the screen computes: the inclusive component first.
      const client = calculateItemTaxForCurrency('110.000', 'KWD', template, false)
      expect(client.breakdown.map((component) => component.taxName)).toEqual(['VAT', 'Municipal'])

      const res = await createSale(
        makeRequest(
          'http://localhost/api/sales',
          salePayload({
            cartItems: [
              {
                itemId: SERVICE_ITEM_ID,
                name: 'Blowout',
                quantity: 1,
                unitPrice: 110,
                discount: 0,
                taxTemplateId: TEMPLATE_ID,
                taxAmount: client.totalTax,
                taxBreakdown: client.breakdown,
                performers: [{ userId: USER_STYLIST_A, shareBps: 10000 }],
              },
            ],
            subtotal: 110,
            tax: client.totalTax,
            taxBreakdown: client.breakdown,
            total: 115,
            amountPaid: 115,
          }),
          { 'Idempotency-Key': '11111111-1111-4111-8111-111111114813' },
        ),
      )
      expect(res.status).toBe(200)
      const created = (await res.json()) as { id: string }

      const posted = await withoutTenant(async (tx) => ({
        entries: await tx
          .select()
          .from(schema.salonCommissionEntries)
          .where(eq(schema.salonCommissionEntries.sourceSaleId, created.id)),
      }))
      expect(posted.entries).toHaveLength(1)
      expect(posted.entries[0].baseDelta).toBe('100.000')
      expect(posted.entries[0].commissionAmount).toBe('10.000')

      // The same two components, with the amounts of the two swapped: the
      // identities match and the amounts do not, so the checkout is refused
      // and nothing of it is written.
      const forged = [
        { ...client.breakdown[0], amount: client.breakdown[1].amount },
        { ...client.breakdown[1], amount: client.breakdown[0].amount },
      ]
      const bad = await createSale(
        makeRequest(
          'http://localhost/api/sales',
          salePayload({
            cartItems: [
              {
                itemId: SERVICE_ITEM_ID,
                name: 'Blowout',
                quantity: 1,
                unitPrice: 110,
                discount: 0,
                taxTemplateId: TEMPLATE_ID,
                taxAmount: client.totalTax,
                taxBreakdown: forged,
                performers: [{ userId: USER_STYLIST_A, shareBps: 10000 }],
              },
            ],
            subtotal: 110,
            tax: client.totalTax,
            taxBreakdown: forged,
            // The exclusive component now carries 10.000, so the payable total is 120.000.
            total: 120,
            amountPaid: 120,
          }),
          { 'Idempotency-Key': '11111111-1111-4111-8111-111111114814' },
        ),
      )

      expect(bad.status).toBe(409)
      expect(await bad.json()).toMatchObject({ code: 'COMMISSION_BASIS_TAX_CONTRADICTION' })

      const state = await withoutTenant(async (tx) => ({
        sales: await tx.select().from(schema.sales),
        entries: await tx.select().from(schema.salonCommissionEntries),
      }))
      expect(state.sales).toHaveLength(1)
      expect(state.entries).toHaveLength(1)
    } finally {
      await withoutTenant(async (tx) => {
        await tx.update(schema.items).set({ taxTemplateId: null }).where(eq(schema.items.id, SERVICE_ITEM_ID))
        await tx.delete(schema.taxTemplateItems).where(eq(schema.taxTemplateItems.taxTemplateId, TEMPLATE_ID))
        await tx.delete(schema.taxTemplates).where(eq(schema.taxTemplates.id, TEMPLATE_ID))
      })
    }
  })

  it('posts a line whose template lists two components under one tax name, keyed by their stable id', async () => {
    // PM decision: a component is keyed by the id of its row in
    // tax_template_items; the name, the rate and the order are the fallback of
    // a legacy row that carries no id. tax_template_items carries no unique
    // taxName, so two components may share a name.
    const TEMPLATE_ID = '9999ffff-1111-4111-8111-111111114706'

    const template = await withoutTenant(async (tx) => {
      await tx.insert(schema.taxTemplates).values({
        id: TEMPLATE_ID,
        tenantId: TENANT_ID,
        name: 'Two VAT',
        isActive: true,
      })
      const rows = await tx
        .insert(schema.taxTemplateItems)
        .values([
          { tenantId: TENANT_ID, taxTemplateId: TEMPLATE_ID, taxName: 'VAT', rate: '10.00', accountId: null, includedInPrice: true },
          { tenantId: TENANT_ID, taxTemplateId: TEMPLATE_ID, taxName: 'VAT', rate: '5.00', accountId: null, includedInPrice: false },
        ])
        .returning()
      await tx.update(schema.items).set({ taxTemplateId: TEMPLATE_ID }).where(eq(schema.items.id, SERVICE_ITEM_ID))

      // What the screen reads from the API: every component with its stable id.
      return {
        id: TEMPLATE_ID,
        name: 'Two VAT',
        items: rows.map((row) => ({
          taxComponentId: row.id,
          taxName: row.taxName,
          rate: Number(row.rate),
          accountId: row.accountId,
          includedInPrice: row.includedInPrice,
        })),
      }
    })

    /** The id a component carries, read without the type of the module. */
    const idOf = (component: unknown): string | null =>
      (component as { taxComponentId?: string | null }).taxComponentId ?? null

    try {
      // What the screen computes: the inclusive component 10.000 and the
      // exclusive one 5.000, both under the name VAT.
      const client = calculateItemTaxForCurrency('110.000', 'KWD', template, false)
      expect(client.breakdown.map((component) => component.taxName)).toEqual(['VAT', 'VAT'])
      expect(client.breakdown.map((component) => component.amount)).toEqual([10, 5])
      expect(client.breakdown.map((component) => idOf(component))).toEqual([
        template.items[0].taxComponentId,
        template.items[1].taxComponentId,
      ])

      const res = await createSale(
        makeRequest(
          'http://localhost/api/sales',
          salePayload({
            cartItems: [
              {
                itemId: SERVICE_ITEM_ID,
                name: 'Blowout',
                quantity: 1,
                unitPrice: 110,
                discount: 0,
                taxTemplateId: TEMPLATE_ID,
                taxAmount: client.totalTax,
                taxBreakdown: client.breakdown,
                performers: [{ userId: USER_STYLIST_A, shareBps: 10000 }],
              },
            ],
            subtotal: 110,
            tax: client.totalTax,
            taxBreakdown: client.breakdown,
            total: 115,
            amountPaid: 115,
          }),
          { 'Idempotency-Key': '11111111-1111-4111-8111-111111114815' },
        ),
      )
      expect(res.status).toBe(200)
      const created = (await res.json()) as { id: string }

      const posted = await withoutTenant(async (tx) => ({
        entries: await tx
          .select()
          .from(schema.salonCommissionEntries)
          .where(eq(schema.salonCommissionEntries.sourceSaleId, created.id)),
        lines: await tx.select().from(schema.saleItems).where(eq(schema.saleItems.saleId, created.id)),
      }))
      expect(posted.entries).toHaveLength(1)
      expect(posted.entries[0].baseDelta).toBe('100.000')
      expect(posted.entries[0].commissionAmount).toBe('10.000')
      // The breakdown the server stored keeps the id of every component.
      const stored = (posted.lines[0].taxBreakdown ?? []) as Array<{ taxComponentId?: string | null }>
      expect(stored.map((component) => idOf(component))).toEqual([
        template.items[0].taxComponentId,
        template.items[1].taxComponentId,
      ])

      // A legacy screen sends the same components without their id: the name,
      // the rate, the inclusion flag and the order still match them.
      const legacy = client.breakdown.map((component) => ({
        taxName: component.taxName,
        rate: component.rate,
        amount: component.amount,
        accountId: component.accountId,
        includedInPrice: component.includedInPrice,
      }))
      const legacyRes = await createSale(
        makeRequest(
          'http://localhost/api/sales',
          salePayload({
            cartItems: [
              {
                itemId: SERVICE_ITEM_ID,
                name: 'Blowout',
                quantity: 1,
                unitPrice: 110,
                discount: 0,
                taxTemplateId: TEMPLATE_ID,
                taxAmount: client.totalTax,
                taxBreakdown: legacy,
                performers: [{ userId: USER_STYLIST_A, shareBps: 10000 }],
              },
            ],
            subtotal: 110,
            tax: client.totalTax,
            taxBreakdown: legacy,
            total: 115,
            amountPaid: 115,
          }),
          { 'Idempotency-Key': '11111111-1111-4111-8111-111111114817' },
        ),
      )
      expect(legacyRes.status).toBe(200)

      // The same two components, with the amounts of the two swapped: the
      // components still match and the amounts do not, so the checkout is
      // refused and nothing of it is written.
      const forged = [
        { ...client.breakdown[0], amount: client.breakdown[1].amount },
        { ...client.breakdown[1], amount: client.breakdown[0].amount },
      ]
      const bad = await createSale(
        makeRequest(
          'http://localhost/api/sales',
          salePayload({
            cartItems: [
              {
                itemId: SERVICE_ITEM_ID,
                name: 'Blowout',
                quantity: 1,
                unitPrice: 110,
                discount: 0,
                taxTemplateId: TEMPLATE_ID,
                taxAmount: client.totalTax,
                taxBreakdown: forged,
                performers: [{ userId: USER_STYLIST_A, shareBps: 10000 }],
              },
            ],
            subtotal: 110,
            tax: client.totalTax,
            taxBreakdown: forged,
            // The exclusive component now carries 10.000, so the payable total is 120.000.
            total: 120,
            amountPaid: 120,
          }),
          { 'Idempotency-Key': '11111111-1111-4111-8111-111111114816' },
        ),
      )

      expect(bad.status).toBe(409)
      expect(await bad.json()).toMatchObject({ code: 'COMMISSION_BASIS_TAX_CONTRADICTION' })

      const state = await withoutTenant(async (tx) => ({
        sales: await tx.select().from(schema.sales),
        entries: await tx.select().from(schema.salonCommissionEntries),
      }))
      // The honest sale and the legacy one posted; the contradicting one wrote nothing.
      expect(state.sales).toHaveLength(2)
      expect(state.entries).toHaveLength(2)
    } finally {
      await withoutTenant(async (tx) => {
        await tx.update(schema.items).set({ taxTemplateId: null }).where(eq(schema.items.id, SERVICE_ITEM_ID))
        await tx.delete(schema.taxTemplateItems).where(eq(schema.taxTemplateItems.taxTemplateId, TEMPLATE_ID))
        await tx.delete(schema.taxTemplates).where(eq(schema.taxTemplates.id, TEMPLATE_ID))
      })
    }
  })

  it('IV07-RULE: A-P08.1 refuses 9999 and 10001 bps and an inactive second performer without partial writes', async () => {
    const snapshot = async () => {
      const state: Record<string, unknown[]> = {}
      for (const table of ['sales', 'sale_items', 'sale_item_performers', 'payments', 'gl_entries', 'chart_of_accounts',
        'customers', 'customer_credit_transactions', 'stock_movements', 'warehouse_stock', 'document_counters',
        'idempotency_keys', 'salon_commission_entries', 'salon_commission_periods', 'commission_payouts', 'salon_statement_lines']) {
        state[table] = (await pglite.query(`SELECT to_jsonb(t)::text FROM ${table} t WHERE tenant_id=$1 ORDER BY 1`, [TENANT_ID])).rows
      }
      return state
    }
    const refuse = async (second: number, reason: 'SUM' | 'NOT_ALLOWED') => {
      const before = await snapshot()
      const response = await createSale(makeRequest('http://localhost/api/sales', salePayload({
        cartItems: [{ ...salePayload().cartItems[0], performers: [
          { userId: USER_STYLIST_A, shareBps: 5000 }, { userId: USER_STYLIST_B, shareBps: second },
        ] }],
      }), { 'Idempotency-Key': `11111111-1111-4111-8111-11111111${second}` }))
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ code: 'PERFORMERS_INVALID', line: 1, reason })
      expect(await snapshot()).toEqual(before)
    }
    await refuse(4999, 'SUM')
    await refuse(5001, 'SUM')
    const active = (value: boolean) => pglite.query('UPDATE users SET is_active=$3 WHERE tenant_id=$1 AND id=$2 RETURNING id',
      [TENANT_ID, USER_STYLIST_B, value])
    try {
      expect((await active(false)).rows).toEqual([{ id: USER_STYLIST_B }])
      await refuse(5000, 'NOT_ALLOWED')
    } finally {
      await active(true)
    }
  })

  it('IV07-RULE: A-P08.1 stores the UUID remainder and service override priority at equal and different plan starts', async () => {
    const { POST: prepare } = jest.requireActual<typeof import('@/app/api/salon-statements/route')>('@/app/api/salon-statements/route')
    const { GET: detail } = jest.requireActual<typeof import('@/app/api/salon-statements/[id]/route')>('@/app/api/salon-statements/[id]/route')
    const overrideA = 'aaaaaaaa-1111-4111-8111-111111114702'
    const overrideB = 'bbbbbbbb-1111-4111-8111-111111114701'
    await pglite.query(`INSERT INTO commission_service_overrides
      (tenant_id, user_id, service_id, id, rule_kind, rule_pct_bps, effective_from, created_at) VALUES
      ($1,$2,$4,$5,'PCT',5000,'2020-01-01','2024-01-01 10:00:00+00'),
      ($1,$2,$4,'aaaaaaaa-1111-4111-8111-111111114701','PCT',300,'2022-01-01','2024-01-01 10:00:00+00'),
      ($1,$3,$4,$6,'PCT',3000,'2019-01-01','2024-01-01 10:00:00.000002+00'),
      ($1,$3,$4,'bbbbbbbb-1111-4111-8111-111111114702','PCT',700,'2022-01-01','2024-01-01 10:00:00.000001+00')`,
    [TENANT_ID, USER_STYLIST_A, USER_STYLIST_B, SERVICE_ITEM_ID, overrideA, overrideB])
    const response = await createSale(makeRequest('http://localhost/api/sales', salePayload({
      subtotal: 10.001, total: 10.001, amountPaid: 10.001,
      cartItems: [{ ...salePayload().cartItems[0], unitPrice: 10.001, performers: [
        { userId: USER_STYLIST_B, shareBps: 7500 }, { userId: USER_STYLIST_A, shareBps: 2500 },
      ] }],
    }), { 'Idempotency-Key': '11111111-1111-4111-8111-111111117501' }))
    expect(response.status).toBe(200)
    const { id } = await response.json() as { id: string }
    const lines = (await pglite.query<{ id: string }>(`SELECT id, sale_id, item_id, total FROM sale_items WHERE tenant_id=$1`,
      [TENANT_ID])).rows
    expect(lines).toEqual([{ id: expect.any(String), sale_id: id, item_id: SERVICE_ITEM_ID, total: '10.001' }])
    const lineId = lines[0].id
    expect((await pglite.query('SELECT sale_id, method, amount FROM payments WHERE tenant_id=$1', [TENANT_ID])).rows)
      .toEqual([{ sale_id: id, method: 'cash', amount: '10.001' }])
    const journal = (await pglite.query<{ id: string; month: string }>(`SELECT id, kind, event_sale_id, event_line_id,
      source_sale_id, source_line_id, item_id, user_id, share_bps, base_delta, commission_amount, currency,
      version_id, override_id, rule_kind, to_char(statement_month,'YYYY-MM') AS month
      FROM salon_commission_entries WHERE tenant_id=$1 ORDER BY user_id`, [TENANT_ID])).rows
    const expected = [
      { user_id: USER_STYLIST_A, share_bps: 2500, version_id: VERSION_A, override_id: overrideA,
        base_delta: '2.501', commission_amount: '1.251' },
      { user_id: USER_STYLIST_B, share_bps: 7500, version_id: VERSION_B, override_id: overrideB,
        base_delta: '7.500', commission_amount: '2.250' },
    ]
    expect(journal).toEqual(expected.map(row => ({ ...row, id: expect.any(String), kind: 'earn', rule_kind: 'PCT',
      currency: 'KWD', item_id: SERVICE_ITEM_ID, event_sale_id: id, source_sale_id: id, event_line_id: lineId,
      source_line_id: lineId, month: expect.stringMatching(/^\d{4}-\d{2}$/) })))
    for (const [index, row] of expected.entries()) {
      const { month, id: eventId } = journal[index]
      const draft = await prepare(makeRequest('http://localhost/api/salon-statements', {
        userId: row.user_id, month, currency: 'KWD',
      }))
      expect(draft.status).toBe(201)
      const { id: statementId } = await draft.json() as { id: string }
      const statement = await detail(new NextRequest(`http://localhost/api/salon-statements/${statementId}`),
        { params: Promise.resolve({ id: statementId }) })
      expect(statement.status).toBe(200)
      expect(await statement.json()).toMatchObject({ employee: { id: row.user_id }, month, currency: 'KWD',
        eventCount: 1, totals: { gross: row.commission_amount, due: row.commission_amount },
        events: { items: [{ id: eventId, sourceSaleId: id, sourceLineId: lineId, shareBps: row.share_bps,
          commissionAmount: row.commission_amount }] } })
    }
  })
})
