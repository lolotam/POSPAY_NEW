/** @jest-environment node */

/**
 * QA-021 / QA-021b: a person may only create, invite or assign a role whose
 * permission set is a subset of their own. `system_manager` needs the owner, or
 * a holder of both Manage Users and Manage Settings. The owner role stays
 * refused.
 *
 * The same rules hold for a custom role: its base role and every permission it
 * adds on top of it are checked as one resulting role.
 */

import crypto from 'node:crypto'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { and, eq } from 'drizzle-orm'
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
import { PUT as updateUser } from '@/app/api/users/[id]/route'
import { POST as createCustomRole } from '@/app/api/custom-roles/route'
import { PUT as updateCustomRole } from '@/app/api/custom-roles/[id]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const BUSINESS_TYPES = ['retail', 'auto_service', 'supermarket'] as const

interface Fixture {
  businessType: (typeof BUSINESS_TYPES)[number]
  tenantId: string
  slug: string
  ownerId: string
  managerId: string
  cashierId: string
  systemManagerId: string
}

const fixtures: Fixture[] = BUSINESS_TYPES.map((businessType) => ({
  businessType,
  tenantId: crypto.randomUUID(),
  slug: `esc-${businessType}`,
  ownerId: crypto.randomUUID(),
  managerId: crypto.randomUUID(),
  cashierId: crypto.randomUUID(),
  systemManagerId: crypto.randomUUID(),
}))

