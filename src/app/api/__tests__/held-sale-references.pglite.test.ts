/** @jest-environment node */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq, sql } from 'drizzle-orm'
import { NextRequest } from 'next/server'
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
import { closeAllPools, db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { GET as listHeldSales, POST as createHeldSale } from '@/app/api/held-sales/route'
import { PUT as updateHeldSale } from '@/app/api/held-sales/[id]/route'

// Station 1.8: the branch of the company that the fixtures below use.
const BRANCH_A = 'b0000000-0000-4000-8000-000000000001'
const BRANCH_B = 'b0000000-0000-4000-8000-000000000002'

const mockAuthWithCompany = authWithCompany as jest.Mock

interface TenantFixture {
  tenantId: string
  slug: string
  name: string
  email: string
  userId: string
  warehouseId: string
  customerId: string
  vehicleId: string
  itemId: string
  plate: string
  branchId: string
}

const TENANT_A: TenantFixture = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  branchId: BRANCH_A,
  slug: 'hold-ref-a',
  name: 'Hold Ref A',
  email: 'owner-a@example.com',
  userId: '22222222-2222-4222-8222-222222222221',
  warehouseId: '33333333-3333-4333-8333-333333333331',
  customerId: '44444444-4444-4444-8444-444444444441',
  vehicleId: '55555555-5555-4555-8555-555555555551',
  itemId: '66666666-6666-4666-8666-666666666661',
  plate: 'KWT-101',
}

const TENANT_B: TenantFixture = {
  tenantId: '11111111-1111-4111-8111-111111111112',
  branchId: BRANCH_B,
  slug: 'hold-ref-b',
  name: 'Hold Ref B',
  email: 'owner-b@example.com',
  userId: '22222222-2222-4222-8222-222222222222',
  warehouseId: '33333333-3333-4333-8333-333333333332',
  customerId: '44444444-4444-4444-8444-444444444442',
  vehicleId: '55555555-5555-4555-8555-555555555552',
  itemId: '66666666-6666-4666-8666-666666666662',
  plate: 'KWT-202',
}

