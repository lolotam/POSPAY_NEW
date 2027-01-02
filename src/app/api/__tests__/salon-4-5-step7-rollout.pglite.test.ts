/** @jest-environment node */

/**
 * Station 4.5, step 7: the reconciliation of the ledger, the replay of the HTTP
 * key and the coverage that step 5 left open
 * (docs/pospay/specs/salon-4-5-plan.md, sections 1.5, 1.7, 1.8 and the
 * acceptance of step 7).
 *
 * Every test drives a real route: the sale route posts the earnings, the void
 * route reverses them, and the ledger is read back where it was written. The
 * clock of an operation is the seam of posting-rules.ts, so a test can post at
 * an instant of its own without touching a request.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq, sql } from 'drizzle-orm'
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
  broadcastAccountChange: jest.fn(),
}))

// Detached activity logging must not share the single PGlite session with ledger reads.
jest.mock('@/lib/utils/activity-log', () => ({
  ...jest.requireActual<typeof import('@/lib/utils/activity-log')>('@/lib/utils/activity-log'),
  logActivity: jest.fn(async () => {}),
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

jest.mock('@/lib/notifications/auto-trigger', () => ({
  triggerNotification: jest.fn(async () => {}),
}))

jest.mock('@/lib/utils/file-cleanup', () => ({
  deleteWorkOrderInspectionFiles: jest.fn(async () => {}),
  deleteFilesByDocument: jest.fn(async () => {}),
  releaseDocumentFiles: jest.fn(async () => []),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { __setOperationClockSourceForTests } from '@/lib/commissions/posting-rules'
import { POST as createSale } from '@/app/api/sales/route'
import { PUT as voidSale } from '@/app/api/sales/[id]/route'
import { POST as calculateCommission } from '@/app/api/commissions/calculate/route'
import { PUT as updateCommission } from '@/app/api/commissions/[id]/route'
import { POST as createPayout } from '@/app/api/commission-payouts/route'
import { postSalonCommission, SalonPostingError } from '@/lib/commissions/posting'
import type { TenantDb } from '@/lib/db/tenant-context'
import type { CommissionPlanWire } from '@/lib/commissions/engine/plan-wire'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111114711'

const ACT_SALON = 'aaaa1111-1111-4111-8111-111111114711'
const ACT_AUTO = 'aaaa2222-2222-4222-8222-111111114712'
const BRANCH_SALON = 'bbbb1111-1111-4111-8111-111111114711'
const BRANCH_AUTO = 'bbbb2222-2222-4222-8222-111111114712'
const WH_SALON = 'cccc1111-1111-4111-8111-111111114711'
const WH_AUTO = 'cccc2222-2222-4222-8222-111111114712'

const USER_OWNER = 'dddd1111-1111-4111-8111-111111114711'
const USER_STYLIST_A = 'dddd2222-2222-4222-8222-111111114712'
const USER_STYLIST_B = 'dddd3333-3333-4333-8333-111111114713'
const USER_TECH = 'dddd4444-4444-4444-8444-111111114714'

const CUSTOMER_ID = 'eeee1111-1111-4111-8111-111111114711'
const SERVICE_ITEM_ID = 'ffff1111-1111-4111-8111-111111114711'
const PART_ITEM_ID = 'ffff2222-2222-4222-8222-111111114712'

const PLAN_ID = '9999aaaa-1111-4111-8111-111111114711'
const VERSION_A = '9999bbbb-1111-4111-8111-111111114712'
const VERSION_B = '9999cccc-1111-4111-8111-111111114713'

// Owner decision A of 2026-12-11: a sale that takes cash needs the open shift
// of the cashier, so the fixture opens one register and one shift per branch
// the suite sells in.
const POS_PROFILE_SALON = 'aaaa3333-3333-4333-8333-111111114711'
const POS_PROFILE_AUTO = 'aaaa3333-3333-4333-8333-111111114712'
const SHIFT_SALON = 'aaaa4444-4444-4444-8444-111111114711'
const SHIFT_AUTO = 'aaaa4444-4444-4444-8444-111111114712'

const FY_ID = '7777aaaa-1111-4111-8111-111111114711'
const ACC_CASH = '7777bbbb-1111-4111-8111-111111114712'
const ACC_AR = '7777cccc-1111-4111-8111-111111114713'
const ACC_INCOME = '7777dddd-1111-4111-8111-111111114714'

const HOLD_ID = '6666aaaa-1111-4111-8111-111111114711'
const HOLD_ID_2 = '6666bbbb-1111-4111-8111-111111114712'

const EPOCH0_SALE = '5555aaaa-1111-4111-8111-111111114711'
const EPOCH0_LINE = '5555bbbb-1111-4111-8111-111111114712'

/** The instant of an earn of November work, and of the December reversal of it. */
const NOVEMBER = '2026-11-15T10:00:00.000Z'
const DECEMBER = '2026-12-15T10:00:00.000Z'

