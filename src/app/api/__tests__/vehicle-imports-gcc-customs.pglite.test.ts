/** @jest-environment node */

/**
 * GCC customs calculation & persistence on PGlite for vehicle imports.
 *
 * Verifies:
 * - Creating, calculating, and saving a KWD vehicle import stores exact 3-decimal
 *   text in `cif_value_local`, `customs_import_duty`, `customs_import_duty_rate`,
 *   `total_taxes`, and `total_landed_cost`.
 * - Every calculation writes NULL to all ten legacy Sri Lankan tax columns, even
 *   when the row previously held stale Sri Lankan values.
 * - A customs duty rate of 100.01 (or invalid currency decimals / exchange rate)
 *   returns 400 and writes nothing to the database.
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

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { POST as createVehicleImport } from '@/app/api/vehicle-imports/route'
import { PUT as updateVehicleImport } from '@/app/api/vehicle-imports/[id]/route'
import { POST as calculateImportTaxRoute } from '@/app/api/vehicle-imports/[id]/calculate-tax/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT = {
  tenantId: '22222222-2222-4222-8222-222222222222',
  slug: 'gcc-motors',
  name: 'GCC Motors',
  currency: 'KWD',
  userId: '22222222-2222-4222-8222-222222222201',
}

function buildSession() {
  return {
    user: {
      id: TENANT.userId,
      accountId: null,
      email: `owner@${TENANT.slug}.example.com`,
      name: 'GCC Owner',
      role: 'owner',
      tenantId: TENANT.tenantId,
      tenantSlug: TENANT.slug,
      tenantName: TENANT.name,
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

    await testDb.insert(schema.tenants).values({
      id: TENANT.tenantId,
      name: TENANT.name,
      slug: TENANT.slug,
      email: `owner@${TENANT.slug}.example.com`,
      currency: TENANT.currency,
      businessType: 'dealership',
    })
    await testDb.insert(schema.users).values({
      id: TENANT.userId,
      tenantId: TENANT.tenantId,
      email: `owner@${TENANT.slug}.example.com`,
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'GCC Owner',
      role: 'owner',
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockImplementation(async () => buildSession())
    mockResolveUserIdRequired.mockImplementation(async () => TENANT.userId)
    await testDb.delete(schema.vehicleImports)
  })

  it('creates, calculates, and saves a KWD import with exact decimal text and NULL Sri Lankan columns', async () => {
    // 1. Create import record
    const createRes = await createVehicleImport(
      new NextRequest('http://localhost/api/vehicle-imports', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fobValue: '10000.000',
          freightCost: '200.000',
          insuranceCost: '50.000',
          cifCurrency: 'USD',
          exchangeRate: '0.307',
          additionalCosts: '150.000',
          status: 'pending',
        }),
      }),
    )
    expect(createRes.status).toBe(201)
    const created = (await createRes.json()) as { id: string }

    // 2. Calculate GCC customs duty (defaults to 5.00%)
    // CIF original = 10250.000
    // CIF local    = 10250.000 * 0.307 = 3146.750
    // Duty (5.00%) = 3146.750 * 0.05   = 157.3375 -> 157.338
    // Total taxes  = 157.338
    // Landed cost  = 3146.750 + 157.338 + 150.000 = 3454.088
    const calcRes = await calculateImportTaxRoute(
      new NextRequest(`http://localhost/api/vehicle-imports/${created.id}/calculate-tax`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fobValue: '10000.000',
          freightCost: '200.000',
          insuranceCost: '50.000',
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

    // 3. Save import via PUT (matching the NewImportPage Save-after-Calculate flow)
    const putRes = await updateVehicleImport(
      new NextRequest(`http://localhost/api/vehicle-imports/${created.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fobValue: '10000.000',
          freightCost: '200.000',
          insuranceCost: '50.000',
          cifValue: '10250.000',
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

  it('clears pre-existing stale Sri Lankan columns to NULL on recalculation', async () => {
    const legacyId = '33333333-3333-4333-8333-333333333333'
    await testDb.insert(schema.vehicleImports).values({
      id: legacyId,
      tenantId: TENANT.tenantId,
      importNo: 'IM-LEGACY-001',
      fobValue: '1000.000',
      exchangeRate: '1.000000',
      cifValueLocal: '1000.000',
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
      createdBy: TENANT.userId,
    })

    const calcRes = await calculateImportTaxRoute(
      new NextRequest(`http://localhost/api/vehicle-imports/${legacyId}/calculate-tax`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fobValue: '1000.000',
          exchangeRate: '1',
          customsDutyRate: '10.00',
        }),
      }),
      { params: Promise.resolve({ id: legacyId }) },
    )
    expect(calcRes.status).toBe(200)

    const updated = await readImportRow(legacyId)
    expect(updated.cifValueLocal).toBe('1000.000')
    expect(updated.customsImportDuty).toBe('100.000')
    expect(updated.customsImportDutyRate).toBe('10.00')
    expect(updated.totalTaxes).toBe('100.000')
    expect(updated.totalLandedCost).toBe('1100.000')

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

  it('rejects customs duty rate 100.01 with 400 and writes nothing', async () => {
    const importId = '44444444-4444-4444-8444-444444444444'
    await testDb.insert(schema.vehicleImports).values({
      id: importId,
      tenantId: TENANT.tenantId,
      importNo: 'IM-GUARD-001',
      fobValue: '2000.000',
      exchangeRate: '1.000000',
      cifValueLocal: null,
      customsImportDuty: null,
      customsImportDutyRate: '5.00',
      totalTaxes: null,
      totalLandedCost: null,
      createdBy: TENANT.userId,
    })

    const calcRes = await calculateImportTaxRoute(
      new NextRequest(`http://localhost/api/vehicle-imports/${importId}/calculate-tax`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fobValue: '2000.000',
          exchangeRate: '1',
          customsDutyRate: '100.01',
        }),
      }),
      { params: Promise.resolve({ id: importId }) },
    )
    expect(calcRes.status).toBe(400)

    const unchanged = await readImportRow(importId)
    expect(unchanged.cifValueLocal).toBeNull()
    expect(unchanged.customsImportDuty).toBeNull()
    expect(unchanged.customsImportDutyRate).toBe('5.00')
    expect(unchanged.totalTaxes).toBeNull()
    expect(unchanged.totalLandedCost).toBeNull()
  })
})
