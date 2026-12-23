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
  seedReferenceFixture,
  setStock,
  type ReferenceFixture,
  type UomTenantFixture,
} from '@/lib/uom/test-support/fixtures'
import { POST as postItem } from '@/app/api/items/route'
import { PUT as putItem } from '@/app/api/items/[id]/route'
import { POST as postUnit } from '@/app/api/units-of-measure/route'
import { PUT as putItemUnits } from '@/app/api/items/[id]/units/route'
import { GET as getBarcodeLookup } from '@/app/api/items/barcode-lookup/route'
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

describe('US6 exact barcode lookup (T112, FR-070..FR-076)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE
  let lookupPglite: PGliteType
  let tenantA: UomTenantFixture
  let tenantB: UomTenantFixture
  let wdA: ReferenceFixture
  let wdB: ReferenceFixture
  let extraBranchId: string
  let extraWarehouseId: string
  let scopedCashierId: string
  let scopedBuyerId: string
  let extraSupplierId: string
  let purchaseOnlyBarcode: string
  let inactiveMapBarcode: string
  let inactiveUnitId: string
  let inactiveUnitBarcode: string
  let hiddenItemId: string
  let hiddenItemBarcode: string
  let supplierCostValue: string
  let poLineId: string
  let poLinePrice: string
  let cancelledPoLineId: string
  let otherBranchPoLineId: string
  let tenantBPoLineId: string
  let baseMapOnlyItemId: string
  let baseMapOnlyMappingId: string
  let baseMapOnlyBarcode: string

  async function lookupQuery<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
    const result = await lookupPglite.query<T>(text, params)
    return result.rows
  }

  function asTenantUser(
    tenant: UomTenantFixture,
    role: 'owner' | 'cashier' | 'purchase_manager' = 'owner',
    userId = tenant.userId,
  ) {
    currentSession = {
      user: {
        id: userId,
        accountId: null,
        email: tenant.slug + '-' + role + '@example.test',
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

  async function callLookup(params: Record<string, string>) {
    const search = new URLSearchParams(params).toString()
    const res = await getBarcodeLookup(
      new NextRequest('http://localhost/api/items/barcode-lookup?' + search, { method: 'GET' }),
    )
    return { status: res.status, body: await readJson(res) }
  }

  beforeAll(async () => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    lookupPglite = await createMigratedPglite()
    const basePool = pgliteAsPool(lookupPglite)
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

    tenantA = await createUomTenant(lookupPglite, 'uom-lkp-a')
    tenantB = await createUomTenant(lookupPglite, 'uom-lkp-b')
    wdA = await seedReferenceFixture(lookupPglite, tenantA, 'WD')
    wdB = await seedReferenceFixture(lookupPglite, tenantB, 'WD')

    // Tenant A WD: base cost 0.300, barcode 000123, PLU PLU-000123, carton barcode 000124.
    // Stock: 48 physical, 24 reserved -> 24 available base -> 1 available carton.
    await lookupPglite.query(
      `UPDATE items SET barcode = '000123', plu_code = 'PLU-000123', cost_price = '0.300'
       WHERE tenant_id = $1 AND id = $2`,
      [tenantA.tenantId, wdA.itemId],
    )
    // Base mapping shares item barcode 000123 to prove FR-071 deduplication.
    await lookupPglite.query(
      `UPDATE item_units SET barcode = '000123' WHERE tenant_id = $1 AND id = $2`,
      [tenantA.tenantId, wdA.baseMappingId],
    )
    await lookupPglite.query(
      `UPDATE item_units SET barcode = '000124' WHERE tenant_id = $1 AND id = $2`,
      [tenantA.tenantId, wdA.cartonMappingId],
    )
    await setStock(lookupPglite, tenantA.tenantId, tenantA.warehouseId, wdA.itemId, '48.000', '24.000')

    // Tenant B independently assigns 000124 with distinct price (9.500) and stock (72.000).
    await lookupPglite.query(
      `UPDATE item_units SET barcode = '000124', selling_price = '9.500'
       WHERE tenant_id = $1 AND id = $2`,
      [tenantB.tenantId, wdB.cartonMappingId],
    )
    await setStock(lookupPglite, tenantB.tenantId, tenantB.warehouseId, wdB.itemId, '72.000', '0.000')

    // Distinct purchase prices for context=purchase checks:
    // item-cost = 0.300 * 24 = 7.200, supplier-cost = 0.250 * 24 = 6.000, source-line = 0.280 * 24 = 6.720.
    supplierCostValue = '0.250'
    await lookupPglite.query(
      `INSERT INTO item_supplier_costs (tenant_id, item_id, supplier_id, last_cost_price)
       VALUES ($1, $2, $3, $4)`,
      [tenantA.tenantId, wdA.itemId, tenantA.supplierId, supplierCostValue],
    )
    poLinePrice = '0.280'
    const poRes = await lookupPglite.query<{ id: string }>(
      `INSERT INTO purchase_orders (tenant_id, order_no, supplier_id, warehouse_id, branch_id, subtotal, tax_amount, total, status)
       VALUES ($1, 'PO-LKP-1', $2, $3, $4, '0.560', '0.000', '0.560', 'confirmed') RETURNING id`,
      [tenantA.tenantId, tenantA.supplierId, tenantA.warehouseId, tenantA.branchId],
    )
    const poLineRes = await lookupPglite.query<{ id: string }>(
      `INSERT INTO purchase_order_items (tenant_id, purchase_order_id, item_id, item_name, quantity, unit_price, total)
       VALUES ($1, $2, $3, 'Fixture WD', '2.000', $4, '0.560') RETURNING id`,
      [tenantA.tenantId, poRes.rows[0].id, wdA.itemId, poLinePrice],
    )
    poLineId = poLineRes.rows[0].id

    // Purchase-only carton mapping on WD (allow_sale = false, allow_purchase = true).
    const poOnlyUnit = (await lookupPglite.query<{ id: string }>(
      `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
       VALUES ($1, 'casepo', 'Case PO', 'صندوق شراء') RETURNING id`,
      [tenantA.tenantId],
    )).rows[0].id
    purchaseOnlyBarcode = '000200'
    await lookupPglite.query(
      `INSERT INTO item_units (
         tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
         is_base, allow_purchase, allow_sale, allow_consumption,
         is_default_purchase, is_default_sale, barcode, is_active, version
       ) VALUES ($1, $2, $3, '24', '1.0000', false, true, false, false, false, false, $4, true, 1)`,
      [tenantA.tenantId, wdA.itemId, poOnlyUnit, purchaseOnlyBarcode],
    )

    // Mapping for inactive-mapping check (assigned active, then deactivated while keeping claim).
    const inactMapUnit = (await lookupPglite.query<{ id: string }>(
      `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
       VALUES ($1, 'packinact', 'Pack Inact', 'عبوة متوقفة') RETURNING id`,
      [tenantA.tenantId],
    )).rows[0].id
    inactiveMapBarcode = '000300'
    await lookupPglite.query(
      `INSERT INTO item_units (
         tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
         is_base, allow_purchase, allow_sale, allow_consumption,
         is_default_purchase, is_default_sale, barcode, is_active, version
       ) VALUES ($1, $2, $3, '6', '1.0000', false, true, true, false, false, false, $4, true, 1)`,
      [tenantA.tenantId, wdA.itemId, inactMapUnit, inactiveMapBarcode],
    )
    await lookupPglite.query(
      `UPDATE item_units SET is_active = false WHERE tenant_id = $1 AND barcode = $2`,
      [tenantA.tenantId, inactiveMapBarcode],
    )

    // Mapping for inactive-unit check (unit deactivated while mapping stays active).
    inactiveUnitId = (await lookupPglite.query<{ id: string }>(
      `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
       VALUES ($1, 'trayinact', 'Tray Inact', 'صينية متوقفة') RETURNING id`,
      [tenantA.tenantId],
    )).rows[0].id
    inactiveUnitBarcode = '000301'
    await lookupPglite.query(
      `INSERT INTO item_units (
         tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
         is_base, allow_purchase, allow_sale, allow_consumption,
         is_default_purchase, is_default_sale, barcode, is_active, version
       ) VALUES ($1, $2, $3, '12', '1.0000', false, true, true, false, false, false, $4, true, 1)`,
      [tenantA.tenantId, wdA.itemId, inactiveUnitId, inactiveUnitBarcode],
    )
    await lookupPglite.query(
      `UPDATE units_of_measure SET is_active = false WHERE tenant_id = $1 AND id = $2`,
      [tenantA.tenantId, inactiveUnitId],
    )

    // Hidden (inactive) item.
    hiddenItemBarcode = '000400'
    hiddenItemId = (await lookupPglite.query<{ id: string }>(
      `INSERT INTO items (tenant_id, name, sku, unit, selling_price, cost_price, track_stock, barcode, is_active)
       VALUES ($1, 'Hidden Item', 'HID-1', 'pcs', '1.000', '0.500', true, $2, false) RETURNING id`,
      [tenantA.tenantId, hiddenItemBarcode],
    )).rows[0].id

    // Ambiguous legacy data: item 1 barcode = '000125' and item 2 plu_code = '000125'.
    // Temporarily bypass uom_items_barcode_guard_trg for this seed only; re-enable in finally.
    await lookupPglite.exec('ALTER TABLE items DISABLE TRIGGER uom_items_barcode_guard_trg')
    try {
      await lookupPglite.query(
        `INSERT INTO items (tenant_id, name, sku, unit, selling_price, cost_price, track_stock, barcode, is_active)
         VALUES ($1, 'Ambig One', 'AMB-1', 'pcs', '1.000', '0.500', true, '000125', true)`,
        [tenantA.tenantId],
      )
      await lookupPglite.query(
        `INSERT INTO items (tenant_id, name, sku, unit, selling_price, cost_price, track_stock, plu_code, is_active)
         VALUES ($1, 'Ambig Two', 'AMB-2', 'pcs', '2.000', '1.000', true, '000125', true)`,
        [tenantA.tenantId],
      )
    } finally {
      await lookupPglite.exec('ALTER TABLE items ENABLE TRIGGER uom_items_barcode_guard_trg')
    }

    // Second branch + warehouse and a cashier scoped ONLY to tenantA.branchId.
    extraBranchId = (await lookupPglite.query<{ id: string }>(
      `INSERT INTO branches (tenant_id, activity_id, code, name, is_default)
       VALUES ($1, $2, 'B2', 'Branch 2', false) RETURNING id`,
      [tenantA.tenantId, tenantA.activityId],
    )).rows[0].id
    extraWarehouseId = (await lookupPglite.query<{ id: string }>(
      `INSERT INTO warehouses (tenant_id, branch_id, code, name, is_default)
       VALUES ($1, $2, 'W2', 'Warehouse 2', false) RETURNING id`,
      [tenantA.tenantId, extraBranchId],
    )).rows[0].id
    scopedCashierId = (await lookupPglite.query<{ id: string }>(
      `INSERT INTO users (tenant_id, full_name, email, password_hash, role, access_mode)
       VALUES ($1, 'Scoped Cashier', 'uom-lkp-a-scoped@example.test', 'fixture', 'cashier', 'scoped') RETURNING id`,
      [tenantA.tenantId],
    )).rows[0].id
    await lookupPglite.query(
      `INSERT INTO user_scopes (tenant_id, user_id, branch_id) VALUES ($1, $2, $3)`,
      [tenantA.tenantId, scopedCashierId, tenantA.branchId],
    )

    // Scoped buyer (managePurchases permission) restricted ONLY to tenantA.branchId.
    scopedBuyerId = (await lookupPglite.query<{ id: string }>(
      `INSERT INTO users (tenant_id, full_name, email, password_hash, role, access_mode)
       VALUES ($1, 'Scoped Buyer', 'uom-lkp-a-buyer@example.test', 'fixture', 'purchase_manager', 'scoped') RETURNING id`,
      [tenantA.tenantId],
    )).rows[0].id
    await lookupPglite.query(
      `INSERT INTO user_scopes (tenant_id, user_id, branch_id) VALUES ($1, $2, $3)`,
      [tenantA.tenantId, scopedBuyerId, tenantA.branchId],
    )

    // Second supplier in tenantA plus cancelled, out-of-branch, and cross-tenant PO lines
    // for purchase sourceLineId / supplierId hardening checks.
    extraSupplierId = (await lookupPglite.query<{ id: string }>(
      `INSERT INTO suppliers (tenant_id, name) VALUES ($1, 'Other Supplier') RETURNING id`,
      [tenantA.tenantId],
    )).rows[0].id

    const cancelledPoRes = await lookupPglite.query<{ id: string }>(
      `INSERT INTO purchase_orders (tenant_id, order_no, supplier_id, warehouse_id, branch_id, subtotal, tax_amount, total, status)
       VALUES ($1, 'PO-LKP-CANCELLED', $2, $3, $4, '0.280', '0.000', '0.280', 'cancelled') RETURNING id`,
      [tenantA.tenantId, tenantA.supplierId, tenantA.warehouseId, tenantA.branchId],
    )
    cancelledPoLineId = (await lookupPglite.query<{ id: string }>(
      `INSERT INTO purchase_order_items (tenant_id, purchase_order_id, item_id, item_name, quantity, unit_price, total)
       VALUES ($1, $2, $3, 'Fixture WD Cancelled', '1.000', '0.280', '0.280') RETURNING id`,
      [tenantA.tenantId, cancelledPoRes.rows[0].id, wdA.itemId],
    )).rows[0].id

    const otherBranchPoRes = await lookupPglite.query<{ id: string }>(
      `INSERT INTO purchase_orders (tenant_id, order_no, supplier_id, warehouse_id, branch_id, subtotal, tax_amount, total, status)
       VALUES ($1, 'PO-LKP-B2', $2, $3, $4, '0.280', '0.000', '0.280', 'confirmed') RETURNING id`,
      [tenantA.tenantId, tenantA.supplierId, extraWarehouseId, extraBranchId],
    )
    otherBranchPoLineId = (await lookupPglite.query<{ id: string }>(
      `INSERT INTO purchase_order_items (tenant_id, purchase_order_id, item_id, item_name, quantity, unit_price, total)
       VALUES ($1, $2, $3, 'Fixture WD Branch 2', '1.000', '0.280', '0.280') RETURNING id`,
      [tenantA.tenantId, otherBranchPoRes.rows[0].id, wdA.itemId],
    )).rows[0].id

    const tenantBPoRes = await lookupPglite.query<{ id: string }>(
      `INSERT INTO purchase_orders (tenant_id, order_no, supplier_id, warehouse_id, branch_id, subtotal, tax_amount, total, status)
       VALUES ($1, 'PO-LKP-TB', $2, $3, $4, '0.280', '0.000', '0.280', 'confirmed') RETURNING id`,
      [tenantB.tenantId, tenantB.supplierId, tenantB.warehouseId, tenantB.branchId],
    )
    tenantBPoLineId = (await lookupPglite.query<{ id: string }>(
      `INSERT INTO purchase_order_items (tenant_id, purchase_order_id, item_id, item_name, quantity, unit_price, total)
       VALUES ($1, $2, $3, 'Fixture WD Tenant B', '1.000', '0.280', '0.280') RETURNING id`,
      [tenantB.tenantId, tenantBPoRes.rows[0].id, wdB.itemId],
    )).rows[0].id

    // Item whose items.barcode is NULL while only its base item_units.barcode matches.
    baseMapOnlyBarcode = '000555'
    baseMapOnlyItemId = (await lookupPglite.query<{ id: string }>(
      `INSERT INTO items (tenant_id, name, sku, unit, selling_price, cost_price, track_stock, barcode, plu_code, is_active)
       VALUES ($1, 'Base Map Only', 'BASE-MAP-ONLY', 'pcs', '1.500', '0.900', true, NULL, NULL, true) RETURNING id`,
      [tenantA.tenantId],
    )).rows[0].id
    baseMapOnlyMappingId = (await lookupPglite.query<{ id: string }>(
      `UPDATE item_units SET barcode = $3
       WHERE tenant_id = $1 AND item_id = $2 AND is_base = true
       RETURNING id`,
      [tenantA.tenantId, baseMapOnlyItemId, baseMapOnlyBarcode],
    )).rows[0].id
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (lookupPglite) await lookupPglite.close()
  })

  it('US6 FR-070..FR-072 resolves legacy base barcode, PLU, and unit mapping barcode with scoped availability', async () => {
    asTenantUser(tenantA, 'owner')
    const snapshot = await captureTenantSnapshot(lookupPglite, tenantA.tenantId, SNAPSHOT_TABLES)

    const baseRes = await callLookup({ barcode: '000123', warehouseId: tenantA.warehouseId })
    expect(baseRes.status).toBe(200)
    expect(baseRes.body).toMatchObject({
      matchedSource: 'item-barcode',
      context: 'sale',
      currency: 'KWD',
      priceSource: 'proportional',
      resolvedPrice: '0.350',
      unitPrice: '0.350',
      id: wdA.itemId,
      itemId: wdA.itemId,
      itemUnitId: wdA.baseMappingId,
      unitCode: 'pcs',
      baseUnitCode: 'pcs',
      conversionFactor: '1',
      quantityIncrement: '1',
      // Raw UPDATE item_units SET barcode = ... in beforeAll fires uom_item_units_guard_trg,
      // incrementing version from 1 to 2.
      unitVersion: 2,
      barcode: '000123',
      pluCode: 'PLU-000123',
      sellingPrice: '0.350',
      costPrice: '0.300',
      currentStock: '48.000',
      reservedStock: '24.000',
      availableStock: '24',
      availableBaseStock: '24.000',
      availableBaseQuantity: '24.000',
      availableInUnit: '24',
      availableSelectedQuantity: '24',
      trackStock: true,
      trackSerialNumbers: false,
      isWeighable: false,
      isBase: true,
    })

    const pluRes = await callLookup({ barcode: 'PLU-000123', warehouseId: tenantA.warehouseId })
    expect(pluRes.status).toBe(200)
    expect(pluRes.body).toMatchObject({
      matchedSource: 'item-plu',
      itemId: wdA.itemId,
      itemUnitId: wdA.baseMappingId,
      unitCode: 'pcs',
      conversionFactor: '1',
      resolvedPrice: '0.350',
      priceSource: 'proportional',
      availableInUnit: '24',
    })

    const cartonRes = await callLookup({ barcode: '000124', warehouseId: tenantA.warehouseId })
    expect(cartonRes.status).toBe(200)
    expect(cartonRes.body).toMatchObject({
      matchedSource: 'unit-barcode',
      context: 'sale',
      currency: 'KWD',
      priceSource: 'explicit',
      resolvedPrice: '7.800',
      unitPrice: '7.800',
      itemId: wdA.itemId,
      itemUnitId: wdA.cartonMappingId,
      unitCode: 'carton',
      baseUnitCode: 'pcs',
      conversionFactor: '24',
      quantityIncrement: '1',
      // Raw UPDATE item_units SET barcode = ... in beforeAll fires uom_item_units_guard_trg,
      // incrementing version from 1 to 2.
      unitVersion: 2,
      availableBaseStock: '24.000',
      availableBaseQuantity: '24.000',
      availableInUnit: '1',
      availableSelectedQuantity: '1',
      isBase: false,
    })

    await expectUnchanged(lookupPglite, tenantA.tenantId, snapshot)
  })

  it('US6 FR-075 preserves leading zeros and refuses unknown codes, invalid UUIDs and out-of-scope warehouses', async () => {
    asTenantUser(tenantA, 'owner')
    const snapshot = await captureTenantSnapshot(lookupPglite, tenantA.tenantId, SNAPSHOT_TABLES)

    const stripped = await callLookup({ barcode: '123', warehouseId: tenantA.warehouseId })
    expect(stripped.status).toBe(404)
    expect(stripped.body.code).toBe('UOM_BARCODE_NOT_FOUND')

    const unknown = await callLookup({ barcode: '000999', warehouseId: tenantA.warehouseId })
    expect(unknown.status).toBe(404)
    expect(unknown.body.code).toBe('UOM_BARCODE_NOT_FOUND')

    for (const param of ['warehouseId', 'supplierId', 'sourceLineId'] as const) {
      const invalid = await callLookup({ barcode: '000124', [param]: 'not-a-uuid' })
      expect(invalid.status).toBe(400)
      expect(invalid.body.code).toBe('UOM_REFERENCE_INVALID')
    }

    const crossTenantWh = await callLookup({ barcode: '000124', warehouseId: tenantB.warehouseId })
    expect(crossTenantWh.status).toBe(400)
    expect(crossTenantWh.body.code).toBe('UOM_REFERENCE_INVALID')

    asTenantUser(tenantA, 'cashier', scopedCashierId)
    const outOfBranch = await callLookup({ barcode: '000124', warehouseId: extraWarehouseId })
    expect(outOfBranch.status).toBe(400)
    expect(outOfBranch.body.code).toBe('UOM_REFERENCE_INVALID')

    await expectUnchanged(lookupPglite, tenantA.tenantId, snapshot)
  })

  it('US6 FR-071 resolves a base unit-barcode-only match when items.barcode is null', async () => {
    asTenantUser(tenantA, 'owner')
    const snapshot = await captureTenantSnapshot(lookupPglite, tenantA.tenantId, SNAPSHOT_TABLES)

    const res = await callLookup({ barcode: baseMapOnlyBarcode })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      itemId: baseMapOnlyItemId,
      itemUnitId: baseMapOnlyMappingId,
      barcode: null,
      matchedSource: 'unit-barcode',
      isBase: true,
      conversionFactor: '1',
      // Raw UPDATE item_units SET barcode = ... in beforeAll fires uom_item_units_guard_trg,
      // incrementing version from 1 to 2.
      unitVersion: 2,
    })

    await expectUnchanged(lookupPglite, tenantA.tenantId, snapshot)
  })

  it('US6 FR-075 scopes availability without warehouseId to the actor branch while company scope sees combined stock', async () => {
    await setStock(lookupPglite, tenantA.tenantId, extraWarehouseId, wdA.itemId, '72.000', '0.000')
    try {
      const snapshot = await captureTenantSnapshot(lookupPglite, tenantA.tenantId, SNAPSHOT_TABLES)

      asTenantUser(tenantA, 'cashier', scopedCashierId)
      const scopedRes = await callLookup({ barcode: '000123' })
      expect(scopedRes.status).toBe(200)
      expect(scopedRes.body.currentStock).not.toBe('120.000')
      expect(scopedRes.body).toMatchObject({
        itemId: wdA.itemId,
        currentStock: '48.000',
        reservedStock: '24.000',
        availableStock: '24.000',
        availableBaseStock: '24.000',
        availableBaseQuantity: '24.000',
        availableInUnit: '24',
      })

      asTenantUser(tenantA, 'owner')
      const companyRes = await callLookup({ barcode: '000123' })
      expect(companyRes.status).toBe(200)
      expect(companyRes.body).toMatchObject({
        itemId: wdA.itemId,
        currentStock: '120.000',
        reservedStock: '24.000',
        availableStock: '96.000',
        availableBaseStock: '96.000',
        availableBaseQuantity: '96.000',
        availableInUnit: '96',
      })

      await expectUnchanged(lookupPglite, tenantA.tenantId, snapshot)
    } finally {
      await lookupPglite.query(
        'DELETE FROM warehouse_stock WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3',
        [tenantA.tenantId, extraWarehouseId, wdA.itemId],
      )
    }
  })

  it('US6 FR-073 refuses ambiguous legacy data without selecting an item', async () => {
    asTenantUser(tenantA, 'owner')
    const snapshot = await captureTenantSnapshot(lookupPglite, tenantA.tenantId, SNAPSHOT_TABLES)
    const res = await callLookup({ barcode: '000125' })
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('UOM_BARCODE_AMBIGUOUS')
    expect(res.body.itemId).toBeUndefined()
    await expectUnchanged(lookupPglite, tenantA.tenantId, snapshot)
  })

  it('US6 FR-070 distinguishes visible inactive mappings (400), hidden items (404), and reactivated success (200)', async () => {
    asTenantUser(tenantA, 'owner')

    const inactiveMapping = await callLookup({ barcode: inactiveMapBarcode })
    expect(inactiveMapping.status).toBe(400)
    expect(inactiveMapping.body.code).toBe('UOM_UNIT_INACTIVE')

    const inactiveUnit = await callLookup({ barcode: inactiveUnitBarcode })
    expect(inactiveUnit.status).toBe(400)
    expect(inactiveUnit.body.code).toBe('UOM_UNIT_INACTIVE')

    const hidden = await callLookup({ barcode: hiddenItemBarcode })
    expect(hidden.status).toBe(404)
    expect(hidden.body.code).toBe('UOM_BARCODE_NOT_FOUND')

    // Reactivate both mappings/unit and the hidden item, then confirm 200 lookups.
    await lookupPglite.query(
      `UPDATE item_units SET is_active = true WHERE tenant_id = $1 AND barcode = $2`,
      [tenantA.tenantId, inactiveMapBarcode],
    )
    await lookupPglite.query(
      `UPDATE units_of_measure SET is_active = true WHERE tenant_id = $1 AND id = $2`,
      [tenantA.tenantId, inactiveUnitId],
    )
    await lookupPglite.query(
      `UPDATE items SET is_active = true WHERE tenant_id = $1 AND id = $2`,
      [tenantA.tenantId, hiddenItemId],
    )

    const reactivatedMap = await callLookup({ barcode: inactiveMapBarcode })
    expect(reactivatedMap.status).toBe(200)
    expect(reactivatedMap.body).toMatchObject({
      matchedSource: 'unit-barcode',
      itemId: wdA.itemId,
      conversionFactor: '6',
    })

    const reactivatedUnit = await callLookup({ barcode: inactiveUnitBarcode })
    expect(reactivatedUnit.status).toBe(200)
    expect(reactivatedUnit.body).toMatchObject({
      matchedSource: 'unit-barcode',
      itemId: wdA.itemId,
      conversionFactor: '12',
    })

    const reactivatedItem = await callLookup({ barcode: hiddenItemBarcode })
    expect(reactivatedItem.status).toBe(200)
    expect(reactivatedItem.body).toMatchObject({
      matchedSource: 'item-barcode',
      itemId: hiddenItemId,
    })
  })

  it('US6 FR-076 prices purchase context from supplier cost, source line and item cost, and enforces sale and permission guards', async () => {
    asTenantUser(tenantA, 'owner')
    const snapshot = await captureTenantSnapshot(lookupPglite, tenantA.tenantId, SNAPSHOT_TABLES)

    const supplierPriced = await callLookup({
      barcode: '000124',
      context: 'purchase',
      supplierId: tenantA.supplierId,
      warehouseId: tenantA.warehouseId,
    })
    expect(supplierPriced.status).toBe(200)
    expect(supplierPriced.body).toMatchObject({
      context: 'purchase',
      priceSource: 'supplier-cost',
      resolvedPrice: '6.000',
      unitPrice: '6.000',
      currency: 'KWD',
      conversionFactor: '24',
    })

    const sourceLinePriced = await callLookup({
      barcode: '000124',
      context: 'purchase',
      sourceLineId: poLineId,
      supplierId: tenantA.supplierId,
      warehouseId: tenantA.warehouseId,
    })
    expect(sourceLinePriced.status).toBe(200)
    expect(sourceLinePriced.body).toMatchObject({
      context: 'purchase',
      priceSource: 'source-line',
      resolvedPrice: '6.720',
      unitPrice: '6.720',
      currency: 'KWD',
    })

    const itemCostPriced = await callLookup({
      barcode: '000124',
      context: 'purchase',
      warehouseId: tenantA.warehouseId,
    })
    expect(itemCostPriced.status).toBe(200)
    expect(itemCostPriced.body).toMatchObject({
      context: 'purchase',
      priceSource: 'item-cost',
      resolvedPrice: '7.200',
      unitPrice: '7.200',
      currency: 'KWD',
    })

    const poOnlyInPurchase = await callLookup({
      barcode: purchaseOnlyBarcode,
      context: 'purchase',
      supplierId: tenantA.supplierId,
      warehouseId: tenantA.warehouseId,
    })
    expect(poOnlyInPurchase.status).toBe(200)
    expect(poOnlyInPurchase.body).toMatchObject({
      context: 'purchase',
      priceSource: 'supplier-cost',
      resolvedPrice: '6.000',
      allowSale: false,
      allowPurchase: true,
    })

    const poOnlyInSale = await callLookup({
      barcode: purchaseOnlyBarcode,
      context: 'sale',
      warehouseId: tenantA.warehouseId,
    })
    expect(poOnlyInSale.status).toBe(400)
    expect(poOnlyInSale.body.code).toBe('UOM_CONTEXT_NOT_ALLOWED')

    asTenantUser(tenantA, 'cashier', scopedCashierId)
    const cashierPurchase = await callLookup({
      barcode: '000124',
      context: 'purchase',
      supplierId: tenantA.supplierId,
    })
    expect(cashierPurchase.status).toBe(403)
    expect(cashierPurchase.body.code).toBe('UOM_PERMISSION_DENIED')

    const storedCost = await lookupQuery<{ last_cost_price: string }>(
      `SELECT last_cost_price::text AS last_cost_price FROM item_supplier_costs
       WHERE tenant_id = $1 AND item_id = $2 AND supplier_id = $3`,
      [tenantA.tenantId, wdA.itemId, tenantA.supplierId],
    )
    expect(storedCost[0].last_cost_price).toBe(supplierCostValue)

    await expectUnchanged(lookupPglite, tenantA.tenantId, snapshot)
  })

  it('US6 FR-075 refuses invalid, cross-tenant, cancelled, mismatched and out-of-branch purchase references', async () => {
    asTenantUser(tenantA, 'owner')
    const snapshot = await captureTenantSnapshot(lookupPglite, tenantA.tenantId, SNAPSHOT_TABLES)

    const crossTenantSupplierStandalone = await callLookup({
      barcode: '000124',
      context: 'purchase',
      supplierId: tenantB.supplierId,
    })
    expect(crossTenantSupplierStandalone.status).toBe(400)
    expect(crossTenantSupplierStandalone.body.code).toBe('UOM_REFERENCE_INVALID')

    const crossTenantSupplierWithValidLine = await callLookup({
      barcode: '000124',
      context: 'purchase',
      supplierId: tenantB.supplierId,
      sourceLineId: poLineId,
    })
    expect(crossTenantSupplierWithValidLine.status).toBe(400)
    expect(crossTenantSupplierWithValidLine.body.code).toBe('UOM_REFERENCE_INVALID')

    const crossTenantSourceLine = await callLookup({
      barcode: '000124',
      context: 'purchase',
      sourceLineId: tenantBPoLineId,
    })
    expect(crossTenantSourceLine.status).toBe(400)
    expect(crossTenantSourceLine.body.code).toBe('UOM_REFERENCE_INVALID')

    const cancelledPoLine = await callLookup({
      barcode: '000124',
      context: 'purchase',
      sourceLineId: cancelledPoLineId,
      supplierId: tenantA.supplierId,
    })
    expect(cancelledPoLine.status).toBe(400)
    expect(cancelledPoLine.body.code).toBe('UOM_REFERENCE_INVALID')

    const mismatchedSupplierAndLine = await callLookup({
      barcode: '000124',
      context: 'purchase',
      sourceLineId: poLineId,
      supplierId: extraSupplierId,
    })
    expect(mismatchedSupplierAndLine.status).toBe(400)
    expect(mismatchedSupplierAndLine.body.code).toBe('UOM_REFERENCE_INVALID')

    asTenantUser(tenantA, 'purchase_manager', scopedBuyerId)
    const outOfBranchPoLine = await callLookup({
      barcode: '000124',
      context: 'purchase',
      sourceLineId: otherBranchPoLineId,
      supplierId: tenantA.supplierId,
    })
    expect(outOfBranchPoLine.status).toBe(400)
    expect(outOfBranchPoLine.body.code).toBe('UOM_REFERENCE_INVALID')

    await expectUnchanged(lookupPglite, tenantA.tenantId, snapshot)
  })

  it('US6 FR-073 isolates identical carton barcode 000124 across independent tenants', async () => {
    asTenantUser(tenantA, 'owner')
    const resA = await callLookup({ barcode: '000124', warehouseId: tenantA.warehouseId })
    expect(resA.status).toBe(200)
    expect(resA.body).toMatchObject({
      itemId: wdA.itemId,
      itemUnitId: wdA.cartonMappingId,
      resolvedPrice: '7.800',
      availableBaseStock: '24.000',
      availableInUnit: '1',
    })

    asTenantUser(tenantB, 'owner')
    const resB = await callLookup({ barcode: '000124', warehouseId: tenantB.warehouseId })
    expect(resB.status).toBe(200)
    expect(resB.body).toMatchObject({
      itemId: wdB.itemId,
      itemUnitId: wdB.cartonMappingId,
      resolvedPrice: '9.500',
      availableBaseStock: '72.000',
      availableInUnit: '3',
    })
    expect(resA.body.itemId).not.toBe(resB.body.itemId)
  })
})
