/** @jest-environment node */

type Rows = Record<string, unknown>[]
function fakePool(answer: (sql: string) => Rows) {
  const release = jest.fn()
  const client = { query: jest.fn(async (sql: string) => ({ rows: answer(sql) })), release }
  return { connect: jest.fn(async () => client), client, release }
}

let mockTenant = fakePool(() => [])
let mockPrivileged = fakePool(() => [])
jest.mock('../pool', () => ({
  getTenantPool: () => mockTenant,
  getSharedPool: () => mockPrivileged,
}))

import { verifyDatabaseLogins } from '../login-checks'

function tenantAnswers(login: string, check: { escalates: boolean; reaches_owner: boolean }) {
  return (sql: string): Rows => (sql.includes('reaches_owner') ? [check] : [{ login }])
}

const SAFE = { escalates: false, reaches_owner: false }

describe('verifyDatabaseLogins (WSR-004)', () => {
  const ORIGINAL_ENV = process.env

  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV, NODE_ENV: 'production' }
  })

  afterAll(() => {
    process.env = ORIGINAL_ENV
  })

  it('accepts two different logins where only the privileged one bypasses RLS', async () => {
    mockTenant = fakePool(tenantAnswers('pospay_tenant', SAFE))
    mockPrivileged = fakePool(() => [{ login: 'postgres', bypasses_rls: true }])

    await expect(verifyDatabaseLogins()).resolves.toBeUndefined()
    expect(mockTenant.release).toHaveBeenCalledTimes(1)
    expect(mockPrivileged.release).toHaveBeenCalledTimes(1)
  })

  it('refuses two URLs that log in as the same role', async () => {
    mockTenant = fakePool(tenantAnswers('pospay_tenant', SAFE))
    mockPrivileged = fakePool(() => [{ login: 'pospay_tenant', bypasses_rls: true }])

    await expect(verifyDatabaseLogins()).rejects.toThrow(/both log in as "pospay_tenant"/)
  })

  it('refuses a tenant login that can become a privileged role', async () => {
    mockTenant = fakePool(tenantAnswers('pospay_tenant', { escalates: true, reaches_owner: false }))
    mockPrivileged = fakePool(() => [{ login: 'postgres', bypasses_rls: true }])

    await expect(verifyDatabaseLogins()).rejects.toThrow(/DATABASE_URL login can become/)
    expect(mockTenant.release).toHaveBeenCalledTimes(1)
  })

  it('refuses a privileged login that cannot bypass RLS', async () => {
    mockTenant = fakePool(tenantAnswers('pospay_tenant', SAFE))
    mockPrivileged = fakePool(() => [{ login: 'pospay_owner', bypasses_rls: false }])

    await expect(verifyDatabaseLogins()).rejects.toThrow(/must be a superuser or have BYPASSRLS/)
  })

  it('does not connect outside production', async () => {
    process.env = { ...ORIGINAL_ENV, NODE_ENV: 'development' }
    mockTenant = fakePool(() => [])
    mockPrivileged = fakePool(() => [])

    await verifyDatabaseLogins()

    expect(mockTenant.connect).not.toHaveBeenCalled()
    expect(mockPrivileged.connect).not.toHaveBeenCalled()
  })
})
