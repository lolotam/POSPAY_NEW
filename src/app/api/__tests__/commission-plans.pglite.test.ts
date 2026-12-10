/** @jest-environment node */

import fs from 'node:fs'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let queryIntercept: ((sqlText: string) => void) | null = null
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[],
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
import {
  GET as listPlans,
  POST as createPlan,
} from '@/app/api/commission-plans/route'
import {
  GET as getPlan,
  PUT as updatePlan,
  DELETE as deletePlan,
} from '@/app/api/commission-plans/[id]/route'
import {
  GET as listPlanVersions,
  POST as createPlanVersion,
} from '@/app/api/commission-plans/[id]/versions/route'
import { POST as applyAllPlanVersions } from '@/app/api/commission-plans/[id]/versions/apply-all/route'
import { GET as getPlanVersion } from '@/app/api/commission-plan-versions/[id]/route'
import {
  GET as listOverrides,
  POST as createOverride,
} from '@/app/api/commission-service-overrides/route'
import { DELETE as deleteOverride } from '@/app/api/commission-service-overrides/[id]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_A = '11111111-1111-4111-8111-111111114401'
const TENANT_B = '22222222-2222-4222-8222-222222224402'

const USER_A_OWNER = 'aaaa1111-1111-4111-8111-111111114401'
const USER_A_CASHIER = 'aaaa2222-2222-4222-8222-111111114402'
const USER_A_STAFF_1 = 'aaaa3333-3333-4333-8333-111111114403'
const USER_A_STAFF_2 = 'aaaa4444-4444-4444-8444-111111114404'
const USER_A_INACTIVE = 'aaaa5555-5555-4555-8555-111111114405'
const USER_B_OWNER = 'bbbb1111-1111-4111-8111-222222224401'
const UNKNOWN_USER_ID = '99999999-9999-4999-8999-999999994499'
const DUMMY_UUID = '88888888-8888-4888-8888-888888884488'

const SERVICE_A_ID = 'cccc1111-1111-4111-8111-111111114401'
const PRODUCT_A_ID = 'cccc2222-2222-4222-8222-111111114402'

