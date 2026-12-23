/** @jest-environment node */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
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
  createLegacyItem,
  seedReferenceFixture,
  captureTenantSnapshot,
  expectUnchanged,
  setStock,
  type UomTenantFixture,
} from '@/lib/uom/test-support/fixtures'
import { POST as postItem } from '@/app/api/items/route'
import { PUT as putItem, DELETE as deleteItem } from '@/app/api/items/[id]/route'
import { POST as postUnit } from '@/app/api/units-of-measure/route'
import { PUT as putItemUnits } from '@/app/api/items/[id]/units/route'
import { POST as bulkUpdate } from '@/app/api/items/bulk-price-update/route'
import { POST as bulkPreview } from '@/app/api/items/bulk-price-update/preview/route'
import { getEntityConfig } from '@/lib/import-export/entity-config'
import { createJob, getJob } from '@/lib/import-export/import-job-store'
import { mapColumns, validateRows } from '@/lib/import-export/import-utils'
import { runImportJob } from '@/lib/import-export/run-import-job'
import { createSeedData } from '@/lib/setup/create-seed-data'
import { DEFAULT_CURRENCY_CODE } from '@/lib/money/currencies'

const SNAPSHOT_TABLES = [
  'units_of_measure',
  'item_units',
  'items',
  'warehouse_stock',
  'stock_movements',
  'item_cost_history',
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
  const all = await mappingRows(itemId)
  const base = all.find(r => r.is_base)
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

async function createUnit(tenant: UomTenantFixture, code: string, nameEn: string, nameAr: string): Promise<string> {
  asUser(tenant)
  const res = await postUnit(jsonRequest('http://localhost/api/units-of-measure', 'POST', { code, nameEn, nameAr }))
  expect(res.status).toBe(200)
  return ((await readJson(res)).unit as Record<string, unknown>).id as string
}

async function ensureUnit(tenant: UomTenantFixture, code: string, nameEn: string, nameAr: string): Promise<string> {
  const existing = await rows<{ id: string }>(
    'SELECT id FROM units_of_measure WHERE tenant_id = $1 AND code = $2', [tenant.tenantId, code])
  if (existing.length > 0) return existing[0].id
  return createUnit(tenant, code, nameEn, nameAr)
}

async function updateItemViaApi(tenant: UomTenantFixture, itemId: string, body: Record<string, unknown>) {
  asUser(tenant)
  const res = await putItem(
    jsonRequest('http://localhost/api/items/' + itemId, 'PUT', body),
    { params: Promise.resolve({ id: itemId }) },
  )
  return { status: res.status, body: await readJson(res) }
}

describe('US1 item lifecycle, base replacement, locks, deletion and bulk prices', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE
  let tenantA: UomTenantFixture
  let tenantB: UomTenantFixture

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
    tenantA = await createUomTenant(pglite, 'uom-life-a')
    tenantB = await createUomTenant(pglite, 'uom-life-b')
    await seedReferenceFixture(pglite, tenantA, 'W')
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  it('US1 FR-004/FR-006 item creation creates one version-1 base with fractional, serial and whole increments', async () => {
    asUser(tenantA)
    const fractional = await postItem(jsonRequest('http://localhost/api/items', 'POST', {
      name: 'Fractional Life', sku: 'LIFE-FRAC', sellingPrice: 1.5, costPrice: 1, unit: 'pcs',
    }))
    expect(fractional.status).toBe(200)
    const fractionalItem = await readJson(fractional)
    expect(fractionalItem.requiresWholeQuantity).toBe(false)
    const fracBase = await baseMapping(fractionalItem.id as string)
    expect(fracBase).toMatchObject({
      unit_code: 'pcs', conversion_factor: '1.000000000', quantity_increment: '0.0010',
      is_base: true, is_active: true, version: 1,
    })

    const serial = await postItem(jsonRequest('http://localhost/api/items', 'POST', {
      name: 'Serial Life', sku: 'LIFE-SER', sellingPrice: 5, costPrice: 4, unit: 'pcs', trackSerialNumbers: true,
    }))
    expect(serial.status).toBe(200)
    const serialItem = await readJson(serial)
    expect(serialItem.requiresWholeQuantity).toBe(true)
    const serialBase = await baseMapping(serialItem.id as string)
    expect(serialBase).toMatchObject({ quantity_increment: '1.0000', version: 1, is_base: true })

    const whole = await postItem(jsonRequest('http://localhost/api/items', 'POST', {
      name: 'Whole Life', sku: 'LIFE-WHOLE', sellingPrice: 5, costPrice: 4, unit: 'pcs', requiresWholeQuantity: true,
    }))
    expect(whole.status).toBe(200)
    const wholeItem = await readJson(whole)
    expect(wholeItem.requiresWholeQuantity).toBe(true)
    const wholeBase = await baseMapping(wholeItem.id as string)
    expect(wholeBase).toMatchObject({ quantity_increment: '1.0000', version: 1, is_base: true })

    const arabic = await postItem(jsonRequest('http://localhost/api/items', 'POST', {
      name: 'Arabic Box', sku: 'LIFE-AR', sellingPrice: 2, unit: 'علبة',
    }))
    expect(arabic.status).toBe(200)
    const arabicItem = await readJson(arabic)
    const arabicBase = await baseMapping(arabicItem.id as string)
    expect(arabicBase.unit_code).toBe('box')
    const unitRow = await rows<Record<string, unknown>>(
      'SELECT code, name_en, name_ar FROM units_of_measure WHERE tenant_id = $1 AND id = $2',
      [tenantA.tenantId, arabicBase.unit_id],
    )
    expect(unitRow[0]).toMatchObject({ code: 'box', name_en: 'Box', name_ar: 'علبة' })
  })

  it('US1 FR-004 direct item inserts create vocabulary and a fractional or serial base through the database trigger', async () => {
    const directFractional = await createLegacyItem(pglite, tenantA.tenantId, {
      name: 'Direct Fractional', sku: 'LIFE-DIRECT-1', unit: 'kg', sellingPrice: '1.200',
    })
    const directBase = await baseMapping(directFractional)
    expect(directBase).toMatchObject({
      unit_code: 'kg', conversion_factor: '1.000000000', quantity_increment: '0.0010', version: 1,
    })
    const unit = await rows<Record<string, unknown>>(
      'SELECT code, name_en, name_ar, is_active FROM units_of_measure WHERE tenant_id = $1 AND id = $2',
      [tenantA.tenantId, directBase.unit_id],
    )
    expect(unit[0]).toMatchObject({ code: 'kg', name_en: 'Kilogram', name_ar: 'كيلوغرام', is_active: true })

    const directSerial = await createLegacyItem(pglite, tenantA.tenantId, {
      name: 'Direct Serial', sku: 'LIFE-DIRECT-2', unit: 'pcs', trackSerialNumbers: true,
    })
    const serialBase = await baseMapping(directSerial)
    expect(serialBase).toMatchObject({ quantity_increment: '1.0000', version: 1, is_base: true })
  })

  it('US1 FR-010 replaces an unused piece base with pair, preserves omitted update fields and refuses alternatives', async () => {
    const pairUnitId = await createUnit(tenantA, 'pair', 'Pair', 'زوج')

    asUser(tenantA)
    const created = await postItem(jsonRequest('http://localhost/api/items', 'POST', {
      name: 'Piece To Pair', sku: 'LIFE-PAIR-1', sellingPrice: 2, costPrice: 1, unit: 'pcs',
    }))
    expect(created.status).toBe(200)
    const itemId = (await readJson(created)).id as string
    const oldBase = await baseMapping(itemId)

    const updated = await updateItemViaApi(tenantA, itemId, {
      name: 'Piece To Pair', sku: 'LIFE-PAIR-1', sellingPrice: 2, costPrice: 1, unit: 'pcs',
    })
    expect(updated.status).toBe(200)
    const omittedBase = await baseMapping(itemId)
    expect(omittedBase.id).toBe(oldBase.id)
    expect(omittedBase.version).toBe(oldBase.version)
    expect((await rows<Record<string, unknown>>('SELECT unit FROM items WHERE id = $1', [itemId]))[0].unit).toBe('pcs')

    const replaced = await updateItemViaApi(tenantA, itemId, {
      name: 'Piece To Pair', sku: 'LIFE-PAIR-1', sellingPrice: 2, costPrice: 1, unit: 'pair',
    })
    expect(replaced.status).toBe(200)
    const newBase = await baseMapping(itemId)
    expect(newBase.id).not.toBe(oldBase.id)
    expect(newBase).toMatchObject({
      unit_code: 'pair', conversion_factor: '1.000000000', quantity_increment: '0.0010',
      is_base: true, is_active: true, version: 1,
    })
    expect(newBase.unit_id).toBe(pairUnitId)
    expect((await rows<Record<string, unknown>>('SELECT unit FROM items WHERE id = $1', [itemId]))[0].unit).toBe('pair')
    expect((await mappingRows(itemId)).map(m => m.is_base)).toEqual([true])

    const audit = await rows<Record<string, unknown>>(
      `SELECT * FROM activity_logs WHERE tenant_id = $1 AND entity_type = 'item' AND entity_id = $2 AND action = 'update'
       ORDER BY created_at DESC LIMIT 1`,
      [tenantA.tenantId, itemId],
    )
    expect(audit.length).toBeGreaterThanOrEqual(1)
    expect((audit[0].metadata as Record<string, unknown>).resourceType).toBe('item_units')

    const altItem = await createLegacyItem(pglite, tenantA.tenantId, {
      name: 'Alt Item', sku: 'LIFE-ALT-1', unit: 'pcs', sellingPrice: '2.000',
    })
    const altBase = await baseMapping(altItem)
    const cartonUnitId = await createUnit(tenantA, 'altcarton', 'Alt Carton', 'كرتونة بديلة')
    const configured = await putConfig(altItem, {
      mappings: [
        payloadOf(altBase, { quantityIncrement: '1.0000' }),
        {
          unitId: cartonUnitId, conversionFactor: '24', quantityIncrement: '1.0000',
          allowPurchase: true, allowSale: true, allowConsumption: false,
        },
      ],
    })
    expect(configured.status).toBe(200)
    const snapshot = await captureTenantSnapshot(pglite, tenantA.tenantId, SNAPSHOT_TABLES)
    const refused = await updateItemViaApi(tenantA, altItem, {
      name: 'Alt Item', sku: 'LIFE-ALT-1', sellingPrice: 2, costPrice: 1, unit: 'box',
    })
    expect(refused.status).toBe(400)
    expect(refused.body.code).toBe('UOM_DEFINITION_INVALID')
    await expectUnchanged(pglite, tenantA.tenantId, snapshot)
    await setStock(pglite, tenantA.tenantId, tenantA.warehouseId, altItem, '48.000')
    const locked = await updateItemViaApi(tenantA, altItem, {
      name: 'Alt Item', sku: 'LIFE-ALT-1', sellingPrice: 2, unit: 'altcarton',
    })
    expect(locked).toMatchObject({ status: 409, body: { code: 'UOM_BASE_LOCKED' } })
  })

  it('US1 FR-010 requires complete atomic base replacement and rejects omissions with rollback', async () => {
    const pairUnitId = await ensureUnit(tenantA, 'pair', 'Pair', 'زوج')
    const cartonUnitId = await createUnit(tenantA, 'lifecarton', 'Life Carton', 'كرتونة حياة')

    async function seedItemWithAlt(sku: string): Promise<{ itemId: string; cartonId: string }> {
      const itemId = await createLegacyItem(pglite, tenantA.tenantId, {
        name: 'Base Replace ' + sku, sku, unit: 'pcs', sellingPrice: '0.350',
      })
      const base = await baseMapping(itemId)
      const configured = await putConfig(itemId, {
        mappings: [
          payloadOf(base, { quantityIncrement: '1.0000', isDefaultSale: true }),
          {
            unitId: cartonUnitId, conversionFactor: '24', quantityIncrement: '1.0000',
            allowPurchase: true, allowSale: true, allowConsumption: false,
            isDefaultPurchase: true, isDefaultSale: false, sellingPrice: null, barcode: null,
          },
        ],
      })
      expect(configured.status).toBe(200)
      const carton = (await mappingRows(itemId)).find(r => r.unit_id === cartonUnitId)!
      return { itemId, cartonId: carton.id }
    }

    const { itemId, cartonId } = await seedItemWithAlt('LIFE-REPLACE-1')
    const carton = (await mappingRows(itemId)).find(r => r.id === cartonId)!
    const newBase = {
      unitId: pairUnitId, conversionFactor: '1', quantityIncrement: '1.0000',
      isBase: true, allowPurchase: true, allowSale: true, allowConsumption: true,
      isDefaultPurchase: false, isDefaultSale: true, sellingPrice: null, barcode: null,
    }
    const retained = await seedItemWithAlt('LIFE-RETAIN')
    const [, unchanged] = await mappingRows(retained.itemId)
    const replace = (version: number) => putConfig(retained.itemId, {
      mappings: [newBase, payloadOf(unchanged, { version })],
    })
    expect((await replace(unchanged.version + 1)).body.code).toBe('UOM_CONFIG_STALE')
    expect((await replace(unchanged.version)).status).toBe(200)
    expect((await mappingRows(retained.itemId))[1].version).toBe(unchanged.version + 1)
    const complete = await putConfig(itemId, {
      requiresWholeQuantity: false,
      mappings: [
        newBase,
        payloadOf(carton, { conversionFactor: '12', sellingPrice: '5.000', barcode: null }),
      ],
    })
    expect(complete.status).toBe(200)
    const finalRows = await mappingRows(itemId)
    expect(finalRows).toHaveLength(2)
    const finalBase = finalRows.find(r => r.is_base)!
    expect(finalBase.unit_id).toBe(pairUnitId)
    expect(finalBase.conversion_factor).toBe('1.000000000')
    expect(finalBase.quantity_increment).toBe('1.0000')
    const finalCarton = finalRows.find(r => r.unit_id === cartonUnitId)!
    expect(finalCarton.conversion_factor).toBe('12.000000000')
    expect(finalCarton.selling_price).toBe('5.000')
    expect(finalRows.some(r => r.unit_code === 'pcs')).toBe(false)
    expect((await rows<Record<string, unknown>>('SELECT unit FROM items WHERE id = $1', [itemId]))[0].unit).toBe('pair')

    const omit = await seedItemWithAlt('LIFE-REPLACE-2')
    const snapshotOmit = await captureTenantSnapshot(pglite, tenantA.tenantId, SNAPSHOT_TABLES)
    const omitted = await putConfig(omit.itemId, {
      mappings: [newBase],
    })
    expect(omitted.status).toBe(400)
    expect(omitted.body.code).toBe('UOM_DEFINITION_INVALID')
    await expectUnchanged(pglite, tenantA.tenantId, snapshotOmit)

    for (const missing of ['sellingPrice', 'barcode', 'version'] as const) {
      const fresh = await seedItemWithAlt('LIFE-MISS-' + missing.toUpperCase())
      const freshCarton = (await mappingRows(fresh.itemId)).find(r => r.id === fresh.cartonId)!
      const cartonPayload = payloadOf(freshCarton, { conversionFactor: '12', sellingPrice: null, barcode: null })
      delete cartonPayload[missing]
      const snapshot = await captureTenantSnapshot(pglite, tenantA.tenantId, SNAPSHOT_TABLES)
      const refused = await putConfig(fresh.itemId, {
        mappings: [newBase, cartonPayload],
      })
      expect(refused.status).toBe(400)
      expect(refused.body.code).toBe('UOM_DEFINITION_INVALID')
      await expectUnchanged(pglite, tenantA.tenantId, snapshot)
    }
  })

  it('US1 FR-010 locks base replacement independently for stock, reservation, movement and cost history', async () => {
    const pairUnitId = await ensureUnit(tenantA, 'pair', 'Pair', 'زوج')
    const newBase = {
      unitId: pairUnitId, conversionFactor: '1', quantityIncrement: '1.0000',
      isBase: true, allowPurchase: true, allowSale: true, allowConsumption: true,
      isDefaultPurchase: false, isDefaultSale: false, sellingPrice: null, barcode: null,
    }

    async function assertLocked(sku: string, protect: (itemId: string) => Promise<void>) {
      const itemId = await createLegacyItem(pglite, tenantA.tenantId, {
        name: 'Locked ' + sku, sku, unit: 'pcs', sellingPrice: '1.000',
      })
      await protect(itemId)
      const snapshot = await captureTenantSnapshot(pglite, tenantA.tenantId, SNAPSHOT_TABLES)
      const refused = await putConfig(itemId, { mappings: [newBase] })
      expect(refused.status).toBe(409)
      expect(refused.body.code).toBe('UOM_BASE_LOCKED')
      await expectUnchanged(pglite, tenantA.tenantId, snapshot)
    }

    await assertLocked('LIFE-LOCK-STOCK', async (itemId) => {
      await setStock(pglite, tenantA.tenantId, tenantA.warehouseId, itemId, '1.000')
    })
    await assertLocked('LIFE-LOCK-RESERVED', async (itemId) => {
      await setStock(pglite, tenantA.tenantId, tenantA.warehouseId, itemId, '0.000', '1.000')
    })
    await assertLocked('LIFE-LOCK-MOVE', async (itemId) => {
      await pglite.query(
        `INSERT INTO stock_movements (tenant_id, branch_id, warehouse_id, item_id, type, quantity)
         VALUES ($1, $2, $3, $4, 'adjustment', '5.000')`,
        [tenantA.tenantId, tenantA.branchId, tenantA.warehouseId, itemId],
      )
    })
    await assertLocked('LIFE-LOCK-COST', async (itemId) => {
      await pglite.query(
        `INSERT INTO item_cost_history (tenant_id, item_id, source, previous_cost_price, new_cost_price)
         VALUES ($1, $2, 'manual_adjustment', '0.250', '0.250')`,
        [tenantA.tenantId, itemId],
      )
    })
  })

  it('US1 FR-011 guarded item deletion cascades item_units while the deferred base check passes', async () => {
    const itemId = await createLegacyItem(pglite, tenantA.tenantId, {
      name: 'Delete Life', sku: 'LIFE-DEL-1', unit: 'pcs', sellingPrice: '1.000',
    })
    expect(await mappingRows(itemId)).toHaveLength(1)

    asUser(tenantA)
    const res = await deleteItem(
      new NextRequest('http://localhost/api/items/' + itemId, { method: 'DELETE' }),
      { params: Promise.resolve({ id: itemId }) },
    )
    expect(res.status).toBe(200)
    expect((await readJson(res)).success).toBe(true)
    expect(await mappingRows(itemId)).toHaveLength(0)
    expect(await rows('SELECT id FROM items WHERE id = $1', [itemId])).toHaveLength(0)
  })

  it('US1 FR-005/FR-010 bulk price changes refresh proportional alternatives and keep explicit prices', async () => {
    const itemId = await createLegacyItem(pglite, tenantA.tenantId, {
      name: 'Bulk Price Item', sku: 'LIFE-BULK-1', unit: 'pcs', sellingPrice: '0.350',
    })
    const base = await baseMapping(itemId)
    const cartonUnitId = await createUnit(tenantA, 'bulkcarton', 'Bulk Carton', 'كرتونة جملة')
    const packUnitId = await createUnit(tenantA, 'bulkpack', 'Bulk Pack', 'عبوة جملة')
    const configured = await putConfig(itemId, {
      mappings: [
        payloadOf(base, { quantityIncrement: '1.0000' }),
        {
          unitId: cartonUnitId, conversionFactor: '24', quantityIncrement: '1.0000',
          allowPurchase: true, allowSale: true, allowConsumption: false, sellingPrice: null, barcode: null,
        },
        {
          unitId: packUnitId, conversionFactor: '12', quantityIncrement: '1.0000',
          allowPurchase: true, allowSale: true, allowConsumption: false, sellingPrice: '0.400', barcode: null,
        },
      ],
    })
    expect(configured.status).toBe(200)
    const beforeCarton = (await mappingRows(itemId)).find(r => r.unit_id === cartonUnitId)!
    const beforePack = (await mappingRows(itemId)).find(r => r.unit_id === packUnitId)!

    asUser(tenantA)
    const preview = await bulkPreview(jsonRequest('http://localhost/api/items/bulk-price-update/preview', 'POST', {
      updates: [{ itemId, sellingPrice: 0.5 }],
    }))
    expect(preview.status).toBe(200)
    const previewRows = (await preview.json()) as Array<Record<string, unknown>>
    expect(previewRows[0].itemId).toBe(itemId)
    expect(previewRows[0].sellingPriceChanged).toBe(true)
    const unitPrices = previewRows[0].unitPrices as Array<Record<string, unknown>>
    const previewCarton = unitPrices.find(u => u.unitId === cartonUnitId)!
    expect(previewCarton.priceSource).toBe('proportional')
    expect(previewCarton.effectiveSellingPrice).toBe('12.000')
    const previewPack = unitPrices.find(u => u.unitId === packUnitId)!
    expect(previewPack.priceSource).toBe('explicit')
    expect(previewPack.effectiveSellingPrice).toBe('0.400')

    const beforeBase = await baseMapping(itemId)
    const update = await bulkUpdate(jsonRequest('http://localhost/api/items/bulk-price-update', 'POST', {
      updates: [{ itemId, sellingPrice: 0.5 }],
    }))
    expect(update.status).toBe(200)
    const updateBody = await readJson(update)
    expect(updateBody.updated).toBe(1)
    const itemRow = await rows<Record<string, unknown>>('SELECT selling_price::text AS selling_price FROM items WHERE id = $1', [itemId])
    expect(itemRow[0].selling_price).toBe('0.500')
    const afterCarton = (await mappingRows(itemId)).find(r => r.unit_id === cartonUnitId)!
    const afterPack = (await mappingRows(itemId)).find(r => r.unit_id === packUnitId)!
    expect(afterCarton.version).toBe(beforeCarton.version + 1)
    expect(afterCarton.selling_price).toBeNull()
    expect(afterPack.version).toBe(beforePack.version)
    expect(afterPack.selling_price).toBe('0.400')
    expect((await baseMapping(itemId)).version).toBe(beforeBase.version + 1)

    asUser(tenantB)
    const foreignPreview = await bulkPreview(jsonRequest('http://localhost/api/items/bulk-price-update/preview', 'POST', {
      updates: [{ itemId, sellingPrice: 0.9 }],
    }))
    expect(foreignPreview.status).toBe(200)
    const foreignPreviewRows = (await foreignPreview.json()) as Array<Record<string, unknown>>
    expect(foreignPreviewRows[0].error).toBeTruthy()
    const foreignUpdate = await bulkUpdate(jsonRequest('http://localhost/api/items/bulk-price-update', 'POST', {
      updates: [{ itemId, sellingPrice: 0.9 }],
    }))
    expect(foreignUpdate.status).toBe(200)
    expect((await readJson(foreignUpdate)).updated).toBe(0)
    const unchanged = await rows<Record<string, unknown>>('SELECT selling_price::text AS selling_price FROM items WHERE id = $1', [itemId])
    expect(unchanged[0].selling_price).toBe('0.500')
    const single = await updateItemViaApi(tenantA, itemId, {
      name: 'Bulk Price Item', sku: 'LIFE-BULK-1', sellingPrice: 1, requiresWholeQuantity: true,
    })
    expect(single.status).toBe(200)
    expect((await baseMapping(itemId)).version).toBe(beforeBase.version + 2)
    expect((await mappingRows(itemId)).find(r => r.id === afterPack.id)!.version).toBe(beforePack.version)
  })

  it('US1 FR-004 import creation preserves non-serial fractional capability and tenant ownership', async () => {
    const config = getEntityConfig('items')!
    const mapping = mapColumns(['Name', 'SKU', 'Selling Price', 'Unit'], config, 'retail')
    const validated = validateRows(
      [{ Name: 'Imported Fractional', SKU: 'LIFE-IMP-1', 'Selling Price': '4.5', Unit: 'pcs' }],
      config,
      mapping,
      'insert',
      'retail',
    )
    expect(validated.validRows).toHaveLength(1)
    const jobId = 'uom-life-import-1'
    createJob({
      jobId, tenantId: tenantA.tenantId, userId: tenantA.userId, entityName: 'items',
      status: 'processing', total: 1, processed: 0, imported: 0, skipped: 0, autoCreated: 0,
      errors: [], warnings: [], startedAt: Date.now(),
    })
    await runImportJob({
      jobId, tenantId: tenantA.tenantId, userId: tenantA.userId, entityName: 'items',
      entityConfig: config, businessType: 'retail', validRows: validated.validRows,
      mode: 'insert', skipErrors: false,
    })
    const job = getJob(jobId)!
    expect(job.status).toBe('done')
    expect(job.imported).toBe(1)
    const itemRows = await rows<Record<string, unknown>>(
      'SELECT id, tenant_id, unit FROM items WHERE tenant_id = $1 AND sku = $2',
      [tenantA.tenantId, 'LIFE-IMP-1'],
    )
    expect(itemRows).toHaveLength(1)
    expect(itemRows[0].tenant_id).toBe(tenantA.tenantId)
    const base = await baseMapping(itemRows[0].id as string)
    expect(base).toMatchObject({
      unit_code: 'pcs', conversion_factor: '1.000000000', quantity_increment: '0.0010', version: 1,
    })
  })

  it('US1 FR-004 onboarding seeds salon services with a fractional pcs base mapping', async () => {
    const accountId = '99999999-1111-4111-8111-999999999991'
    const tenantId = '99999999-2222-4222-8222-999999999992'
    await pglite.query(
      `INSERT INTO accounts (id, email, password_hash, full_name, phone)
       VALUES ($1, 'uom-salon-owner@example.test', '$2b$10$placeholderhashforseedonly0000000000000000000000', 'Salon Owner', '+94770000099')`,
      [accountId],
    )
    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, primary_owner_id, business_type)
       VALUES ($1, 'UOM Salon', 'uom-salon', 'uom-salon@example.test', $2, 'salon')`,
      [tenantId, accountId],
    )
    const act = await pglite.query<{ id: string }>(
      `INSERT INTO activities (tenant_id, name, business_type, is_default, is_active)
       VALUES ($1, 'salon', 'salon', true, true) RETURNING id`,
      [tenantId],
    )
    await pglite.query(
      `INSERT INTO branches (tenant_id, activity_id, name, code, is_default, is_active)
       VALUES ($1, $2, 'Main', 'MAIN', true, true)`,
      [tenantId, act.rows[0].id],
    )
    const pool = pgliteAsPool(pglite)
    const client = await pool.connect()
    const db = drizzle(client as never, { schema })
    await db.transaction((tx) => createSeedData(tx, tenantId, 'salon', {
      coaTemplate: 'numbered',
      selectedCategories: [],
      paymentMethods: ['cash'],
      posProfileName: 'Default POS',
      receiptFormat: '80mm',
    }, DEFAULT_CURRENCY_CODE))
    client.release()

    const salonItems = await rows<{ id: string }>(
      'SELECT id FROM items WHERE tenant_id = $1 AND kind = $2',
      [tenantId, 'service'],
    )
    expect(salonItems.length).toBeGreaterThan(0)
    for (const item of salonItems) {
      const base = await baseMapping(item.id)
      expect(base).toMatchObject({
        unit_code: 'pcs', conversion_factor: '1.000000000', quantity_increment: '0.0010', version: 1,
      })
    }
  })
})
