/** @jest-environment node */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { categories } from '../schema'

// Load PGlite via Node's native Module._load outside Jest's VM sandbox,
// because PGlite's CJS bundle uses dynamic import() which Jest's VM rejects
// without --experimental-vm-modules.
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

const fakePool = {
  connect: async () => fakeClient,
}

jest.mock('../pool', () => ({
  getSharedPool: () => fakePool,
  getTenantPool: () => fakePool,
  closeSharedPool: jest.fn(),
}))

import { withTenant, withTenantTransaction } from '../tenant-context'
import { systemTenant } from '@/lib/db/system-tenant'

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const TENANT_B = '22222222-2222-4222-8222-222222222222'

const CAT_A1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const CAT_A2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
const CAT_B1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'

describe('PostgreSQL RLS tenant isolation via withTenant / withTenantTransaction (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pglite = new PGlite()

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journalPath = path.join(drizzleDir, 'meta', '_journal.json')
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')) as {
      entries: Array<{ tag: string }>
    }

    const errors: Array<{ tag: string; statement: string; error: unknown }> = []

    await pglite.exec('BEGIN')
    for (const entry of journal.entries) {
      const sqlPath = path.join(drizzleDir, `${entry.tag}.sql`)
      const rawSql = fs.readFileSync(sqlPath, 'utf8')
      const statements = rawSql
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)

      for (const stmt of statements) {
        try {
          await pglite.exec(stmt)
        } catch (error) {
          errors.push({
            tag: entry.tag,
            statement: stmt.slice(0, 160),
            error,
          })
          break
        }
      }
      if (errors.length > 0) {
        break
      }
    }

    if (errors.length > 0) {
      await pglite.exec('ROLLBACK')
      const details = errors
        .map(
          (e) =>
            `[${e.tag}] ${e.error instanceof Error ? e.error.message : String(e.error)}\n  SQL: ${e.statement}`
        )
        .join('\n')
      throw new Error(`Migration replay failed:\n${details}`)
    }
    await pglite.exec('COMMIT')

    // Seed two tenants and 3 categories (2 for A, 1 for B) as superuser
    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email) VALUES ($1, $2, $3, $4), ($5, $6, $7, $8)`,
      [
        TENANT_A,
        'Tenant Alpha',
        'tenant-alpha',
        'alpha@example.com',
        TENANT_B,
        'Tenant Beta',
        'tenant-beta',
        'beta@example.com',
      ]
    )

    await pglite.query(
      `INSERT INTO categories (id, tenant_id, name) VALUES ($1, $2, $3), ($4, $5, $6), ($7, $8, $9)`,
      [
        CAT_A1,
        TENANT_A,
        'Alpha Brakes',
        CAT_A2,
        TENANT_A,
        'Alpha Filters',
        CAT_B1,
        TENANT_B,
        'Beta Tires',
      ]
    )
  }, 120000)

  beforeEach(() => {
    process.env.DATABASE_APP_ROLE = 'app_user'
  })

  afterAll(async () => {
    if (originalAppRole === undefined) {
      delete process.env.DATABASE_APP_ROLE
    } else {
      process.env.DATABASE_APP_ROLE = originalAppRole
    }
    await pglite.close()
  })

  it('control: plain superuser query without withTenant sees all 3 seeded rows', async () => {
    const res = await pglite.query<{ id: string; tenant_id: string; name: string }>(
      'SELECT id, tenant_id, name FROM categories ORDER BY name'
    )
    expect(res.rows).toHaveLength(3)
    expect(res.rows.map((r) => r.id).sort()).toEqual([CAT_A1, CAT_A2, CAT_B1].sort())
  })

  it('withTenant(A) returns only Tenant A rows and no Tenant B rows', async () => {
    const rows = await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (db) => {
      return db.select().from(categories)
    })

    expect(rows).toHaveLength(2)
    expect(rows.map((r) => r.id).sort()).toEqual([CAT_A1, CAT_A2].sort())
    expect(rows.every((r) => r.tenantId === TENANT_A)).toBe(true)
  })

  it('withTenant(B) returns only Tenant B row', async () => {
    const rows = await withTenant(systemTenant(TENANT_B, 'the test fixture'), async (db) => {
      return db.select().from(categories)
    })

    expect(rows).toHaveLength(1)
    expect(rows[0].id).toBe(CAT_B1)
    expect(rows[0].tenantId).toBe(TENANT_B)
    expect(rows[0].name).toBe('Beta Tires')
  })

  it('withTenant(A) rejects inserting a row with tenant_id = B due to RLS WITH CHECK', async () => {
    let caughtError: unknown
    try {
      await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (db) => {
        await db.insert(categories).values({
          id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
          tenantId: TENANT_B,
          name: 'Cross-Tenant Injection',
        })
      })
    } catch (err) {
      caughtError = err
    }

    expect(caughtError).toBeDefined()
    const err = caughtError as {
      code?: string
      message?: string
      cause?: { code?: string; message?: string }
    }
    const pgCode = err.code ?? err.cause?.code
    const pgMessage = err.cause?.message ?? err.message ?? ''
    expect(pgCode).toBe('42501')
    expect(pgMessage).toMatch(/row-level security/i)
  })

  it('withTenant(A) UPDATE and DELETE targeting B row by id affect 0 rows and leave B unchanged', async () => {
    const result = await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (db) => {
      const updated = await db
        .update(categories)
        .set({ name: 'Hijacked Name' })
        .where(eq(categories.id, CAT_B1))
        .returning()

      const deleted = await db
        .delete(categories)
        .where(eq(categories.id, CAT_B1))
        .returning()

      return { updated, deleted }
    })

    expect(result.updated).toEqual([])
    expect(result.deleted).toEqual([])

    const check = await pglite.query<{ id: string; name: string }>(
      'SELECT id, name FROM categories WHERE id = $1',
      [CAT_B1]
    )
    expect(check.rows).toEqual([{ id: CAT_B1, name: 'Beta Tires' }])
  })

  it('after withTenant(A) resolves, session reverts to postgres and app.tenant_id is cleared', async () => {
    await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (db) => {
      await db.select().from(categories)
    })

    const sessionRes = await pglite.query<{
      current_user: string
      tenant_setting: string | null
    }>(
      `SELECT current_user, current_setting('app.tenant_id', true) AS tenant_setting`
    )

    expect(sessionRes.rows[0].current_user).toBe('postgres')
    expect(sessionRes.rows[0].tenant_setting ?? '').toBe('')
  })

  it('withTenantTransaction(A) rolls back inserted A row when callback throws', async () => {
    const tempId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9'

    await expect(
      withTenantTransaction(systemTenant(TENANT_A, 'the test fixture'), async (db) => {
        await db.insert(categories).values({
          id: tempId,
          tenantId: TENANT_A,
          name: 'Rolled Back Category',
        })
        throw new Error('forced rollback')
      })
    ).rejects.toThrow('forced rollback')

    const check = await pglite.query<{ id: string }>(
      'SELECT id FROM categories WHERE id = $1',
      [tempId]
    )
    expect(check.rows).toEqual([])
  })

  it('dev fallback: withTenant without DATABASE_APP_ROLE in non-production runs as postgres and sees all rows', async () => {
    const prevRole = process.env.DATABASE_APP_ROLE
    delete process.env.DATABASE_APP_ROLE

    try {
      const rows = await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (db) => {
        return db.select().from(categories)
      })
      expect(rows).toHaveLength(3)
    } finally {
      if (prevRole !== undefined) {
        process.env.DATABASE_APP_ROLE = prevRole
      }
    }
  })
})
