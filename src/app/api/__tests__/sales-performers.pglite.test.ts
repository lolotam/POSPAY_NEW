/** @jest-environment node */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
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
import { GET as getSaleById, PUT as voidSale } from '@/app/api/sales/[id]/route'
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
    // The deposits of the company name the invoice they were applied on, and
    // their events name it too: they are emptied before the invoices, so a
    // deposit of an earlier test never keeps an invoice of the ledger.
    await tx.delete(schema.serviceDepositRefundInstructions)
    await tx.delete(schema.serviceDepositRefunds)
    await tx.delete(schema.serviceDepositEvents)
    // The link of a payment names the deposit it funds and the event of the
    // collection names the link: the links go when the events are gone and
    // before the deposits, so a link of an earlier test never keeps a
    // deposit of the ledger.
    await tx.delete(schema.gatewayTransactions)
    await tx.delete(schema.serviceDeposits)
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

  it('books the share of a deposit that was never booked on the account it came in through', async () => {
    // The ledger of the company: the switch of the posting starts OFF.
    const fiscalYear = randomUUID()
    const accounts = {
      receivable: randomUUID(), income: randomUUID(), cash: randomUUID(), advance: randomUUID(),
    }
    await pglite.transaction(async tx => {
      await tx.query(`INSERT INTO fiscal_years (id,tenant_id,name,start_date,end_date,is_closed)
        VALUES ($1,$2,'2020-2035','2020-01-01','2035-12-31',false)`, [fiscalYear, TENANT_ID])
      await tx.query(`INSERT INTO chart_of_accounts (id,tenant_id,account_number,name,root_type,account_type,currency)
        VALUES ($1,$4,'1100','Accounts Receivable','asset','receivable','KWD'),
          ($2,$4,'4100','Sales Revenue','income','income_account','KWD'),
          ($3,$4,'1200','Cash','asset','cash','KWD'),
          ($5,$4,'2300','Customer Advances','liability','current_liability','KWD')`,
      [accounts.receivable, accounts.income, accounts.cash, TENANT_ID, accounts.advance])
      await tx.query(`INSERT INTO accounting_settings (tenant_id,default_receivable_account_id,default_income_account_id,
        default_cash_account_id,default_advance_received_account_id,current_fiscal_year_id,auto_post_sales)
        VALUES ($1,$2,$3,$4,$5,$6,false)
        ON CONFLICT (tenant_id) DO UPDATE SET default_receivable_account_id=$2, default_income_account_id=$3,
          default_cash_account_id=$4, default_advance_received_account_id=$5, current_fiscal_year_id=$6,
          auto_post_sales=false`,
      [TENANT_ID, accounts.receivable, accounts.income, accounts.cash, accounts.advance, fiscalYear])
      await tx.query('UPDATE items SET tax_template_id = NULL WHERE id = $1', [SERVICE_ITEM_ID])
    })
    const appointmentId = randomUUID()
    const depositId = randomUUID()
    await pglite.transaction(async tx => {
      await tx.query(`INSERT INTO service_appointments (id,tenant_id,branch_id,staff_user_id,customer_id,created_by,
        scheduled_date,scheduled_time,time_zone,offset_minutes,starts_at,blocked_until,duration_minutes,buffer_minutes,status)
        VALUES ($1,$2,$3,$4,$5,$4,'2099-01-02','09:00','UTC',0,'2099-01-02 09:00+00','2099-01-02 09:30+00',30,0,'arrived')`,
      [appointmentId, TENANT_ID, BRANCH_A, USER_OWNER, CUSTOMER_ID])
      await tx.query(`INSERT INTO service_appointment_lines (tenant_id,appointment_id,item_id,position,service_name,
        duration_minutes,buffer_minutes) VALUES ($1,$2,$3,1,'Blowout',30,0)`,
      [TENANT_ID, appointmentId, SERVICE_ITEM_ID])
      await tx.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,
        quoted_total,agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',10,8,'KWD','awaiting',$5)`,
      [depositId, TENANT_ID, appointmentId, CUSTOMER_ID, USER_OWNER])
      // The collection happens while the company books nothing: the money of
      // the customer is never booked, so it is never booked backwards either.
      await tx.query(`INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
        branch_id,actor_id,actor_kind,method,tender_account_id,pos_opening_entry_id,posting_state,occurred_at)
        VALUES ($1,$2,1,gen_random_uuid(),'collect',8,'KWD',$3,$4,'staff','cash',$5,$6,'disabled',now())`,
      [TENANT_ID, depositId, BRANCH_A, USER_OWNER, accounts.cash, CASHIER_SHIFT_ID])
      await tx.query("UPDATE service_deposits SET state='held',collected=8,collecting_branch_id=$2 WHERE id=$1",
        [depositId, BRANCH_A])
    })
    try {
      // The company turns its accounting on after the deposit was collected.
      await pglite.query('UPDATE accounting_settings SET auto_post_sales = true WHERE tenant_id = $1', [TENANT_ID])
      const appointment = { id: appointmentId, version: 1, depositVersion: 1 }
      const input = salePayload({ subtotal: 8, total: 8, tax: 0, amountPaid: 0, posOpeningEntryId: CASHIER_SHIFT_ID,
        appointment, cartItems: [{ itemId: SERVICE_ITEM_ID, name: 'Blowout', quantity: 1, unitPrice: 10, discount: 2,
          performers: [{ userId: USER_OWNER, shareBps: 10000 }] }] })
      const sold = await createSale(makeRequest('http://localhost/api/sales', 'POST', input,
        { 'Idempotency-Key': randomUUID() }))
      const sale = await sold.json()
      expect({ status: sold.status }).toEqual({ status: 200 })
      // The money of the deposit was never booked: it is booked now as the
      // money that came in, on the account it came in through (the drawer of
      // the salon). The revenue and the tax of the sale are credited as they
      // are, and the voucher is balanced. The liability of the customer
      // advances is never debited without an earlier credit.
      expect((await pglite.query(`SELECT coa.account_number AS account, g.debit::text AS debit, g.credit::text AS credit
        FROM gl_entries g JOIN chart_of_accounts coa ON coa.id = g.account_id
        WHERE g.tenant_id = $1 AND g.voucher_type = 'sale' AND g.voucher_id = $2
        ORDER BY g.debit DESC, g.credit ASC, coa.account_number`, [TENANT_ID, sale.id])).rows).toEqual([
        { account: '1100', debit: '8.000', credit: '0.000' },
        { account: '1200', debit: '8.000', credit: '0.000' },
        { account: '1100', debit: '0.000', credit: '8.000' },
        { account: '4100', debit: '0.000', credit: '8.000' },
      ])
      expect((await pglite.query('SELECT count(*)::int AS count FROM gl_entries WHERE account_id = $1',
        [accounts.advance])).rows).toEqual([{ count: 0 }])
    } finally {
      await pglite.query('UPDATE accounting_settings SET auto_post_sales = false WHERE tenant_id = $1', [TENANT_ID])
    }
  })

  it('books the share of a receipt that was booked on the advance and the share of a receipt that was never booked on the collection account', async () => {
    // The ledger of the company: the first receipt of the deposit was booked,
    // the second one was never booked.
    const fiscalYear = randomUUID()
    const accounts = {
      receivable: randomUUID(), income: randomUUID(), cash: randomUUID(), advance: randomUUID(),
    }
    await pglite.transaction(async tx => {
      await tx.query(`INSERT INTO fiscal_years (id,tenant_id,name,start_date,end_date,is_closed)
        VALUES ($1,$2,'2020-2035','2020-01-01','2035-12-31',false)`, [fiscalYear, TENANT_ID])
      await tx.query(`INSERT INTO chart_of_accounts (id,tenant_id,account_number,name,root_type,account_type,currency)
        VALUES ($1,$4,'1100','Accounts Receivable','asset','receivable','KWD'),
          ($2,$4,'4100','Sales Revenue','income','income_account','KWD'),
          ($3,$4,'1200','Cash','asset','cash','KWD'),
          ($5,$4,'2300','Customer Advances','liability','current_liability','KWD')`,
      [accounts.receivable, accounts.income, accounts.cash, TENANT_ID, accounts.advance])
      await tx.query(`INSERT INTO accounting_settings (tenant_id,default_receivable_account_id,default_income_account_id,
        default_cash_account_id,default_advance_received_account_id,current_fiscal_year_id,auto_post_sales)
        VALUES ($1,$2,$3,$4,$5,$6,true)
        ON CONFLICT (tenant_id) DO UPDATE SET default_receivable_account_id=$2, default_income_account_id=$3,
          default_cash_account_id=$4, default_advance_received_account_id=$5, current_fiscal_year_id=$6,
          auto_post_sales=true`,
      [TENANT_ID, accounts.receivable, accounts.income, accounts.cash, accounts.advance, fiscalYear])
      await tx.query('UPDATE items SET tax_template_id = NULL WHERE id = $1', [SERVICE_ITEM_ID])
    })
    const appointmentId = randomUUID()
    const depositId = randomUUID()
    const collectId = randomUUID()
    const approveId = randomUUID()
    await pglite.transaction(async tx => {
      await tx.query(`INSERT INTO service_appointments (id,tenant_id,branch_id,staff_user_id,customer_id,created_by,
        scheduled_date,scheduled_time,time_zone,offset_minutes,starts_at,blocked_until,duration_minutes,buffer_minutes,status)
        VALUES ($1,$2,$3,$4,$5,$4,'2099-01-03','09:00','UTC',0,'2099-01-03 09:00+00','2099-01-03 09:30+00',30,0,'arrived')`,
      [appointmentId, TENANT_ID, BRANCH_A, USER_OWNER, CUSTOMER_ID])
      await tx.query(`INSERT INTO service_appointment_lines (tenant_id,appointment_id,item_id,position,service_name,
        duration_minutes,buffer_minutes) VALUES ($1,$2,$3,1,'Blowout',30,0)`,
      [TENANT_ID, appointmentId, SERVICE_ITEM_ID])
      await tx.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,
        quoted_total,agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',10,8,'KWD','awaiting',$5)`,
      [depositId, TENANT_ID, appointmentId, CUSTOMER_ID, USER_OWNER])
      // The first receipt of the deposit: the company books its sales, so the
      // money of the drawer was booked (Dr Cash / Cr Customer Advances).
      await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
        branch_id,actor_id,actor_kind,method,tender_account_id,pos_opening_entry_id,advance_account_id,posting_state,occurred_at)
        VALUES ($1,$2,$3,1,gen_random_uuid(),'collect',5,'KWD',$4,$5,'staff','cash',$6,$7,$8,'posted',now())`,
      [collectId, TENANT_ID, depositId, BRANCH_A, USER_OWNER, accounts.cash, CASHIER_SHIFT_ID, accounts.advance])
      await tx.query(`INSERT INTO gl_entries (tenant_id,posting_date,account_id,debit,credit,voucher_type,voucher_id,remarks)
        VALUES ($1,current_date,$2,5,0,'service_deposit',$3,'Deposit collected'),
          ($1,current_date,$4,0,5,'service_deposit',$3,'Deposit collected')`,
      [TENANT_ID, accounts.cash, collectId, accounts.advance])
      // The second receipt of the deposit: the owner turned the posting off
      // before it was collected, so its money was never booked.
      await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
        branch_id,actor_id,actor_kind,posting_state,approver_id,reason,approval_evidence,occurred_at)
        VALUES ($1,$2,$3,2,gen_random_uuid(),'approve',0,'KWD',$4,$5,'staff','not_applicable',$5,'Approved increase','{}'::jsonb,now())`,
      [approveId, TENANT_ID, depositId, BRANCH_A, USER_OWNER])
      await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
        branch_id,actor_id,actor_kind,method,tender_account_id,pos_opening_entry_id,advance_account_id,posting_state,
        source_event_id,approver_id,reason,occurred_at)
        VALUES ($1,$2,$3,3,gen_random_uuid(),'adjust_in',3,'KWD',$4,$5,'staff','cash',$6,$7,$8,'disabled',
          $9,$5,'Approved increase',now())`,
      [randomUUID(), TENANT_ID, depositId, BRANCH_A, USER_OWNER, accounts.cash, CASHIER_SHIFT_ID, accounts.advance, approveId])
      await tx.query("UPDATE service_deposits SET state='held',collected=8,collecting_branch_id=$2 WHERE id=$1",
        [depositId, BRANCH_A])
    })
    try {
      const appointment = { id: appointmentId, version: 1, depositVersion: 1 }
      const input = salePayload({ subtotal: 8, total: 8, tax: 0, amountPaid: 0, posOpeningEntryId: CASHIER_SHIFT_ID,
        appointment, cartItems: [{ itemId: SERVICE_ITEM_ID, name: 'Blowout', quantity: 1, unitPrice: 10, discount: 2,
          performers: [{ userId: USER_OWNER, shareBps: 10000 }] }] })
      const sold = await createSale(makeRequest('http://localhost/api/sales', 'POST', input,
        { 'Idempotency-Key': randomUUID() }))
      const sale = await sold.json()
      expect({ status: sold.status }).toEqual({ status: 200 })
      // The share of the receipt that was booked settles the advance of the
      // customer; the share of the receipt that was never booked settles the
      // account the money came in through. The revenue is credited as usual.
      expect((await pglite.query(`SELECT coa.account_number AS account, g.debit::text AS debit, g.credit::text AS credit
        FROM gl_entries g JOIN chart_of_accounts coa ON coa.id = g.account_id
        WHERE g.tenant_id = $1 AND g.voucher_type = 'sale' AND g.voucher_id = $2
        ORDER BY g.debit DESC, g.credit ASC, coa.account_number`, [TENANT_ID, sale.id])).rows).toEqual([
        { account: '1100', debit: '8.000', credit: '0.000' },
        { account: '2300', debit: '5.000', credit: '0.000' },
        { account: '1200', debit: '3.000', credit: '0.000' },
        { account: '1100', debit: '0.000', credit: '8.000' },
        { account: '4100', debit: '0.000', credit: '8.000' },
      ])
      // The advance of the customer is debited exactly as much as it was
      // credited: the debit of the sale has the credit of the collection
      // before it.
      expect((await pglite.query(`SELECT COALESCE(SUM(debit),0)::text AS debit, COALESCE(SUM(credit),0)::text AS credit
        FROM gl_entries WHERE account_id = $1`, [accounts.advance])).rows).toEqual([
        { debit: '5.000', credit: '5.000' },
      ])
    } finally {
      await pglite.query('UPDATE accounting_settings SET auto_post_sales = false WHERE tenant_id = $1', [TENANT_ID])
    }
  })

  it('never opens a third refund request when the same excess is sent again with the same key', async () => {
    const appointmentId = randomUUID()
    const depositId = randomUUID()
    const gatewayId = randomUUID()
    await pglite.transaction(async tx => {
      await tx.query(`INSERT INTO service_appointments (id,tenant_id,branch_id,staff_user_id,customer_id,created_by,
        scheduled_date,scheduled_time,time_zone,offset_minutes,starts_at,blocked_until,duration_minutes,buffer_minutes,status)
        VALUES ($1,$2,$3,$4,$5,$4,'2099-01-05','09:00','UTC',0,'2099-01-05 09:00+00','2099-01-05 09:30+00',30,0,'arrived')`,
      [appointmentId, TENANT_ID, BRANCH_A, USER_OWNER, CUSTOMER_ID])
      await tx.query(`INSERT INTO service_appointment_lines (tenant_id,appointment_id,item_id,position,service_name,
        duration_minutes,buffer_minutes) VALUES ($1,$2,$3,1,'Blowout',30,0)`,
      [TENANT_ID, appointmentId, SERVICE_ITEM_ID])
      await tx.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,
        quoted_total,agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',10,8,'KWD','awaiting',$5)`,
      [depositId, TENANT_ID, appointmentId, CUSTOMER_ID, USER_OWNER])
      // The deposit was collected through a payment link: the money of the
      // receipt is the money of the bank, so the salon may pay an excess back
      // to the bank.
      await tx.query(`INSERT INTO gateway_transactions (id,tenant_id,owner_scope,provider,connection_id,order_ref,
        amount,currency,period_months,deposit_id,deposit_branch_id,deposit_expires_at,status,provider_transaction_id,succeeded_at)
        VALUES ($1::uuid,$2,'tenant','tap','fixture',$1::uuid::text,8,'KWD',NULL,$3,$4,
        now()+interval '1 hour','success',$1::uuid::text,now())`, [gatewayId, TENANT_ID, depositId, BRANCH_A])
      await tx.query(`INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
        branch_id,actor_id,actor_kind,method,gateway_transaction_id,posting_state,occurred_at)
        VALUES ($1,$2,1,gen_random_uuid(),'collect',8,'KWD',$3,$4,'staff','online',$5,'disabled',now())`,
      [TENANT_ID, depositId, BRANCH_A, USER_OWNER, gatewayId])
      await tx.query("UPDATE service_deposits SET state='held',collected=8,collecting_branch_id=$2 WHERE id=$1",
        [depositId, BRANCH_A])
      // The manager approved a refund of 4.000 that waits for its payout: the
      // deposit waits for a refund before the customer even arrives.
      await tx.query(`INSERT INTO service_deposit_refunds (id,tenant_id,deposit_id,operation_id,purpose,amount,currency,
        branch_id,requested_by,approved_by,reason,state) VALUES ($1,$2,$3,$4,'adjustment','4.000','KWD',$5,$6,$6,
        'Approved partial refund','due')`, [randomUUID(), TENANT_ID, depositId, randomUUID(), BRANCH_A, USER_OWNER])
      await tx.query("UPDATE service_deposits SET state='refund_due' WHERE id=$1", [depositId])
    })
    const appointment = { id: appointmentId, version: 1, depositVersion: 1 }
    const input = salePayload({ subtotal: 2, total: 2, tax: 0, amountPaid: 0, posOpeningEntryId: CASHIER_SHIFT_ID,
      appointment, cartItems: [{ itemId: SERVICE_ITEM_ID, name: 'Blowout', quantity: 1, unitPrice: 10, discount: 8,
        performers: [{ userId: USER_OWNER, shareBps: 10000 }] }] })
    // The excess of the sale is never deferred: the till has to choose how the
    // money leaves the salon. The attempt that carries no choice is refused,
    // and it leaves nothing behind.
    // Station 4.11 (Carbon round 4, finding 7): the refusal of the deposit of
    // the sale is mapped by the shared helper: the missing choice of the
    // cashier is an unprocessable answer (422), never a conflict (409).
    const unchosen = await createSale(makeRequest('http://localhost/api/sales', 'POST', input,
      { 'Idempotency-Key': randomUUID() }))
    expect({ status: unchosen.status, body: await unchosen.json() }).toMatchObject({
      status: 422, body: { code: 'DEPOSIT_EXCESS_REQUIRED' },
    })
    expect((await pglite.query('SELECT count(*)::int AS count FROM service_deposit_refunds WHERE deposit_id=$1',
      [depositId])).rows).toEqual([{ count: 1 }])
    expect((await pglite.query('SELECT count(*)::int AS count FROM sales WHERE tenant_id=$1', [TENANT_ID])).rows)
      .toEqual([{ count: 0 }])
    // The cashier chooses: the excess of 2.000 is paid back to the bank, the
    // way the receipt that funds it came in.
    const key = randomUUID()
    const send = () => createSale(makeRequest('http://localhost/api/sales', 'POST',
      { ...input, appointment: { ...appointment, excess: { method: 'bank_transfer', amount: '2.000' } } },
      { 'Idempotency-Key': key }))
    const sold = await send()
    const sale = await sold.json()
    expect({ status: sold.status }).toEqual({ status: 200 })
    // The excess of the sale joins the refund that was already open: the money
    // the salon still owes is the sum of the two open requests.
    expect(sale.depositRefundDue).toBe(true)
    expect(sale.depositRefundAmount).toBe('6.000')
    expect((await pglite.query(`SELECT purpose, amount, state FROM service_deposit_refunds WHERE deposit_id=$1
      ORDER BY purpose`, [depositId])).rows).toEqual([
      { purpose: 'adjustment', amount: '4.000', state: 'due' },
      { purpose: 'excess', amount: '2.000', state: 'due' },
    ])
    // The same key again: the sale is replayed and no third request is opened.
    const again = await send()
    const replay = await again.json()
    expect({ status: again.status, id: replay.id }).toEqual({ status: 200, id: sale.id })
    expect((await pglite.query('SELECT count(*)::int AS count FROM service_deposit_refunds WHERE deposit_id=$1',
      [depositId])).rows).toEqual([{ count: 2 }])
  })

  it('refuses an unchosen excess through POST, then preserves full commission and returns the settled invoice once', async () => {
    const [before] = (await pglite.query<{ balance: string }>('SELECT balance FROM customers WHERE id=$1', [CUSTOMER_ID])).rows
    const appointmentId = randomUUID()
    const depositId = randomUUID()
    const taxTemplate = randomUUID()
    await pglite.transaction(async tx => {
      await tx.query("INSERT INTO tax_templates (id,tenant_id,name) VALUES ($1,$2,'VAT')", [taxTemplate,TENANT_ID])
      await tx.query(`INSERT INTO tax_template_items (tenant_id,tax_template_id,tax_name,rate,included_in_price)
        VALUES ($1,$2,'VAT',5,false)`, [TENANT_ID,taxTemplate])
      await tx.query('UPDATE items SET tax_template_id=$2 WHERE id=$1', [SERVICE_ITEM_ID,taxTemplate])
      await tx.query(`INSERT INTO service_appointments (id,tenant_id,branch_id,staff_user_id,customer_id,created_by,
        scheduled_date,scheduled_time,time_zone,offset_minutes,starts_at,blocked_until,duration_minutes,buffer_minutes,status)
        VALUES ($1,$2,$3,$4,$5,$4,'2099-01-04','09:00','UTC',0,'2099-01-04 09:00+00','2099-01-04 09:30+00',30,0,'arrived')`,
      [appointmentId, TENANT_ID, BRANCH_A, USER_OWNER, CUSTOMER_ID])
      await tx.query(`INSERT INTO service_appointment_lines
        (tenant_id,appointment_id,item_id,position,service_name,duration_minutes,buffer_minutes)
        VALUES ($1,$2,$3,1,'Blowout',30,0)`, [TENANT_ID, appointmentId, SERVICE_ITEM_ID])
      await tx.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,
        quoted_total,agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',10,9,'KWD','awaiting',$5)`,
      [depositId, TENANT_ID, appointmentId, CUSTOMER_ID, USER_OWNER])
      await tx.query(`INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
        branch_id,actor_id,actor_kind,method,pos_opening_entry_id,posting_state,occurred_at)
        VALUES ($1,$2,1,gen_random_uuid(),'collect',9,'KWD',$3,$4,'staff','cash',$5,'disabled',now())`,
      [TENANT_ID, depositId, BRANCH_A, USER_OWNER, CASHIER_SHIFT_ID])
      await tx.query("UPDATE service_deposits SET state='held',collected=9,collecting_branch_id=$2 WHERE id=$1",
        [depositId, BRANCH_A])
    })
    const appointment = { id: appointmentId, version: 1, depositVersion: 1 }
    const input = salePayload({ subtotal: 8, total: 8.4, tax: 0.4, amountPaid: 0, posOpeningEntryId: CASHIER_SHIFT_ID,
      appointment, cartItems: [{ itemId: SERVICE_ITEM_ID, name: 'Blowout', quantity: 1, unitPrice: 10, discount: 2,
        performers: [{ userId: USER_OWNER, shareBps: 10000 }] }] })
    const send = (body: object) => createSale(makeRequest('http://localhost/api/sales', 'POST', body,
      { 'Idempotency-Key': randomUUID() }))
    const missing = await send(input)
    // Station 4.11 (Carbon round 4, finding 7): the missing choice of the
    // cashier is an unprocessable answer (422), never a conflict (409).
    expect({ status: missing.status, body: await missing.json() }).toMatchObject({
      status: 422, body: { code: 'DEPOSIT_EXCESS_REQUIRED' },
    })
    const sold = await send({ ...input, appointment: { ...appointment, excess: { method: 'credit', amount: '0.600' } } })
    const sale = await sold.json()
    expect({ status: sold.status, sale }).toMatchObject({ status: 200,
      sale: { appointmentAdvance: '8.400', taxAmount: '0.400' } })
    const [earn] = (await pglite.query('SELECT base_delta,commission_amount FROM salon_commission_entries WHERE event_sale_id=$1',
      [sale.id])).rows
    expect(earn).toEqual({ base_delta: '8.000', commission_amount: '0.800' })
    const voided = await voidSale(makeRequest(`http://localhost/api/sales/${sale.id}`, 'PUT', {}),
      { params: Promise.resolve({ id: sale.id }) })
    expect(await voided.json()).toMatchObject({ code: 'DEPOSIT_SALE_REQUIRES_RETURN' })
    const [line] = (await pglite.query<{ id: string }>('SELECT id FROM sale_items WHERE sale_id=$1', [sale.id])).rows
    const returnInput = { customerId: CUSTOMER_ID, warehouseId: WH_A, isReturn: true, returnAgainst: sale.id,
      refundMethod: 'credit', refundAmount: 8.4, subtotal: -8, discount: 0, tax: 0.4, total: -8.4,
      cartItems: [{ itemId: SERVICE_ITEM_ID, name: 'Blowout', quantity: -1, unitPrice: 10,
        discount: 2, originalSaleItemId: line.id }] }
    const returned = await send(returnInput)
    expect({ status: returned.status, body: await returned.json() }).toMatchObject({ status: 200 })
    const repeatedReturn = await send(returnInput)
    expect(repeatedReturn.status).toBeGreaterThanOrEqual(400)
    // Station 4.11: the money of the deposit goes back to the deposit and
    // waits there for the choice of the staff: the return never credits it to
    // the customer (FR-029). The credit of the customer only carries the
    // 0.600 of the excess of the checkout.
    expect((await pglite.query('SELECT (balance-$2::numeric)::text AS delta FROM customers WHERE id=$1',
      [CUSTOMER_ID, before.balance])).rows).toEqual([{ delta: '0.600' }])
    // The sale was paid with the deposit: when it is returned, the money of the
    // deposit goes back to the deposit (owner decision of 2026-12-18), and the
    // salon decides afterwards how it is paid out.
    expect((await pglite.query(`SELECT kind,count(*)::int AS count FROM service_deposit_events
      WHERE deposit_id=$1 GROUP BY kind ORDER BY kind`, [depositId])).rows).toEqual([
      { kind: 'apply', count: 1 }, { kind: 'collect', count: 1 }, { kind: 'credit', count: 1 },
      { kind: 'unapply', count: 1 },
    ])
    // The deposit waits in 'refund_due' with one open request of purpose
    // 'return': the money of the deposit is owed to the customer again, and the
    // drawer never paid it.
    expect((await pglite.query('SELECT state, applied, refund_reserved FROM service_deposits WHERE id=$1',
      [depositId])).rows).toEqual([{ state: 'refund_due', applied: '0.000', refund_reserved: '8.400' }])
    expect((await pglite.query(`SELECT purpose, amount, state FROM service_deposit_refunds WHERE deposit_id=$1
      ORDER BY purpose`, [depositId])).rows).toEqual([
      { purpose: 'return', amount: '8.400', state: 'due' },
    ])
  })

  // Station 4.11: the money of a deposit is money of the customer. A return
  // gives the deposit share back to the deposit, where it waits for the
  // choice of the staff, and only the part of the return that no deposit
  // funded follows the path of station 3.4. The money of the customer is
  // therefore counted exactly once: what the salon still holds for them.
  it.each([
    { label: 'a sale paid by the deposit alone', day: '2099-01-06', deposit: '8.000', cash: '0.000', credit: '0.000',
      paid: '8.000', creditDelta: '0.000', refundedNow: 0, depositBack: 8 },
    { label: 'a sale paid by the deposit and cash on top', day: '2099-01-07', deposit: '6.000', cash: '2.000',
      credit: '0.000', paid: '8.000', creditDelta: '2.000', refundedNow: 2, depositBack: 6 },
    { label: 'a sale paid by the deposit and the store credit of the customer on top', day: '2099-01-08',
      deposit: '6.000', cash: '0.000', credit: '2.000', paid: '6.000', creditDelta: '0.000', refundedNow: 2, depositBack: 6 },
  ])('gives the customer back exactly the money of $label', async ({ day, deposit, cash, credit, paid, creditDelta,
    refundedNow, depositBack }) => {
    const appointmentId = randomUUID()
    const depositId = randomUUID()
    await pglite.query('UPDATE items SET tax_template_id = NULL WHERE id = $1', [SERVICE_ITEM_ID])
    await pglite.transaction(async tx => {
      await tx.query(`INSERT INTO service_appointments (id,tenant_id,branch_id,staff_user_id,customer_id,created_by,
        scheduled_date,scheduled_time,time_zone,offset_minutes,starts_at,blocked_until,duration_minutes,buffer_minutes,status)
        VALUES ($1,$2,$3,$4,$5,$4,$6::date,'09:00','UTC',0,($6::text || ' 09:00+00')::timestamptz,($6::text || ' 09:30+00')::timestamptz,30,0,'arrived')`,
      [appointmentId, TENANT_ID, BRANCH_A, USER_OWNER, CUSTOMER_ID, day])
      await tx.query(`INSERT INTO service_appointment_lines (tenant_id,appointment_id,item_id,position,service_name,
        duration_minutes,buffer_minutes) VALUES ($1,$2,$3,1,'Blowout',30,0)`,
      [TENANT_ID, appointmentId, SERVICE_ITEM_ID])
      await tx.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,
        quoted_total,agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',10,$5,'KWD','awaiting',$6)`,
      [depositId, TENANT_ID, appointmentId, CUSTOMER_ID, deposit, USER_OWNER])
      await tx.query(`INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
        branch_id,actor_id,actor_kind,method,pos_opening_entry_id,posting_state,occurred_at)
        VALUES ($1,$2,1,gen_random_uuid(),'collect',$3,'KWD',$4,$5,'staff','cash',$6,'disabled',now())`,
      [TENANT_ID, depositId, deposit, BRANCH_A, USER_OWNER, CASHIER_SHIFT_ID])
      await tx.query("UPDATE service_deposits SET state='held',collected=$3,collecting_branch_id=$2 WHERE id=$1",
      [depositId, BRANCH_A, deposit])
    })
    // The store credit the customer spends on the sale is their own money: it
    // starts and ends in their balance, so it is not money the salon took from
    // outside. The balance of the customer starts empty, so the claim of the
    // customer after the return is read without anything of an earlier test.
    await pglite.query('UPDATE customers SET balance=$2 WHERE id=$1', [CUSTOMER_ID, credit])
    const [before] = (await pglite.query<{ balance: string }>('SELECT balance FROM customers WHERE id=$1',
      [CUSTOMER_ID])).rows
    const appointment = { id: appointmentId, version: 1, depositVersion: 1 }
    const input = salePayload({ subtotal: 8, total: 8, tax: 0, amountPaid: Number(cash), creditAmount: Number(credit),
      posOpeningEntryId: CASHIER_SHIFT_ID, appointment,
      cartItems: [{ itemId: SERVICE_ITEM_ID, name: 'Blowout', quantity: 1, unitPrice: 10, discount: 2,
        performers: [{ userId: USER_OWNER, shareBps: 10000 }] }] })
    const sold = await createSale(makeRequest('http://localhost/api/sales', 'POST', input,
      { 'Idempotency-Key': randomUUID() }))
    const sale = await sold.json()
    expect({ status: sold.status }).toEqual({ status: 200 })
    // The deposit pays the bill first: the rest of it is what the customer
    // pays in cash or with the store credit of the salon.
    expect(sale.appointmentAdvance).toBe(deposit)
    const [line] = (await pglite.query<{ id: string }>('SELECT id FROM sale_items WHERE sale_id=$1', [sale.id])).rows
    const returnInput = { customerId: CUSTOMER_ID, warehouseId: WH_A, isReturn: true, returnAgainst: sale.id,
      refundMethod: 'credit', refundAmount: 8, subtotal: -8, discount: 0, tax: 0, total: -8,
      cartItems: [{ itemId: SERVICE_ITEM_ID, name: 'Blowout', quantity: -1, unitPrice: 10, discount: 2,
        originalSaleItemId: line.id }] }
    const returned = await createSale(makeRequest('http://localhost/api/sales', 'POST', returnInput,
      { 'Idempotency-Key': randomUUID() }))
    const returnSale = await returned.json()
    expect({ status: returned.status }).toEqual({ status: 200 })
    // The answer of the return tells the cashier what is paid back now and
    // what went back to the deposit: the two never overlap.
    expect({ refundAmount: returnSale.refundAmount, depositReturned: returnSale.depositReturned })
      .toEqual({ refundAmount: refundedNow, depositReturned: depositBack })
    // The claim of the customer: the credit they hold, the money of the
    // deposit that is free, and the money of the deposit that an open request
    // has already claimed.
    const [claim] = (await pglite.query<{
      credit_delta: string; remaining: string; free: string; reserved: string; state: string
      total_claim: string; claim: string
    }>(`SELECT
      (c.balance - $2::numeric)::text AS credit_delta,
      (d.collected - d.applied - d.refunded - d.credited)::text AS remaining,
      (d.collected - d.applied - d.refunded - d.credited - d.refund_reserved)::text AS free,
      d.refund_reserved::text AS reserved, d.state,
      (c.balance + (d.collected - d.applied - d.refunded - d.credited))::text AS total_claim,
      ((c.balance - $2::numeric) + (d.collected - d.applied - d.refunded - d.credited - d.refund_reserved)
        + d.refund_reserved)::text AS claim
      FROM customers c JOIN service_deposits d ON d.id = $3 WHERE c.id = $1`,
    [CUSTOMER_ID, before.balance, depositId])).rows
    // The money of the deposit waits in the deposit for the choice of the
    // staff: it is free money of nobody and it is claimed by the request of
    // the return.
    expect({ remaining: claim.remaining, free: claim.free, reserved: claim.reserved, state: claim.state })
      .toEqual({ remaining: deposit, free: '0.000', reserved: deposit, state: 'refund_due' })
    expect((await pglite.query(`SELECT purpose, amount, state FROM service_deposit_refunds WHERE deposit_id=$1`,
      [depositId])).rows).toEqual([{ purpose: 'return', amount: deposit, state: 'due' }])
    // No money left the drawer for the deposit share.
    expect((await pglite.query(`SELECT count(*)::int AS count FROM service_deposit_events
      WHERE deposit_id=$1 AND kind='refund'`, [depositId])).rows).toEqual([{ count: 0 }])
    // The money the salon took from the customer is the money it still holds
    // for them, counted exactly once.
    expect(claim.credit_delta).toBe(creditDelta)
    expect(claim.claim).toBe(paid)
    expect(claim.total_claim).toBe('8.000')
  })
})
