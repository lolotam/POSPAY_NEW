/** @jest-environment node */

/**
 * T105 batch A: the routes of the batch name the tenant beside the id they
 * read, so the id of a row of another company finds nothing even where row
 * level security is off (this suite runs without DATABASE_APP_ROLE: the
 * explicit filter is the only layer under test).
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool>

function getTestPool() {
  if (!testPool) throw new Error('PGlite testPool is not initialized yet')
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn(), resolveUserIdRequired: jest.fn(), auth: jest.fn() }))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null), invalidateStorageCache: jest.fn() }))
jest.mock('@/lib/accounting/validate-config', () => ({ requireAccountingConfig: jest.fn(async () => null) }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.mock('@/lib/websocket/broadcast', () => ({ broadcastChange: jest.fn(), logAndBroadcast: jest.fn(), notifyUserScopeChanged: jest.fn() }))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { GET as getPurchasePayments, POST as recordPurchasePayment } from '@/app/api/purchases/[id]/payments/route'
import { GET as getWarehouseStock } from '@/app/api/warehouses/[id]/stock/route'

const TENANT_A = '11111111-1111-4111-8111-1111111105a1'
const TENANT_B = '11111111-1111-4111-8111-1111111105b1'
const OWNER_A = '22222222-2222-4222-8222-2222222105a1'
const ACT = { A: '33333333-3333-4333-8333-3333333105a1', B: '33333333-3333-4333-8333-3333333105b1' }
const BRANCH = { A: '44444444-4444-4444-8444-4444444105a1', B: '44444444-4444-4444-8444-4444444105b1' }
const WH_B = '55555555-5555-4555-8555-5555555105b1'
const SUPPLIER_B = '66666666-6666-4666-8666-6666666105b1'
const PURCHASE_B = '77777777-7777-4777-8777-7777777105b1'

const params = (id: string) => ({ params: Promise.resolve({ id }) })

describe('T105 batch A: the id of another company finds nothing (PGlite, RLS off)', () => {
  beforeAll(async () => {
    delete process.env.DATABASE_APP_ROLE
    pglite = await createMigratedPglite()
    testPool = pgliteAsPool(pglite)
    ;(authWithCompany as jest.Mock).mockResolvedValue({
      user: {
        id: OWNER_A, accountId: null, email: 'owner@t105a.test', name: 'Owner A', role: 'owner',
        tenantId: TENANT_A, tenantSlug: 't105-a', tenantName: 'A', businessType: 'retail',
        aiEnabled: false, isSuperAdmin: false, isOwner: true, mode: 'company',
      },
    })
    ;(resolveUserIdRequired as jest.Mock).mockResolvedValue(OWNER_A)
    await withoutTenant(async (tx) => {
      for (const [key, id] of [['A', TENANT_A], ['B', TENANT_B]] as const) {
        await tx.insert(schema.tenants).values({ id, name: `Company ${key}`, slug: `t105-${key.toLowerCase()}`, email: `${key}@t105a.test`, businessType: 'retail', currency: 'KWD' })
        await tx.insert(schema.activities).values({ id: ACT[key], tenantId: id, name: 'Main', businessType: 'retail', isDefault: true, isActive: true })
        await tx.insert(schema.branches).values({ id: BRANCH[key], tenantId: id, activityId: ACT[key], name: 'Main', code: 'MAIN', isDefault: true, isActive: true })
      }
      await tx.insert(schema.users).values({ id: OWNER_A, tenantId: TENANT_A, email: 'owner@t105a.test', passwordHash: 'h', fullName: 'Owner A', role: 'owner', accessMode: 'company', isActive: true })
      await tx.insert(schema.warehouses).values({ id: WH_B, tenantId: TENANT_B, branchId: BRANCH.B, name: 'WH B', code: 'WH-B', isDefault: true })
      await tx.insert(schema.suppliers).values({ id: SUPPLIER_B, tenantId: TENANT_B, name: 'Supplier B' })
      await tx.insert(schema.purchases).values({
        id: PURCHASE_B, tenantId: TENANT_B, purchaseNo: 'PI-B-1', branchId: BRANCH.B, supplierId: SUPPLIER_B,
        warehouseId: WH_B, status: 'pending', total: '50.000', paidAmount: '0',
      })
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  it("does not list the payments of another company's purchase", async () => {
    const response = await getPurchasePayments(new NextRequest(`http://localhost/api/purchases/${PURCHASE_B}/payments`), params(PURCHASE_B))
    expect(response.status).toBe(404)
  })

  it("does not record a payment on another company's purchase", async () => {
    const response = await recordPurchasePayment(new NextRequest(`http://localhost/api/purchases/${PURCHASE_B}/payments`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: '10.000', paymentMethod: 'cash' }),
    }), params(PURCHASE_B))
    expect(response.status).toBe(404)
    const [row] = await withoutTenant((tx) => tx.select({ paidAmount: schema.purchases.paidAmount }).from(schema.purchases).where(eq(schema.purchases.id, PURCHASE_B)))
    expect(Number(row.paidAmount)).toBe(0)
  })

  it("does not read the stock of another company's warehouse", async () => {
    const response = await getWarehouseStock(new NextRequest(`http://localhost/api/warehouses/${WH_B}/stock`), params(WH_B))
    expect(response.status).toBe(404)
  })
})