function buildSession(tenant: TenantFixture) {
  return {
    user: {
      id: tenant.userId,
      accountId: null,
      email: tenant.email,
      name: 'Owner',
      role: 'owner',
      tenantId: tenant.tenantId,
      tenantSlug: tenant.slug,
      tenantName: tenant.name,
      businessType: 'auto_service',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

async function seedTenant(tenant: TenantFixture) {
  await db.insert(schema.tenants).values({
    id: tenant.tenantId,
    name: tenant.name,
    slug: tenant.slug,
    email: tenant.email,
    currency: 'KWD',
    businessType: 'auto_service',
  })
  // Station 1.8: every operational row carries a branch stamp, so the
  // fixture seeds the default hierarchy of the company first.
  await db.insert(schema.activities).values({
    id: tenant.branchId,
    tenantId: tenant.tenantId,
    name: 'retail',
    businessType: 'retail',
    isDefault: true,
    isActive: true,
  })
  await db.insert(schema.branches).values({
    id: tenant.branchId,
    tenantId: tenant.tenantId,
    activityId: tenant.branchId,
    name: 'Main',
    code: 'MAIN',
    isDefault: true,
    isActive: true,
  })


  await db.insert(schema.users).values({
    id: tenant.userId,
    tenantId: tenant.tenantId,
    email: tenant.email,
    passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
    fullName: 'Owner',
    role: 'owner',
  })

  await db.insert(schema.warehouses).values({
    id: tenant.warehouseId,
    tenantId: tenant.tenantId,
    branchId: tenant.branchId,
    name: 'Main',
    code: `MAIN-${tenant.slug}`,
    isDefault: true,
  })

  await db.insert(schema.customers).values({
    id: tenant.customerId,
    tenantId: tenant.tenantId,
    name: `Customer ${tenant.slug}`,
    balance: '0.000',
  })

  await db.insert(schema.vehicles).values({
    id: tenant.vehicleId,
    tenantId: tenant.tenantId,
    customerId: tenant.customerId,
    make: 'Toyota',
    model: 'Camry',
    year: 2023,
    licensePlate: tenant.plate,
  })

  await db.insert(schema.items).values({
    id: tenant.itemId,
    tenantId: tenant.tenantId,
    name: 'Oil Filter',
    sku: `FLT-${tenant.slug}`,
    costPrice: '2.000',
    sellingPrice: '5.000',
    trackStock: true,
  })
}

function holdBody(tenant: TenantFixture, overrides: Record<string, unknown> = {}) {
  return {
    customerId: tenant.customerId,
    vehicleId: tenant.vehicleId,
    warehouseId: tenant.warehouseId,
    cartItems: [
      { itemId: tenant.itemId, name: 'Oil Filter', quantity: 2, unitPrice: 5, total: 10 },
    ],
    subtotal: 10,
    notes: 'Waiting for customer',
    ...overrides,
  }
}

function postHoldRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest('http://localhost/api/held-sales', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function putHoldRequest(id: string, body: Record<string, unknown>): NextRequest {
  return new NextRequest(`http://localhost/api/held-sales/${id}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('held-sales tenant references and expiry renewal (F6, F7, PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    await seedTenant(TENANT_A)
    await seedTenant(TENANT_B)
  }, 240_000)

  beforeEach(async () => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_A))
    await db.delete(schema.heldSales)
  })

  afterAll(async () => {
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  it.each([
    { field: 'customer', override: { customerId: TENANT_B.customerId }, error: 'Invalid customer' },
    { field: 'vehicle', override: { vehicleId: TENANT_B.vehicleId }, error: 'Invalid vehicle' },
    { field: 'warehouse', override: { warehouseId: TENANT_B.warehouseId }, error: 'Invalid warehouse' },
  ] as const)(
    'POST /api/held-sales rejects a $field of another tenant with 400 and saves nothing (F6)',
    async ({ override, error }) => {
      const res = await createHeldSale(postHoldRequest(holdBody(TENANT_A, override)))

      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error })
      expect(await db.select().from(schema.heldSales)).toHaveLength(0)
    },
  )

  it.each([
    { field: 'customer', override: { customerId: TENANT_B.customerId }, error: 'Invalid customer' },
    { field: 'vehicle', override: { vehicleId: TENANT_B.vehicleId }, error: 'Invalid vehicle' },
    { field: 'warehouse', override: { warehouseId: TENANT_B.warehouseId }, error: 'Invalid warehouse' },
  ] as const)(
    'PUT /api/held-sales/[id] rejects a $field of another tenant with 400 and leaves the hold unchanged (F6)',
    async ({ override, error }) => {
      const originalExpiresAt = new Date(Date.now() + 60 * 60 * 1000)
      const [existing] = await db
        .insert(schema.heldSales)
        .values({
          tenantId: TENANT_A.tenantId,
          branchId: TENANT_A.branchId,
          holdNumber: 'HOLD-0001',
          customerId: TENANT_A.customerId,
          vehicleId: TENANT_A.vehicleId,
          warehouseId: TENANT_A.warehouseId,
          cartItems: [{ itemId: TENANT_A.itemId, name: 'Oil Filter', quantity: 2, unitPrice: 5, total: 10 }],
          subtotal: '10.000',
          notes: 'Original note',
          heldBy: TENANT_A.userId,
          expiresAt: originalExpiresAt,
        })
        .returning()

      const res = await updateHeldSale(
        putHoldRequest(
          existing.id,
          holdBody(TENANT_A, {
            ...override,
            subtotal: 99,
            notes: 'Tampered note',
            // R2: the revision of the hold that is updated.
            heldSaleRevision: existing.expiresAt.toISOString(),
          }),
        ),
        { params: Promise.resolve({ id: existing.id }) },
      )

      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error })

      const [unchanged] = await db
        .select()
        .from(schema.heldSales)
        .where(eq(schema.heldSales.id, existing.id))
      expect(unchanged.customerId).toBe(TENANT_A.customerId)
      expect(unchanged.vehicleId).toBe(TENANT_A.vehicleId)
      expect(unchanged.warehouseId).toBe(TENANT_A.warehouseId)
      expect(unchanged.subtotal).toBe('10.000')
      expect(unchanged.notes).toBe('Original note')
      expect(unchanged.expiresAt.getTime()).toBe(existing.expiresAt.getTime())
    },
  )

  it('accepts own-tenant customer, vehicle, and warehouse on POST and PUT /api/held-sales (F6)', async () => {
    const postRes = await createHeldSale(postHoldRequest(holdBody(TENANT_A)))
    expect(postRes.status).toBe(200)
    const created = (await postRes.json()) as {
      id: string
      customerId: string | null
      vehicleId: string | null
      warehouseId: string | null
      customerName: string | null
      vehiclePlate: string | null
      expiresAt: string
    }
    expect(created.customerId).toBe(TENANT_A.customerId)
    expect(created.vehicleId).toBe(TENANT_A.vehicleId)
    expect(created.warehouseId).toBe(TENANT_A.warehouseId)
    expect(created.customerName).toBe(`Customer ${TENANT_A.slug}`)
    expect(created.vehiclePlate).toBe(TENANT_A.plate)

    const putRes = await updateHeldSale(
      putHoldRequest(
        created.id,
        holdBody(TENANT_A, {
          cartItems: [
            { itemId: TENANT_A.itemId, name: 'Oil Filter', quantity: 3, unitPrice: 5, total: 15 },
          ],
          subtotal: 15,
          notes: 'Updated own-tenant hold',
          // R2: the revision of the hold that is updated.
          heldSaleRevision: created.expiresAt,
        }),
      ),
      { params: Promise.resolve({ id: created.id }) },
    )
    expect(putRes.status).toBe(200)
    const updated = (await putRes.json()) as {
      id: string
      customerId: string | null
      vehicleId: string | null
      warehouseId: string | null
      subtotal: string
      notes: string | null
    }
    expect(updated.id).toBe(created.id)
    expect(updated.customerId).toBe(TENANT_A.customerId)
    expect(updated.vehicleId).toBe(TENANT_A.vehicleId)
    expect(updated.warehouseId).toBe(TENANT_A.warehouseId)
    expect(updated.subtotal).toBe('15.000')
    expect(updated.notes).toBe('Updated own-tenant hold')
  })

  it.each([
    { label: 'default 24h expiry', expirationHours: undefined, expectedHours: 24 },
    { label: 'explicit expirationHours', expirationHours: 12, expectedHours: 12 },
  ])(
    'renews expires_at on PUT of an expired hold ($label) so GET /api/held-sales lists it again (F7)',
    async ({ expirationHours, expectedHours }) => {
      const [expiredHold] = await db
        .insert(schema.heldSales)
        .values({
          tenantId: TENANT_A.tenantId,
          branchId: TENANT_A.branchId,
          holdNumber: 'HOLD-0001',
          customerId: TENANT_A.customerId,
          warehouseId: TENANT_A.warehouseId,
          cartItems: [{ itemId: TENANT_A.itemId, name: 'Oil Filter', quantity: 1, unitPrice: 5, total: 5 }],
          subtotal: '5.000',
          heldBy: TENANT_A.userId,
          expiresAt: new Date(Date.now() - 60 * 60 * 1000),
        })
        .returning()

      const beforeListRes = await listHeldSales(new NextRequest('http://localhost/api/held-sales'))
      expect(beforeListRes.status).toBe(200)
      expect(await beforeListRes.json()).toEqual([])

      const putRes = await updateHeldSale(
        putHoldRequest(
          expiredHold.id,
          holdBody(TENANT_A, {
            vehicleId: null,
            ...(expirationHours !== undefined ? { expirationHours } : {}),
            // R2: the revision of the hold that is updated.
            heldSaleRevision: expiredHold.expiresAt.toISOString(),
          }),
        ),
        { params: Promise.resolve({ id: expiredHold.id }) },
      )
      expect(putRes.status).toBe(200)

      const [dbExpiry] = await db
        .select({
          secondsAhead: sql<number>`EXTRACT(EPOCH FROM (${schema.heldSales.expiresAt} - NOW()))::double precision`,
        })
        .from(schema.heldSales)
        .where(eq(schema.heldSales.id, expiredHold.id))

      expect(dbExpiry.secondsAhead).toBeGreaterThan((expectedHours - 1) * 3600)
      expect(dbExpiry.secondsAhead).toBeLessThan((expectedHours + 1) * 3600)

      const afterListRes = await listHeldSales(new NextRequest('http://localhost/api/held-sales'))
      expect(afterListRes.status).toBe(200)
      const listed = (await afterListRes.json()) as Array<{ id: string }>
      expect(listed).toHaveLength(1)
      expect(listed[0].id).toBe(expiredHold.id)
    },
  )

  it('enforces heldSaleRevision on re-hold PUT: succeeds and returns new expiresAt for current revision, 409 for stale revision (R2)', async () => {
    const postRes = await createHeldSale(postHoldRequest(holdBody(TENANT_A, { expirationHours: 1 })))
    expect(postRes.status).toBe(200)
    const created = (await postRes.json()) as { id: string; expiresAt: string }
    const initialRevision = created.expiresAt

    const validPutRes = await updateHeldSale(
      putHoldRequest(
        created.id,
        holdBody(TENANT_A, {
          cartItems: [{ itemId: TENANT_A.itemId, name: 'Oil Filter', quantity: 3, unitPrice: 5, total: 15 }],
          subtotal: 15,
          notes: 'Updated with current revision',
          heldSaleRevision: initialRevision,
        }),
      ),
      { params: Promise.resolve({ id: created.id }) },
    )
    expect(validPutRes.status).toBe(200)
    const updated = (await validPutRes.json()) as { id: string; subtotal: string; notes: string | null; expiresAt: string }
    expect(updated.subtotal).toBe('15.000')
    expect(updated.notes).toBe('Updated with current revision')
    expect(typeof updated.expiresAt).toBe('string')
    expect(new Date(updated.expiresAt).getTime()).toBeGreaterThan(new Date(initialRevision).getTime())

    const stalePutRes = await updateHeldSale(
      putHoldRequest(
        created.id,
        holdBody(TENANT_A, {
          cartItems: [{ itemId: TENANT_A.itemId, name: 'Oil Filter', quantity: 9, unitPrice: 5, total: 45 }],
          subtotal: 45,
          notes: 'Stale overwrite attempt',
          heldSaleRevision: initialRevision,
        }),
      ),
      { params: Promise.resolve({ id: created.id }) },
    )
    expect(stalePutRes.status).toBe(409)
    expect(await stalePutRes.json()).toEqual({ error: 'Held sale was changed by another cashier' })

    const [dbHold] = await db
      .select()
      .from(schema.heldSales)
      .where(eq(schema.heldSales.id, created.id))
    expect(dbHold.subtotal).toBe('15.000')
    expect(dbHold.notes).toBe('Updated with current revision')
    expect(dbHold.expiresAt.toISOString()).toBe(updated.expiresAt)
  })
})
