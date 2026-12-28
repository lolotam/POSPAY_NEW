/** @jest-environment node */
import { sql as historicalSql } from 'drizzle-orm'

/**
 * Station 4.5, heavy review round 1, finding P0-2: the cutover of section
 * 2.4, item 3 of docs/pospay/specs/salon-4-5-plan.md.
 *
 * Migration 0158 provisions one activation record with a fixed pool zone for
 * every committed company and enables the live classifier of the invoice in
 * the same transaction, so a company that existed before the deployment can
 * make a salon sale right after it. The test seeds two companies first, applies
 * 0158 over them, and drives the real POST /api/sales afterwards.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import {
  applyJournaledMigration,
  applyPendingMigrations,
  createMigratedPglite,
  pgliteAsPool,
} from '@/lib/db/test-support/replay-migrations'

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

const TENANT_ID = '11111111-1111-4111-8111-111111114801'
const OTHER_TENANT_ID = '11111111-1111-4111-8111-111111114802'
const ACT_SALON = 'aaaa1111-1111-4111-8111-111111114801'
const BRANCH_SALON = 'bbbb1111-1111-4111-8111-111111114801'
const WH_SALON = 'cccc1111-1111-4111-8111-111111114801'
const USER_OWNER = 'dddd1111-1111-4111-8111-111111114801'
const USER_STYLIST = 'dddd2222-2222-4222-8222-111111114802'
const CUSTOMER_ID = 'eeee1111-1111-4111-8111-111111114801'
const SERVICE_ITEM_ID = 'ffff1111-1111-4111-8111-111111114801'
const PLAN_ID = '9999aaaa-1111-4111-8111-111111114801'
const VERSION_ID = '9999bbbb-1111-4111-8111-111111114802'

// Owner decision A of 2026-12-11: a sale that takes cash needs the open shift
// of the cashier.
const POS_PROFILE_SALON = 'aaaa3333-3333-4333-8333-111111114801'
const SHIFT_SALON = 'aaaa4444-4444-4444-8444-111111114801'

function planBody() {
  return {
    base: { enabled: true, calc: { kind: 'PCT' as const, bps: 1000 } },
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
      email: 'owner@cutover.test',
      name: 'Owner',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'salon-45-cutover',
      tenantName: 'Salon 4.5 cutover',
      businessType: 'salon',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(USER_OWNER)
}

function makeRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function salePayload() {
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
        performers: [{ userId: USER_STYLIST, shareBps: 10000 }],
      },
    ],
    paymentMethod: 'cash',
    subtotal: 10,
    discount: 0,
    tax: 0,
    total: 10,
    amountPaid: 10,
  }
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

describe('station 4.5 round 1: the cutover of migration 0158 (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    // The companies exist BEFORE migration 0158 is applied: they are the
    // committed tenant set the cutover has to enumerate.
    pglite = await createMigratedPglite({ until: '0156_accounts_phone_optional' })
    // The fixture is written with the schema of the repository, which carries the
    // version of the sessions (0167): the column has to exist before the first
    // insert of a person, whatever the fence of the cutover is.
    await applyJournaledMigration(pglite, '0167_users_session_version')
    // The same holds for the kitchen output of the branches and the print mark (0168).
    await applyJournaledMigration(pglite, '0168_branch_kitchen_output')
    // The item fixture uses the current schema, which carries the whole-quantity
    // flag added by 0183 (units of measure); add only that column here.
    await pglite.exec('ALTER TABLE items ADD COLUMN IF NOT EXISTS requires_whole_quantity boolean DEFAULT false NOT NULL')
    // The pool answers the seeding of the companies below, so it is built
    // before the first statement of the fixture and not after the migration.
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

    await withoutTenant(async (tx) => {
      // Insert only columns present at the 0157 boundary.
      await tx.execute(historicalSql`
        INSERT INTO tenants (id, name, slug, email, business_type, currency, tax_rate, tax_inclusive, timezone)
        VALUES (${TENANT_ID}, 'Salon 4.5 cutover', 'salon-45-cutover', 'owner@cutover.test', 'salon', 'KWD', 0, false, 'Asia/Kuwait'),
               (${OTHER_TENANT_ID}, 'Retail 4.5 cutover', 'retail-45-cutover', 'owner@retail.test', 'retail', 'KWD', 0, false, 'Asia/Dubai')
      `)
      await tx.insert(schema.activities).values({
        id: ACT_SALON,
        tenantId: TENANT_ID,
        name: 'Salon',
        businessType: 'salon',
        isDefault: true,
        isActive: true,
      })
      // Insert only columns present at the 0157 boundary (plus 0168 already applied above).
      await tx.execute(historicalSql`
        INSERT INTO branches (id, tenant_id, activity_id, name, code, is_default, is_active, timezone)
        VALUES (${BRANCH_SALON}, ${TENANT_ID}, ${ACT_SALON}, 'Salon branch', 'BR-S', true, true, 'Asia/Kuwait')
      `)
      await tx.insert(schema.warehouses).values({
        id: WH_SALON,
        tenantId: TENANT_ID,
        branchId: BRANCH_SALON,
        name: 'WH salon',
        code: 'WH-S',
        isDefault: true,
        isActive: true,
      })
      // Insert only columns present at the 0157 boundary; a future users column
      // (0193 contact_phone) must never appear before its migration replays.
      await tx.execute(historicalSql`
        INSERT INTO users (id, tenant_id, email, password_hash, full_name, role, access_mode, is_active)
        VALUES (${USER_OWNER}, ${TENANT_ID}, 'owner@cut45.test', 'h', 'Owner', 'owner', 'company', true),
               (${USER_STYLIST}, ${TENANT_ID}, 'stylist@cut45.test', 'h', 'Stylist', 'cashier', 'company', true)
      `)
      // The pre-cutover table predates the archive columns introduced in 0172.
      await tx.execute(historicalSql`
        INSERT INTO customers (id, tenant_id, name) VALUES (${CUSTOMER_ID}, ${TENANT_ID}, 'Noura')
      `)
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
        name: 'Cutover plan',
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

    // Keep the pre-cutover companies and bring them through 0158 to the
    // current schema before running today's sale handler (including 0166).
    await applyPendingMigrations(pglite, '0156_accounts_phone_optional')

    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()
    actAsOwner()

    await openShiftForCashier()
  }, 300_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  it('provisions one activation record with the fixed pool zone of every committed company', async () => {
    const records = await withoutTenant((tx) => tx.select().from(schema.salonCommissionActivations))
    expect(records.map((record) => ({ tenantId: record.tenantId, epoch: record.epoch, poolZone: record.poolZone, writerVersion: record.writerVersion }))).toEqual([
      { tenantId: TENANT_ID, epoch: 1, poolZone: 'Asia/Kuwait', writerVersion: 'salon-4-5/1' },
      { tenantId: OTHER_TENANT_ID, epoch: 1, poolZone: 'Asia/Dubai', writerVersion: 'salon-4-5/1' },
    ])
  })

  it('validates the constraints 0158 adds as NOT VALID', async () => {
    const rows = await withoutTenant((tx) => tx.execute(`
      SELECT conname, convalidated FROM pg_constraint
      WHERE conname IN ('sc_plan_lines_ck', 'sc_version_lines_ck', 'sc_sale_epoch_ck', 'sc_line_expectation_ck')
      ORDER BY conname
    `))
    expect(rows.rows).toEqual([
      { conname: 'sc_line_expectation_ck', convalidated: true },
      { conname: 'sc_plan_lines_ck', convalidated: true },
      { conname: 'sc_sale_epoch_ck', convalidated: true },
      { conname: 'sc_version_lines_ck', convalidated: true },
    ])
  })

  it('lets a company that existed before the cutover post its first salon sale', async () => {
    const res = await createSale(makeRequest(salePayload()))
    expect(res.status).toBe(200)
    const created = (await res.json()) as { id: string }

    const state = await withoutTenant(async (tx) => ({
      sale: (await tx.select().from(schema.sales).where(eq(schema.sales.id, created.id)))[0],
      entries: await tx.select().from(schema.salonCommissionEntries).where(eq(schema.salonCommissionEntries.sourceSaleId, created.id)),
      periods: await tx.select().from(schema.salonCommissionPeriods).where(eq(schema.salonCommissionPeriods.tenantId, TENANT_ID)),
    }))

    expect(state.sale.salonPostingEpoch).toBe(1)
    expect(state.sale.salonPostingWriter).toBe('pos')
    expect(state.sale.salonCommissionOwner).toBe('salon_v1')
    expect(state.entries).toHaveLength(1)
    expect(state.entries[0].kind).toBe('earn')
    expect(state.entries[0].commissionAmount).toBe('1.000')
    expect(state.periods[0].qualifyingAmount).toBe('10.000')
  })
})
