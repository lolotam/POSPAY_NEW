/** @jest-environment node */
/**
 * D6 PR 2b - the admin coupon form has no tier input (spec section 5.4).
 *
 * The tiers are gone: a coupon is a code, a discount and a validity window. The
 * admin coupon routes must accept a request that still carries the old tier list
 * and the old minimum billing cycle, ignore them, and store and return a coupon
 * without any tier field.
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

  return {
    db: dbProxy,
    withTenant: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      cb(getTestDb())
    ),
    withTenantTransaction: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      getTestDb().transaction(cb as Parameters<ReturnType<typeof drizzle>['transaction']>[0])
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

jest.mock('@/lib/admin/session', () => ({
  ...jest.requireActual('@/lib/admin/session'),
  validateAdminSession: jest.fn(),
}))

jest.mock('@/lib/admin/rate-limit', () => ({
  ...jest.requireActual('@/lib/admin/rate-limit'),
  withRateLimit: jest.fn().mockResolvedValue(null),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { validateAdminSession } from '@/lib/admin/session'
import { POST as postCoupon } from '@/app/api/sys-control/coupons/route'
import { PUT as putCoupon } from '@/app/api/sys-control/coupons/[id]/route'

const mockValidateAdminSession = validateAdminSession as jest.Mock

const SUPER_ADMIN_ID = '55555555-5555-4555-8555-555555555555'
const OLD_TIER_ID = '33333333-3333-4333-8333-333333333333'

function buildJsonRequest(url: string, method: string, body: Record<string, unknown>): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('D6: the admin coupon routes have no tier input (PGlite)', () => {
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

    for (const entry of journal.entries) {
      const rawSql = fs.readFileSync(path.join(drizzleDir, `${entry.tag}.sql`), 'utf8')
      for (const piece of rawSql.split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean)) {
        await pglite.exec(piece)
      }
    }

    testDb = drizzle(drizzleClient as never, { schema })

    await testDb.insert(schema.superAdmins).values({
      id: SUPER_ADMIN_ID,
      email: 'super@example.com',
      passwordHash: 'hash',
      fullName: 'Super Admin',
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockValidateAdminSession.mockResolvedValue({
      superAdminId: SUPER_ADMIN_ID,
      email: 'super@example.com',
      fullName: 'Super Admin',
    })
    await testDb.delete(schema.couponCodes)
  })

  it('creates a coupon from a request that still carries the old tier list and cycle', async () => {
    const res = await postCoupon(
      buildJsonRequest('http://localhost/api/sys-control/coupons', 'POST', {
        code: 'D6-ADMIN-COUPON',
        discountType: 'percentage',
        discountValue: 10,
        applicableTiers: [OLD_TIER_ID],
        minBillingCycle: 'monthly',
      })
    )
    expect(res.status).toBe(201)

    const body = (await res.json()) as Record<string, unknown>
    expect(body).not.toHaveProperty('applicableTiers')
    expect(body).not.toHaveProperty('minBillingCycle')

    const stored = await testDb.query.couponCodes.findFirst({
      where: eq(schema.couponCodes.code, 'D6-ADMIN-COUPON'),
    })
    expect(stored).toBeTruthy()
    expect(stored).not.toHaveProperty('applicableTiers')
    expect(stored).not.toHaveProperty('minBillingCycle')
  })

  it('updates a coupon from a request that still carries the old tier list and cycle', async () => {
    const created = await postCoupon(
      buildJsonRequest('http://localhost/api/sys-control/coupons', 'POST', {
        code: 'D6-ADMIN-UPDATE',
        discountType: 'percentage',
        discountValue: 10,
      })
    )
    expect(created.status).toBe(201)
    const coupon = (await created.json()) as { id: string }

    const res = await putCoupon(
      buildJsonRequest(`http://localhost/api/sys-control/coupons/${coupon.id}`, 'PUT', {
        discountValue: 20,
        applicableTiers: [OLD_TIER_ID],
        minBillingCycle: 'monthly',
      }),
      { params: Promise.resolve({ id: coupon.id }) }
    )
    expect(res.status).toBe(200)

    const body = (await res.json()) as Record<string, unknown>
    expect(body).not.toHaveProperty('applicableTiers')
    expect(body).not.toHaveProperty('minBillingCycle')
    expect(body.discountValue).toBe('20.000')
  })
})