function planBody(bps: number): CommissionPlanWire {
  return {
    base: { enabled: true, calc: { kind: 'PCT', bps } },
    tiers: { enabled: false },
    package_sale: { enabled: false },
    commissionableLines: 'services',
  }
}

function actAsOwner(userId = USER_OWNER, businessType: 'salon' | 'auto_service' = 'salon') {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: 'owner@salon45.test',
      name: 'Owner',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'salon-45-step7',
      tenantName: 'Salon 4.5 step 7',
      businessType,
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

/**
 * The business type of the company of the test.
 *
 * The legacy engine of the commissions (the rates, the calculator, the
 * payouts) belongs to the companies that do NOT run the engine of the salon
 * (the plans and the statements), so the scenario of the auto service runs on
 * a company whose business type is the auto service. The session of the
 * request carries the business type of the company, so the switch is followed
 * by another actAs.
 */
async function setBusinessType(businessType: 'salon' | 'auto_service'): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx
      .update(schema.tenants)
      .set({ businessType })
      .where(eq(schema.tenants.id, TENANT_ID))
  })
  actAsOwner(USER_OWNER, businessType)
}

/** Pins the instant every operation of the test samples after its locks. */
function at(instant: string) {
  __setOperationClockSourceForTests(async () => instant)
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
    await tx.delete(schema.commissions)
    await tx.delete(schema.commissionPayouts)
    await tx.delete(schema.glEntries)
    await tx.delete(schema.heldSales)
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

/** A hold of the salon warehouse, with the revision the checkout has to send. */
async function seedHold(id: string): Promise<string> {
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000)
  await withoutTenant(async (tx) => {
    await tx.insert(schema.heldSales).values({
      id,
      tenantId: TENANT_ID,
      holdNumber: 'HOLD-' + id.slice(0, 4),
      warehouseId: WH_SALON,
      branchId: BRANCH_SALON,
      cartItems: [{ itemId: SERVICE_ITEM_ID, name: 'Blowout', quantity: 1, unitPrice: 10, total: 10 }],
      subtotal: '10.000',
      heldBy: USER_OWNER,
      expiresAt,
    })
  })
  // The revision is the expiry the database holds, read back the way the
  // cashier reads it.
  const [stored] = await withoutTenant((tx) =>
    tx.select().from(schema.heldSales).where(eq(schema.heldSales.id, id)),
  )
  return new Date(stored.expiresAt).toISOString()
}

interface PeriodReconciliation {
  user_id: string
  currency: string
  tier_month: string
  qualifying_amount: string
  sessions: string
  last_seq: string
  base_sum: string
  session_sum: string
  max_seq: string
  entry_count: string
}

