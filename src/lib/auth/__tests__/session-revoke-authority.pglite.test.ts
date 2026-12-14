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

type Query = string | { text: string; values?: unknown[]; rowMode?: 'array' }
type Hook = (text: string, values: unknown[]) => void | Promise<void>
/** One statement the code under test sent, with the values it carried. */
type Statement = { text: string; values: unknown[] }

/**
 * The statements the code under test sent, and the two hooks a test may install
 * to change a row between two statements of that code.
 *
 * The hooks run on the session of the test database, so the change they write
 * lands between the two statements of the request exactly like the change of
 * another writer that committed in between: a route that decides on a read that
 * ran before the change answers on a state the write no longer runs on.
 */
const dbState: {
  before: Hook | null
  after: Hook | null
  statements: Statement[]
} = { before: null, after: null, statements: [] }

/** The client behind the pool, for a hook that writes a row of its own. */
let rawClient: Awaited<ReturnType<ReturnType<typeof pgliteAsPool>['connect']>>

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
    rawClient = await basePool.connect()
    const trackedClient = {
      async query(queryOrText: Query, values?: unknown[]) {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params =
          values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        dbState.statements.push({ text, values: params })
        if (dbState.before) await dbState.before(text, params)
        const result = await rawClient.query(queryOrText, values)
        if (dbState.after) await dbState.after(text, params)
        return result
      },
      release: () => {},
    }
    testPool = {
      connect: async () => trackedClient,
      async query(queryOrText, values) {
        return trackedClient.query(queryOrText, values)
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

  afterEach(() => {
    dbState.before = null
    dbState.after = null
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

  // ==================== round 3, item D ====================
  //
  // The decision of the bump is taken on the result of the write (the rows the
  // delete really removed, the rows the insert really wrote, the rows the upsert
  // really changed) or under a lock, never on a read that ran before the write
  // (S-18). A request that read a state another writer changed in between would
  // write its own state back and end no session, although the permissions the
  // sessions may claim did change.

  it('the bump of a custom role is decided from the rows the write really removed and wrote (S-18)', async () => {
    mockAuthFn.mockResolvedValue(sessionOf())
    const notified = notifyUserScopeChanged as jest.Mock
    notified.mockClear()

    // The role carries `manageUsers` granted and the request writes the same
    // value: on the state the route reads first, nothing changes.
    await testPool.query(
      'INSERT INTO role_permission_overrides (tenant_id, custom_role_id, permission_key, is_granted) VALUES ($1, $2, $3, true)',
      [TENANT, ROLE_CASHIER, 'manageUsers'],
    )

    try {
      const before = await versions()

      // Another writer withdraws the permission right after the route read the
      // overrides of the role, and before the route writes its own.
      let fired = false
      dbState.after = async (text, values) => {
        if (fired || !/^\s*select/i.test(text)) return
        if (!/role_permission_overrides/i.test(text) || !/custom_role_id/i.test(text)) return
        if (!values.includes(ROLE_CASHIER)) return
        fired = true
        await rawClient.query(
          'UPDATE role_permission_overrides SET is_granted = false WHERE custom_role_id = $1 AND permission_key = $2',
          [ROLE_CASHIER, 'manageUsers'],
        )
      }

      const changed = await updateCustomRole(
        jsonRequest('PUT', `/api/custom-roles/${ROLE_CASHIER}`, {
          permissions: { manageUsers: true },
        }),
        { params: Promise.resolve({ id: ROLE_CASHIER }) },
      )
      expect(fired).toBe(true)
      expect(changed.status).toBe(200)

      // The write really changed the rows of the role (false -> true), so the
      // sessions of the people who hold it end.
      expect(await versions()).toEqual({ ...before, customCashier: before.customCashier + 1 })
      expect(notified.mock.calls).toEqual([[TENANT, CUSTOM_CASHIER, 'disconnect']])
    } finally {
      await testPool.query(
        'DELETE FROM role_permission_overrides WHERE custom_role_id = $1 AND permission_key = $2',
        [ROLE_CASHIER, 'manageUsers'],
      )
    }
  })

  it('the bump of the overrides of a built-in role is decided from the rows the delete really removed (S-18)', async () => {
    mockAuthFn.mockResolvedValue(sessionOf())

    // The role carries `manageUsers` granted and the request writes the same
    // value: on the state the route reads first, nothing changes.
    await testPool.query(
      'INSERT INTO role_permission_overrides (tenant_id, role, permission_key, is_granted) VALUES ($1, $2, $3, true)',
      [TENANT, 'cashier', 'manageUsers'],
    )

    try {
      const before = await versions()

      // Another writer withdraws the permission after the route read the
      // overrides of the role, and before the route deletes them.
      let fired = false
      dbState.before = async (text) => {
        if (fired || !/^\s*delete\s+from\s+"?role_permission_overrides"?/i.test(text)) return
        fired = true
        await rawClient.query(
          'UPDATE role_permission_overrides SET is_granted = false WHERE tenant_id = $1 AND role = $2 AND permission_key = $3',
          [TENANT, 'cashier', 'manageUsers'],
        )
      }

      const changed = await updateRolePermissions(
        jsonRequest('PUT', '/api/role-permissions', {
          role: 'cashier',
          overrides: { manageUsers: true },
        }),
      )
      expect(fired).toBe(true)
      expect(changed?.status).toBe(200)

      // The write really changed the rows of the role (false -> true), so the
      // sessions of the people the role reaches end.
      expect(await versions()).toEqual({
        ...before,
        cashier: before.cashier + 1,
        customCashier: before.customCashier + 1,
      })
    } finally {
      await testPool.query(
        'DELETE FROM role_permission_overrides WHERE tenant_id = $1 AND role = $2 AND permission_key = $3',
        [TENANT, 'cashier', 'manageUsers'],
      )
    }
  })

  it('the bump of the module access is decided from the rows the write really changed (S-18)', async () => {
    mockAuthFn.mockResolvedValue(sessionOf())
    const notified = notifyUserScopeChanged as jest.Mock
    notified.mockClear()

    // The matrix already says what the request says: on the state the route
    // reads first, nothing changes.
    await testPool.query(
      'INSERT INTO module_access (tenant_id, module_key, role, is_enabled) VALUES ($1, $2, $3, false) ON CONFLICT (tenant_id, module_key, role) DO UPDATE SET is_enabled = false',
      [TENANT, 'stock', 'technician'],
    )

    const before = await versions()

    // Another writer enables the module after the route read the row, and before
    // the route writes its own.
    let fired = false
    dbState.before = async (text) => {
      if (fired || !/^\s*(insert\s+into|update)\s+"?module_access"?/i.test(text)) return
      fired = true
      await rawClient.query(
        'UPDATE module_access SET is_enabled = true WHERE tenant_id = $1 AND module_key = $2 AND role = $3',
        [TENANT, 'stock', 'technician'],
      )
    }

    const changed = await updateModuleAccess(
      jsonRequest('PUT', '/api/module-access', {
        entries: [{ moduleKey: 'stock', role: 'technician', isEnabled: false }],
      }),
    )
    expect(fired).toBe(true)
    expect(changed.status).toBe(200)

    // The write really changed the row of the matrix (true -> false), so the
    // sessions of the people of the role end.
    expect(await versions()).toEqual({ ...before, technician: before.technician + 1 })
    expect(notified.mock.calls).toEqual([[TENANT, TECHNICIAN, 'disconnect']])
  })

  it('the bulk bump of the module access locks the rows of the people in one statement, ordered by id (S-19)', async () => {
    mockAuthFn.mockResolvedValue(sessionOf())

    // Two roles change in one request: a batch that reaches two sets of people.
    await testPool.query(
      'INSERT INTO module_access (tenant_id, module_key, role, is_enabled) VALUES ($1, $2, $3, true), ($1, $2, $4, true) ON CONFLICT (tenant_id, module_key, role) DO UPDATE SET is_enabled = true',
      [TENANT, 'stock', 'technician', 'manager'],
    )

    const before = await versions()
    dbState.statements = []

    const changed = await updateModuleAccess(
      jsonRequest('PUT', '/api/module-access', {
        entries: [
          { moduleKey: 'stock', role: 'manager', isEnabled: false },
          { moduleKey: 'stock', role: 'technician', isEnabled: false },
        ],
      }),
    )
    expect(changed.status).toBe(200)

    // ONE statement raises the version of every person the two roles reach, and
    // it locks their rows in the order of their ids. Two batches that reach sets
    // of people that overlap then take the rows in the same order, whatever the
    // order of the entries of the requests was, so neither waits for the other
    // for ever.
    const bumps = dbState.statements.filter(
      (statement) =>
        /update\s+"?users"?/i.test(statement.text) && /session_version/i.test(statement.text),
    )
    expect(bumps).toHaveLength(1)
    expect(bumps[0].text).toMatch(/for update/i)
    expect(bumps[0].text).toMatch(/order by\s+"?users"?\."?id"?/i)

    expect(await versions()).toEqual({
      ...before,
      manager: before.manager + 1,
      customManager: before.customManager + 1,
      technician: before.technician + 1,
    })
  })
})
