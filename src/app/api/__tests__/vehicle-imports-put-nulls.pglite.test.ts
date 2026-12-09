/** @jest-environment node */

/**
 * PUT /api/vehicle-imports/[id] calls validateBody(request, updateVehicleImportSchema, { keepNulls: true })
 * so explicit JSON `null` values reach the route and clear their columns, absent keys leave existing
 * columns untouched, and empty strings (`""`) are still stripped before validation.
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

jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

// Station 1.9b: the vehicle import routes ask for the branch scope of the
// request inside the tenant callback. This test mocks `withTenant`, so no
// scope is ever loaded; the company scope is the answer of a company user.
jest.mock('@/lib/branches/scope', () => ({
  ...jest.requireActual('@/lib/branches/scope'),
  scopeOf: jest.fn(() => ({ mode: 'company' })),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { PUT as updateVehicleImport } from '@/app/api/vehicle-imports/[id]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  slug: 'dealer-imports',
  name: 'Kuwait Motors',
  currency: 'KWD',
  userId: '11111111-1111-4111-8111-111111111101',
}

const IMPORT_ID = '11111111-1111-4111-8111-111111111110'

function buildSession() {
  return {
    user: {
      id: TENANT.userId,
      email: `owner@${TENANT.slug}.example.com`,
      name: 'Motors Owner',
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

async function seedTenantAndUser() {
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
    fullName: 'Motors Owner',
    role: 'owner',
  })
}

async function seedVehicleImport() {
  await testDb.insert(schema.vehicleImports).values({
    id: IMPORT_ID,
    tenantId: TENANT.tenantId,
    importNo: 'IM-20261205-001',
    lcNo: 'LC-1',
    billOfLadingNo: 'BL-1',
    importCountry: 'Japan',
    engineCapacityCc: 0,
    portOfEntry: 'Shuwaikh',
    fobValue: '1000.000',
    createdBy: TENANT.userId,
  })
}

function putVehicleImport(id: string, body: Record<string, unknown>) {
  const request = new NextRequest(`http://localhost/api/vehicle-imports/${id}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return updateVehicleImport(request, { params: Promise.resolve({ id }) })
}

async function readVehicleImport(id: string) {
  const rows = await testDb
    .select()
    .from(schema.vehicleImports)
    .where(eq(schema.vehicleImports.id, id))
  if (rows.length !== 1) {
    throw new Error(`Expected exactly one vehicle import row, found ${rows.length}`)
  }
  return rows[0]
}

describe('PUT /api/vehicle-imports/[id] keepNulls behavior (PGlite)', () => {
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
    await seedTenantAndUser()
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockImplementation(async () => buildSession())
    mockResolveUserIdRequired.mockImplementation(async () => TENANT.userId)

    await testDb.delete(schema.vehicleImports)
    await seedVehicleImport()
  })

  it('R1: clears columns for explicit JSON null while keeping omitted columns unchanged', async () => {
    const res = await putVehicleImport(IMPORT_ID, {
      lcNo: null,
      engineCapacityCc: null,
      importCountry: null,
      fobValue: 1200,
    })

    expect(res.status).toBe(200)

    const row = await readVehicleImport(IMPORT_ID)
    expect(row.lcNo).toBeNull()
    expect(row.engineCapacityCc).toBeNull()
    expect(row.importCountry).toBeNull()
    expect(row.fobValue).toBe('1200.000')
    expect(row.billOfLadingNo).toBe('BL-1')
    expect(row.portOfEntry).toBe('Shuwaikh')
  })

  it('R2: leaves all omitted columns unchanged when only fobValue is sent', async () => {
    const res = await putVehicleImport(IMPORT_ID, {
      fobValue: 1300,
    })

    expect(res.status).toBe(200)

    const row = await readVehicleImport(IMPORT_ID)
    expect(row.fobValue).toBe('1300.000')
    expect(row.lcNo).toBe('LC-1')
    expect(row.billOfLadingNo).toBe('BL-1')
    expect(row.importCountry).toBe('Japan')
    expect(row.engineCapacityCc).toBe(0)
    expect(row.portOfEntry).toBe('Shuwaikh')
  })

  it('R3: strips empty strings before validation so lcNo remains unchanged', async () => {
    // Sending only { lcNo: '' } strips lcNo to {} before Zod runs, so the schema's
    // non-empty refine rejects it with 400 and leaves the row untouched.
    const emptyOnlyRes = await putVehicleImport(IMPORT_ID, {
      lcNo: '',
    })
    expect(emptyOnlyRes.status).toBe(400)
    const afterEmptyOnly = await readVehicleImport(IMPORT_ID)
    expect(afterEmptyOnly.lcNo).toBe('LC-1')

    // When another valid field is included, '' is still stripped and lcNo stays unchanged.
    const withValueRes = await putVehicleImport(IMPORT_ID, {
      lcNo: '',
      fobValue: 1400,
    })
    expect(withValueRes.status).toBe(200)
    const afterWithValue = await readVehicleImport(IMPORT_ID)
    expect(afterWithValue.lcNo).toBe('LC-1')
    expect(afterWithValue.fobValue).toBe('1400.000')
  })
})
