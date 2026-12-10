/** @jest-environment node */

/**
 * GET /api/users/directory: the staff directory of the company.
 *
 * The directory answers the id, the name and the role of the ACTIVE staff
 * users of the tenant of the session, and nothing else: no email, no phone, no
 * last login. Any signed-in staff user may read it; a session without a staff
 * user of the company gets a 401; the users of another company never appear.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[]
  ) => Promise<unknown>
}

function getTestPool() {
  if (!testPool) throw new Error('PGlite testPool is not initialized yet')
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
  logInfo: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { GET as staffDirectory } from '@/app/api/users/directory/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const TENANT_B = '22222222-2222-4222-8222-222222222222'

const OWNER_A = '33333333-3333-4333-8333-333333333331'
const MANAGER_A = '33333333-3333-4333-8333-333333333332'
const CASHIER_A = '33333333-3333-4333-8333-333333333333'
const TECH_A = '33333333-3333-4333-8333-333333333334'
const TECH_INACTIVE_A = '33333333-3333-4333-8333-333333333335'
const OWNER_B = '44444444-4444-4444-8444-444444444441'
const TECH_B = '44444444-4444-4444-8444-444444444442'

/** A person of the company who is not in the `users` table of this tenant. */
const UNKNOWN_PERSON = '99999999-9999-4999-8999-999999999999'

const ACTIVE_IDS_A = [OWNER_A, MANAGER_A, CASHIER_A, TECH_A]

