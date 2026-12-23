/** @jest-environment node */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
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

jest.mock('@/lib/db/storage-quota', () => ({
  ...jest.requireActual('@/lib/db/storage-quota'),
  requireQuota: jest.fn(async () => null),
  adjustFileStorage: jest.fn(async () => {}),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  ...jest.requireActual('@/lib/websocket/broadcast'),
  logAndBroadcast: jest.fn(),
  broadcastChange: jest.fn(),
  broadcastAccountChange: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.mock('@/lib/ai/anomaly-detector', () => ({ checkPriceChangeAnomalies: jest.fn() }))
jest.mock('@/lib/files', () => ({
  deleteFromR2: jest.fn(async () => {}),
  keyFromUrl: jest.fn(() => null),
}))
jest.mock('@/lib/utils/file-cleanup', () => ({
  deleteFilesByDocument: jest.fn(async () => {}),
  releaseDocumentFiles: jest.fn(async () => []),
}))
jest.mock('@/lib/files/storage-lifecycle', () => ({
  deleteObjectIfUnreferenced: jest.fn(async () => {}),
}))

import { authWithCompany } from '@/lib/auth'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import {
  createUomTenant,
  captureTenantSnapshot,
  expectUnchanged,
  type UomTenantFixture,
} from '@/lib/uom/test-support/fixtures'
import { POST as postItem } from '@/app/api/items/route'
import { PUT as putItem } from '@/app/api/items/[id]/route'
import { POST as postUnit } from '@/app/api/units-of-measure/route'
import { PUT as putItemUnits } from '@/app/api/items/[id]/units/route'
import { getEntityConfig } from '@/lib/import-export/entity-config'
import { createJob, getJob } from '@/lib/import-export/import-job-store'
import { runImportJob } from '@/lib/import-export/run-import-job'
import type { ParsedRow } from '@/lib/import-export/import-utils'

const SNAPSHOT_TABLES = [
  'units_of_measure',
  'item_units',
  'items',
  'warehouse_stock',
  'activity_logs',
] as const

let currentSession: Record<string, unknown> | null = null

function asUser(tenant: UomTenantFixture, role: 'owner' | 'cashier' = 'owner') {
  currentSession = {
    user: {
      id: tenant.userId,
      accountId: null,
      email: tenant.slug + '@example.test',
      name: role === 'owner' ? 'Owner' : 'Cashier',
      role,
      tenantId: tenant.tenantId,
      tenantSlug: tenant.slug,
      tenantName: tenant.slug,
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company',
    },
  }
  ;(authWithCompany as jest.Mock).mockImplementation(async () => currentSession)
}

function jsonRequest(url: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>
}

async function rows<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const result = await pglite.query<T>(text, params)
  return result.rows
}

async function createCashier(tenant: UomTenantFixture): Promise<string> {
  const result = await pglite.query<{ id: string }>(
    `INSERT INTO users (tenant_id, full_name, email, password_hash, role, access_mode)
     VALUES ($1, 'Cashier', $2, 'fixture', 'cashier', 'company') RETURNING id`,
    [tenant.tenantId, tenant.slug + '-cashier@example.test'],
  )
  return result.rows[0].id
}

interface MappingRow {
  id: string
  item_id: string
  unit_id: string
  unit_code: string
  conversion_factor: string
  quantity_increment: string
  is_base: boolean
  allow_purchase: boolean
  allow_sale: boolean
  allow_consumption: boolean
  is_default_purchase: boolean
  is_default_sale: boolean
  selling_price: string | null
  barcode: string | null
  is_active: boolean
  version: number
}

async function mappingRows(itemId: string): Promise<MappingRow[]> {
  return rows<MappingRow>(
    `SELECT m.id, m.item_id, m.unit_id, u.code AS unit_code,
            m.conversion_factor::text AS conversion_factor,
            m.quantity_increment::text AS quantity_increment,
            m.is_base, m.allow_purchase, m.allow_sale, m.allow_consumption,
            m.is_default_purchase, m.is_default_sale,
            m.selling_price::text AS selling_price, m.barcode, m.is_active, m.version
     FROM item_units m
     JOIN units_of_measure u ON u.tenant_id = m.tenant_id AND u.id = m.unit_id
     WHERE m.item_id = $1
     ORDER BY m.is_base DESC, lower(u.code), m.id`,
    [itemId],
  )
}

async function baseMapping(itemId: string): Promise<MappingRow> {
  const base = (await mappingRows(itemId)).find(r => r.is_base)
  if (!base) throw new Error('No base mapping for ' + itemId)
  return base
}

function payloadOf(row: MappingRow, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: row.id,
    unitId: row.unit_id,
    conversionFactor: row.conversion_factor,
    quantityIncrement: row.quantity_increment,
    isBase: row.is_base,
    allowPurchase: row.allow_purchase,
    allowSale: row.allow_sale,
    allowConsumption: row.allow_consumption,
    isDefaultPurchase: row.is_default_purchase,
    isDefaultSale: row.is_default_sale,
    sellingPrice: row.selling_price,
    barcode: row.barcode,
    isActive: row.is_active,
    version: row.version,
    ...overrides,
  }
}

async function putConfig(
  itemId: string,
  body: Record<string, unknown>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await putItemUnits(
    jsonRequest('http://localhost/api/items/' + itemId + '/units', 'PUT', body),
    { params: Promise.resolve({ id: itemId }) },
  )
  return { status: res.status, body: await readJson(res) }
}

async function createItemApi(tenant: UomTenantFixture, body: Record<string, unknown>) {
  asUser(tenant)
  const res = await postItem(jsonRequest('http://localhost/api/items', 'POST', {
    costPrice: 1, sellingPrice: 2, ...body,
  }))
  return { status: res.status, body: await readJson(res) }
}

async function createUnit(tenant: UomTenantFixture, code: string): Promise<string> {
  asUser(tenant)
  const res = await postUnit(jsonRequest('http://localhost/api/units-of-measure', 'POST', {
    code, nameEn: code, nameAr: code,
  }))
  expect(res.status).toBe(200)
  return ((await readJson(res)).unit as Record<string, unknown>).id as string
}

async function runItemsJob(
  tenant: UomTenantFixture,
  jobId: string,
  parsedRows: ParsedRow[],
  skipErrors: boolean,
) {
  const config = getEntityConfig('items')!
  createJob({
    jobId, tenantId: tenant.tenantId, userId: tenant.userId, entityName: 'items',
    status: 'processing', total: parsedRows.length, processed: 0, imported: 0, skipped: 0,
    autoCreated: 0, errors: [], warnings: [], startedAt: Date.now(),
  })
  await runImportJob({
    jobId, tenantId: tenant.tenantId, userId: tenant.userId, entityName: 'items',
    entityConfig: config, businessType: 'retail', validRows: parsedRows, mode: 'insert', skipErrors,
  })
  return getJob(jobId)!
}

async function latestItemAudit(tenantId: string, itemId: string) {
  return rows<Record<string, unknown>>(
    `SELECT * FROM activity_logs WHERE tenant_id = $1 AND entity_type = 'item' AND entity_id = $2
     ORDER BY created_at DESC, id DESC LIMIT 1`,
    [tenantId, itemId],
  )
}

describe('US1/US6 barcode and PLU assignment safety (FR-073..FR-076)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE
  let tenantA: UomTenantFixture
  let tenantB: UomTenantFixture
  let itemA: string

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
    tenantA = await createUomTenant(pglite, 'uom-bc-a')
    tenantB = await createUomTenant(pglite, 'uom-bc-b')
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  it('US1 FR-075 keeps leading zeros and refuses item, PLU and assignment collisions without writes', async () => {
    const created = await createItemApi(tenantA, {
      name: 'Scan A', sku: 'BC-A', barcode: '000124', pluCode: 'PLU-1',
    })
    expect(created.status).toBe(200)
    itemA = created.body.id as string
    const stored = await rows<Record<string, unknown>>(
      'SELECT barcode, plu_code FROM items WHERE id = $1', [itemA])
    expect(stored[0]).toMatchObject({ barcode: '000124', plu_code: 'PLU-1' })

    const audit = await latestItemAudit(tenantA.tenantId, itemA)
    expect(audit).toHaveLength(1)
    expect(audit[0].action).toBe('create')
    expect((audit[0].metadata as Record<string, unknown>).resourceType).toBe('item_identifiers')
    expect((audit[0].metadata as Record<string, unknown>).new).toMatchObject({ barcode: '000124', pluCode: 'PLU-1' })

    const snapshot = await captureTenantSnapshot(pglite, tenantA.tenantId, SNAPSHOT_TABLES)
    const barcodeMatchesPlu = await createItemApi(tenantA, {
      name: 'Collide PLU', sku: 'BC-B', barcode: 'PLU-1',
    })
    expect(barcodeMatchesPlu.status).toBe(409)
    expect(barcodeMatchesPlu.body.code).toBe('UOM_BARCODE_DUPLICATE')

    const pluMatchesBarcode = await createItemApi(tenantA, {
      name: 'Collide Barcode', sku: 'BC-C', pluCode: '000124',
    })
    expect(pluMatchesBarcode.status).toBe(409)
    expect(pluMatchesBarcode.body.code).toBe('UOM_BARCODE_DUPLICATE')

    const duplicateBarcode = await createItemApi(tenantA, {
      name: 'Duplicate Barcode', sku: 'BC-D', barcode: '000124',
    })
    expect(duplicateBarcode.status).toBe(409)
    expect(duplicateBarcode.body.code).toBe('UOM_BARCODE_DUPLICATE')
    await expectUnchanged(pglite, tenantA.tenantId, snapshot)
  })

  it('US1 FR-075 refuses mapping barcode collisions with item barcodes, PLUs and other mappings', async () => {
    const cartonUnitId = await createUnit(tenantA, 'bccarton')
    const itemM = (await createItemApi(tenantA, { name: 'Mapping M', sku: 'BC-M' })).body.id as string
    const baseM = await baseMapping(itemM)
    const basePayload = payloadOf(baseM, { quantityIncrement: '1.0000' })

    const snapshot = await captureTenantSnapshot(pglite, tenantA.tenantId, SNAPSHOT_TABLES)
    const collidesItem = await putConfig(itemM, {
      mappings: [
        basePayload,
        {
          unitId: cartonUnitId, conversionFactor: '24', quantityIncrement: '1.0000',
          allowPurchase: true, allowSale: true, allowConsumption: false,
          sellingPrice: null, barcode: '000124',
        },
      ],
    })
    expect(collidesItem.status).toBe(409)
    expect(collidesItem.body.code).toBe('UOM_BARCODE_DUPLICATE')
    const collidesPlu = await putConfig(itemM, {
      mappings: [
        basePayload,
        {
          unitId: cartonUnitId, conversionFactor: '24', quantityIncrement: '1.0000',
          allowPurchase: true, allowSale: true, allowConsumption: false,
          sellingPrice: null, barcode: 'PLU-1',
        },
      ],
    })
    expect(collidesPlu.status).toBe(409)
    expect(collidesPlu.body.code).toBe('UOM_BARCODE_DUPLICATE')
    await expectUnchanged(pglite, tenantA.tenantId, snapshot)

    const baseSharesOwnBarcode = await putConfig(itemA, {
      mappings: [payloadOf(await baseMapping(itemA), { quantityIncrement: '1.0000', barcode: '000124' })],
    })
    expect(baseSharesOwnBarcode.status).toBe(200)

    const claimed = await putConfig(itemM, {
      mappings: [
        basePayload,
        {
          unitId: cartonUnitId, conversionFactor: '24', quantityIncrement: '1.0000',
          allowPurchase: true, allowSale: true, allowConsumption: false,
          sellingPrice: null, barcode: 'BC-MAP-1',
        },
      ],
    })
    expect(claimed.status).toBe(200)

    const itemN = (await createItemApi(tenantA, { name: 'Mapping N', sku: 'BC-N' })).body.id as string
    const itemCollision = await createItemApi(tenantA, {
      name: 'Take Mapping Barcode', sku: 'BC-N2', barcode: 'BC-MAP-1',
    })
    expect(itemCollision.status).toBe(409)
    expect(itemCollision.body.code).toBe('UOM_BARCODE_DUPLICATE')
    const pluCollision = await createItemApi(tenantA, {
      name: 'Take Mapping Barcode As PLU', sku: 'BC-N3', pluCode: 'BC-MAP-1',
    })
    expect(pluCollision.status).toBe(409)
    expect(pluCollision.body.code).toBe('UOM_BARCODE_DUPLICATE')

    const baseN = await baseMapping(itemN)
    const otherCarton = await createUnit(tenantA, 'bccarton2')
    const mappingCollision = await putConfig(itemN, {
      mappings: [
        payloadOf(baseN, { quantityIncrement: '1.0000' }),
        {
          unitId: otherCarton, conversionFactor: '12', quantityIncrement: '1.0000',
          allowPurchase: true, allowSale: true, allowConsumption: false,
          sellingPrice: null, barcode: 'BC-MAP-1',
        },
      ],
    })
    expect(mappingCollision.status).toBe(409)
    expect(mappingCollision.body.code).toBe('UOM_BARCODE_DUPLICATE')
  })

  it('US1 FR-075 keeps inactive claims until cleared, denies reuse, then transfers with audit', async () => {
    const cartonUnitId = await createUnit(tenantA, 'claimcarton')
    const itemI = (await createItemApi(tenantA, { name: 'Claim I', sku: 'BC-I' })).body.id as string
    const baseI = await baseMapping(itemI)
    const basePayload = payloadOf(baseI, { quantityIncrement: '1.0000' })
    const claimed = await putConfig(itemI, {
      mappings: [
        basePayload,
        {
          unitId: cartonUnitId, conversionFactor: '12', quantityIncrement: '1.0000',
          allowPurchase: true, allowSale: true, allowConsumption: false,
          sellingPrice: null, barcode: 'CLAIM-1',
        },
      ],
    })
    expect(claimed.status).toBe(200)
    const cartonRow = (await mappingRows(itemI)).find(r => r.unit_id === cartonUnitId)!

    const deactivated = await putConfig(itemI, {
      mappings: [
        basePayload,
        payloadOf(cartonRow, { isActive: false }),
      ],
    })
    expect(deactivated.status).toBe(200)
    const inactiveRow = (await mappingRows(itemI)).find(r => r.unit_id === cartonUnitId)!
    expect(inactiveRow.is_active).toBe(false)
    expect(inactiveRow.barcode).toBe('CLAIM-1')

    const other = (await createItemApi(tenantA, { name: 'Reuse Mapping', sku: 'BC-REUSE-3' })).body.id as string
    const claimCarton = await createUnit(tenantA, 'claimcarton2')
    const snapshot = await captureTenantSnapshot(pglite, tenantA.tenantId, SNAPSHOT_TABLES)
    const asBarcode = await createItemApi(tenantA, { name: 'Reuse', sku: 'BC-REUSE-1', barcode: 'CLAIM-1' })
    expect(asBarcode.status).toBe(409)
    expect(asBarcode.body.code).toBe('UOM_BARCODE_DUPLICATE')
    const asPlu = await createItemApi(tenantA, { name: 'Reuse PLU', sku: 'BC-REUSE-2', pluCode: 'CLAIM-1' })
    expect(asPlu.status).toBe(409)
    expect(asPlu.body.code).toBe('UOM_BARCODE_DUPLICATE')
    const asMapping = await putConfig(other, {
      mappings: [
        payloadOf(await baseMapping(other), { quantityIncrement: '1.0000' }),
        {
          unitId: claimCarton, conversionFactor: '6', quantityIncrement: '1.0000',
          allowPurchase: true, allowSale: true, allowConsumption: false,
          sellingPrice: null, barcode: 'CLAIM-1',
        },
      ],
    })
    expect(asMapping.status).toBe(409)
    expect(asMapping.body.code).toBe('UOM_BARCODE_DUPLICATE')
    await expectUnchanged(pglite, tenantA.tenantId, snapshot)

    const reactivated = await putConfig(itemI, {
      mappings: [
        basePayload,
        payloadOf(await (async () => (await mappingRows(itemI)).find(r => r.unit_id === cartonUnitId)!)(), { isActive: true }),
      ],
    })
    expect(reactivated.status).toBe(200)
    expect((await mappingRows(itemI)).find(r => r.unit_id === cartonUnitId)!.barcode).toBe('CLAIM-1')

    const activeRow = (await mappingRows(itemI)).find(r => r.unit_id === cartonUnitId)!
    const cleared = await putConfig(itemI, {
      mappings: [
        basePayload,
        payloadOf(activeRow, { barcode: null }),
      ],
    })
    expect(cleared.status).toBe(200)
    expect((await mappingRows(itemI)).find(r => r.unit_id === cartonUnitId)!.barcode).toBeNull()
    const audit = await latestItemAudit(tenantA.tenantId, itemI)
    const metadata = audit[0].metadata as Record<string, unknown>
    const newMappings = (metadata.new as Record<string, unknown>).mappings as Array<Record<string, unknown>>
    const oldMappings = (metadata.previous as Record<string, unknown>).mappings as Array<Record<string, unknown>>
    expect(oldMappings.find(m => m.unitId === cartonUnitId)?.barcode).toBe('CLAIM-1')
    expect(newMappings.find(m => m.unitId === cartonUnitId)?.barcode).toBeNull()

    const transfer = await createItemApi(tenantA, {
      name: 'Transfer Receiver', sku: 'BC-TRANSFER', barcode: 'CLAIM-1',
    })
    expect(transfer.status).toBe(200)
    const transferId = transfer.body.id as string
    const stored = await rows<Record<string, unknown>>('SELECT barcode FROM items WHERE id = $1', [transferId])
    expect(stored[0].barcode).toBe('CLAIM-1')
    const transferAudit = await latestItemAudit(tenantA.tenantId, transferId)
    expect((transferAudit[0].metadata as Record<string, unknown>).resourceType).toBe('item_identifiers')
    expect((transferAudit[0].metadata as Record<string, unknown>).new).toMatchObject({ barcode: 'CLAIM-1' })

    const inactiveNew = await putConfig(other, {
      mappings: [
        payloadOf(await baseMapping(other), { quantityIncrement: '1.0000' }),
        {
          unitId: claimCarton, conversionFactor: '6', quantityIncrement: '1.0000',
          allowPurchase: true, allowSale: true, allowConsumption: false,
          sellingPrice: null, barcode: 'NEW-CLAIM-X', isActive: false,
        },
      ],
    })
    expect(inactiveNew.status).toBe(400)
    expect(inactiveNew.body.code).toBe('UOM_UNIT_INACTIVE')
  })

  it('US1 FR-076 requires permission and audits authorised barcode clearing and reassignment', async () => {
    const first = await createItemApi(tenantA, { name: 'Move One', sku: 'BC-MOVE-1', barcode: 'MOVE-1' })
    expect(first.status).toBe(200)
    const firstId = first.body.id as string
    const second = await createItemApi(tenantA, { name: 'Move Two', sku: 'BC-MOVE-2' })
    const secondId = second.body.id as string

    const occupied = await createItemApi(tenantA, { name: 'Move Try', sku: 'BC-MOVE-3', barcode: 'MOVE-1' })
    expect(occupied.status).toBe(409)
    expect(occupied.body.code).toBe('UOM_BARCODE_DUPLICATE')

    const cashierId = await createCashier(tenantA)
    asUser(tenantA, 'cashier')
    ;(currentSession!.user as Record<string, unknown>).id = cashierId
    const denied = await putItem(
      jsonRequest('http://localhost/api/items/' + firstId, 'PUT', {
        name: 'Move One', sku: 'BC-MOVE-1', sellingPrice: 2, costPrice: 1,
      }),
      { params: Promise.resolve({ id: firstId }) },
    )
    expect(denied.status).toBe(403)
    expect((await readJson(denied)).error).toBe('Insufficient permissions')

    asUser(tenantA)
    const cleared = await putItem(
      jsonRequest('http://localhost/api/items/' + firstId, 'PUT', {
        name: 'Move One', sku: 'BC-MOVE-1', sellingPrice: 2, costPrice: 1,
      }),
      { params: Promise.resolve({ id: firstId }) },
    )
    expect(cleared.status).toBe(200)
    expect((await rows<Record<string, unknown>>('SELECT barcode FROM items WHERE id = $1', [firstId]))[0].barcode).toBeNull()
    const clearAudit = await latestItemAudit(tenantA.tenantId, firstId)
    expect((clearAudit[0].metadata as Record<string, unknown>).resourceType).toBe('item_identifiers')
    expect((clearAudit[0].metadata as Record<string, unknown>).previous).toMatchObject({ barcode: 'MOVE-1' })
    expect((clearAudit[0].metadata as Record<string, unknown>).new).toMatchObject({ barcode: null })

    const assigned = await putItem(
      jsonRequest('http://localhost/api/items/' + secondId, 'PUT', {
        name: 'Move Two', sku: 'BC-MOVE-2', sellingPrice: 2, costPrice: 1, barcode: 'MOVE-1',
      }),
      { params: Promise.resolve({ id: secondId }) },
    )
    expect(assigned.status).toBe(200)
    expect((await rows<Record<string, unknown>>('SELECT barcode FROM items WHERE id = $1', [secondId]))[0].barcode).toBe('MOVE-1')
    const assignAudit = await latestItemAudit(tenantA.tenantId, secondId)
    expect((assignAudit[0].metadata as Record<string, unknown>).previous).toMatchObject({ barcode: null })
    expect((assignAudit[0].metadata as Record<string, unknown>).new).toMatchObject({ barcode: 'MOVE-1' })

    const otherTenant = await createItemApi(tenantB, {
      name: 'Tenant B Scan', sku: 'BC-B-1', barcode: '000124', pluCode: 'PLU-1',
    })
    expect(otherTenant.status).toBe(200)
    const storedB = await rows<Record<string, unknown>>(
      'SELECT barcode, plu_code FROM items WHERE id = $1', [otherTenant.body.id as string])
    expect(storedB[0]).toMatchObject({ barcode: '000124', plu_code: 'PLU-1' })
  })

  it('US1 FR-075 batch import duplicates skip with errors or roll back the batch when skipErrors is false', async () => {
    const soft = await runItemsJob(tenantA, 'bc-job-soft', [
      { rowIndex: 2, data: { name: 'Batch One', sku: 'BATCH-ONE', sellingPrice: '3.000', unit: 'pcs', barcode: 'BATCH-1' }, errors: [], warnings: [] },
      { rowIndex: 3, data: { name: 'Batch Two', sku: 'BATCH-TWO', sellingPrice: '3.000', unit: 'pcs', barcode: 'BATCH-1' }, errors: [], warnings: [] },
    ], true)
    expect(soft.status).toBe('done')
    expect(soft.imported).toBe(1)
    expect(soft.skipped).toBe(1)
    expect(soft.errors[0].message).toContain('UOM_BARCODE_DUPLICATE')
    const inserted = await rows<Record<string, unknown>>(
      'SELECT id FROM items WHERE tenant_id = $1 AND barcode = $2', [tenantA.tenantId, 'BATCH-1'])
    expect(inserted).toHaveLength(1)

    const hard = await runItemsJob(tenantA, 'bc-job-hard', [
      { rowIndex: 2, data: { name: 'Hard One', sku: 'HARD-ONE', sellingPrice: '3.000', unit: 'pcs', barcode: 'BATCH-2' }, errors: [], warnings: [] },
      { rowIndex: 3, data: { name: 'Hard Two', sku: 'HARD-TWO', sellingPrice: '3.000', unit: 'pcs', barcode: 'BATCH-2' }, errors: [], warnings: [] },
    ], false)
    expect(hard.status).toBe('error')
    const hardRows = await rows<Record<string, unknown>>(
      'SELECT id FROM items WHERE tenant_id = $1 AND barcode = $2', [tenantA.tenantId, 'BATCH-2'])
    expect(hardRows).toHaveLength(0)
  })
})
