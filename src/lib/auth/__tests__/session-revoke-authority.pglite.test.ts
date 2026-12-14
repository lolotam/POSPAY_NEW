/** @jest-environment node */

/**
 * POSPAY #6b, round 2 (item 9): every write that changes what the sessions of a
 * person may claim ends the sessions that were opened before the write.
 *
 * The writes of this suite are the ones of the authority of a company: the
 * permissions of a custom role, the overrides of a built-in role, the reset of
 * those overrides and the module access of a role. A write that changes nothing
 * ends nothing.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import bcrypt from 'bcryptjs'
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
  if (!testPool) {
    throw new Error('PGlite testPool is not initialized yet')
  }
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
  broadcastAccountChange: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/utils/activity-log', () => ({
  logActivity: jest.fn(),
}))

const mockAuthFn = jest.fn()

jest.mock('next-auth', () => ({
  __esModule: true,
  default: () => ({
    handlers: {},
    signIn: jest.fn(),
    signOut: jest.fn(),
    auth: (...args: unknown[]) => mockAuthFn(...args),
  }),
}))

jest.mock('next-auth/providers/credentials', () => ({
  __esModule: true,
  default: (config: unknown) => config,
}))

import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { notifyUserScopeChanged } from '@/lib/websocket/broadcast'
import { PUT as updateCustomRole } from '@/app/api/custom-roles/[id]/route'
import { PUT as updateRolePermissions } from '@/app/api/role-permissions/route'
import { POST as resetRolePermissions } from '@/app/api/role-permissions/reset/route'
import { PUT as updateModuleAccess } from '@/app/api/module-access/route'

const TENANT = '11111111-1111-4111-8111-111111111111'
const SLUG = 'authority-a'
const OWNER = '22222222-2222-4222-8222-111111111111'
const MANAGER = '22222222-2222-4222-8222-222222222222'
const CASHIER = '22222222-2222-4222-8222-333333333333'
const CUSTOM_MANAGER = '22222222-2222-4222-8222-444444444444'
const CUSTOM_CASHIER = '22222222-2222-4222-8222-555555555555'
const TECHNICIAN = '22222222-2222-4222-8222-666666666666'
const ROLE_MANAGER = '44444444-4444-4444-8444-111111111111'
const ROLE_CASHIER = '44444444-4444-4444-8444-222222222222'

function sessionOf() {
  return {
    user: {
      id: OWNER,
      accountId: null,
      email: 'owner@authority.test',
      name: 'Owner',
      role: 'owner',
      tenantId: TENANT,
      tenantSlug: SLUG,
      tenantName: 'Authority Co',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
      sessionVersion: 0,
    },
  }
}

function jsonRequest(method: 'PUT' | 'POST', path: string, body: unknown): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/** The version of the sessions of every person of the company. */
async function versions(): Promise<Record<string, number>> {
  const read = async (userId: string) => {
    const result = (await testPool.query('SELECT session_version FROM users WHERE id = $1', [
      userId,
    ])) as { rows: Array<{ session_version: number }> }
    return Number(result.rows[0].session_version)
  }
  return {
    owner: await read(OWNER),
    manager: await read(MANAGER),
    cashier: await read(CASHIER),
    customManager: await read(CUSTOM_MANAGER),
    customCashier: await read(CUSTOM_CASHIER),
    technician: await read(TECHNICIAN),
  }
}

