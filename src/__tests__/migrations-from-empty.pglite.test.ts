/** @jest-environment node */

/**
 * Limitation: PGlite runs as superuser 'postgres', so grants, ownership and RLS
 * enforcement for non-superuser logins are NOT exercised here; this only proves
 * the migrations apply from empty and pins the catalog state.
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'

// Load PGlite via Node's native Module._load outside Jest's VM sandbox,
// because PGlite's CJS bundle uses dynamic import() which Jest's VM rejects
// without --experimental-vm-modules.
const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type MigrationFailure = {
  tag: string
  statementIndex: number
  message: string
}

describe('Drizzle migrations from empty database (PGlite)', () => {
  let pglite: PGliteType
  const failures: MigrationFailure[] = []

  beforeAll(async () => {
    pglite = new PGlite()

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

      for (let statementIndex = 0; statementIndex < statements.length; statementIndex++) {
        const piece = statements[statementIndex]
        try {
          await pglite.exec(piece)
        } catch (error) {
          failures.push({
            tag: entry.tag,
            statementIndex,
            message: error instanceof Error ? error.message : String(error),
          })
        }
      }
    }
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  it('all journaled migrations apply to an empty database without errors', () => {
    expect(failures).toEqual([])
  })

  it('every tenant table has RLS enabled except the documented account-level gap', async () => {
    const res = await pglite.query<{ relname: string }>(`
      SELECT c.relname
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relkind = 'r'
        AND NOT c.relrowsecurity
        AND EXISTS (
          SELECT 1
          FROM pg_attribute a
          WHERE a.attrelid = c.oid
            AND a.attname = 'tenant_id'
            AND NOT a.attisdropped
        )
      ORDER BY 1
    `)

    const relnames = res.rows.map((row) => row.relname)

    expect(relnames).toEqual([
      // these are account/billing tables read outside tenant context (DEBUGGING_PLAN F7); a new tenant table missing RLS must fail this test.
      'account_sessions',
      'account_tenants',
      'subscriptions',
      'tenant_usage',
    ])
  })

  it('the migrating login is a member of app_user', async () => {
    // Guards migration 0073's GRANT app_user TO CURRENT_USER. Reads pg_auth_members directly:
    // pg_has_role() is always true for a superuser, and PGlite runs as one.
    const res = await pglite.query<{ member: boolean }>(`
      SELECT EXISTS (
        SELECT 1
        FROM pg_auth_members m
        JOIN pg_roles r ON r.oid = m.roleid
        JOIN pg_roles u ON u.oid = m.member
        WHERE r.rolname = 'app_user' AND u.rolname = current_user
      ) AS member
    `)

    expect(res.rows[0]?.member).toBe(true)
  })

  // Guards migration 0127 (SC3): app_user must not have SELECT on admin tables.
  it.each([
    'admin_sessions',
    'admin_audit_logs',
    'admin_rate_limits',
    'super_admins',
  ])('app_user does not have SELECT privilege on %s (guards migration 0127, SC3)', async (tableName) => {
    const res = await pglite.query<{ has_select: boolean }>(
      `SELECT has_table_privilege('app_user', $1, 'SELECT') AS has_select`,
      [tableName]
    )

    expect(res.rows[0]?.has_select).toBe(false)
  })

  // Control check for migration 0127 (SC3): app_user still retains SELECT on tenant tables.
  it('app_user still has SELECT privilege on tenant table items', async () => {
    const res = await pglite.query<{ has_select: boolean }>(
      `SELECT has_table_privilege('app_user', 'items', 'SELECT') AS has_select`
    )

    expect(res.rows[0]?.has_select).toBe(true)
  })

  // Guards migration 0137 (D6 PR 2a): app_user must not write platform plan tables.
  it.each(['SELECT', 'INSERT', 'UPDATE', 'DELETE'])(
    'app_user does not have %s privilege on plan_price_history',
    async (priv) => {
      const res = await pglite.query<{ has_priv: boolean }>(
        `SELECT has_table_privilege('app_user', 'plan_price_history', $1) AS has_priv`,
        [priv]
      )
      expect(res.rows[0]?.has_priv).toBe(false)
    }
  )

  it.each(['INSERT', 'UPDATE', 'DELETE'])(
    'app_user does not have %s privilege on subscription_plans',
    async (priv) => {
      const res = await pglite.query<{ has_priv: boolean }>(
        `SELECT has_table_privilege('app_user', 'subscription_plans', $1) AS has_priv`,
        [priv]
      )
      expect(res.rows[0]?.has_priv).toBe(false)
    }
  )

  it('app_user retains SELECT privilege on subscription_plans', async () => {
    const res = await pglite.query<{ has_select: boolean }>(
      `SELECT has_table_privilege('app_user', 'subscription_plans', 'SELECT') AS has_select`
    )
    expect(res.rows[0]?.has_select).toBe(true)
  })
})