function actAs(fixture: Fixture, userId: string, role: string) {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@escalation.test`,
      name: `User ${role}`,
      role,
      tenantId: fixture.tenantId,
      tenantSlug: fixture.slug,
      tenantName: `${fixture.businessType} company`,
      businessType: fixture.businessType,
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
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
  return `${prefix}-${emailCounter}@escalation.test`
}

describe('QA-021: a role may not hand out more than the actor holds (PGlite)', () => {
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
      for (const f of fixtures) {
        await tx.insert(schema.tenants).values({
          id: f.tenantId,
          name: `${f.businessType} company`,
          slug: f.slug,
          email: `owner@${f.slug}.test`,
          businessType: f.businessType,
        })
        await tx.insert(schema.users).values([
          {
            id: f.ownerId,
            tenantId: f.tenantId,
            email: `owner@${f.slug}.test`,
            passwordHash: 'hash',
            fullName: 'Owner',
            role: 'owner',
            accessMode: 'company',
            isActive: true,
          },
          {
            id: f.managerId,
            tenantId: f.tenantId,
            email: `manager@${f.slug}.test`,
            passwordHash: 'hash',
            fullName: 'Manager',
            role: 'manager',
            accessMode: 'company',
            isActive: true,
          },
          {
            id: f.cashierId,
            tenantId: f.tenantId,
            email: `cashier@${f.slug}.test`,
            passwordHash: 'hash',
            fullName: 'Cashier',
            role: 'cashier',
            accessMode: 'company',
            isActive: true,
          },
          {
            id: f.systemManagerId,
            tenantId: f.tenantId,
            email: `system-manager@${f.slug}.test`,
            passwordHash: 'hash',
            fullName: 'System Manager',
            role: 'system_manager',
            accessMode: 'company',
            isActive: true,
          },
        ])
      }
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

  describe.each(fixtures)('$businessType', (f) => {
    it('a manager may not invite a system_manager', async () => {
      actAs(f, f.managerId, 'manager')
      const email = uniqueEmail('escalate')

      const res = await createUser(jsonRequest('http://localhost/api/users', 'POST', { email, role: 'system_manager' }))

      expect(res.status).toBe(403)
      const body = (await res.json()) as { code?: string }
      expect(body.code).toBe('ROLE_ESCALATION_DENIED')

      const invites = await withoutTenant((tx) =>
        tx.select().from(schema.staffInvites).where(eq(schema.staffInvites.email, email))
      )
      expect(invites).toHaveLength(0)
    })

    it('a manager may invite a cashier', async () => {
      actAs(f, f.managerId, 'manager')
      const email = uniqueEmail('allowed')

      const res = await createUser(jsonRequest('http://localhost/api/users', 'POST', { email, role: 'cashier' }))

      expect(res.status).toBe(200)
      const body = (await res.json()) as { mode?: string }
      expect(body.mode).toBe('invited')
    })

    it('the owner may invite a system_manager, and the owner role stays refused', async () => {
      actAs(f, f.ownerId, 'owner')

      const allowed = await createUser(
        jsonRequest('http://localhost/api/users', 'POST', { email: uniqueEmail('owner-allowed'), role: 'system_manager' })
      )
      expect(allowed.status).toBe(200)

      const refused = await createUser(
        jsonRequest('http://localhost/api/users', 'POST', { email: uniqueEmail('owner-role'), role: 'owner' })
      )
      expect(refused.status).toBe(400)
    })

    it('a manager may not promote a cashier to system_manager', async () => {
      actAs(f, f.managerId, 'manager')

      const res = await updateUser(
        jsonRequest(`http://localhost/api/users/${f.cashierId}`, 'PUT', { role: 'system_manager' }),
        { params: Promise.resolve({ id: f.cashierId }) }
      )

      expect(res.status).toBe(403)
      const body = (await res.json()) as { code?: string }
      expect(body.code).toBe('ROLE_ESCALATION_DENIED')

      const [row] = await withoutTenant((tx) =>
        tx.select().from(schema.users).where(eq(schema.users.id, f.cashierId))
      )
      expect(row.role).toBe('cashier')
    })

    it('the owner may promote a cashier to system_manager', async () => {
      actAs(f, f.ownerId, 'owner')

      const res = await updateUser(
        jsonRequest(`http://localhost/api/users/${f.cashierId}`, 'PUT', { role: 'system_manager' }),
        { params: Promise.resolve({ id: f.cashierId }) }
      )

      expect(res.status).toBe(200)
      const [row] = await withoutTenant((tx) =>
        tx.select().from(schema.users).where(eq(schema.users.id, f.cashierId))
      )
      expect(row.role).toBe('system_manager')

      // Put the fixture back for the other cases of this company.
      await withoutTenant((tx) =>
        tx.update(schema.users).set({ role: 'cashier' }).where(eq(schema.users.id, f.cashierId))
      )
    })

    it('a manager may not create a custom role with a permission they do not hold', async () => {
      actAs(f, f.managerId, 'manager')
      // The manager holds Manage Tenant through a custom role of the company:
      // the route lets them in, and the grant check is what refuses them.
      registerPermissionOverrides({
        getPermissionOverride: (_tenantId, role, permission) =>
          role === 'manager' && permission === 'manageTenant' ? true : undefined,
        getCustomRolePermission: () => undefined,
        getCustomRoleBaseRole: () => undefined,
      })

      const res = await createCustomRole(
        jsonRequest('http://localhost/api/custom-roles', 'POST', {
          name: `Escalating ${f.businessType}`,
          baseRole: 'cashier',
          permissions: { manageSettings: true },
        })
      )

      expect(res.status).toBe(403)
      const body = (await res.json()) as { code?: string }
      expect(body.code).toBe('ROLE_ESCALATION_DENIED')

      const roles = await withoutTenant((tx) =>
        tx.select().from(schema.customRoles).where(eq(schema.customRoles.tenantId, f.tenantId))
      )
      expect(roles).toHaveLength(0)
    })

    it('a manager may create a custom role inside their own permissions', async () => {
      actAs(f, f.managerId, 'manager')
      registerPermissionOverrides({
        getPermissionOverride: (_tenantId, role, permission) =>
          role === 'manager' && permission === 'manageTenant' ? true : undefined,
        getCustomRolePermission: () => undefined,
        getCustomRoleBaseRole: () => undefined,
      })

      const res = await createCustomRole(
        jsonRequest('http://localhost/api/custom-roles', 'POST', {
          name: `Allowed ${f.businessType}`,
          baseRole: 'cashier',
          permissions: { createSales: true },
        })
      )

      expect(res.status).toBe(201)
    })

    it('a manager may not update a custom role to add a permission they do not hold', async () => {
      actAs(f, f.ownerId, 'owner')
      const created = await createCustomRole(
        jsonRequest('http://localhost/api/custom-roles', 'POST', {
          name: `Updatable ${f.businessType}`,
          baseRole: 'cashier',
          permissions: { createSales: true },
        })
      )
      expect(created.status).toBe(201)
      const role = (await created.json()) as { id: string }

      actAs(f, f.managerId, 'manager')
      registerPermissionOverrides({
        getPermissionOverride: (_tenantId, role, permission) =>
          role === 'manager' && permission === 'manageTenant' ? true : undefined,
        getCustomRolePermission: () => undefined,
        getCustomRoleBaseRole: () => undefined,
      })

      const res = await updateCustomRole(
        jsonRequest(`http://localhost/api/custom-roles/${role.id}`, 'PUT', {
          permissions: { createSales: true, manageSettings: true },
        }),
        { params: Promise.resolve({ id: role.id }) }
      )

      expect(res.status).toBe(403)
      const body = (await res.json()) as { code?: string }
      expect(body.code).toBe('ROLE_ESCALATION_DENIED')

      const overrides = await withoutTenant((tx) =>
        tx
          .select()
          .from(schema.rolePermissionOverrides)
          .where(and(eq(schema.rolePermissionOverrides.customRoleId, role.id)))
      )
      expect(overrides.map((o) => o.permissionKey)).not.toContain('manageSettings')
    })

    describe('the system_manager rule', () => {
      /**
       * A manager who holds Manage Users and Manage Settings, and nothing more
       * of the system manager: Manage Files is taken away from them, so the
       * subset check cannot prove they hold every permission of the role.
       */
      function actAsManagerWithSettings() {
        actAs(f, f.managerId, 'manager')
        registerPermissionOverrides({
          getPermissionOverride: (_tenantId, role, permission) => {
            if (role !== 'manager') return undefined
            if (permission === 'manageSettings') return true
            if (permission === 'manageFiles') return false
            return undefined
          },
          getCustomRolePermission: () => undefined,
          getCustomRoleBaseRole: () => undefined,
        })
      }

      it('a manager with Manage Users and Manage Settings may not create a system_manager', async () => {
        actAsManagerWithSettings()

        const res = await createUser(
          jsonRequest('http://localhost/api/users', 'POST', {
            email: uniqueEmail('sm-create'),
            role: 'system_manager',
          })
        )

        expect(res.status).toBe(403)
        const body = (await res.json()) as { code?: string }
        expect(body.code).toBe('ROLE_ESCALATION_DENIED')
      })

      it('a manager with Manage Users and Manage Settings may not invite a system_manager: no staff invite is written', async () => {
        actAsManagerWithSettings()
        const email = uniqueEmail('sm-invite')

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

      it('a manager with Manage Users and Manage Settings may not promote a cashier to system_manager', async () => {
        actAsManagerWithSettings()

        const res = await updateUser(
          jsonRequest(`http://localhost/api/users/${f.cashierId}`, 'PUT', { role: 'system_manager' }),
          { params: Promise.resolve({ id: f.cashierId }) }
        )

        expect(res.status).toBe(403)
        const body = (await res.json()) as { code?: string }
        expect(body.code).toBe('ROLE_ESCALATION_DENIED')

        const [row] = await withoutTenant((tx) =>
          tx.select().from(schema.users).where(eq(schema.users.id, f.cashierId))
        )
        expect(row.role).toBe('cashier')
      })

      it('an existing system_manager may create and invite a system_manager', async () => {
        actAs(f, f.systemManagerId, 'system_manager')

        const res = await createUser(
          jsonRequest('http://localhost/api/users', 'POST', {
            email: uniqueEmail('sm-allowed'),
            role: 'system_manager',
          })
        )

        expect(res.status).toBe(200)
        const body = (await res.json()) as { mode?: string }
        expect(body.mode).toBe('invited')
      })

      it('an existing system_manager may promote a cashier to system_manager', async () => {
        actAs(f, f.systemManagerId, 'system_manager')

        const res = await updateUser(
          jsonRequest(`http://localhost/api/users/${f.cashierId}`, 'PUT', { role: 'system_manager' }),
          { params: Promise.resolve({ id: f.cashierId }) }
        )

        expect(res.status).toBe(200)
        const [row] = await withoutTenant((tx) =>
          tx.select().from(schema.users).where(eq(schema.users.id, f.cashierId))
        )
        expect(row.role).toBe('system_manager')

        // Put the fixture back for the other cases of this company.
        await withoutTenant((tx) =>
          tx.update(schema.users).set({ role: 'cashier' }).where(eq(schema.users.id, f.cashierId))
        )
      })
    })
  })
})
