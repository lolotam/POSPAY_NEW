/** @jest-environment node */

/**
 * Station 4.5, heavy review round 1: the money paths of a return that the
 * suites did not pin (P1-3, P1-4, P1-5 and P1-6 of
 * docs/pospay/specs/salon-4-5-plan.md, sections 1.6 and 1.8).
 *
 * Everything runs through the real POST /api/sales: an original with a
 * performer, the return that claws its commission back, the guard against a
 * work order that already carries a legacy commission, two lines of one
 * request against the same earn, and the replay of a return.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType

type QueryConfig = string | { text: string; values?: unknown[]; rowMode?: 'array' }

let testPool: {
  connect: () => Promise<{
    query: (queryOrText: QueryConfig, values?: unknown[]) => Promise<unknown>
    release: () => void
  }>
  query: (queryOrText: QueryConfig, values?: unknown[]) => Promise<unknown>
}

function getTestPool() {
  if (!testPool) throw new Error('PGlite testPool is not initialized yet')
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

jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))

jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))

jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { POST as createSale } from '@/app/api/sales/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111114901'
const ACT_SALON = 'aaaa1111-1111-4111-8111-111111114901'
const BRANCH_SALON = 'bbbb1111-1111-4111-8111-111111114901'
const WH_SALON = 'cccc1111-1111-4111-8111-111111114901'
const USER_OWNER = 'dddd1111-1111-4111-8111-111111114901'
const USER_STYLIST = 'dddd2222-2222-4222-8222-111111114902'
const CUSTOMER_ID = 'eeee1111-1111-4111-8111-111111114901'
const SERVICE_ITEM_ID = 'ffff1111-1111-4111-8111-111111114901'
const PLAN_ID = '9999aaaa-1111-4111-8111-111111114901'
const VERSION_ID = '9999bbbb-1111-4111-8111-111111114902'
const WORK_ORDER_ID = '7777aaaa-1111-4111-8111-111111114901'

// Owner decision A of 2026-12-11: a sale that takes cash needs the open shift
// of the cashier.
const POS_PROFILE_SALON = 'aaaa3333-3333-4333-8333-111111114901'
const SHIFT_SALON = 'aaaa4444-4444-4444-8444-111111114901'

/** 333 basis points of 0.300 is 0.00999, which rounds once to 0.010. */
function planBody() {
  return {
    base: { enabled: true, calc: { kind: 'PCT' as const, bps: 333 } },
    tiers: { enabled: false as const },
    package_sale: { enabled: false as const },
    commissionableLines: 'services' as const,
  }
}

function actAsOwner() {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: USER_OWNER,
      accountId: null,
      email: 'owner@clawback.test',
      name: 'Owner',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'salon-45-clawback',
      tenantName: 'Salon 4.5 clawback',
      businessType: 'salon',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(USER_OWNER)
}

function makeRequest(body: unknown, headers?: Record<string, string>): NextRequest {
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

function originalPayload(overrides: Record<string, unknown> = {}) {
  return {
    customerId: CUSTOMER_ID,
    warehouseId: WH_SALON,
    cartItems: [
      {
        itemId: SERVICE_ITEM_ID,
        name: 'Blowout',
        quantity: 0.300,
        unitPrice: 1,
        discount: 0,
        performers: [{ userId: USER_STYLIST, shareBps: 10000 }],
      },
    ],
    paymentMethod: 'cash',
    subtotal: 0.3,
    discount: 0,
    tax: 0,
    total: 0.3,
    amountPaid: 0.3,
    ...overrides,
  }
}

function returnPayload(originalSaleId: string, sourceLineId: string, lines: number, amount: number) {
  return {
    customerId: CUSTOMER_ID,
    warehouseId: WH_SALON,
    isReturn: true,
    returnAgainst: originalSaleId,
    refundAmount: amount,
    refundMethod: 'cash',
    cartItems: Array.from({ length: lines }, () => ({
      itemId: SERVICE_ITEM_ID,
      name: 'Blowout',
      quantity: -0.100,
      unitPrice: 1,
      discount: 0,
      originalSaleItemId: sourceLineId,
    })),
    paymentMethod: 'cash',
    subtotal: -amount,
    discount: 0,
    tax: 0,
    total: -amount,
    amountPaid: 0,
  }
}

async function cleanState() {
  await withoutTenant(async (tx) => {
    await tx.delete(schema.salonCommissionEntries)
    await tx.delete(schema.salonCommissionPeriods)
    await tx.delete(schema.idempotencyKeys)
    await tx.delete(schema.commissions)
    await tx.delete(schema.saleItemPerformers)
    await tx.delete(schema.saleItems)
    await tx.delete(schema.payments)
    await tx.delete(schema.refunds)
    await tx.delete(schema.customerCreditTransactions)
    await tx.delete(schema.sales)
    await tx.delete(schema.documentCounters)
    await tx.delete(schema.stockMovements)
  })
}

/**
 * The open shift of the cashier (owner decision A of 2026-12-11): the register
 * of the branch, the assignment of the cashier on it and the shift the cashier
 * works in. A sale that takes cash is taken in that shift.
 */
async function openShiftForCashier() {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.posProfiles).values({
      id: POS_PROFILE_SALON,
      tenantId: TENANT_ID,
      branchId: BRANCH_SALON,
      name: 'Salon POS',
      warehouseId: WH_SALON,
      allowRateChange: true,
      allowDiscountChange: true,
      maxDiscountPercent: '100',
    })
    await tx.insert(schema.posProfileUsers).values({
      tenantId: TENANT_ID,
      posProfileId: POS_PROFILE_SALON,
      userId: USER_OWNER,
    })
    await tx.insert(schema.posOpeningEntries).values({
      id: SHIFT_SALON,
      tenantId: TENANT_ID,
      branchId: BRANCH_SALON,
      entryNumber: 'OPEN-SALON-1',
      posProfileId: POS_PROFILE_SALON,
      userId: USER_OWNER,
      warehouseId: WH_SALON,
      status: 'open',
      openingTime: new Date('2026-01-01T00:00:00.000Z'),
    })
    // The cash the drawer of the shift holds when it opens: a cash refund is
    // refused when it is more than the cash of that drawer.
    await tx.insert(schema.posOpeningBalances).values({
      tenantId: TENANT_ID,
      openingEntryId: SHIFT_SALON,
      paymentMethod: 'cash',
      openingAmount: '100.000',
    })
  })
}