describe('the writes of the authority of a company end the sessions they reach (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE
  let errorSpy: jest.SpyInstance
  let warnSpy: jest.SpyInstance

  beforeAll(async () => {
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})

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

    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()

    const hash = await bcrypt.hash('OldPass123!', 4)

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({
        id: TENANT,
        name: 'Authority Co',
        slug: SLUG,
        email: 'owner@authority.test',
        businessType: 'retail',
        status: 'active',
      })
      await tx.insert(schema.customRoles).values([
        {
          id: ROLE_MANAGER,
          tenantId: TENANT,
          name: 'Shift Lead',
          slug: 'shift_lead',
          baseRole: 'manager',
        },
        {
          id: ROLE_CASHIER,
          tenantId: TENANT,
          name: 'Front Desk',
          slug: 'front_desk',
          baseRole: 'cashier',
        },
      ])
      await tx.insert(schema.users).values([
        { id: OWNER, tenantId: TENANT, email: 'owner@authority.test', passwordHash: hash, fullName: 'Owner', role: 'owner', isActive: true },
        { id: MANAGER, tenantId: TENANT, email: 'manager@authority.test', passwordHash: hash, fullName: 'Manager', role: 'manager', isActive: true },
        { id: CASHIER, tenantId: TENANT, email: 'cashier@authority.test', passwordHash: hash, fullName: 'Cashier', role: 'cashier', isActive: true },
        { id: CUSTOM_MANAGER, tenantId: TENANT, email: 'custom-manager@authority.test', passwordHash: hash, fullName: 'Custom Manager', role: 'manager', customRoleId: ROLE_MANAGER, isActive: true },
        { id: CUSTOM_CASHIER, tenantId: TENANT, email: 'custom-cashier@authority.test', passwordHash: hash, fullName: 'Custom Cashier', role: 'cashier', customRoleId: ROLE_CASHIER, isActive: true },
        { id: TECHNICIAN, tenantId: TENANT, email: 'technician@authority.test', passwordHash: hash, fullName: 'Technician', role: 'technician', isActive: true },
      ])
    })
  }, 240_000)

  afterAll(async () => {
    errorSpy.mockRestore()
    warnSpy.mockRestore()
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  it('a change of the permissions of a custom role ends the sessions of the people who hold it', async () => {
    mockAuthFn.mockResolvedValue(sessionOf())
    const notified = notifyUserScopeChanged as jest.Mock
    notified.mockClear()
    const before = await versions()

    const changed = await updateCustomRole(
      jsonRequest('PUT', `/api/custom-roles/${ROLE_MANAGER}`, {
        permissions: { manageUsers: true },
      }),
      { params: Promise.resolve({ id: ROLE_MANAGER }) },
    )
    expect(changed.status).toBe(200)

    expect(await versions()).toEqual({ ...before, customManager: before.customManager + 1 })
    expect(notified.mock.calls).toEqual([[TENANT, CUSTOM_MANAGER, 'disconnect']])

    // The same permissions again are not a change: nothing ends.
    const again = await updateCustomRole(
      jsonRequest('PUT', `/api/custom-roles/${ROLE_MANAGER}`, {
        permissions: { manageUsers: true },
      }),
      { params: Promise.resolve({ id: ROLE_MANAGER }) },
    )
    expect(again?.status).toBe(200)
    expect(await versions()).toEqual({ ...before, customManager: before.customManager + 1 })
    expect(notified.mock.calls).toEqual([[TENANT, CUSTOM_MANAGER, 'disconnect']])
  })

  it('a change of the overrides of a built-in role ends the sessions of the people it reaches', async () => {
    mockAuthFn.mockResolvedValue(sessionOf())
    const notified = notifyUserScopeChanged as jest.Mock
    notified.mockClear()
    const before = await versions()

    const changed = await updateRolePermissions(
      jsonRequest('PUT', '/api/role-permissions', {
        role: 'manager',
        overrides: { manageUsers: false },
      }),
    )
    // The handler of the route answers a response in every path; its inferred
    // type carries `undefined` as well, so the status is read through the chain.
    expect(changed?.status).toBe(200)

    // The people of the role, and the people whose custom role is based on it.
    expect(await versions()).toEqual({
      ...before,
      manager: before.manager + 1,
      customManager: before.customManager + 1,
    })
    expect(notified).toHaveBeenCalledTimes(2)
    expect(notified.mock.calls).toEqual(
      expect.arrayContaining([
        [TENANT, MANAGER, 'disconnect'],
        [TENANT, CUSTOM_MANAGER, 'disconnect'],
      ]),
    )

    // The same overrides again are not a change: nothing ends.
    const again = await updateRolePermissions(
      jsonRequest('PUT', '/api/role-permissions', {
        role: 'manager',
        overrides: { manageUsers: false },
      }),
    )
    expect(again?.status).toBe(200)
    expect(await versions()).toEqual({
      ...before,
      manager: before.manager + 1,
      customManager: before.customManager + 1,
    })
  })

  it('a reset of the overrides of a role ends the sessions of the people it reaches, once', async () => {
    mockAuthFn.mockResolvedValue(sessionOf())
    const notified = notifyUserScopeChanged as jest.Mock
    notified.mockClear()
    const before = await versions()

    const seeded = await updateRolePermissions(
      jsonRequest('PUT', '/api/role-permissions', {
        role: 'cashier',
        overrides: { manageUsers: true },
      }),
    )
    expect(seeded?.status).toBe(200)
    const seededVersions = await versions()
    expect(seededVersions).toEqual({
      ...before,
      cashier: before.cashier + 1,
      customCashier: before.customCashier + 1,
    })
    notified.mockClear()

    const reset = await resetRolePermissions(
      jsonRequest('POST', '/api/role-permissions/reset', { role: 'cashier' }),
    )
    expect(reset?.status).toBe(200)
    expect(await versions()).toEqual({
      ...seededVersions,
      cashier: seededVersions.cashier + 1,
      customCashier: seededVersions.customCashier + 1,
    })
    expect(notified).toHaveBeenCalledTimes(2)

    // Nothing is left to reset: no change, nothing ends.
    const again = await resetRolePermissions(
      jsonRequest('POST', '/api/role-permissions/reset', { role: 'cashier' }),
    )
    expect(again?.status).toBe(200)
    expect(await versions()).toEqual({
      ...seededVersions,
      cashier: seededVersions.cashier + 1,
      customCashier: seededVersions.customCashier + 1,
    })
  })

  it('a change of the module access of a role ends the sessions of the people of that role', async () => {
    mockAuthFn.mockResolvedValue(sessionOf())
    const notified = notifyUserScopeChanged as jest.Mock
    notified.mockClear()
    const before = await versions()

    const changed = await updateModuleAccess(
      jsonRequest('PUT', '/api/module-access', {
        entries: [{ moduleKey: 'stock', role: 'technician', isEnabled: false }],
      }),
    )
    expect(changed.status).toBe(200)

    expect(await versions()).toEqual({ ...before, technician: before.technician + 1 })
    expect(notified.mock.calls).toEqual([[TENANT, TECHNICIAN, 'disconnect']])

    // The same matrix again is not a change: nothing ends.
    const again = await updateModuleAccess(
      jsonRequest('PUT', '/api/module-access', {
        entries: [{ moduleKey: 'stock', role: 'technician', isEnabled: false }],
      }),
    )
    expect(again?.status).toBe(200)
    expect(await versions()).toEqual({ ...before, technician: before.technician + 1 })
  })
})
