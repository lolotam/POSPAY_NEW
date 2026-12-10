/** @jest-environment node */

/**
 * Station 1.9b, review round 2 (Carbon finding 5): the behaviour of
 * `src/lib/branches/document-scope.ts` on every document type the screens pass
 * to `<DocumentCommentsAndActivity>` (PGlite).
 *
 * What the tests pin:
 * - Every type a scoped person may open resolves the branch of its document,
 *   including the six the switch did not know before this round
 *   (`sales_invoice`, `sales_order`, `stock_take`, `dealer`,
 *   `vehicle_inventory`, `recipe`). Without the case the module answers
 *   `null`, which the routes turn into a 404 for the documents of the
 *   person's own branch.
 * - The document of another branch is never inside the scope of a scoped
 *   person, and a document that does not exist answers like a document whose
 *   type is unknown (fail closed).
 * - The types of the company-only screens (accounting, HR, layaways, supplier
 *   quotations, vehicle imports) carry no branch and stay unreachable for a
 *   scoped person.
 * - `documentEntityType` publishes under the name the listeners subscribe to.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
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

import { withTenant, withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import {
  assertDocumentInScope,
  documentBranches,
  documentEntityType,
  documentInScope,
  type DocumentBranches,
} from '@/lib/branches/document-scope'
import { BranchRowNotFoundError, BranchScopeError } from '@/lib/branches/errors'
import type { BranchScope } from '@/lib/branches/scope'

const TENANT_ID = '11111111-1111-4111-8111-1111111111a1'
const OWNER_ID = '22222222-2222-4222-8222-2222222222a1'
const SCOPED_A_ID = '22222222-2222-4222-8222-2222222222a2'
const ACT_ID = '33333333-3333-4333-8333-3333333333a1'
const BRANCH_A = '44444444-4444-4444-8444-4444444444a1'
const BRANCH_B = '44444444-4444-4444-8444-4444444444a2'
const WH_A = '55555555-5555-4555-8555-5555555555a1'
const WH_B = '55555555-5555-4555-8555-5555555555a2'
const SUPPLIER_ID = '66666666-6666-4666-8666-6666666666a1'
const CUSTOMER_ID = '66666666-6666-4666-8666-6666666666a2'
const ITEM_ID = '66666666-6666-4666-8666-6666666666a3'
const DOC_A = '77777777-7777-4777-8777-7777777777a1'
const DOC_B = '77777777-7777-4777-8777-7777777777a2'
const RECIPE_ID = '88888888-8888-4888-8888-8888888888a1'
const MISSING_ID = '99999999-9999-4999-8999-9999999999a9'

const SCOPE_A: BranchScope = { mode: 'scoped', branchIds: [BRANCH_A] }
const SCOPE_COMPANY: BranchScope = { mode: 'company' }

function session(userId: string) {
  return { user: { id: userId, tenantId: TENANT_ID, accountId: null } }
}

/** The branches of a document, read in the tenant transaction of a person. */
async function branchesOf(userId: string, type: string, id: string): Promise<DocumentBranches | null> {
  return withTenant(session(userId), (db) => documentBranches(db, type, id))
}

