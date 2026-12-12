/** @jest-environment node */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[],
  ) => Promise<unknown>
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
import { POST as createSale, GET as listSales } from '@/app/api/sales/route'
import { GET as getSaleById } from '@/app/api/sales/[id]/route'
import { POST as createHeldSale } from '@/app/api/held-sales/route'
import { GET as getHeldSale, PUT as updateHeldSale } from '@/app/api/held-sales/[id]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111114301'
const OTHER_TENANT_ID = '22222222-2222-4222-8222-222222224302'

const ACT_SALON = 'aaaa1111-1111-4111-8111-111111114301'
const ACT_OTHER = 'aaaa2222-2222-4222-8222-111111114302'
const BRANCH_A = 'bbbb1111-1111-4111-8111-111111114301'
const BRANCH_B = 'bbbb2222-2222-4222-8222-111111114302'
const WH_A = 'cccc1111-1111-4111-8111-111111114301'
const WH_B = 'cccc2222-2222-4222-8222-111111114302'

const USER_OWNER = 'dddd1111-1111-4111-8111-111111114301'
const USER_COMPANY = 'dddd2222-2222-4222-8222-111111114302'
const USER_BRANCH_GRANT = 'dddd3333-3333-4333-8333-111111114303'
const USER_ACT_GRANT = 'dddd4444-4444-4444-8444-111111114304'
const USER_OTHER_BRANCH = 'dddd5555-5555-4555-8555-111111114305'
const USER_SCOPED_EMPTY = 'dddd6666-6666-4666-8666-111111114306'
const USER_INACTIVE = 'dddd7777-7777-4777-8777-111111114307'
const USER_FOREIGN = 'dddd8888-8888-4888-8888-222222224308'

const CUSTOMER_ID = 'eeee1111-1111-4111-8111-111111114301'
// Owner decision A of 2026-12-11: the register and the shift the cashier
// works in.
const POS_PROFILE_ID = 'aaaa3333-1111-4111-8111-111111114301'
const CASHIER_SHIFT_ID = 'bbbb3333-1111-4111-8111-111111114301'
const SERVICE_ITEM_ID = 'ffff1111-1111-4111-8111-111111114301'
const GIFT_CARD_ITEM_ID = 'ffff2222-2222-4222-8222-111111114302'

