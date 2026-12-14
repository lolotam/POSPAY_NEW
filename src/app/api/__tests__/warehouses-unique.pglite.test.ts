/** @jest-environment node */

/**
 * Migration 0169: one default stock location per company, and a code unique in
 * a company whatever its case, kept by the database itself. Another company
 * keeps its own default and may reuse the same code.
 */
/**
 * QA (auto service): `GET /api/warehouses?userOnly=true` lists the warehouses a
 * person works from. The owner (or anyone who manages the inventory) works
 * from every active warehouse, assigned or not; a cashier only from the
 * warehouses assigned to them.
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

jest.mock('@/lib/db/storage-quota', () => ({
  ...jest.requireActual('@/lib/db/storage-quota'),
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  ...jest.requireActual('@/lib/websocket/broadcast'),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { POST as createWarehouse } from '@/app/api/warehouses/route'
import { PUT as updateWarehouse } from '@/app/api/warehouses/[id]/route'
import { warehouseConflictResponse } from '@/lib/warehouses/unique-conflict'
import { sql } from 'drizzle-orm'

const TENANT_ID = '11111111-1111-4111-8111-1111111111d1'
const TENANT_2 = '11111111-1111-4111-8111-1111111111d2'
const OWNER_ID = '22222222-2222-4222-8222-2222222222d1'
const ACT_ID = '33333333-3333-4333-8333-3333333333d1'
const ACT_2 = '33333333-3333-4333-8333-3333333333d2'
const BRANCH_ID = '44444444-4444-4444-8444-4444444444d1'
const BRANCH_2 = '44444444-4444-4444-8444-4444444444d2'
const WH_MAIN = '55555555-5555-4555-8555-5555555555d1'
const WH_SECOND = '55555555-5555-4555-8555-5555555555d2'

function actAsOwner() {
  ;(authWithCompany as jest.Mock).mockResolvedValue({
    user: {
      id: OWNER_ID, accountId: null, email: 'owner@uq.test', name: 'Owner', role: 'owner',
      tenantId: TENANT_ID, tenantSlug: 'uq-test', tenantName: 'UQ Co', businessType: 'retail',
      aiEnabled: false, isSuperAdmin: false, isOwner: true, mode: 'company' as const,
    },
  })
  ;(resolveUserIdRequired as jest.Mock).mockResolvedValue(OWNER_ID)
}

/** The error a raw insert raises, or null when it goes through. */
async function insertError(values: typeof schema.warehouses.$inferInsert): Promise<{ code?: string; constraint?: string } | null> {
  try {
    await withoutTenant(tx => tx.insert(schema.warehouses).values(values))
    return null
  } catch (error) {
    let cause: unknown = error
    while (cause && typeof cause === 'object' && !(cause as { code?: string }).code) cause = (cause as { cause?: unknown }).cause
    return (cause as { code?: string; constraint?: string }) ?? {}
  }
}

async function defaultsOf(tenantId: string): Promise<string[]> {
  const rows = await withoutTenant(tx => tx.select({ id: schema.warehouses.id }).from(schema.warehouses)
    .where(sql`${schema.warehouses.tenantId} = ${tenantId} AND ${schema.warehouses.isDefault}`))
  return rows.map(row => row.id)
}

