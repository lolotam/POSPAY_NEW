/** @jest-environment node */

/**
 * Station 1.7: verify that the NextAuth jwt callback in src/lib/auth/index.ts
 * refreshes token.businessType from the tenant row after the owner changes the
 * default activity to another business type.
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
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

type JwtCallback = (params: {
  token: Record<string, unknown>
  user?: Record<string, unknown>
  trigger?: string
  session?: Record<string, unknown>
}) => Promise<Record<string, unknown>>

let capturedJwtCallback: JwtCallback | undefined
const mockAuthFn = jest.fn()

// Mock the third-party next-auth SDK boundary (ESM in node_modules) to capture callbacks.jwt
jest.mock('next-auth', () => ({
  __esModule: true,
  default: (config: { callbacks?: { jwt?: JwtCallback } }) => {
    capturedJwtCallback = config.callbacks?.jwt
    return {
      handlers: {},
      signIn: jest.fn(),
      signOut: jest.fn(),
      auth: (...args: unknown[]) => mockAuthFn(...args),
    }
  },
}))

jest.mock('next-auth/providers/credentials', () => ({
  __esModule: true,
  default: (config: unknown) => config,
}))

import '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { PATCH as updateActivity } from '@/app/api/activities/[id]/route'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const ACT_RETAIL_ID = '33333333-3333-4333-8333-111111111111'
const ACT_RESTAURANT_ID = '33333333-3333-4333-8333-222222222222'

describe('auth jwt callback refreshes businessType on default activity change (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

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

    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({
        id: TENANT_ID,
        name: 'Session Sync Co',
        slug: 'session-sync',
        email: 'owner@example.com',
        businessType: 'retail',
        status: 'active',
      })
      await tx.insert(schema.users).values({
        id: USER_ID,
        tenantId: TENANT_ID,
        email: 'owner@example.com',
        passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
        fullName: 'Owner',
        role: 'owner',
        isActive: true,
      })
      await tx.insert(schema.activities).values([
        {
          id: ACT_RETAIL_ID,
          tenantId: TENANT_ID,
          name: 'Retail',
          businessType: 'retail',
          isDefault: true,
          isActive: true,
        },
        {
          id: ACT_RESTAURANT_ID,
          tenantId: TENANT_ID,
          name: 'Restaurant',
          businessType: 'restaurant',
          isDefault: false,
          isActive: true,
        },
      ])
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  it('updates token.businessType from the tenant row after switching the default activity', async () => {
    expect(capturedJwtCallback).toBeDefined()

    mockAuthFn.mockResolvedValue({
      user: {
        id: USER_ID,
        accountId: null,
        email: 'owner@example.com',
        name: 'Owner',
        role: 'owner',
        tenantId: TENANT_ID,
        tenantSlug: 'session-sync',
        tenantName: 'Session Sync Co',
        businessType: 'retail',
        aiEnabled: false,
        isSuperAdmin: false,
        isOwner: true,
        mode: 'company',
      },
    })

    const initialToken = await capturedJwtCallback!({
      token: {
        id: USER_ID,
        tenantId: TENANT_ID,
        businessType: 'retail',
        iat: Math.floor(Date.now() / 1000),
      },
    })
    expect(initialToken.businessType).toBe('retail')
    expect(initialToken.invalid).toBeFalsy()

    const patchRes = await updateActivity(
      new NextRequest(`http://localhost/api/activities/${ACT_RESTAURANT_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ makeDefault: true }),
      }),
      { params: Promise.resolve({ id: ACT_RESTAURANT_ID }) }
    )
    expect(patchRes.status).toBe(200)

    const refreshedToken = await capturedJwtCallback!({
      token: { ...initialToken },
    })
    expect(refreshedToken.businessType).toBe('restaurant')
    expect(refreshedToken.invalid).toBeFalsy()
  })
})
