/** @jest-environment node */
process.env.TZ = 'UTC'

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

const fakeClient = {
  async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
    const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
    const rawParams =
      values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
    const params = rawParams.map((p) =>
      Object.prototype.toString.call(p) === '[object Date]' ? (p as Date).toISOString() : p
    )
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

import { POST as checkEmailPost } from '@/app/api/register/check-email/route'

function makeCheckEmailRequest(forwardedFor: string) {
  return new NextRequest('http://localhost/api/register/check-email', {
    method: 'POST',
    headers: {
      'x-forwarded-for': forwardedFor,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ email: 'candidate@example.com' }),
  })
}

describe('POST /api/register/check-email DB-backed rate limiting (PGlite)', () => {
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
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    delete process.env.TRUSTED_PROXY_HOPS
    await pglite.query('DELETE FROM rate_limit_attempts')
  })

  afterEach(() => {
    if (originalHops === undefined) {
      delete process.env.TRUSTED_PROXY_HOPS
    } else {
      process.env.TRUSTED_PROXY_HOPS = originalHops
    }
  })

  it('persists check_email rate limit in rate_limit_attempts across module resets', async () => {
    for (let i = 1; i <= 10; i++) {
      const res = await checkEmailPost(makeCheckEmailRequest(`198.51.100.${i}, 203.0.113.60`))
      expect(res.status).toBe(200)
    }

    const eleventh = await checkEmailPost(makeCheckEmailRequest('198.51.100.99, 203.0.113.60'))
    expect(eleventh.status).toBe(429)

    const dbRows = await pglite.query<{ key: string; category: string; attempts: number }>(
      `SELECT key, category, attempts
       FROM rate_limit_attempts
       WHERE category = 'check_email'`
    )
    expect(dbRows.rows).toHaveLength(1)
    expect(dbRows.rows[0]).toMatchObject({
      key: '203.0.113.60',
      category: 'check_email',
      attempts: 10,
    })

    jest.resetModules()
    const { POST: reloadedCheckEmailPost } = await import('@/app/api/register/check-email/route')

    const afterRestart = await reloadedCheckEmailPost(
      makeCheckEmailRequest('198.51.100.123, 203.0.113.60')
    )
    expect(afterRestart.status).toBe(429)
  })
})
