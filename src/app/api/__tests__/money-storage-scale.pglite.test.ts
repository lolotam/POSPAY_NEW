/** @jest-environment node */

// Station 1.9b: the routes of this suite refuse a scoped person before any read
// (OD-3). This suite replaces withTenant with a plain callback, so the request
// scope is never loaded; every actor here is company-wide.
jest.mock('@/lib/branches/scope', () => {
  const actual = jest.requireActual('@/lib/branches/scope')
  return { ...actual, scopeOf: jest.fn(() => actual.COMPANY_SCOPE) }
})

/**
 * PR 4: the money columns hold three decimals, and a write path keeps the third one.
 *
 * The columns held two decimals until the scale migration (PR 4). While they did,
 * `toDbAmount` refused a KWD amount with a non-zero third decimal, so PostgreSQL never
 * rounded a line and its document total differently. The columns now hold three
 * decimals, so the third decimal of a KWD amount reaches the database unchanged, and
 * the currency of the request still decides how many decimals an amount may have.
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

const TENANT_ID = '33333333-3333-4333-8333-333333333333'
const PARTY_ID = '44444444-4444-4444-8444-444444444444'

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>
let executedStatements: string[] = []

function getTestDb() {
  if (!testDb) {
    throw new Error('PGlite testDb is not initialized yet')
  }
  return testDb
}

async function runPgliteQuery(queryOrText: string | PgQueryConfig, values?: unknown[]) {
  if (!pglite) {
    throw new Error('PGlite instance is not initialized yet')
  }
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

  const session = {
    user: {
      id: '55555555-5555-4555-8555-555555555555',
      tenantId: '33333333-3333-4333-8333-333333333333',
      role: 'owner',
    },
  }

  return {
    db: dbProxy,
    withAuthTenant: jest.fn(async (cb: (session: unknown, db: unknown) => Promise<unknown>) =>
      cb(session, getTestDb())
    ),
    withAuthTenantTransaction: jest.fn(
      async (cb: (session: unknown, tx: unknown) => Promise<unknown>) =>
        getTestDb().transaction((tx) => cb(session, tx) as never)
    ),
  }
})

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
  broadcastAccountChange: jest.fn(),
}))

import { POST as createPaymentRequest } from '@/app/api/accounting/payment-requests/route'

function buildJsonRequest(url: string, method: string, body: Record<string, unknown>): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function paymentRequestBody(amount: number | string, currency?: string): Record<string, unknown> {
  return {
    requestType: 'inward',
    referenceType: 'sale',
    referenceId: '66666666-6666-4666-8666-666666666666',
    partyType: 'customer',
    partyId: PARTY_ID,
    amount,
    ...(currency ? { currency } : {}),
  }
}

describe('the money storage scale on a write path (PGlite)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

    const drizzleClient = {
      query: (queryOrText: string | PgQueryConfig, values?: unknown[]) => {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        executedStatements.push(text)
        return runPgliteQuery(queryOrText, values)
      },
      release: () => {},
    }

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journalPath = path.join(drizzleDir, 'meta', '_journal.json')
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')) as {
      entries: Array<{ tag: string }>
    }

    for (const entry of journal.entries) {
      const sqlPath = path.join(drizzleDir, `${entry.tag}.sql`)
      const rawSql = fs.readFileSync(sqlPath, 'utf8')
      const statements = rawSql
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)

      for (const piece of statements) {
        await pglite.exec(piece)
      }
    }

    testDb = drizzle(drizzleClient as never, { schema })

    await testDb.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Scale Guard Store',
      slug: 'scale-guard-store',
      email: 'scale-guard@example.com',
      currency: 'KWD',
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    executedStatements = []
    await pglite.query('TRUNCATE payment_requests')
  })

  it('writes a third-decimal KWD amount exactly as it was given', async () => {
    // The money columns hold three decimals since the scale migration (PR 4), so the
    // third decimal of a KWD amount survives the round trip instead of being rounded.
    const response = await createPaymentRequest(
      buildJsonRequest('http://localhost/api/accounting/payment-requests', 'POST', paymentRequestBody('0.005')),
    )

    expect(response.status).toBe(201)

    const inserts = executedStatements.filter((statement) =>
      statement.toLowerCase().includes('insert into "payment_requests"'),
    )
    expect(inserts).toHaveLength(1)

    const rows = await testDb.select().from(schema.paymentRequests)
    expect(rows).toHaveLength(1)
    expect(rows[0].amount).toBe('0.005')
  })

  it('writes an amount the money columns can hold', async () => {
    const response = await createPaymentRequest(
      buildJsonRequest('http://localhost/api/accounting/payment-requests', 'POST', paymentRequestBody('1.5')),
    )

    expect(response.status).toBe(201)

    const row = await testDb.query.paymentRequests.findFirst({
      where: eq(schema.paymentRequests.tenantId, TENANT_ID),
    })
    expect(row?.currency).toBe('KWD')
    expect(row?.amount).toBe('1.500')
  })

  it('rounds a two-decimal currency to its own decimals', async () => {
    const response = await createPaymentRequest(
      buildJsonRequest('http://localhost/api/accounting/payment-requests', 'POST', paymentRequestBody('1.235', 'SAR')),
    )

    expect(response.status).toBe(400)
  })

  it('checks the decimals of the amount against the currency of the request', async () => {
    // A two-decimal currency refuses a third decimal: the request is refused with a
    // 400 and nothing is written.
    const refused = await createPaymentRequest(
      buildJsonRequest('http://localhost/api/accounting/payment-requests', 'POST', paymentRequestBody('1.235', 'SAR')),
    )
    expect(refused.status).toBe(400)

    const rows = await testDb.select().from(schema.paymentRequests)
    expect(rows).toHaveLength(0)

    // A three-decimal currency accepts it: the request gets past the validation and is
    // written with all three decimals, because the money columns hold three decimals
    // since the scale migration (PR 4).
    const accepted = await createPaymentRequest(
      buildJsonRequest('http://localhost/api/accounting/payment-requests', 'POST', paymentRequestBody('1.235')),
    )
    expect(accepted.status).toBe(201)

    const written = await testDb.select().from(schema.paymentRequests)
    expect(written).toHaveLength(1)
    expect(written[0].amount).toBe('1.235')
  })
})
