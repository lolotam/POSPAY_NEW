/** @jest-environment node */

/**
 * GCC customs calculation, server derivation, precision guards, legacy LKR
 * safety, and two-tenant route isolation on PGlite for vehicle imports.
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
  types?: unknown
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
    }
  )

  return {
    db: dbProxy,
    // Intentionally omit RLS role switching so tests prove routes themselves enforce tenantId.
    withTenant: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      getTestDb().transaction((tx) => cb(tx) as never)
    ),
    withTenantTransaction: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      getTestDb().transaction((tx) => cb(tx) as never)
    ),
  }
})

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

// Station 1.9b: the vehicle import routes ask for the branch scope of the
// request inside the tenant callback. This test mocks `withTenant`, so no
// scope is ever loaded; the company scope is the answer of a company user,
// so the routes read and write what they read and wrote before.
jest.mock('@/lib/branches/scope', () => ({
  ...jest.requireActual('@/lib/branches/scope'),
  scopeOf: jest.fn(() => ({ mode: 'company' })),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import {
  GET as listVehicleImports,
  POST as createVehicleImport,
} from '@/app/api/vehicle-imports/route'
import {
  GET as getVehicleImport,
  PUT as updateVehicleImport,
  DELETE as deleteVehicleImport,
} from '@/app/api/vehicle-imports/[id]/route'
import { POST as calculateImportTaxRoute } from '@/app/api/vehicle-imports/[id]/calculate-tax/route'

// Station 1.8: the branch of the company that the fixtures below use.
const BRANCH_A = 'b0000000-0000-4000-8000-000000000001'
const BRANCH_B = 'b0000000-0000-4000-8000-000000000002'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_A = {
  tenantId: '22222222-2222-4222-8222-222222222222',
  slug: 'gcc-motors',
  name: 'GCC Motors',
  currency: 'KWD',
  userId: '22222222-2222-4222-8222-222222222201',
}

const TENANT_B = {
  tenantId: '55555555-5555-4555-8555-555555555555',
  slug: 'riyadh-motors',
  name: 'Riyadh Motors',
  currency: 'SAR',
  userId: '55555555-5555-4555-8555-555555555501',
  supplierId: '55555555-5555-4555-8555-555555555511',
  warehouseId: '55555555-5555-4555-8555-555555555512',
  vehicleInventoryId: '55555555-5555-4555-8555-555555555513',
  purchaseOrderId: '55555555-5555-4555-8555-555555555514',
}

function buildSession(tenant = TENANT_A) {
  return {
    user: {
      id: tenant.userId,
      accountId: null,
      email: `owner@${tenant.slug}.example.com`,
      name: `${tenant.name} Owner`,
      role: 'owner',
      tenantId: tenant.tenantId,
      tenantSlug: tenant.slug,
      tenantName: tenant.name,
      businessType: 'dealership',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

async function readImportRow(id: string) {
  const rows = await testDb
    .select()
    .from(schema.vehicleImports)
    .where(eq(schema.vehicleImports.id, id))
  expect(rows).toHaveLength(1)
  return rows[0]
}

describe('GCC customs vehicle imports routes (PGlite)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

    const fakeClient = {
      async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params =
          values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

        const res = await pglite.query(
          text,
          params,
          rowMode === 'array' ? { rowMode: 'array' } : undefined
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
      fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8')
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

    await testDb.insert(schema.tenants).values([
      {
        id: TENANT_A.tenantId,
        name: TENANT_A.name,
        slug: TENANT_A.slug,
        email: `owner@${TENANT_A.slug}.example.com`,
        currency: TENANT_A.currency,
        businessType: 'dealership',
      },
      {
        id: TENANT_B.tenantId,
        name: TENANT_B.name,
        slug: TENANT_B.slug,
        email: `owner@${TENANT_B.slug}.example.com`,
        currency: TENANT_B.currency,
        businessType: 'dealership',
      },
    ])
    // Station 1.8: every operational row carries a branch stamp, so the
    // fixture seeds the default hierarchy of the company first.
    await testDb.insert(schema.activities).values({
      id: BRANCH_A,
      tenantId: TENANT_A.tenantId,
      name: 'retail',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })
    await testDb.insert(schema.branches).values({
      id: BRANCH_A,
      tenantId: TENANT_A.tenantId,
      activityId: BRANCH_A,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })

    // Station 1.8: every operational row carries a branch stamp, so the
    // fixture seeds the default hierarchy of the company first.
    await testDb.insert(schema.activities).values({
      id: BRANCH_B,
      tenantId: TENANT_B.tenantId,
      name: 'retail',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })
    await testDb.insert(schema.branches).values({
      id: BRANCH_B,
      tenantId: TENANT_B.tenantId,
      activityId: BRANCH_B,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })


    await testDb.insert(schema.users).values([
      {
        id: TENANT_A.userId,
        tenantId: TENANT_A.tenantId,
        email: `owner@${TENANT_A.slug}.example.com`,
        passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
        fullName: 'GCC Owner',
        role: 'owner',
      },
      {
        id: TENANT_B.userId,
        tenantId: TENANT_B.tenantId,
        email: `owner@${TENANT_B.slug}.example.com`,
        passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
        fullName: 'Riyadh Owner',
        role: 'owner',
      },
    ])

    // Seed Tenant B references for cross-tenant FK ownership tests
    await testDb.insert(schema.suppliers).values({
      id: TENANT_B.supplierId,
      tenantId: TENANT_B.tenantId,
      name: 'Riyadh Supplier',
    })
    await testDb.insert(schema.warehouses).values({
      id: TENANT_B.warehouseId,
      tenantId: TENANT_B.tenantId,
      branchId: BRANCH_B,
      name: 'Riyadh Warehouse',
      code: 'RUH-1',
    })
    await testDb.insert(schema.vehicleInventory).values({
      id: TENANT_B.vehicleInventoryId,
      tenantId: TENANT_B.tenantId,
      stockNo: 'VEH-B-1',
    })
    await testDb.insert(schema.purchaseOrders).values({
      id: TENANT_B.purchaseOrderId,
      tenantId: TENANT_B.tenantId,
      branchId: BRANCH_B,
      orderNo: 'PO-B-1',
      supplierId: TENANT_B.supplierId,
      warehouseId: TENANT_B.warehouseId,
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockImplementation(async () => buildSession(TENANT_A))
    mockResolveUserIdRequired.mockImplementation(async () => TENANT_A.userId)
    await testDb.delete(schema.vehicleImports)
  })

  it('creates, calculates, and saves a KWD import with exact decimal text and NULL Sri Lankan columns', async () => {
    const createRes = await createVehicleImport(
      new NextRequest('http://localhost/api/vehicle-imports', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fobValue: '10000.00',
          freightCost: '200.00',
          insuranceCost: '50.00',
          cifCurrency: 'USD',
          exchangeRate: '0.307',
          additionalCosts: '150.000',
          status: 'pending',
        }),
      }),
    )
    expect(createRes.status).toBe(201)
    const created = (await createRes.json()) as { id: string }

    const calcRes = await calculateImportTaxRoute(
      new NextRequest(`http://localhost/api/vehicle-imports/${created.id}/calculate-tax`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fobValue: '10000.00',
          freightCost: '200.00',
          insuranceCost: '50.00',
          cifCurrency: 'USD',
          exchangeRate: '0.307',
          additionalCosts: '150.000',
        }),
      }),
      { params: Promise.resolve({ id: created.id }) },
    )
    expect(calcRes.status).toBe(200)
    const calcBody = (await calcRes.json()) as {
      breakdown: {
        cifValueLocal: string
        customsDutyRate: string
        customsDuty: string
        totalTaxes: string
        additionalCosts: string
        totalLandedCost: string
      }
    }
    expect(calcBody.breakdown.cifValueLocal).toBe('3146.750')
    expect(calcBody.breakdown.customsDutyRate).toBe('5.00')
    expect(calcBody.breakdown.customsDuty).toBe('157.338')

    const putRes = await updateVehicleImport(
      new NextRequest(`http://localhost/api/vehicle-imports/${created.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fobValue: '10000.00',
          freightCost: '200.00',
          insuranceCost: '50.00',
          cifValue: '10250.00',
          cifCurrency: 'USD',
          exchangeRate: '0.307',
          cifValueLocal: calcBody.breakdown.cifValueLocal,
          customsImportDuty: calcBody.breakdown.customsDuty,
          customsImportDutyRate: calcBody.breakdown.customsDutyRate,
          totalTaxes: calcBody.breakdown.totalTaxes,
          additionalCosts: calcBody.breakdown.additionalCosts,
          totalLandedCost: calcBody.breakdown.totalLandedCost,
        }),
      }),
      { params: Promise.resolve({ id: created.id }) },
    )
    expect(putRes.status).toBe(200)

    const stored = await readImportRow(created.id)
    expect(stored.cifValue).toBe('10250.000')
    expect(stored.cifValueLocal).toBe('3146.750')
    expect(stored.customsImportDuty).toBe('157.338')
    expect(stored.customsImportDutyRate).toBe('5.00')
    expect(stored.totalTaxes).toBe('157.338')
    expect(stored.totalLandedCost).toBe('3454.088')

    expect(stored.surcharge).toBeNull()
    expect(stored.surchargeRate).toBeNull()
    expect(stored.exciseDuty).toBeNull()
    expect(stored.exciseDutyRate).toBeNull()
    expect(stored.luxuryTax).toBeNull()
    expect(stored.luxuryTaxRate).toBeNull()
    expect(stored.vatAmount).toBeNull()
    expect(stored.vatRate).toBeNull()
    expect(stored.palCharge).toBeNull()
    expect(stored.cessFee).toBeNull()
  })

  it('recomputes derived totals on POST and PUT from final inputs, ignoring stale client breakdown', async () => {
    // POST with forged/stale client totals must still store exact server-derived numbers
    const createRes = await createVehicleImport(
      new NextRequest('http://localhost/api/vehicle-imports', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fobValue: '10000.00',
          freightCost: '0',
          insuranceCost: '0',
          cifCurrency: 'USD',
          exchangeRate: '0.307',
          customsImportDutyRate: '5.00',
          additionalCosts: '100.000',
          cifValue: '1.00',
          cifValueLocal: '1.000',
          customsImportDuty: '1.000',
          totalTaxes: '1.000',
          totalLandedCost: '1.000',
        }),
      }),
    )
    expect(createRes.status).toBe(201)
    const created = (await createRes.json()) as { id: string }

    const afterCreate = await readImportRow(created.id)
    // CIF local = 10000 * 0.307 = 3070.000; duty 5% = 153.500; landed = 3070 + 153.5 + 100 = 3323.500
    expect(afterCreate.cifValue).toBe('10000.000')
    expect(afterCreate.cifValueLocal).toBe('3070.000')
    expect(afterCreate.customsImportDuty).toBe('153.500')
    expect(afterCreate.totalTaxes).toBe('153.500')
    expect(afterCreate.totalLandedCost).toBe('3323.500')

    // PUT modifying FOB, duty rate, and additional costs while sending stale breakdown totals
    const putRes = await updateVehicleImport(
      new NextRequest(`http://localhost/api/vehicle-imports/${created.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fobValue: '12000.00',
          customsImportDutyRate: '10.00',
          additionalCosts: '200.000',
          cifValueLocal: '3070.000',
          customsImportDuty: '153.500',
          totalTaxes: '153.500',
          totalLandedCost: '3323.500',
        }),
      }),
      { params: Promise.resolve({ id: created.id }) },
    )
    expect(putRes.status).toBe(200)

    const afterPut = await readImportRow(created.id)
    // CIF local = 12000 * 0.307 = 3684.000; duty 10% = 368.400; landed = 3684 + 368.4 + 200 = 4252.400
    expect(afterPut.fobValue).toBe('12000.000')
    expect(afterPut.cifValue).toBe('12000.000')
    expect(afterPut.cifValueLocal).toBe('3684.000')
    expect(afterPut.customsImportDutyRate).toBe('10.00')
    expect(afterPut.customsImportDuty).toBe('368.400')
    expect(afterPut.totalTaxes).toBe('368.400')
    expect(afterPut.additionalCosts).toBe('200.000')
    expect(afterPut.totalLandedCost).toBe('4252.400')
  })

  it('requires a fresh exchange rate and defaults duty rate to 5.00% when recalculating a legacy LKR row', async () => {
    const legacyId = '33333333-3333-4333-8333-333333333333'
    await testDb.insert(schema.vehicleImports).values({
      id: legacyId,
      tenantId: TENANT_A.tenantId,
      importNo: 'IM-LEGACY-001',
      cifCurrency: 'USD',
      fobValue: '1000.000',
      exchangeRate: '300.000000',
      cifValueLocal: '300000.000',
      customsImportDutyRate: '25.00',
      additionalCosts: '5000.000',
      surcharge: '100.000',
      surchargeRate: '50.00',
      exciseDuty: '200.000',
      exciseDutyRate: '25.00',
      luxuryTax: '50.000',
      luxuryTaxRate: '10.00',
      vatAmount: '150.000',
      vatRate: '18.00',
      palCharge: '75.000',
      cessFee: '25.000',
      createdBy: TENANT_A.userId,
    })

    // 1. Omitting exchangeRate must NOT reuse legacy LKR rate 300.000000
    const missingRateRes = await calculateImportTaxRoute(
      new NextRequest(`http://localhost/api/vehicle-imports/${legacyId}/calculate-tax`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ id: legacyId }) },
    )
    expect(missingRateRes.status).toBe(400)
    const untouched = await readImportRow(legacyId)
    expect(untouched.exchangeRate).toBe('300.000000')
    expect(untouched.surcharge).toBe('100.000')

    // 2. Supplying a new exchangeRate without customsDutyRate defaults duty rate to 5.00% (not legacy 25.00%)
    const calcRes = await calculateImportTaxRoute(
      new NextRequest(`http://localhost/api/vehicle-imports/${legacyId}/calculate-tax`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          exchangeRate: '0.307',
        }),
      }),
      { params: Promise.resolve({ id: legacyId }) },
    )
    expect(calcRes.status).toBe(200)

    const updated = await readImportRow(legacyId)
    // 1000.00 * 0.307 = 307.000; 5.00% duty = 15.350; additionalCosts = 0 (not legacy LKR 5000)
    expect(updated.cifValueLocal).toBe('307.000')
    expect(updated.customsImportDuty).toBe('15.350')
    expect(updated.customsImportDutyRate).toBe('5.00')
    expect(updated.totalTaxes).toBe('15.350')
    expect(updated.additionalCosts).toBe('0.000')
    expect(updated.totalLandedCost).toBe('322.350')

    expect(updated.surcharge).toBeNull()
    expect(updated.surchargeRate).toBeNull()
    expect(updated.exciseDuty).toBeNull()
    expect(updated.exciseDutyRate).toBeNull()
    expect(updated.luxuryTax).toBeNull()
    expect(updated.luxuryTaxRate).toBeNull()
    expect(updated.vatAmount).toBeNull()
    expect(updated.vatRate).toBeNull()
    expect(updated.palCharge).toBeNull()
    expect(updated.cessFee).toBeNull()
  })

  it('rejects unstorable exchange rates, mismatched same-currency rate, and bad precision with 400 and no DB writes', async () => {
    const importId = '44444444-4444-4444-8444-444444444444'
    await testDb.insert(schema.vehicleImports).values({
      id: importId,
      tenantId: TENANT_A.tenantId,
      importNo: 'IM-GUARD-001',
      cifCurrency: 'USD',
      fobValue: '2000.000',
      exchangeRate: '0.307000',
      cifValueLocal: null,
      customsImportDuty: null,
      customsImportDutyRate: '5.00',
      totalTaxes: null,
      totalLandedCost: null,
      createdBy: TENANT_A.userId,
    })

    // 1. Exchange rate > 6 decimals (1.0000004) -> 400
    const badScaleRes = await calculateImportTaxRoute(
      new NextRequest(`http://localhost/api/vehicle-imports/${importId}/calculate-tax`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fobValue: '10000.00',
          exchangeRate: '1.0000004',
        }),
      }),
      { params: Promise.resolve({ id: importId }) },
    )
    expect(badScaleRes.status).toBe(400)

    // 2. Exchange rate > 6 whole digits (1000000) -> 400 (never 500 overflow)
    const badCapRes = await createVehicleImport(
      new NextRequest('http://localhost/api/vehicle-imports', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fobValue: '100.00',
          cifCurrency: 'USD',
          exchangeRate: '1000000',
        }),
      }),
    )
    expect(badCapRes.status).toBe(400)

    // 3. Same-currency (KWD -> KWD) with exchangeRate != 1 -> 400
    const sameCurRes = await createVehicleImport(
      new NextRequest('http://localhost/api/vehicle-imports', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fobValue: '1000.000',
          cifCurrency: 'KWD',
          exchangeRate: '0.307',
        }),
      }),
    )
    expect(sameCurRes.status).toBe(400)

    // 4. Customs duty rate 100.01 -> 400
    const badDutyRes = await calculateImportTaxRoute(
      new NextRequest(`http://localhost/api/vehicle-imports/${importId}/calculate-tax`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fobValue: '2000.00',
          exchangeRate: '0.307',
          customsDutyRate: '100.01',
        }),
      }),
      { params: Promise.resolve({ id: importId }) },
    )
    expect(badDutyRes.status).toBe(400)

    // 5. Unquoted 16-digit JSON number (9999999999999.999 -> 9999999999999.998) -> 400
    const floatLossRes = await createVehicleImport(
      new NextRequest('http://localhost/api/vehicle-imports', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"fobValue":9999999999999.999,"cifCurrency":"KWD","exchangeRate":"1"}',
      }),
    )
    expect(floatLossRes.status).toBe(400)

    // 6. Unbounded exponent string ('1e999999999') -> 400 (never 500 RangeError)
    const expRes = await createVehicleImport(
      new NextRequest('http://localhost/api/vehicle-imports', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fobValue: '1e999999999',
          cifCurrency: 'USD',
          exchangeRate: '0.307',
        }),
      }),
    )
    expect(expRes.status).toBe(400)

    // 7. Exact 16-digit decimal string ('9999999999999.999') in KWD -> 201 without precision loss
    const exactMaxRes = await createVehicleImport(
      new NextRequest('http://localhost/api/vehicle-imports', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fobValue: '9999999999999.999',
          cifCurrency: 'KWD',
          exchangeRate: '1',
          customsImportDutyRate: '0',
        }),
      }),
    )
    expect(exactMaxRes.status).toBe(201)
    const exactMaxRow = (await exactMaxRes.json()) as { id: string }
    expect((await readImportRow(exactMaxRow.id)).fobValue).toBe('9999999999999.999')

    // Guarded row remained untouched across all 400 rejections
    const unchanged = await readImportRow(importId)
    expect(unchanged.cifValueLocal).toBeNull()
    expect(unchanged.customsImportDuty).toBeNull()
    expect(unchanged.customsImportDutyRate).toBe('5.00')
    expect(unchanged.totalTaxes).toBeNull()
    expect(unchanged.totalLandedCost).toBeNull()
  })

  it('enforces source currency decimals separately from company currency decimals', async () => {
    // KWD company (3dp) importing USD (2dp): rejects 3-decimal USD FOB
    const badUsdFob = await createVehicleImport(
      new NextRequest('http://localhost/api/vehicle-imports', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fobValue: '100.125',
          cifCurrency: 'USD',
          exchangeRate: '0.307',
        }),
      }),
    )
    expect(badUsdFob.status).toBe(400)

    // SAR company (2dp) importing KWD (3dp): accepts 3-decimal KWD FOB, rejects 3-decimal SAR additionalCosts
    mockAuthWithCompany.mockImplementation(async () => buildSession(TENANT_B))
    mockResolveUserIdRequired.mockImplementation(async () => TENANT_B.userId)

    const badSarAdditional = await createVehicleImport(
      new NextRequest('http://localhost/api/vehicle-imports', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fobValue: '100.125',
          cifCurrency: 'KWD',
          exchangeRate: '12.25',
          additionalCosts: '50.125',
        }),
      }),
    )
    expect(badSarAdditional.status).toBe(400)

    const okKwdToSar = await createVehicleImport(
      new NextRequest('http://localhost/api/vehicle-imports', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fobValue: '100.125',
          cifCurrency: 'KWD',
          exchangeRate: '12.25',
          additionalCosts: '50.12',
        }),
      }),
    )
    expect(okKwdToSar.status).toBe(201)
    const createdSar = (await okKwdToSar.json()) as { id: string }
    const sarRow = await readImportRow(createdSar.id)
    expect(sarRow.fobValue).toBe('100.125')
    // 100.125 * 12.25 = 1226.53125 -> 1226.53 SAR
    expect(sarRow.cifValueLocal).toBe('1226.530')
    // 1226.53 * 5% = 61.3265 -> 61.33 SAR
    expect(sarRow.customsImportDuty).toBe('61.330')
    expect(sarRow.totalLandedCost).toBe('1337.980')
  })

  it('enforces two-tenant route isolation and foreign-key ownership on POST and PUT', async () => {
    // 1. Create an import under Tenant A
    const createRes = await createVehicleImport(
      new NextRequest('http://localhost/api/vehicle-imports', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fobValue: '5000.00',
          cifCurrency: 'USD',
          exchangeRate: '0.307',
        }),
      }),
    )
    expect(createRes.status).toBe(201)
    const tenantAImport = (await createRes.json()) as { id: string }

    // 2. Reject cross-tenant FK references when Tenant A tries to link Tenant B's supplier, vehicle, or PO
    for (const badRef of [
      { supplierId: TENANT_B.supplierId },
      { vehicleInventoryId: TENANT_B.vehicleInventoryId },
      { purchaseOrderId: TENANT_B.purchaseOrderId },
    ]) {
      const badPost = await createVehicleImport(
        new NextRequest('http://localhost/api/vehicle-imports', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            fobValue: '5000.00',
            cifCurrency: 'USD',
            exchangeRate: '0.307',
            ...badRef,
          }),
        }),
      )
      expect(badPost.status).toBe(400)

      const badPut = await updateVehicleImport(
        new NextRequest(`http://localhost/api/vehicle-imports/${tenantAImport.id}`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(badRef),
        }),
        { params: Promise.resolve({ id: tenantAImport.id }) },
      )
      expect(badPut.status).toBe(400)
    }

    // 3. Switch session to Tenant B and verify all routes block access to Tenant A's import
    mockAuthWithCompany.mockImplementation(async () => buildSession(TENANT_B))
    mockResolveUserIdRequired.mockImplementation(async () => TENANT_B.userId)

    const listBRes = await listVehicleImports(
      new NextRequest('http://localhost/api/vehicle-imports'),
    )
    expect(listBRes.status).toBe(200)
    const listBBody = (await listBRes.json()) as { data: Array<{ id: string }> }
    expect(listBBody.data).toHaveLength(0)

    const getBRes = await getVehicleImport(
      new NextRequest(`http://localhost/api/vehicle-imports/${tenantAImport.id}`),
      { params: Promise.resolve({ id: tenantAImport.id }) },
    )
    expect(getBRes.status).toBe(404)

    const putBRes = await updateVehicleImport(
      new NextRequest(`http://localhost/api/vehicle-imports/${tenantAImport.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ notes: 'tampered' }),
      }),
      { params: Promise.resolve({ id: tenantAImport.id }) },
    )
    expect(putBRes.status).toBe(404)

    const calcBRes = await calculateImportTaxRoute(
      new NextRequest(`http://localhost/api/vehicle-imports/${tenantAImport.id}/calculate-tax`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ exchangeRate: '3.75' }),
      }),
      { params: Promise.resolve({ id: tenantAImport.id }) },
    )
    expect(calcBRes.status).toBe(404)

    const delBRes = await deleteVehicleImport(
      new NextRequest(`http://localhost/api/vehicle-imports/${tenantAImport.id}`, {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ id: tenantAImport.id }) },
    )
    expect(delBRes.status).toBe(404)

    const unchangedA = await readImportRow(tenantAImport.id)
    expect(unchangedA.notes).toBeNull()
  })

  it('guards legacy LKR rows on PUT unless a fresh positive exchange rate is provided, and clears all 10 Sri Lankan columns on recalculation', async () => {
    const legacyId = '66666666-6666-4666-8666-666666666666'
    await testDb.insert(schema.vehicleImports).values({
      id: legacyId,
      tenantId: TENANT_A.tenantId,
      importNo: 'IM-LEGACY-PUT',
      cifCurrency: 'USD',
      fobValue: '1000.000',
      exchangeRate: '300.000000',
      cifValueLocal: '300000.000',
      customsImportDuty: '75000.000',
      customsImportDutyRate: '25.00',
      additionalCosts: '5000.000',
      totalTaxes: '75600.000',
      totalLandedCost: '380600.000',
      surcharge: '100.000',
      surchargeRate: '50.00',
      exciseDuty: '200.000',
      exciseDutyRate: '25.00',
      luxuryTax: '50.000',
      luxuryTaxRate: '10.00',
      vatAmount: '150.000',
      vatRate: '18.00',
      palCharge: '75.000',
      cessFee: '25.000',
      createdBy: TENANT_A.userId,
    })

    // 1. PUT with exchangeRate: null -> 400, nothing written
    const nullRateRes = await updateVehicleImport(
      new NextRequest(`http://localhost/api/vehicle-imports/${legacyId}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ exchangeRate: null }),
      }),
      { params: Promise.resolve({ id: legacyId }) },
    )
    expect(nullRateRes.status).toBe(400)

    // 2. PUT changing additionalCosts with exchangeRate: null -> 400, nothing written
    const addWithNullRateRes = await updateVehicleImport(
      new NextRequest(`http://localhost/api/vehicle-imports/${legacyId}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ additionalCosts: '100.125', exchangeRate: null }),
      }),
      { params: Promise.resolve({ id: legacyId }) },
    )
    expect(addWithNullRateRes.status).toBe(400)

    // 3. PUT changing fobValue without exchangeRate -> 400, nothing written
    const fobNoRateRes = await updateVehicleImport(
      new NextRequest(`http://localhost/api/vehicle-imports/${legacyId}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ fobValue: '1500.00' }),
      }),
      { params: Promise.resolve({ id: legacyId }) },
    )
    expect(fobNoRateRes.status).toBe(400)

    const stillLegacy = await readImportRow(legacyId)
    expect(stillLegacy.cifValueLocal).toBe('300000.000')
    expect(stillLegacy.additionalCosts).toBe('5000.000')
    expect(stillLegacy.surcharge).toBe('100.000')
    expect(stillLegacy.totalLandedCost).toBe('380600.000')

    // 4. Non-calculation PUT succeeds without clearing legacy columns
    const notesRes = await updateVehicleImport(
      new NextRequest(`http://localhost/api/vehicle-imports/${legacyId}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ notes: 'inspected', status: 'cleared' }),
      }),
      { params: Promise.resolve({ id: legacyId }) },
    )
    expect(notesRes.status).toBe(200)
    const afterNotes = await readImportRow(legacyId)
    expect(afterNotes.notes).toBe('inspected')
    expect(afterNotes.surcharge).toBe('100.000')

    // 5. PUT with fresh positive exchangeRate recalculates and NULLs all 10 Sri Lankan columns
    const recalcRes = await updateVehicleImport(
      new NextRequest(`http://localhost/api/vehicle-imports/${legacyId}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ exchangeRate: '0.307', additionalCosts: '100.125' }),
      }),
      { params: Promise.resolve({ id: legacyId }) },
    )
    expect(recalcRes.status).toBe(200)
    const recalculated = await readImportRow(legacyId)
    // 1000 * 0.307 = 307.000; 5% = 15.350; + 100.125 = 422.475
    expect(recalculated.cifValueLocal).toBe('307.000')
    expect(recalculated.customsImportDuty).toBe('15.350')
    expect(recalculated.customsImportDutyRate).toBe('5.00')
    expect(recalculated.totalTaxes).toBe('15.350')
    expect(recalculated.additionalCosts).toBe('100.125')
    expect(recalculated.totalLandedCost).toBe('422.475')
    expect(recalculated.surcharge).toBeNull()
    expect(recalculated.surchargeRate).toBeNull()
    expect(recalculated.exciseDuty).toBeNull()
    expect(recalculated.exciseDutyRate).toBeNull()
    expect(recalculated.luxuryTax).toBeNull()
    expect(recalculated.luxuryTaxRate).toBeNull()
    expect(recalculated.vatAmount).toBeNull()
    expect(recalculated.vatRate).toBeNull()
    expect(recalculated.palCharge).toBeNull()
    expect(recalculated.cessFee).toBeNull()
  })

  it('rejects numeric(16,3) overflow with 400 (MoneyRangeError) instead of 500', async () => {
    const overflowMulRes = await createVehicleImport(
      new NextRequest('http://localhost/api/vehicle-imports', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fobValue: '9999999999999.00',
          cifCurrency: 'USD',
          exchangeRate: '2',
        }),
      }),
    )
    expect(overflowMulRes.status).toBe(400)

    const overflowSumRes = await createVehicleImport(
      new NextRequest('http://localhost/api/vehicle-imports', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fobValue: '9999999999999.00',
          freightCost: '1.00',
          cifCurrency: 'USD',
          exchangeRate: '1',
        }),
      }),
    )
    expect(overflowSumRes.status).toBe(400)

    const rows = await testDb.select().from(schema.vehicleImports)
    expect(rows).toHaveLength(0)
  })

  it('enforces ISO 4217 decimals for JPY (0), JOD (3) and rejects unsupported CIF currencies', async () => {
    const badJpy = await createVehicleImport(
      new NextRequest('http://localhost/api/vehicle-imports', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          cifCurrency: 'JPY',
          fobValue: '1500000.55',
          exchangeRate: '0.002',
        }),
      }),
    )
    expect(badJpy.status).toBe(400)

    const badCurrency = await createVehicleImport(
      new NextRequest('http://localhost/api/vehicle-imports', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          cifCurrency: 'ZZZ',
          fobValue: '1000.00',
          exchangeRate: '0.307',
        }),
      }),
    )
    expect(badCurrency.status).toBe(400)

    const okJpy = await createVehicleImport(
      new NextRequest('http://localhost/api/vehicle-imports', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          cifCurrency: 'JPY',
          fobValue: '1500000',
          exchangeRate: '0.002050',
        }),
      }),
    )
    expect(okJpy.status).toBe(201)
    const jpyCreated = (await okJpy.json()) as { id: string }
    const jpyRow = await readImportRow(jpyCreated.id)
    expect(jpyRow.cifValueLocal).toBe('3075.000')

    const okJod = await createVehicleImport(
      new NextRequest('http://localhost/api/vehicle-imports', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          cifCurrency: 'JOD',
          fobValue: '1000.125',
          exchangeRate: '0.433',
        }),
      }),
    )
    expect(okJod.status).toBe(201)
    const jodCreated = (await okJod.json()) as { id: string }
    const jodRow = await readImportRow(jodCreated.id)
    expect(jodRow.fobValue).toBe('1000.125')

    // PUT with cifCurrency: null must return 400 and leave cifCurrency intact
    const nullCurrencyPut = await updateVehicleImport(
      new NextRequest(`http://localhost/api/vehicle-imports/${jodCreated.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ cifCurrency: null }),
      }),
      { params: Promise.resolve({ id: jodCreated.id }) },
    )
    expect(nullCurrencyPut.status).toBe(400)
    expect((await readImportRow(jodCreated.id)).cifCurrency).toBe('JOD')
  })

  it('rejects out-of-bounds vehicle/tracking fields and conflicting duty rates with 400', async () => {
    const badPayloads: Array<Record<string, unknown>> = [
      { enginePowerKw: 1000000 },
      { enginePowerKw: 999999.999 },
      { engineCapacityCc: 3000000000 },
      { hsCode: '123456789012345678901' },
      { portOfEntry: 'P'.repeat(101) },
      { status: 'unknown_status' },
      { status: 'S'.repeat(21) },
      { arrivalDate: 'not-a-date' },
      { clearanceDate: '2026-02-30' },
    ]

    for (const payload of badPayloads) {
      const res = await createVehicleImport(
        new NextRequest('http://localhost/api/vehicle-imports', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            fobValue: '1000.00',
            cifCurrency: 'USD',
            exchangeRate: '0.307',
            ...payload,
          }),
        }),
      )
      expect(res.status).toBe(400)
    }

    const createdRes = await createVehicleImport(
      new NextRequest('http://localhost/api/vehicle-imports', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fobValue: '1000.00',
          cifCurrency: 'USD',
          exchangeRate: '0.307',
        }),
      }),
    )
    expect(createdRes.status).toBe(201)
    const created = (await createdRes.json()) as { id: string }

    const conflictRateRes = await calculateImportTaxRoute(
      new NextRequest(`http://localhost/api/vehicle-imports/${created.id}/calculate-tax`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          customsDutyRate: '5.00',
          customsImportDutyRate: '12.50',
        }),
      }),
      { params: Promise.resolve({ id: created.id }) },
    )
    expect(conflictRateRes.status).toBe(400)

    const matchingRateRes = await calculateImportTaxRoute(
      new NextRequest(`http://localhost/api/vehicle-imports/${created.id}/calculate-tax`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          customsDutyRate: '5',
          customsImportDutyRate: '5.00',
        }),
      }),
      { params: Promise.resolve({ id: created.id }) },
    )
    expect(matchingRateRes.status).toBe(200)
  })
})
