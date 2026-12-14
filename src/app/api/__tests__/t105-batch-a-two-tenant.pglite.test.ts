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
import { resolveUserId } from '@/lib/auth/resolve-user'

const TENANT_A = '11111111-1111-4111-8111-1111111105a1'
const TENANT_B = '11111111-1111-4111-8111-1111111105b1'
const OWNER_A = '22222222-2222-4222-8222-2222222105a1'
const ACT = { A: '33333333-3333-4333-8333-3333333105a1', B: '33333333-3333-4333-8333-3333333105b1' }
const BRANCH = { A: '44444444-4444-4444-8444-4444444105a1', B: '44444444-4444-4444-8444-4444444105b1' }
const WH_B = '55555555-5555-4555-8555-5555555105b1'
const SUPPLIER_B = '66666666-6666-4666-8666-6666666105b1'
const PURCHASE_B = '77777777-7777-4777-8777-7777777105b1'
const PURCHASE_A = '77777777-7777-4777-8777-7777777105a1'
const WH_A = '55555555-5555-4555-8555-5555555105a1'
const SUPPLIER_A = '66666666-6666-4666-8666-6666666105a1'
const ITEM_B = '88888888-8888-4888-8888-8888888105b1'
const ACCOUNT_B = '99999999-9999-4999-8999-9999999105b1'
const JE_B = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaa105b1'
const JE_ITEM_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbb105b1'
const SHARED_ACCOUNT = 'cccccccc-cccc-4ccc-8ccc-ccccccc105c1'
const USER_B = '22222222-2222-4222-8222-2222222105b1'
const PURCHASE_A_FOREIGN_SUPPLIER = '77777777-7777-4777-8777-7777777105a2'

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
      // Rows of A that name rows of B: the foreign keys check the id only,
      // so a write path without RLS can store such a reference. The reads
      // must not follow it into B.
      await tx.insert(schema.warehouses).values({ id: WH_A, tenantId: TENANT_A, branchId: BRANCH.A, name: 'WH A', code: 'WH-A', isDefault: true })
      await tx.insert(schema.suppliers).values({ id: SUPPLIER_A, tenantId: TENANT_A, name: 'Supplier A' })
      await tx.insert(schema.purchases).values({
        id: PURCHASE_A, tenantId: TENANT_A, purchaseNo: 'PI-A-1', branchId: BRANCH.A, supplierId: SUPPLIER_A,
        warehouseId: WH_A, status: 'pending', total: '20.000', paidAmount: '0',
      })
      await tx.insert(schema.purchases).values({
        id: PURCHASE_A_FOREIGN_SUPPLIER, tenantId: TENANT_A, purchaseNo: 'PI-A-2', branchId: BRANCH.A, supplierId: SUPPLIER_B,
        warehouseId: WH_A, status: 'pending', total: '20.000', paidAmount: '0',
      })
      await tx.insert(schema.items).values({ id: ITEM_B, tenantId: TENANT_B, name: 'Secret item of B', costPrice: '7.000', sellingPrice: '9.000' })
      await tx.insert(schema.warehouseStock).values({ tenantId: TENANT_A, warehouseId: WH_A, itemId: ITEM_B, currentStock: '3' })
      await tx.insert(schema.chartOfAccounts).values({ id: ACCOUNT_B, tenantId: TENANT_B, name: 'Bank B', accountNumber: '1100', rootType: 'asset', accountType: 'bank' })
      await tx.insert(schema.journalEntries).values({ id: JE_B, tenantId: TENANT_B, entryNumber: 'JE-B-SECRET', postingDate: '2026-12-01', createdBy: OWNER_A })
      await tx.insert(schema.journalEntryItems).values({ id: JE_ITEM_B, tenantId: TENANT_B, journalEntryId: JE_B, accountId: ACCOUNT_B })
      await tx.insert(schema.paymentEntryReferences).values({
        tenantId: TENANT_A, referenceType: 'purchase', referenceId: PURCHASE_A, sourceJeItemId: JE_ITEM_B,
        totalAmount: '20.000', outstandingAmount: '20.000', allocatedAmount: '5.000',
      })
      // One account with a member row in B only.
      await tx.insert(schema.accounts).values({ id: SHARED_ACCOUNT, email: 'shared@t105a.test', passwordHash: 'h', fullName: 'Shared' })
      await tx.insert(schema.users).values({ id: USER_B, tenantId: TENANT_B, accountId: SHARED_ACCOUNT, email: 'shared@t105a.test', passwordHash: '', fullName: 'Shared in B', role: 'cashier', accessMode: 'company', isActive: true })
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  it("does not list the payments of another company's purchase", async () => {
    const response = await getPurchasePayments(new NextRequest(`http://localhost/api/purchases/${PURCHASE_B}/payments`), params(PURCHASE_B))
    expect(response!.status).toBe(404)
  })

  it("does not record a payment on another company's purchase", async () => {
    const response = await recordPurchasePayment(new NextRequest(`http://localhost/api/purchases/${PURCHASE_B}/payments`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: '10.000', paymentMethod: 'cash' }),
    }), params(PURCHASE_B))
    expect(response!.status).toBe(404)
    const [row] = await withoutTenant((tx) => tx.select({ paidAmount: schema.purchases.paidAmount }).from(schema.purchases).where(eq(schema.purchases.id, PURCHASE_B)))
    expect(Number(row.paidAmount)).toBe(0)
  })

  it('lists the payments of its own purchase without the journal entry of another company', async () => {
    const response = await getPurchasePayments(new NextRequest(`http://localhost/api/purchases/${PURCHASE_A}/payments`), params(PURCHASE_A))
    expect(response!.status).toBe(200)
    expect(JSON.stringify(await response!.json())).not.toContain('JE-B-SECRET')
  })

  it("lists its own warehouse stock without the item details of another company", async () => {
    const response = await getWarehouseStock(new NextRequest(`http://localhost/api/warehouses/${WH_A}/stock`), params(WH_A))
    expect(response!.status).toBe(200)
    const body = await response!.json()
    expect(JSON.stringify(body)).not.toContain('Secret item of B')
    expect(body.pagination.total).toBe(0)
  })

  it('refuses a payment on its own purchase whose supplier belongs to another company', async () => {
    const response = await recordPurchasePayment(new NextRequest(`http://localhost/api/purchases/${PURCHASE_A_FOREIGN_SUPPLIER}/payments`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: '10.000', paymentMethod: 'cash' }),
    }), params(PURCHASE_A_FOREIGN_SUPPLIER))
    expect(response!.status).toBe(409)
    const [row] = await withoutTenant((tx) => tx.select({ paidAmount: schema.purchases.paidAmount }).from(schema.purchases).where(eq(schema.purchases.id, PURCHASE_A_FOREIGN_SUPPLIER)))
    expect(Number(row.paidAmount)).toBe(0)
  })

  it('does not resolve the session user to the member row of another company', async () => {
    const userId = await resolveUserId({ user: { id: '22222222-2222-4222-8222-2222222105ff', accountId: SHARED_ACCOUNT, tenantId: TENANT_A } }, TENANT_A)
    expect(userId).toBeNull()
  })

  it("does not read the stock of another company's warehouse", async () => {
    const response = await getWarehouseStock(new NextRequest(`http://localhost/api/warehouses/${WH_B}/stock`), params(WH_B))
    expect(response!.status).toBe(404)
  })
})
