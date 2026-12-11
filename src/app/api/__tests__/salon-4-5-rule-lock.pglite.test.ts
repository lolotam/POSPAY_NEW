/** @jest-environment node */

/**
 * Station 4.5, heavy review round 1, finding P0-1: every mutation of a salon
 * commission rule takes the exclusive side of the tenant rule lock before its
 * own head, staff or rule locks (docs/pospay/specs/salon-4-5-plan.md, section
 * 1.2, item 1).
 *
 * The routes are the real ones. The statements each one issues inside its
 * tenant transaction are captured, and the test asserts that the exclusive
 * advisory lock of namespace 45 is issued before the statement that writes the
 * rule.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let statements: string[] = []

type QueryConfig = string | { text: string; values?: unknown[]; rowMode?: 'array' }

let testPool: {
  connect: () => Promise<{
    query: (queryOrText: QueryConfig, values?: unknown[]) => Promise<unknown>
    release: () => void
  }>
  query: (queryOrText: QueryConfig, values?: unknown[]) => Promise<unknown>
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
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { POST as createPlan } from '@/app/api/commission-plans/route'
import { PUT as updatePlan, DELETE as deletePlan } from '@/app/api/commission-plans/[id]/route'
import { POST as createVersion } from '@/app/api/commission-plans/[id]/versions/route'
import { POST as applyAll } from '@/app/api/commission-plans/[id]/versions/apply-all/route'
import { POST as createOverride } from '@/app/api/commission-service-overrides/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111114601'
const OWNER = 'dddd1111-1111-4111-8111-111111114601'
const STAFF = 'dddd2222-2222-4222-8222-111111114602'
const SERVICE = 'ffff1111-1111-4111-8111-111111114601'
const PLAN_ID = '9999aaaa-1111-4111-8111-111111114601'
const VERSION_ID = '9999bbbb-1111-4111-8111-111111114602'

function planBody() {
  return {
    base: { enabled: true, calc: { kind: 'PCT' as const, bps: 1000 } },
    tiers: { enabled: false as const },
    package_sale: { enabled: false as const },
    commissionableLines: 'services' as const,
  }
}

function actAsOwner() {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: OWNER,
      accountId: null,
      email: 'owner@salon45.test',
      name: 'Owner',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'salon-45-lock',
      tenantName: 'Salon 4.5 lock',
      businessType: 'salon',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(OWNER)
}

function makeRequest(url: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

function params(id: string) {
  return { params: Promise.resolve({ id }) }
}

/** The exclusive advisory lock of the salon rule namespace, and nothing else. */
const EXCLUSIVE_RULE_LOCK = /pg_advisory_xact_lock\(/
const SHARED_RULE_LOCK = /pg_advisory_xact_lock_shared\(/

function expectExclusiveRuleLockBefore(write: RegExp) {
  const lockAt = statements.findIndex(
    (text) => EXCLUSIVE_RULE_LOCK.test(text) && !SHARED_RULE_LOCK.test(text),
  )
  const writeAt = statements.findIndex((text) => write.test(text))
  expect(lockAt).toBeGreaterThanOrEqual(0)
  expect(writeAt).toBeGreaterThan(lockAt)
  expect(statements.some((text) => SHARED_RULE_LOCK.test(text))).toBe(false)
}

describe('station 4.5 round 1: the administration of the rules takes the exclusive rule lock (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)

    testPool = {
      connect: async () => {
        const client = await basePool.connect()
        return {
          release: () => client.release(),
          async query(queryOrText: QueryConfig, values?: unknown[]) {
            statements.push(typeof queryOrText === 'string' ? queryOrText : queryOrText.text)
            return client.query(queryOrText, values)
          },
        }
      },
      async query(queryOrText: QueryConfig, values?: unknown[]) {
        const client = await testPool.connect()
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
        name: 'Salon 4.5 lock',
        slug: 'salon-45-lock',
        email: 'owner@salon45.test',
        businessType: 'salon',
        currency: 'KWD',
        taxRate: '0',
        taxInclusive: false,
        timezone: 'Asia/Kuwait',
      })
      await tx.insert(schema.users).values([
        { id: OWNER, tenantId: TENANT_ID, email: 'owner@lock45.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: STAFF, tenantId: TENANT_ID, email: 'staff@lock45.test', passwordHash: 'h', fullName: 'Staff', role: 'cashier', accessMode: 'company', isActive: true },
      ])
      await tx.insert(schema.items).values({
        id: SERVICE,
        tenantId: TENANT_ID,
        name: 'Cut',
        sellingPrice: '10.000',
        costPrice: '0',
        kind: 'service',
        durationMinutes: 30,
        trackStock: false,
        trackBatches: false,
        trackSerialNumbers: false,
      })
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    actAsOwner()
    await withoutTenant(async (tx) => {
      await tx.delete(schema.commissionServiceOverrides)
      await tx.delete(schema.commissionPlanVersions)
      await tx.delete(schema.commissionPlans)
      await tx.insert(schema.commissionPlans).values({
        id: PLAN_ID,
        tenantId: TENANT_ID,
        name: 'Lock plan',
        plan: planBody(),
      })
      await tx.insert(schema.commissionPlanVersions).values({
        id: VERSION_ID,
        tenantId: TENANT_ID,
        planId: PLAN_ID,
        userId: STAFF,
        version: 1,
        effectiveFrom: '2020-01-01',
        plan: planBody(),
      })
    })
    // Only the statements of the route under test are examined: the fixture
    // above writes the very tables the assertions look for.
    statements = []
  })

  it('takes the exclusive rule lock before it creates the head of a plan', async () => {
    const res = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Second plan',
        plan: planBody(),
      }),
    )
    expect(res.status).toBe(201)
    expectExclusiveRuleLockBefore(/insert into "commission_plans"/i)
  })

  it('takes the exclusive rule lock before it edits the head of a plan', async () => {
    const res = await updatePlan(
      makeRequest('http://localhost/api/commission-plans/plan', 'PUT', { name: 'Renamed plan' }),
      params(PLAN_ID),
    )
    expect(res.status).toBe(200)
    expectExclusiveRuleLockBefore(/update "commission_plans"/i)
  })

  it('takes the exclusive rule lock before it deletes the head of a plan', async () => {
    const res = await deletePlan(
      makeRequest('http://localhost/api/commission-plans/plan', 'DELETE'),
      params(PLAN_ID),
    )
    expect(res.status).toBe(409)
    expectExclusiveRuleLockBefore(/select .* from "commission_plans"/i)
  })

  it('takes the exclusive rule lock before it assigns a version to a staff member', async () => {
    const res = await createVersion(
      makeRequest('http://localhost/api/commission-plans/plan/versions', 'POST', {
        userId: STAFF,
        effectiveFrom: '2027-01-01',
        wholePeriod: false,
      }),
      params(PLAN_ID),
    )
    expect(res.status).toBe(201)
    expectExclusiveRuleLockBefore(/insert into "commission_plan_versions"/i)
  })

  it('takes the exclusive rule lock before it applies a plan to every staff member', async () => {
    const res = await applyAll(
      makeRequest('http://localhost/api/commission-plans/plan/versions/apply-all', 'POST', {
        effectiveFrom: '2027-02-01',
        wholePeriod: false,
      }),
      params(PLAN_ID),
    )
    expect(res.status).toBe(200)
    expectExclusiveRuleLockBefore(/insert into "commission_plan_versions"/i)
  })

  it('takes the exclusive rule lock before it creates a service override', async () => {
    const res = await createOverride(
      makeRequest('http://localhost/api/commission-service-overrides', 'POST', {
        userId: STAFF,
        serviceId: SERVICE,
        ruleKind: 'PCT',
        rulePctBps: 2000,
        effectiveFrom: '2027-01-01',
      }),
    )
    expect(res.status).toBe(201)
    expectExclusiveRuleLockBefore(/insert into "commission_service_overrides"/i)
  })
})
