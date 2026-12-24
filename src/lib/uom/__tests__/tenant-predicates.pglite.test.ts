/** @jest-environment node */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) throw new Error('PGlite testDb is not initialized yet')
  return testDb
}

let pool: ReturnType<typeof pgliteAsPool>
const queries: { sql: string; params: unknown[] }[] = []
jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => pool,
  getTenantPool: () => pool,
  closeSharedPool: jest.fn(),
}))
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
import { authWithCompany } from '@/lib/auth'
import { NextRequest } from 'next/server'
import { GET as warehouseStock } from '@/app/api/items/[id]/warehouse-stock/route'
import { setStock } from '@/lib/uom/test-support/fixtures'

function expectTenant(table: string, tenantId: string) {
  const reads = queries.filter(q => q.sql.includes('from ' + table + ' '))
  expect(reads.length).toBeGreaterThan(0)
  for (const q of reads) {
    const match = /where .*?tenant_id = \$(\d+)/.exec(q.sql)
    expect(match).not.toBeNull()
    expect(q.params[Number(match![1]) - 1]).toBe(tenantId)
  }
}

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { getEntityConfig } from '@/lib/import-export/entity-config'
import { createJob, getJob } from '@/lib/import-export/import-job-store'
import { runImportJob } from '@/lib/import-export/run-import-job'
import { createUomTenant, type UomTenantFixture } from '@/lib/uom/test-support/fixtures'
import type { ParsedRow } from '@/lib/import-export/import-utils'

async function runItemsJob(
  tenant: UomTenantFixture,
  jobId: string,
  rows: ParsedRow[],
  mode: 'insert' | 'update',
  skipErrors: boolean,
) {
  const config = getEntityConfig('items')!
  createJob({
    jobId, tenantId: tenant.tenantId, userId: tenant.userId, entityName: 'items',
    status: 'processing', total: rows.length, processed: 0, imported: 0, skipped: 0, autoCreated: 0,
    errors: [], warnings: [], startedAt: Date.now(),
  })
  await runImportJob({
    jobId, tenantId: tenant.tenantId, userId: tenant.userId, entityName: 'items',
    entityConfig: config, businessType: 'auto_service', validRows: rows, mode, skipErrors,
  })
  return getJob(jobId)!
}

async function itemRow(tenantId: string, id: string) {
  const rows = await getTestDb().select().from(schema.items)
    .where(eq(schema.items.id, id))
  const row = rows.find(r => r.tenantId === tenantId)
  if (!row) throw new Error('Item not found for tenant: ' + id)
  return row
}

