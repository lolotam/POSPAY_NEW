/** @jest-environment node */

/**
 * Station 4.5, step 7: the first salon sale of a company created after the
 * fence (docs/pospay/specs/salon-4-5-plan.md, section 2.4, item 4, and the
 * activation fixtures of section 3).
 *
 * Both creation paths are exercised: the first-company flow of
 * POST /api/account/companies and activateCompanyFromPending, the latter in its
 * own transaction and in the transaction of its caller. The company changes its
 * timezone between its creation and its first sale, and the sale is posted at
 * an instant at which the two zones label the month differently: the pool month
 * has to come from the zone that was fixed at creation.
 */

import { randomUUID } from 'node:crypto'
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

jest.mock('@/lib/auth/account-auth', () => ({
  accountAuth: jest.fn(),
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

jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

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

import { accountAuth } from '@/lib/auth/account-auth'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { __setOperationClockSourceForTests } from '@/lib/commissions/posting-rules'
import { POST as createCompany } from '@/app/api/account/companies/route'
import { POST as createSale } from '@/app/api/sales/route'
import { activateCompanyFromPending } from '@/lib/billing/activate-company'
import type { CommissionPlanWire } from '@/lib/commissions/engine/plan-wire'

const mockAccountAuth = accountAuth as jest.Mock
const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const PASSWORD_HASH = '$2b$10$placeholderhashforseedonly0000000000000000000000'

/**
 * The instant of the first sale: Kuwait still reads December 31, Dubai already
 * reads January 1, so the two calendars label the month differently.
 */
const FIRST_SALE_INSTANT = '2026-12-31T20:30:00.000Z'
const CREATION_ZONE = 'Asia/Kuwait'
const NEW_ZONE = 'Asia/Dubai'

let accountSeq = 0

function planBody(bps: number): CommissionPlanWire {
  return {
    base: { enabled: true, calc: { kind: 'PCT', bps } },
    tiers: { enabled: false },
    package_sale: { enabled: false },
    commissionableLines: 'services',
  }
}

function makeRequest(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function seedAccount() {
  accountSeq += 1
  const id = `aaaaaaaa-0000-4000-8000-${String(accountSeq).padStart(12, '0')}`
  const [account] = await withoutTenant(async (tx) =>
    tx
      .insert(schema.accounts)
      .values({
        id,
        email: `owner-${accountSeq}@example.com`,
        passwordHash: PASSWORD_HASH,
        fullName: `Owner ${accountSeq}`,
        phone: `+9655000${String(accountSeq).padStart(4, '0')}`,
      })
      .returning(),
  )
  mockAccountAuth.mockResolvedValue({ user: { accountId: account.id, email: account.email } })
  return account
}

function buildCompanyPayload(slug: string) {
  return {
    name: `Company ${slug}`,
    slug,
    businessType: 'salon',
    country: 'KW',
    dateFormat: 'YYYY-MM-DD',
    timeFormat: '12h',
  }
}

function actAs(userId: string, tenantId: string) {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: 'owner@first-sale.test',
      name: 'Owner',
      role: 'owner',
      tenantId,
      tenantSlug: 'first-sale',
      tenantName: 'First sale',
      businessType: 'salon',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

/**
 * Makes a freshly created company able to sell a salon service: a warehouse of
 * its default branch, a stylist with an eligible version, a service and a
 * customer.
 */
async function makeCompanySellable(tenantId: string) {
  const [branch] = await withoutTenant((tx) =>
    tx.select().from(schema.branches).where(eq(schema.branches.tenantId, tenantId)),
  )
  const ids = {
    warehouseId: randomUUID(),
    userId: randomUUID(),
    customerId: randomUUID(),
    itemId: randomUUID(),
    planId: randomUUID(),
    versionId: randomUUID(),
    posProfileId: randomUUID(),
    shiftId: randomUUID(),
  }
  const suffix = ids.userId.slice(0, 8)

  await withoutTenant(async (tx) => {
    await tx.insert(schema.warehouses).values({
      id: ids.warehouseId,
      tenantId,
      branchId: branch.id,
      name: 'WH',
      code: 'WH',
      isDefault: true,
      isActive: true,
    })
    await tx.insert(schema.users).values({
      id: ids.userId,
      tenantId,
      email: `stylist-${suffix}@first-sale.test`,
      passwordHash: 'h',
      fullName: 'Stylist',
      role: 'owner',
      accessMode: 'company',
      isActive: true,
    })
    await tx.insert(schema.customers).values({ id: ids.customerId, tenantId, name: 'Noura' })
    await tx.insert(schema.items).values({
      id: ids.itemId,
      tenantId,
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
      id: ids.planId,
      tenantId,
      name: 'Salon plan',
      plan: planBody(1000),
    })
    await tx.insert(schema.commissionPlanVersions).values({
      id: ids.versionId,
      tenantId,
      planId: ids.planId,
      userId: ids.userId,
      version: 1,
      effectiveFrom: '2020-01-01',
      plan: planBody(1000),
    })
    // Owner decision A of 2026-12-11: a sale that takes cash needs the open
    // shift of the cashier, so the company gets the register of its branch and
    // the open shift the cashier sells in.
    await tx.insert(schema.posProfiles).values({
      id: ids.posProfileId,
      tenantId,
      branchId: branch.id,
      name: 'Salon POS',
      warehouseId: ids.warehouseId,
      allowRateChange: true,
      allowDiscountChange: true,
      maxDiscountPercent: '100',
    })
    await tx.insert(schema.posProfileUsers).values({
      tenantId,
      posProfileId: ids.posProfileId,
      userId: ids.userId,
    })
    await tx.insert(schema.posOpeningEntries).values({
      id: ids.shiftId,
      tenantId,
      branchId: branch.id,
      entryNumber: 'OPEN-SALON-1',
      posProfileId: ids.posProfileId,
      userId: ids.userId,
      warehouseId: ids.warehouseId,
      status: 'open',
      openingTime: new Date('2026-01-01T00:00:00.000Z'),
    })
    // The cash the drawer of the shift holds when it opens.
    await tx.insert(schema.posOpeningBalances).values({
      tenantId,
      openingEntryId: ids.shiftId,
      paymentMethod: 'cash',
      openingAmount: '100.000',
    })
  })

  return { ...ids, branchId: branch.id, branchTimezone: branch.timezone }
}

/** The first salon sale of a company, posted at the instant of the fixture. */
async function firstSale(tenantId: string, ids: Awaited<ReturnType<typeof makeCompanySellable>>) {
  actAs(ids.userId, tenantId)
  __setOperationClockSourceForTests(async () => FIRST_SALE_INSTANT)

  const res = await createSale(
    makeRequest('http://localhost/api/sales', {
      customerId: ids.customerId,
      warehouseId: ids.warehouseId,
      cartItems: [
        {
          itemId: ids.itemId,
          name: 'Blowout',
          quantity: 1,
          unitPrice: 10,
          discount: 0,
          performers: [{ userId: ids.userId, shareBps: 10000 }],
        },
      ],
      paymentMethod: 'cash',
      subtotal: 10,
      discount: 0,
      tax: 0,
      total: 10,
      amountPaid: 10,
    }),
  )
  expect(res.status).toBe(200)
  return ((await res.json()) as { id: string }).id
}

/** Everything the first sale of a company has to leave behind. */
async function readFirstSale(tenantId: string, saleId: string) {
  return withoutTenant(async (tx) => {
    const [sale] = await tx.select().from(schema.sales).where(eq(schema.sales.id, saleId))
    const activations = await tx
      .select()
      .from(schema.salonCommissionActivations)
      .where(eq(schema.salonCommissionActivations.tenantId, tenantId))
    const entries = await tx
      .select()
      .from(schema.salonCommissionEntries)
      .where(eq(schema.salonCommissionEntries.sourceSaleId, saleId))
    const periods = await tx
      .select()
      .from(schema.salonCommissionPeriods)
      .where(eq(schema.salonCommissionPeriods.tenantId, tenantId))
    return { sale, activations, entries, periods }
  })
}

/** The company changes its timezone after its record was fixed. */
async function changeTenantTimezone(tenantId: string, zone: string) {
  await withoutTenant((tx) =>
    tx.update(schema.tenants).set({ timezone: zone }).where(eq(schema.tenants.id, tenantId)),
  )
}

describe('station 4.5 step 7: the first salon sale of a company created after the fence (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)

    testPool = {
      connect: async () => {
        const client = await basePool.connect()
        return {
          release: () => client.release(),
          query: (queryOrText: QueryConfig, values?: unknown[]) => client.query(queryOrText, values),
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
    process.env.DATABASE_APP_ROLE = 'app_user'
    await withoutTenant(async (tx) => {
      await tx.execute(`TRUNCATE TABLE tenants, accounts CASCADE`)
    })
  })

  afterEach(() => {
    __setOperationClockSourceForTests(null)
  })

  it('posts the first salon sale of a company created by the first-company route on the calendar fixed at creation', async () => {
    await seedAccount()
    const created = await createCompany(
      makeRequest('http://localhost/api/account/companies', buildCompanyPayload('first-route')),
    )
    expect(created.status).toBe(201)
    const tenantId = ((await created.json()) as { id: string }).id

    const ids = await makeCompanySellable(tenantId)
    expect(ids.branchTimezone).toBeNull()

    // The company changes its timezone after its record was fixed.
    await changeTenantTimezone(tenantId, NEW_ZONE)

    const saleId = await firstSale(tenantId, ids)
    const state = await readFirstSale(tenantId, saleId)

    expect(state.activations).toHaveLength(1)
    expect(state.activations[0].epoch).toBe(1)
    expect(state.activations[0].writerVersion).toBe('salon-4-5/1')
    expect(state.activations[0].poolZone).toBe(CREATION_ZONE)

    expect(state.sale.salonPostingEpoch).toBe(1)
    expect(state.sale.salonCommissionOwner).toBe('salon_v1')

    expect(state.entries).toHaveLength(1)
    const [earn] = state.entries
    expect(earn.poolZone).toBe(CREATION_ZONE)
    expect(earn.postingZone).toBe(NEW_ZONE)
    expect(earn.sourceTierMonth).toBe('2026-12-01')
    expect(earn.businessDate).toBe('2027-01-01')
    expect(earn.statementMonth).toBe('2027-01-01')
    expect(earn.commissionAmount).toBe('1.000')

    // The first month opens at zero: the line was priced from nothing.
    expect(state.periods).toHaveLength(1)
    expect(state.periods[0].qualifyingAmount).toBe('10.000')
    expect(state.periods[0].sessions).toBe(1)
    expect(state.periods[0].lastSeq).toBe(1)
    expect((earn.pricingSnapshot as { startingQualifyingMinor: string }).startingQualifyingMinor).toBe('0')
    expect((earn.pricingSnapshot as { startingSessions: string }).startingSessions).toBe('0')
  })

  it('posts the first salon sale of a company activated from a pending request on the calendar fixed at creation', async () => {
    const account = await seedAccount()

    const firstRes = await createCompany(
      makeRequest('http://localhost/api/account/companies', buildCompanyPayload('first-for-pending')),
    )
    expect(firstRes.status).toBe(201)

    const pendingRes = await createCompany(
      makeRequest('http://localhost/api/account/companies', buildCompanyPayload('pending-first-sale')),
    )
    expect(pendingRes.status).toBe(201)
    const pendingId = ((await pendingRes.json()) as { id: string }).id

    const pendingRow = await withoutTenant((tx) =>
      tx.query.pendingCompanies.findFirst({ where: eq(schema.pendingCompanies.id, pendingId) }),
    )

    const activated = await activateCompanyFromPending({
      id: pendingRow!.id,
      accountId: account.id,
      name: pendingRow!.name,
      slug: pendingRow!.slug,
      email: pendingRow!.email,
      phone: pendingRow!.phone,
      address: pendingRow!.address,
      businessType: pendingRow!.businessType,
      country: pendingRow!.country,
      dateFormat: pendingRow!.dateFormat,
      timeFormat: pendingRow!.timeFormat,
      expiresAt: pendingRow!.expiresAt,
    })

    const ids = await makeCompanySellable(activated.tenantId)
    await changeTenantTimezone(activated.tenantId, NEW_ZONE)

    const saleId = await firstSale(activated.tenantId, ids)
    const state = await readFirstSale(activated.tenantId, saleId)

    expect(state.activations).toHaveLength(1)
    expect(state.activations[0].poolZone).toBe(CREATION_ZONE)
    expect(state.entries).toHaveLength(1)
    expect(state.entries[0].poolZone).toBe(CREATION_ZONE)
    expect(state.entries[0].sourceTierMonth).toBe('2026-12-01')
    expect(state.entries[0].businessDate).toBe('2027-01-01')
    expect(state.periods).toHaveLength(1)
  })

  it('posts the first salon sale of a company activated inside the transaction of its caller', async () => {
    const account = await seedAccount()

    await createCompany(
      makeRequest('http://localhost/api/account/companies', buildCompanyPayload('first-for-caller')),
    )
    const pendingRes = await createCompany(
      makeRequest('http://localhost/api/account/companies', buildCompanyPayload('caller-first-sale')),
    )
    const pendingId = ((await pendingRes.json()) as { id: string }).id
    const pendingRow = await withoutTenant((tx) =>
      tx.query.pendingCompanies.findFirst({ where: eq(schema.pendingCompanies.id, pendingId) }),
    )

    const tenantId = await withoutTenant(async (tx) => {
      const activated = await activateCompanyFromPending(
        {
          id: pendingRow!.id,
          accountId: account.id,
          name: pendingRow!.name,
          slug: pendingRow!.slug,
          email: pendingRow!.email,
          phone: pendingRow!.phone,
          address: pendingRow!.address,
          businessType: pendingRow!.businessType,
          country: pendingRow!.country,
          dateFormat: pendingRow!.dateFormat,
          timeFormat: pendingRow!.timeFormat,
          expiresAt: pendingRow!.expiresAt,
        },
        undefined,
        12,
        tx as unknown as Parameters<typeof activateCompanyFromPending>[3],
      )
      return activated.tenantId
    })

    const ids = await makeCompanySellable(tenantId)
    await changeTenantTimezone(tenantId, NEW_ZONE)

    const saleId = await firstSale(tenantId, ids)
    const state = await readFirstSale(tenantId, saleId)

    expect(state.activations).toHaveLength(1)
    expect(state.activations[0].poolZone).toBe(CREATION_ZONE)
    expect(state.entries).toHaveLength(1)
    expect(state.entries[0].poolZone).toBe(CREATION_ZONE)
    expect(state.entries[0].sourceTierMonth).toBe('2026-12-01')
  })
})