function actAsOwner(tenantId = TENANT_ID, userId = USER_OWNER) {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: 'owner@salon43.test',
      name: 'Owner',
      role: 'owner',
      tenantId,
      tenantSlug: 'salon-43',
      tenantName: 'Salon 43',
      businessType: 'salon',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

function makeRequest(
  url: string,
  method: string,
  body?: unknown,
  headers?: Record<string, string>,
): NextRequest {
  return new NextRequest(url, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

function salePayload(overrides: Record<string, unknown> = {}) {
  return {
    customerId: CUSTOMER_ID,
    warehouseId: WH_A,
    cartItems: [
      {
        itemId: SERVICE_ITEM_ID,
        name: 'Blowout',
        quantity: 1,
        unitPrice: 10,
        discount: 0,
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

async function seedCleanState() {
  await withoutTenant(async (tx) => {
    // Station 4.5: the ledger of the salon commission names the lines and the
    // invoices, so it is emptied before them.
    await tx.delete(schema.salonCommissionEntries)
    await tx.delete(schema.salonCommissionPeriods)
    await tx.delete(schema.idempotencyKeys)
    await tx.delete(schema.refunds)
    await tx.delete(schema.payments)
    await tx.delete(schema.saleItemPerformers)
    await tx.delete(schema.saleItems)
    await tx.delete(schema.sales)
    await tx.delete(schema.heldSales)
    await tx.delete(schema.documentCounters)
    await tx.delete(schema.activityLogs)

    await tx
      .update(schema.users)
      .set({ isActive: true })
      .where(eq(schema.users.tenantId, TENANT_ID))
    await tx
      .update(schema.users)
      .set({ isActive: false })
      .where(eq(schema.users.id, USER_INACTIVE))
  })
}

/**
 * The open shift of the cashier (owner decision A of 2026-12-11): a sale that
 * takes cash needs an open shift of the cashier. The helper opens the
 * register of the branch and the shift the cashier works in, with the cash
 * the drawer holds when the shift opens.
 *
 * The rows are written without the tenant scope: the fixture of the suite is
 * the login role, which is the role that may write them.
 */
async function openShiftForCashier() {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.posProfiles).values({
      id: POS_PROFILE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_A,
      name: 'Main POS',
      warehouseId: WH_A,
    })
    await tx.insert(schema.posProfileUsers).values({
      tenantId: TENANT_ID,
      posProfileId: POS_PROFILE_ID,
      userId: USER_OWNER,
    })
    await tx.insert(schema.posOpeningEntries).values({
      id: CASHIER_SHIFT_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_A,
      entryNumber: 'OPEN-000001',
      posProfileId: POS_PROFILE_ID,
      userId: USER_OWNER,
      warehouseId: WH_A,
      status: 'open',
      openingTime: new Date(),
    })
    await tx.insert(schema.posOpeningBalances).values({
      tenantId: TENANT_ID,
      openingEntryId: CASHIER_SHIFT_ID,
      paymentMethod: 'cash',
      openingAmount: '100.000',
    })
  })
}

function assertPublicPerformerShape(performer: unknown) {
  expect(performer).not.toBeNull()
  expect(typeof performer).toBe('object')
  const record = performer as Record<string, unknown>
  expect(Object.keys(record).sort()).toEqual(['shareBps', 'user', 'userId'])
  expect(record.user).not.toBeNull()
  expect(typeof record.user).toBe('object')
  expect(Object.keys(record.user as Record<string, unknown>).sort()).toEqual(['fullName', 'id'])
}

function assertAllSalePerformersPublicShape(
  items: Array<{ performers: unknown[] }>,
  expectedPerformerCount?: number,
) {
  let count = 0
  for (const item of items) {
    for (const performer of item.performers) {
      assertPublicPerformerShape(performer)
      count += 1
    }
  }
  if (expectedPerformerCount !== undefined) {
    expect(count).toBe(expectedPerformerCount)
  } else {
    expect(count).toBeGreaterThan(0)
  }
}

describe('POST /api/sales and held-sales performers (station 4.3, PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    testPool = {
      ...basePool,
      async query(queryOrText, values) {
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
      await tx.insert(schema.tenants).values([
        {
          id: TENANT_ID,
          name: 'Salon 4.3',
          slug: 'salon-43',
          email: 'owner@salon43.test',
          businessType: 'salon',
          currency: 'KWD',
          timezone: 'Asia/Kuwait',
          taxRate: '0',
          taxInclusive: false,
        },
        {
          id: OTHER_TENANT_ID,
          name: 'Other Salon',
          slug: 'other-salon-43',
          email: 'other@salon43.test',
          businessType: 'salon',
          currency: 'KWD',
          timezone: 'Asia/Kuwait',
          taxRate: '0',
          taxInclusive: false,
        },
      ])

      await tx.insert(schema.activities).values([
        { id: ACT_SALON, tenantId: TENANT_ID, name: 'Salon', businessType: 'salon', isDefault: true, isActive: true },
        { id: ACT_OTHER, tenantId: TENANT_ID, name: 'Spa', businessType: 'salon', isDefault: false, isActive: true },
      ])

      await tx.insert(schema.branches).values([
        { id: BRANCH_A, tenantId: TENANT_ID, activityId: ACT_SALON, name: 'Branch A', code: 'BR-A', isDefault: true, isActive: true },
        { id: BRANCH_B, tenantId: TENANT_ID, activityId: ACT_OTHER, name: 'Branch B', code: 'BR-B', isDefault: false, isActive: true },
      ])

      await tx.insert(schema.warehouses).values([
        { id: WH_A, tenantId: TENANT_ID, branchId: BRANCH_A, name: 'WH A', code: 'WH-A', isDefault: true, isActive: true },
        { id: WH_B, tenantId: TENANT_ID, branchId: BRANCH_B, name: 'WH B', code: 'WH-B', isDefault: false, isActive: true },
      ])

      await tx.insert(schema.users).values([
        { id: USER_OWNER, tenantId: TENANT_ID, email: 'owner@s.test', passwordHash: 'h', fullName: 'Owner Stylist', role: 'owner', accessMode: 'company', isActive: true },
        { id: USER_COMPANY, tenantId: TENANT_ID, email: 'comp@s.test', passwordHash: 'h', fullName: 'Company Stylist', role: 'cashier', accessMode: 'company', isActive: true },
        { id: USER_BRANCH_GRANT, tenantId: TENANT_ID, email: 'br@s.test', passwordHash: 'h', fullName: 'Branch Stylist', role: 'cashier', accessMode: 'scoped', isActive: true },
        { id: USER_ACT_GRANT, tenantId: TENANT_ID, email: 'act@s.test', passwordHash: 'h', fullName: 'Activity Stylist', role: 'cashier', accessMode: 'scoped', isActive: true },
        { id: USER_OTHER_BRANCH, tenantId: TENANT_ID, email: 'ob@s.test', passwordHash: 'h', fullName: 'Branch B Stylist', role: 'cashier', accessMode: 'scoped', isActive: true },
        { id: USER_SCOPED_EMPTY, tenantId: TENANT_ID, email: 'empty@s.test', passwordHash: 'h', fullName: 'Unscoped Stylist', role: 'cashier', accessMode: 'scoped', isActive: true },
        { id: USER_INACTIVE, tenantId: TENANT_ID, email: 'inact@s.test', passwordHash: 'h', fullName: 'Inactive Stylist', role: 'cashier', accessMode: 'company', isActive: false },
        { id: USER_FOREIGN, tenantId: OTHER_TENANT_ID, email: 'for@s.test', passwordHash: 'h', fullName: 'Foreign Stylist', role: 'owner', accessMode: 'company', isActive: true },
      ])

      await tx.insert(schema.userScopes).values([
        { tenantId: TENANT_ID, userId: USER_BRANCH_GRANT, branchId: BRANCH_A, activityId: null },
        { tenantId: TENANT_ID, userId: USER_ACT_GRANT, branchId: null, activityId: ACT_SALON },
        { tenantId: TENANT_ID, userId: USER_OTHER_BRANCH, branchId: BRANCH_B, activityId: null },
      ])

      await tx.insert(schema.customers).values({
        id: CUSTOMER_ID,
        tenantId: TENANT_ID,
        name: 'Noura',
      })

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
          id: GIFT_CARD_ITEM_ID,
          tenantId: TENANT_ID,
          name: 'Salon Gift Card',
          sellingPrice: '20.000',
          costPrice: '0',
          kind: 'product',
          trackStock: false,
          isGiftCard: true,
        },
      ])

      // Station 4.5: the companies of this fixture are on the live side of the
      // fence, so each of them carries the activation record of its pool
      // calendar, and every stylist of the company carries a version of a plan
      // that pays a percentage of the line: a salon checkout posts the earnings
      // of the staff it names.
      await tx.insert(schema.salonCommissionActivations).values([
        {
          tenantId: TENANT_ID,
          epoch: 1,
          activatedAt: new Date('2026-01-01T00:00:00.000Z'),
          writerVersion: 'salon-4-5/1',
          poolZone: 'Asia/Kuwait',
        },
        {
          tenantId: OTHER_TENANT_ID,
          epoch: 1,
          activatedAt: new Date('2026-01-01T00:00:00.000Z'),
          writerVersion: 'salon-4-5/1',
          poolZone: 'Asia/Kuwait',
        },
      ])

      const planBody = {
        base: { enabled: true, calc: { kind: 'PCT' as const, bps: 1000 } },
        tiers: { enabled: false },
        package_sale: { enabled: false },
        commissionableLines: 'both' as const,
      }
      const [plan] = await tx
        .insert(schema.commissionPlans)
        .values({ tenantId: TENANT_ID, name: 'Performers fixture plan', plan: planBody })
        .returning()

      await tx.insert(schema.commissionPlanVersions).values(
        [
          USER_OWNER,
          USER_COMPANY,
          USER_BRANCH_GRANT,
          USER_ACT_GRANT,
          USER_OTHER_BRANCH,
          USER_SCOPED_EMPTY,
          USER_INACTIVE,
        ].map((userId) => ({
          tenantId: TENANT_ID,
          planId: plan.id,
          userId,
          version: 1,
          effectiveFrom: '2020-01-01',
          wholePeriod: false,
          plan: planBody,
          createdAt: new Date('2020-01-01T00:00:00.000Z'),
        })),
      )
    })

    // The cashier works in an open shift: a sale that takes cash needs one
    // (owner decision A of 2026-12-11).
    await openShiftForCashier()
  }, 240_000)

  beforeEach(async () => {
    await seedCleanState()
    actAsOwner()
  })

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  describe('POST /api/sales performers validation and persistence', () => {
    it('accepts and persists performers across owner, company, branch-grant, and activity-grant staff and exposes them on GET /api/sales/[id]', async () => {
      const res = await createSale(
        makeRequest(
          'http://localhost/api/sales',
          'POST',
          salePayload({
            subtotal: 20,
            total: 20,
            amountPaid: 20,
            cartItems: [
              {
                itemId: SERVICE_ITEM_ID,
                name: 'Blowout',
                quantity: 1,
                unitPrice: 10,
                discount: 0,
                performers: [
                  { userId: USER_BRANCH_GRANT, shareBps: 6000 },
                  { userId: USER_ACT_GRANT, shareBps: 4000 },
                ],
              },
              {
                itemId: SERVICE_ITEM_ID,
                name: 'Blowout Unassigned',
                quantity: 1,
                unitPrice: 10,
                discount: 0,
              },
            ],
          }),
          { 'Idempotency-Key': '11111111-1111-4111-8111-111111110001' },
        ),
      )
      expect(res.status).toBe(200)
      const created = (await res.json()) as { id: string }

      const detailRes = await getSaleById(
        makeRequest(`http://localhost/api/sales/${created.id}`, 'GET'),
        { params: Promise.resolve({ id: created.id }) },
      )
      expect(detailRes.status).toBe(200)
      const detail = (await detailRes.json()) as {
        items: Array<{
          itemName: string
          performers: Array<{ userId: string; shareBps: number; user: { id: string; fullName: string } }>
        }>
      }

      const assignedLine = detail.items.find((i) => i.itemName === 'Blowout')!
      const unassignedLine = detail.items.find((i) => i.itemName === 'Blowout Unassigned')!
      expect(assignedLine.performers.map((p) => ({
        userId: p.userId,
        shareBps: p.shareBps,
        fullName: p.user.fullName,
      })).sort((a, b) => a.userId.localeCompare(b.userId))).toEqual([
        { userId: USER_BRANCH_GRANT, shareBps: 6000, fullName: 'Branch Stylist' },
        { userId: USER_ACT_GRANT, shareBps: 4000, fullName: 'Activity Stylist' },
      ])
      expect(unassignedLine.performers).toEqual([])

      // Station 4.3: every performer is answered as the person and their share.
      // The rows of the table (the tenant, the line and the moment) stay in
      // the database.
      assertAllSalePerformersPublicShape(detail.items, 2)

      // The list of the sales answers the same narrow shape for every performer.
      const listRes = await listSales(makeRequest('http://localhost/api/sales', 'GET'))
      expect(listRes.status).toBe(200)
      const listBody = (await listRes.json()) as {
        data: Array<{
          id: string
          items: Array<{
            performers: Array<{ userId: string; shareBps: number; user: { id: string; fullName: string } }>
          }>
        }>
      }
      expect(listBody.data.map((sale) => sale.id)).toContain(created.id)
      let listPerformerCount = 0
      for (const sale of listBody.data) {
        for (const line of sale.items) {
          for (const performer of line.performers) {
            assertPublicPerformerShape(performer)
            listPerformerCount += 1
          }
        }
      }
      expect(listPerformerCount).toBe(2)
    })

    it.each([
      {
        label: 'SUM != 10000',
        reason: 'SUM',
        performers: [
          { userId: USER_OWNER, shareBps: 5000 },
          { userId: USER_COMPANY, shareBps: 4000 },
        ],
      },
      {
        label: 'DUPLICATE userId',
        reason: 'DUPLICATE',
        performers: [
          { userId: USER_OWNER, shareBps: 5000 },
          { userId: USER_OWNER, shareBps: 5000 },
        ],
      },
      {
        label: 'NOT_ALLOWED scoped user without branch grant (one valid + one invalid)',
        reason: 'NOT_ALLOWED',
        performers: [
          { userId: USER_OWNER, shareBps: 5000 },
          { userId: USER_OTHER_BRANCH, shareBps: 5000 },
        ],
      },
      {
        label: 'NOT_ALLOWED scoped user with zero scope rows',
        reason: 'NOT_ALLOWED',
        performers: [{ userId: USER_SCOPED_EMPTY, shareBps: 10000 }],
      },
      {
        label: 'NOT_ALLOWED inactive user',
        reason: 'NOT_ALLOWED',
        performers: [{ userId: USER_INACTIVE, shareBps: 10000 }],
      },
      {
        label: 'NOT_ALLOWED other-tenant user',
        reason: 'NOT_ALLOWED',
        performers: [{ userId: USER_FOREIGN, shareBps: 10000 }],
      },
    ])('refuses $label with 400 PERFORMERS_INVALID and writes nothing to DB', async ({ reason, performers }) => {
      const res = await createSale(
        makeRequest(
          'http://localhost/api/sales',
          'POST',
          salePayload({
            cartItems: [
              {
                itemId: SERVICE_ITEM_ID,
                name: 'Blowout',
                quantity: 1,
                unitPrice: 10,
                discount: 0,
                performers,
              },
            ],
          }),
          { 'Idempotency-Key': '11111111-1111-4111-8111-111111110002' },
        ),
      )

      expect(res.status).toBe(400)
      const body = (await res.json()) as { code: string; reason: string; line: number }
      expect(body.code).toBe('PERFORMERS_INVALID')
      expect(body.reason).toBe(reason)
      expect(body.line).toBe(1)

      await withoutTenant(async (tx) => {
        expect(await tx.select().from(schema.sales)).toHaveLength(0)
        expect(await tx.select().from(schema.saleItems)).toHaveLength(0)
        expect(await tx.select().from(schema.saleItemPerformers)).toHaveLength(0)
        expect(await tx.select().from(schema.idempotencyKeys)).toHaveLength(0)
      })
    })

    it('treats idempotent replay with reordered performers as the same request hash with no duplicate sale', async () => {
      const key = '11111111-1111-4111-8111-111111110003'
      const firstRes = await createSale(
        makeRequest(
          'http://localhost/api/sales',
          'POST',
          salePayload({
            cartItems: [
              {
                itemId: SERVICE_ITEM_ID,
                name: 'Blowout',
                quantity: 1,
                unitPrice: 10,
                discount: 0,
                performers: [
                  { userId: USER_COMPANY, shareBps: 3000 },
                  { userId: USER_OWNER, shareBps: 7000 },
                ],
              },
            ],
          }),
          { 'Idempotency-Key': key },
        ),
      )
      expect(firstRes.status).toBe(200)
      const firstBody = (await firstRes.json()) as { id: string }

      const replayRes = await createSale(
        makeRequest(
          'http://localhost/api/sales',
          'POST',
          salePayload({
            cartItems: [
              {
                itemId: SERVICE_ITEM_ID,
                name: 'Blowout',
                quantity: 1,
                unitPrice: 10,
                discount: 0,
                performers: [
                  { userId: USER_OWNER, shareBps: 7000 },
                  { userId: USER_COMPANY, shareBps: 3000 },
                ],
              },
            ],
          }),
          { 'Idempotency-Key': key },
        ),
      )
      expect(replayRes.status).toBe(200)
      const replayBody = (await replayRes.json()) as { id: string }
      expect(replayBody.id).toBe(firstBody.id)

      await withoutTenant(async (tx) => {
        expect(await tx.select().from(schema.sales)).toHaveLength(1)
        expect(await tx.select().from(schema.saleItemPerformers)).toHaveLength(2)
      })
    })

    it('copies performers on return via originalSaleItemId, returns two same-item lines independently, and blocks gift-card original lines', async () => {
      // Create an original sale with two identical-item, identical-price lines served by different performers.
      const origRes = await createSale(
        makeRequest(
          'http://localhost/api/sales',
          'POST',
          salePayload({
            subtotal: 20,
            total: 20,
            amountPaid: 20,
            cartItems: [
              {
                itemId: SERVICE_ITEM_ID,
                name: 'Blowout',
                quantity: 1,
                unitPrice: 10,
                discount: 0,
                performers: [{ userId: USER_OWNER, shareBps: 10000 }],
              },
              {
                itemId: SERVICE_ITEM_ID,
                name: 'Blowout',
                quantity: 1,
                unitPrice: 10,
                discount: 0,
                performers: [
                  { userId: USER_BRANCH_GRANT, shareBps: 7000 },
                  { userId: USER_ACT_GRANT, shareBps: 3000 },
                ],
              },
            ],
          }),
          { 'Idempotency-Key': '11111111-1111-4111-8111-111111110004' },
        ),
      )
      expect(origRes.status).toBe(200)
      const origSale = (await origRes.json()) as { id: string }

      const origItems = await withoutTenant(async (tx) => {
        return tx
          .select()
          .from(schema.saleItems)
          .where(eq(schema.saleItems.saleId, origSale.id))
      })
      const lineWithOwner = origItems.find((si) => si.id) // match via performers below
      expect(origItems).toHaveLength(2)

      const perfs = await withoutTenant(async (tx) => tx.select().from(schema.saleItemPerformers))
      const line1Id = perfs.find((p) => p.userId === USER_OWNER)!.saleItemId
      const line2Id = perfs.find((p) => p.userId === USER_BRANCH_GRANT)!.saleItemId
      expect(line1Id).not.toBe(line2Id)
      expect(lineWithOwner).toBeDefined()

      // First return: return line 2 specifically via originalSaleItemId (even if client attempts to send different performers).
      const ret2Res = await createSale(
        makeRequest(
          'http://localhost/api/sales',
          'POST',
          {
            customerId: CUSTOMER_ID,
            warehouseId: WH_A,
            isReturn: true,
            returnAgainst: origSale.id,
            refundMethod: 'cash',
            refundAmount: 10,
            subtotal: -10,
            discount: 0,
            tax: 0,
            total: -10,
            cartItems: [
              {
                itemId: SERVICE_ITEM_ID,
                name: 'Blowout',
                quantity: -1,
                unitPrice: 10,
                discount: 0,
                originalSaleItemId: line2Id,
                performers: [{ userId: USER_OWNER, shareBps: 10000 }],
              },
            ],
          },
          { 'Idempotency-Key': '11111111-1111-4111-8111-111111110005' },
        ),
      )
      expect(ret2Res.status).toBe(200)
      const ret2 = (await ret2Res.json()) as { id: string }

      const ret2Lines = await withoutTenant(async (tx) => {
        const lines = await tx.select().from(schema.saleItems).where(eq(schema.saleItems.saleId, ret2.id))
        const rowPerfs = await tx
          .select()
          .from(schema.saleItemPerformers)
          .where(eq(schema.saleItemPerformers.saleItemId, lines[0].id))
        return { lines, rowPerfs }
      })
      expect(ret2Lines.lines[0].originalSaleItemId).toBe(line2Id)
      expect(
        ret2Lines.rowPerfs
          .map((p) => ({ userId: p.userId, shareBps: p.shareBps }))
          .sort((a, b) => a.userId.localeCompare(b.userId)),
      ).toEqual([
        { userId: USER_BRANCH_GRANT, shareBps: 7000 },
        { userId: USER_ACT_GRANT, shareBps: 3000 },
      ])

      // Second return: return line 1 independently via originalSaleItemId -> succeeds and copies USER_OWNER.
      const ret1Res = await createSale(
        makeRequest(
          'http://localhost/api/sales',
          'POST',
          {
            customerId: CUSTOMER_ID,
            warehouseId: WH_A,
            isReturn: true,
            returnAgainst: origSale.id,
            refundMethod: 'cash',
            refundAmount: 10,
            subtotal: -10,
            discount: 0,
            tax: 0,
            total: -10,
            cartItems: [
              {
                itemId: SERVICE_ITEM_ID,
                name: 'Blowout',
                quantity: -1,
                unitPrice: 10,
                discount: 0,
                originalSaleItemId: line1Id,
              },
            ],
          },
          { 'Idempotency-Key': '11111111-1111-4111-8111-111111110006' },
        ),
      )
      expect(ret1Res.status).toBe(200)
      const ret1 = (await ret1Res.json()) as { id: string }
      const ret1Perfs = await withoutTenant(async (tx) => {
        const lines = await tx.select().from(schema.saleItems).where(eq(schema.saleItems.saleId, ret1.id))
        return tx
          .select()
          .from(schema.saleItemPerformers)
          .where(eq(schema.saleItemPerformers.saleItemId, lines[0].id))
      })
      expect(ret1Perfs.map((p) => ({ userId: p.userId, shareBps: p.shareBps }))).toEqual([
        { userId: USER_OWNER, shareBps: 10000 },
      ])

      // Every performer on GET /api/sales/[id] (original and return sales) and
      // GET /api/sales list has the exact public shape.
      for (const { id: saleId, expectedCount } of [
        { id: origSale.id, expectedCount: 3 },
        { id: ret2.id, expectedCount: 2 },
        { id: ret1.id, expectedCount: 1 },
      ]) {
        const saleRes = await getSaleById(
          makeRequest(`http://localhost/api/sales/${saleId}`, 'GET'),
          { params: Promise.resolve({ id: saleId }) },
        )
        expect(saleRes.status).toBe(200)
        const saleBody = (await saleRes.json()) as {
          items: Array<{ performers: unknown[] }>
        }
        assertAllSalePerformersPublicShape(saleBody.items, expectedCount)
      }

      const listAfterReturnsRes = await listSales(makeRequest('http://localhost/api/sales', 'GET'))
      expect(listAfterReturnsRes.status).toBe(200)
      const listAfterReturns = (await listAfterReturnsRes.json()) as {
        data: Array<{
          id: string
          isReturn: boolean
          items: Array<{ performers: unknown[] }>
        }>
      }
      expect(listAfterReturns.data.map((sale) => sale.id)).toEqual(
        expect.arrayContaining([origSale.id, ret2.id, ret1.id]),
      )
      let listedPerformerCount = 0
      let listedReturnPerformerCount = 0
      for (const sale of listAfterReturns.data) {
        for (const item of sale.items) {
          for (const performer of item.performers) {
            assertPublicPerformerShape(performer)
            listedPerformerCount += 1
            if (sale.isReturn) listedReturnPerformerCount += 1
          }
        }
      }
      expect(listedPerformerCount).toBe(6)
      expect(listedReturnPerformerCount).toBe(3)

      // Gift-card original line blocked even if request omits itemId or supplies a non-gift-card itemId with gift card line name.
      const gcOrigSaleId = '99999999-9999-4999-8999-111111114399'
      const gcOrigLineId = '99999999-9999-4999-8999-111111114398'
      await withoutTenant(async (tx) => {
        await tx.insert(schema.sales).values({
          id: gcOrigSaleId,
          tenantId: TENANT_ID,
          branchId: BRANCH_A,
          warehouseId: WH_A,
          invoiceNo: 'INV-GC-ORIG',
          subtotal: '20.000',
          total: '20.000',
          paidAmount: '20.000',
          paymentMethod: 'cash',
          status: 'completed',
          // Station 4.5: the company is on the live side, so the invoice carries
          // the writer that wrote it and the salon ownership of its commission.
          salonPostingEpoch: 1,
          salonPostingWriter: 'pos',
          salonCommissionOwner: 'salon_v1',
        })
        await tx.insert(schema.saleItems).values({
          id: gcOrigLineId,
          tenantId: TENANT_ID,
          saleId: gcOrigSaleId,
          itemId: GIFT_CARD_ITEM_ID,
          itemName: 'Salon Gift Card',
          quantity: '1.000',
          unitPrice: '20.000',
          total: '20.000',
          // Station 4.5: a gift card line earns nothing and carries a checked
          // expected count of zero.
          salonCommissionExpectedCount: 0,
          salonCommissionExpectedStaff: [],
        })
      })

      const gcReturnRes = await createSale(
        makeRequest(
          'http://localhost/api/sales',
          'POST',
          {
            customerId: CUSTOMER_ID,
            warehouseId: WH_A,
            isReturn: true,
            returnAgainst: gcOrigSaleId,
            refundMethod: 'cash',
            refundAmount: 20,
            subtotal: -20,
            discount: 0,
            tax: 0,
            total: -20,
            cartItems: [
              {
                itemId: SERVICE_ITEM_ID,
                name: 'Salon Gift Card',
                quantity: -1,
                unitPrice: 20,
                discount: 0,
                originalSaleItemId: gcOrigLineId,
              },
            ],
          },
          { 'Idempotency-Key': '11111111-1111-4111-8111-111111110007' },
        ),
      )
      expect(gcReturnRes.status).toBe(400)
      const gcErr = (await gcReturnRes.json()) as { code: string }
      expect(gcErr.code).toBe('GIFT_CARD_NOT_RETURNABLE')
    })

    it('leaves a return line unassigned when the match by item and price is ambiguous, and copies the people when every candidate carries the same people', async () => {
      // Station 4.5: the originals of this case are invoices of the historical
      // side of the fence (epoch 0, no writer, no owner). A return of such an
      // invoice keeps the item/name/price matching and the performer copying of
      // station 4.3. An invoice of the live side of the fence requires the exact
      // source link of every return line instead; that case is covered by
      // salon-4-5-sale-posting.pglite.test.ts.
      const seedHistoricalInvoice = async (
        saleId: string,
        invoiceNo: string,
        lineIds: string[],
        performersPerLine: Array<Array<{ userId: string; shareBps: number }>>,
      ) => {
        const total = `${(lineIds.length * 10).toFixed(3)}`
        // The database guard of station 4.5 stamps every invoice of a company
        // that carries an activation record with epoch 1, so the record is
        // lifted while the historical invoice is written and put back at once.
        const [liftedActivation] = await withoutTenant((tx) => tx
          .select()
          .from(schema.salonCommissionActivations)
          .where(eq(schema.salonCommissionActivations.tenantId, TENANT_ID)))
        try {
          await withoutTenant((tx) => tx
            .delete(schema.salonCommissionActivations)
            .where(eq(schema.salonCommissionActivations.tenantId, TENANT_ID)))
          await withoutTenant(async (tx) => {
            await tx.insert(schema.sales).values({
              id: saleId,
              tenantId: TENANT_ID,
              branchId: BRANCH_A,
              warehouseId: WH_A,
              customerId: CUSTOMER_ID,
              invoiceNo,
              subtotal: total,
              discountAmount: '0.000',
              taxAmount: '0.000',
              total,
              paidAmount: total,
              paymentMethod: 'cash',
              status: 'completed',
              isReturn: false,
              createdBy: USER_OWNER,
            })
            await tx.insert(schema.saleItems).values(lineIds.map((lineId) => ({
              id: lineId,
              tenantId: TENANT_ID,
              saleId,
              itemId: SERVICE_ITEM_ID,
              itemName: 'Blowout',
              quantity: '1.000',
              unitPrice: '10.000',
              total: '10.000',
            })))
            await tx.insert(schema.saleItemPerformers).values(performersPerLine.flatMap((people, index) =>
              people.map((person) => ({
                tenantId: TENANT_ID,
                saleItemId: lineIds[index],
                userId: person.userId,
                shareBps: person.shareBps,
              })),
            ))
            await tx.insert(schema.payments).values({
              tenantId: TENANT_ID,
              saleId,
              branchId: BRANCH_A,
              method: 'cash',
              amount: total,
            })
          })
        } finally {
          // The row is put back exactly as it was read: a hardcoded copy would
          // leave the company historical for the rest of the file when the
          // fixture of the activation record changes.
          if (liftedActivation) {
            await withoutTenant((tx) => tx
              .insert(schema.salonCommissionActivations)
              .values(liftedActivation))
          }
        }
        return { id: saleId }
      }

      // The original sale has two lines of the same service at the same price,
      // served by two different people.
      const origSale = await seedHistoricalInvoice(
        '99999999-9999-4999-8999-111111114310',
        'INV-HIST-AMBIGUOUS',
        [
          '99999999-9999-4999-8999-111111114311',
          '99999999-9999-4999-8999-111111114312',
        ],
        [
          [{ userId: USER_OWNER, shareBps: 10000 }],
          [
            { userId: USER_BRANCH_GRANT, shareBps: 7000 },
            { userId: USER_ACT_GRANT, shareBps: 3000 },
          ],
        ],
      )

      // The return names no line of the original sale: the server matches the
      // line by item and price and finds two lines served by two different
      // people, so nobody can be copied and the line stays not assigned.
      const ambiguousRes = await createSale(
        makeRequest(
          'http://localhost/api/sales',
          'POST',
          {
            customerId: CUSTOMER_ID,
            warehouseId: WH_A,
            isReturn: true,
            returnAgainst: origSale.id,
            refundMethod: 'cash',
            refundAmount: 10,
            subtotal: -10,
            discount: 0,
            tax: 0,
            total: -10,
            cartItems: [
              {
                itemId: SERVICE_ITEM_ID,
                name: 'Blowout',
                quantity: -1,
                unitPrice: 10,
                discount: 0,
              },
            ],
          },
          { 'Idempotency-Key': '11111111-1111-4111-8111-111111110011' },
        ),
      )
      expect(ambiguousRes.status).toBe(200)
      const ambiguousReturn = (await ambiguousRes.json()) as { id: string }

      const ambiguousLines = await withoutTenant(async (tx) => {
        const lines = await tx
          .select()
          .from(schema.saleItems)
          .where(eq(schema.saleItems.saleId, ambiguousReturn.id))
        const performers = lines.length === 0
          ? []
          : await tx
              .select()
              .from(schema.saleItemPerformers)
              .where(eq(schema.saleItemPerformers.saleItemId, lines[0].id))
        return { lines, performers }
      })
      expect(ambiguousLines.lines).toHaveLength(1)
      expect(ambiguousLines.performers).toEqual([])

      // The people of the return line are seen on the sale itself, and they
      // are empty.
      const ambiguousDetailRes = await getSaleById(
        makeRequest(`http://localhost/api/sales/${ambiguousReturn.id}`, 'GET'),
        { params: Promise.resolve({ id: ambiguousReturn.id }) },
      )
      expect(ambiguousDetailRes.status).toBe(200)
      const ambiguousDetail = (await ambiguousDetailRes.json()) as {
        items: Array<{ performers: unknown[] }>
      }
      expect(ambiguousDetail.items).toHaveLength(1)
      expect(ambiguousDetail.items[0].performers).toEqual([])

      // The original sale of a single line: the match is unambiguous, so the
      // people of the line are copied onto the return line.
      const singleSale = await seedHistoricalInvoice(
        '99999999-9999-4999-8999-111111114320',
        'INV-HIST-SINGLE',
        ['99999999-9999-4999-8999-111111114321'],
        [[{ userId: USER_OWNER, shareBps: 10000 }]],
      )

      const singleReturnRes = await createSale(
        makeRequest(
          'http://localhost/api/sales',
          'POST',
          {
            customerId: CUSTOMER_ID,
            warehouseId: WH_A,
            isReturn: true,
            returnAgainst: singleSale.id,
            refundMethod: 'cash',
            refundAmount: 10,
            subtotal: -10,
            discount: 0,
            tax: 0,
            total: -10,
            cartItems: [
              {
                itemId: SERVICE_ITEM_ID,
                name: 'Blowout',
                quantity: -1,
                unitPrice: 10,
                discount: 0,
              },
            ],
          },
          { 'Idempotency-Key': '11111111-1111-4111-8111-111111110013' },
        ),
      )
      expect(singleReturnRes.status).toBe(200)
      const singleReturn = (await singleReturnRes.json()) as { id: string }

      const singleLines = await withoutTenant(async (tx) => {
        const lines = await tx
          .select()
          .from(schema.saleItems)
          .where(eq(schema.saleItems.saleId, singleReturn.id))
        const performers = lines.length === 0
          ? []
          : await tx
              .select()
              .from(schema.saleItemPerformers)
              .where(eq(schema.saleItemPerformers.saleItemId, lines[0].id))
        return { lines, performers }
      })
      expect(singleLines.lines).toHaveLength(1)
      expect(
        singleLines.performers.map((performer) => ({
          userId: performer.userId,
          shareBps: performer.shareBps,
        })),
      ).toEqual([{ userId: USER_OWNER, shareBps: 10000 }])
    })
  })

  describe('Held sales performers save and recall revalidation', () => {
    it('validates performers on held-sale save and flags deactivated performers on recall', async () => {
      // Invalid sum on POST /api/held-sales -> 400 PERFORMERS_INVALID
      const badSumRes = await createHeldSale(
        makeRequest('http://localhost/api/held-sales', 'POST', {
          customerId: CUSTOMER_ID,
          warehouseId: WH_A,
          subtotal: '10.000',
          cartItems: [
            {
              itemId: SERVICE_ITEM_ID,
              name: 'Blowout',
              quantity: 1,
              unitPrice: '10.000',
              total: '10.000',
              performers: [{ userId: USER_OWNER, shareBps: 5000 }],
            },
          ],
        }),
      )
      expect(badSumRes.status).toBe(400)
      expect((await badSumRes.json()) as { code: string; reason: string }).toMatchObject({
        code: 'PERFORMERS_INVALID',
        reason: 'SUM',
      })

      // Not-allowed user on POST /api/held-sales -> 400 PERFORMERS_INVALID NOT_ALLOWED
      const notAllowedRes = await createHeldSale(
        makeRequest('http://localhost/api/held-sales', 'POST', {
          customerId: CUSTOMER_ID,
          warehouseId: WH_A,
          subtotal: '10.000',
          cartItems: [
            {
              itemId: SERVICE_ITEM_ID,
              name: 'Blowout',
              quantity: 1,
              unitPrice: '10.000',
              total: '10.000',
              performers: [{ userId: USER_OTHER_BRANCH, shareBps: 10000 }],
            },
          ],
        }),
      )
      expect(notAllowedRes.status).toBe(400)
      expect((await notAllowedRes.json()) as { code: string; reason: string }).toMatchObject({
        code: 'PERFORMERS_INVALID',
        reason: 'NOT_ALLOWED',
      })

      // Valid hold with two lines: one with USER_BRANCH_GRANT, one with USER_OWNER
      const okRes = await createHeldSale(
        makeRequest('http://localhost/api/held-sales', 'POST', {
          customerId: CUSTOMER_ID,
          warehouseId: WH_A,
          subtotal: '20.000',
          cartItems: [
            {
              itemId: SERVICE_ITEM_ID,
              name: 'Blowout A',
              quantity: 1,
              unitPrice: '10.000',
              total: '10.000',
              performers: [{ userId: USER_BRANCH_GRANT, shareBps: 10000 }],
            },
            {
              itemId: SERVICE_ITEM_ID,
              name: 'Blowout B',
              quantity: 1,
              unitPrice: '10.000',
              total: '10.000',
              performers: [{ userId: USER_OWNER, shareBps: 10000 }],
            },
          ],
        }),
      )
      expect(okRes.status).toBe(200)
      const held = (await okRes.json()) as { id: string; expiresAt: string }

      // Recall before deactivation -> performersInvalid is empty
      const recallOk = await getHeldSale(
        makeRequest(`http://localhost/api/held-sales/${held.id}`, 'GET'),
        { params: Promise.resolve({ id: held.id }) },
      )
      expect(recallOk.status).toBe(200)
      expect(((await recallOk.json()) as { performersInvalid: string[] }).performersInvalid).toEqual([])

      // Deactivate USER_BRANCH_GRANT -> recall flags 'Blowout A' only
      await withoutTenant(async (tx) => {
        await tx
          .update(schema.users)
          .set({ isActive: false })
          .where(and(eq(schema.users.tenantId, TENANT_ID), eq(schema.users.id, USER_BRANCH_GRANT)))
      })

      const recallFlagged = await getHeldSale(
        makeRequest(`http://localhost/api/held-sales/${held.id}`, 'GET'),
        { params: Promise.resolve({ id: held.id }) },
      )
      expect(recallFlagged.status).toBe(200)
      expect(((await recallFlagged.json()) as { performersInvalid: string[] }).performersInvalid).toEqual(['Blowout A'])

      // PUT /api/held-sales/[id] with the deactivated performer is also refused
      const reHoldRes = await updateHeldSale(
        makeRequest(`http://localhost/api/held-sales/${held.id}`, 'PUT', {
          customerId: CUSTOMER_ID,
          warehouseId: WH_A,
          heldSaleRevision: held.expiresAt,
          subtotal: '10.000',
          cartItems: [
            {
              itemId: SERVICE_ITEM_ID,
              name: 'Blowout A',
              quantity: 1,
              unitPrice: '10.000',
              total: '10.000',
              performers: [{ userId: USER_BRANCH_GRANT, shareBps: 10000 }],
            },
          ],
        }),
        { params: Promise.resolve({ id: held.id }) },
      )
      expect(reHoldRes.status).toBe(400)
      expect((await reHoldRes.json()) as { code: string; reason: string }).toMatchObject({
        code: 'PERFORMERS_INVALID',
        reason: 'NOT_ALLOWED',
      })
    })
  })
})
