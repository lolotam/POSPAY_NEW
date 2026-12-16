/** @jest-environment node */

const mockPoolInstances: Array<{ options: import('pg').PoolConfig; end: jest.Mock }> = []
jest.mock('pg', () => ({
  Pool: jest.fn().mockImplementation((options) => {
    const instance = { options, end: jest.fn() }
    mockPoolInstances.push(instance)
    return instance
  }),
}))

import { closeSharedPool, getSharedPool, getTenantPool } from '../pool'

const TENANT_URL = 'postgres://tenant@db/pospay'
const PRIVILEGED_URL = 'postgres://owner@db/pospay'

describe('database pools (WSR-004)', () => {
  const ORIGINAL_ENV = process.env

  beforeEach(async () => {
    await closeSharedPool()
    mockPoolInstances.length = 0
    process.env = { ...ORIGINAL_ENV }
    delete process.env.DATABASE_PRIVILEGED_URL
  })

  afterAll(() => {
    process.env = ORIGINAL_ENV
  })

  it('connects tenant queries with DATABASE_URL and privileged queries with DATABASE_PRIVILEGED_URL', () => {
    process.env.DATABASE_URL = TENANT_URL
    process.env.DATABASE_PRIVILEGED_URL = PRIVILEGED_URL

    getTenantPool()
    getSharedPool()

    expect(mockPoolInstances.map((p) => p.options.connectionString)).toEqual([TENANT_URL, PRIVILEGED_URL])
  })

  it('keeps the total connection count of the old single pool', () => {
    process.env.DATABASE_URL = TENANT_URL
    process.env.DATABASE_PRIVILEGED_URL = PRIVILEGED_URL

    getTenantPool()
    getSharedPool()

    expect(mockPoolInstances.reduce((sum, p) => sum + (p.options.max ?? 0), 0)).toBe(20)
  })

  it('pins both the tenant and privileged PostgreSQL sessions to UTC', () => {
    process.env.DATABASE_URL = TENANT_URL
    process.env.DATABASE_PRIVILEGED_URL = PRIVILEGED_URL

    getTenantPool()
    getSharedPool()

    expect(mockPoolInstances.map(({ options }) => options.options)).toEqual(['-c TimeZone=UTC', '-c TimeZone=UTC'])
  })

  it('refuses privileged queries in production when DATABASE_PRIVILEGED_URL is missing', () => {
    process.env = { ...process.env, NODE_ENV: 'production', DATABASE_URL: TENANT_URL }

    expect(() => getSharedPool()).toThrow(/DATABASE_PRIVILEGED_URL must be set in production/)
    expect(mockPoolInstances).toHaveLength(0)
  })

  it('refuses to run in production with one login for both pools', () => {
    process.env = { ...process.env, NODE_ENV: 'production', DATABASE_URL: TENANT_URL, DATABASE_PRIVILEGED_URL: TENANT_URL }

    expect(() => getSharedPool()).toThrow(/must be different logins/)
    expect(() => getTenantPool()).toThrow(/must be different logins/)
  })

  it('outside production shares one pool on DATABASE_URL when no privileged URL is set', () => {
    process.env.DATABASE_URL = TENANT_URL

    expect(getSharedPool()).toBe(getTenantPool())
    expect(mockPoolInstances).toHaveLength(1)
    expect(mockPoolInstances[0].options).toMatchObject({ connectionString: TENANT_URL, max: 20, options: '-c TimeZone=UTC' })
  })
})