describe('station 4.5 round 1: the return paths of the salon commission (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    testPool = {
      connect: () => basePool.connect(),
      async query(queryOrText: QueryConfig, values?: unknown[]) {
        const client = await basePool.connect()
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
        name: 'Salon 4.5 clawback',
        slug: 'salon-45-clawback',
        email: 'owner@clawback.test',
        businessType: 'salon',
        currency: 'KWD',
        taxRate: '0',
        taxInclusive: false,
        timezone: 'Asia/Kuwait',
      })
      await tx.insert(schema.salonCommissionActivations).values({
        tenantId: TENANT_ID,
        epoch: 1,
        activatedAt: new Date('2026-01-01T00:00:00.000Z'),
        writerVersion: 'salon-4-5/1',
        poolZone: 'Asia/Kuwait',
      })
      await tx.insert(schema.activities).values({
        id: ACT_SALON,
        tenantId: TENANT_ID,
        name: 'Salon',
        businessType: 'salon',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.branches).values({
        id: BRANCH_SALON,
        tenantId: TENANT_ID,
        activityId: ACT_SALON,
        name: 'Salon branch',
        code: 'BR-S',
        isDefault: true,
        isActive: true,
        timezone: 'Asia/Kuwait',
      })
      await tx.insert(schema.warehouses).values({
        id: WH_SALON,
        tenantId: TENANT_ID,
        branchId: BRANCH_SALON,
        name: 'WH salon',
        code: 'WH-S',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.users).values([
        { id: USER_OWNER, tenantId: TENANT_ID, email: 'owner@claw45.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: USER_STYLIST, tenantId: TENANT_ID, email: 'stylist@claw45.test', passwordHash: 'h', fullName: 'Stylist', role: 'cashier', accessMode: 'company', isActive: true },
      ])
      await tx.insert(schema.customers).values({ id: CUSTOMER_ID, tenantId: TENANT_ID, name: 'Noura' })
      await tx.insert(schema.items).values({
        id: SERVICE_ITEM_ID,
        tenantId: TENANT_ID,
        name: 'Blowout',
        sellingPrice: '1.000',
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
        name: 'Clawback plan',
        plan: planBody(),
      })
      await tx.insert(schema.commissionPlanVersions).values({
        id: VERSION_ID,
        tenantId: TENANT_ID,
        planId: PLAN_ID,
        userId: USER_STYLIST,
        version: 1,
        effectiveFrom: '2020-01-01',
        plan: planBody(),
      })
    })

    await openShiftForCashier()
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    actAsOwner()
    await cleanState()
  })

  /** Posts the original of the fixture and returns its identity and source line. */
  async function postOriginal() {
    const sold = await createSale(makeRequest(originalPayload()))
    expect(sold.status).toBe(200)
    const { id } = (await sold.json()) as { id: string }
    const state = await withoutTenant(async (tx) => ({
      line: (await tx.select().from(schema.saleItems).where(eq(schema.saleItems.saleId, id)))[0],
      earns: await tx
        .select()
        .from(schema.salonCommissionEntries)
        .where(eq(schema.salonCommissionEntries.sourceSaleId, id)),
    }))
    expect(state.earns.map((earn) => earn.commissionAmount)).toEqual(['0.010'])
    return { originalId: id, sourceLineId: state.line.id }
  }

  function reversals() {
    return withoutTenant((tx) =>
      tx
        .select()
        .from(schema.salonCommissionEntries)
        .where(eq(schema.salonCommissionEntries.kind, 'return'))
        .orderBy(schema.salonCommissionEntries.seq),
    )
  }

  function periods() {
    return withoutTenant((tx) =>
      tx.select().from(schema.salonCommissionPeriods).where(eq(schema.salonCommissionPeriods.tenantId, TENANT_ID)),
    )
  }

  it('books the clawback of a return against a performer-bearing original line', async () => {
    const { originalId, sourceLineId } = await postOriginal()

    const ret = await createSale(makeRequest(returnPayload(originalId, sourceLineId, 1, 0.1), { 'Idempotency-Key': crypto.randomUUID() }))
    expect(ret.status).toBe(200)

    const entries = await reversals()
    expect(
      entries.map(({ kind, sourceLineId: source, quantityDelta, commissionAmount, sessionDelta }) => ({
        kind,
        sourceLineId: source,
        quantityDelta,
        commissionAmount,
        sessionDelta,
      })),
    ).toEqual([
      { kind: 'return', sourceLineId, quantityDelta: '-0.100', commissionAmount: '-0.003', sessionDelta: 0 },
    ])

    const [period] = await periods()
    expect({ amount: period.qualifyingAmount, sessions: period.sessions, seq: period.lastSeq }).toEqual({
      amount: '0.200',
      sessions: 1,
      seq: 2,
    })
  })

  it('refuses a salon invoice of a work order that already carries a legacy commission', async () => {
    await withoutTenant(async (tx) => {
      await tx.insert(schema.workOrders).values({
        id: WORK_ORDER_ID,
        tenantId: TENANT_ID,
        orderNo: 'WO-4501',
        branchId: BRANCH_SALON,
        customerId: CUSTOMER_ID,
        status: 'in_progress',
      })
      await tx.insert(schema.commissions).values({
        tenantId: TENANT_ID,
        userId: USER_STYLIST,
        workOrderId: WORK_ORDER_ID,
        amount: '0.300',
        rate: '10',
        rateType: 'percentage',
        commissionAmount: '0.030',
      })
    })

    const res = await createSale(makeRequest(originalPayload({ workOrderId: WORK_ORDER_ID })))
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: 'COMMISSION_OWNED_BY_LEGACY' })

    const state = await withoutTenant(async (tx) => ({
      sales: await tx.select().from(schema.sales),
      entries: await tx.select().from(schema.salonCommissionEntries),
    }))
    expect(state.sales).toEqual([])
    expect(state.entries).toEqual([])
  })

  it('carries the cumulative state of the first line into the second line of the same request', async () => {
    const { originalId, sourceLineId } = await postOriginal()

    const ret = await createSale(makeRequest(returnPayload(originalId, sourceLineId, 2, 0.2), { 'Idempotency-Key': crypto.randomUUID() }))
    expect(ret.status).toBe(200)

    const entries = await reversals()
    expect(entries.map((entry) => entry.commissionAmount)).toEqual(['-0.003', '-0.004'])
    expect(entries.map((entry) => entry.baseDelta)).toEqual(['-0.100', '-0.100'])
    expect(entries.reduce((total, entry) => total + Number(entry.commissionAmount), 0)).toBeCloseTo(-0.007, 6)

    const [period] = await periods()
    expect({ amount: period.qualifyingAmount, sessions: period.sessions }).toEqual({
      amount: '0.100',
      sessions: 1,
    })
  })

  it('replays a return from its key and stores the id of the return it wrote', async () => {
    const { originalId, sourceLineId } = await postOriginal()
    const key = '11111111-1111-4111-8111-111111114911'
    const payload = returnPayload(originalId, sourceLineId, 1, 0.1)

    const first = await createSale(makeRequest(payload, { 'Idempotency-Key': key }))
    expect(first.status).toBe(200)
    const firstBody = (await first.json()) as { id: string }

    const second = await createSale(makeRequest(payload, { 'Idempotency-Key': key }))
    expect(second.status).toBe(200)
    expect(second.headers.get('Idempotent-Replay')).toBe('true')
    expect(await second.json()).toEqual(firstBody)

    const [row] = await withoutTenant((tx) =>
      tx.select().from(schema.idempotencyKeys).where(eq(schema.idempotencyKeys.key, key)),
    )
    expect(row.resourceId).toBe(firstBody.id)
    expect(await reversals()).toHaveLength(1)
  })
})
