/** @jest-environment node */
import { createReplayPglite } from '@/lib/db/test-support/replay-pglite'

jest.mock('@/lib/branches/scope', () => {
  const actual = jest.requireActual('@/lib/branches/scope')
  return { ...actual, scopeOf: jest.fn(() => actual.COMPANY_SCOPE) }
})

import fs from 'node:fs'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and, eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import {
  createLegacyItem,
  createUomTenant,
  seedReferenceFixture,
  type ReferenceFixture,
  type UomTenantFixture,
} from '@/lib/uom/test-support/fixtures'

type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
}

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
    },
  )

  return {
    db: dbProxy,
    withTenant: jest.fn(async (_session: unknown, cb: (tx: unknown) => Promise<unknown>) =>
      cb(getTestDb()),
    ),
    withTenantTransaction: jest.fn(async (_session: unknown, cb: (tx: unknown) => Promise<unknown>) =>
      getTestDb().transaction(cb as Parameters<ReturnType<typeof drizzle>['transaction']>[0]),
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import { GET as getWasteLog, POST as createWasteLog } from '@/app/api/waste-log/route'
import { GET as getWasteSummary } from '@/app/api/waste-log/summary/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

interface WasteLogResponse {
  id: string
  itemId: string
  quantity: string
  unit: string
  costAmount: string | null
  itemUnitId: string | null
  conversionFactor: string | null
  baseQuantity: string | null
  baseUnitCode: string | null
  unitVersion: number | null
  quantityIncrement: string | null
}

interface WasteLogListResponse {
  data: WasteLogResponse[]
  pagination: {
    page: number
    pageSize: number
    total: number
    totalPages: number
  }
}

interface WasteSummaryResponse {
  todayCount: number
  todayCost: string
  weekCount: number
  weekCost: string
  totalCost: string
}

function buildSession(tenant: UomTenantFixture) {
  return {
    user: {
      id: tenant.userId,
      email: `${tenant.slug}@example.test`,
      name: 'Owner',
      role: 'owner',
      tenantId: tenant.tenantId,
      tenantSlug: tenant.slug,
      tenantName: tenant.slug,
      businessType: 'restaurant',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      accountId: null,
      mode: 'company' as const,
    },
  }
}

async function seedNonConsumptionMapping(tenantId: string, itemId: string): Promise<string> {
  const unitRes = await pglite.query<{ id: string }>(
    `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
     VALUES ($1, 'pack', 'Pack', 'عبوة')
     ON CONFLICT (tenant_id, lower(btrim(code))) DO UPDATE SET name_en = EXCLUDED.name_en
     RETURNING id`,
    [tenantId],
  )
  const mappingRes = await pglite.query<{ id: string }>(
    `INSERT INTO item_units (tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
        is_base, allow_purchase, allow_sale, allow_consumption, is_default_purchase, is_default_sale, is_active, version)
     VALUES ($1, $2, $3, 5, '1.0000', false, true, true, false, false, false, true, 1)
     RETURNING id`,
    [tenantId, itemId, unitRes.rows[0].id],
  )
  return mappingRes.rows[0].id
}

describe('waste log consumption unit snapshots and log-only guarantee (PGlite, FR-082, FR-083, FR-084)', () => {
  let tenantA: UomTenantFixture
  let tenantB: UomTenantFixture
  let fixtureFA: ReferenceFixture
  let fixturePA: ReferenceFixture
  let fixtureFB: ReferenceFixture
  let nonConsumptionMappingId: string
  let legacyRowId: string

  beforeAll(async () => {
    pglite = createReplayPglite()

    const fakeClient = {
      async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params =
          values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

        const res = await pglite.query(
          text,
          params,
          rowMode === 'array' ? { rowMode: 'array' } : undefined,
        )

        return {
          rows: res.rows,
          rowCount: res.affectedRows ?? res.rows.length,
          fields: res.fields,
          command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
        }
      },
      release: () => {},
    }

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journal = JSON.parse(
      fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8'),
    ) as { entries: Array<{ tag: string }> }

    for (const entry of journal.entries) {
      const rawSql = fs.readFileSync(path.join(drizzleDir, `${entry.tag}.sql`), 'utf8')
      const statements = rawSql
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)

      for (const piece of statements) {
        await pglite.exec(piece)
      }
    }

    testDb = drizzle(fakeClient as never, { schema })

    tenantA = await createUomTenant(pglite, 'uom-waste-a')
    tenantB = await createUomTenant(pglite, 'uom-waste-b')
    fixtureFA = await seedReferenceFixture(pglite, tenantA, 'F')
    fixturePA = await seedReferenceFixture(pglite, tenantA, 'P')
    fixtureFB = await seedReferenceFixture(pglite, tenantB, 'F')
    nonConsumptionMappingId = await seedNonConsumptionMapping(tenantA.tenantId, fixtureFA.itemId)

    const [legacyRow] = await testDb
      .insert(schema.wasteLog)
      .values({
        tenantId: tenantA.tenantId,
        itemId: fixtureFA.itemId,
        quantity: '1.0000',
        unit: 'litre',
        reason: 'Historical ambiguous entry',
        costAmount: '0.500',
        recordedBy: tenantA.userId,
        recordedAt: sql`current_date::timestamp - interval '30 days'`,
        itemUnitId: null,
        conversionFactor: null,
        baseQuantity: null,
        baseUnitCode: null,
        unitVersion: null,
        quantityIncrement: null,
      })
      .returning({ id: schema.wasteLog.id })
    legacyRowId = legacyRow.id

    await testDb.insert(schema.wasteLog).values({
      tenantId: tenantB.tenantId,
      itemId: fixtureFB.itemId,
      quantity: '500.0000',
      unit: 'g',
      reason: 'Tenant B waste',
      costAmount: '9.000',
      recordedBy: tenantB.userId,
      itemUnitId: null,
      conversionFactor: null,
      baseQuantity: null,
      baseUnitCode: null,
      unitVersion: null,
      quantityIncrement: null,
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(() => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(buildSession(tenantA))
  })

  it('logs 100.0000 g and 250.0000 g of F (1.200 KWD/kg) with full snapshots and exact costs (FR-082)', async () => {
    const res100 = await createWasteLog(
      new NextRequest('http://localhost/api/waste-log', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          itemId: fixtureFA.itemId,
          quantity: '100.0000',
          unit: 'g',
          reason: 'Prep trim',
        }),
      }),
    )
    expect(res100.status).toBe(200)
    const entry100 = (await res100.json()) as WasteLogResponse
    expect(entry100).toMatchObject({
      itemId: fixtureFA.itemId,
      quantity: '100.0000',
      unit: 'g',
      conversionFactor: '0.001000000',
      baseQuantity: '0.1000000000000',
      costAmount: '0.120',
      itemUnitId: fixtureFA.gramMappingId,
      baseUnitCode: 'kg',
      unitVersion: 1,
      quantityIncrement: '0.0010',
    })

    const res250 = await createWasteLog(
      new NextRequest('http://localhost/api/waste-log', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          itemId: fixtureFA.itemId,
          quantity: '250.0000',
          unit: 'g',
          reason: 'Spillage',
          itemUnitId: fixtureFA.gramMappingId,
        }),
      }),
    )
    expect(res250.status).toBe(200)
    const entry250 = (await res250.json()) as WasteLogResponse
    expect(entry250).toMatchObject({
      itemId: fixtureFA.itemId,
      quantity: '250.0000',
      unit: 'g',
      conversionFactor: '0.001000000',
      baseQuantity: '0.2500000000000',
      costAmount: '0.300',
      itemUnitId: fixtureFA.gramMappingId,
      baseUnitCode: 'kg',
      unitVersion: 1,
      quantityIncrement: '0.0010',
    })
  })

  it('rejects supplied factor mismatch with HTTP 400 UOM_FACTOR_MISMATCH (FR-082.AC-3)', async () => {
    const res = await createWasteLog(
      new NextRequest('http://localhost/api/waste-log', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          itemId: fixtureFA.itemId,
          quantity: '100.0000',
          unit: 'g',
          conversionFactor: '1',
          reason: 'Wrong factor',
        }),
      }),
    )
    expect(res.status).toBe(400)
    expect(((await res.json()) as { code: string }).code).toBe('UOM_FACTOR_MISMATCH')
  })

  it('rejects wrong-item itemUnitId with HTTP 400 UOM_ITEM_MISMATCH', async () => {
    const res = await createWasteLog(
      new NextRequest('http://localhost/api/waste-log', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          itemId: fixtureFA.itemId,
          quantity: '100.0000',
          itemUnitId: fixturePA.baseMappingId,
          reason: 'Wrong item mapping',
        }),
      }),
    )
    expect(res.status).toBe(400)
    expect(((await res.json()) as { code: string }).code).toBe('UOM_ITEM_MISMATCH')
  })

  it('rejects unconfigured unit "litre" on F with HTTP 400 UOM_INCOMPATIBLE_UNIT (FR-084.AC-1)', async () => {
    const res = await createWasteLog(
      new NextRequest('http://localhost/api/waste-log', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          itemId: fixtureFA.itemId,
          quantity: '1.0000',
          unit: 'litre',
          reason: 'Incompatible unit',
        }),
      }),
    )
    expect(res.status).toBe(400)
    expect(((await res.json()) as { code: string }).code).toBe('UOM_INCOMPATIBLE_UNIT')
  })

  it('rejects non-consumption mapping on F with HTTP 400 UOM_CONTEXT_NOT_ALLOWED', async () => {
    const byLabelRes = await createWasteLog(
      new NextRequest('http://localhost/api/waste-log', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          itemId: fixtureFA.itemId,
          quantity: '1.0000',
          unit: 'pack',
          reason: 'Disallowed label',
        }),
      }),
    )
    expect(byLabelRes.status).toBe(400)
    expect(((await byLabelRes.json()) as { code: string }).code).toBe('UOM_CONTEXT_NOT_ALLOWED')

    const byIdRes = await createWasteLog(
      new NextRequest('http://localhost/api/waste-log', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          itemId: fixtureFA.itemId,
          quantity: '1.0000',
          itemUnitId: nonConsumptionMappingId,
          reason: 'Disallowed mapping',
        }),
      }),
    )
    expect(byIdRes.status).toBe(400)
    expect(((await byIdRes.json()) as { code: string }).code).toBe('UOM_CONTEXT_NOT_ALLOWED')
  })

  it('keeps historical legacy waste readable, aggregates accurately, and isolates tenants', async () => {
    const crossTenantRes = await createWasteLog(
      new NextRequest('http://localhost/api/waste-log', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          itemId: fixtureFB.itemId,
          quantity: '100.0000',
          unit: 'g',
          reason: 'Cross-tenant item',
        }),
      }),
    )
    expect(crossTenantRes.status).toBe(404)

    const listRes = await getWasteLog(
      new NextRequest('http://localhost/api/waste-log?page=1&pageSize=20'),
    )
    expect(listRes.status).toBe(200)
    const listBody = (await listRes.json()) as WasteLogListResponse
    expect(listBody.pagination.total).toBe(3)
    expect(listBody.data.some((row) => row.itemId === fixtureFB.itemId)).toBe(false)

    const legacy = listBody.data.find((row) => row.id === legacyRowId)
    expect(legacy).toBeDefined()
    expect(legacy).toMatchObject({
      unit: 'litre',
      costAmount: '0.500',
      itemUnitId: null,
      conversionFactor: null,
      baseQuantity: null,
      baseUnitCode: null,
      unitVersion: null,
      quantityIncrement: null,
    })

    const summaryRes = await getWasteSummary()
    expect(summaryRes.status).toBe(200)
    const summary = (await summaryRes.json()) as WasteSummaryResponse
    expect(summary).toEqual({
      todayCount: 2,
      todayCost: '0.420',
      weekCount: 2,
      weekCost: '0.420',
      totalCost: '0.920',
    })
  })

  it('resolves omitted unit and itemUnitId on POST to the item active base unit (kg)', async () => {
    const res = await createWasteLog(
      new NextRequest('http://localhost/api/waste-log', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          itemId: fixtureFA.itemId,
          quantity: '1.0000',
          reason: 'Omitted unit defaults to base',
        }),
      }),
    )

    expect(res.status).toBe(200)
    const entry = (await res.json()) as WasteLogResponse
    expect(entry).toMatchObject({
      itemId: fixtureFA.itemId,
      quantity: '1.0000',
      unit: 'kg',
      itemUnitId: fixtureFA.baseMappingId,
      conversionFactor: '1.000000000',
      baseQuantity: '1.0000000000000',
      baseUnitCode: 'kg',
      costAmount: '1.200',
      unitVersion: 1,
      quantityIncrement: '0.0010',
    })
  })

  it('rejects inactive non-base mapping and inactive item with stable UOM codes', async () => {
    const ozUnitRes = await pglite.query<{ id: string }>(
      `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
       VALUES ($1, 'oz', 'Ounce', 'أونصة')
       ON CONFLICT (tenant_id, lower(btrim(code))) DO UPDATE SET name_en = EXCLUDED.name_en
       RETURNING id`,
      [tenantA.tenantId],
    )
    const mappingRes = await pglite.query<{ id: string }>(
      `INSERT INTO item_units (tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
          is_base, allow_purchase, allow_sale, allow_consumption, is_default_purchase, is_default_sale, is_active, version)
       VALUES ($1, $2, $3, 0.0283495, '0.0010', false, false, false, true, false, false, true, 1)
       RETURNING id`,
      [tenantA.tenantId, fixtureFA.itemId, ozUnitRes.rows[0].id],
    )
    const inactiveMappingId = mappingRes.rows[0].id

    // Deactivate the NON-base mapping so uom_item_units_base_check_trg stays satisfied.
    await pglite.query(
      `UPDATE item_units SET is_active = false WHERE tenant_id = $1 AND id = $2 AND NOT is_base`,
      [tenantA.tenantId, inactiveMappingId],
    )

    const inactiveMappingRes = await createWasteLog(
      new NextRequest('http://localhost/api/waste-log', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          itemId: fixtureFA.itemId,
          quantity: '1.0000',
          itemUnitId: inactiveMappingId,
          reason: 'Inactive mapping',
        }),
      }),
    )
    expect(inactiveMappingRes.status).toBe(400)
    expect(((await inactiveMappingRes.json()) as { code: string }).code).toBe('UOM_UNIT_INACTIVE')

    const inactiveItemId = await createLegacyItem(pglite, tenantA.tenantId, {
      name: 'Inactive Flour',
      sku: 'INACTIVE-F',
      unit: 'kg',
      costPrice: '1.200',
      isActive: false,
    })

    const inactiveItemRes = await createWasteLog(
      new NextRequest('http://localhost/api/waste-log', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          itemId: inactiveItemId,
          quantity: '1.0000',
          reason: 'Inactive item',
        }),
      }),
    )
    expect(inactiveItemRes.status).toBe(400)
    expect(((await inactiveItemRes.json()) as { code: string }).code).toBe('UOM_REFERENCE_INVALID')
  })

  it('enforces stable UOM refusal codes on invalid POST contract fields', async () => {
    const cases: Array<{
      label: string
      payload: Record<string, unknown>
      expectedStatus: number
      expectedCode: string
    }> = [
      {
        label: 'stale unitVersion',
        payload: {
          itemId: fixtureFA.itemId,
          quantity: '250.0000',
          unit: 'g',
          itemUnitId: fixtureFA.gramMappingId,
          unitVersion: 99,
          reason: 'Stale version',
        },
        expectedStatus: 409,
        expectedCode: 'UOM_CONFIG_STALE',
      },
      {
        label: 'zero unitVersion',
        payload: {
          itemId: fixtureFA.itemId,
          quantity: '250.0000',
          unit: 'g',
          itemUnitId: fixtureFA.gramMappingId,
          unitVersion: 0,
          reason: 'Zero version',
        },
        expectedStatus: 400,
        expectedCode: 'UOM_SNAPSHOT_INVALID',
      },
      {
        label: 'mismatched baseQuantity',
        payload: {
          itemId: fixtureFA.itemId,
          quantity: '250.0000',
          unit: 'g',
          itemUnitId: fixtureFA.gramMappingId,
          baseQuantity: '0.5000000000000',
          reason: 'Wrong base quantity',
        },
        expectedStatus: 400,
        expectedCode: 'UOM_BASE_QTY_MISMATCH',
      },
      {
        label: 'unsupported uomContractVersion',
        payload: {
          itemId: fixtureFA.itemId,
          quantity: '250.0000',
          unit: 'g',
          itemUnitId: fixtureFA.gramMappingId,
          uomContractVersion: '999',
          reason: 'Bad contract version',
        },
        expectedStatus: 400,
        expectedCode: 'UOM_SNAPSHOT_INVALID',
      },
      {
        label: 'empty itemUnitId',
        payload: {
          itemId: fixtureFA.itemId,
          quantity: '250.0000',
          itemUnitId: '',
          reason: 'Empty mapping id',
        },
        expectedStatus: 400,
        expectedCode: 'UOM_REFERENCE_INVALID',
      },
      {
        label: 'malformed itemUnitId',
        payload: {
          itemId: fixtureFA.itemId,
          quantity: '250.0000',
          itemUnitId: 'not-a-uuid',
          reason: 'Malformed mapping id',
        },
        expectedStatus: 400,
        expectedCode: 'UOM_REFERENCE_INVALID',
      },
    ]

    for (const testCase of cases) {
      const res = await createWasteLog(
        new NextRequest('http://localhost/api/waste-log', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(testCase.payload),
        }),
      )
      expect({ label: testCase.label, status: res.status }).toEqual({
        label: testCase.label,
        status: testCase.expectedStatus,
      })
      const body = (await res.json()) as { code: string }
      expect({ label: testCase.label, code: body.code }).toEqual({
        label: testCase.label,
        code: testCase.expectedCode,
      })
    }
  })

  it('preserves FR-083 log-only guarantee: warehouse_stock, stock_movements and gl_entries untouched', async () => {
    const [stock] = await testDb
      .select({
        currentStock: schema.warehouseStock.currentStock,
        reservedStock: schema.warehouseStock.reservedStock,
      })
      .from(schema.warehouseStock)
      .where(
        and(
          eq(schema.warehouseStock.tenantId, tenantA.tenantId),
          eq(schema.warehouseStock.warehouseId, tenantA.warehouseId),
          eq(schema.warehouseStock.itemId, fixtureFA.itemId),
        ),
      )

    expect(stock).toEqual({
      currentStock: '10.000',
      reservedStock: '0.000',
    })

    const [movementCount] = await testDb
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.stockMovements)
      .where(eq(schema.stockMovements.tenantId, tenantA.tenantId))
    expect(movementCount.count).toBe(0)

    const [glCount] = await testDb
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.glEntries)
      .where(eq(schema.glEntries.tenantId, tenantA.tenantId))
    expect(glCount.count).toBe(0)
  })
})