describe('unique default and code of a stock location (migration 0169, PGlite)', () => {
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
      for (const [tenantId, actId, branchId, slug] of [[TENANT_ID, ACT_ID, BRANCH_ID, 'uq-test'], [TENANT_2, ACT_2, BRANCH_2, 'uq-other']]) {
        await tx.insert(schema.tenants).values({ id: tenantId, name: slug, slug, email: slug + '@uq.test' })
        await tx.insert(schema.activities).values({ id: actId, tenantId, name: 'Main', businessType: 'retail', isDefault: true, isActive: true })
        await tx.insert(schema.branches).values({ id: branchId, tenantId, activityId: actId, name: 'Main', code: 'BR-M', isDefault: true, isActive: true })
      }
      await tx.insert(schema.warehouses).values([
        { id: WH_MAIN, tenantId: TENANT_ID, branchId: BRANCH_ID, name: 'Main WH', code: 'WH-MAIN', isDefault: true, isActive: true },
        { id: WH_SECOND, tenantId: TENANT_ID, branchId: BRANCH_ID, name: 'Second WH', code: 'WH-SECOND', isDefault: false, isActive: true },
      ])
      await tx.insert(schema.users).values({ id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@uq.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true })
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  it('refuses a second default stock location in the same company', async () => {
    expect(await insertError({ tenantId: TENANT_ID, branchId: BRANCH_ID, name: 'Other', code: 'WH-OTHER', isDefault: true })).toEqual(
      expect.objectContaining({ code: '23505', constraint: 'uq_warehouses_tenant_default' }))
    expect(await defaultsOf(TENANT_ID)).toEqual([WH_MAIN])
  })

  it('refuses a code that differs only in case in the same company', async () => {
    expect(await insertError({ tenantId: TENANT_ID, branchId: BRANCH_ID, name: 'Copy', code: 'wh-main', isDefault: false })).toEqual(
      expect.objectContaining({ code: '23505', constraint: 'uq_warehouses_tenant_code_lower' }))
  })

  it('lets another company keep its own default and reuse the same code', async () => {
    expect(await insertError({ tenantId: TENANT_2, branchId: BRANCH_2, name: 'Main WH', code: 'WH-MAIN', isDefault: true })).toBeNull()
    expect(await defaultsOf(TENANT_2)).toHaveLength(1)
    expect(await defaultsOf(TENANT_ID)).toEqual([WH_MAIN])
  })

  it('moves the default with PUT, leaving exactly one default and the other company untouched', async () => {
    actAsOwner()
    const res = await updateWarehouse(
      new NextRequest('http://localhost/api/warehouses/' + WH_SECOND, {
        method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Second WH', code: 'WH-SECOND', isDefault: true }),
      }),
      { params: Promise.resolve({ id: WH_SECOND }) },
    )
    expect(res.status).toBe(200)
    expect(await defaultsOf(TENANT_ID)).toEqual([WH_SECOND])
    expect(await defaultsOf(TENANT_2)).toHaveLength(1)
  })

  it('answers a repeated code in another case with the 400 of the code check', async () => {
    actAsOwner()
    const res = await createWarehouse(new NextRequest('http://localhost/api/warehouses', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Copy', code: 'wh-second' }),
    }))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'A warehouse with this code already exists' })
  })

  it('accepts A_1 next to AX1 in the code check, as the code index does (no wildcard)', async () => {
    actAsOwner()
    await withoutTenant(tx => tx.insert(schema.warehouses).values({ tenantId: TENANT_ID, branchId: BRANCH_ID, name: 'AX', code: 'AX1' }))
    const res = await createWarehouse(new NextRequest('http://localhost/api/warehouses', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'A under', code: 'A_1' }),
    }))
    expect([res.status, await res.json()]).toEqual([200, expect.objectContaining({ code: 'A_1' })])
  })
})

describe('warehouseConflictResponse', () => {
  const violation = (constraint: string) => ({ message: 'wrapped', cause: { code: '23505', constraint } })

  it('maps the code index to the 400 of the code check', async () => {
    const res = warehouseConflictResponse(violation('uq_warehouses_tenant_code_lower'))!
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'A warehouse with this code already exists' })
  })

  it('maps the default index to a 409 that asks for a retry', async () => {
    const res = warehouseConflictResponse(violation('uq_warehouses_tenant_default'))!
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('DEFAULT_CHANGED')
  })

  it('leaves every other unique violation alone', () => {
    expect(warehouseConflictResponse(violation('users_email_unique'))).toBeUndefined()
    expect(warehouseConflictResponse(new Error('boom'))).toBeUndefined()
  })
})