function actAs(tenantId: string, userId: string, role: string) {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${role}@directory.test`,
      name: `User ${role}`,
      role,
      tenantId,
      tenantSlug: tenantId === TENANT_A ? 'directory-a' : 'directory-b',
      tenantName: 'Directory Co',
      businessType: 'auto_service',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }))
}

function getReq(url: string): NextRequest {
  return new NextRequest(url, { method: 'GET' })
}

interface DirectoryRow {
  id: string
  name: string
  role: string
}

describe('GET /api/users/directory: the staff directory carries no personal data (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    testPool = {
      ...basePool,
      async query(queryOrText, values) {
        const client = await basePool.connect()
        try {
          return await client.query(queryOrText, values)
        } finally {
          client.release()
        }
      },
    }
    __resetAppRoleCheckForTests()

    const lastLogin = new Date('2026-12-01T08:00:00Z')

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values([
        { id: TENANT_A, name: 'Directory A', slug: 'directory-a', email: 'owner@directory-a.test', businessType: 'auto_service' },
        { id: TENANT_B, name: 'Directory B', slug: 'directory-b', email: 'owner@directory-b.test', businessType: 'auto_service' },
      ])
      await tx.insert(schema.users).values([
        { id: OWNER_A, tenantId: TENANT_A, email: 'owner@directory-a.test', passwordHash: 'hash', fullName: 'Owner A', role: 'owner', accessMode: 'company', isActive: true, lastLoginAt: lastLogin },
        { id: MANAGER_A, tenantId: TENANT_A, email: 'manager@directory-a.test', passwordHash: 'hash', fullName: 'Manager A', role: 'manager', accessMode: 'company', isActive: true, lastLoginAt: lastLogin },
        { id: CASHIER_A, tenantId: TENANT_A, email: 'cashier@directory-a.test', passwordHash: 'hash', fullName: 'Cashier A', role: 'cashier', accessMode: 'company', isActive: true, lastLoginAt: lastLogin },
        { id: TECH_A, tenantId: TENANT_A, email: 'technician@directory-a.test', passwordHash: 'hash', fullName: 'Technician A', role: 'technician', accessMode: 'company', isActive: true, lastLoginAt: lastLogin },
        { id: TECH_INACTIVE_A, tenantId: TENANT_A, email: 'former@directory-a.test', passwordHash: 'hash', fullName: 'Former Technician', role: 'technician', accessMode: 'company', isActive: false, lastLoginAt: lastLogin },
        { id: OWNER_B, tenantId: TENANT_B, email: 'owner@directory-b.test', passwordHash: 'hash', fullName: 'Owner B', role: 'owner', accessMode: 'company', isActive: true, lastLoginAt: lastLogin },
        { id: TECH_B, tenantId: TENANT_B, email: 'technician@directory-b.test', passwordHash: 'hash', fullName: 'Technician B', role: 'technician', accessMode: 'company', isActive: true, lastLoginAt: lastLogin },
      ])
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    process.env.DATABASE_APP_ROLE = 'app_user'
  })

  it('answers the id, the name and the role only: no email, no phone, no last login', async () => {
    actAs(TENANT_A, CASHIER_A, 'cashier')

    const res = await staffDirectory(getReq('http://localhost/api/users/directory'))
    expect(res.status).toBe(200)

    const body = (await res.json()) as DirectoryRow[]
    expect(body.length).toBeGreaterThan(0)
    for (const row of body) {
      expect(Object.keys(row).sort()).toEqual(['id', 'name', 'role'])
    }

    const raw = JSON.stringify(body)
    expect(raw).not.toContain('email')
    expect(raw).not.toContain('lastLogin')
    expect(raw).not.toContain('@directory')
    expect(raw).not.toContain('passwordHash')
  })

  it('a cashier and a technician read it without Manage Users', async () => {
    actAs(TENANT_A, CASHIER_A, 'cashier')
    expect((await staffDirectory(getReq('http://localhost/api/users/directory'))).status).toBe(200)

    actAs(TENANT_A, TECH_A, 'technician')
    expect((await staffDirectory(getReq('http://localhost/api/users/directory'))).status).toBe(200)
  })

  it('a session without a company staff user gets 401', async () => {
    mockAuthWithCompany.mockResolvedValue(null)
    expect((await staffDirectory(getReq('http://localhost/api/users/directory'))).status).toBe(401)

    // A session of the company that carries no staff user of this tenant.
    actAs(TENANT_A, UNKNOWN_PERSON, 'cashier')
    expect((await staffDirectory(getReq('http://localhost/api/users/directory'))).status).toBe(401)
  })

  it('the role filter answers only that role', async () => {
    actAs(TENANT_A, MANAGER_A, 'manager')

    const res = await staffDirectory(getReq('http://localhost/api/users/directory?role=technician'))
    expect(res.status).toBe(200)

    const body = (await res.json()) as DirectoryRow[]
    expect(body.length).toBeGreaterThan(0)
    expect(body.every((row) => row.role === 'technician')).toBe(true)
    expect(body.map((row) => row.id)).toEqual([TECH_A])
  })

  it('an inactive user never appears', async () => {
    actAs(TENANT_A, OWNER_A, 'owner')

    const res = await staffDirectory(getReq('http://localhost/api/users/directory'))
    expect(res.status).toBe(200)

    const body = (await res.json()) as DirectoryRow[]
    expect(body.map((row) => row.id).sort()).toEqual([...ACTIVE_IDS_A].sort())
    expect(body.map((row) => row.id)).not.toContain(TECH_INACTIVE_A)
  })

  it("another company's users never appear", async () => {
    actAs(TENANT_A, OWNER_A, 'owner')

    const res = await staffDirectory(getReq('http://localhost/api/users/directory'))
    expect(res.status).toBe(200)

    const ids = ((await res.json()) as DirectoryRow[]).map((row) => row.id)
    expect(ids).not.toContain(OWNER_B)
    expect(ids).not.toContain(TECH_B)

    // The other company reads its own staff and nobody else.
    actAs(TENANT_B, OWNER_B, 'owner')
    const other = await staffDirectory(getReq('http://localhost/api/users/directory'))
    expect(other.status).toBe(200)
    const otherIds = ((await other.json()) as DirectoryRow[]).map((row) => row.id).sort()
    expect(otherIds).toEqual([OWNER_B, TECH_B].sort())
  })
})
