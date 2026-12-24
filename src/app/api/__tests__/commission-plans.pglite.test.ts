/** @jest-environment node */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq, sql } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let queryIntercept: ((sqlText: string) => void | Promise<void>) | null = null
let serializePool = false
let poolQueue: Promise<void> = Promise.resolve()

async function acquirePoolSlot(): Promise<() => void> {
  let release!: () => void
  const next = new Promise<void>((resolve) => {
    release = resolve
  })
  const prev = poolQueue
  poolQueue = prev.then(() => next)
  await prev
  return release
}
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

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  adjustFileStorage: jest.fn(async () => {}),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkPriceChangeAnomalies: jest.fn(),
}))

jest.mock('@/lib/files', () => ({
  deleteFromR2: jest.fn(async () => {}),
  keyFromUrl: jest.fn(() => null),
}))

jest.mock('@/lib/utils/file-cleanup', () => ({
  deleteFilesByDocument: jest.fn(async () => {}),
  releaseDocumentFiles: jest.fn(async () => []),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import {
  GET as listPlans,
  POST as createPlan,
} from '@/app/api/commission-plans/route'
import { GET as listStaffOptions } from '@/app/api/commission-plans/staff-options/route'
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
import { DELETE as deleteItem } from '@/app/api/items/[id]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_A = '11111111-1111-4111-8111-111111114401'
const TENANT_B = '22222222-2222-4222-8222-222222224402'

const USER_A_OWNER = 'aaaa1111-1111-4111-8111-111111114401'
const USER_A_CASHIER = 'aaaa2222-2222-4222-8222-111111114402'
const USER_A_STAFF_1 = 'aaaa3333-3333-4333-8333-111111114403'
const USER_A_STAFF_2 = 'aaaa4444-4444-4444-8444-111111114404'
const USER_A_INACTIVE = 'aaaa5555-5555-4555-8555-111111114405'
const USER_A_SALES_MANAGER = 'aaaa6666-6666-4666-8666-111111114406'
const USER_B_OWNER = 'bbbb1111-1111-4111-8111-222222224401'
const UNKNOWN_USER_ID = '99999999-9999-4999-8999-999999994499'
const DUMMY_UUID = '88888888-8888-4888-8888-888888884488'

const SERVICE_A_ID = 'cccc1111-1111-4111-8111-111111114401'
const PRODUCT_A_ID = 'cccc2222-2222-4222-8222-111111114402'

function actAs(
  userId: string,
  tenantId: string,
  role: 'owner' | 'manager' | 'cashier' | 'sales_manager' = 'owner',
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

/** The body the API stores for a body of 4.4: the scope is written explicitly. */
function scopedPlanBody(bps = 1500, lines: 'services' | 'products' | 'both' = 'services') {
  return { ...validPlanBody(bps), commissionableLines: lines }
}

async function seedCleanState() {
  queryIntercept = null
  serializePool = false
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
    // The tables of the station are created by migration 0153, which the
    // journaled migrations of the replay apply like any other migration.
    pglite = await createMigratedPglite()

    const basePool = pgliteAsPool(pglite)
    const wrapClient = (
      client: Awaited<ReturnType<typeof basePool.connect>>,
      onRelease?: () => void,
    ) => ({
      ...client,
      async query(
        queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        values?: unknown[],
      ) {
        const sqlText = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        await queryIntercept?.(sqlText)
        return client.query(queryOrText, values)
      },
      release: () => {
        client.release()
        onRelease?.()
      },
    })

    testPool = {
      connect: async () => {
        const releaseSlot = serializePool ? await acquirePoolSlot() : undefined
        return wrapClient(await basePool.connect(), releaseSlot)
      },
      async query(queryOrText, values) {
        const releaseSlot = serializePool ? await acquirePoolSlot() : undefined
        const client = wrapClient(await basePool.connect(), releaseSlot)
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
          id: USER_A_SALES_MANAGER,
          tenantId: TENANT_A,
          email: 'salesmanager@a44.test',
          passwordHash: 'h',
          fullName: 'Sales Manager A',
          role: 'sales_manager',
          accessMode: 'company',
          isActive: true,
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
    expect(created.plan).toEqual(scopedPlanBody(1500))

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

  it('accepts MARGINAL SALARY_MULTIPLE plans on create, update, single assignment, and bulk apply-all (Q3)', async () => {
    const initialBody = {
      base: { enabled: false },
      tiers: {
        enabled: true,
        mode: 'MARGINAL' as const,
        accumulator: 'AMOUNT' as const,
        steps: [
          { from: { kind: 'SALARY_MULTIPLE' as const, value: '2.00' }, calc: { kind: 'PCT' as const, bps: 1000 } },
        ],
      },
      package_sale: { enabled: false },
    }

    const createRes = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Salary Multiple Plan',
        plan: initialBody,
      }),
    )
    expect(createRes.status).toBe(201)
    const created = (await createRes.json()) as {
      id: string
      plan: typeof initialBody & { commissionableLines: string }
    }
    expect(created.plan).toEqual({ ...initialBody, commissionableLines: 'services' })

    const ver1Res = await createPlanVersion(
      makeRequest(`http://localhost/api/commission-plans/${created.id}/versions`, 'POST', {
        userId: USER_A_STAFF_1,
        effectiveFrom: '2026-12-01',
        wholePeriod: false,
      }),
      { params: Promise.resolve({ id: created.id }) },
    )
    expect(ver1Res.status).toBe(201)
    const ver1 = (await ver1Res.json()) as {
      id: string
      version: number
      plan: typeof initialBody & { commissionableLines: string }
    }
    expect(ver1.plan).toEqual({ ...initialBody, commissionableLines: 'services' })

    const updatedBody = {
      base: { enabled: false },
      tiers: {
        enabled: true,
        mode: 'MARGINAL' as const,
        accumulator: 'AMOUNT' as const,
        steps: [
          { from: { kind: 'SALARY_MULTIPLE' as const, value: '1.50' }, calc: { kind: 'PCT' as const, bps: 1000 } },
          { from: { kind: 'SALARY_MULTIPLE' as const, value: '3.00' }, calc: { kind: 'PCT' as const, bps: 2000 } },
        ],
      },
      package_sale: { enabled: false },
      commissionableLines: 'both' as const,
    }

    const putRes = await updatePlan(
      makeRequest(`http://localhost/api/commission-plans/${created.id}`, 'PUT', {
        plan: updatedBody,
      }),
      { params: Promise.resolve({ id: created.id }) },
    )
    expect(putRes.status).toBe(200)
    const updated = (await putRes.json()) as {
      draft: boolean
      versionsAffected: number
      versionCount: number
      plan: typeof updatedBody
    }
    expect(updated.draft).toBe(true)
    expect(updated.versionsAffected).toBe(0)
    expect(updated.versionCount).toBe(1)
    expect(updated.plan).toEqual(updatedBody)

    const applyRes = await applyAllPlanVersions(
      makeRequest(
        `http://localhost/api/commission-plans/${created.id}/versions/apply-all`,
        'POST',
        { effectiveFrom: '2026-12-15', wholePeriod: false },
      ),
      { params: Promise.resolve({ id: created.id }) },
    )
    expect(applyRes.status).toBe(200)
    const applied = (await applyRes.json()) as {
      created: Array<{ userId: string; versionId: string; version: number }>
      skipped: Array<{ userId: string; reason: string }>
    }
    expect(applied.skipped).toEqual([])
    expect(applied.created).toHaveLength(1)
    expect(applied.created[0]?.userId).toBe(USER_A_STAFF_1)
    expect(applied.created[0]?.version).toBe(2)

    const getVer1Res = await getPlanVersion(
      makeRequest(`http://localhost/api/commission-plan-versions/${ver1.id}`, 'GET'),
      { params: Promise.resolve({ id: ver1.id }) },
    )
    expect(getVer1Res.status).toBe(200)
    const storedVer1 = (await getVer1Res.json()) as { plan: unknown }
    expect(storedVer1.plan).toEqual({ ...initialBody, commissionableLines: 'services' })

    const ver2Id = applied.created[0]?.versionId ?? ''
    const getVer2Res = await getPlanVersion(
      makeRequest(`http://localhost/api/commission-plan-versions/${ver2Id}`, 'GET'),
      { params: Promise.resolve({ id: ver2Id }) },
    )
    expect(getVer2Res.status).toBe(200)
    const storedVer2 = (await getVer2Res.json()) as { plan: unknown }
    expect(storedVer2.plan).toEqual(updatedBody)
  })

  it('rejects invalid SALARY_MULTIPLE combinations and keeps package_sale disabled (Q3)', async () => {
    const cases: Array<{
      name: string
      plan: Record<string, unknown>
      expectedReason?: string
    }> = [
      {
        name: 'WHOLE with SALARY_MULTIPLE',
        plan: {
          base: { enabled: false },
          tiers: {
            enabled: true,
            mode: 'WHOLE',
            accumulator: 'AMOUNT',
            steps: [{ from: { kind: 'SALARY_MULTIPLE', value: '2.00' }, calc: { kind: 'PCT', bps: 1000 } }],
          },
          package_sale: { enabled: false },
        },
        expectedReason: 'INVALID_COMBINATION',
      },
      {
        name: 'SESSIONS with SALARY_MULTIPLE',
        plan: {
          base: { enabled: false },
          tiers: {
            enabled: true,
            mode: 'MARGINAL',
            accumulator: 'SESSIONS',
            steps: [{ from: { kind: 'SALARY_MULTIPLE', value: '2.00' }, calc: { kind: 'PCT', bps: 1000 } }],
          },
          package_sale: { enabled: false },
        },
        expectedReason: 'INVALID_COMBINATION',
      },
      {
        name: 'SALARY_MULTIPLE zero integer',
        plan: {
          base: { enabled: false },
          tiers: {
            enabled: true,
            mode: 'MARGINAL',
            accumulator: 'AMOUNT',
            steps: [{ from: { kind: 'SALARY_MULTIPLE', value: '0' }, calc: { kind: 'PCT', bps: 1000 } }],
          },
          package_sale: { enabled: false },
        },
        expectedReason: 'INVALID_THRESHOLD',
      },
      {
        name: 'SALARY_MULTIPLE zero decimal',
        plan: {
          base: { enabled: false },
          tiers: {
            enabled: true,
            mode: 'MARGINAL',
            accumulator: 'AMOUNT',
            steps: [{ from: { kind: 'SALARY_MULTIPLE', value: '0.00' }, calc: { kind: 'PCT', bps: 1000 } }],
          },
          package_sale: { enabled: false },
        },
        expectedReason: 'INVALID_THRESHOLD',
      },
      {
        name: 'SALARY_MULTIPLE more than two decimals',
        plan: {
          base: { enabled: false },
          tiers: {
            enabled: true,
            mode: 'MARGINAL',
            accumulator: 'AMOUNT',
            steps: [{ from: { kind: 'SALARY_MULTIPLE', value: '1.234' }, calc: { kind: 'PCT', bps: 1000 } }],
          },
          package_sale: { enabled: false },
        },
      },
      {
        name: 'SALARY_MULTIPLE negative',
        plan: {
          base: { enabled: false },
          tiers: {
            enabled: true,
            mode: 'MARGINAL',
            accumulator: 'AMOUNT',
            steps: [{ from: { kind: 'SALARY_MULTIPLE', value: '-1.00' }, calc: { kind: 'PCT', bps: 1000 } }],
          },
          package_sale: { enabled: false },
        },
      },
      {
        name: 'mixed AMOUNT and SALARY_MULTIPLE steps',
        plan: {
          base: { enabled: false },
          tiers: {
            enabled: true,
            mode: 'MARGINAL',
            accumulator: 'AMOUNT',
            steps: [
              { from: { kind: 'AMOUNT', value: '100.000' }, calc: { kind: 'PCT', bps: 500 } },
              { from: { kind: 'SALARY_MULTIPLE', value: '2.00' }, calc: { kind: 'PCT', bps: 1000 } },
            ],
          },
          package_sale: { enabled: false },
        },
        expectedReason: 'MIXED_THRESHOLDS',
      },
      {
        name: 'equal SALARY_MULTIPLE steps',
        plan: {
          base: { enabled: false },
          tiers: {
            enabled: true,
            mode: 'MARGINAL',
            accumulator: 'AMOUNT',
            steps: [
              { from: { kind: 'SALARY_MULTIPLE', value: '2.00' }, calc: { kind: 'PCT', bps: 500 } },
              { from: { kind: 'SALARY_MULTIPLE', value: '2.00' }, calc: { kind: 'PCT', bps: 1000 } },
            ],
          },
          package_sale: { enabled: false },
        },
        expectedReason: 'STEPS_NOT_ASCENDING',
      },
      {
        name: 'descending SALARY_MULTIPLE steps',
        plan: {
          base: { enabled: false },
          tiers: {
            enabled: true,
            mode: 'MARGINAL',
            accumulator: 'AMOUNT',
            steps: [
              { from: { kind: 'SALARY_MULTIPLE', value: '2.50' }, calc: { kind: 'PCT', bps: 500 } },
              { from: { kind: 'SALARY_MULTIPLE', value: '2.00' }, calc: { kind: 'PCT', bps: 1000 } },
            ],
          },
          package_sale: { enabled: false },
        },
        expectedReason: 'STEPS_NOT_ASCENDING',
      },
      {
        name: 'package_sale enabled remains disabled',
        plan: {
          base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
          tiers: { enabled: false },
          package_sale: { enabled: true, calc: { kind: 'PCT', bps: 500 } },
        },
        expectedReason: 'PACKAGE_SALE_DISABLED',
      },
    ]

    for (const testCase of cases) {
      const res = await createPlan(
        makeRequest('http://localhost/api/commission-plans', 'POST', {
          name: `Invalid ${testCase.name}`,
          plan: testCase.plan,
        }),
      )
      expect(res.status).toBe(400)
      if (testCase.expectedReason !== undefined) {
        const body = (await res.json()) as { code: string; reason: string }
        expect(body.code).toBe('COMMISSION_PLAN_INVALID')
        expect(body.reason).toBe(testCase.expectedReason)
      }
    }

    await withoutTenant(async (tx) => {
      expect(await tx.select().from(schema.commissionPlans)).toHaveLength(0)
    })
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
    expect(updated.plan).toEqual(scopedPlanBody(2500))

    const getVerRes = await getPlanVersion(
      makeRequest(`http://localhost/api/commission-plan-versions/${version.id}`, 'GET'),
      { params: Promise.resolve({ id: version.id }) },
    )
    expect(getVerRes.status).toBe(200)
    const storedVersion = (await getVerRes.json()) as { plan: ReturnType<typeof validPlanBody> }
    expect(storedVersion.plan).toEqual(scopedPlanBody(1000))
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
      scopedPlanBody(2000),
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

  it('1. DELETE plan vs concurrent first version create never leaves both 200 and 201 and both lock the plan row FOR UPDATE', async () => {
    // 1a. Verify both DELETE and POST /versions take a FOR UPDATE lock on commission_plans before counting/inserting.
    const planLockPlanRes = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Lock Order Plan',
        plan: validPlanBody(1200),
      }),
    )
    const lockPlan = (await planLockPlanRes.json()) as { id: string }

    const deleteSqls: string[] = []
    queryIntercept = (sqlText) => {
      deleteSqls.push(sqlText.toLowerCase())
    }
    const delCheckRes = await deletePlan(
      makeRequest(`http://localhost/api/commission-plans/${lockPlan.id}`, 'DELETE'),
      { params: Promise.resolve({ id: lockPlan.id }) },
    )
    queryIntercept = null
    expect(delCheckRes.status).toBe(200)

    const delPlanLockIdx = deleteSqls.findIndex(
      (s) => s.includes('from "commission_plans"') && s.includes('for update'),
    )
    const delCountIdx = deleteSqls.findIndex(
      (s) => s.includes('count(*)') && s.includes('from "commission_plan_versions"'),
    )
    expect(delPlanLockIdx).toBeGreaterThanOrEqual(0)
    expect(delCountIdx).toBeGreaterThan(delPlanLockIdx)

    // 1b. Run DELETE and first version create concurrently via Promise.all in both arrival orders.
    serializePool = true
    for (const order of ['delete-first', 'create-first'] as const) {
      await seedCleanState()
      serializePool = true

      const planRes = await createPlan(
        makeRequest('http://localhost/api/commission-plans', 'POST', {
          name: `Concurrent Plan ${order}`,
          plan: validPlanBody(1500),
        }),
      )
      const plan = (await planRes.json()) as { id: string }

      const versionSqls: string[] = []
      if (order === 'create-first') {
        queryIntercept = (sqlText) => {
          versionSqls.push(sqlText.toLowerCase())
        }
      }

      const [delRes, verRes] =
        order === 'delete-first'
          ? await Promise.all([
              deletePlan(makeRequest(`http://localhost/api/commission-plans/${plan.id}`, 'DELETE'), {
                params: Promise.resolve({ id: plan.id }),
              }),
              createPlanVersion(
                makeRequest(`http://localhost/api/commission-plans/${plan.id}/versions`, 'POST', {
                  userId: USER_A_STAFF_1,
                  effectiveFrom: '2026-12-10',
                  wholePeriod: false,
                }),
                { params: Promise.resolve({ id: plan.id }) },
              ),
            ])
          : await (async () => {
              const [v, d] = await Promise.all([
                createPlanVersion(
                  makeRequest(`http://localhost/api/commission-plans/${plan.id}/versions`, 'POST', {
                    userId: USER_A_STAFF_1,
                    effectiveFrom: '2026-12-10',
                    wholePeriod: false,
                  }),
                  { params: Promise.resolve({ id: plan.id }) },
                ),
                deletePlan(
                  makeRequest(`http://localhost/api/commission-plans/${plan.id}`, 'DELETE'),
                  { params: Promise.resolve({ id: plan.id }) },
                ),
              ])
              return [d, v] as const
            })()

      queryIntercept = null

      // Never: delete succeeded AND version 201.
      expect(delRes.status === 200 && verRes.status === 201).toBe(false)

      if (verRes.status === 201) {
        expect(delRes.status).toBe(409)
        expect(((await delRes.json()) as { code: string }).code).toBe('COMMISSION_PLAN_HAS_VERSIONS')
        const verLockIdx = versionSqls.findIndex(
          (s) => s.includes('from "commission_plans"') && s.includes('for update'),
        )
        const verInsertIdx = versionSqls.findIndex((s) =>
          s.includes('insert into "commission_plan_versions"'),
        )
        expect(verLockIdx).toBeGreaterThanOrEqual(0)
        expect(verInsertIdx).toBeGreaterThan(verLockIdx)

        await withoutTenant(async (tx) => {
          expect(
            await tx.select().from(schema.commissionPlans).where(eq(schema.commissionPlans.id, plan.id)),
          ).toHaveLength(1)
          expect(
            await tx
              .select()
              .from(schema.commissionPlanVersions)
              .where(eq(schema.commissionPlanVersions.planId, plan.id)),
          ).toHaveLength(1)
        })
      } else {
        expect(delRes.status).toBe(200)
        expect(verRes.status).toBe(404)
        expect(((await verRes.json()) as { code: string }).code).toBe('COMMISSION_PLAN_NOT_FOUND')

        await withoutTenant(async (tx) => {
          expect(
            await tx.select().from(schema.commissionPlans).where(eq(schema.commissionPlans.id, plan.id)),
          ).toHaveLength(0)
          expect(
            await tx
              .select()
              .from(schema.commissionPlanVersions)
              .where(eq(schema.commissionPlanVersions.planId, plan.id)),
          ).toHaveLength(0)
        })
      }
    }
  })

  it('2. refuses WHOLE tiers with 2 bands (400) and keeps stored rule body byte-identical when editing only name/description', async () => {
    const twoBandWhole = {
      base: { enabled: false },
      tiers: {
        enabled: true,
        mode: 'WHOLE',
        accumulator: 'AMOUNT',
        steps: [
          { from: { kind: 'AMOUNT', value: '0.000' }, calc: { kind: 'PCT', bps: 500 } },
          { from: { kind: 'AMOUNT', value: '100.000' }, calc: { kind: 'PCT', bps: 2000 } },
        ],
      },
      package_sale: { enabled: false },
    }

    const badPostRes = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Two Band Whole',
        plan: twoBandWhole,
      }),
    )
    expect(badPostRes.status).toBe(400)
    expect(((await badPostRes.json()) as { code: string; reason: string })).toMatchObject({
      code: 'COMMISSION_PLAN_INVALID',
      reason: 'INVALID_COMBINATION',
    })

    const validTiered = {
      base: { enabled: true, calc: { kind: 'PCT', bps: 300 } },
      tiers: {
        enabled: true,
        mode: 'MARGINAL',
        accumulator: 'AMOUNT',
        steps: [
          { from: { kind: 'AMOUNT', value: '0.000' }, calc: { kind: 'PCT', bps: 500 } },
          { from: { kind: 'AMOUNT', value: '250.000' }, calc: { kind: 'FIXED', amount: '12.500' } },
        ],
      },
      package_sale: { enabled: false },
    }
    const okPlanRes = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Original Name',
        description: 'Original Description',
        plan: validTiered,
      }),
    )
    expect(okPlanRes.status).toBe(201)
    const created = (await okPlanRes.json()) as { id: string }

    const badPutRes = await updatePlan(
      makeRequest(`http://localhost/api/commission-plans/${created.id}`, 'PUT', {
        plan: twoBandWhole,
      }),
      { params: Promise.resolve({ id: created.id }) },
    )
    expect(badPutRes.status).toBe(400)
    expect(((await badPutRes.json()) as { code: string; reason: string })).toMatchObject({
      code: 'COMMISSION_PLAN_INVALID',
      reason: 'INVALID_COMBINATION',
    })

    const beforeRaw = await withoutTenant(async (tx) => {
      const rows = await tx
        .select({ planText: sql<string>`${schema.commissionPlans.plan}::text` })
        .from(schema.commissionPlans)
        .where(eq(schema.commissionPlans.id, created.id))
      return rows[0].planText
    })

    const renameRes = await updatePlan(
      makeRequest(`http://localhost/api/commission-plans/${created.id}`, 'PUT', {
        name: 'Renamed Plan',
        description: 'Updated Description',
      }),
      { params: Promise.resolve({ id: created.id }) },
    )
    expect(renameRes.status).toBe(200)

    const afterRaw = await withoutTenant(async (tx) => {
      const rows = await tx
        .select({ planText: sql<string>`${schema.commissionPlans.plan}::text` })
        .from(schema.commissionPlans)
        .where(eq(schema.commissionPlans.id, created.id))
      return rows[0].planText
    })
    expect(afterRaw).toBe(beforeRaw)
  })

  it('3. apply-all skips staff who already has a version on ANY plan at that date and ignores staff who moved A->B', async () => {
    const planARes = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Plan A',
        plan: validPlanBody(1000),
      }),
    )
    const planA = (await planARes.json()) as { id: string }

    const planBRes = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Plan B',
        plan: validPlanBody(2000),
      }),
    )
    const planB = (await planBRes.json()) as { id: string }

    // Staff 1: scheduled on Plan B for 2026-12-20, then moved back to Plan A on 2026-12-25
    // -> latest version is on Plan A, AND already has a version on Plan B at 2026-12-20.
    expect(
      (
        await createPlanVersion(
          makeRequest(`http://localhost/api/commission-plans/${planB.id}/versions`, 'POST', {
            userId: USER_A_STAFF_1,
            effectiveFrom: '2026-12-20',
            wholePeriod: false,
          }),
          { params: Promise.resolve({ id: planB.id }) },
        )
      ).status,
    ).toBe(201)
    expect(
      (
        await createPlanVersion(
          makeRequest(`http://localhost/api/commission-plans/${planA.id}/versions`, 'POST', {
            userId: USER_A_STAFF_1,
            effectiveFrom: '2026-12-25',
            wholePeriod: false,
          }),
          { params: Promise.resolve({ id: planA.id }) },
        )
      ).status,
    ).toBe(201)

    // Staff 2: started on Plan A (2026-12-01), then moved A -> B (2026-12-10)
    // -> latest version is on Plan B, must NOT be pulled back to Plan A.
    expect(
      (
        await createPlanVersion(
          makeRequest(`http://localhost/api/commission-plans/${planA.id}/versions`, 'POST', {
            userId: USER_A_STAFF_2,
            effectiveFrom: '2026-12-01',
            wholePeriod: false,
          }),
          { params: Promise.resolve({ id: planA.id }) },
        )
      ).status,
    ).toBe(201)
    expect(
      (
        await createPlanVersion(
          makeRequest(`http://localhost/api/commission-plans/${planB.id}/versions`, 'POST', {
            userId: USER_A_STAFF_2,
            effectiveFrom: '2026-12-10',
            wholePeriod: false,
          }),
          { params: Promise.resolve({ id: planB.id }) },
        )
      ).status,
    ).toBe(201)

    // Owner: latest version is on Plan A (2026-12-01), no version on 2026-12-20 -> should be created.
    expect(
      (
        await createPlanVersion(
          makeRequest(`http://localhost/api/commission-plans/${planA.id}/versions`, 'POST', {
            userId: USER_A_OWNER,
            effectiveFrom: '2026-12-01',
            wholePeriod: false,
          }),
          { params: Promise.resolve({ id: planA.id }) },
        )
      ).status,
    ).toBe(201)

    await updatePlan(
      makeRequest(`http://localhost/api/commission-plans/${planA.id}`, 'PUT', {
        plan: validPlanBody(1800),
      }),
      { params: Promise.resolve({ id: planA.id }) },
    )

    const applyRes = await applyAllPlanVersions(
      makeRequest(`http://localhost/api/commission-plans/${planA.id}/versions/apply-all`, 'POST', {
        effectiveFrom: '2026-12-20',
        wholePeriod: false,
      }),
      { params: Promise.resolve({ id: planA.id }) },
    )
    expect(applyRes.status).toBe(200)
    const applyBody = (await applyRes.json()) as {
      created: Array<{ userId: string; version: number }>
      skipped: Array<{ userId: string; reason: string }>
    }

    expect(applyBody.created.map((r) => r.userId)).toEqual([USER_A_OWNER])
    expect(applyBody.skipped).toEqual([{ userId: USER_A_STAFF_1, reason: 'VERSION_EXISTS' }])

    // Staff 2 was NOT pulled back to Plan A.
    const staff2Versions = await withoutTenant(async (tx) =>
      tx
        .select()
        .from(schema.commissionPlanVersions)
        .where(eq(schema.commissionPlanVersions.userId, USER_A_STAFF_2)),
    )
    expect(staff2Versions).toHaveLength(2)
    expect(staff2Versions.map((v) => v.planId)).toEqual([planA.id, planB.id])
  })

  it('4. concurrent single version creates for same (staff, date) allow exactly one 201 and keep version numbers unique', async () => {
    serializePool = true

    const planARes = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Race Plan A',
        plan: validPlanBody(1000),
      }),
    )
    const planA = (await planARes.json()) as { id: string }

    const planBRes = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Race Plan B',
        plan: validPlanBody(1500),
      }),
    )
    const planB = (await planBRes.json()) as { id: string }

    const capturedSqls: string[] = []
    queryIntercept = (sqlText) => {
      capturedSqls.push(sqlText.toLowerCase())
    }

    const [res1, res2] = await Promise.all([
      createPlanVersion(
        makeRequest(`http://localhost/api/commission-plans/${planA.id}/versions`, 'POST', {
          userId: USER_A_STAFF_1,
          effectiveFrom: '2026-12-18',
          wholePeriod: false,
        }),
        { params: Promise.resolve({ id: planA.id }) },
      ),
      createPlanVersion(
        makeRequest(`http://localhost/api/commission-plans/${planB.id}/versions`, 'POST', {
          userId: USER_A_STAFF_1,
          effectiveFrom: '2026-12-18',
          wholePeriod: true,
        }),
        { params: Promise.resolve({ id: planB.id }) },
      ),
    ])
    queryIntercept = null

    const statuses = [res1.status, res2.status].sort()
    expect(statuses).toEqual([201, 409])

    const failedRes = res1.status === 409 ? res1 : res2
    expect(['COMMISSION_VERSION_EXISTS', 'COMMISSION_VERSION_CONFLICT']).toContain(
      ((await failedRes.json()) as { code: string }).code,
    )

    // Verify staff row lock (SELECT ... FROM "users" ... FOR NO KEY UPDATE) ran before duplicate check and version insert.
    // The lock is not FOR UPDATE: a writer of a rule holds the foreign key of
    // the person who wrote it, and the check of that key takes a KEY SHARE on
    // the row of the staff member, so a FOR UPDATE here would wait for that
    // writer and deadlock with it.
    const staffLockIdx = capturedSqls.findIndex(
      (s) => s.includes('from "users"') && s.includes('for no key update'),
    )
    const insertIdx = capturedSqls.findIndex((s) =>
      s.includes('insert into "commission_plan_versions"'),
    )
    expect(staffLockIdx).toBeGreaterThanOrEqual(0)
    expect(insertIdx).toBeGreaterThan(staffLockIdx)

    // Concurrent creates for the same staff on different dates also yield unique sequential versions.
    const [diffA, diffB] = await Promise.all([
      createPlanVersion(
        makeRequest(`http://localhost/api/commission-plans/${planA.id}/versions`, 'POST', {
          userId: USER_A_STAFF_2,
          effectiveFrom: '2026-12-21',
          wholePeriod: false,
        }),
        { params: Promise.resolve({ id: planA.id }) },
      ),
      createPlanVersion(
        makeRequest(`http://localhost/api/commission-plans/${planB.id}/versions`, 'POST', {
          userId: USER_A_STAFF_2,
          effectiveFrom: '2026-12-22',
          wholePeriod: false,
        }),
        { params: Promise.resolve({ id: planB.id }) },
      ),
    ])
    expect(diffA.status).toBe(201)
    expect(diffB.status).toBe(201)

    const staff2Versions = await withoutTenant(async (tx) =>
      tx
        .select({ version: schema.commissionPlanVersions.version })
        .from(schema.commissionPlanVersions)
        .where(eq(schema.commissionPlanVersions.userId, USER_A_STAFF_2)),
    )
    const versionNumbers = staff2Versions.map((v) => v.version).sort((a, b) => a - b)
    expect(versionNumbers).toEqual([1, 2])
    expect(new Set(versionNumbers).size).toBe(versionNumbers.length)
  })

  it('5. DB CHECKs reject commission_plans.plan = {} and a version with tiers.enabled=true but no mode/steps', async () => {
    await expect(
      pglite.query(
        `INSERT INTO "commission_plans" ("tenant_id", "name", "plan", "created_by")
         VALUES ($1, $2, '{}'::jsonb, $3)`,
        [TENANT_A, 'Empty Plan Body', USER_A_OWNER],
      ),
    ).rejects.toThrow(/commission_plans_plan_parts_check|check constraint/i)

    const validPlanRes = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Valid Base Plan For DB Check',
        plan: validPlanBody(1000),
      }),
    )
    expect(validPlanRes.status).toBe(201)
    const validPlan = (await validPlanRes.json()) as { id: string }

    await expect(
      pglite.query(
        `INSERT INTO "commission_plan_versions"
           ("tenant_id", "plan_id", "user_id", "version", "effective_from", "whole_period", "plan", "created_by")
         VALUES ($1, $2, $3, 1, '2026-12-01', false, '{"base":{"enabled":false},"tiers":{"enabled":true},"package_sale":{"enabled":false}}'::jsonb, $4)`,
        [TENANT_A, validPlan.id, USER_A_STAFF_1, USER_A_OWNER],
      ),
    ).rejects.toThrow(/commission_plan_versions_tiers_shape_check|check constraint/i)
  })

  it('6. staffCount counts only latest-version owners', async () => {
    const planARes = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Count Plan A',
        plan: validPlanBody(1000),
      }),
    )
    const planA = (await planARes.json()) as { id: string }

    const planBRes = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Count Plan B',
        plan: validPlanBody(1500),
      }),
    )
    const planB = (await planBRes.json()) as { id: string }

    // Staff 1 starts on A (2026-12-01), moves to B (2026-12-10), and also has a backdated entry on A (2026-12-05).
    // The owner of a staff member is its newest version by creation, then by
    // number: the same rule the engine reads (selectCommissionPlanVersion),
    // and the effective date never chooses the owner. The backdated entry on
    // A is the newest one, so Staff 1 belongs to A, and Staff 2 belongs to A
    // as well.
    for (const [planId, userId, effectiveFrom] of [
      [planA.id, USER_A_STAFF_1, '2026-12-01'],
      [planB.id, USER_A_STAFF_1, '2026-12-10'],
      [planA.id, USER_A_STAFF_1, '2026-12-05'],
      [planA.id, USER_A_STAFF_2, '2026-12-01'],
      [planA.id, USER_A_STAFF_2, '2026-12-15'],
    ] as const) {
      const res = await createPlanVersion(
        makeRequest(`http://localhost/api/commission-plans/${planId}/versions`, 'POST', {
          userId,
          effectiveFrom,
          wholePeriod: false,
        }),
        { params: Promise.resolve({ id: planId }) },
      )
      expect(res.status).toBe(201)
    }

    const listRes = await listPlans(makeRequest('http://localhost/api/commission-plans', 'GET'))
    expect(listRes.status).toBe(200)
    const body = (await listRes.json()) as {
      data: Array<{ id: string; staffCount: number }>
    }
    expect(body.data.find((p) => p.id === planA.id)?.staffCount).toBe(2)
    expect(body.data.find((p) => p.id === planB.id)?.staffCount).toBe(0)
  })

  it('7. refuses effectiveFrom 1999-12-31 with 400 on version, apply-all, and override', async () => {
    const planRes = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Date Bound Plan',
        plan: validPlanBody(1000),
      }),
    )
    expect(planRes.status).toBe(201)
    const plan = (await planRes.json()) as { id: string }

    const verRes = await createPlanVersion(
      makeRequest(`http://localhost/api/commission-plans/${plan.id}/versions`, 'POST', {
        userId: USER_A_STAFF_1,
        effectiveFrom: '1999-12-31',
        wholePeriod: false,
      }),
      { params: Promise.resolve({ id: plan.id }) },
    )
    expect(verRes.status).toBe(400)

    const applyRes = await applyAllPlanVersions(
      makeRequest(`http://localhost/api/commission-plans/${plan.id}/versions/apply-all`, 'POST', {
        effectiveFrom: '1999-12-31',
        wholePeriod: false,
      }),
      { params: Promise.resolve({ id: plan.id }) },
    )
    expect(applyRes.status).toBe(400)

    const ovRes = await createOverride(
      makeRequest('http://localhost/api/commission-service-overrides', 'POST', {
        userId: USER_A_STAFF_1,
        serviceId: SERVICE_A_ID,
        ruleKind: 'PCT',
        rulePctBps: 1500,
        effectiveFrom: '1999-12-31',
      }),
    )
    expect(ovRes.status).toBe(400)
  })

  it('8. items DELETE of a service with an override returns 400 with deactivate suggestion, not 500', async () => {
    const ovRes = await createOverride(
      makeRequest('http://localhost/api/commission-service-overrides', 'POST', {
        userId: USER_A_STAFF_1,
        serviceId: SERVICE_A_ID,
        ruleKind: 'PCT',
        rulePctBps: 2000,
        effectiveFrom: '2026-12-15',
      }),
    )
    expect(ovRes.status).toBe(201)

    const delRes = await deleteItem(
      makeRequest(`http://localhost/api/items/${SERVICE_A_ID}`, 'DELETE'),
      { params: Promise.resolve({ id: SERVICE_A_ID }) },
    )
    expect(delRes.status).toBe(400)
    const body = (await delRes.json()) as {
      suggestion: string
      dependencies: string[]
      error: string
    }
    expect(body.suggestion).toBe('deactivate')
    expect(body.dependencies).toEqual(expect.arrayContaining(['1 commission override(s)']))

    await withoutTenant(async (tx) => {
      const [item] = await tx.select().from(schema.items).where(eq(schema.items.id, SERVICE_A_ID))
      expect(item).toBeDefined()
    })
  })

  it('9. DB CHECKs reject JSON null for base, tiers, or package_sale on both tables', async () => {
    const nullBodies = [
      { base: null, tiers: { enabled: false }, package_sale: { enabled: false } },
      { base: { enabled: false }, tiers: null, package_sale: { enabled: false } },
      { base: { enabled: false }, tiers: { enabled: false }, package_sale: null },
    ]

    for (const [idx, badPlan] of nullBodies.entries()) {
      await expect(
        pglite.query(
          `INSERT INTO "commission_plans" ("tenant_id", "name", "plan", "created_by")
           VALUES ($1, $2, $3::jsonb, $4)`,
          [TENANT_A, `Null Part Plan ${idx}`, JSON.stringify(badPlan), USER_A_OWNER],
        ),
      ).rejects.toThrow(/commission_plans_plan_parts_check|check constraint/i)
    }

    const validPlanRes = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Valid Base Plan For Null Part Checks',
        plan: validPlanBody(1000),
      }),
    )
    expect(validPlanRes.status).toBe(201)
    const validPlan = (await validPlanRes.json()) as { id: string }

    for (const [idx, badPlan] of nullBodies.entries()) {
      await expect(
        pglite.query(
          `INSERT INTO "commission_plan_versions"
             ("tenant_id", "plan_id", "user_id", "version", "effective_from", "whole_period", "plan", "created_by")
           VALUES ($1, $2, $3, $4, '2026-12-01', false, $5::jsonb, $6)`,
          [TENANT_A, validPlan.id, USER_A_STAFF_1, idx + 1, JSON.stringify(badPlan), USER_A_OWNER],
        ),
      ).rejects.toThrow(/commission_plan_versions_plan_parts_check|check constraint/i)
    }
  })

  it('10. POST plan with disabled WHOLE tiers (empty steps) returns 201 and does not 500', async () => {
    const planBody = {
      base: { enabled: true, calc: { kind: 'PCT', bps: 1500 } },
      tiers: { enabled: false, mode: 'WHOLE', accumulator: 'AMOUNT', steps: [] },
      package_sale: { enabled: false },
    }

    const res = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Disabled Whole Tiers Plan',
        plan: planBody,
      }),
    )

    expect(res.status).toBe(201)
    const created = (await res.json()) as { id: string; plan: typeof planBody }
    expect(created.plan).toEqual({ ...planBody, commissionableLines: 'services' })
  })

  it('11. staffCount and apply-all owner use newest-created version even when an older-created version has a later effective_from', async () => {
    const planARes = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Owner Rule Plan A',
        plan: validPlanBody(1000),
      }),
    )
    expect(planARes.status).toBe(201)
    const planA = (await planARes.json()) as { id: string }

    const planBRes = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Owner Rule Plan B',
        plan: validPlanBody(1500),
      }),
    )
    expect(planBRes.status).toBe(201)
    const planB = (await planBRes.json()) as { id: string }

    // Older-created version on Plan A with a LATER effective_from (2099-12-25).
    const olderVerRes = await createPlanVersion(
      makeRequest(`http://localhost/api/commission-plans/${planA.id}/versions`, 'POST', {
        userId: USER_A_STAFF_1,
        effectiveFrom: '2099-12-25',
        wholePeriod: false,
      }),
      { params: Promise.resolve({ id: planA.id }) },
    )
    expect(olderVerRes.status).toBe(201)
    const olderVer = (await olderVerRes.json()) as { id: string }

    // Newer-created version on Plan B with an EARLIER effective_from (2099-12-01).
    const newerVerRes = await createPlanVersion(
      makeRequest(`http://localhost/api/commission-plans/${planB.id}/versions`, 'POST', {
        userId: USER_A_STAFF_1,
        effectiveFrom: '2099-12-01',
        wholePeriod: false,
      }),
      { params: Promise.resolve({ id: planB.id }) },
    )
    expect(newerVerRes.status).toBe(201)
    const newerVer = (await newerVerRes.json()) as { id: string }

    // Ensure distinct created_at timestamps regardless of sub-millisecond clock granularity.
    await withoutTenant(async (tx) => {
      await tx
        .update(schema.commissionPlanVersions)
        .set({ createdAt: new Date('2026-12-01T00:00:00.000Z') })
        .where(eq(schema.commissionPlanVersions.id, olderVer.id))
      await tx
        .update(schema.commissionPlanVersions)
        .set({ createdAt: new Date('2026-12-02T00:00:00.000Z') })
        .where(eq(schema.commissionPlanVersions.id, newerVer.id))
    })

    const listRes = await listPlans(makeRequest('http://localhost/api/commission-plans', 'GET'))
    expect(listRes.status).toBe(200)
    const listBody = (await listRes.json()) as {
      data: Array<{ id: string; staffCount: number }>
    }
    expect(listBody.data.find((p) => p.id === planA.id)?.staffCount).toBe(0)
    expect(listBody.data.find((p) => p.id === planB.id)?.staffCount).toBe(1)

    // apply-all on Plan A must NOT target Staff 1 because their newest-created version is on Plan B.
    const applyARes = await applyAllPlanVersions(
      makeRequest(`http://localhost/api/commission-plans/${planA.id}/versions/apply-all`, 'POST', {
        effectiveFrom: '2099-12-30',
        wholePeriod: false,
      }),
      { params: Promise.resolve({ id: planA.id }) },
    )
    expect(applyARes.status).toBe(200)
    const applyABody = (await applyARes.json()) as {
      created: Array<{ userId: string }>
      skipped: Array<{ userId: string; reason: string }>
    }
    expect(applyABody.created).toEqual([])
    expect(applyABody.skipped).toEqual([])

    // apply-all on Plan B MUST target Staff 1.
    const applyBRes = await applyAllPlanVersions(
      makeRequest(`http://localhost/api/commission-plans/${planB.id}/versions/apply-all`, 'POST', {
        effectiveFrom: '2099-12-30',
        wholePeriod: false,
      }),
      { params: Promise.resolve({ id: planB.id }) },
    )
    expect(applyBRes.status).toBe(200)
    const applyBBody = (await applyBRes.json()) as {
      created: Array<{ userId: string; version: number }>
      skipped: Array<{ userId: string; reason: string }>
    }
    expect(applyBBody.created).toHaveLength(1)
    expect(applyBBody.created[0].userId).toBe(USER_A_STAFF_1)
    expect(applyBBody.created[0].version).toBe(3)
    expect(applyBBody.skipped).toEqual([])
  })

  it('answers the staff options of the company to a sales manager', async () => {
    // The person who writes the commissions is not an administrator of the
    // staff: the picker of the commission screens asks for manageCommissions
    // only, so it is not refused with a 403 and it is not empty.
    actAs(USER_A_SALES_MANAGER, TENANT_A, 'sales_manager')

    const res = await listStaffOptions()
    expect(res.status).toBe(200)

    const rows = (await res.json()) as Array<{ id: string; fullName: string }>
    expect(rows.map((row) => row.id).sort()).toEqual(
      [USER_A_CASHIER, USER_A_OWNER, USER_A_SALES_MANAGER, USER_A_STAFF_1, USER_A_STAFF_2].sort(),
    )
    // The answer carries the name of the person and nothing else.
    expect(Object.keys(rows[0]).sort()).toEqual(['fullName', 'id'])
    // A deactivated person is not offered.
    expect(rows.map((row) => row.id)).not.toContain(USER_A_INACTIVE)
  })

  it('keeps the staff of another company out of the answer', async () => {
    actAs(USER_B_OWNER, TENANT_B, 'owner')

    const res = await listStaffOptions()
    expect(res.status).toBe(200)

    const rows = (await res.json()) as Array<{ id: string; fullName: string }>
    expect(rows.map((row) => row.id)).toEqual([USER_B_OWNER])
  })

  it('refuses a role without manageCommissions with 403', async () => {
    actAs(USER_A_CASHIER, TENANT_A, 'cashier')

    const res = await listStaffOptions()
    expect(res.status).toBe(403)
  })

  it('12. the three scopes of decision A round-trip through create, read and a frozen version', async () => {
    for (const [index, lines] of (['services', 'products', 'both'] as const).entries()) {
      const res = await createPlan(
        makeRequest('http://localhost/api/commission-plans', 'POST', {
          name: `Scope Plan ${index}`,
          plan: scopedPlanBody(1500, lines),
        }),
      )
      expect(res.status).toBe(201)
      const created = (await res.json()) as { id: string; plan: Record<string, unknown> }
      expect(created.plan.commissionableLines).toBe(lines)

      const detailRes = await getPlan(
        makeRequest(`http://localhost/api/commission-plans/${created.id}`, 'GET'),
        { params: Promise.resolve({ id: created.id }) },
      )
      expect(detailRes.status).toBe(200)
      const detail = (await detailRes.json()) as { plan: Record<string, unknown> }
      expect(detail.plan.commissionableLines).toBe(lines)

      const verRes = await createPlanVersion(
        makeRequest(`http://localhost/api/commission-plans/${created.id}/versions`, 'POST', {
          userId: USER_A_STAFF_1,
          effectiveFrom: `2026-12-0${index + 1}`,
          wholePeriod: false,
        }),
        { params: Promise.resolve({ id: created.id }) },
      )
      expect(verRes.status).toBe(201)
      const version = (await verRes.json()) as { id: string }

      const frozenRes = await getPlanVersion(
        makeRequest(`http://localhost/api/commission-plan-versions/${version.id}`, 'GET'),
        { params: Promise.resolve({ id: version.id }) },
      )
      expect(frozenRes.status).toBe(200)
      const frozen = (await frozenRes.json()) as { plan: Record<string, unknown> }
      expect(frozen.plan.commissionableLines).toBe(lines)
    }
  })

  it('13. an absent scope is written explicitly as services on the head and on the frozen version', async () => {
    const res = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Absent Scope Plan',
        plan: validPlanBody(1200),
      }),
    )
    expect(res.status).toBe(201)
    const created = (await res.json()) as { id: string; plan: Record<string, unknown> }
    expect(created.plan).toEqual(scopedPlanBody(1200))

    const verRes = await createPlanVersion(
      makeRequest(`http://localhost/api/commission-plans/${created.id}/versions`, 'POST', {
        userId: USER_A_STAFF_1,
        effectiveFrom: '2026-12-01',
        wholePeriod: false,
      }),
      { params: Promise.resolve({ id: created.id }) },
    )
    expect(verRes.status).toBe(201)
    const version = (await verRes.json()) as { id: string }

    const frozenRes = await getPlanVersion(
      makeRequest(`http://localhost/api/commission-plan-versions/${version.id}`, 'GET'),
      { params: Promise.resolve({ id: version.id }) },
    )
    const frozen = (await frozenRes.json()) as { plan: Record<string, unknown> }
    expect(frozen.plan).toEqual(scopedPlanBody(1200))
  })

  it('14. refuses an explicit null and an unknown scope with 400 on create and on update', async () => {
    const refused = [null, 'gift_cards', 'Services', 1, true]
    for (const [index, bad] of refused.entries()) {
      const res = await createPlan(
        makeRequest('http://localhost/api/commission-plans', 'POST', {
          name: `Bad Scope Plan ${index}`,
          plan: { ...validPlanBody(1000), commissionableLines: bad },
        }),
      )
      expect(res.status).toBe(400)
    }

    // Nothing of a refused body reaches a column.
    await withoutTenant(async (tx) => {
      expect(await tx.select().from(schema.commissionPlans)).toHaveLength(0)
    })

    const okRes = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Scope Guard Plan',
        plan: scopedPlanBody(1000, 'products'),
      }),
    )
    expect(okRes.status).toBe(201)
    const created = (await okRes.json()) as { id: string }

    for (const bad of refused) {
      const putRes = await updatePlan(
        makeRequest(`http://localhost/api/commission-plans/${created.id}`, 'PUT', {
          plan: { ...validPlanBody(2000), commissionableLines: bad },
        }),
        { params: Promise.resolve({ id: created.id }) },
      )
      expect(putRes.status).toBe(400)
    }

    // The head still carries the scope it was created with.
    const detailRes = await getPlan(
      makeRequest(`http://localhost/api/commission-plans/${created.id}`, 'GET'),
      { params: Promise.resolve({ id: created.id }) },
    )
    const detail = (await detailRes.json()) as { plan: Record<string, unknown> }
    expect(detail.plan).toEqual(scopedPlanBody(1000, 'products'))
  })

  it('15. an edit of the scope stays a draft: the frozen version keeps its own scope', async () => {
    const planRes = await createPlan(
      makeRequest('http://localhost/api/commission-plans', 'POST', {
        name: 'Scope Draft Plan',
        plan: scopedPlanBody(1000, 'services'),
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
        plan: scopedPlanBody(1000, 'both'),
      }),
      { params: Promise.resolve({ id: plan.id }) },
    )
    expect(putRes.status).toBe(200)
    const updated = (await putRes.json()) as { draft: boolean; plan: Record<string, unknown> }
    expect(updated.draft).toBe(true)
    expect(updated.plan.commissionableLines).toBe('both')

    // The version that is already frozen keeps the scope it was assigned with.
    const frozenRes = await getPlanVersion(
      makeRequest(`http://localhost/api/commission-plan-versions/${version.id}`, 'GET'),
      { params: Promise.resolve({ id: version.id }) },
    )
    const frozen = (await frozenRes.json()) as { plan: Record<string, unknown> }
    expect(frozen.plan).toEqual(scopedPlanBody(1000, 'services'))

    // The bulk action freezes the new scope of the head.
    const applyRes = await applyAllPlanVersions(
      makeRequest(`http://localhost/api/commission-plans/${plan.id}/versions/apply-all`, 'POST', {
        effectiveFrom: '2026-12-20',
        wholePeriod: false,
      }),
      { params: Promise.resolve({ id: plan.id }) },
    )
    expect(applyRes.status).toBe(200)
    const applyBody = (await applyRes.json()) as {
      created: Array<{ userId: string; versionId: string }>
    }
    expect(applyBody.created).toHaveLength(1)

    const appliedRes = await getPlanVersion(
      makeRequest(
        `http://localhost/api/commission-plan-versions/${applyBody.created[0].versionId}`,
        'GET',
      ),
      { params: Promise.resolve({ id: applyBody.created[0].versionId }) },
    )
    const applied = (await appliedRes.json()) as { plan: Record<string, unknown> }
    expect(applied.plan).toEqual(scopedPlanBody(1000, 'both'))
  })

  it('16. a head of 4.4 without the scope freezes services on the individual and the bulk assignment', async () => {
    const legacyId = await withoutTenant(async (tx) => {
      const [row] = await tx
        .insert(schema.commissionPlans)
        .values({
          tenantId: TENANT_A,
          name: 'Legacy Head Plan',
          // The body exactly as station 4.4 wrote it: no scope at all.
          plan: {
            base: { enabled: true, calc: { kind: 'PCT' as const, bps: 1500 } },
            tiers: { enabled: false },
            package_sale: { enabled: false },
          },
          createdBy: USER_A_OWNER,
        })
        .returning()
      return row.id
    })

    const verRes = await createPlanVersion(
      makeRequest(`http://localhost/api/commission-plans/${legacyId}/versions`, 'POST', {
        userId: USER_A_STAFF_1,
        effectiveFrom: '2026-12-01',
        wholePeriod: false,
      }),
      { params: Promise.resolve({ id: legacyId }) },
    )
    expect(verRes.status).toBe(201)
    const version = (await verRes.json()) as { id: string }

    const frozenRes = await getPlanVersion(
      makeRequest(`http://localhost/api/commission-plan-versions/${version.id}`, 'GET'),
      { params: Promise.resolve({ id: version.id }) },
    )
    const frozen = (await frozenRes.json()) as { plan: Record<string, unknown> }
    expect(frozen.plan).toEqual(scopedPlanBody(1500))

    const applyRes = await applyAllPlanVersions(
      makeRequest(`http://localhost/api/commission-plans/${legacyId}/versions/apply-all`, 'POST', {
        effectiveFrom: '2026-12-20',
        wholePeriod: false,
      }),
      { params: Promise.resolve({ id: legacyId }) },
    )
    expect(applyRes.status).toBe(200)
    const applyBody = (await applyRes.json()) as {
      created: Array<{ userId: string; versionId: string }>
    }
    expect(applyBody.created).toHaveLength(1)

    const appliedRes = await getPlanVersion(
      makeRequest(
        `http://localhost/api/commission-plan-versions/${applyBody.created[0].versionId}`,
        'GET',
      ),
      { params: Promise.resolve({ id: applyBody.created[0].versionId }) },
    )
    const applied = (await appliedRes.json()) as { plan: Record<string, unknown> }
    expect(applied.plan).toEqual(scopedPlanBody(1500))

    // The historical JSON of the head is left as it was written.
    const head = await withoutTenant(async (tx) => {
      const [row] = await tx
        .select()
        .from(schema.commissionPlans)
        .where(eq(schema.commissionPlans.id, legacyId))
      return row
    })
    expect(head.plan).toEqual(validPlanBody(1500))
  })

  it('17. DB CHECKs refuse an invalid or null scope on both tables and accept an absent one', async () => {
    const refused = [null, 'gift_cards', 'Services', 1, true]
    for (const [index, bad] of refused.entries()) {
      await expect(
        pglite.query(
          `INSERT INTO "commission_plans" ("tenant_id", "name", "plan", "created_by")
           VALUES ($1, $2, $3::jsonb, $4)`,
          [
            TENANT_A,
            `Bad Scope Column Plan ${index}`,
            JSON.stringify({ ...validPlanBody(1000), commissionableLines: bad }),
            USER_A_OWNER,
          ],
        ),
      ).rejects.toThrow(/sc_plan_lines_ck|check constraint/i)
    }

    // A head of 4.4 carries no scope at all and stays valid.
    const legacy = await pglite.query(
      `INSERT INTO "commission_plans" ("tenant_id", "name", "plan", "created_by")
       VALUES ($1, $2, $3::jsonb, $4) RETURNING "id"`,
      [TENANT_A, 'Absent Scope Column Plan', JSON.stringify(validPlanBody(1000)), USER_A_OWNER],
    )
    const legacyId = (legacy.rows[0] as { id: string }).id

    for (const [index, bad] of refused.entries()) {
      await expect(
        pglite.query(
          `INSERT INTO "commission_plan_versions"
             ("tenant_id", "plan_id", "user_id", "version", "effective_from", "whole_period", "plan", "created_by")
           VALUES ($1, $2, $3, $4, '2026-12-01', false, $5::jsonb, $6)`,
          [
            TENANT_A,
            legacyId,
            USER_A_STAFF_1,
            index + 1,
            JSON.stringify({ ...validPlanBody(1000), commissionableLines: bad }),
            USER_A_OWNER,
          ],
        ),
      ).rejects.toThrow(/sc_version_lines_ck|check constraint/i)
    }

    // An explicit scope is valid on a version too.
    await expect(
      pglite.query(
        `INSERT INTO "commission_plan_versions"
           ("tenant_id", "plan_id", "user_id", "version", "effective_from", "whole_period", "plan", "created_by")
         VALUES ($1, $2, $3, $4, '2026-12-01', false, $5::jsonb, $6)`,
        [
          TENANT_A,
          legacyId,
          USER_A_STAFF_1,
          refused.length + 1,
          JSON.stringify(scopedPlanBody(1000, 'both')),
          USER_A_OWNER,
        ],
      ),
    ).resolves.toBeDefined()
  })
})
