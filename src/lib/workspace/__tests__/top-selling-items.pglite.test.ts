/** @jest-environment node */

/**
 * P2 (regression of station 1.9b): the `top_selling_items` chart dropped every
 * sale line without an item, because the query inner-joined the items table.
 * The labour and service lines of a work-order invoice carry `itemId = null`
 * and must group by `saleItems.itemName` as before, for a company-wide person
 * and for a person scoped to the branch of the invoice.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { COMPANY_SCOPE, type BranchScope } from '@/lib/branches/scope'
import { fetchChartData } from '@/lib/workspace/metrics'
import type { TenantDb } from '@/lib/db/tenant-context'

let pglite: PGliteType
let db: TenantDb

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const ACT_ID = '22222222-2222-4222-8222-222222222221'
const BRANCH_A = '33333333-3333-4333-8333-333333333331'
const BRANCH_B = '33333333-3333-4333-8333-333333333332'
const WH_A = '44444444-4444-4444-8444-444444444441'
const WH_B = '44444444-4444-4444-8444-444444444442'
const ITEM_ID = '55555555-5555-4555-8555-555555555551'
const SALE_A = '66666666-6666-4666-8666-666666666661'
const SALE_B = '66666666-6666-4666-8666-666666666662'

describe('top_selling_items keeps the service lines of a work-order invoice (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    const pool = {
      ...basePool,
      async query(
        queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        values?: unknown[]
      ) {
        const client = await basePool.connect()
        try {
          return await client.query(queryOrText, values)
        } finally {
          client.release()
        }
      },
    }
    db = drizzle(pool as never, { schema }) as unknown as TenantDb

    await db.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Metrics Co',
      slug: 'metrics-co',
      email: 'owner@metrics.test',
      businessType: 'auto_service',
    })
    await db.insert(schema.activities).values({
      id: ACT_ID,
      tenantId: TENANT_ID,
      name: 'Main',
      businessType: 'auto_service',
      isDefault: true,
      isActive: true,
    })
    await db.insert(schema.branches).values([
      { id: BRANCH_A, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch A', code: 'BR-A', isDefault: true, isActive: true },
      { id: BRANCH_B, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch B', code: 'BR-B', isDefault: false, isActive: true },
    ])
    await db.insert(schema.warehouses).values([
      { id: WH_A, tenantId: TENANT_ID, branchId: BRANCH_A, name: 'WH A', code: 'WH-A', isDefault: true, isActive: true },
      { id: WH_B, tenantId: TENANT_ID, branchId: BRANCH_B, name: 'WH B', code: 'WH-B', isDefault: false, isActive: true },
    ])
    await db.insert(schema.items).values({
      id: ITEM_ID,
      tenantId: TENANT_ID,
      name: 'Oil Filter',
      sellingPrice: '10.000',
      costPrice: '5.000',
    })
    await db.insert(schema.sales).values([
      {
        id: SALE_A,
        tenantId: TENANT_ID,
        invoiceNo: 'INV-A1',
        branchId: BRANCH_A,
        warehouseId: WH_A,
        subtotal: '30.000',
        total: '30.000',
        status: 'completed',
      },
      {
        id: SALE_B,
        tenantId: TENANT_ID,
        invoiceNo: 'INV-B1',
        branchId: BRANCH_B,
        warehouseId: WH_B,
        subtotal: '20.000',
        total: '20.000',
        status: 'completed',
      },
    ])
    await db.insert(schema.saleItems).values([
      // The work-order labour line of branch A: no item at all.
      {
        tenantId: TENANT_ID,
        saleId: SALE_A,
        itemId: null,
        itemName: 'Labour',
        quantity: '2.000',
        unitPrice: '10.000',
        total: '20.000',
      },
      // A product line of the same invoice.
      {
        tenantId: TENANT_ID,
        saleId: SALE_A,
        itemId: ITEM_ID,
        itemName: 'Oil Filter',
        quantity: '1.000',
        unitPrice: '10.000',
        total: '10.000',
      },
      // The labour line of another branch: outside the scope of a person of A.
      {
        tenantId: TENANT_ID,
        saleId: SALE_B,
        itemId: null,
        itemName: 'Labour',
        quantity: '5.000',
        unitPrice: '10.000',
        total: '50.000',
      },
    ])
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  it('a company-wide person sees the service line grouped by its name', async () => {
    const result = await fetchChartData(COMPANY_SCOPE, db, 'top_selling_items', TENANT_ID)

    expect(result).not.toBeNull()
    const labels = result!.labels as string[]
    const data = result!.datasets[0].data as number[]

    expect(labels).toContain('Labour')
    expect(labels).toContain('Oil Filter')
    expect(data[labels.indexOf('Labour')]).toBe(7)
    expect(data[labels.indexOf('Oil Filter')]).toBe(1)
  })

  it('a person scoped to the branch of the invoice sees its service line', async () => {
    const scope: BranchScope = { mode: 'scoped', branchIds: [BRANCH_A] }
    const result = await fetchChartData(scope, db, 'top_selling_items', TENANT_ID)

    expect(result).not.toBeNull()
    const labels = result!.labels as string[]
    const data = result!.datasets[0].data as number[]

    expect(labels).toContain('Labour')
    expect(labels).toContain('Oil Filter')
    expect(data[labels.indexOf('Labour')]).toBe(2)
  })
})
