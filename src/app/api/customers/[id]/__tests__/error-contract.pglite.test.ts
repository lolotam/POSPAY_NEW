/** @jest-environment node */
import { createReplayPglite } from '@/lib/db/test-support/replay-pglite'

/**
 * The compatibility test of the pilot pair (station 2.6, foundation).
 *
 * The real DELETE handler of the customers route is invoked against a real
 * database, with a permitted session, for a customer that is not there. The
 * default request must still read exactly the body of the old contract, and
 * the request that opts into the new contract reads the same body plus the
 * descriptor of the outcome.
 */
jest.mock('@/lib/branches/scope', () => {
  const actual = jest.requireActual('@/lib/branches/scope')
  return { ...actual, scopeOf: jest.fn(() => actual.COMPANY_SCOPE) }
})
import fs from 'node:fs'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'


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

jest.mock('@/lib/db', () => ({
  db: new Proxy(
    {},
    {
      get(_target, prop) {
        const instance = getTestDb() as unknown as Record<string | symbol, unknown>
        const value = instance[prop]
        return typeof value === 'function' ? value.bind(instance) : value
      },
    }
  ),
  withTenant: jest.fn(
    async (
      session: { user: { tenantId: string } },
      cb: (tx: unknown) => Promise<unknown>
    ) =>
      getTestDb().transaction(async (tx) => {
        const { sql } = jest.requireActual('drizzle-orm') as typeof import('drizzle-orm')
        await tx.execute(sql`select set_config('app.tenant_id', ${session.user.tenantId}, true)`)
        await tx.execute(sql`select set_config('app.branch_ids', '*', true)`)
        await tx.execute(sql`set local role app_user`)
        return cb(tx)
      })
  ),
  withTenantTransaction: jest.fn(async (_session: unknown, cb: (tx: unknown) => Promise<unknown>) =>
    getTestDb().transaction(cb as Parameters<ReturnType<typeof drizzle>['transaction']>[0])
  ),
  withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import { DELETE as deleteCustomer } from '@/app/api/customers/[id]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-11111111111a'
const ACCOUNT_ID = '33333333-3333-4333-8333-333333333333'
const MANAGER_ID = '55555555-5555-4555-8555-55555555555a'
const MISSING_CUSTOMER_ID = '99999999-9999-4999-8999-999999999999'

function buildManagerSession() {
  return {
    user: {
      id: MANAGER_ID,
      email: 'manager@example.com',
      name: 'Manager User',
      role: 'manager',
      tenantId: TENANT_ID,
      tenantSlug: 'tenant-a',
      tenantName: 'Tenant A',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: false,
      accountId: ACCOUNT_ID,
      mode: 'company' as const,
    },
  }
}

function deleteRequest(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`http://localhost/api/customers/${MISSING_CUSTOMER_ID}`, {
    method: 'DELETE',
    headers,
  })
}

describe('the pilot pair of station 2.6: the contract of the customers route', () => {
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

    await pglite.query(
      `insert into tenants(id,name,slug,email) values($1,'Tenant A','tenant-a','tenant-a@example.com')`,
      [TENANT_ID]
    )
    await pglite.query(
      `insert into accounts(id,email,password_hash,full_name)
       values($1,'manager@example.com','fixture','Manager User')`,
      [ACCOUNT_ID]
    )
    await pglite.query(
      `insert into users(tenant_id,id,full_name,email,password_hash,role,access_mode,account_id)
       values($1,$2,'Manager User','manager@example.com','fixture','manager','company',$3)`,
      [TENANT_ID, MANAGER_ID, ACCOUNT_ID]
    )
    await pglite.query(
      `insert into account_tenants(account_id,tenant_id,role,is_active)
       values($1,$2,'manager',true)`,
      [ACCOUNT_ID, TENANT_ID]
    )

    testDb = drizzle(fakeClient as never, { schema })
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(() => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(buildManagerSession())
  })

  it('answers the default request with exactly the body of the old contract', async () => {
    const response = await deleteCustomer(deleteRequest(), {
      params: Promise.resolve({ id: MISSING_CUSTOMER_ID }),
    })

    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'Customer not found' })
  })

  it('adds the descriptor of the outcome to the request that opts into the contract', async () => {
    const response = await deleteCustomer(
      deleteRequest({ 'X-PosPay-Error-Contract': '1' }),
      { params: Promise.resolve({ id: MISSING_CUSTOMER_ID }) },
    )

    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({
      error: 'Customer not found',
      issue: { code: 'CUSTOMER_NOT_FOUND' },
    })
    expect(response.headers.get('Vary')).toBe('X-PosPay-Error-Contract')
  })

  it('answers an unsupported contract version with the body of the old contract', async () => {
    const response = await deleteCustomer(
      deleteRequest({ 'X-PosPay-Error-Contract': '2' }),
      { params: Promise.resolve({ id: MISSING_CUSTOMER_ID }) },
    )

    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'Customer not found' })
    // Both representations declare the header they vary by, so a cache
    // never serves one of them to a client that asked for the other.
    expect(response.headers.get('Vary')).toBe('X-PosPay-Error-Contract')
  })
})
