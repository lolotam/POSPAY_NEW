/** @jest-environment node */

/**
 * QA-008: the staff list of the company is a staff read (Manage Users).
 * QA-022 / QA-035: the purchases, the suppliers and the purchase orders are a
 * purchasing read (Manage Purchases).
 *
 * A cashier, a technician and a POS user hold neither permission and get a 403
 * on every one of those reads; a purchasing role reads them.
 *
 * The sub-reads of the same resources answer the same way: the row of a person,
 * the assignments of a person, the lines of an invoice, the payments of an
 * invoice, the costs of a supplier, the receipt of a purchase and the
 * quotations carry the very columns the gates above protect. Every record of
 * these cases exists, so a 403 is a refusal of the permission and never a 404.
 *
 * The pickers of the screens that need no purchasing permission read the
 * directory and the supplier options instead: the options answer the id and the
 * name only, and refuse a cashier, a technician and a POS user.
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
import { GET as getUser } from '@/app/api/users/[id]/route'
import { GET as getUserWarehouses } from '@/app/api/users/[id]/warehouses/route'
import { GET as listPurchases } from '@/app/api/purchases/route'
import { GET as getPurchase } from '@/app/api/purchases/[id]/route'
import { GET as getPurchaseItems } from '@/app/api/purchases/[id]/items/route'
import { GET as getPurchasePayments } from '@/app/api/purchases/[id]/payments/route'
import { GET as listSuppliers } from '@/app/api/suppliers/route'
import { GET as getSupplier } from '@/app/api/suppliers/[id]/route'
import { GET as getSupplierItemCosts } from '@/app/api/suppliers/[id]/item-costs/route'
import { GET as getSupplierOptions } from '@/app/api/suppliers/options/route'
import { GET as listPurchaseOrders } from '@/app/api/purchase-orders/route'
import { GET as getPurchaseOrder } from '@/app/api/purchase-orders/[id]/route'
import { GET as getPurchaseOrderItems } from '@/app/api/purchase-orders/[id]/items/route'
import { GET as getPurchaseReceipt } from '@/app/api/purchase-receipts/[id]/route'
import { GET as listSupplierQuotations } from '@/app/api/supplier-quotations/route'
import { GET as getSupplierQuotation } from '@/app/api/supplier-quotations/[id]/route'
import { GET as getItemSupplierCosts } from '@/app/api/items/[id]/supplier-costs/route'
import { GET as getItemCostHistory } from '@/app/api/items/[id]/cost-history/route'
import { GET as getPosProfileUsers } from '@/app/api/pos-profiles/[id]/users/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const ACT_ID = '22222222-2222-4222-8222-222222222221'
const BRANCH_ID = '33333333-3333-4333-8333-333333333331'
const WAREHOUSE_ID = '44444444-4444-4444-8444-444444444441'
const SUPPLIER_ID = '55555555-5555-4555-8555-555555555551'
const PURCHASE_ID = '66666666-6666-4666-8666-666666666661'
const ORDER_ID = '77777777-7777-4777-8777-777777777771'
const ITEM_ID = '99999999-9999-4999-8999-999999999991'
const PROFILE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const RECEIPT_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'
const QUOTATION_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1'

type SeedRole =
  | 'owner'
  | 'manager'
  | 'purchase_manager'
  | 'accounts_manager'
  | 'stock_manager'
  | 'cashier'
  | 'technician'
  | 'pos_user'

const USER_IDS: Record<SeedRole, string> = {
  owner: '88888888-8888-4888-8888-888888888881',
  manager: '88888888-8888-4888-8888-888888888882',
  purchase_manager: '88888888-8888-4888-8888-888888888883',
  cashier: '88888888-8888-4888-8888-888888888884',
  technician: '88888888-8888-4888-8888-888888888885',
  pos_user: '88888888-8888-4888-8888-888888888886',
  accounts_manager: '88888888-8888-4888-8888-888888888887',
  stock_manager: '88888888-8888-4888-8888-888888888888',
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
      await tx.insert(schema.items).values({ id: ITEM_ID, tenantId: TENANT_ID, name: 'Item 1' })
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
      await tx.insert(schema.posProfiles).values({
        id: PROFILE_ID,
        tenantId: TENANT_ID,
        name: 'Register A',
        branchId: BRANCH_ID,
        warehouseId: WAREHOUSE_ID,
      })
      await tx.insert(schema.purchaseReceipts).values({
        id: RECEIPT_ID,
        tenantId: TENANT_ID,
        receiptNo: 'GRN-20261210-001',
        warehouseId: WAREHOUSE_ID,
        supplierId: SUPPLIER_ID,
        receiptDate: '2026-12-10',
      })
      await tx.insert(schema.supplierQuotations).values({
        id: QUOTATION_ID,
        tenantId: TENANT_ID,
        quotationNo: 'QT-20261210-001',
        supplierId: SUPPLIER_ID,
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

  describe('QA-008 / QA-022 / QA-035: the sub-reads of the same resources', () => {
    // Every record of these cases exists, so the 403 is the refusal of the
    // permission and never the answer of a row that is not there.
    const cases: Array<{ name: string; call: () => Promise<Response | undefined> }> = [
      {
        name: 'GET /api/users/[id]',
        call: () =>
          getUser(getReq(`http://localhost/api/users/${USER_IDS.cashier}`), {
            params: Promise.resolve({ id: USER_IDS.cashier }),
          }),
      },
      {
        name: 'GET /api/users/[id]/warehouses',
        call: () =>
          getUserWarehouses(getReq(`http://localhost/api/users/${USER_IDS.cashier}/warehouses`), {
            params: Promise.resolve({ id: USER_IDS.cashier }),
          }),
      },
      {
        name: 'GET /api/pos-profiles/[id]/users',
        call: () =>
          getPosProfileUsers(getReq(`http://localhost/api/pos-profiles/${PROFILE_ID}/users`), {
            params: Promise.resolve({ id: PROFILE_ID }),
          }),
      },
      {
        name: 'GET /api/purchases/[id]/items',
        call: () =>
          getPurchaseItems(getReq(`http://localhost/api/purchases/${PURCHASE_ID}/items`), {
            params: Promise.resolve({ id: PURCHASE_ID }),
          }),
      },
      {
        name: 'GET /api/purchase-orders/[id]/items',
        call: () =>
          getPurchaseOrderItems(getReq(`http://localhost/api/purchase-orders/${ORDER_ID}/items`), {
            params: Promise.resolve({ id: ORDER_ID }),
          }),
      },
      {
        name: 'GET /api/purchases/[id]/payments',
        call: () =>
          getPurchasePayments(getReq(`http://localhost/api/purchases/${PURCHASE_ID}/payments`), {
            params: Promise.resolve({ id: PURCHASE_ID }),
          }),
      },
      {
        name: 'GET /api/suppliers/[id]/item-costs',
        call: () =>
          getSupplierItemCosts(getReq(`http://localhost/api/suppliers/${SUPPLIER_ID}/item-costs`), {
            params: Promise.resolve({ id: SUPPLIER_ID }),
          }),
      },
      {
        name: 'GET /api/purchase-receipts/[id]',
        call: () =>
          getPurchaseReceipt(getReq(`http://localhost/api/purchase-receipts/${RECEIPT_ID}`), {
            params: Promise.resolve({ id: RECEIPT_ID }),
          }),
      },
      {
        name: 'GET /api/supplier-quotations',
        call: () => listSupplierQuotations(getReq('http://localhost/api/supplier-quotations')),
      },
      {
        name: 'GET /api/supplier-quotations/[id]',
        call: () =>
          getSupplierQuotation(getReq(`http://localhost/api/supplier-quotations/${QUOTATION_ID}`), {
            params: Promise.resolve({ id: QUOTATION_ID }),
          }),
      },
      {
        name: 'GET /api/items/[id]/supplier-costs',
        call: () =>
          getItemSupplierCosts(getReq(`http://localhost/api/items/${ITEM_ID}/supplier-costs`), {
            params: Promise.resolve({ id: ITEM_ID }),
          }),
      },
      {
        name: 'GET /api/items/[id]/cost-history',
        call: () =>
          getItemCostHistory(getReq(`http://localhost/api/items/${ITEM_ID}/cost-history`), {
            params: Promise.resolve({ id: ITEM_ID }),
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

    /**
     * The role that holds the permission each sub-read asks for. The staff
     * reads ask Manage Users, the assignments of a register ask Manage
     * Settings, the costs of an item are read by a stock manager, and every
     * other sub-read is a purchasing read.
     */
    const allowedRoleByCase: Record<string, SeedRole> = {
      'GET /api/users/[id]': 'manager',
      'GET /api/users/[id]/warehouses': 'manager',
      'GET /api/pos-profiles/[id]/users': 'owner',
      'GET /api/items/[id]/supplier-costs': 'stock_manager',
      'GET /api/items/[id]/cost-history': 'stock_manager',
    }

    describe('a role that holds the permission of the sub-read', () => {
      it.each(cases)('$name answers 200', async ({ name, call }) => {
        actAs(allowedRoleByCase[name] ?? 'purchase_manager')
        const res = await call()
        expect(res).toBeDefined()
        expect(res!.status).toBe(200)
      })
    })
  })

  describe('the supplier options of the pickers', () => {
    it.each(DENIED_ROLES)('%s is refused with 403', async (role) => {
      actAs(role)
      const res = await getSupplierOptions(getReq('http://localhost/api/suppliers/options'))
      expect(res.status).toBe(403)
    })

    it.each(['accounts_manager', 'stock_manager', 'purchase_manager'] as const)(
      '%s reads the id and the name only',
      async (role) => {
        actAs(role)
        const res = await getSupplierOptions(getReq('http://localhost/api/suppliers/options'))
        expect(res.status).toBe(200)

        const body = (await res.json()) as Array<Record<string, unknown>>
        expect(Array.isArray(body)).toBe(true)
        expect(body.length).toBeGreaterThan(0)
        expect(Object.keys(body[0]).sort()).toEqual(['id', 'name'])
        expect(body[0].name).toBe('Sup 1')
      }
    )
  })
})
