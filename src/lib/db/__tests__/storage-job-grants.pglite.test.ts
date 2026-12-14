/** @jest-environment node */

/**
 * Station 4.13, P2-1: the grants of the functions of the storage.
 *
 * Two functions of the platform are named here:
 *
 *   - update_tenant_storage(uuid) is called by the storage job of the platform
 *     for every company. Migration 0138 revoked EXECUTE on it from PUBLIC and
 *     from app_user, and the role that runs the migrations OWNS the function:
 *     the owner of a function keeps its own EXECUTE, so no grant that names a
 *     login role is needed, and none is written.
 *   - public.tenant_storage_lock_key(uuid) derives the key of the advisory
 *     lock of a company. The application calls it, so app_user needs EXECUTE
 *     on it, and PUBLIC needs none: PostgreSQL gives EXECUTE on a new
 *     function to PUBLIC, so the station revokes it.
 *
 * The suite reads the ACL of the functions from the catalog of the database:
 * the grants are proven by the database itself and not by the text of the
 * migration.
 */

import fs from 'node:fs'
import path from 'node:path'

import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'

const MIGRATION = '0165_salon_staff_documents.sql'

interface FunctionAcl {
  name: string
  app_exec: boolean
  public_exec: boolean
}

describe('the grants of the functions of the storage (station 4.13, P2-1)', () => {
  it('names no login role in the migration of the station', () => {
    const migration = fs.readFileSync(path.join(process.cwd(), 'drizzle', MIGRATION), 'utf8')

    // A migration never names a login role: the role that runs the migrations
    // owns the functions, and the owner keeps its own EXECUTE.
    expect(migration).not.toMatch(/GRANT[^;]*\bTO\s+CURRENT_USER\b/i)
    expect(migration).not.toMatch(/GRANT[^;]*\bTO\s+(postgres|pospay_[a-z_]+)\b/i)

    // The REVOKE of the platform stays: neither PUBLIC nor app_user may run
    // the function of the job.
    expect(migration).toMatch(
      /REVOKE EXECUTE ON FUNCTION public\.update_tenant_storage\(uuid\) FROM PUBLIC, app_user;/,
    )

    // The helper of the key of the lock is the ONE function the application
    // may call, and PUBLIC may not.
    expect(migration).toMatch(
      /REVOKE EXECUTE ON FUNCTION public\.tenant_storage_lock_key\(uuid\) FROM PUBLIC;/,
    )
    expect(migration).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.tenant_storage_lock_key\(uuid\) TO app_user;/,
    )
  })

  it('leaves PUBLIC and app_user without EXECUTE on the function of the job', async () => {
    const pglite = await createMigratedPglite()
    try {
      const rows = await pglite.query<FunctionAcl>(
        `SELECT p.proname AS name,
                has_function_privilege('app_user', p.oid, 'EXECUTE') AS app_exec,
                EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                        WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS public_exec
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public'
            AND p.proname IN ('update_tenant_storage', 'update_all_tenant_storage')
          ORDER BY 1`,
      )

      expect(rows.rows.length).toBe(2)
      for (const row of rows.rows) {
        expect(row.app_exec).toBe(false)
        expect(row.public_exec).toBe(false)
      }
    } finally {
      await pglite.close()
    }
  }, 300_000)

  it('gives app_user the helper of the key of the lock, and PUBLIC nothing', async () => {
    const pglite = await createMigratedPglite()
    try {
      const rows = await pglite.query<FunctionAcl>(
        `SELECT p.proname AS name,
                has_function_privilege('app_user', p.oid, 'EXECUTE') AS app_exec,
                EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                        WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS public_exec
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public'
            AND p.proname = 'tenant_storage_lock_key'`,
      )

      expect(rows.rows.length).toBe(1)
      expect(rows.rows[0].app_exec).toBe(true)
      expect(rows.rows[0].public_exec).toBe(false)
    } finally {
      await pglite.close()
    }
  }, 300_000)
})