describe('Station 1.9b review round 2: document-scope resolves every document type of the screens (PGlite)', () => {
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
        name: 'Document Scope Test',
        slug: 'document-scope-test',
        email: 'owner@document-scope.test',
        businessType: 'auto_service',
        currency: 'KWD',
      })
      await tx.insert(schema.activities).values({
        id: ACT_ID,
        tenantId: TENANT_ID,
        name: 'Main',
        businessType: 'auto_service',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.branches).values([
        { id: BRANCH_A, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch A', code: 'BR-A', isDefault: true, isActive: true },
        { id: BRANCH_B, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch B', code: 'BR-B', isDefault: false, isActive: true },
      ])
      await tx.insert(schema.warehouses).values([
        { id: WH_A, tenantId: TENANT_ID, branchId: BRANCH_A, name: 'WH A', code: 'WH-A', isDefault: true, isActive: true },
        { id: WH_B, tenantId: TENANT_ID, branchId: BRANCH_B, name: 'WH B', code: 'WH-B', isDefault: false, isActive: true },
      ])
      await tx.insert(schema.users).values([
        { id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@document-scope.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: SCOPED_A_ID, tenantId: TENANT_ID, email: 'scoped@document-scope.test', passwordHash: 'h', fullName: 'Scoped A', role: 'manager', accessMode: 'scoped', isActive: true },
      ])
      await tx.insert(schema.userScopes).values({
        tenantId: TENANT_ID,
        userId: SCOPED_A_ID,
        branchId: BRANCH_A,
        createdBy: OWNER_ID,
      })
      await tx.insert(schema.suppliers).values({ id: SUPPLIER_ID, tenantId: TENANT_ID, name: 'Supplier' })
      await tx.insert(schema.customers).values({ id: CUSTOMER_ID, tenantId: TENANT_ID, name: 'Customer' })
      await tx.insert(schema.items).values({
        id: ITEM_ID,
        tenantId: TENANT_ID,
        name: 'Part',
        trackStock: true,
        sellingPrice: '10.000',
        costPrice: '5.000',
      })

      // One document of every type, in branch A and in branch B.
      await tx.insert(schema.workOrders).values([
        { id: DOC_A, tenantId: TENANT_ID, orderNo: 'WO-A', branchId: BRANCH_A, customerId: CUSTOMER_ID },
        { id: DOC_B, tenantId: TENANT_ID, orderNo: 'WO-B', branchId: BRANCH_B, customerId: CUSTOMER_ID },
      ])
      await tx.insert(schema.purchaseOrders).values([
        { id: DOC_A, tenantId: TENANT_ID, orderNo: 'PO-A', branchId: BRANCH_A, supplierId: SUPPLIER_ID, warehouseId: WH_A },
        { id: DOC_B, tenantId: TENANT_ID, orderNo: 'PO-B', branchId: BRANCH_B, supplierId: SUPPLIER_ID, warehouseId: WH_B },
      ])
      await tx.insert(schema.purchases).values([
        { id: DOC_A, tenantId: TENANT_ID, purchaseNo: 'PI-A', branchId: BRANCH_A, supplierId: SUPPLIER_ID, warehouseId: WH_A },
        { id: DOC_B, tenantId: TENANT_ID, purchaseNo: 'PI-B', branchId: BRANCH_B, supplierId: SUPPLIER_ID, warehouseId: WH_B },
      ])
      await tx.insert(schema.sales).values([
        { id: DOC_A, tenantId: TENANT_ID, invoiceNo: 'INV-A', branchId: BRANCH_A, warehouseId: WH_A, subtotal: '10.000', total: '10.000', status: 'completed' },
        { id: DOC_B, tenantId: TENANT_ID, invoiceNo: 'INV-B', branchId: BRANCH_B, warehouseId: WH_B, subtotal: '10.000', total: '10.000', status: 'completed' },
      ])
      await tx.insert(schema.appointments).values([
        { id: DOC_A, tenantId: TENANT_ID, branchId: BRANCH_A, scheduledDate: '2026-12-20', scheduledTime: '10:00' },
        { id: DOC_B, tenantId: TENANT_ID, branchId: BRANCH_B, scheduledDate: '2026-12-20', scheduledTime: '11:00' },
      ])
      await tx.insert(schema.restaurantOrders).values([
        { id: DOC_A, tenantId: TENANT_ID, orderNo: 'RO-A', branchId: BRANCH_A },
        { id: DOC_B, tenantId: TENANT_ID, orderNo: 'RO-B', branchId: BRANCH_B },
      ])
      await tx.insert(schema.heldSales).values([
        { id: DOC_A, tenantId: TENANT_ID, holdNumber: 'HOLD-A', branchId: BRANCH_A, warehouseId: WH_A, cartItems: [], expiresAt: new Date(Date.now() + 3600_000) },
        { id: DOC_B, tenantId: TENANT_ID, holdNumber: 'HOLD-B', branchId: BRANCH_B, warehouseId: WH_B, cartItems: [], expiresAt: new Date(Date.now() + 3600_000) },
      ])
      await tx.insert(schema.stockTransfers).values([
        { id: DOC_A, tenantId: TENANT_ID, transferNo: 'ST-A', fromWarehouseId: WH_A, toWarehouseId: WH_A, fromBranchId: BRANCH_A, toBranchId: BRANCH_A },
        { id: DOC_B, tenantId: TENANT_ID, transferNo: 'ST-B', fromWarehouseId: WH_B, toWarehouseId: WH_A, fromBranchId: BRANCH_B, toBranchId: BRANCH_A },
      ])
      await tx.insert(schema.insuranceEstimates).values([
        { id: DOC_A, tenantId: TENANT_ID, estimateNo: 'EST-A', estimateType: 'direct', customerId: CUSTOMER_ID, warehouseId: WH_A, status: 'draft' },
        { id: DOC_B, tenantId: TENANT_ID, estimateNo: 'EST-B', estimateType: 'direct', customerId: CUSTOMER_ID, warehouseId: WH_B, status: 'draft' },
      ])
      await tx.insert(schema.salesOrders).values([
        { id: DOC_A, tenantId: TENANT_ID, orderNo: 'SO-A', customerId: CUSTOMER_ID, warehouseId: WH_A },
        { id: DOC_B, tenantId: TENANT_ID, orderNo: 'SO-B', customerId: CUSTOMER_ID, warehouseId: WH_B },
      ])
      await tx.insert(schema.stockTakes).values([
        { id: DOC_A, tenantId: TENANT_ID, countNo: 'SC-A', warehouseId: WH_A },
        { id: DOC_B, tenantId: TENANT_ID, countNo: 'SC-B', warehouseId: WH_B },
      ])
      await tx.insert(schema.dealers).values([
        { id: DOC_A, tenantId: TENANT_ID, name: 'Dealer A', code: 'DL-A', warehouseId: WH_A },
        { id: DOC_B, tenantId: TENANT_ID, name: 'Dealer B', code: 'DL-B', warehouseId: WH_B },
      ])
      await tx.insert(schema.vehicleInventory).values([
        { id: DOC_A, tenantId: TENANT_ID, stockNo: 'STK-A', warehouseId: WH_A },
        { id: DOC_B, tenantId: TENANT_ID, stockNo: 'STK-B', warehouseId: WH_B },
      ])
      await tx.insert(schema.recipes).values({
        id: RECIPE_ID,
        tenantId: TENANT_ID,
        name: 'Recipe',
        itemId: ITEM_ID,
        isActive: true,
      })
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  /** Every type a scoped person may open, with the name the screens pass. */
  const branchBoundTypes = [
    'work_order',
    'purchase_order',
    'purchase',
    'purchase_invoice',
    'sale',
    'sales_invoice',
    'appointment',
    'restaurant_order',
    'held_sale',
    'estimate',
    'insurance_estimate',
    'sales_order',
    'stock_take',
    'vehicle_inventory',
  ]

  it('resolves the branch of the document for every type the screens pass, including the six added in this round', async () => {
    for (const type of branchBoundTypes) {
      const branches = await branchesOf(SCOPED_A_ID, type, DOC_A)
      expect({ type, branches }).toEqual({ type, branches: { branchIds: [BRANCH_A] } })
      expect(documentInScope(SCOPE_A, branches)).toBe(true)
    }
  })

  it('keeps the document of another branch outside the scope of a scoped person', async () => {
    for (const type of branchBoundTypes) {
      // The company-wide person reads the branches of the document; the scoped
      // person never reaches it, whatever the RLS policies hide.
      const branches = await branchesOf(OWNER_ID, type, DOC_B)
      expect({ type, branchIds: branches?.branchIds }).toEqual({ type, branchIds: [BRANCH_B] })
      expect(documentInScope(SCOPE_A, branches)).toBe(false)
      expect(documentInScope(SCOPE_A, await branchesOf(SCOPED_A_ID, type, DOC_B))).toBe(false)
    }
  })

  it('reaches a stock transfer from either of its two ends', async () => {
    const transfer = await branchesOf(SCOPED_A_ID, 'stock_transfer', DOC_B)
    expect(transfer).toEqual({ branchIds: [BRANCH_B, BRANCH_A] })
    expect(documentInScope(SCOPE_A, transfer)).toBe(true)
  })

  it('treats a recipe as master data every branch of the company shares', async () => {
    const recipe = await branchesOf(SCOPED_A_ID, 'recipe', RECIPE_ID)
    expect(recipe).toEqual({ branchIds: [], tenantWide: true })
    expect(documentInScope(SCOPE_A, recipe)).toBe(true)
    expect(documentInScope({ mode: 'scoped', branchIds: [] }, recipe)).toBe(true)
  })

  it('answers null for a document that does not exist and for a type that carries no branch', async () => {
    expect(await branchesOf(SCOPED_A_ID, 'sale', MISSING_ID)).toBeNull()
    expect(await branchesOf(SCOPED_A_ID, 'recipe', MISSING_ID)).toBeNull()

    // The screens of the accounting, of the HR and of the company-only families
    // carry no branch at all: a scoped person never reaches them.
    //
    // Review round 3 (finding 3): `dealer` belongs to this list. The handlers
    // of `src/app/api/dealers/**` are company-only (disposition C), so the
    // comments, the activity and the attachment links of a dealer record are
    // company-only too, even when the dealer names a stock location of the
    // branch of the person (the rows seeded here do).
    for (const type of [
      'dealer',
      'journal_entry',
      'payment_entry',
      'budget',
      'recurring_entry',
      'layaway',
      'supplier_quotation',
      'vehicle_import',
      'salary_slip',
      'payroll_run',
      'employee_advance',
    ]) {
      expect({ type, branches: await branchesOf(OWNER_ID, type, DOC_A) }).toEqual({ type, branches: null })
    }
  })

  it('refuses the write on a document outside the scope and answers a missing document like a missing row', async () => {
    // A company-wide person writes on every document.
    expect(() => assertDocumentInScope(SCOPE_COMPANY, null)).not.toThrow()
    expect(() => assertDocumentInScope(SCOPE_A, { branchIds: [BRANCH_A] })).not.toThrow()

    expect(() => assertDocumentInScope(SCOPE_A, { branchIds: [BRANCH_B] })).toThrow(BranchScopeError)
    try {
      assertDocumentInScope(SCOPE_A, { branchIds: [BRANCH_B] })
    } catch (error) {
      expect((error as BranchScopeError).reason).toBe('BRANCH_OUT_OF_SCOPE')
    }

    // A missing document is a 404 for the writer, never a 403 that would tell
    // them the document is somewhere else.
    expect(() => assertDocumentInScope(SCOPE_A, null)).toThrow(BranchRowNotFoundError)
    expect(documentInScope(SCOPE_A, null)).toBe(false)
  })

  it('publishes under the entity type the listeners of the document subscribe to', () => {
    expect(documentEntityType('sale')).toBe('sale')
    expect(documentEntityType('sales_invoice')).toBe('sale')
    expect(documentEntityType('purchase')).toBe('purchase')
    expect(documentEntityType('purchase_invoice')).toBe('purchase')
    expect(documentEntityType('estimate')).toBe('estimate')
    expect(documentEntityType('insurance_estimate')).toBe('estimate')
    expect(documentEntityType('work_order')).toBe('work-order')
    expect(documentEntityType('sales_order')).toBe('sales-order')
    expect(documentEntityType('stock_take')).toBe('stock-take')
    expect(documentEntityType('vehicle_inventory')).toBe('vehicle-inventory')
  })
})