describe('US1 import tenant predicates and identifier uniqueness (T036/T044)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE
  let tenantA: UomTenantFixture
  let tenantB: UomTenantFixture
  let itemA: string
  let itemB: string

  beforeAll(async () => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    pglite = await createMigratedPglite()
    pool = pgliteAsPool(pglite)
    const client = await pool.connect()
    const query = client.query.bind(client)
    client.query = async (input, values) => {
      const text = typeof input === 'string' ? input : input.text
      const params = values ?? (typeof input === 'string' ? [] : input.values ?? [])
      queries.push({ sql: text.toLowerCase().replace(/"/g, '').replace(/\s+/g, ' ').trim(), params })
      return query(input, values)
    }
    testDb = drizzle(client as never, { schema })

    tenantA = await createUomTenant(pglite, 'uom-tp-a')
    tenantB = await createUomTenant(pglite, 'uom-tp-b')

    const insertedA = await getTestDb().insert(schema.items).values({
      tenantId: tenantA.tenantId, name: 'A Item', sku: 'SHARED-SKU', barcode: 'SHARED-BC',
      unit: 'pcs', sellingPrice: '10.000', costPrice: '5.000', trackStock: true, isActive: true,
    }).returning({ id: schema.items.id })
    itemA = insertedA[0].id
    const insertedB = await getTestDb().insert(schema.items).values({
      tenantId: tenantB.tenantId, name: 'B Item', sku: 'SHARED-SKU', barcode: 'SHARED-BC',
      unit: 'pcs', sellingPrice: '99.000', costPrice: '5.000', trackStock: true, isActive: true,
    }).returning({ id: schema.items.id })
    itemB = insertedB[0].id
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  it('binds lookup and inventory reads and prelocks the batch before writes', async () => {
    const { tenantId, supplierId } = tenantA
    const [category] = await getTestDb().insert(schema.categories).values([
      { tenantId, name: 'Parts' }, { tenantId: tenantB.tenantId, name: 'Parts' },
    ]).returning()
    queries.length = 0
    const job = await runItemsJob(tenantA, 'tp-lookups', [{
      rowIndex: 2, errors: [], warnings: [], data: {
        name: 'Serial', sku: 'SER', unit: 'pcs', categoryName: 'Parts', supplierName: 'Supplier',
        trackSerialNumbers: true, sellingPrice: '1.000', barcode: 'SER-OLD',
      },
    }], 'insert', false)
    expect(job.imported).toBe(1)
    expect(queries.some(q => q.sql === 'set local role app_user')).toBe(true)
    expectTenant('categories', tenantId)
    expectTenant('suppliers', tenantId)
    const [serial] = await getTestDb().select().from(schema.items).where(eq(schema.items.sku, 'SER'))
    expect(serial).toMatchObject({ supplierId, categoryId: category.id, requiresWholeQuantity: true })
    const id = serial.id
    await pglite.query("UPDATE item_units SET quantity_increment = 2, barcode = 'KEEP' WHERE item_id = $1", [id])
    const mappings = () => getTestDb().select().from(schema.itemUnits).where(eq(schema.itemUnits.itemId, id))
    const before = await mappings()
    await setStock(pglite, tenantId, tenantA.warehouseId, id, '1.000')
    queries.length = 0
    const update = await runItemsJob(tenantA, 'tp-preserve', [
      { rowIndex: 2, errors: [], warnings: [], data: { id, barcode: 'SER-NEW', categoryName: 'New' } },
      { rowIndex: 3, errors: [], warnings: [], data: { id: itemA, sku: 'SHARED-SKU' } },
      { rowIndex: 4, errors: [], warnings: [], data: { id, unit: 'kg' } },
    ], 'update', true)
    expect(update.imported).toBe(2)
    expect(update.errors[0].message).toContain('UOM_BASE_LOCKED')
    expectTenant('items', tenantId)
    const index = (part: string) => queries.findIndex(q => q.sql.includes(part))
    const lock = index('order by items.id for update')
    expect(queries.slice(0, lock).flatMap(q => q.params)).toContain('uom:' + tenantId + ':identifier:ser-old')
    expect(lock).toBeGreaterThan(0)
    expect(index('order by u.id for update')).toBeGreaterThan(lock)
    expect(index('order by id for update')).toBeGreaterThan(index('order by u.id for update'))
    expect(index('insert into categories')).toBeGreaterThan(index('order by id for update'))
    expect(await mappings()).toEqual(before)
    expect((await itemRow(tenantId, id)).unit).toBe('pcs')
  })

  it('scopes warehouse reads to the actor and sums visible stock exactly', async () => {
    const { tenantId, branchId, activityId } = tenantA
    const db = getTestDb()
    const [user] = await db.insert(schema.users).values({
      tenantId, role: 'manager', accessMode: 'scoped', fullName: 'Manager',
      email: 'tp@example.test', passwordHash: 'fixture',
    }).returning()
    await db.insert(schema.userScopes).values({ tenantId, branchId, userId: user.id })
    const [other] = await db.insert(schema.branches).values({ tenantId, activityId, name: 'Other', code: 'B2' }).returning()
    const [visible, hidden] = await db.insert(schema.warehouses).values([
      { tenantId, branchId, name: 'Visible', code: 'W2' },
      { tenantId, branchId: other.id, name: 'Hidden', code: 'W3' },
    ]).returning()
    await setStock(pglite, tenantId, tenantA.warehouseId, itemA, '0.100')
    await setStock(pglite, tenantId, visible.id, itemA, '0.200')
    await setStock(pglite, tenantId, hidden.id, itemA, '9.000')
    ;(authWithCompany as jest.Mock).mockResolvedValue({ user: { id: user.id, tenantId, role: 'manager' } })
    const get = (id: string) => warehouseStock(new NextRequest('http://localhost/'), { params: Promise.resolve({ id }) })
    queries.length = 0
    const body = await (await get(itemA)).json()
    expect(body.totalStock).toBe('0.3')
    expect(body.warehouses).toHaveLength(2)
    for (const table of ['items', 'warehouses', 'warehouse_stock', 'item_units']) expectTenant(table, tenantId)
    expect((await get(itemB)).status).toBe(404)
  })

  it('US1 FR-004/T044 update by ID binds tenant_id and leaves the foreign tenant untouched', async () => {
    const beforeB = await itemRow(tenantB.tenantId, itemB)
    const job = await runItemsJob(tenantA, 'tp-job-id-own', [
      { rowIndex: 2, data: { id: itemA, sellingPrice: '12.500' }, errors: [], warnings: [] },
    ], 'update', false)
    expect(job.status).toBe('done')
    expect(job.imported).toBe(1)
    expect((await itemRow(tenantA.tenantId, itemA)).sellingPrice).toBe('12.500')
    expect(await itemRow(tenantB.tenantId, itemB)).toEqual(beforeB)
  })

  it('US1 FR-004/T044 foreign ID cannot update another tenant item', async () => {
    const beforeA = await itemRow(tenantA.tenantId, itemA)
    const beforeB = await itemRow(tenantB.tenantId, itemB)
    const job = await runItemsJob(tenantA, 'tp-job-foreign-id', [
      { rowIndex: 2, data: { id: itemB, name: 'Hacked', sellingPrice: '1.000' }, errors: [], warnings: [] },
    ], 'update', false)
    expect(job.status).toBe('done')
    expect(job.imported).toBe(0)
    expect(job.skipped).toBe(1)
    expect(job.errors[0].message).toBe('No matching record found')
    expect(await itemRow(tenantA.tenantId, itemA)).toEqual(beforeA)
    expect(await itemRow(tenantB.tenantId, itemB)).toEqual(beforeB)
  })

  it('US1 FR-004/T044 alternate-key updates bind tenant_id for colliding SKU and barcode values', async () => {
    const beforeB = await itemRow(tenantB.tenantId, itemB)
    const bySku = await runItemsJob(tenantA, 'tp-job-sku', [
      { rowIndex: 2, data: { sku: 'SHARED-SKU', name: 'A By SKU', sellingPrice: '13.000' }, errors: [], warnings: [] },
    ], 'update', false)
    expect(bySku.status).toBe('done')
    expect(bySku.imported).toBe(1)
    const afterSkuA = await itemRow(tenantA.tenantId, itemA)
    expect(afterSkuA.name).toBe('A By SKU')
    expect(afterSkuA.sellingPrice).toBe('13.000')
    expect(await itemRow(tenantB.tenantId, itemB)).toEqual(beforeB)

    const byBarcode = await runItemsJob(tenantA, 'tp-job-barcode', [
      { rowIndex: 2, data: { barcode: 'SHARED-BC', name: 'A By Barcode', sellingPrice: '14.000' }, errors: [], warnings: [] },
    ], 'update', false)
    expect(byBarcode.status).toBe('done')
    expect(byBarcode.imported).toBe(1)
    const afterBarcodeA = await itemRow(tenantA.tenantId, itemA)
    expect(afterBarcodeA.name).toBe('A By Barcode')
    expect(afterBarcodeA.sellingPrice).toBe('14.000')
    expect(await itemRow(tenantB.tenantId, itemB)).toEqual(beforeB)
  })

  it('US1 FR-004/T044 alternate-key update cannot reach a foreign tenant row through a missing id', async () => {
    const beforeA = await itemRow(tenantA.tenantId, itemA)
    const job = await runItemsJob(tenantB, 'tp-job-b-collide', [
      { rowIndex: 2, data: { id: itemB, sku: 'SHARED-SKU', name: 'B Own', sellingPrice: '88.000' }, errors: [], warnings: [] },
      { rowIndex: 3, data: { id: itemA, sku: 'SHARED-SKU', name: 'B Hack', sellingPrice: '2.000' }, errors: [], warnings: [] },
    ], 'update', false)
    expect(job.status).toBe('done')
    expect(job.imported).toBe(1)
    expect(job.skipped).toBe(1)
    const afterB = await itemRow(tenantB.tenantId, itemB)
    expect(afterB.name).toBe('B Own')
    expect(afterB.sellingPrice).toBe('88.000')
    expect(await itemRow(tenantA.tenantId, itemA)).toEqual(beforeA)
  })

  it('US1 FR-073/T044 preserves leading zeros and keeps identical barcodes private to each tenant', async () => {
    const insertA = await runItemsJob(tenantA, 'tp-job-zero-a', [
      { rowIndex: 2, data: { name: 'Zero A', sku: 'ZERO-A', sellingPrice: '5.000', unit: 'pcs', barcode: '000124' }, errors: [], warnings: [] },
    ], 'insert', false)
    expect(insertA.imported).toBe(1)
    const rowsA = await getTestDb().select().from(schema.items)
      .where(eq(schema.items.barcode, '000124'))
    expect(rowsA.filter(r => r.tenantId === tenantA.tenantId)).toHaveLength(1)
    expect(rowsA.find(r => r.tenantId === tenantA.tenantId)!.barcode).toBe('000124')

    const duplicateA = await runItemsJob(tenantA, 'tp-job-zero-dup-a', [
      { rowIndex: 2, data: { name: 'Zero A2', sku: 'ZERO-A2', sellingPrice: '5.000', unit: 'pcs', barcode: '000124' }, errors: [], warnings: [] },
    ], 'insert', true)
    expect(duplicateA.imported).toBe(0)
    expect(duplicateA.skipped).toBe(1)
    expect(duplicateA.errors[0].message).toContain('UOM_BARCODE_DUPLICATE')

    const insertB = await runItemsJob(tenantB, 'tp-job-zero-b', [
      { rowIndex: 2, data: { name: 'Zero B', sku: 'ZERO-B', sellingPrice: '6.000', unit: 'pcs', barcode: '000124' }, errors: [], warnings: [] },
    ], 'insert', false)
    expect(insertB.imported).toBe(1)
    const zeroRows = await getTestDb().select().from(schema.items)
      .where(eq(schema.items.barcode, '000124'))
    expect(zeroRows).toHaveLength(2)
    expect(zeroRows.map(r => r.tenantId).sort()).toEqual([tenantA.tenantId, tenantB.tenantId].sort())
    expect(zeroRows.every(r => r.barcode === '000124')).toBe(true)
  })
})