function actAs(
  userId: string,
  tenantId: string,
  role: 'owner' | 'manager' | 'cashier' = 'owner',
) {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@salon44.test`,
      name: 'Actor',
      role,
      tenantId,
      tenantSlug: tenantId === TENANT_A ? 'salon-44-a' : 'salon-44-b',
      tenantName: tenantId === TENANT_A ? 'Salon 4.4 A' : 'Salon 4.4 B',
      businessType: 'salon',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

function makeRequest(url: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

function validPlanBody(bps = 1500) {
  return {
    base: { enabled: true, calc: { kind: 'PCT', bps } },
    tiers: { enabled: false },
    package_sale: { enabled: false },
  }
}

async function applyDraft44Migration(db: PGliteType) {
  const draftPath = path.join(
    process.cwd(),
    'docs',
    'pospay',
    'specs',
    'salon-4-4-migration.draft.sql',
  )
  const statements = fs
    .readFileSync(draftPath, 'utf8')
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter(Boolean)

  for (const statement of statements) {
    await db.exec(statement)
  }
}

async function seedCleanState() {
  queryIntercept = null
  await withoutTenant(async (tx) => {
    await tx.delete(schema.commissionServiceOverrides)
    await tx.delete(schema.commissionPlanVersions)
    await tx.delete(schema.commissionPlans)

    await tx
      .update(schema.users)
      .set({ isActive: true })
      .where(eq(schema.users.tenantId, TENANT_A))
    await tx
      .update(schema.users)
      .set({ isActive: false })
      .where(eq(schema.users.id, USER_A_INACTIVE))
  })
}

describe('4.4 salon commission rules API routes (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pglite = await createMigratedPglite()
    await applyDraft44Migration(pglite)

    const basePool = pgliteAsPool(pglite)
    const wrapClient = (client: Awaited<ReturnType<typeof basePool.connect>>) => ({
      ...client,
      async query(
        queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        values?: unknown[],
      ) {
        const sqlText = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        queryIntercept?.(sqlText)
        return client.query(queryOrText, values)
      },
    })

    testPool = {
      connect: async () => wrapClient(await basePool.connect()),
      async query(queryOrText, values) {
        const client = wrapClient(await basePool.connect())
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
      await tx.insert(schema.tenants).values([
        {
          id: TENANT_A,
          name: 'Salon 4.4 A',
          slug: 'salon-44-a',
          email: 'a@salon44.test',
          businessType: 'salon',
          currency: 'KWD',
        },
        {
          id: TENANT_B,
          name: 'Salon 4.4 B',
          slug: 'salon-44-b',
          email: 'b@salon44.test',
          businessType: 'salon',
          currency: 'KWD',
        },
      ])

      await tx.insert(schema.users).values([
        {
          id: USER_A_OWNER,
          tenantId: TENANT_A,
          email: 'owner@a44.test',
          passwordHash: 'h',
          fullName: 'Owner A',
          role: 'owner',
          accessMode: 'company',
          isActive: true,
        },
        {
          id: USER_A_CASHIER,
          tenantId: TENANT_A,
          email: 'cashier@a44.test',
          passwordHash: 'h',
          fullName: 'Cashier A',
          role: 'cashier',
          accessMode: 'company',
          isActive: true,
        },
        {
          id: USER_A_STAFF_1,
          tenantId: TENANT_A,
          email: 'staff1@a44.test',
          passwordHash: 'h',
          fullName: 'Staff One',
          role: 'cashier',
          accessMode: 'company',
          isActive: true,
        },
        {
          id: USER_A_STAFF_2,
          tenantId: TENANT_A,
          email: 'staff2@a44.test',
          passwordHash: 'h',
          fullName: 'Staff Two',
          role: 'cashier',
          accessMode: 'company',
          isActive: true,
        },
        {
          id: USER_A_INACTIVE,
          tenantId: TENANT_A,
          email: 'inactive@a44.test',
          passwordHash: 'h',
          fullName: 'Inactive Staff',
          role: 'cashier',
          accessMode: 'company',
          isActive: false,
        },
        {
          id: USER_B_OWNER,
          tenantId: TENANT_B,
          email: 'owner@b44.test',
          passwordHash: 'h',
          fullName: 'Owner B',
          role: 'owner',
          accessMode: 'company',
          isActive: true,
        },
      ])

      await tx.insert(schema.items).values([
        {
          id: SERVICE_A_ID,
          tenantId: TENANT_A,
          name: 'Hair Cut',
          sellingPrice: '15.000',
          costPrice: '0',
          kind: 'service',
          durationMinutes: 45,
          trackStock: false,
          trackBatches: false,
          trackSerialNumbers: false,
        },
        {
          id: PRODUCT_A_ID,
          tenantId: TENANT_A,
          name: 'Shampoo Bottle',
          sellingPrice: '8.000',
          costPrice: '4.000',
          kind: 'product',
          trackStock: false,
          trackBatches: false,
          trackSerialNumbers: false,
        },
      ])
    })
  }, 240_000)

  beforeEach(async () => {
    await seedCleanState()
    actAs(USER_A_OWNER, TENANT_A, 'owner')
  })

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  it('refuses with 403 when caller lacks manageCommissions permission', async () => {
    actAs(USER_A_CASHIER, TENANT_A, 'cashier')

    const responses = await Promise.all([
      listPlans(makeRequest('http://localhost/api/commission-plans', 'GET')),
      createPlan(
        makeRequest('http://localhost/api/commission-plans', 'POST', {
          name: 'No Perm Plan',
          plan: validPlanBody(),
        }),
      ),
      getPlan(makeRequest(`http://localhost/api/commission-plans/${DUMMY_UUID}`, 'GET'), {
        params: Promise.resolve({ id: DUMMY_UUID }),
      }),
      updatePlan(
        makeRequest(`http://localhost/api/commission-plans/${DUMMY_UUID}`, 'PUT', {
          name: 'Updated',
        }),
        { params: Promise.resolve({ id: DUMMY_UUID }) },
      ),
      deletePlan(makeRequest(`http://localhost/api/commission-plans/${DUMMY_UUID}`, 'DELETE'), {
        params: Promise.resolve({ id: DUMMY_UUID }),
      }),
      listPlanVersions(
        makeRequest(`http://localhost/api/commission-plans/${DUMMY_UUID}/versions`, 'GET'),
        { params: Promise.resolve({ id: DUMMY_UUID }) },
      ),
      createPlanVersion(
        makeRequest(`http://localhost/api/commission-plans/${DUMMY_UUID}/versions`, 'POST', {
          userId: USER_A_STAFF_1,
          effectiveFrom: '2026-12-15',
          wholePeriod: false,
        }),
        { params: Promise.resolve({ id: DUMMY_UUID }) },
      ),
      applyAllPlanVersions(
        makeRequest(
          `http://localhost/api/commission-plans/${DUMMY_UUID}/versions/apply-all`,
          'POST',
          { effectiveFrom: '2026-12-15', wholePeriod: false },
        ),
        { params: Promise.resolve({ id: DUMMY_UUID }) },
      ),
      getPlanVersion(
        makeRequest(`http://localhost/api/commission-plan-versions/${DUMMY_UUID}`, 'GET'),
        { params: Promise.resolve({ id: DUMMY_UUID }) },
      ),
      listOverrides(makeRequest('http://localhost/api/commission-service-overrides', 'GET')),
      createOverride(
        makeRequest('http://localhost/api/commission-service-overrides', 'POST', {
          userId: USER_A_STAFF_1,
          serviceId: SERVICE_A_ID,
          ruleKind: 'PCT',
          rulePctBps: 1500,
          effectiveFrom: '2026-12-15',
        }),
      ),
      deleteOverride(
        makeRequest(`http://localhost/api/commission-service-overrides/${DUMMY_UUID}`, 'DELETE'),
        { params: Promise.resolve({ id: DUMMY_UUID }) },
      ),
    ])

    for (const res of responses) {
      expect(res.status).toBe(403)
    }
  })

  it('creates a valid commission plan and returns 201', async () => {
    const res = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Stylist Standard',
        description: '15% per service',
        plan: validPlanBody(1500),
      }),
    )

    expect(res.status).toBe(201)
    const created = (await res.json()) as {
      id: string
      name: string
      isActive: boolean
      createdBy: string
      plan: ReturnType<typeof validPlanBody>
    }
    expect(created.name).toBe('Stylist Standard')
    expect(created.isActive).toBe(true)
    expect(created.createdBy).toBe(USER_A_OWNER)
    expect(created.plan).toEqual(validPlanBody(1500))

    const detailRes = await getPlan(
      makeRequest(`http://localhost/api/commission-plans/${created.id}`, 'GET'),
      { params: Promise.resolve({ id: created.id }) },
    )
    expect(detailRes.status).toBe(200)
    const detail = (await detailRes.json()) as { id: string; versionCount: number }
    expect(detail.id).toBe(created.id)
    expect(detail.versionCount).toBe(0)
  })

  it('lists the plans with the number of the staff on every plan', async () => {
    const planRes = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Counted Plan',
        plan: validPlanBody(1500),
      }),
    )
    const plan = (await planRes.json()) as { id: string }

    const otherRes = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Empty Plan',
        plan: validPlanBody(1000),
      }),
    )
    const other = (await otherRes.json()) as { id: string }

    // Two versions of one staff member and one version of another: the count
    // is the number of the staff, not the number of the versions.
    for (const [userId, effectiveFrom] of [
      [USER_A_STAFF_1, '2026-12-01'],
      [USER_A_STAFF_1, '2026-12-10'],
      [USER_A_STAFF_2, '2026-12-01'],
    ] as const) {
      const verRes = await createPlanVersion(
        makeRequest(`http://localhost/api/commission-plans/${plan.id}/versions`, 'POST', {
          userId,
          effectiveFrom,
          wholePeriod: false,
        }),
        { params: Promise.resolve({ id: plan.id }) },
      )
      expect(verRes.status).toBe(201)
    }

    const listRes = await listPlans(makeRequest('http://localhost/api/commission-plans', 'GET'))
    expect(listRes.status).toBe(200)
    const body = (await listRes.json()) as {
      data: Array<{ id: string; staffCount: number }>
    }
    const counted = body.data.find((row) => row.id === plan.id)
    const empty = body.data.find((row) => row.id === other.id)
    expect(counted?.staffCount).toBe(2)
    expect(empty?.staffCount).toBe(0)
  })

  it('refuses an invalid plan body with 400 COMMISSION_PLAN_INVALID', async () => {
    const res = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Bad Descending Tiers',
        plan: {
          base: { enabled: false },
          tiers: {
            enabled: true,
            mode: 'MARGINAL',
            accumulator: 'AMOUNT',
            steps: [
              { from: { kind: 'AMOUNT', value: '500.000' }, calc: { kind: 'PCT', bps: 1000 } },
              { from: { kind: 'AMOUNT', value: '100.000' }, calc: { kind: 'PCT', bps: 2000 } },
            ],
          },
          package_sale: { enabled: false },
        },
      }),
    )

    expect(res.status).toBe(400)
    const body = (await res.json()) as { code: string; reason: string }
    expect(body.code).toBe('COMMISSION_PLAN_INVALID')
    expect(body.reason).toBe('STEPS_NOT_ASCENDING')

    await withoutTenant(async (tx) => {
      expect(await tx.select().from(schema.commissionPlans)).toHaveLength(0)
    })
  })

  it('refuses SALARY_MULTIPLE threshold with 400 COMMISSION_PLAN_INVALID (Q3)', async () => {
    const res = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Salary Multiple Plan',
        plan: {
          base: { enabled: false },
          tiers: {
            enabled: true,
            mode: 'MARGINAL',
            accumulator: 'AMOUNT',
            steps: [
              { from: { kind: 'SALARY_MULTIPLE', value: '2.00' }, calc: { kind: 'PCT', bps: 1500 } },
            ],
          },
          package_sale: { enabled: false },
        },
      }),
    )

    expect(res.status).toBe(400)
    const body = (await res.json()) as { code: string; reason: string }
    expect(body.code).toBe('COMMISSION_PLAN_INVALID')
    expect(body.reason).toBe('SALARY_MULTIPLE_UNSUPPORTED')
  })

  it('refuses duplicate plan name within the tenant with 409', async () => {
    const first = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Unique Plan Name',
        plan: validPlanBody(1000),
      }),
    )
    expect(first.status).toBe(201)

    const dup = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Unique Plan Name',
        plan: validPlanBody(2000),
      }),
    )
    expect(dup.status).toBe(409)
    const body = (await dup.json()) as { code: string }
    expect(body.code).toBe('COMMISSION_PLAN_NAME_EXISTS')
  })

  it('PUT head updates draft without changing existing frozen versions (Q4)', async () => {
    const planRes = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Draft Head Plan',
        plan: validPlanBody(1000),
      }),
    )
    const plan = (await planRes.json()) as { id: string }

    const verRes = await createPlanVersion(
      makeRequest(`http://localhost/api/commission-plans/${plan.id}/versions`, 'POST', {
        userId: USER_A_STAFF_1,
        effectiveFrom: '2026-12-01',
        wholePeriod: false,
      }),
      { params: Promise.resolve({ id: plan.id }) },
    )
    expect(verRes.status).toBe(201)
    const version = (await verRes.json()) as { id: string }

    const putRes = await updatePlan(
      makeRequest(`http://localhost/api/commission-plans/${plan.id}`, 'PUT', {
        plan: validPlanBody(2500),
      }),
      { params: Promise.resolve({ id: plan.id }) },
    )
    expect(putRes.status).toBe(200)
    const updated = (await putRes.json()) as {
      draft: boolean
      versionsAffected: number
      versionCount: number
      plan: ReturnType<typeof validPlanBody>
    }
    expect(updated.draft).toBe(true)
    expect(updated.versionsAffected).toBe(0)
    expect(updated.versionCount).toBe(1)
    expect(updated.plan).toEqual(validPlanBody(2500))

    const getVerRes = await getPlanVersion(
      makeRequest(`http://localhost/api/commission-plan-versions/${version.id}`, 'GET'),
      { params: Promise.resolve({ id: version.id }) },
    )
    expect(getVerRes.status).toBe(200)
    const storedVersion = (await getVerRes.json()) as { plan: ReturnType<typeof validPlanBody> }
    expect(storedVersion.plan).toEqual(validPlanBody(1000))
  })

  it('refuses DELETE on a plan that has versions with 409', async () => {
    const planRes = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Plan With Version',
        plan: validPlanBody(1200),
      }),
    )
    const plan = (await planRes.json()) as { id: string }

    const verRes = await createPlanVersion(
      makeRequest(`http://localhost/api/commission-plans/${plan.id}/versions`, 'POST', {
        userId: USER_A_STAFF_1,
        effectiveFrom: '2026-12-01',
        wholePeriod: false,
      }),
      { params: Promise.resolve({ id: plan.id }) },
    )
    expect(verRes.status).toBe(201)

    const delRes = await deletePlan(
      makeRequest(`http://localhost/api/commission-plans/${plan.id}`, 'DELETE'),
      { params: Promise.resolve({ id: plan.id }) },
    )
    expect(delRes.status).toBe(409)
    const body = (await delRes.json()) as { code: string }
    expect(body.code).toBe('COMMISSION_PLAN_HAS_VERSIONS')
  })

  it('creates version for active staff and refuses unknown or other-tenant user', async () => {
    const planRes = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Version Target Plan',
        plan: validPlanBody(1000),
      }),
    )
    const plan = (await planRes.json()) as { id: string }

    const okRes = await createPlanVersion(
      makeRequest(`http://localhost/api/commission-plans/${plan.id}/versions`, 'POST', {
        userId: USER_A_STAFF_1,
        effectiveFrom: '2026-12-10',
        wholePeriod: true,
      }),
      { params: Promise.resolve({ id: plan.id }) },
    )
    expect(okRes.status).toBe(201)
    const created = (await okRes.json()) as { id: string; version: number; userId: string }
    expect(created.version).toBe(1)
    expect(created.userId).toBe(USER_A_STAFF_1)

    const readRes = await getPlanVersion(
      makeRequest(`http://localhost/api/commission-plan-versions/${created.id}`, 'GET'),
      { params: Promise.resolve({ id: created.id }) },
    )
    expect(readRes.status).toBe(200)
    const readBody = (await readRes.json()) as { effectiveFrom: string; wholePeriod: boolean }
    expect(readBody.effectiveFrom).toBe('2026-12-10')
    expect(readBody.wholePeriod).toBe(true)

    const unknownRes = await createPlanVersion(
      makeRequest(`http://localhost/api/commission-plans/${plan.id}/versions`, 'POST', {
        userId: UNKNOWN_USER_ID,
        effectiveFrom: '2026-12-10',
        wholePeriod: false,
      }),
      { params: Promise.resolve({ id: plan.id }) },
    )
    expect(unknownRes.status).toBe(404)
    expect(((await unknownRes.json()) as { code: string }).code).toBe('COMMISSION_STAFF_NOT_FOUND')

    const otherTenantRes = await createPlanVersion(
      makeRequest(`http://localhost/api/commission-plans/${plan.id}/versions`, 'POST', {
        userId: USER_B_OWNER,
        effectiveFrom: '2026-12-10',
        wholePeriod: false,
      }),
      { params: Promise.resolve({ id: plan.id }) },
    )
    expect(otherTenantRes.status).toBe(404)
    expect(((await otherTenantRes.json()) as { code: string }).code).toBe(
      'COMMISSION_STAFF_NOT_FOUND',
    )
  })

  it('refuses duplicate version for same (plan, staff, effectiveFrom) with 409', async () => {
    const planRes = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Dup Version Plan',
        plan: validPlanBody(1000),
      }),
    )
    const plan = (await planRes.json()) as { id: string }

    const first = await createPlanVersion(
      makeRequest(`http://localhost/api/commission-plans/${plan.id}/versions`, 'POST', {
        userId: USER_A_STAFF_1,
        effectiveFrom: '2026-12-15',
        wholePeriod: false,
      }),
      { params: Promise.resolve({ id: plan.id }) },
    )
    expect(first.status).toBe(201)

    const dup = await createPlanVersion(
      makeRequest(`http://localhost/api/commission-plans/${plan.id}/versions`, 'POST', {
        userId: USER_A_STAFF_1,
        effectiveFrom: '2026-12-15',
        wholePeriod: true,
      }),
      { params: Promise.resolve({ id: plan.id }) },
    )
    expect(dup.status).toBe(409)
    expect(((await dup.json()) as { code: string }).code).toBe('COMMISSION_VERSION_EXISTS')
  })

  it('apply-all creates one per staff on the plan, skips existing (user,effective_from) and inactive, in a single transaction', async () => {
    const planRes = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Bulk Apply Plan',
        plan: validPlanBody(1000),
      }),
    )
    const plan = (await planRes.json()) as { id: string }

    // Seed initial versions on the plan: staff 1, staff 2, and a staff member later deactivated.
    await withoutTenant(async (tx) => {
      await tx
        .update(schema.users)
        .set({ isActive: true })
        .where(eq(schema.users.id, USER_A_INACTIVE))
    })

    for (const userId of [USER_A_STAFF_1, USER_A_STAFF_2, USER_A_INACTIVE]) {
      const res = await createPlanVersion(
        makeRequest(`http://localhost/api/commission-plans/${plan.id}/versions`, 'POST', {
          userId,
          effectiveFrom: '2026-12-01',
          wholePeriod: false,
        }),
        { params: Promise.resolve({ id: plan.id }) },
      )
      expect(res.status).toBe(201)
    }

    // Staff 2 already has a version on the target date 2026-12-20; USER_A_INACTIVE is deactivated.
    const existingTargetRes = await createPlanVersion(
      makeRequest(`http://localhost/api/commission-plans/${plan.id}/versions`, 'POST', {
        userId: USER_A_STAFF_2,
        effectiveFrom: '2026-12-20',
        wholePeriod: false,
      }),
      { params: Promise.resolve({ id: plan.id }) },
    )
    expect(existingTargetRes.status).toBe(201)

    await withoutTenant(async (tx) => {
      await tx
        .update(schema.users)
        .set({ isActive: false })
        .where(eq(schema.users.id, USER_A_INACTIVE))
    })

    // Update the plan head, then apply-all for 2026-12-20.
    const putRes = await updatePlan(
      makeRequest(`http://localhost/api/commission-plans/${plan.id}`, 'PUT', {
        plan: validPlanBody(2000),
      }),
      { params: Promise.resolve({ id: plan.id }) },
    )
    expect(putRes.status).toBe(200)

    const applyRes = await applyAllPlanVersions(
      makeRequest(`http://localhost/api/commission-plans/${plan.id}/versions/apply-all`, 'POST', {
        effectiveFrom: '2026-12-20',
        wholePeriod: true,
      }),
      { params: Promise.resolve({ id: plan.id }) },
    )
    expect(applyRes.status).toBe(200)
    const applyBody = (await applyRes.json()) as {
      created: Array<{ userId: string; versionId: string; version: number }>
      skipped: Array<{ userId: string; reason: string }>
    }
    expect(applyBody.created).toHaveLength(1)
    expect(applyBody.created[0].userId).toBe(USER_A_STAFF_1)
    expect(applyBody.created[0].version).toBe(2)
    expect(applyBody.skipped).toEqual(
      expect.arrayContaining([
        { userId: USER_A_STAFF_2, reason: 'VERSION_EXISTS' },
        { userId: USER_A_INACTIVE, reason: 'INACTIVE_STAFF' },
      ]),
    )
    expect(applyBody.skipped).toHaveLength(2)

    const appliedVerRes = await getPlanVersion(
      makeRequest(
        `http://localhost/api/commission-plan-versions/${applyBody.created[0].versionId}`,
        'GET',
      ),
      { params: Promise.resolve({ id: applyBody.created[0].versionId }) },
    )
    expect(appliedVerRes.status).toBe(200)
    expect(((await appliedVerRes.json()) as { plan: ReturnType<typeof validPlanBody> }).plan).toEqual(
      validPlanBody(2000),
    )

    // Single transaction check: fail the 2nd insert in the next apply-all and verify the 1st rolls back.
    const versionsBeforeFailure = await withoutTenant(async (tx) =>
      tx.select().from(schema.commissionPlanVersions),
    )
    let insertCount = 0
    queryIntercept = (sqlText) => {
      if (sqlText.includes('insert into "commission_plan_versions"')) {
        insertCount += 1
        if (insertCount === 2) {
          throw new Error('simulated mid-transaction failure')
        }
      }
    }

    const failedApplyRes = await applyAllPlanVersions(
      makeRequest(`http://localhost/api/commission-plans/${plan.id}/versions/apply-all`, 'POST', {
        effectiveFrom: '2026-12-25',
        wholePeriod: false,
      }),
      { params: Promise.resolve({ id: plan.id }) },
    )
    queryIntercept = null
    expect(failedApplyRes.status).toBe(500)

    const versionsAfterFailure = await withoutTenant(async (tx) =>
      tx.select().from(schema.commissionPlanVersions),
    )
    expect(versionsAfterFailure).toHaveLength(versionsBeforeFailure.length)
  })

  it('creates override, refuses duplicate (staff,service,effective_from) with 409 COMMISSION_OVERRIDE_EXISTS (Q5), and refuses non-service item', async () => {
    const okRes = await createOverride(
      makeRequest('http://localhost/api/commission-service-overrides', 'POST', {
        userId: USER_A_STAFF_1,
        serviceId: SERVICE_A_ID,
        ruleKind: 'PCT',
        rulePctBps: 2500,
        effectiveFrom: '2026-12-15',
      }),
    )
    expect(okRes.status).toBe(201)

    const dupRes = await createOverride(
      makeRequest('http://localhost/api/commission-service-overrides', 'POST', {
        userId: USER_A_STAFF_1,
        serviceId: SERVICE_A_ID,
        ruleKind: 'FIXED',
        ruleFixedAmount: '3.000',
        effectiveFrom: '2026-12-15',
      }),
    )
    expect(dupRes.status).toBe(409)
    expect(((await dupRes.json()) as { code: string }).code).toBe('COMMISSION_OVERRIDE_EXISTS')

    const productRes = await createOverride(
      makeRequest('http://localhost/api/commission-service-overrides', 'POST', {
        userId: USER_A_STAFF_1,
        serviceId: PRODUCT_A_ID,
        ruleKind: 'PCT',
        rulePctBps: 1000,
        effectiveFrom: '2026-12-15',
      }),
    )
    expect(productRes.status).toBe(400)
    expect(((await productRes.json()) as { code: string }).code).toBe('COMMISSION_SERVICE_INVALID')
  })

  it('refuses DELETE on override in effect and allows deleting a future override', async () => {
    const pastRes = await createOverride(
      makeRequest('http://localhost/api/commission-service-overrides', 'POST', {
        userId: USER_A_STAFF_1,
        serviceId: SERVICE_A_ID,
        ruleKind: 'ZERO',
        effectiveFrom: '2020-01-01',
      }),
    )
    expect(pastRes.status).toBe(201)
    const past = (await pastRes.json()) as { id: string }

    const futureRes = await createOverride(
      makeRequest('http://localhost/api/commission-service-overrides', 'POST', {
        userId: USER_A_STAFF_1,
        serviceId: SERVICE_A_ID,
        ruleKind: 'FIXED',
        ruleFixedAmount: '5.000',
        effectiveFrom: '2099-01-01',
      }),
    )
    expect(futureRes.status).toBe(201)
    const future = (await futureRes.json()) as { id: string }

    const delPastRes = await deleteOverride(
      makeRequest(`http://localhost/api/commission-service-overrides/${past.id}`, 'DELETE'),
      { params: Promise.resolve({ id: past.id }) },
    )
    expect(delPastRes.status).toBe(409)
    expect(((await delPastRes.json()) as { code: string }).code).toBe(
      'COMMISSION_OVERRIDE_IN_EFFECT',
    )

    const delFutureRes = await deleteOverride(
      makeRequest(`http://localhost/api/commission-service-overrides/${future.id}`, 'DELETE'),
      { params: Promise.resolve({ id: future.id }) },
    )
    expect(delFutureRes.status).toBe(200)

    await withoutTenant(async (tx) => {
      const remaining = await tx.select().from(schema.commissionServiceOverrides)
      expect(remaining.map((r) => r.id)).toEqual([past.id])
    })
  })

  it('enforces tenant isolation so tenant B cannot read or modify tenant A commission rules', async () => {
    const planRes = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Tenant A Plan',
        plan: validPlanBody(1500),
      }),
    )
    const plan = (await planRes.json()) as { id: string }

    const verRes = await createPlanVersion(
      makeRequest(`http://localhost/api/commission-plans/${plan.id}/versions`, 'POST', {
        userId: USER_A_STAFF_1,
        effectiveFrom: '2026-12-01',
        wholePeriod: false,
      }),
      { params: Promise.resolve({ id: plan.id }) },
    )
    const version = (await verRes.json()) as { id: string }

    const ovRes = await createOverride(
      makeRequest('http://localhost/api/commission-service-overrides', 'POST', {
        userId: USER_A_STAFF_1,
        serviceId: SERVICE_A_ID,
        ruleKind: 'PCT',
        rulePctBps: 2000,
        effectiveFrom: '2099-01-01',
      }),
    )
    const override = (await ovRes.json()) as { id: string }

    // Switch actor to Tenant B.
    actAs(USER_B_OWNER, TENANT_B, 'owner')

    const listPlansB = await listPlans(makeRequest('http://localhost/api/commission-plans', 'GET'))
    expect(listPlansB.status).toBe(200)
    expect(((await listPlansB.json()) as { data: unknown[] }).data).toEqual([])

    const getPlanB = await getPlan(
      makeRequest(`http://localhost/api/commission-plans/${plan.id}`, 'GET'),
      { params: Promise.resolve({ id: plan.id }) },
    )
    expect(getPlanB.status).toBe(404)

    const putPlanB = await updatePlan(
      makeRequest(`http://localhost/api/commission-plans/${plan.id}`, 'PUT', {
        name: 'Hijacked',
      }),
      { params: Promise.resolve({ id: plan.id }) },
    )
    expect(putPlanB.status).toBe(404)

    const delPlanB = await deletePlan(
      makeRequest(`http://localhost/api/commission-plans/${plan.id}`, 'DELETE'),
      { params: Promise.resolve({ id: plan.id }) },
    )
    expect(delPlanB.status).toBe(404)

    const listVersionsB = await listPlanVersions(
      makeRequest(`http://localhost/api/commission-plans/${plan.id}/versions`, 'GET'),
      { params: Promise.resolve({ id: plan.id }) },
    )
    expect(listVersionsB.status).toBe(404)

    const createVersionB = await createPlanVersion(
      makeRequest(`http://localhost/api/commission-plans/${plan.id}/versions`, 'POST', {
        userId: USER_B_OWNER,
        effectiveFrom: '2026-12-15',
        wholePeriod: false,
      }),
      { params: Promise.resolve({ id: plan.id }) },
    )
    expect(createVersionB.status).toBe(404)

    const applyAllB = await applyAllPlanVersions(
      makeRequest(`http://localhost/api/commission-plans/${plan.id}/versions/apply-all`, 'POST', {
        effectiveFrom: '2026-12-15',
        wholePeriod: false,
      }),
      { params: Promise.resolve({ id: plan.id }) },
    )
    expect(applyAllB.status).toBe(404)

    const getVersionB = await getPlanVersion(
      makeRequest(`http://localhost/api/commission-plan-versions/${version.id}`, 'GET'),
      { params: Promise.resolve({ id: version.id }) },
    )
    expect(getVersionB.status).toBe(404)

    const listOverridesB = await listOverrides(
      makeRequest('http://localhost/api/commission-service-overrides', 'GET'),
    )
    expect(listOverridesB.status).toBe(200)
    expect(((await listOverridesB.json()) as { data: unknown[] }).data).toEqual([])

    const delOverrideB = await deleteOverride(
      makeRequest(`http://localhost/api/commission-service-overrides/${override.id}`, 'DELETE'),
      { params: Promise.resolve({ id: override.id }) },
    )
    expect(delOverrideB.status).toBe(404)

    // Tenant A's plan, version, and override remain intact.
    actAs(USER_A_OWNER, TENANT_A, 'owner')
    const verifyPlanA = await getPlan(
      makeRequest(`http://localhost/api/commission-plans/${plan.id}`, 'GET'),
      { params: Promise.resolve({ id: plan.id }) },
    )
    expect(verifyPlanA.status).toBe(200)
    expect(((await verifyPlanA.json()) as { name: string }).name).toBe('Tenant A Plan')
  })
})
