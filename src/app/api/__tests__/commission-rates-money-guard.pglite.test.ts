/** @jest-environment node */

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
  // The commission rates are a company screen (station 1.9b, disposition C):
  // the route refuses a branch-limited person with the scope of the request.
  // The real withTenant loads that scope; this stand-in loads the company
  // scope, which is the actor of every case of this file.
  const { setRequestScope, COMPANY_SCOPE } =
    jest.requireActual<typeof import('@/lib/branches/scope')>('@/lib/branches/scope')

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
    withTenant: jest.fn(async (ctx: object, cb: (tx: unknown) => Promise<unknown>) => {
      setRequestScope(ctx, COMPANY_SCOPE)
      return cb(getTestDb())
    }),
    withTenantTransaction: jest.fn(async (ctx: object, cb: (tx: unknown) => Promise<unknown>) => {
      setRequestScope(ctx, COMPANY_SCOPE)
      return getTestDb().transaction(cb as Parameters<ReturnType<typeof drizzle>['transaction']>[0])
    }),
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
import { PUT as updateMatrix } from '@/app/api/commission-rates/matrix/route'
import { POST as createCommissionRate } from '@/app/api/commission-rates/route'
import { PUT as updateCommissionRate } from '@/app/api/commission-rates/[id]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const CATEGORY_ID = '33333333-3333-4333-8333-333333333333'

describe('commission rate fixed-amount storage guard (PGlite)', () => {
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
      id: TENANT_ID,
      name: 'KWD Commission Store',
      slug: 'kwd-commission-store',
      email: 'kwd-comm@example.com',
      currency: 'KWD',
    })

    await testDb.insert(schema.users).values({
      id: USER_ID,
      tenantId: TENANT_ID,
      email: 'staff-kwd@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Staff Member',
      role: 'owner',
    })

    await testDb.insert(schema.categories).values({
      id: CATEGORY_ID,
      tenantId: TENANT_ID,
      name: 'Services',
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue({
      user: {
        id: USER_ID,
        email: 'staff-kwd@example.com',
        name: 'Staff Member',
        role: 'owner',
        tenantId: TENANT_ID,
        tenantSlug: 'kwd-commission-store',
        tenantName: 'KWD Commission Store',
        businessType: 'retail',
        aiEnabled: false,
        isSuperAdmin: false,
        isOwner: true,
        mode: 'company' as const,
      },
    })
    await testDb.delete(schema.commissionRates)
  })

  it('rejects a KWD fixed rate with more decimals than the currency has, before writing any row in the batch', async () => {
    const req = new NextRequest('http://localhost/api/commission-rates/matrix', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        userId: USER_ID,
        rates: [
          { rate: 5, rateType: 'percentage' },
          { categoryId: CATEGORY_ID, rate: 0.0005, rateType: 'fixed' },
        ],
      }),
    })

    const res = await updateMatrix(req)
    expect(res.status).toBe(400)

    const rows = await testDb.select().from(schema.commissionRates)
    expect(rows).toHaveLength(0)
  })

  it('rejects a KWD fixed rate with more decimals than the currency has on POST /api/commission-rates and PUT /api/commission-rates/[id]', async () => {
    const createBadReq = new NextRequest('http://localhost/api/commission-rates', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        userId: USER_ID,
        rate: 0.0005,
        rateType: 'fixed',
      }),
    })
    const createBadRes = await createCommissionRate(createBadReq)
    expect(createBadRes.status).toBe(400)
    expect(await testDb.select().from(schema.commissionRates)).toHaveLength(0)

    const createOkReq = new NextRequest('http://localhost/api/commission-rates', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        userId: USER_ID,
        rate: 1.5,
        rateType: 'fixed',
      }),
    })
    const createOkRes = await createCommissionRate(createOkReq)
    expect(createOkRes.status).toBe(200)
    const created = (await createOkRes.json()) as { id: string; rate: string }
    expect(created.rate).toBe('1.500')

    const updateBadReq = new NextRequest(`http://localhost/api/commission-rates/${created.id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        rate: 0.0005,
        rateType: 'fixed',
      }),
    })
    const updateBadRes = await updateCommissionRate(updateBadReq, {
      params: Promise.resolve({ id: created.id }),
    })
    expect(updateBadRes.status).toBe(400)

    const [persisted] = await testDb
      .select()
      .from(schema.commissionRates)
      .where(eq(schema.commissionRates.id, created.id))
    expect(persisted.rate).toBe('1.500')
  })

  it('writes a KWD fixed rate with a third decimal now that the columns hold three decimals', async () => {
    const req = new NextRequest('http://localhost/api/commission-rates', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        userId: USER_ID,
        rate: 0.005,
        rateType: 'fixed',
      }),
    })

    const res = await createCommissionRate(req)
    expect(res.status).toBe(200)

    const created = (await res.json()) as { id: string; rate: string }
    expect(created.rate).toBe('0.005')

    const [persisted] = await testDb
      .select()
      .from(schema.commissionRates)
      .where(eq(schema.commissionRates.id, created.id))
    expect(persisted.rate).toBe('0.005')
  })
})
