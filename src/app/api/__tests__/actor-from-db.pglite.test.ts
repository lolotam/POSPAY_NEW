/** @jest-environment node */

/**
 * QA-021, fix round 2: the guard of an operation and the grant check both read
 * the ACTIVE row of the caller in the company, inside the tenant transaction.
 *
 * The session carries the role the JWT was signed with, which can be older than
 * the role of the person: a session that still says `manager` or `owner` must
 * not act with a role the row of the person no longer holds, and a person whose
 * row is deactivated acts with nothing at all.
 */

import crypto from 'node:crypto'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { eq } from 'drizzle-orm'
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

jest.mock('@/lib/email/system-email', () => ({
  sendStaffInviteEmail: jest.fn(async () => ({ success: true })),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
  broadcastAccountChange: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { registerPermissionOverrides, resetPermissionOverrides } from '@/lib/auth/roles'
import { POST as createUser } from '@/app/api/users/route'
import { PUT as updateUser, DELETE as deactivateUser } from '@/app/api/users/[id]/route'
import { POST as resendInvite } from '@/app/api/users/invites/[id]/resend/route'
import { POST as createCustomRole } from '@/app/api/custom-roles/route'
import { PUT as updateCustomRole } from '@/app/api/custom-roles/[id]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = crypto.randomUUID()
const SLUG = 'actor-from-db'
const OWNER_ID = crypto.randomUUID()
const MANAGER_ID = crypto.randomUUID()
const CASHIER_ID = crypto.randomUUID()
const TARGET_ID = crypto.randomUUID()
/** A row that is a cashier, whatever the session says. */
const STALE_MANAGER_ID = crypto.randomUUID()
/** A row that is a manager, whatever the session says. */
const STALE_OWNER_ID = crypto.randomUUID()

/**
 * The session of a person. The role of the session is deliberately independent
 * of the role of the row: that is what the routes may no longer trust.
 */
function actAs(userId: string, sessionRole: string) {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@actor.test`,
      name: `Session ${sessionRole}`,
      role: sessionRole,
      tenantId: TENANT_ID,
      tenantSlug: SLUG,
      tenantName: 'Actor company',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: sessionRole === 'owner',
      mode: 'company' as const,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

function jsonRequest(url: string, method: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

let emailCounter = 0
function uniqueEmail(prefix: string): string {
  emailCounter += 1
  return `${prefix}-${emailCounter}@actor.test`
}

/** The roles this suite seeds. */
type SeedRole = 'owner' | 'manager' | 'cashier'

function userRow(id: string, role: SeedRole, email: string) {
  return {
    id,
    tenantId: TENANT_ID,
    email,
    passwordHash: 'hash',
    fullName: `User ${role}`,
    role,
    accessMode: 'company',
    isActive: true,
  }
}

describe('QA-021 fix round 2: the actor is the row of the caller, not the session (PGlite)', () => {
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

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({
        id: TENANT_ID,
        name: 'Actor company',
        slug: SLUG,
        email: 'owner@actor.test',
        businessType: 'retail',
      })
      await tx.insert(schema.users).values([
        userRow(OWNER_ID, 'owner', 'owner@actor.test'),
        userRow(MANAGER_ID, 'manager', 'manager@actor.test'),
        userRow(CASHIER_ID, 'cashier', 'cashier@actor.test'),
        userRow(TARGET_ID, 'cashier', 'target@actor.test'),
        userRow(STALE_MANAGER_ID, 'cashier', 'stale-manager@actor.test'),
        userRow(STALE_OWNER_ID, 'manager', 'stale-owner@actor.test'),
      ])
    })
  }, 240_000)

  afterAll(async () => {
    resetPermissionOverrides()
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    resetPermissionOverrides()
  })

  afterEach(() => {
    resetPermissionOverrides()
  })

  describe('the guard of the operation', () => {
    it('a session that still says manager may not deactivate a user when the row is a cashier', async () => {
      actAs(STALE_MANAGER_ID, 'manager')

      const res = await deactivateUser(
        jsonRequest(`http://localhost/api/users/${TARGET_ID}`, 'DELETE', {}),
        { params: Promise.resolve({ id: TARGET_ID }) }
      )

      expect(res.status).toBe(403)
      const body = (await res.json()) as { error?: string }
      expect(body.error).toBe('Insufficient permissions')

      const [row] = await withoutTenant((tx) =>
        tx.select().from(schema.users).where(eq(schema.users.id, TARGET_ID))
      )
      expect(row.isActive).toBe(true)
    })

    it('a session that still says manager may not change a user when the row is a cashier', async () => {
      actAs(STALE_MANAGER_ID, 'manager')

      const res = await updateUser(
        jsonRequest(`http://localhost/api/users/${TARGET_ID}`, 'PUT', { fullName: 'Renamed' }),
        { params: Promise.resolve({ id: TARGET_ID }) }
      )

      expect(res.status).toBe(403)
      const body = (await res.json()) as { error?: string }
      expect(body.error).toBe('Insufficient permissions')

      const [row] = await withoutTenant((tx) =>
        tx.select().from(schema.users).where(eq(schema.users.id, TARGET_ID))
      )
      expect(row.fullName).toBe('User cashier')
    })

    it('a session that still says manager may not resend an invitation when the row is a cashier', async () => {
      const inviteId = crypto.randomUUID()
      const expired = new Date(Date.now() - 24 * 60 * 60 * 1000)
      await withoutTenant((tx) =>
        tx.insert(schema.staffInvites).values({
          id: inviteId,
          email: uniqueEmail('resend'),
          token: `token-${inviteId}`,
          tenantAssignments: [{ tenantId: TENANT_ID, role: 'cashier' }],
          expiresAt: expired,
        })
      )

      actAs(STALE_MANAGER_ID, 'manager')

      const res = await resendInvite(
        jsonRequest(`http://localhost/api/users/invites/${inviteId}/resend`, 'POST', {}),
        { params: Promise.resolve({ id: inviteId }) }
      )

      expect(res.status).toBe(403)
      const body = (await res.json()) as { error?: string }
      expect(body.error).toBe('Insufficient permissions')

      // The expiry of the invitation is untouched: it is still in the past.
      const [row] = await withoutTenant((tx) =>
        tx.select().from(schema.staffInvites).where(eq(schema.staffInvites.id, inviteId))
      )
      expect(new Date(row.expiresAt).getTime()).toBeLessThan(Date.now())
    })

    it('a deactivated actor is refused even when the session is valid', async () => {
      await withoutTenant((tx) =>
        tx.update(schema.users).set({ isActive: false }).where(eq(schema.users.id, MANAGER_ID))
      )

      try {
        actAs(MANAGER_ID, 'manager')

        const res = await deactivateUser(
          jsonRequest(`http://localhost/api/users/${TARGET_ID}`, 'DELETE', {}),
          { params: Promise.resolve({ id: TARGET_ID }) }
        )

        expect(res.status).toBe(403)

        const [row] = await withoutTenant((tx) =>
          tx.select().from(schema.users).where(eq(schema.users.id, TARGET_ID))
        )
        expect(row.isActive).toBe(true)
      } finally {
        await withoutTenant((tx) =>
          tx.update(schema.users).set({ isActive: true }).where(eq(schema.users.id, MANAGER_ID))
        )
      }
    })
  })

  describe('the grant check', () => {
    it('a session that still says owner may not invite a system_manager when the row is a manager', async () => {
      actAs(STALE_OWNER_ID, 'owner')
      const email = uniqueEmail('invite')

      const res = await createUser(
        jsonRequest('http://localhost/api/users', 'POST', { email, role: 'system_manager' })
      )

      expect(res.status).toBe(403)
      const body = (await res.json()) as { code?: string }
      expect(body.code).toBe('ROLE_ESCALATION_DENIED')

      const invites = await withoutTenant((tx) =>
        tx.select().from(schema.staffInvites).where(eq(schema.staffInvites.email, email))
      )
      expect(invites).toHaveLength(0)
    })

    it('a session that still says owner may not promote a cashier when the row is a manager', async () => {
      actAs(STALE_OWNER_ID, 'owner')

      const res = await updateUser(
        jsonRequest(`http://localhost/api/users/${TARGET_ID}`, 'PUT', { role: 'system_manager' }),
        { params: Promise.resolve({ id: TARGET_ID }) }
      )

      expect(res.status).toBe(403)
      const body = (await res.json()) as { code?: string }
      expect(body.code).toBe('ROLE_ESCALATION_DENIED')

      const [row] = await withoutTenant((tx) =>
        tx.select().from(schema.users).where(eq(schema.users.id, TARGET_ID))
      )
      expect(row.role).toBe('cashier')
    })

    it('a session that still says owner may not create a custom role the row may not define', async () => {
      // The row of the caller is a manager who holds Manage Tenant through an
      // override of the company: the guard lets them in, and the grant check of
      // the ROW refuses the permission they do not hold.
      actAs(STALE_OWNER_ID, 'owner')
      registerPermissionOverrides({
        getPermissionOverride: (_tenantId, role, permission) =>
          role === 'manager' && permission === 'manageTenant' ? true : undefined,
        getCustomRolePermission: () => undefined,
        getCustomRoleBaseRole: () => undefined,
      })

      const res = await createCustomRole(
        jsonRequest('http://localhost/api/custom-roles', 'POST', {
          name: 'Escalating role',
          baseRole: 'cashier',
          permissions: { manageSettings: true },
        })
      )

      expect(res.status).toBe(403)
      const body = (await res.json()) as { code?: string }
      expect(body.code).toBe('ROLE_ESCALATION_DENIED')

      const roles = await withoutTenant((tx) =>
        tx.select().from(schema.customRoles).where(eq(schema.customRoles.tenantId, TENANT_ID))
      )
      expect(roles).toHaveLength(0)
    })

    it('a session that still says owner may not update a custom role the row may not define', async () => {
      const customRoleId = crypto.randomUUID()
      await withoutTenant((tx) =>
        tx.insert(schema.customRoles).values({
          id: customRoleId,
          tenantId: TENANT_ID,
          name: 'Updatable role',
          slug: 'updatable_role',
          baseRole: 'cashier',
          isActive: true,
        })
      )

      actAs(STALE_OWNER_ID, 'owner')
      registerPermissionOverrides({
        getPermissionOverride: (_tenantId, role, permission) =>
          role === 'manager' && permission === 'manageTenant' ? true : undefined,
        getCustomRolePermission: () => undefined,
        getCustomRoleBaseRole: () => undefined,
      })

      const res = await updateCustomRole(
        jsonRequest(`http://localhost/api/custom-roles/${customRoleId}`, 'PUT', {
          permissions: { createSales: true, manageSettings: true },
        }),
        { params: Promise.resolve({ id: customRoleId }) }
      )

      expect(res.status).toBe(403)
      const body = (await res.json()) as { code?: string }
      expect(body.code).toBe('ROLE_ESCALATION_DENIED')

      const overrides = await withoutTenant((tx) =>
        tx
          .select()
          .from(schema.rolePermissionOverrides)
          .where(eq(schema.rolePermissionOverrides.customRoleId, customRoleId))
      )
      expect(overrides.map((o) => o.permissionKey)).not.toContain('manageSettings')
    })
  })

  describe('the row of a real actor still works', () => {
    it('the owner of the row may invite a cashier', async () => {
      actAs(OWNER_ID, 'owner')

      const res = await createUser(
        jsonRequest('http://localhost/api/users', 'POST', {
          email: uniqueEmail('allowed'),
          role: 'cashier',
        })
      )

      expect(res.status).toBe(200)
      const body = (await res.json()) as { mode?: string }
      expect(body.mode).toBe('invited')
    })

    it('the manager of the row may still change the name of a cashier', async () => {
      actAs(MANAGER_ID, 'manager')

      const res = await updateUser(
        jsonRequest(`http://localhost/api/users/${TARGET_ID}`, 'PUT', { fullName: 'Renamed by manager' }),
        { params: Promise.resolve({ id: TARGET_ID }) }
      )

      expect(res.status).toBe(200)

      const [row] = await withoutTenant((tx) =>
        tx.select().from(schema.users).where(eq(schema.users.id, TARGET_ID))
      )
      expect(row.fullName).toBe('Renamed by manager')

      await withoutTenant((tx) =>
        tx.update(schema.users).set({ fullName: 'User cashier' }).where(eq(schema.users.id, TARGET_ID))
      )
    })
  })
})
