/** @jest-environment node */

/**
 * Stations 4.1–4.3, T081: optimistic version contract on PUT /api/users/[id]/scope.
 *
 * Verifies that:
 *   1. PUT /api/users/[id]/scope returns `{ accessMode, grants, updatedAt }`
 *      matching the committed `users.updated_at` ISO timestamp.
 *   2. Sending matching `expectedUpdatedAt` succeeds (200), updates grants,
 *      and advances `updatedAt`.
 *   3. Sending a stale/mismatched `expectedUpdatedAt` returns 409 BEFORE
 *      modifying `user_scopes` or `users`.
 *   4. Omitting `expectedUpdatedAt` stays backward-compatible (200).
 *   5. Cross-tenant target returns 404 and a scoped caller returns 403.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[],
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
  auth: jest.fn(),
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { logAndBroadcast, notifyUserScopeChanged } from '@/lib/websocket/broadcast'
import { PUT as putUserScope } from '@/app/api/users/[id]/scope/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
let previousAppRole: string | undefined

const TENANT_A = '11111111-1111-4111-8111-111111114681'
const TENANT_B = '11111111-1111-4111-8111-111111114682'
const OWNER_A = '22222222-2222-4222-8222-222222224681'
const TARGET_A = '22222222-2222-4222-8222-222222224682'
const SCOPED_CALLER_A = '22222222-2222-4222-8222-222222224683'
const TARGET_B = '22222222-2222-4222-8222-222222224684'
const ACT_A = 'aaaa1111-1111-4111-8111-111111114681'
const BRANCH_EAST = 'bbbb1111-1111-4111-8111-111111114681'
const BRANCH_WEST = 'bbbb2222-2222-4222-8222-222222224682'

function ownerSession() {
  return {
    user: {
      id: OWNER_A,
      accountId: null,
      email: 'owner@scope-version.test',
      name: 'Owner A',
      role: 'owner',
      tenantId: TENANT_A,
      tenantSlug: 'scope-version-a',
      tenantName: 'Scope Version A',
      businessType: 'salon',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
      sessionVersion: 0,
    },
  }
}

function scopedCallerSession() {
  return {
    user: {
      id: SCOPED_CALLER_A,
      accountId: null,
      email: 'scoped@scope-version.test',
      name: 'Scoped Manager',
      role: 'manager',
      tenantId: TENANT_A,
      tenantSlug: 'scope-version-a',
      tenantName: 'Scope Version A',
      businessType: 'salon',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: false,
      mode: 'scoped' as const,
      branchIds: [BRANCH_EAST],
      sessionVersion: 0,
    },
  }
}

function scopeRequest(userId: string, body: Record<string, unknown>) {
  return new NextRequest(`http://localhost/api/users/${userId}/scope`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function readUserUpdatedAt(userId: string): Promise<string> {
  return withoutTenant(async (tx) => {
    const [row] = await tx
      .select({ updatedAt: schema.users.updatedAt })
      .from(schema.users)
      .where(eq(schema.users.id, userId))
    if (!row?.updatedAt) throw new Error(`Missing updatedAt for user ${userId}`)
    return new Date(row.updatedAt).toISOString()
  })
}

async function readUserBranchIds(userId: string): Promise<string[]> {
  return withoutTenant(async (tx) => {
    const rows = await tx
      .select({ branchId: schema.userScopes.branchId })
      .from(schema.userScopes)
      .where(eq(schema.userScopes.userId, userId))
    return rows
      .map((r) => r.branchId)
      .filter((id): id is string => typeof id === 'string')
      .sort()
  })
}

async function readUserAccessMode(userId: string): Promise<string> {
  return withoutTenant(async (tx) => {
    const [row] = await tx
      .select({ accessMode: schema.users.accessMode })
      .from(schema.users)
      .where(eq(schema.users.id, userId))
    if (!row) throw new Error(`Missing user ${userId}`)
    return row.accessMode
  })
}

async function readUserScopeRows(userId: string) {
  return withoutTenant(async (tx) => {
    const rows = await tx
      .select({
        id: schema.userScopes.id,
        tenantId: schema.userScopes.tenantId,
        userId: schema.userScopes.userId,
        activityId: schema.userScopes.activityId,
        branchId: schema.userScopes.branchId,
        createdBy: schema.userScopes.createdBy,
      })
      .from(schema.userScopes)
      .where(eq(schema.userScopes.userId, userId))
    return rows.sort((a, b) => a.id.localeCompare(b.id))
  })
}

async function readScopeActivityLogRows(userId: string) {
  return withoutTenant(async (tx) => {
    const rows = await tx
      .select({
        id: schema.activityLogs.id,
        tenantId: schema.activityLogs.tenantId,
        userId: schema.activityLogs.userId,
        action: schema.activityLogs.action,
        entityType: schema.activityLogs.entityType,
        entityId: schema.activityLogs.entityId,
        entityName: schema.activityLogs.entityName,
        description: schema.activityLogs.description,
        metadata: schema.activityLogs.metadata,
      })
      .from(schema.activityLogs)
      .where(
        and(
          eq(schema.activityLogs.entityType, 'user_scope'),
          eq(schema.activityLogs.entityId, userId),
        ),
      )
    return rows.sort((a, b) => a.id.localeCompare(b.id))
  })
}

describe('PUT /api/users/[id]/scope optimistic version (T081)', () => {
  beforeAll(async () => {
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
    previousAppRole = process.env.DATABASE_APP_ROLE
    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values([
        {
          id: TENANT_A,
          name: 'Scope Version A',
          slug: 'scope-version-a',
          email: 'owner@scope-version-a.test',
          businessType: 'salon',
        },
        {
          id: TENANT_B,
          name: 'Scope Version B',
          slug: 'scope-version-b',
          email: 'owner@scope-version-b.test',
          businessType: 'salon',
        },
      ])
      await tx.insert(schema.activities).values({
        id: ACT_A,
        tenantId: TENANT_A,
        name: 'Salon',
        businessType: 'salon',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.branches).values([
        {
          id: BRANCH_EAST,
          tenantId: TENANT_A,
          activityId: ACT_A,
          name: 'East',
          code: 'EAST',
          isDefault: true,
          isActive: true,
        },
        {
          id: BRANCH_WEST,
          tenantId: TENANT_A,
          activityId: ACT_A,
          name: 'West',
          code: 'WEST',
          isDefault: false,
          isActive: true,
        },
      ])
      await tx.insert(schema.users).values([
        {
          id: OWNER_A,
          tenantId: TENANT_A,
          email: 'owner@scope-version.test',
          passwordHash: 'hash',
          fullName: 'Owner A',
          role: 'owner',
          accessMode: 'company',
          isActive: true,
          sessionVersion: 0,
        },
        {
          id: TARGET_A,
          tenantId: TENANT_A,
          email: 'target@scope-version.test',
          passwordHash: 'hash',
          fullName: 'Target A',
          role: 'technician',
          accessMode: 'company',
          isActive: true,
          sessionVersion: 0,
        },
        {
          id: SCOPED_CALLER_A,
          tenantId: TENANT_A,
          email: 'scoped@scope-version.test',
          passwordHash: 'hash',
          fullName: 'Scoped Manager',
          role: 'manager',
          accessMode: 'scoped',
          isActive: true,
          sessionVersion: 0,
        },
        {
          id: TARGET_B,
          tenantId: TENANT_B,
          email: 'target-b@scope-version.test',
          passwordHash: 'hash',
          fullName: 'Target B',
          role: 'technician',
          accessMode: 'company',
          isActive: true,
          sessionVersion: 0,
        },
      ])
      await tx.insert(schema.userScopes).values({
        tenantId: TENANT_A,
        userId: SCOPED_CALLER_A,
        branchId: BRANCH_EAST,
        createdBy: OWNER_A,
      })
    })
  }, 300_000)

  afterAll(async () => {
    if (previousAppRole === undefined) {
      delete process.env.DATABASE_APP_ROLE
    } else {
      process.env.DATABASE_APP_ROLE = previousAppRole
    }
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(ownerSession())
  })

  it('returns committed updatedAt alongside accessMode and grants', async () => {
    await withoutTenant(async (tx) => {
      await tx
        .update(schema.users)
        .set({ updatedAt: new Date('2026-01-01T00:00:00.000Z') })
        .where(eq(schema.users.id, TARGET_A))
    })

    const res = await putUserScope(
      scopeRequest(TARGET_A, {
        accessMode: 'scoped',
        activityIds: [],
        branchIds: [BRANCH_EAST],
      }),
      { params: Promise.resolve({ id: TARGET_A }) },
    )

    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      accessMode: string
      grants: Array<{ branchId?: string; activityId?: string }>
      updatedAt?: string
    }

    const dbUpdatedAt = await readUserUpdatedAt(TARGET_A)
    expect(body.accessMode).toBe('scoped')
    expect(body.grants).toEqual([{ branchId: BRANCH_EAST }])
    expect(typeof body.updatedAt).toBe('string')
    expect(new Date(body.updatedAt!).toISOString()).toBe(dbUpdatedAt)
    expect(new Date(body.updatedAt!).getTime()).toBeGreaterThan(
      new Date('2026-01-01T00:00:00.000Z').getTime(),
    )
  })

  it('accepts matching expectedUpdatedAt, updates grants, and advances updatedAt', async () => {
    const t1 = '2026-02-01T10:00:00.000Z'
    await withoutTenant(async (tx) => {
      await tx
        .update(schema.users)
        .set({ updatedAt: new Date(t1) })
        .where(eq(schema.users.id, TARGET_A))
    })

    const res = await putUserScope(
      scopeRequest(TARGET_A, {
        accessMode: 'scoped',
        activityIds: [],
        branchIds: [BRANCH_WEST],
        expectedUpdatedAt: t1,
      }),
      { params: Promise.resolve({ id: TARGET_A }) },
    )

    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      accessMode: string
      grants: Array<{ branchId?: string }>
      updatedAt?: string
    }
    const dbUpdatedAt = await readUserUpdatedAt(TARGET_A)

    expect(body.accessMode).toBe('scoped')
    expect(body.grants).toEqual([{ branchId: BRANCH_WEST }])
    expect(await readUserBranchIds(TARGET_A)).toEqual([BRANCH_WEST])
    expect(new Date(body.updatedAt!).toISOString()).toBe(dbUpdatedAt)
    expect(new Date(body.updatedAt!).getTime()).toBeGreaterThan(new Date(t1).getTime())
  })

  it('rejects stale expectedUpdatedAt with 409 before modifying user_scopes or users', async () => {
    const currentVersion = '2026-02-01T10:05:00.000Z'
    const staleVersion = '2025-01-01T00:00:00.000Z'
    await withoutTenant(async (tx) => {
      await tx.delete(schema.userScopes).where(eq(schema.userScopes.userId, TARGET_A))
      await tx.insert(schema.userScopes).values({
        tenantId: TENANT_A,
        userId: TARGET_A,
        branchId: BRANCH_WEST,
        createdBy: OWNER_A,
      })
      await tx
        .update(schema.users)
        .set({ accessMode: 'scoped', updatedAt: new Date(currentVersion) })
        .where(eq(schema.users.id, TARGET_A))
    })

    const scopeRowsBefore = await readUserScopeRows(TARGET_A)
    const activityRowsBefore = await readScopeActivityLogRows(TARGET_A)

    const res = await putUserScope(
      scopeRequest(TARGET_A, {
        accessMode: 'company',
        activityIds: [],
        branchIds: [],
        expectedUpdatedAt: staleVersion,
      }),
      { params: Promise.resolve({ id: TARGET_A }) },
    )

    expect(res.status).toBe(409)
    expect(await readUserAccessMode(TARGET_A)).toBe('scoped')
    expect(await readUserBranchIds(TARGET_A)).toEqual([BRANCH_WEST])
    expect(await readUserUpdatedAt(TARGET_A)).toBe(currentVersion)
    expect(await readUserScopeRows(TARGET_A)).toEqual(scopeRowsBefore)
    expect(await readScopeActivityLogRows(TARGET_A)).toEqual(activityRowsBefore)
    expect(notifyUserScopeChanged).not.toHaveBeenCalled()
    expect(logAndBroadcast).not.toHaveBeenCalled()
  })

  it('keeps omitting expectedUpdatedAt backward-compatible', async () => {
    const res = await putUserScope(
      scopeRequest(TARGET_A, {
        accessMode: 'company',
        activityIds: [],
        branchIds: [],
      }),
      { params: Promise.resolve({ id: TARGET_A }) },
    )

    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      accessMode: string
      grants: unknown[]
      updatedAt?: string
    }
    expect(body.accessMode).toBe('company')
    expect(body.grants).toEqual([])
    expect(typeof body.updatedAt).toBe('string')
    expect(await readUserBranchIds(TARGET_A)).toEqual([])
  })

  it('refuses cross-tenant targets (404) and scoped callers (403)', async () => {
    const crossTenant = await putUserScope(
      scopeRequest(TARGET_B, {
        accessMode: 'scoped',
        activityIds: [],
        branchIds: [BRANCH_EAST],
      }),
      { params: Promise.resolve({ id: TARGET_B }) },
    )
    expect(crossTenant.status).toBe(404)

    mockAuthWithCompany.mockResolvedValueOnce(scopedCallerSession())
    const scopedRefusal = await putUserScope(
      scopeRequest(TARGET_A, {
        accessMode: 'scoped',
        activityIds: [],
        branchIds: [BRANCH_EAST],
      }),
      { params: Promise.resolve({ id: TARGET_A }) },
    )
    expect(scopedRefusal.status).toBe(403)
  })
})
