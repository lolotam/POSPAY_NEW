/** @jest-environment node */

/**
 * The pickers of the three screens that lost a person or a supplier they still
 * need (security review, round 2):
 *
 * - the item form: the supplier options are capped at 50 rows, so the 51st
 *   supplier of a company is only reachable by a server-side search, and the
 *   supplier an item already carries is loaded by id;
 * - the commission payout screen: a person who was deactivated still holds
 *   approved commissions, so the payout options answer the people who are owed;
 * - the payment reconciliation screen: a supplier deactivated while invoices
 *   were open stays selectable.
 */

import crypto from 'node:crypto'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { eq } from 'drizzle-orm'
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

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
  broadcastAccountChange: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { GET as supplierOptions } from '@/app/api/suppliers/options/route'
import { GET as payoutOptions } from '@/app/api/commission-payouts/options/route'
import { POST as createPayout } from '@/app/api/commission-payouts/route'
import { GET as reconciliationSuppliers } from '@/app/api/accounting/payment-reconciliation/supplier-options/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = crypto.randomUUID()
const SLUG = 'picker-options'
const ACT_ID = crypto.randomUUID()
const BRANCH_ID = crypto.randomUUID()
const OWNER_ID = crypto.randomUUID()
const MANAGER_ID = crypto.randomUUID()
const CASHIER_ID = crypto.randomUUID()
/** A person who left the company and is still owed approved commissions. */
const FORMER_EMPLOYEE_ID = crypto.randomUUID()
/** A person whose commissions were paid already. */
const SETTLED_EMPLOYEE_ID = crypto.randomUUID()

const SUPPLIER_IDS = Array.from({ length: 51 }, () => crypto.randomUUID())
const INACTIVE_SUPPLIER_ID = crypto.randomUUID()
const QUIET_SUPPLIER_ID = crypto.randomUUID()

function supplierName(index: number): string {
  return `Supplier ${String(index + 1).padStart(2, '0')}`
}

