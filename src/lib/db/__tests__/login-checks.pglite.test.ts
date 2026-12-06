/** @jest-environment node */
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '../test-support/replay-migrations'

// The privileged check runs real SQL, so the row it reads is the row the database reports.
// A mocked row cannot catch a missing column, which is exactly what this test is for.

let pglite: PGliteType
let mockTenantPool: ReturnType<typeof pgliteAsPool>
let mockPrivilegedPool: ReturnType<typeof pgliteAsPool>

jest.mock('../pool', () => ({
  getTenantPool: () => mockTenantPool,
  getSharedPool: () => mockPrivilegedPool,
}))

import { PRIVILEGED_LOGIN_CHECK, verifyDatabaseLogins } from '../login-checks'

const ORIGINAL_ENV = process.env

describe('PRIVILEGED_LOGIN_CHECK against a real database (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    // The tenant pool connects as the unprivileged login, the way the tenant pool connects in
    // production. The session user is the one the checks look at.
    mockTenantPool = pgliteAsPool(pglite, async () => {
      await pglite.exec('SET SESSION AUTHORIZATION pospay_tenant')
    })

    // The privileged pool keeps the login but runs under another role. That is the case the
    // check has to catch.
    mockPrivilegedPool = pgliteAsPool(pglite, async () => {
      await pglite.exec('SET SESSION AUTHORIZATION postgres')
      await pglite.exec('SET ROLE app_user')
    })
  }, 120000)

  afterAll(async () => {
    process.env = ORIGINAL_ENV
    if (pglite) {
      await pglite.exec('RESET ROLE').catch(() => undefined)
      await pglite.exec('SET SESSION AUTHORIZATION postgres').catch(() => undefined)
      await pglite.close()
    }
  })

  it('reads the login, the current role, the RLS bypass and the storage job right from the database', async () => {
    const res = await pglite.query<{
      login: string
      current_role: string
      bypasses_rls: boolean
      can_run_storage_job: boolean
    }>(PRIVILEGED_LOGIN_CHECK)

    expect(res.rows).toHaveLength(1)
    const row = res.rows[0]
    expect(Object.keys(row).sort()).toEqual([
      'bypasses_rls',
      'can_run_storage_job',
      'current_role',
      'login',
    ])
    expect(row.login).toBe('postgres')
    expect(row.current_role).toBe('postgres')
    expect(row.bypasses_rls).toBe(true)
    expect(row.can_run_storage_job).toBe(true)
  })

  it('reports the role the connection runs as, so a role change shows up', async () => {
    await pglite.exec('SET ROLE app_user')
    try {
      const res = await pglite.query<{ login: string; current_role: string }>(PRIVILEGED_LOGIN_CHECK)
      const row = res.rows[0]

      expect(row.login).toBe('postgres')
      expect(row.current_role).toBe('app_user')
      expect(row.current_role).not.toBe(row.login)
    } finally {
      await pglite.exec('RESET ROLE')
    }
  })

  it('makes verifyDatabaseLogins refuse a privileged connection that runs as another role', async () => {
    process.env = { ...ORIGINAL_ENV, NODE_ENV: 'production', DATABASE_APP_ROLE: 'app_user' }

    await expect(verifyDatabaseLogins()).rejects.toThrow(
      /DATABASE_PRIVILEGED_URL connection runs as role app_user, not its login postgres; remove the role setting/
    )
  })
})
