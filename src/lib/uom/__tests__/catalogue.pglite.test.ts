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

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import { broadcastChange } from '@/lib/websocket/broadcast'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import {
  createUomTenant,
  seedReferenceFixture,
  createLegacyItem,
  captureTenantSnapshot,
  expectUnchanged,
  type UomTenantFixture,
} from '@/lib/uom/test-support/fixtures'
import { GET as listUnits, POST as postUnit } from '@/app/api/units-of-measure/route'
import { PUT as putUnit, DELETE as deleteUnit } from '@/app/api/units-of-measure/[id]/route'
import { GET as getItemUnits, PUT as putItemUnits } from '@/app/api/items/[id]/units/route'
import { DELETE as deleteItemUnit } from '@/app/api/items/[id]/units/[unitId]/route'

const SNAPSHOT_TABLES = [
  'units_of_measure',
  'item_units',
  'items',
  'warehouse_stock',
  'activity_logs',
] as const

let currentSession: Record<string, unknown> | null = null

function asUser(tenant: UomTenantFixture, role: 'owner' | 'cashier' = 'owner', userId?: string) {
  currentSession = {
    user: {
      id: userId ?? tenant.userId,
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

async function createUnitRequest(
  tenant: UomTenantFixture,
  body: Record<string, unknown>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  asUser(tenant)
  const res = await postUnit(jsonRequest('http://localhost/api/units-of-measure', 'POST', body))
  return { status: res.status, body: await readJson(res) }
}

describe('US1 catalogue handlers (FR-001..FR-012)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE
  let tenantA: UomTenantFixture
  let tenantB: UomTenantFixture
  let w: Awaited<ReturnType<typeof seedReferenceFixture>>
  let w12: Awaited<ReturnType<typeof seedReferenceFixture>>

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

    tenantA = await createUomTenant(pglite, 'uom-cat-a')
    tenantB = await createUomTenant(pglite, 'uom-cat-b')
    w = await seedReferenceFixture(pglite, tenantA, 'W')
    w12 = await seedReferenceFixture(pglite, tenantA, 'W12')
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  it('filters vocabulary and publishes successful mutations only', async () => {
    const created = await createUnitRequest(tenantA, { code: 'testfilter', nameEn: 'Filter', nameAr: 'فلتر' })
    const { id } = created.body.unit as { id: string }
    const params = Promise.resolve({ id })
    const url = 'http://localhost/api/units-of-measure'
    expect(broadcastChange).toHaveBeenLastCalledWith(tenantA.tenantId, 'unit-of-measure', 'created', id)
    expect((await putUnit(jsonRequest(url, 'PUT', { isActive: false }), { params })).status).toBe(200)
    expect(broadcastChange).toHaveBeenLastCalledWith(tenantA.tenantId, 'unit-of-measure', 'updated', id)
    const inactive = await listUnits(new NextRequest(url + '?active=false'))
    expect((await inactive.json()).units).toContainEqual(expect.objectContaining({ id }))
    const active = await listUnits(new NextRequest(url + '?isActive=true'))
    expect((await active.json()).units).not.toContainEqual(expect.objectContaining({ id }))
    expect((await listUnits(new NextRequest(url + '?active=no'))).status).toBe(400)
    expect((await deleteUnit(jsonRequest(url, 'DELETE'), { params })).status).toBe(200)
    expect(broadcastChange).toHaveBeenLastCalledWith(tenantA.tenantId, 'unit-of-measure', 'deleted', id)
  })

  it.each([false, true])('accepts fractional cartons and swaps both defaults and barcodes (serial %s)', async serial => {
    const item = await createLegacyItem(pglite, tenantA.tenantId, {
      name: 'Swap ' + serial, trackSerialNumbers: serial,
    })
    const unit = await createUnitRequest(tenantA, { code: 'swap' + serial, nameEn: 'Carton', nameAr: 'كرتون' })
    const unitId = (unit.body.unit as { id: string }).id
    const [base] = await mappingRows(item)
    const first = 'first' + serial
    const second = 'second' + serial
    expect((await putConfig(item, { requiresWholeQuantity: true, mappings: [
      payloadOf(base, { isDefaultPurchase: true, barcode: first }),
      { unitId, conversionFactor: '24', quantityIncrement: '0.5', allowPurchase: true,
        allowSale: true, isDefaultSale: true, barcode: second },
    ] })).status).toBe(200)
    const [piece, carton] = await mappingRows(item)
    const swapped = await putConfig(item, { mappings: [
      payloadOf(piece, { isDefaultPurchase: false, isDefaultSale: true, barcode: second }),
      payloadOf(carton, { isDefaultPurchase: true, isDefaultSale: false, barcode: first, quantityIncrement: '0.1' }),
    ] })
    expect(swapped.status).toBe(200)
    expect(swapped.body.defaults).toEqual({ purchase: carton.id, sale: piece.id })
    const saved = await mappingRows(item)
    expect(saved.map(r => r.barcode)).toEqual([second, first])
    expect(saved[1].quantity_increment).toBe('0.1000')
    const cleared = await putConfig(item, { mappings: saved.map(r => payloadOf(r, {
      isDefaultSale: false, isDefaultPurchase: false, allowSale: !r.is_base, allowPurchase: !r.is_base,
    })) })
    expect(cleared.body.defaults).toEqual({ purchase: null, sale: null })
    expect((await putConfig(item, { mappings: [payloadOf(piece, { allowSale: 'true' })] })).body.code)
      .toBe('UOM_DEFINITION_INVALID')
    expect((await putConfig('bad', {})).body.code).toBe('UOM_REFERENCE_INVALID')
  })

  it('US1 FR-001/FR-002 creates bilingual vocabulary, refuses normalized duplicate and isolates companies', async () => {
    asUser(tenantA)
    const created = await postUnit(jsonRequest('http://localhost/api/units-of-measure', 'POST', {
      code: 'box', nameEn: 'Box', nameAr: 'صندوق',
    }))
    expect(created.status).toBe(200)
    const createdBody = await readJson(created)
    const unit = createdBody.unit as Record<string, unknown>
    expect(unit).toMatchObject({ code: 'box', nameEn: 'Box', nameAr: 'صندوق', isActive: true })

    const duplicate = await createUnitRequest(tenantA, { code: '  BOX ', nameEn: 'Other', nameAr: 'آخر' })
    expect(duplicate.status).toBe(409)
    expect(duplicate.body.code).toBe('UOM_CODE_DUPLICATE')
    expect(await rows('SELECT id FROM units_of_measure WHERE tenant_id = $1 AND lower(btrim(code)) = $2', [tenantA.tenantId, 'box'])).toHaveLength(1)

    const otherCompany = await createUnitRequest(tenantB, { code: 'box', nameEn: 'Box B', nameAr: 'صندوق ب' })
    expect(otherCompany.status).toBe(200)
    expect((otherCompany.body.unit as Record<string, unknown>).nameEn).toBe('Box B')

    asUser(tenantA)
    const listRes = await listUnits(new NextRequest('http://localhost/api/units-of-measure'))
    expect(listRes.status).toBe(200)
    const list = await readJson(listRes)
    const codes = (list.units as Array<Record<string, unknown>>).map(u => u.code)
    expect(codes).toContain('box')
    expect((list.units as Array<Record<string, unknown>>).find(u => u.code === 'box')?.nameEn).toBe('Box')
  })

  it('US1 FR-002 updates bilingual names and writes actor/time/previous/new audit', async () => {
    const created = await createUnitRequest(tenantA, { code: 'pack', nameEn: 'Pack', nameAr: 'عبوة' })
    const unitId = (created.body.unit as Record<string, unknown>).id as string

    asUser(tenantA)
    const updated = await putUnit(
      jsonRequest('http://localhost/api/units-of-measure/' + unitId, 'PUT', {
        nameEn: 'Pack of items', nameAr: 'عبوة عناصر',
      }),
      { params: Promise.resolve({ id: unitId }) },
    )
    expect(updated.status).toBe(200)
    const body = await readJson(updated)
    expect(body.unit).toMatchObject({ nameEn: 'Pack of items', nameAr: 'عبوة عناصر' })

    const audit = await rows<Record<string, unknown>>(
      `SELECT * FROM activity_logs
       WHERE tenant_id = $1 AND entity_type = 'unit_of_measure' AND entity_id = $2
       ORDER BY created_at DESC, id DESC LIMIT 1`,
      [tenantA.tenantId, unitId],
    )
    expect(audit).toHaveLength(1)
    expect(audit[0].user_id).toBe(tenantA.userId)
    expect(audit[0].created_at).toBeTruthy()
    const metadata = audit[0].metadata as Record<string, unknown>
    expect((metadata.previous as Record<string, unknown>).nameEn).toBe('Pack')
    expect((metadata.new as Record<string, unknown>).nameEn).toBe('Pack of items')

    const codeChange = await putUnit(
      jsonRequest('http://localhost/api/units-of-measure/' + unitId, 'PUT', { code: 'other' }),
      { params: Promise.resolve({ id: unitId }) },
    )
    expect(codeChange.status).toBe(400)
    expect((await readJson(codeChange)).code).toBe('UOM_DEFINITION_INVALID')
  })

  it('US1 FR-002/FR-011 protects the base unit and referenced vocabulary from deactivation and deletion', async () => {
    const version = await rows<{ version: number }>(
      `SELECT version FROM item_units WHERE item_id = $1 AND is_base`, [w.itemId])
    expect(version[0].version).toBe(1)

    asUser(tenantA)
    const deactivateBase = await putUnit(
      jsonRequest('http://localhost/api/units-of-measure/' + w.baseUnitId, 'PUT', { isActive: false }),
      { params: Promise.resolve({ id: w.baseUnitId }) },
    )
    expect(deactivateBase.status).toBe(400)
    expect((await readJson(deactivateBase)).code).toBe('UOM_BASE_REQUIRED')

    const deleteReferenced = await deleteUnit(
      new NextRequest('http://localhost/api/units-of-measure/' + w.cartonUnitId, { method: 'DELETE' }),
      { params: Promise.resolve({ id: w.cartonUnitId! }) },
    )
    expect(deleteReferenced.status).toBe(409)
    expect((await readJson(deleteReferenced)).code).toBe('UOM_UNIT_IN_USE')

    const spare = await createUnitRequest(tenantA, { code: 'spare', nameEn: 'Spare', nameAr: 'احتياطي' })
    const spareId = (spare.body.unit as Record<string, unknown>).id as string
    const deleted = await deleteUnit(
      new NextRequest('http://localhost/api/units-of-measure/' + spareId, { method: 'DELETE' }),
      { params: Promise.resolve({ id: spareId }) },
    )
    expect(deleted.status).toBe(200)
    expect((await readJson(deleted)).deleted).toBe(true)
    const audit = await rows<Record<string, unknown>>(
      `SELECT * FROM activity_logs WHERE tenant_id = $1 AND entity_type = 'unit_of_measure' AND entity_id = $2 AND action = 'delete'`,
      [tenantA.tenantId, spareId],
    )
    expect(audit).toHaveLength(1)
  })

  it('US1 FR-012 enforces authentication and manageItems permission on catalogue writes', async () => {
    currentSession = null
    ;(authWithCompany as jest.Mock).mockResolvedValue(null)
    const anonymous = await postUnit(jsonRequest('http://localhost/api/units-of-measure', 'POST', {
      code: 'anon', nameEn: 'Anon', nameAr: 'مجهول',
    }))
    expect(anonymous.status).toBe(401)
    expect((await readJson(anonymous)).code).toBe('UOM_AUTH_REQUIRED')

    const cashierId = await createCashier(tenantA)
    asUser(tenantA, 'cashier', cashierId)
    const forbidden = await postUnit(jsonRequest('http://localhost/api/units-of-measure', 'POST', {
      code: 'cashier-unit', nameEn: 'Cashier', nameAr: 'كاشير',
    }))
    expect(forbidden.status).toBe(403)
    expect((await readJson(forbidden)).code).toBe('UOM_PERMISSION_DENIED')

    const configForbidden = await putConfig(w.itemId, { mappings: [] })
    expect(configForbidden.status).toBe(403)
    expect(configForbidden.body.code).toBe('UOM_PERMISSION_DENIED')
  })

  it('US1 FR-004/FR-006 configures W and W12 independently, reopens them and derives 8.400/4.200', async () => {
    asUser(tenantA)
    const wRows = await mappingRows(w.itemId)
    const wBase = wRows.find(r => r.is_base)!
    const wCarton = wRows.find(r => !r.is_base)!
    const wBody = {
      requiresWholeQuantity: true,
      mappings: [
        payloadOf(wBase, { quantityIncrement: '1.0000', isDefaultSale: true, isDefaultPurchase: false }),
        payloadOf(wCarton, {
          conversionFactor: '24', quantityIncrement: '1.0000',
          allowPurchase: true, allowSale: true, allowConsumption: false,
          isDefaultPurchase: true, isDefaultSale: false, sellingPrice: null,
        }),
      ],
    }
    const wSaved = await putConfig(w.itemId, wBody)
    expect(wSaved.status).toBe(200)

    const w12Rows = await mappingRows(w12.itemId)
    const w12Base = w12Rows.find(r => r.is_base)!
    const w12Carton = w12Rows.find(r => !r.is_base)!
    const w12Saved = await putConfig(w12.itemId, {
      requiresWholeQuantity: true,
      mappings: [
        payloadOf(w12Base, { quantityIncrement: '1.0000', isDefaultSale: true }),
        payloadOf(w12Carton, {
          conversionFactor: '12', quantityIncrement: '1.0000',
          allowPurchase: true, allowSale: true, allowConsumption: false,
          isDefaultPurchase: true, isDefaultSale: false, sellingPrice: null,
        }),
      ],
    })
    expect(w12Saved.status).toBe(200)

    const wViewRes = await getItemUnits(
      new NextRequest('http://localhost/api/items/' + w.itemId + '/units'),
      { params: Promise.resolve({ id: w.itemId }) },
    )
    expect(wViewRes.status).toBe(200)
    const wView = await readJson(wViewRes)
    const wMappings = wView.mappings as Array<Record<string, unknown>>
    const wCartonView = wMappings.find(m => m.unitCode === 'carton')!
    expect(wCartonView.conversionFactor).toBe('24.000000000')
    expect(wCartonView.quantityIncrement).toBe('1.0000')
    expect(wCartonView.sellingPrice).toBeNull()
    expect(wCartonView.priceSource).toBe('proportional')
    expect(wCartonView.effectiveSellingPrice).toBe('8.400')
    expect(wView.requiresWholeQuantity).toBe(true)
    expect((wView.defaults as Record<string, unknown>).purchase).toBe(wCartonView.id)
    expect((wView.defaults as Record<string, unknown>).sale).toBe(wBase.id)
    expect((wView.baseUnit as Record<string, unknown>).code).toBe('pcs')

    const w12ViewRes = await getItemUnits(
      new NextRequest('http://localhost/api/items/' + w12.itemId + '/units'),
      { params: Promise.resolve({ id: w12.itemId }) },
    )
    const w12View = await readJson(w12ViewRes)
    const w12CartonView = (w12View.mappings as Array<Record<string, unknown>>).find(m => m.unitCode === 'carton')!
    expect(w12CartonView.conversionFactor).toBe('12.000000000')
    expect(w12CartonView.effectiveSellingPrice).toBe('4.200')
  })

  it('US1 FR-005 applies, clears and validates optional selling price overrides including zero', async () => {
    const item = await createLegacyItem(pglite, tenantA.tenantId, {
      name: 'Price Item', sku: 'CAT-PRICE-1', unit: 'pcs', sellingPrice: '0.350',
    })
    const carton = await createUnitRequest(tenantA, { code: 'pricarton', nameEn: 'Price Carton', nameAr: 'كرتونة سعر' })
    const cartonUnitId = (carton.body.unit as Record<string, unknown>).id as string
    const base = (await mappingRows(item)).find(r => r.is_base)!

    const save = await putConfig(item, {
      mappings: [
        payloadOf(base, { quantityIncrement: '1.0000' }),
        {
          unitId: cartonUnitId, conversionFactor: '24', quantityIncrement: '1.0000',
          allowPurchase: true, allowSale: true, allowConsumption: false,
          isDefaultPurchase: true, isDefaultSale: false,
          sellingPrice: '7.800', barcode: null,
        },
      ],
    })
    expect(save.status).toBe(200)
    let view = (await readJson(await getItemUnits(
      new NextRequest('http://localhost/api/items/' + item + '/units'),
      { params: Promise.resolve({ id: item }) },
    )))
    let cartonView = (view.mappings as Array<Record<string, unknown>>).find(m => m.unitCode === 'pricarton')!
    expect(cartonView.sellingPrice).toBe('7.800')
    expect(cartonView.effectiveSellingPrice).toBe('7.800')
    expect(cartonView.priceSource).toBe('explicit')

    const rowsAfter = await mappingRows(item)
    const updatedBase = rowsAfter.find(r => r.is_base)!
    const updatedCarton = rowsAfter.find(r => r.unit_code === 'pricarton')!
    const clear = await putConfig(item, {
      mappings: [
        payloadOf(updatedBase, { quantityIncrement: '1.0000' }),
        payloadOf(updatedCarton, { sellingPrice: null }),
      ],
    })
    expect(clear.status).toBe(200)
    view = await readJson(await getItemUnits(
      new NextRequest('http://localhost/api/items/' + item + '/units'),
      { params: Promise.resolve({ id: item }) },
    ))
    cartonView = (view.mappings as Array<Record<string, unknown>>).find(m => m.unitCode === 'pricarton')!
    expect(cartonView.sellingPrice).toBeNull()
    expect(cartonView.effectiveSellingPrice).toBe('8.400')
    expect(cartonView.priceSource).toBe('proportional')

    const afterClear = await mappingRows(item)
    const zero = await putConfig(item, {
      mappings: afterClear.map(r => r.unit_code === 'pricarton'
        ? payloadOf(r, { sellingPrice: '0' })
        : payloadOf(r, { quantityIncrement: '1.0000' })),
    })
    expect(zero.status).toBe(200)
    const afterZero = await mappingRows(item)
    expect(afterZero.find(r => r.unit_code === 'pricarton')!.selling_price).toBe('0.000')

    const snapshot = await captureTenantSnapshot(pglite, tenantA.tenantId, SNAPSHOT_TABLES)
    const negative = await putConfig(item, {
      mappings: afterZero.map(r => r.unit_code === 'pricarton'
        ? payloadOf(r, { sellingPrice: '-1.000' })
        : payloadOf(r, { quantityIncrement: '1.0000' })),
    })
    expect(negative.status).toBe(400)
    expect(negative.body.code).toBe('UOM_PRICE_INVALID')
    await expectUnchanged(pglite, tenantA.tenantId, snapshot)

    const tooPrecise = await putConfig(item, {
      mappings: afterZero.map(r => r.unit_code === 'pricarton'
        ? payloadOf(r, { sellingPrice: '7.8001' })
        : payloadOf(r, { quantityIncrement: '1.0000' })),
    })
    expect(tooPrecise.status).toBe(400)
    expect(tooPrecise.body.code).toBe('UOM_PRICE_INVALID')
  })

  it('US1 FR-004/FR-007/FR-008 validates factors, chains, defaults, contexts, increments and whole-item rules', async () => {
    const item = await createLegacyItem(pglite, tenantA.tenantId, {
      name: 'Rules Item', sku: 'CAT-RULES-1', unit: 'pcs', sellingPrice: '1.000',
    })
    const base = (await mappingRows(item)).find(r => r.is_base)!
    const rawBase = payloadOf(base, { quantityIncrement: '1.0000', allowPurchase: true, allowSale: true, allowConsumption: true })
    const pack = await createUnitRequest(tenantA, { code: 'rulepack', nameEn: 'Rule Pack', nameAr: 'عبوة قاعدة' })
    const packId = (pack.body.unit as Record<string, unknown>).id as string
    const gram = await createUnitRequest(tenantA, { code: 'ruleg', nameEn: 'Rule Gram', nameAr: 'غرام قاعدة' })
    const gramId = (gram.body.unit as Record<string, unknown>).id as string

    const invalidFactor = await putConfig(item, {
      mappings: [rawBase, {
        unitId: packId, conversionFactor: '0', quantityIncrement: '1.0000',
        allowPurchase: true, allowSale: false, allowConsumption: false,
      }],
    })
    expect(invalidFactor.status).toBe(400)
    expect(invalidFactor.body.code).toBe('UOM_FACTOR_INVALID')

    const unrepresentable = await putConfig(item, {
      mappings: [rawBase, {
        unitId: packId, conversionFactor: '0.0000000001', quantityIncrement: '1.0000',
        allowPurchase: true, allowSale: false, allowConsumption: false,
      }],
    })
    expect(unrepresentable.status).toBe(400)
    expect(unrepresentable.body.code).toBe('UOM_FACTOR_NOT_REPRESENTABLE')

    const saved = await putConfig(item, {
      mappings: [
        rawBase,
        {
          unitId: packId, conversionFactor: '6', quantityIncrement: '1.0000',
          allowPurchase: true, allowSale: false, allowConsumption: false,
          isDefaultPurchase: true,
        },
      ],
    })
    expect(saved.status).toBe(200)
    const withPack = (await mappingRows(item)).find(r => r.unit_id === packId)!

    const chainRef = await putConfig(item, {
      mappings: [
        rawBase,
        payloadOf(withPack, { relativeToUnitId: base.unit_id }),
      ],
    })
    expect(chainRef.status).toBe(200)

    const chainBad = await putConfig(item, {
      mappings: [
        rawBase,
        payloadOf((await mappingRows(item)).find(r => r.unit_id === packId)!, { relativeToUnitId: packId }),
      ],
    })
    expect(chainBad.status).toBe(400)
    expect(chainBad.body.code).toBe('UOM_CONVERSION_CHAIN')

    const current = await mappingRows(item)
    const currentBase = current.find(r => r.is_base)!
    const currentPack = current.find(r => r.unit_id === packId)!

    const duplicateDefault = await putConfig(item, {
      mappings: [
        payloadOf(currentBase, { allowPurchase: true, allowSale: true, allowConsumption: true, isDefaultPurchase: true, isDefaultSale: false }),
        payloadOf(currentPack, { allowPurchase: true, allowSale: false, allowConsumption: false, isDefaultPurchase: true }),
      ],
    })
    expect(duplicateDefault.status).toBe(409)
    expect(duplicateDefault.body.code).toBe('UOM_DEFAULT_DUPLICATE')

    const invalidDefault = await putConfig(item, {
      mappings: [
        payloadOf(currentBase, { allowPurchase: true, allowSale: true, allowConsumption: true, isDefaultPurchase: false }),
        payloadOf(currentPack, { allowPurchase: false, allowSale: false, allowConsumption: false, isDefaultPurchase: true }),
      ],
    })
    expect(invalidDefault.status).toBe(400)
    expect(invalidDefault.body.code).toBe('UOM_DEFAULT_INVALID')

    const consumptionOnly = await putConfig(item, {
      mappings: [
        payloadOf(currentBase, { allowPurchase: true, allowSale: true, allowConsumption: true, isDefaultPurchase: false }),
        payloadOf(currentPack, { allowSale: false, allowPurchase: false, allowConsumption: true, isDefaultPurchase: false }),
        {
          unitId: gramId, conversionFactor: '0.001', quantityIncrement: '0.0001',
          allowPurchase: false, allowSale: false, allowConsumption: true,
        },
      ],
    })
    expect(consumptionOnly.status).toBe(200)
    const afterGram = await mappingRows(item)
    const gramRow = afterGram.find(r => r.unit_id === gramId)!
    expect(gramRow.quantity_increment).toBe('0.0001')

    const snapshot = await captureTenantSnapshot(pglite, tenantA.tenantId, SNAPSHOT_TABLES)
    const saleStep = await putConfig(item, {
      mappings: afterGram.map(r => r.unit_id === gramId
        ? payloadOf(r, { allowSale: true, quantityIncrement: '0.0001' })
        : payloadOf(r)),
    })
    expect(saleStep.status).toBe(400)
    expect(saleStep.body.code).toBe('UOM_INCREMENT_INVALID')
    await expectUnchanged(pglite, tenantA.tenantId, snapshot)

    const purchaseStep = await putConfig(item, {
      mappings: afterGram.map(r => r.unit_id === gramId
        ? payloadOf(r, { allowPurchase: true, quantityIncrement: '0.0001' })
        : payloadOf(r)),
    })
    expect(purchaseStep.status).toBe(400)
    expect(purchaseStep.body.code).toBe('UOM_INCREMENT_INVALID')

    const thousandths = await putConfig(item, {
      mappings: afterGram.map(r => r.unit_id === gramId
        ? payloadOf(r, { allowSale: true, quantityIncrement: '0.0010' })
        : payloadOf(r)),
    })
    expect(thousandths.status).toBe(200)

    const afterThousandths = await mappingRows(item)
    const wholeWithFraction = await putConfig(item, {
      requiresWholeQuantity: true,
      mappings: afterThousandths.map(r => r.unit_id === gramId
        ? payloadOf(r, { quantityIncrement: '0.0010', allowSale: true })
        : payloadOf(r)),
    })
    expect(wholeWithFraction.status).toBe(200)

    const wholeOk = await putConfig(item, {
      requiresWholeQuantity: true,
      mappings: afterThousandths.map(r => r.unit_id === gramId
        ? payloadOf(r, { quantityIncrement: '1.0000', allowSale: true })
        : payloadOf(r)),
    })
    expect(wholeOk.status).toBe(200)

    const noBase = await putConfig(item, {
      mappings: [{ ...rawBase, isBase: false }],
    })
    expect(noBase.status).toBe(400)
    expect(noBase.body.code).toBe('UOM_BASE_REQUIRED')

    const twoBases = await putConfig(item, {
      mappings: [
        payloadOf((await mappingRows(item)).find(r => r.is_base)!),
        payloadOf((await mappingRows(item)).find(r => r.unit_id === packId)!, { isBase: true, conversionFactor: '1', allowPurchase: true, allowSale: true, allowConsumption: true, isDefaultPurchase: false }),
      ],
    })
    expect(twoBases.status).toBe(409)
    expect(twoBases.body.code).toBe('UOM_BASE_DUPLICATE')

    const baseFactor = await putConfig(item, {
      mappings: [payloadOf((await mappingRows(item)).find(r => r.is_base)!, { conversionFactor: '2' })],
    })
    expect(baseFactor.status).toBe(400)
    expect(baseFactor.body.code).toBe('UOM_BASE_FACTOR_INVALID')

    const basePrice = await putConfig(item, {
      mappings: [payloadOf((await mappingRows(item)).find(r => r.is_base)!, { sellingPrice: '1.000' })],
    })
    expect(basePrice.status).toBe(400)
    expect(basePrice.body.code).toBe('UOM_DEFINITION_INVALID')

    const baseInactive = await putConfig(item, {
      mappings: [payloadOf((await mappingRows(item)).find(r => r.is_base)!, { isActive: false })],
    })
    expect(baseInactive.status).toBe(400)
    expect(baseInactive.body.code).toBe('UOM_BASE_REQUIRED')

    const duplicateMapping = await putConfig(item, {
      mappings: [rawBase, { ...rawBase, id: undefined }],
    })
    expect(duplicateMapping.status).toBe(409)
    expect(duplicateMapping.body.code).toBe('UOM_MAPPING_DUPLICATE')
  })

  it('US1 FR-004/FR-010 refuses stale versions, foreign references and item mismatches without partial writes', async () => {
    const item = await createLegacyItem(pglite, tenantA.tenantId, {
      name: 'Stale Item', sku: 'CAT-STALE-1', unit: 'pcs', sellingPrice: '1.000',
    })
    const other = await createLegacyItem(pglite, tenantA.tenantId, {
      name: 'Other Item', sku: 'CAT-STALE-2', unit: 'pcs', sellingPrice: '1.000',
    })
    const base = (await mappingRows(item)).find(r => r.is_base)!
    const save = await putConfig(item, {
      mappings: [payloadOf(base, { quantityIncrement: '1.0000' })],
    })
    expect(save.status).toBe(200)
    const updatedBase = (await mappingRows(item)).find(r => r.is_base)!
    expect(updatedBase.version).toBe(2)

    const snapshot = await captureTenantSnapshot(pglite, tenantA.tenantId, SNAPSHOT_TABLES)
    const stale = await putConfig(item, {
      mappings: [payloadOf(updatedBase, { version: 1, quantityIncrement: '2.0000' })],
    })
    expect(stale.status).toBe(409)
    expect(stale.body.code).toBe('UOM_CONFIG_STALE')
    await expectUnchanged(pglite, tenantA.tenantId, snapshot)

    const otherBase = (await mappingRows(other)).find(r => r.is_base)!
    const mismatch = await putConfig(item, {
      mappings: [payloadOf(updatedBase), { ...payloadOf(otherBase), id: otherBase.id }],
    })
    expect(mismatch.status).toBe(400)
    expect(mismatch.body.code).toBe('UOM_ITEM_MISMATCH')

    const foreignItem = await putConfig(w12.itemId /* tenant B? no, tenant A W12 */, { mappings: [] })
    expect(foreignItem.status).toBe(400)
    expect(foreignItem.body.code).toBe('UOM_BASE_REQUIRED')

    const tenantBItem = await createLegacyItem(pglite, tenantB.tenantId, {
      name: 'B Item', sku: 'CAT-B-1', unit: 'pcs',
    })
    asUser(tenantA)
    const foreignRes = await putConfig(tenantBItem, { mappings: [] })
    expect(foreignRes.status).toBe(400)
    expect(foreignRes.body.code).toBe('UOM_REFERENCE_INVALID')

    const foreignGet = await getItemUnits(
      new NextRequest('http://localhost/api/items/' + tenantBItem + '/units'),
      { params: Promise.resolve({ id: tenantBItem }) },
    )
    expect(foreignGet.status).toBe(400)
    expect((await readJson(foreignGet)).code).toBe('UOM_REFERENCE_INVALID')

    const foreignUnit = await createUnitRequest(tenantB, { code: 'bunit', nameEn: 'B Unit', nameAr: 'وحدة ب' })
    const foreignUnitId = (foreignUnit.body.unit as Record<string, unknown>).id as string
    asUser(tenantA)
    const foreignUnitRes = await putConfig(item, {
      mappings: [
        payloadOf(updatedBase),
        {
          unitId: foreignUnitId, conversionFactor: '2', quantityIncrement: '1.0000',
          allowPurchase: true, allowSale: false, allowConsumption: false,
        },
      ],
    })
    expect(foreignUnitRes.status).toBe(400)
    expect(foreignUnitRes.body.code).toBe('UOM_REFERENCE_INVALID')
  })

  it('US1 FR-003/FR-007 filters contexts, resolves defaults fallback and writes atomic audit with unchanged stock', async () => {
    const item = await createLegacyItem(pglite, tenantA.tenantId, {
      name: 'Context Item', sku: 'CAT-CTX-1', unit: 'pcs', sellingPrice: '2.000',
    })
    const base = (await mappingRows(item)).find(r => r.is_base)!
    const carton = await createUnitRequest(tenantA, { code: 'ctxcarton', nameEn: 'Ctx Carton', nameAr: 'كرتونة سياق' })
    const cartonId = (carton.body.unit as Record<string, unknown>).id as string
    const stockBefore = await rows('SELECT * FROM warehouse_stock WHERE tenant_id = $1 ORDER BY id', [tenantA.tenantId])

    const save = await putConfig(item, {
      requiresWholeQuantity: false,
      mappings: [
        payloadOf(base, {
          quantityIncrement: '1.0000', allowPurchase: false, allowSale: true,
          allowConsumption: false, isDefaultPurchase: false, isDefaultSale: false,
        }),
        {
          unitId: cartonId, conversionFactor: '12', quantityIncrement: '1.0000',
          allowPurchase: true, allowSale: false, allowConsumption: false,
          isDefaultPurchase: true, isDefaultSale: false, sellingPrice: null, barcode: null,
        },
      ],
    })
    expect(save.status).toBe(200)
    expect(await rows('SELECT * FROM warehouse_stock WHERE tenant_id = $1 ORDER BY id', [tenantA.tenantId])).toEqual(stockBefore)

    const saleRes = await getItemUnits(
      new NextRequest('http://localhost/api/items/' + item + '/units?context=sale'),
      { params: Promise.resolve({ id: item }) },
    )
    expect(saleRes.status).toBe(200)
    const saleView = await readJson(saleRes)
    expect(saleView.context).toBe('sale')
    const saleMappings = saleView.mappings as Array<Record<string, unknown>>
    expect(saleMappings.map(m => m.unitCode)).toEqual(['pcs'])
    expect((saleView.defaults as Record<string, unknown>).sale).toBe(base.id)
    expect((saleView.defaults as Record<string, unknown>).purchase).toBe(
      (await mappingRows(item)).find(r => r.unit_code === 'ctxcarton')!.id,
    )

    const purchaseRes = await getItemUnits(
      new NextRequest('http://localhost/api/items/' + item + '/units?context=purchase'),
      { params: Promise.resolve({ id: item }) },
    )
    const purchaseView = await readJson(purchaseRes)
    expect((purchaseView.mappings as Array<Record<string, unknown>>).map(m => m.unitCode)).toEqual(['ctxcarton'])

    const consumptionRes = await getItemUnits(
      new NextRequest('http://localhost/api/items/' + item + '/units?context=consumption'),
      { params: Promise.resolve({ id: item }) },
    )
    expect((await readJson(consumptionRes)).mappings).toEqual([])

    const audit = await rows<Record<string, unknown>>(
      `SELECT * FROM activity_logs
       WHERE tenant_id = $1 AND entity_type = 'item' AND entity_id = $2
       ORDER BY created_at DESC, id DESC LIMIT 1`,
      [tenantA.tenantId, item],
    )
    expect(audit).toHaveLength(1)
    expect(audit[0].user_id).toBe(tenantA.userId)
    expect(audit[0].action).toBe('update')
    expect(audit[0].created_at).toBeTruthy()
    const metadata = audit[0].metadata as Record<string, unknown>
    expect(metadata.resourceType).toBe('item_units')
    expect(Array.isArray((metadata.previous as Record<string, unknown>).mappings)).toBe(true)
    expect(Array.isArray((metadata.new as Record<string, unknown>).mappings)).toBe(true)
    const previousMappings = (metadata.previous as Record<string, unknown>).mappings as Array<Record<string, unknown>>
    const newMappings = (metadata.new as Record<string, unknown>).mappings as Array<Record<string, unknown>>
    expect(previousMappings).toHaveLength(1)
    expect(previousMappings[0].quantityIncrement).toBe('0.0010')
    expect(newMappings).toHaveLength(2)
    expect(newMappings.some(m => m.conversionFactor === '12.000000000')).toBe(true)
  })

  it('US1 FR-003/FR-011 deletes unreferenced alternatives, protects base and referenced mappings', async () => {
    const item = await createLegacyItem(pglite, tenantA.tenantId, {
      name: 'Delete Mapping Item', sku: 'CAT-DEL-1', unit: 'pcs', sellingPrice: '1.000',
    })
    const base = (await mappingRows(item)).find(r => r.is_base)!
    const carton = await createUnitRequest(tenantA, { code: 'delcarton', nameEn: 'Del Carton', nameAr: 'كرتونة حذف' })
    const cartonId = (carton.body.unit as Record<string, unknown>).id as string
    const save = await putConfig(item, {
      mappings: [
        payloadOf(base, { quantityIncrement: '1.0000' }),
        {
          unitId: cartonId, conversionFactor: '12', quantityIncrement: '1.0000',
          allowPurchase: true, allowSale: true, allowConsumption: false,
        },
      ],
    })
    expect(save.status).toBe(200)
    const baseRow = (await mappingRows(item)).find(r => r.is_base)!
    const cartonRow = (await mappingRows(item)).find(r => r.unit_id === cartonId)!

    const deleteBase = await deleteItemUnit(
      new NextRequest('http://localhost/api/items/' + item + '/units/' + baseRow.id, { method: 'DELETE' }),
      { params: Promise.resolve({ id: item, unitId: baseRow.id }) },
    )
    expect(deleteBase.status).toBe(400)
    expect((await readJson(deleteBase)).code).toBe('UOM_BASE_REQUIRED')

    await rows(`INSERT INTO held_sales (tenant_id, branch_id, hold_number, cart_items)
      VALUES ($1, $2, 'UOM-HOLD', $3::jsonb)`,
    [tenantA.tenantId, tenantA.branchId, JSON.stringify([{ itemId: item, itemUnitId: cartonRow.id }])])
    expect((await putConfig(item, { mappings: [payloadOf(baseRow)] })).body.code).toBe('UOM_UNIT_IN_USE')
    await rows("DELETE FROM held_sales WHERE tenant_id = $1 AND hold_number = 'UOM-HOLD'", [tenantA.tenantId])

    const referenced = await rows<{ id: string }>(
      `INSERT INTO waste_log (tenant_id, item_id, quantity, unit, item_unit_id,
          conversion_factor, base_quantity, base_unit_code, unit_version, quantity_increment, reason)
       VALUES ($1, $2, '1.0000', 'delcarton', $3, '12', '1.000', 'pcs', 1, '1.0000', 'test')
       RETURNING id`,
      [tenantA.tenantId, item, cartonRow.id],
    )
    expect(referenced).toHaveLength(1)

    const deleteReferenced = await deleteItemUnit(
      new NextRequest('http://localhost/api/items/' + item + '/units/' + cartonRow.id, { method: 'DELETE' }),
      { params: Promise.resolve({ id: item, unitId: cartonRow.id }) },
    )
    expect(deleteReferenced.status).toBe(409)
    expect((await readJson(deleteReferenced)).code).toBe('UOM_UNIT_IN_USE')

    const unreferencedItem = await createLegacyItem(pglite, tenantA.tenantId, {
      name: 'Unreferenced Item', sku: 'CAT-DEL-2', unit: 'pcs', sellingPrice: '1.000',
    })
    const uBase = (await mappingRows(unreferencedItem)).find(r => r.is_base)!
    const uPack = await createUnitRequest(tenantA, { code: 'delpack', nameEn: 'Del Pack', nameAr: 'عبوة حذف' })
    const uPackId = (uPack.body.unit as Record<string, unknown>).id as string
    await putConfig(unreferencedItem, {
      mappings: [
        payloadOf(uBase, { quantityIncrement: '1.0000' }),
        {
          unitId: uPackId, conversionFactor: '6', quantityIncrement: '1.0000',
          allowPurchase: true, allowSale: true, allowConsumption: false,
        },
      ],
    })
    const packRow = (await mappingRows(unreferencedItem)).find(r => r.unit_id === uPackId)!
    const deleted = await deleteItemUnit(
      new NextRequest('http://localhost/api/items/' + unreferencedItem + '/units/' + packRow.id, { method: 'DELETE' }),
      { params: Promise.resolve({ id: unreferencedItem, unitId: packRow.id }) },
    )
    expect(deleted.status).toBe(200)
    const deletedBody = await readJson(deleted)
    expect(deletedBody.deleted).toBe(true)
    expect(await mappingRows(unreferencedItem)).toHaveLength(1)
    expect((await mappingRows(unreferencedItem))[0].is_base).toBe(true)
    const audit = await rows<Record<string, unknown>>(
      `SELECT * FROM activity_logs WHERE tenant_id = $1 AND entity_type = 'item' AND entity_id = $2 AND action = 'update' ORDER BY created_at DESC LIMIT 1`,
      [tenantA.tenantId, unreferencedItem],
    )
    expect(audit.length).toBeGreaterThanOrEqual(1)
  })
})