function actAs(userId: string, role: string) {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@picker.test`,
      name: `User ${role}`,
      role,
      tenantId: TENANT_ID,
      tenantSlug: SLUG,
      tenantName: 'Picker company',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

function getReq(url: string): NextRequest {
  return new NextRequest(url)
}

function jsonRequest(url: string, method: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('the pickers of the item form, the payouts and the reconciliation (PGlite)', () => {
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
        name: 'Picker company',
        slug: SLUG,
        email: 'owner@picker.test',
        businessType: 'retail',
      })
      await tx.insert(schema.activities).values({
        id: ACT_ID,
        tenantId: TENANT_ID,
        name: 'Main',
        businessType: 'retail',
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
      await tx.insert(schema.users).values([
        {
          id: OWNER_ID,
          tenantId: TENANT_ID,
          email: 'owner@picker.test',
          passwordHash: 'hash',
          fullName: 'Owner',
          role: 'owner',
          accessMode: 'company',
          isActive: true,
        },
        {
          id: MANAGER_ID,
          tenantId: TENANT_ID,
          email: 'manager@picker.test',
          passwordHash: 'hash',
          fullName: 'Manager',
          role: 'manager',
          accessMode: 'company',
          isActive: true,
        },
        {
          id: CASHIER_ID,
          tenantId: TENANT_ID,
          email: 'cashier@picker.test',
          passwordHash: 'hash',
          fullName: 'Cashier',
          role: 'cashier',
          accessMode: 'company',
          isActive: true,
        },
        {
          id: FORMER_EMPLOYEE_ID,
          tenantId: TENANT_ID,
          email: 'former@picker.test',
          passwordHash: 'hash',
          fullName: 'Former Employee',
          role: 'cashier',
          accessMode: 'company',
          isActive: false,
        },
        {
          id: SETTLED_EMPLOYEE_ID,
          tenantId: TENANT_ID,
          email: 'settled@picker.test',
          passwordHash: 'hash',
          fullName: 'Settled Employee',
          role: 'cashier',
          accessMode: 'company',
          isActive: true,
        },
      ])

      await tx.insert(schema.suppliers).values([
        ...SUPPLIER_IDS.map((id, index) => ({
          id,
          tenantId: TENANT_ID,
          name: supplierName(index),
          isActive: true,
        })),
        { id: INACTIVE_SUPPLIER_ID, tenantId: TENANT_ID, name: 'Deactivated Supplier', isActive: false },
        { id: QUIET_SUPPLIER_ID, tenantId: TENANT_ID, name: 'Quiet Supplier', isActive: true },
      ])

      await tx.insert(schema.commissions).values([
        {
          tenantId: TENANT_ID,
          userId: FORMER_EMPLOYEE_ID,
          itemName: 'Service',
          amount: '100.000',
          rate: '10.000',
          rateType: 'percentage',
          commissionAmount: '10.000',
          status: 'approved',
        },
        {
          tenantId: TENANT_ID,
          userId: SETTLED_EMPLOYEE_ID,
          itemName: 'Service',
          amount: '100.000',
          rate: '10.000',
          rateType: 'percentage',
          commissionAmount: '10.000',
          status: 'paid',
        },
      ])

      // An invoice of the supplier that is deactivated later, and a settled one.
      await tx.insert(schema.purchases).values([
        {
          tenantId: TENANT_ID,
          purchaseNo: 'PI-OPEN-001',
          branchId: BRANCH_ID,
          supplierId: INACTIVE_SUPPLIER_ID,
          total: '100.000',
          paidAmount: '0.000',
          status: 'pending',
          isReturn: false,
        },
        {
          tenantId: TENANT_ID,
          purchaseNo: 'PI-PAID-001',
          branchId: BRANCH_ID,
          supplierId: QUIET_SUPPLIER_ID,
          total: '100.000',
          paidAmount: '100.000',
          status: 'paid',
          isReturn: false,
        },
      ])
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

  describe('the supplier picker of the item form', () => {
    it('answers the first 50 suppliers without a search', async () => {
      actAs(MANAGER_ID, 'manager')

      const res = await supplierOptions(getReq('http://localhost/api/suppliers/options'))
      expect(res.status).toBe(200)

      const rows = (await res.json()) as Array<{ id: string; name: string }>
      expect(rows).toHaveLength(50)
      expect(rows.map((r) => r.id)).not.toContain(SUPPLIER_IDS[50])
      // The answer carries the id and the name, and nothing else.
      expect(Object.keys(rows[0]).sort()).toEqual(['id', 'name'])
    })

    it('reaches the 51st supplier by a server-side search', async () => {
      actAs(MANAGER_ID, 'manager')

      const res = await supplierOptions(
        getReq(`http://localhost/api/suppliers/options?search=${encodeURIComponent(supplierName(50))}`)
      )
      expect(res.status).toBe(200)

      const rows = (await res.json()) as Array<{ id: string; name: string }>
      expect(rows.map((r) => r.id)).toEqual([SUPPLIER_IDS[50]])
    })

    it('loads the supplier an item carries by id, even when it is not active', async () => {
      actAs(MANAGER_ID, 'manager')

      const res = await supplierOptions(
        getReq(`http://localhost/api/suppliers/options?id=${INACTIVE_SUPPLIER_ID}`)
      )
      expect(res.status).toBe(200)

      const rows = (await res.json()) as Array<{ id: string; name: string }>
      expect(rows).toEqual([{ id: INACTIVE_SUPPLIER_ID, name: 'Deactivated Supplier' }])
    })

    it('answers nothing for an id that is not a uuid', async () => {
      actAs(MANAGER_ID, 'manager')

      const res = await supplierOptions(getReq('http://localhost/api/suppliers/options?id=not-a-uuid'))
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual([])
    })

    it('refuses a cashier', async () => {
      actAs(CASHIER_ID, 'cashier')

      const res = await supplierOptions(getReq('http://localhost/api/suppliers/options'))
      expect(res.status).toBe(403)
    })
  })

  describe('the payout picker', () => {
    it('offers a deactivated employee who holds approved unpaid commissions', async () => {
      actAs(OWNER_ID, 'owner')

      const res = await payoutOptions()
      expect(res.status).toBe(200)

      const rows = (await res.json()) as Array<{ id: string; name: string }>
      expect(rows).toEqual([{ id: FORMER_EMPLOYEE_ID, name: 'Former Employee' }])
      // The person whose commissions were paid is not offered.
      expect(rows.map((r) => r.id)).not.toContain(SETTLED_EMPLOYEE_ID)
    })

    it('refuses a cashier', async () => {
      actAs(CASHIER_ID, 'cashier')

      const res = await payoutOptions()
      expect(res.status).toBe(403)
    })

    it('creates the payout of the deactivated employee', async () => {
      actAs(OWNER_ID, 'owner')

      const res = await createPayout(
        jsonRequest('http://localhost/api/commission-payouts', 'POST', {
          userId: FORMER_EMPLOYEE_ID,
          periodStart: '2020-01-01',
          periodEnd: '2035-12-31',
        })
      )

      expect(res.status).toBe(200)

      const payouts = await withoutTenant((tx) =>
        tx
          .select()
          .from(schema.commissionPayouts)
          .where(eq(schema.commissionPayouts.userId, FORMER_EMPLOYEE_ID))
      )
      expect(payouts).toHaveLength(1)

      // The commission of the person is taken by the payout.
      const [commission] = await withoutTenant((tx) =>
        tx
          .select()
          .from(schema.commissions)
          .where(eq(schema.commissions.userId, FORMER_EMPLOYEE_ID))
      )
      expect(commission.payoutId).toBe(payouts[0].id)
    })
  })

  describe('the supplier picker of the payment reconciliation', () => {
    it('offers a supplier that was deactivated after an open invoice', async () => {
      // The supplier was active when the invoice was recorded and was
      // deactivated afterwards.
      await withoutTenant((tx) =>
        tx
          .update(schema.suppliers)
          .set({ isActive: false })
          .where(eq(schema.suppliers.id, INACTIVE_SUPPLIER_ID))
      )

      actAs(OWNER_ID, 'owner')

      const res = await reconciliationSuppliers(
        getReq('http://localhost/api/accounting/payment-reconciliation/supplier-options')
      )
      expect(res.status).toBe(200)

      const rows = (await res.json()) as Array<{ id: string; name: string }>
      expect(rows).toEqual([{ id: INACTIVE_SUPPLIER_ID, name: 'Deactivated Supplier' }])
      // A supplier without an open transaction is not offered.
      expect(rows.map((r) => r.id)).not.toContain(QUIET_SUPPLIER_ID)
      expect(Object.keys(rows[0]).sort()).toEqual(['id', 'name'])
    })

    it('narrows the answer by name', async () => {
      actAs(OWNER_ID, 'owner')

      const res = await reconciliationSuppliers(
        getReq('http://localhost/api/accounting/payment-reconciliation/supplier-options?search=Deactivated')
      )
      expect(res.status).toBe(200)

      const rows = (await res.json()) as Array<{ id: string; name: string }>
      expect(rows.map((r) => r.id)).toEqual([INACTIVE_SUPPLIER_ID])
    })

    it('refuses a cashier', async () => {
      actAs(CASHIER_ID, 'cashier')

      const res = await reconciliationSuppliers(
        getReq('http://localhost/api/accounting/payment-reconciliation/supplier-options')
      )
      expect(res.status).toBe(403)
    })
  })
})