/** Every period of the company next to the entries that belong to it. */
async function periodReconciliation(): Promise<PeriodReconciliation[]> {
  return withoutTenant(async (tx) => {
    const result = await tx.execute(sql`
      SELECT p.user_id, p.currency, p.tier_month::text AS tier_month,
             p.qualifying_amount::text AS qualifying_amount, p.sessions::text AS sessions,
             p.last_seq::text AS last_seq,
             COALESCE(SUM(e.base_delta), 0)::text AS base_sum,
             COALESCE(SUM(e.session_delta), 0)::text AS session_sum,
             COALESCE(MAX(e.seq), 0)::text AS max_seq,
             COUNT(e.id)::text AS entry_count
      FROM public.salon_commission_periods p
      LEFT JOIN public.salon_commission_entries e
        ON e.tenant_id = p.tenant_id
       AND e.user_id = p.user_id
       AND e.currency = p.currency
       AND e.progress_month = p.tier_month
      WHERE p.tenant_id = ${TENANT_ID}
      GROUP BY p.user_id, p.currency, p.tier_month, p.qualifying_amount, p.sessions, p.last_seq
      ORDER BY p.user_id, p.tier_month
    `)
    return result.rows as unknown as PeriodReconciliation[]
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
      name: 'Branch POS',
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

describe('station 4.5 step 7: reconciliation, replay and the coverage of step 5 (PGlite)', () => {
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
        name: 'Salon 4.5 step 7',
        slug: 'salon-45-step7',
        email: 'owner@salon45.test',
        businessType: 'salon',
        currency: 'KWD',
        taxRate: '0',
        taxInclusive: false,
        timezone: 'Asia/Kuwait',
      })

      await tx.insert(schema.activities).values([
        { id: ACT_SALON, tenantId: TENANT_ID, name: 'Salon', businessType: 'salon', isDefault: true, isActive: true },
        { id: ACT_AUTO, tenantId: TENANT_ID, name: 'Auto', businessType: 'auto_service', isDefault: false, isActive: true },
      ])

      await tx.insert(schema.branches).values([
        { id: BRANCH_SALON, tenantId: TENANT_ID, activityId: ACT_SALON, name: 'Dubai salon', code: 'BR-D', isDefault: true, isActive: true, timezone: 'Asia/Dubai' },
        { id: BRANCH_AUTO, tenantId: TENANT_ID, activityId: ACT_AUTO, name: 'Garage', code: 'BR-A', isDefault: false, isActive: true, timezone: 'Asia/Kuwait' },
      ])

      await tx.insert(schema.warehouses).values([
        { id: WH_SALON, tenantId: TENANT_ID, branchId: BRANCH_SALON, name: 'WH salon', code: 'WH-S', isDefault: true, isActive: true },
        { id: WH_AUTO, tenantId: TENANT_ID, branchId: BRANCH_AUTO, name: 'WH auto', code: 'WH-A', isDefault: false, isActive: true },
      ])

      await tx.insert(schema.users).values([
        { id: USER_OWNER, tenantId: TENANT_ID, email: 'owner@s45.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: USER_STYLIST_A, tenantId: TENANT_ID, email: 'a@s45.test', passwordHash: 'h', fullName: 'Stylist A', role: 'cashier', accessMode: 'company', isActive: true },
        { id: USER_STYLIST_B, tenantId: TENANT_ID, email: 'b@s45.test', passwordHash: 'h', fullName: 'Stylist B', role: 'cashier', accessMode: 'company', isActive: true },
        { id: USER_TECH, tenantId: TENANT_ID, email: 't@s45.test', passwordHash: 'h', fullName: 'Technician', role: 'cashier', accessMode: 'company', isActive: true },
      ])

      await tx.insert(schema.customers).values({ id: CUSTOMER_ID, tenantId: TENANT_ID, name: 'Noura' })

      await tx.insert(schema.items).values([
        {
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
        },
        {
          id: PART_ITEM_ID,
          tenantId: TENANT_ID,
          name: 'Oil filter',
          sellingPrice: '20.000',
          costPrice: '5.000',
          kind: 'product',
          trackStock: false,
          trackBatches: false,
          trackSerialNumbers: false,
        },
      ])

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

      // The legacy calculator of the auto service reads its own rates.
      await tx.insert(schema.commissionRates).values({
        tenantId: TENANT_ID,
        userId: USER_TECH,
        rate: '10.000',
        rateType: 'percentage',
        isActive: true,
      })

      // The ledger of the company: without it a sale posts no GL entry.
      await tx.insert(schema.fiscalYears).values({
        id: FY_ID,
        tenantId: TENANT_ID,
        name: '2020-2035',
        startDate: '2020-01-01',
        endDate: '2035-12-31',
        isClosed: false,
      })
      await tx.insert(schema.chartOfAccounts).values([
        { id: ACC_CASH, tenantId: TENANT_ID, currency: 'KWD', name: 'Cash', accountNumber: '1100', rootType: 'asset', accountType: 'cash' },
        { id: ACC_AR, tenantId: TENANT_ID, currency: 'KWD', name: 'Receivable', accountNumber: '1200', rootType: 'asset', accountType: 'receivable' },
        { id: ACC_INCOME, tenantId: TENANT_ID, currency: 'KWD', name: 'Revenue', accountNumber: '4100', rootType: 'income', accountType: 'income_account' },
      ])
      await tx.insert(schema.accountingSettings).values({
        tenantId: TENANT_ID,
        defaultCashAccountId: ACC_CASH,
        defaultReceivableAccountId: ACC_AR,
        defaultIncomeAccountId: ACC_INCOME,
        currentFiscalYearId: FY_ID,
        autoPostSales: true,
      })
    })

  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    __setOperationClockSourceForTests(null)
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    failNextLedgerInsert = false
    await setBusinessType('salon')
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

  it('reconciles every period with the base, the sessions and the sequence of its entries', async () => {
    at(NOVEMBER)

    const first = await createSale(
      makeRequest('http://localhost/api/sales', salePayload({
        cartItems: [
          { itemId: SERVICE_ITEM_ID, name: 'Blowout', quantity: 1, unitPrice: 10, discount: 0, performers: [{ userId: USER_STYLIST_A, shareBps: 10000 }] },
          { itemId: SERVICE_ITEM_ID, name: 'Colour', quantity: 2, unitPrice: 20, discount: 0, performers: [{ userId: USER_STYLIST_A, shareBps: 5000 }, { userId: USER_STYLIST_B, shareBps: 5000 }] },
        ],
        subtotal: 50, total: 50, amountPaid: 50,
      })),
    )
    expect(first.status).toBe(200)
    const original = (await first.json()) as { id: string }

    const second = await createSale(
      makeRequest('http://localhost/api/sales', salePayload({
        cartItems: [
          { itemId: SERVICE_ITEM_ID, name: 'Blowout', quantity: 3, unitPrice: 10, discount: 0, performers: [{ userId: USER_STYLIST_B, shareBps: 10000 }] },
        ],
        subtotal: 30, total: 30, amountPaid: 30,
      })),
    )
    expect(second.status).toBe(200)
    const voided = (await second.json()) as { id: string }

    const lines = await withoutTenant((tx) =>
      tx.select().from(schema.saleItems).where(eq(schema.saleItems.saleId, original.id)),
    )
    const blowout = lines.find((line) => line.itemName === 'Blowout')!
    const colour = lines.find((line) => line.itemName === 'Colour')!

    const returned = await createSale(
      makeRequest('http://localhost/api/sales', salePayload({
        isReturn: true,
        returnAgainst: original.id,
        refundAmount: 45,
        refundMethod: 'cash',
        subtotal: -45,
        total: -45,
        amountPaid: 0,
        cartItems: [
          { itemId: SERVICE_ITEM_ID, name: 'Blowout', quantity: -0.5, unitPrice: 10, originalSaleItemId: blowout.id },
          { itemId: SERVICE_ITEM_ID, name: 'Colour', quantity: -2, unitPrice: 20, originalSaleItemId: colour.id },
        ],
      }), { 'Idempotency-Key': crypto.randomUUID() }),
    )
    expect(returned.status).toBe(200)

    const voidedSale = await voidSale(
      new NextRequest('http://localhost/api/sales/' + voided.id, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ voidReason: 'Mistake' }),
      }),
      { params: Promise.resolve({ id: voided.id }) },
    )
    expect(voidedSale.status).toBe(200)

    const kinds = await withoutTenant((tx) =>
      tx.select({ kind: schema.salonCommissionEntries.kind }).from(schema.salonCommissionEntries),
    )
    expect(new Set(kinds.map((row) => row.kind))).toEqual(new Set(['earn', 'return', 'void']))

    const rows = await periodReconciliation()
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) {
      expect(row.base_sum).toBe(row.qualifying_amount)
      expect(row.session_sum).toBe(row.sessions)
      expect(row.max_seq).toBe(row.last_seq)
      expect(row.entry_count).toBe(row.last_seq)
    }
  })

  it('reconciles the signed commission by statement month in the snapshotted earning zone', async () => {
    at(NOVEMBER)
    const sold = await createSale(makeRequest('http://localhost/api/sales', salePayload()))
    expect(sold.status).toBe(200)
    const original = (await sold.json()) as { id: string }

    const [line] = await withoutTenant((tx) =>
      tx.select().from(schema.saleItems).where(eq(schema.saleItems.saleId, original.id)),
    )

    at(DECEMBER)
    const returned = await createSale(
      makeRequest('http://localhost/api/sales', salePayload({
        isReturn: true,
        returnAgainst: original.id,
        refundAmount: 5,
        refundMethod: 'cash',
        subtotal: -5,
        total: -5,
        amountPaid: 0,
        cartItems: [
          { itemId: SERVICE_ITEM_ID, name: 'Blowout', quantity: -0.5, unitPrice: 10, originalSaleItemId: line.id },
        ],
      }), { 'Idempotency-Key': crypto.randomUUID() }),
    )
    expect(returned.status).toBe(200)

    const entries = await withoutTenant((tx) =>
      tx
        .select()
        .from(schema.salonCommissionEntries)
        .where(eq(schema.salonCommissionEntries.sourceSaleId, original.id))
        .orderBy(schema.salonCommissionEntries.seq),
    )

    expect(entries).toHaveLength(2)
    const [earn, clawback] = entries
    expect(earn.kind).toBe('earn')
    expect(earn.businessDate).toBe('2026-11-15')
    expect(earn.statementMonth).toBe('2026-11-01')
    expect(earn.sourceTierMonth).toBe('2026-11-01')
    expect(earn.postingZone).toBe('Asia/Dubai')
    expect(earn.poolZone).toBe('Asia/Kuwait')

    expect(clawback.kind).toBe('return')
    expect(clawback.businessDate).toBe('2026-12-15')
    expect(clawback.statementMonth).toBe('2026-12-01')
    expect(clawback.progressMonth).toBe('2026-11-01')
    expect(clawback.postingZone).toBe('Asia/Dubai')

    // The signed commission of a statement month is the sum of its entries.
    const byStatement = new Map<string, number>()
    for (const entry of entries) {
      byStatement.set(entry.statementMonth, (byStatement.get(entry.statementMonth) ?? 0) + Number(entry.commissionAmount))
    }
    expect(byStatement.get('2026-11-01')).toBeCloseTo(Number(earn.commissionAmount), 3)
    expect(byStatement.get('2026-12-01')).toBeCloseTo(Number(clawback.commissionAmount), 3)
    expect(byStatement.get('2026-12-01')).toBeLessThan(0)

    // The database derives the two labels of a row from its own instant and zone.
    const derived = await withoutTenant(async (tx) => {
      const result = await tx.execute(sql`
        SELECT count(*)::text AS broken
        FROM public.salon_commission_entries
        WHERE tenant_id = ${TENANT_ID}
          AND (business_date <> (posted_at AT TIME ZONE posting_zone)::date
               OR statement_month <> date_trunc('month', business_date::timestamp)::date
               OR progress_month <> source_tier_month)
      `)
      return result.rows[0] as { broken: string }
    })
    expect(derived.broken).toBe('0')
  })

  it('posts the earnings of a credit invoice', async () => {
    const res = await createSale(
      makeRequest('http://localhost/api/sales', salePayload({ paymentMethod: 'credit', amountPaid: 0 })),
    )
    expect(res.status).toBe(200)
    const created = (await res.json()) as { id: string }

    const state = await withoutTenant(async (tx) => {
      const [sale] = await tx.select().from(schema.sales).where(eq(schema.sales.id, created.id))
      const entries = await tx
        .select()
        .from(schema.salonCommissionEntries)
        .where(eq(schema.salonCommissionEntries.sourceSaleId, created.id))
      return { sale, entries }
    })

    expect(state.sale.salonPostingEpoch).toBe(1)
    expect(state.sale.salonCommissionOwner).toBe('salon_v1')
    expect(state.entries).toHaveLength(1)
    expect(state.entries[0].kind).toBe('earn')
    expect(state.entries[0].baseDelta).toBe('10.000')
    expect(state.entries[0].commissionAmount).toBe('1.000')
  })

  it('posts the earnings of a partially paid invoice', async () => {
    const res = await createSale(
      makeRequest('http://localhost/api/sales', salePayload({ amountPaid: 4, total: 10, subtotal: 10 })),
    )
    expect(res.status).toBe(200)
    const created = (await res.json()) as { id: string }

    const state = await withoutTenant(async (tx) => {
      const [sale] = await tx.select().from(schema.sales).where(eq(schema.sales.id, created.id))
      const entries = await tx
        .select()
        .from(schema.salonCommissionEntries)
        .where(eq(schema.salonCommissionEntries.sourceSaleId, created.id))
      return { sale, entries }
    })

    expect(state.sale.status).toBe('partial')
    expect(state.entries).toHaveLength(1)
    expect(state.entries[0].commissionAmount).toBe('1.000')
  })

  it('keeps the GL journal entries and the consumed hold when the ledger insert fails', async () => {
    const revision = await seedHold(HOLD_ID)
    failNextLedgerInsert = true

    const failed = await createSale(
      makeRequest('http://localhost/api/sales', salePayload({ heldSaleId: HOLD_ID, heldSaleRevision: revision })),
    )
    // The injected failure of the ledger insert reaches the answer of the
    // route: a refusal of the hold would answer 409 instead.
    expect(failed.status).toBe(500)

    const state = await withoutTenant(async (tx) => ({
      sales: await tx.select().from(schema.sales),
      entries: await tx.select().from(schema.salonCommissionEntries),
      journal: await tx.select().from(schema.glEntries),
      holds: await tx.select().from(schema.heldSales),
      keys: await tx.select().from(schema.idempotencyKeys),
    }))

    expect(state.sales).toEqual([])
    expect(state.entries).toEqual([])
    expect(state.journal).toEqual([])
    expect(state.keys).toEqual([])
    expect(state.holds.map((hold) => hold.id)).toEqual([HOLD_ID])

    // The fixture does post GL entries and does consume the hold: without this
    // control the assertions above would be true of a company that never posts.
    const secondRevision = await seedHold(HOLD_ID_2)
    const control = await createSale(
      makeRequest('http://localhost/api/sales', salePayload({ heldSaleId: HOLD_ID_2, heldSaleRevision: secondRevision })),
    )
    expect(control.status).toBe(200)

    const after = await withoutTenant(async (tx) => ({
      journal: await tx.select().from(schema.glEntries),
      holds: await tx.select().from(schema.heldSales),
    }))
    expect(after.journal.length).toBeGreaterThan(0)
    // The control consumed its own hold; the hold of the failed checkout is
    // still there, exactly as it was before the failed checkout.
    expect(after.holds.map((hold) => hold.id)).toEqual([HOLD_ID])
  })

  it('creates no 4.5 reversal for the return of an invoice that predates the fence', async () => {
    await setActivation(false)
    await withoutTenant(async (tx) => {
      await tx.insert(schema.sales).values({
        id: EPOCH0_SALE,
        tenantId: TENANT_ID,
        invoiceNo: 'INV-HIST-1',
        branchId: BRANCH_SALON,
        customerId: CUSTOMER_ID,
        warehouseId: WH_SALON,
        subtotal: '10.000',
        discountAmount: '0.000',
        taxAmount: '0.000',
        total: '10.000',
        paidAmount: '10.000',
        status: 'completed',
        isReturn: false,
        createdBy: USER_OWNER,
      })
      await tx.insert(schema.saleItems).values({
        id: EPOCH0_LINE,
        tenantId: TENANT_ID,
        saleId: EPOCH0_SALE,
        itemId: SERVICE_ITEM_ID,
        itemName: 'Blowout',
        quantity: '1.000',
        unitPrice: '10.000',
        total: '10.000',
      })
      await tx.insert(schema.saleItemPerformers).values({
        tenantId: TENANT_ID,
        saleItemId: EPOCH0_LINE,
        userId: USER_STYLIST_A,
        shareBps: 10000,
      })
      await tx.insert(schema.payments).values({
        tenantId: TENANT_ID,
        saleId: EPOCH0_SALE,
        branchId: BRANCH_SALON,
        method: 'cash',
        amount: '10.000',
      })
    })
    await setActivation(true)

    const returned = await createSale(
      makeRequest('http://localhost/api/sales', salePayload({
        isReturn: true,
        returnAgainst: EPOCH0_SALE,
        refundAmount: 10,
        refundMethod: 'cash',
        subtotal: -10,
        total: -10,
        amountPaid: 0,
        cartItems: [{ itemId: SERVICE_ITEM_ID, name: 'Blowout', quantity: -1, unitPrice: 10 }],
      }), { 'Idempotency-Key': crypto.randomUUID() }),
    )
    expect(returned.status).toBe(200)

    const state = await withoutTenant(async (tx) => ({
      entries: await tx.select().from(schema.salonCommissionEntries),
      periods: await tx.select().from(schema.salonCommissionPeriods),
      returns: await tx.select().from(schema.sales).where(eq(schema.sales.isReturn, true)),
    }))

    // Older work contributes zero: no earning, no pool month, and the return of
    // it reverses nothing.
    expect(state.entries).toEqual([])
    expect(state.periods).toEqual([])
    expect(state.returns).toHaveLength(1)
    expect(state.returns[0].salonCommissionOwner).toBe('legacy')
  })

  it('keeps the calculate and pay path of the auto service unchanged', async () => {
    // The legacy engine of the commissions belongs to the companies that do
    // NOT run the engine of the salon, so the scenario of the auto service
    // runs on a company whose business type is the auto service.
    await setBusinessType('auto_service')

    // The cashier sells in the garage here, so the open shift of the cashier is
    // the one of that branch.
    await openShiftForCashier({
      branchId: BRANCH_AUTO,
      warehouseId: WH_AUTO,
      posProfileId: POS_PROFILE_AUTO,
      shiftId: SHIFT_AUTO,
      entryNumber: 'OPEN-AUTO-1',
    })

    const sold = await createSale(
      makeRequest('http://localhost/api/sales', salePayload({
        warehouseId: WH_AUTO,
        cartItems: [{ itemId: PART_ITEM_ID, name: 'Oil filter', quantity: 1, unitPrice: 20, discount: 0 }],
        subtotal: 20,
        total: 20,
        amountPaid: 20,
      })),
    )
    expect(sold.status).toBe(200)
    const sale = (await sold.json()) as { id: string }

    const calculated = await calculateCommission(
      makeRequest('http://localhost/api/commissions/calculate', { saleId: sale.id, userId: USER_TECH }),
    )
    expect(calculated.status).toBe(200)
    const body = (await calculated.json()) as { commissions: Array<{ id: string; commissionAmount: string }> }
    expect(body.commissions).toHaveLength(1)
    expect(body.commissions[0].commissionAmount).toBe('2.000')

    const approved = await updateCommission(
      makeRequest('http://localhost/api/commissions/' + body.commissions[0].id, { status: 'approved' }),
      { params: Promise.resolve({ id: body.commissions[0].id }) },
    )
    expect(approved.status).toBe(200)

    const paid = await createPayout(
      makeRequest('http://localhost/api/commission-payouts', {
        userId: USER_TECH,
        periodStart: '2020-01-01',
        periodEnd: '2035-12-31',
      }),
    )
    expect(paid.status).toBe(200)

    const state = await withoutTenant(async (tx) => {
      const [invoice] = await tx.select().from(schema.sales).where(eq(schema.sales.id, sale.id))
      const [commission] = await tx
        .select()
        .from(schema.commissions)
        .where(eq(schema.commissions.saleId, sale.id))
      const payouts = await tx.select().from(schema.commissionPayouts)
      const entries = await tx
        .select()
        .from(schema.salonCommissionEntries)
        .where(eq(schema.salonCommissionEntries.sourceSaleId, sale.id))
      return { invoice, commission, payouts, entries }
    })

    expect(state.invoice.salonCommissionOwner).toBe('legacy')
    expect(state.entries).toEqual([])
    expect(state.commission.status).toBe('approved')
    expect(state.commission.payoutId).not.toBeNull()
    expect(state.payouts).toHaveLength(1)
    expect(state.payouts[0].commissionsCount).toBe(1)
  })

  it('replays a retained key without a second invoice and without a second earning', async () => {
    const key = '11111111-1111-4111-8111-111111114801'
    const first = await createSale(
      makeRequest('http://localhost/api/sales', salePayload(), { 'Idempotency-Key': key }),
    )
    expect(first.status).toBe(200)
    const created = (await first.json()) as { id: string }

    const replay = await createSale(
      makeRequest('http://localhost/api/sales', salePayload(), { 'Idempotency-Key': key }),
    )
    expect(replay.status).toBe(200)
    expect(replay.headers.get('Idempotent-Replay')).toBe('true')
    expect(((await replay.json()) as { id: string }).id).toBe(created.id)

    const state = await withoutTenant(async (tx) => ({
      sales: await tx.select().from(schema.sales),
      entries: await tx.select().from(schema.salonCommissionEntries),
      keys: await tx.select().from(schema.idempotencyKeys),
    }))
    expect(state.sales).toHaveLength(1)
    expect(state.entries).toHaveLength(1)
    expect(state.keys).toHaveLength(1)
  })

  it('refuses the reuse of a key with another request', async () => {
    const key = '11111111-1111-4111-8111-111111114802'
    const first = await createSale(
      makeRequest('http://localhost/api/sales', salePayload(), { 'Idempotency-Key': key }),
    )
    expect(first.status).toBe(200)

    const second = await createSale(
      makeRequest(
        'http://localhost/api/sales',
        salePayload({ cartItems: [{ itemId: SERVICE_ITEM_ID, name: 'Blowout', quantity: 2, unitPrice: 10, discount: 0, performers: [{ userId: USER_STYLIST_A, shareBps: 10000 }] }], subtotal: 20, total: 20, amountPaid: 20 }),
        { 'Idempotency-Key': key },
      ),
    )
    expect(second.status).toBe(422)

    const state = await withoutTenant(async (tx) => ({
      sales: await tx.select().from(schema.sales),
      entries: await tx.select().from(schema.salonCommissionEntries),
    }))
    expect(state.sales).toHaveLength(1)
    expect(state.entries).toHaveLength(1)
  })

  it('creates two invoices for two unkeyed requests', async () => {
    const first = await createSale(makeRequest('http://localhost/api/sales', salePayload()))
    const second = await createSale(makeRequest('http://localhost/api/sales', salePayload()))
    expect(first.status).toBe(200)
    expect(second.status).toBe(200)

    const firstId = ((await first.json()) as { id: string }).id
    const secondId = ((await second.json()) as { id: string }).id
    expect(secondId).not.toBe(firstId)

    const state = await withoutTenant(async (tx) => ({
      sales: await tx.select().from(schema.sales),
      entries: await tx.select().from(schema.salonCommissionEntries),
      keys: await tx.select().from(schema.idempotencyKeys),
    }))
    expect(state.sales).toHaveLength(2)
    expect(state.entries).toHaveLength(2)
    expect(state.keys).toEqual([])
  })

  it('creates a new invoice once the key was purged', async () => {
    const key = '11111111-1111-4111-8111-111111114803'
    const first = await createSale(
      makeRequest('http://localhost/api/sales', salePayload(), { 'Idempotency-Key': key }),
    )
    expect(first.status).toBe(200)
    const firstId = ((await first.json()) as { id: string }).id

    await withoutTenant((tx) => tx.delete(schema.idempotencyKeys))

    const second = await createSale(
      makeRequest('http://localhost/api/sales', salePayload(), { 'Idempotency-Key': key }),
    )
    expect(second.status).toBe(200)
    const secondId = ((await second.json()) as { id: string }).id
    expect(secondId).not.toBe(firstId)

    const state = await withoutTenant(async (tx) => ({
      sales: await tx.select().from(schema.sales),
      entries: await tx.select().from(schema.salonCommissionEntries),
    }))
    expect(state.sales).toHaveLength(2)
    expect(state.entries).toHaveLength(2)
  })

  it('writes nothing when the same source is posted again with identical facts', async () => {
    const res = await createSale(makeRequest('http://localhost/api/sales', salePayload()))
    expect(res.status).toBe(200)
    const saleId = ((await res.json()) as { id: string }).id

    const [line] = await withoutTenant((tx) =>
      tx.select().from(schema.saleItems).where(eq(schema.saleItems.saleId, saleId)),
    )
    const [sale] = await withoutTenant((tx) =>
      tx.select().from(schema.sales).where(eq(schema.sales.id, saleId)),
    )
    const [entry] = await withoutTenant((tx) =>
      tx.select().from(schema.salonCommissionEntries).where(eq(schema.salonCommissionEntries.sourceSaleId, saleId)),
    )

    const result = await withoutTenant(async (tx) =>
      postSalonCommission(tx as unknown as TenantDb, {
        tenantId: TENANT_ID,
        saleId,
        currency: 'KWD',
        invoiceDiscount: sale.discountAmount,
        loyaltyRedeemed: '0.000',
        lines: [
          {
            lineId: line.id,
            ordinal: entry.lineOrdinal,
            gross: line.total,
            quantity: line.quantity,
            taxFacts: { kind: 'none' as const },
            clientTax: null,
          },
        ],
      }),
    )

    expect(result.kind).toBe('replayed')
    expect(result.entries).toHaveLength(1)
    expect(result.entries[0].id).toBe(entry.id)

    const state = await withoutTenant(async (tx) => ({
      entries: await tx.select().from(schema.salonCommissionEntries),
      periods: await tx.select().from(schema.salonCommissionPeriods),
    }))
    expect(state.entries).toHaveLength(1)
    expect(state.periods).toHaveLength(1)
    expect(state.periods[0].lastSeq).toBe(1)
  })

  it('refuses the same source posted again with contradictory facts', async () => {
    const res = await createSale(makeRequest('http://localhost/api/sales', salePayload()))
    expect(res.status).toBe(200)
    const saleId = ((await res.json()) as { id: string }).id

    const [line] = await withoutTenant((tx) =>
      tx.select().from(schema.saleItems).where(eq(schema.saleItems.saleId, saleId)),
    )
    const [entry] = await withoutTenant((tx) =>
      tx.select().from(schema.salonCommissionEntries).where(eq(schema.salonCommissionEntries.sourceSaleId, saleId)),
    )

    // The same sale, the same lines, and an invoice discount the first posting
    // never saw: the base of the earning would no longer be the one that was
    // written.
    const refusal = await withoutTenant(async (tx) =>
      postSalonCommission(tx as unknown as TenantDb, {
        tenantId: TENANT_ID,
        saleId,
        currency: 'KWD',
        invoiceDiscount: '1.000',
        loyaltyRedeemed: '0.000',
        lines: [
          {
            lineId: line.id,
            ordinal: entry.lineOrdinal,
            gross: line.total,
            quantity: line.quantity,
            taxFacts: { kind: 'none' as const },
            clientTax: null,
          },
        ],
      }),
    ).catch((error: unknown) => error)

    expect(refusal).toBeInstanceOf(SalonPostingError)
    expect((refusal as SalonPostingError).code).toBe('INTEGRITY')

    const state = await withoutTenant(async (tx) => ({
      entries: await tx.select().from(schema.salonCommissionEntries),
      periods: await tx.select().from(schema.salonCommissionPeriods),
    }))
    expect(state.entries).toHaveLength(1)
    expect(state.periods).toHaveLength(1)
    expect(state.periods[0].lastSeq).toBe(1)
  })
})
