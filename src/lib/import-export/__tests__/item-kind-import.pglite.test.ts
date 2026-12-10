/** @jest-environment node */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) {
    throw new Error('PGlite testDb is not initialized yet')
  }
  return testDb
}

jest.mock('@/lib/db', () => {
  const dbProxy = new Proxy(
    {},
    {
      get(_target, prop) {
        const instance = getTestDb() as unknown as Record<string | symbol, unknown>
        const value = instance[prop]
        return typeof value === 'function' ? value.bind(instance) : value
      },
    }
  )

  return {
    db: dbProxy,
    withTenant: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      cb(getTestDb())
    ),
    withTenantTransaction: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      getTestDb().transaction(cb as Parameters<ReturnType<typeof drizzle>['transaction']>[0])
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { getEntityConfig } from '@/lib/import-export/entity-config'
import { createJob, getJob } from '@/lib/import-export/import-job-store'
import { mapColumns, validateRows, type ParsedRow } from '@/lib/import-export/import-utils'
import { runImportJob } from '@/lib/import-export/run-import-job'

const TENANT_ID = '22222222-2222-4222-8222-222222225001'
const USER_ID = '33333333-3333-4333-8333-333333335001'
const ACT_ID = 'aaaa2222-2222-4222-8222-222222225001'
const BRANCH_ID = 'bbbb2222-2222-4222-8222-222222225001'
const WAREHOUSE_ID = 'cccc2222-2222-4222-8222-222222225001'

describe('items import kind and durationMinutes (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const pool = pgliteAsPool(pglite)
    const client = await pool.connect()
    testDb = drizzle(client as never, { schema })

    await testDb.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Salon Import Store',
      slug: 'salon-import-store',
      email: 'import@example.com',
      businessType: 'salon',
    })

    await testDb.insert(schema.activities).values({
      id: ACT_ID,
      tenantId: TENANT_ID,
      name: 'Salon Main',
      businessType: 'salon',
      isDefault: true,
      isActive: true,
    })

    await testDb.insert(schema.branches).values({
      id: BRANCH_ID,
      tenantId: TENANT_ID,
      activityId: ACT_ID,
      name: 'Main Branch',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })

    await testDb.insert(schema.warehouses).values({
      id: WAREHOUSE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      name: 'Main Store',
      code: 'MAIN-WH',
      isDefault: true,
      isActive: true,
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    await testDb.delete(schema.warehouseStock)
    await testDb.delete(schema.items)
  })

  it('maps Kind and Duration (min) headers and normalizes English and Arabic kind aliases', () => {
    const config = getEntityConfig('items')!
    const mapping = mapColumns(['Name', 'Selling Price', 'Kind', 'Duration (min)'], config, 'salon')
    expect(mapping).toEqual({
      Name: 'name',
      'Selling Price': 'sellingPrice',
      Kind: 'kind',
      'Duration (min)': 'durationMinutes',
    })

    const result = validateRows(
      [
        { Name: 'Svc EN', 'Selling Price': '20', Kind: 'service', 'Duration (min)': '30' },
        { Name: 'Svc EN Plural', 'Selling Price': '25', Kind: 'Services', 'Duration (min)': '45' },
        { Name: 'Svc AR', 'Selling Price': '30', Kind: 'خدمة', 'Duration (min)': '60' },
        { Name: 'Svc AR Plural', 'Selling Price': '35', Kind: 'خدمات', 'Duration (min)': '15' },
        { Name: 'Prd EN', 'Selling Price': '10', Kind: 'Products', 'Duration (min)': '' },
        { Name: 'Prd AR', 'Selling Price': '12', Kind: 'منتج', 'Duration (min)': '' },
        { Name: 'Prd AR Plural', 'Selling Price': '14', Kind: 'منتجات', 'Duration (min)': '' },
        { Name: 'Bad Kind', 'Selling Price': '10', Kind: 'bundle', 'Duration (min)': '' },
      ],
      config,
      mapping,
      'insert',
      'salon'
    )

    expect(result.validRows.map((r) => ({ name: r.data.name, kind: r.data.kind, durationMinutes: r.data.durationMinutes }))).toEqual([
      { name: 'Svc EN', kind: 'service', durationMinutes: 30 },
      { name: 'Svc EN Plural', kind: 'service', durationMinutes: 45 },
      { name: 'Svc AR', kind: 'service', durationMinutes: 60 },
      { name: 'Svc AR Plural', kind: 'service', durationMinutes: 15 },
      { name: 'Prd EN', kind: 'product', durationMinutes: '' },
      { name: 'Prd AR', kind: 'product', durationMinutes: '' },
      { name: 'Prd AR Plural', kind: 'product', durationMinutes: '' },
    ])
    expect(result.invalidRows).toHaveLength(1)
    expect(result.invalidRows[0].rowIndex).toBe(8)
  })

  it('rejects service row without duration with row error while importing valid service and empty-kind product rows', async () => {
    const config = getEntityConfig('items')!
    const validRows: ParsedRow[] = [
      {
        rowIndex: 1,
        data: {
          name: 'Haircut',
          sellingPrice: '20',
          kind: 'service',
          durationMinutes: 45,
          trackStock: true,
        },
        errors: [],
        warnings: [],
      },
      {
        rowIndex: 2,
        data: {
          name: 'Missing Duration Service',
          sellingPrice: '15',
          kind: 'service',
        },
        errors: [],
        warnings: [],
      },
      {
        rowIndex: 3,
        data: {
          name: 'Shampoo',
          sellingPrice: '10',
        },
        errors: [],
        warnings: [],
      },
    ]

    const jobId = 'job-salon-kind-1'
    createJob({
      jobId,
      tenantId: TENANT_ID,
      userId: USER_ID,
      entityName: 'items',
      status: 'processing',
      total: validRows.length,
      processed: 0,
      imported: 0,
      skipped: 0,
      autoCreated: 0,
      errors: [],
      warnings: [],
      startedAt: Date.now(),
    })

    await runImportJob({
      jobId,
      tenantId: TENANT_ID,
      userId: USER_ID,
      entityName: 'items',
      entityConfig: config,
      businessType: 'salon',
      validRows,
      mode: 'insert',
      skipErrors: true,
    })

    const job = getJob(jobId)
    expect(job).toBeDefined()
    expect(job!.status).toBe('done')
    expect(job!.imported).toBe(2)
    expect(job!.skipped).toBe(1)
    expect(job!.errors).toHaveLength(1)
    expect(job!.errors[0].row).toBe(2)
    expect(job!.errors[0].message.toLowerCase()).toContain('duration')

    const inserted = await testDb
      .select()
      .from(schema.items)
      .where(eq(schema.items.tenantId, TENANT_ID))
    expect(inserted).toHaveLength(2)

    const haircut = inserted.find((item) => item.name === 'Haircut')
    expect(haircut).toMatchObject({
      kind: 'service',
      durationMinutes: 45,
      trackStock: false,
      trackBatches: false,
      trackSerialNumbers: false,
    })

    const shampoo = inserted.find((item) => item.name === 'Shampoo')
    expect(shampoo).toMatchObject({
      kind: 'product',
      durationMinutes: null,
    })
  })

  it('update mode: rejects converting a product with stock into a service as a row error', async () => {
    const config = getEntityConfig('items')!
    const [product] = await testDb
      .insert(schema.items)
      .values({
        tenantId: TENANT_ID,
        name: 'Stocked Shampoo',
        sku: 'PRD-STK-1',
        sellingPrice: '12.000',
        kind: 'product',
        durationMinutes: null,
        trackStock: true,
      })
      .returning()

    await testDb.insert(schema.warehouseStock).values({
      tenantId: TENANT_ID,
      warehouseId: WAREHOUSE_ID,
      itemId: product.id,
      currentStock: '5.000',
    })

    const mapping = mapColumns(['SKU', 'Kind', 'Duration (min)'], config, 'salon')
    const validation = validateRows(
      [{ SKU: 'PRD-STK-1', Kind: 'service', 'Duration (min)': '30' }],
      config,
      mapping,
      'update',
      'salon'
    )
    expect(validation.validRows).toHaveLength(1)

    const jobId = 'job-salon-update-stock-block'
    createJob({
      jobId,
      tenantId: TENANT_ID,
      userId: USER_ID,
      entityName: 'items',
      status: 'processing',
      total: validation.validRows.length,
      processed: 0,
      imported: 0,
      skipped: 0,
      autoCreated: 0,
      errors: [],
      warnings: [],
      startedAt: Date.now(),
    })

    await runImportJob({
      jobId,
      tenantId: TENANT_ID,
      userId: USER_ID,
      entityName: 'items',
      entityConfig: config,
      businessType: 'salon',
      validRows: validation.validRows,
      mode: 'update',
      skipErrors: true,
    })

    const job = getJob(jobId)
    expect(job).toBeDefined()
    expect(job!.status).toBe('done')
    expect(job!.imported).toBe(0)
    expect(job!.skipped).toBe(1)
    expect(job!.errors).toHaveLength(1)
    expect(job!.errors[0].row).toBe(1)
    expect(job!.errors[0].message.toLowerCase()).toContain('stock')

    const [persisted] = await testDb
      .select()
      .from(schema.items)
      .where(eq(schema.items.id, product.id))
    expect(persisted.kind).toBe('product')
    expect(persisted.durationMinutes).toBeNull()
    expect(persisted.trackStock).toBe(true)
  })

  it('update mode: updates a service sellingPrice without a Kind column and keeps trackStock=false', async () => {
    const config = getEntityConfig('items')!
    const [service] = await testDb
      .insert(schema.items)
      .values({
        tenantId: TENANT_ID,
        name: 'Manicure',
        sku: 'SRV-MAN-1',
        sellingPrice: '15.000',
        kind: 'service',
        durationMinutes: 30,
        trackStock: false,
        trackBatches: false,
        trackSerialNumbers: false,
      })
      .returning()

    const mapping = mapColumns(['SKU', 'Selling Price'], config, 'salon')
    const validation = validateRows(
      [{ SKU: 'SRV-MAN-1', 'Selling Price': '22.5' }],
      config,
      mapping,
      'update',
      'salon'
    )
    expect(validation.validRows).toHaveLength(1)
    expect(validation.validRows[0].data.trackStock).toBeUndefined()

    const jobId = 'job-salon-update-service-price'
    createJob({
      jobId,
      tenantId: TENANT_ID,
      userId: USER_ID,
      entityName: 'items',
      status: 'processing',
      total: validation.validRows.length,
      processed: 0,
      imported: 0,
      skipped: 0,
      autoCreated: 0,
      errors: [],
      warnings: [],
      startedAt: Date.now(),
    })

    await runImportJob({
      jobId,
      tenantId: TENANT_ID,
      userId: USER_ID,
      entityName: 'items',
      entityConfig: config,
      businessType: 'salon',
      validRows: validation.validRows,
      mode: 'update',
      skipErrors: true,
    })

    const job = getJob(jobId)
    expect(job).toBeDefined()
    expect(job!.status).toBe('done')
    expect(job!.imported).toBe(1)
    expect(job!.skipped).toBe(0)
    expect(job!.errors).toHaveLength(0)

    const [persisted] = await testDb
      .select()
      .from(schema.items)
      .where(eq(schema.items.id, service.id))
    expect(persisted.sellingPrice).toBe('22.500')
    expect(persisted.kind).toBe('service')
    expect(persisted.durationMinutes).toBe(30)
    expect(persisted.trackStock).toBe(false)
    expect(persisted.trackBatches).toBe(false)
    expect(persisted.trackSerialNumbers).toBe(false)
  })
})
