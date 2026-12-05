/** @jest-environment node */
process.env.TZ = 'UTC'

import { createHash } from 'node:crypto'
import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'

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
let currentHeaders = new Headers()

const fakeClient = {
  async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
    const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
    const params =
      values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
    const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

    const res = await pglite.query(text, params, {
      ...(rowMode === 'array' ? { rowMode: 'array' } : {}),
      parsers: {
        1114: (val: string) => new Date(val.replace(' ', 'T') + 'Z'),
      },
    })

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
  headers: jest.fn(async () => currentHeaders),
  cookies: jest.fn(async () => ({
    get: () => undefined,
    set: () => undefined,
    delete: () => undefined,
  })),
}))

import { POST as loginPost } from '@/app/api/sys-control/auth/login/route'

const SUPER_ADMIN_ID = '44444444-4444-4444-8444-444444444444'

function makeLoginRequest(forwardedFor: string) {
  currentHeaders = new Headers({
    'x-forwarded-for': forwardedFor,
    'content-type': 'application/json',
  })

  return new NextRequest('http://localhost/api/sys-control/auth/login', {
    method: 'POST',
    headers: currentHeaders,
    body: JSON.stringify({
      email: 'root@platform.test',
      password: 'wrong-password-attempt',
    }),
  })
}

describe('POST /api/sys-control/auth/login rate limiting (PGlite)', () => {
  const originalHops = process.env.TRUSTED_PROXY_HOPS

  beforeAll(async () => {
    pglite = new PGlite()

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journalPath = path.join(drizzleDir, 'meta', '_journal.json')
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')) as {
      entries: Array<{ tag: string }>
    }

    await pglite.exec('BEGIN')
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
    await pglite.exec('COMMIT')

    await pglite.query(
      `INSERT INTO super_admins (id, email, password_hash, full_name)
       VALUES ($1, 'root@platform.test', '$2b$10$placeholderhashforseedonly0000000000000000000000', 'Platform Root')`,
      [SUPER_ADMIN_ID]
    )
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    delete process.env.TRUSTED_PROXY_HOPS
    currentHeaders = new Headers()
    await pglite.query('DELETE FROM admin_rate_limits')
    await pglite.query(
      'UPDATE super_admins SET failed_login_attempts = 0, locked_until = NULL WHERE id = $1',
      [SUPER_ADMIN_ID]
    )
  })

  afterEach(() => {
    if (originalHops === undefined) {
      delete process.env.TRUSTED_PROXY_HOPS
    } else {
      process.env.TRUSTED_PROXY_HOPS = originalHops
    }
  })

  it('blocks the 6th login attempt from the same rightmost XFF IP even when leftmost XFF entries vary', async () => {
    for (let i = 1; i <= 5; i++) {
      const res = await loginPost(makeLoginRequest(`198.51.100.${i}, 203.0.113.50`))
      expect(res.status).toBe(401)
    }

    const sixth = await loginPost(makeLoginRequest('198.51.100.99, 203.0.113.50'))
    expect(sixth.status).toBe(429)

    const rows = await pglite.query<{ bucket_key: string; request_count: number }>(
      `SELECT bucket_key, request_count
       FROM admin_rate_limits
       WHERE endpoint = '/api/sys-control/auth/login'
       ORDER BY bucket_key`
    )
    const emailHash = createHash('sha256').update('root@platform.test').digest('hex')
    // The per email+IP bucket counts the blocked 6th attempt; the per email bucket (checked after
    // it) never sees that attempt, so it stays at 5
    expect(rows.rows).toEqual([
      { bucket_key: `login-email:${emailHash}`, request_count: 5 },
      { bucket_key: `login:${emailHash}:203.0.113.50`, request_count: 6 },
    ])
  })

  it('does not block a different rightmost XFF IP after the first client bucket is exhausted', async () => {
    for (let i = 1; i <= 5; i++) {
      const res = await loginPost(makeLoginRequest(`198.51.100.${i}, 203.0.113.50`))
      expect(res.status).toBe(401)
    }

    const blocked = await loginPost(makeLoginRequest('198.51.100.88, 203.0.113.50'))
    expect(blocked.status).toBe(429)

    const otherClient = await loginPost(makeLoginRequest('198.51.100.1, 198.51.100.77'))
    expect(otherClient.status).toBe(401)
  })
})
