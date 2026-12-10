/** @jest-environment node */

/**
 * QA-008: the staff list of the company is a staff read (Manage Users).
 * QA-022 / QA-035: the purchases, the suppliers and the purchase orders are a
 * purchasing read (Manage Purchases).
 *
 * A cashier, a technician and a POS user hold neither permission and get a 403
 * on every one of those reads; a purchasing role reads them.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[]
  ) => Promise<unknown>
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

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
  logInfo: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
  broadcastAccountChange: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { GET as listUsers } from '@/app/api/users/route'
import { GET as listPurchases } from '@/app/api/purchases/route'
import { GET as getPurchase } from '@/app/api/purchases/[id]/route'
import { GET as listSuppliers } from '@/app/api/suppliers/route'
import { GET as getSupplier } from '@/app/api/suppliers/[id]/route'
import { GET as listPurchaseOrders } from '@/app/api/purchase-orders/route'
import { GET as getPurchaseOrder } from '@/app/api/purchase-orders/[id]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const ACT_ID = '22222222-2222-4222-8222-222222222221'
const BRANCH_ID = '33333333-3333-4333-8333-333333333331'
const WAREHOUSE_ID = '44444444-4444-4444-8444-444444444441'
const SUPPLIER_ID = '55555555-5555-4555-8555-555555555551'
const PURCHASE_ID = '66666666-6666-4666-8666-666666666661'
const ORDER_ID = '77777777-7777-4777-8777-777777777771'

type SeedRole = 'owner' | 'manager' | 'purchase_manager' | 'cashier' | 'technician' | 'pos_user'

const USER_IDS: Record<SeedRole, string> = {
  owner: '88888888-8888-4888-8888-888888888881',
  manager: '88888888-8888-4888-8888-888888888882',
  purchase_manager: '88888888-8888-4888-8888-888888888883',
  cashier: '88888888-8888-4888-8888-888888888884',
  technician: '88888888-8888-4888-8888-888888888885',
  pos_user: '88888888-8888-4888-8888-888888888886',
}

const DENIED_ROLES = ['cashier', 'technician', 'pos_user'] as const

function actAs(role: SeedRole) {
  const userId = USER_IDS[role]
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${role}@reads.test`,
      name: `User ${role}`,
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'reads-test',
      tenantName: 'Reads Co',
      businessType: 'auto_service',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

function getReq(url: string): NextRequest {
  return new NextRequest(url, { method: 'GET' })
}

describe('QA-008 / QA-022 / QA-035: staff and purchasing reads need a permission (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    process.env.DATABASE_APP_ROLE = 'app_user'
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
    __resetAppRoleCheckForTests()

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({
        id: TENANT_ID,
        name: 'Reads Co',
        slug: 'reads-test',
        email: 'owner@reads.test',
        businessType: 'auto_service',
      })
      await tx.insert(schema.activities).values({
        id: ACT_ID,
        tenantId: TENANT_ID,
        name: 'Main',
        businessType: 'auto_service',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.branches).values({
        id: BRANCH_ID,
        tenantId: TENANT_ID,
        activityId: ACT_ID,
        name: 'Branch A',
        code: 'BR-A',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.warehouses).values({
        id: WAREHOUSE_ID,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        name: 'WH A',
        code: 'WH-A',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.users).values(
        (Object.entries(USER_IDS) as Array<[SeedRole, string]>).map(([role, id]) => ({
          id,
          tenantId: TENANT_ID,
          email: `${role}@reads.test`,
          passwordHash: 'hash',
          fullName: `User ${role}`,
          role,
          accessMode: 'company',
          isActive: true,
        }))
      )
      await tx.insert(schema.suppliers).values({ id: SUPPLIER_ID, tenantId: TENANT_ID, name: 'Sup 1' })
      await tx.insert(schema.purchases).values({
        id: PURCHASE_ID,
        tenantId: TENANT_ID,
        purchaseNo: 'PI-20261210-001',
        branchId: BRANCH_ID,
        supplierId: SUPPLIER_ID,
        warehouseId: WAREHOUSE_ID,
      })
      await tx.insert(schema.purchaseOrders).values({
        id: ORDER_ID,
        tenantId: TENANT_ID,
        orderNo: 'PO-20261210-001',
        branchId: BRANCH_ID,
        supplierId: SUPPLIER_ID,
        warehouseId: WAREHOUSE_ID,
      })
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    process.env.DATABASE_APP_ROLE = 'app_user'
  })

  describe('QA-008: GET /api/users', () => {
    it.each(DENIED_ROLES)('%s is refused with 403', async (role) => {
      actAs(role)
      const res = await listUsers(getReq('http://localhost/api/users'))
      expect(res.status).toBe(403)
    })

    it('a manager reads the staff list', async () => {
      actAs('manager')
      const res = await listUsers(getReq('http://localhost/api/users'))
      expect(res.status).toBe(200)
    })
  })

  describe('QA-022 / QA-035: purchasing reads', () => {
    const cases: Array<{ name: string; call: () => Promise<Response | undefined> }> = [
      { name: 'GET /api/purchases', call: () => listPurchases(getReq('http://localhost/api/purchases')) },
      {
        name: 'GET /api/purchases/[id]',
        call: () =>
          getPurchase(getReq(`http://localhost/api/purchases/${PURCHASE_ID}`), {
            params: Promise.resolve({ id: PURCHASE_ID }),
          }),
      },
      { name: 'GET /api/suppliers', call: () => listSuppliers(getReq('http://localhost/api/suppliers')) },
      {
        name: 'GET /api/suppliers/[id]',
        call: () =>
          getSupplier(getReq(`http://localhost/api/suppliers/${SUPPLIER_ID}`), {
            params: Promise.resolve({ id: SUPPLIER_ID }),
          }),
      },
      {
        name: 'GET /api/purchase-orders',
        call: () => listPurchaseOrders(getReq('http://localhost/api/purchase-orders')),
      },
      {
        name: 'GET /api/purchase-orders/[id]',
        call: () =>
          getPurchaseOrder(getReq(`http://localhost/api/purchase-orders/${ORDER_ID}`), {
            params: Promise.resolve({ id: ORDER_ID }),
          }),
      },
    ]

    describe.each(DENIED_ROLES)('%s', (role) => {
      it.each(cases)('$name is refused with 403', async ({ call }) => {
        actAs(role)
        const res = await call()
        expect(res).toBeDefined()
        expect(res!.status).toBe(403)
      })
    })

    describe('a purchasing role', () => {
      it.each(cases)('$name answers 200', async ({ call }) => {
        actAs('purchase_manager')
        const res = await call()
        expect(res).toBeDefined()
        expect(res!.status).toBe(200)
      })
    })
  })
})
