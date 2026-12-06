/** @jest-environment node */
process.env.TZ = 'UTC'

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'

// PGlite's CJS bundle uses dynamic import(), which Jest's VM rejects without
// --experimental-vm-modules, so it is loaded through Node's own loader.
const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type PgQueryConfig = { text: string; values?: unknown[]; rowMode?: 'array' }

let pglite: PGliteType

const fakeClient = {
  async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
    const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
    const rawParams =
      values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
    const params = rawParams.map((p) =>
      Object.prototype.toString.call(p) === '[object Date]' ? (p as Date).toISOString() : p
    )
    const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

    const res = await pglite.query(text, params, rowMode === 'array' ? { rowMode: 'array' } : undefined)

    return {
      rows: res.rows,
      rowCount: res.affectedRows ?? res.rows.length,
      fields: res.fields,
      command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
    }
  },
  release: () => {},
}

const fakePool = {
  connect: async () => fakeClient,
  query: (queryOrText: string | PgQueryConfig, values?: unknown[]) =>
    fakeClient.query(queryOrText, values),
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => fakePool,
  getTenantPool: () => fakePool,
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  auth: jest.fn(),
  authWithCompany: jest.fn(),
}))

jest.mock('next/headers', () => ({
  headers: async () =>
    new Headers({
      'x-forwarded-for': '203.0.113.10',
      'user-agent': 'jest-sys-control-read-limit',
    }),
  cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }),
}))

jest.mock('@/lib/admin/session', () => ({
  ...jest.requireActual('@/lib/admin/session'),
  validateAdminSession: jest.fn(),
}))

import { validateAdminSession } from '@/lib/admin/session'
import { GET as getCoupons, POST as postCoupon } from '@/app/api/sys-control/coupons/route'
import { GET as getSysPlan, PUT as putSysPlan } from '@/app/api/sys-control/plan/route'

const mockValidateAdminSession = validateAdminSession as jest.Mock

const SUPER_ADMIN_ID = '44444444-4444-4444-8444-444444444444'
const READ_LIMIT = 60
// The write quota is 10 per minute, so more than 10 reads must not use it up.
const READS_BEFORE_WRITE = 15

function session() {
  return {
    id: 'session-1',
    superAdminId: SUPER_ADMIN_ID,
    sessionToken: 'token',
    lastActivityAt: new Date(),
    expiresAt: new Date(Date.now() + 60_000),
  }
}

async function rateLimitRows(endpoint: string): Promise<Array<{ bucket_key: string; request_count: number }>> {
  const res = await pglite.query<{ bucket_key: string; request_count: number }>(
    'SELECT bucket_key, request_count FROM admin_rate_limits WHERE endpoint = $1 ORDER BY bucket_key',
    [endpoint]
  )
  return res.rows
}

async function currentPlanVersion(): Promise<number> {
  const res = await pglite.query<{ version: number }>(
    "SELECT version FROM subscription_plans WHERE code = 'standard'"
  )
  return Number(res.rows[0].version)
}

function jsonRequest(url: string, method: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('admin GET endpoints are rate limited per admin (PGlite)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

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

    await pglite.query(
      `INSERT INTO super_admins (id, email, password_hash, full_name)
       VALUES ($1, 'root@platform.test', '$2b$10$placeholderhashforseedonly0000000000000000000000', 'Platform Root')`,
      [SUPER_ADMIN_ID]
    )
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockValidateAdminSession.mockResolvedValue(session())
    await pglite.query('DELETE FROM admin_rate_limits')
    await pglite.query('DELETE FROM plan_price_history')
    await pglite.query(
      "UPDATE subscription_plans SET price_yearly = '50.000', file_storage_cap_bytes = 5368709120, version = 1, updated_by = NULL WHERE code = 'standard'"
    )
  })

  it.each([
    {
      label: 'GET /api/sys-control/coupons',
      read: getCoupons,
      readEndpoint: '/api/sys-control/coupons:read',
    },
    {
      label: 'GET /api/sys-control/plan',
      read: getSysPlan,
      readEndpoint: '/api/sys-control/plan:read',
    },
  ])('$label answers 429 after the read limit', async ({ read, readEndpoint }) => {
    for (let i = 0; i < READ_LIMIT; i++) {
      const res = await read()
      expect(res.status).toBe(200)
    }

    const blocked = await read()
    expect(blocked.status).toBe(429)
    expect(await rateLimitRows(readEndpoint)).toHaveLength(1)
  })

  it.each([
    {
      label: 'GET /api/sys-control/coupons',
      read: getCoupons,
      readEndpoint: '/api/sys-control/coupons:read',
      writeEndpoint: '/api/sys-control/coupons',
    },
    {
      label: 'GET /api/sys-control/plan',
      read: getSysPlan,
      readEndpoint: '/api/sys-control/plan:read',
      writeEndpoint: '/api/sys-control/plan',
    },
  ])(
    '$label answers 401 without a session and writes no rate limit row',
    async ({ read, readEndpoint, writeEndpoint }) => {
      mockValidateAdminSession.mockResolvedValue(null)

      for (let i = 0; i < 5; i++) {
        const res = await read()
        expect(res.status).toBe(401)
      }

      expect(await rateLimitRows(readEndpoint)).toHaveLength(0)
      expect(await rateLimitRows(writeEndpoint)).toHaveLength(0)
    }
  )

  it('reads on coupons do not use up the write quota of the coupons route', async () => {
    for (let i = 0; i < READS_BEFORE_WRITE; i++) {
      const res = await getCoupons()
      expect(res.status).toBe(200)
    }

    const created = await postCoupon(
      jsonRequest('http://localhost/api/sys-control/coupons', 'POST', {
        code: `READ-QUOTA-${Date.now()}`,
        discountType: 'percentage',
        discountValue: 10,
      })
    )

    expect(created.status).not.toBe(429)
    expect(created.status).toBe(201)
  })

  it('reads on the plan do not use up the write quota of the plan route', async () => {
    for (let i = 0; i < READS_BEFORE_WRITE; i++) {
      const res = await getSysPlan()
      expect(res.status).toBe(200)
    }

    const updated = await putSysPlan(
      jsonRequest('http://localhost/api/sys-control/plan', 'PUT', {
        priceYearly: '55.000',
        expectedVersion: await currentPlanVersion(),
      })
    )

    expect(updated.status).not.toBe(429)
    expect(updated.status).toBe(200)
  })
})
