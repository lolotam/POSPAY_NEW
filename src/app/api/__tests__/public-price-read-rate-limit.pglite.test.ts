/** @jest-environment node */
process.env.TZ = 'UTC'

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import { drizzle } from 'drizzle-orm/node-postgres'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'

// PGlite's CJS bundle uses dynamic import(), which Jest's VM rejects without
// --experimental-vm-modules, so it is loaded through Node's own loader.
const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type PgQueryConfig = { text: string; values?: unknown[]; rowMode?: 'array' }

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) throw new Error('PGlite testDb is not initialized yet')
  return testDb
}

async function runPgliteQuery(queryOrText: string | PgQueryConfig, values?: unknown[]) {
  const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
  const rawParams =
    values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
  // node-postgres sends dates as ISO strings, so the fake client does the same.
  const params = rawParams.map((p) =>
    Object.prototype.toString.call(p) === '[object Date]' ? (p as Date).toISOString() : p
  )
  const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

  const res = await pglite.query(text, params, rowMode === 'array' ? { rowMode: 'array' } : undefined)

  return {
    rows: res.rows,
    rowCount: res.rows.length > 0 ? res.rows.length : (res.affectedRows ?? 0),
    fields: res.fields,
    command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
  }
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
    withTenantTransaction: jest.fn(),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

jest.mock('next/headers', () => ({
  headers: async () =>
    new Headers({
      'x-forwarded-for': '203.0.113.30',
      'user-agent': 'jest-public-price-read-limit',
    }),
  cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }),
}))

import { GET as getPublicPlan } from '@/app/api/plan/route'
import { GET as getPublicPricing } from '@/app/api/pricing/route'

const READ_LIMIT = 120

// Each route uses its own IP so the two tests never share one bucket.
function planRequest() {
  return new NextRequest('http://localhost/api/plan', {
    method: 'GET',
    headers: { 'x-forwarded-for': '198.51.100.10' },
  })
}

function pricingRequest() {
  return new NextRequest('http://localhost/api/pricing', {
    method: 'GET',
    headers: { 'x-forwarded-for': '198.51.100.20' },
  })
}

// A request without any IP header, so the client IP cannot be resolved.
function planRequestWithoutIp() {
  return new NextRequest('http://localhost/api/plan', { method: 'GET' })
}

function pricingRequestWithoutIp() {
  return new NextRequest('http://localhost/api/pricing', { method: 'GET' })
}

async function countUnknownRows(): Promise<number> {
  const result = await pglite.query(
    "SELECT key FROM rate_limit_attempts WHERE key = 'unknown' AND category = 'public_price_read'"
  )
  return result.rows.length
}

describe('public price read endpoints are rate limited per IP (PGlite)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

    const drizzleClient = {
      query: (queryOrText: string | PgQueryConfig, values?: unknown[]) =>
        runPgliteQuery(queryOrText, values),
      release: () => {},
    }

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journal = JSON.parse(
      fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8')
    ) as { entries: Array<{ tag: string }> }

    await pglite.exec('BEGIN')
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
    await pglite.exec('COMMIT')

    testDb = drizzle(drizzleClient as never, { schema })
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    await pglite.query('DELETE FROM rate_limit_attempts')
  })

  it('GET /api/plan answers 429 after the read limit', async () => {
    for (let i = 0; i < READ_LIMIT; i++) {
      const res = await getPublicPlan(planRequest())
      expect(res.status).toBe(200)
    }

    const blocked = await getPublicPlan(planRequest())
    expect(blocked.status).toBe(429)
    expect(await blocked.json()).toEqual({ error: 'Too many requests. Please try again later.' })
  })

  it('GET /api/pricing answers 429 after the read limit', async () => {
    for (let i = 0; i < READ_LIMIT; i++) {
      const res = await getPublicPricing(pricingRequest())
      expect(res.status).toBe(200)
    }

    const blocked = await getPublicPricing(pricingRequest())
    expect(blocked.status).toBe(429)
    expect(await blocked.json()).toEqual({ error: 'Too many requests. Please try again later.' })
  })

  it('GET /api/plan keeps serving when the client IP is unknown', async () => {
    for (let i = 0; i < READ_LIMIT + 5; i++) {
      const res = await getPublicPlan(planRequestWithoutIp())
      expect(res.status).toBe(200)
    }

    expect(await countUnknownRows()).toBe(0)
  })

  it('GET /api/pricing keeps serving when the client IP is unknown', async () => {
    for (let i = 0; i < READ_LIMIT + 5; i++) {
      const res = await getPublicPricing(pricingRequestWithoutIp())
      expect(res.status).toBe(200)
    }

    expect(await countUnknownRows()).toBe(0)
  })
})
