/** @jest-environment node */

type Rows = Record<string, unknown>[]
function fakePool(answer: (sql: string) => Rows) {
  const release = jest.fn()
  const sqls: string[] = []
  const client = {
    query: jest.fn(async (sql: string) => {
      sqls.push(sql)
      return { rows: answer(sql) }
    }),
    release,
  }
  return { connect: jest.fn(async () => client), client, release, sqls }
}

let mockTenant = fakePool(() => [])
let mockPrivileged = fakePool(() => [])
jest.mock('../pool', () => ({
  getTenantPool: () => mockTenant,
  getSharedPool: () => mockPrivileged,
}))

import {
  enableStorageRecount,
  isStorageRecountDisabled,
  verifyDatabaseLogins,
} from '../login-checks'
function tenantAnswers(login: string, check: { escalates: boolean; reaches_owner: boolean }) {
  return (sql: string): Rows => {
    if (sql.includes('reaches_owner')) return [check]
    if (sql.includes('session_user')) return [{ login }]
    return []
  }
}

function privilegedAnswers(login: string, bypasses_rls = true, can_run_storage_job = true, current_role = login) {
  return (): Rows => [{ login, current_role, bypasses_rls, can_run_storage_job }]
}

const SAFE = { escalates: false, reaches_owner: false }

describe('verifyDatabaseLogins (WSR-004)', () => {
  const ORIGINAL_ENV = process.env

  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV, NODE_ENV: 'production', DATABASE_APP_ROLE: 'app_user' }
  })

  afterAll(() => {
    process.env = ORIGINAL_ENV
  })

  it('accepts two different logins where only the privileged one bypasses RLS', async () => {
    mockTenant = fakePool(tenantAnswers('pospay_tenant', SAFE))
    mockPrivileged = fakePool(privilegedAnswers('postgres'))

    await expect(verifyDatabaseLogins()).resolves.toBeUndefined()
    expect(mockTenant.release).toHaveBeenCalledTimes(1)
    expect(mockPrivileged.release).toHaveBeenCalledTimes(1)
  })

  it('runs the tenant transaction setup on the tenant client and rolls it back', async () => {
    mockTenant = fakePool(tenantAnswers('pospay_tenant', SAFE))
    mockPrivileged = fakePool(privilegedAnswers('postgres'))

    await verifyDatabaseLogins()

    const sqls = mockTenant.sqls
    expect(sqls[0].trim().toUpperCase()).toBe('BEGIN')
    expect(sqls[1]).toContain("set_config('app.tenant_id'")
    // K2: the branch scope of the transaction is set next to the tenant scope.
    expect(sqls[2]).toContain("set_config('app.branch_ids'")
    expect(sqls[3]).toBe('SET LOCAL ROLE app_user')
    expect(sqls[4]).toContain('session_user')
    expect(sqls[sqls.length - 1].trim().toUpperCase()).toBe('ROLLBACK')
    expect(sqls.filter((sql) => sql.trim().toUpperCase() === 'ROLLBACK')).toHaveLength(1)
  })

  it('refuses to start in production without DATABASE_APP_ROLE', async () => {
    mockTenant = fakePool(tenantAnswers('pospay_tenant', SAFE))
    mockPrivileged = fakePool(privilegedAnswers('postgres'))
    delete process.env.DATABASE_APP_ROLE

    await expect(verifyDatabaseLogins()).rejects.toThrow(/DATABASE_APP_ROLE must be set in production/)
    expect(mockPrivileged.connect).not.toHaveBeenCalled()
  })

  it('keeps the application running and disables the recount when the privileged login cannot run update_tenant_storage(uuid)', async () => {
    // Station 4.13, P2-1 (decision of the platform lead, 2026-12-14): the
    // storage job calls update_tenant_storage(uuid) for every company, and
    // 0138 revoked EXECUTE on that function from PUBLIC and app_user. The
    // probe of the startup check asks for the function the job really calls,
    // and a missing EXECUTE does NOT stop the application: the error is
    // written down with the command that fixes it, the recount of the
    // storage is disabled, and the application keeps running.
    mockTenant = fakePool(tenantAnswers('pospay_tenant', SAFE))
    mockPrivileged = fakePool(privilegedAnswers('postgres', true, false))

    const errors: string[] = []
    const spy = jest.spyOn(console, 'error').mockImplementation((message: unknown) => {
      errors.push(String(message))
    })

    try {
      await expect(verifyDatabaseLogins()).resolves.toBeUndefined()

      expect(isStorageRecountDisabled()).toBe(true)
      expect(errors.join('\n')).toMatch(/cannot run update_tenant_storage/)
      expect(errors.join('\n')).toMatch(
        /GRANT EXECUTE ON FUNCTION public\.update_tenant_storage\(uuid\)/,
      )
    } finally {
      spy.mockRestore()
      enableStorageRecount()
    }
  })

  it('refuses two URLs that log in as the same role', async () => {
    mockTenant = fakePool(tenantAnswers('pospay_tenant', SAFE))
    mockPrivileged = fakePool(privilegedAnswers('pospay_tenant'))

    await expect(verifyDatabaseLogins()).rejects.toThrow(/both log in as "pospay_tenant"/)
  })

  it('refuses a tenant login that can become a privileged role', async () => {
    mockTenant = fakePool(tenantAnswers('pospay_tenant', { escalates: true, reaches_owner: false }))
    mockPrivileged = fakePool(privilegedAnswers('postgres'))

    await expect(verifyDatabaseLogins()).rejects.toThrow(/DATABASE_URL login can become/)
    expect(mockTenant.release).toHaveBeenCalledTimes(1)
  })

  it('refuses a privileged connection that runs as another role', async () => {
    mockTenant = fakePool(tenantAnswers('pospay_tenant', SAFE))
    mockPrivileged = fakePool(privilegedAnswers('postgres', true, true, 'app_user'))

    await expect(verifyDatabaseLogins()).rejects.toThrow(
      /DATABASE_PRIVILEGED_URL connection runs as role app_user, not its login postgres; remove the role setting/
    )
  })

  it('refuses a privileged login that cannot bypass RLS', async () => {
    mockTenant = fakePool(tenantAnswers('pospay_tenant', SAFE))
    mockPrivileged = fakePool(privilegedAnswers('pospay_owner', false))

    await expect(verifyDatabaseLogins()).rejects.toThrow(/must be a superuser or have BYPASSRLS/)
  })

  it('does not connect outside production', async () => {
    process.env = { ...ORIGINAL_ENV, NODE_ENV: 'development', DATABASE_APP_ROLE: 'app_user' }
    mockTenant = fakePool(() => [])
    mockPrivileged = fakePool(() => [])

    await verifyDatabaseLogins()

    expect(mockTenant.connect).not.toHaveBeenCalled()
    expect(mockPrivileged.connect).not.toHaveBeenCalled()
  })
})
