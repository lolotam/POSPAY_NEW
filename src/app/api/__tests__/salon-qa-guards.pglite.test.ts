/** @jest-environment node */

/**
 * The order of the refusals of the routes of the salon (P2 of the review).
 *
 * The refusals keep the order of the house: the session (401), the refusals
 * of the person (403), the business type of the company (404), the body of
 * the request (400), the conflict (409) and the quota of the plan (402).
 *
 * The suite drives the REAL handlers: the version of a plan, the
 * self-service of the commissions, the payout of the legacy engine, the
 * counters of the dashboard and the card of the appointments.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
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

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

/** True when the suite refuses the writes with the quota of the plan. */
let mockQuotaBlocked = false

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => {
    if (!mockQuotaBlocked) return null
    const { NextResponse } = jest.requireActual('next/server')
    return NextResponse.json(
      { error: 'Database storage limit reached.', code: 'STORAGE_LIMIT' },
      { status: 402 },
    )
  }),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/notifications/auto-trigger', () => ({
  triggerNotification: jest.fn(async () => {}),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import type { CommissionPlanWire } from '@/lib/commissions/engine/plan-wire'
import { GET as getPlanVersion } from '@/app/api/commission-plan-versions/[id]/route'
import { GET as getMyCommissions } from '@/app/api/my/commissions/route'
import { POST as createCommissionPayout } from '@/app/api/commission-payouts/route'
import { GET as getDashboardStats } from '@/app/api/dashboard/stats/route'
import { GET as getNumberCard } from '@/app/api/workspace/number-card/route'
import { PUT as updateAppointment } from '@/app/api/appointments/[id]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_SALON = 'a1111111-1111-4111-8111-111111111111'
const TENANT_AUTO = 'a2222222-2222-4222-8222-222222222222'
const TENANT_RETAIL = 'a3333333-3333-4333-8333-333333333333'

const USER_SALON = 'b1111111-1111-4111-8111-111111111111'
const USER_AUTO = 'b2222222-2222-4222-8222-222222222222'
const USER_REPORT = 'b3333333-3333-4333-8333-333333333333'

const ACT_SALON = 'c1111111-1111-4111-8111-111111111111'
const ACT_AUTO = 'c2222222-2222-4222-8222-222222222222'
const ACT_RETAIL = 'c3333333-3333-4333-8333-333333333333'

const BRANCH_SALON = 'd1111111-1111-4111-8111-111111111111'
const BRANCH_AUTO = 'd2222222-2222-4222-8222-222222222222'
const BRANCH_RETAIL = 'd3333333-3333-4333-8333-333333333333'

const PLAN_SALON = 'e1111111-1111-4111-8111-111111111111'
const VERSION_SALON = 'e2222222-2222-4222-8222-222222222222'

const APPOINTMENT_AUTO = 'f1111111-1111-4111-8111-111111111111'

const COMMISSION_AUTO = 'f2222222-1111-4111-8111-111111111111'

const PLAN_BODY: CommissionPlanWire = {
  base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
  tiers: { enabled: false },
  package_sale: { enabled: false },
  commissionableLines: 'services',
}

function buildSession(
  tenantId: string,
  businessType: string,
  role: string = 'owner',
  userId: string = USER_SALON,
) {
  return {
    user: {
      id: userId,
      accountId: null,
      email: userId + '@example.com',
      name: 'Person',
      role,
      tenantId,
      tenantSlug: 'company',
      tenantName: 'Company',
      businessType,
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }
}

/** The person of each company of the suite. */
const USER_OF_TENANT: Record<string, string> = {
  [TENANT_SALON]: USER_SALON,
  [TENANT_AUTO]: USER_AUTO,
  [TENANT_RETAIL]: USER_AUTO,
}

function useActor(tenantId: string, businessType: string, role = 'owner', userId?: string) {
  const person = userId ?? USER_OF_TENANT[tenantId] ?? USER_SALON
  mockAuthWithCompany.mockResolvedValue(buildSession(tenantId, businessType, role, person))
  mockResolveUserIdRequired.mockResolvedValue(person)
}

function makeRequest(url: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

function idParams(id: string) {
  return { params: Promise.resolve({ id }) }
}

describe('the order of the refusals of the routes of the salon (PGlite)', () => {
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
      await tx.insert(schema.tenants).values([
        {
          id: TENANT_SALON,
          name: 'Salon Co',
          slug: 'salon-co',
          email: 'salon@example.com',
          businessType: 'salon',
          currency: 'KWD',
        },
        {
          id: TENANT_AUTO,
          name: 'Service Co',
          slug: 'service-co',
          email: 'service@example.com',
          businessType: 'auto_service',
          currency: 'KWD',
        },
        {
          id: TENANT_RETAIL,
          name: 'Retail Co',
          slug: 'retail-co',
          email: 'retail@example.com',
          businessType: 'retail',
          currency: 'KWD',
        },
      ])

      await tx.insert(schema.users).values([
        {
          id: USER_SALON,
          tenantId: TENANT_SALON,
          email: 'salon@example.com',
          passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
          fullName: 'Salon Owner',
          role: 'owner',
        },
        {
          id: USER_AUTO,
          tenantId: TENANT_AUTO,
          email: 'service@example.com',
          passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
          fullName: 'Service Owner',
          role: 'owner',
        },
        {
          id: USER_REPORT,
          tenantId: TENANT_AUTO,
          email: 'report@example.com',
          passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
          fullName: 'Report Reader',
          role: 'report_user',
        },
      ])

      await tx.insert(schema.activities).values([
        {
          id: ACT_SALON,
          tenantId: TENANT_SALON,
          name: 'Salon Ops',
          businessType: 'salon',
          isDefault: true,
          isActive: true,
        },
        {
          id: ACT_AUTO,
          tenantId: TENANT_AUTO,
          name: 'Service Ops',
          businessType: 'auto_service',
          isDefault: true,
          isActive: true,
        },
        {
          id: ACT_RETAIL,
          tenantId: TENANT_RETAIL,
          name: 'Retail Ops',
          businessType: 'retail',
          isDefault: true,
          isActive: true,
        },
      ])

      await tx.insert(schema.branches).values([
        {
          id: BRANCH_SALON,
          tenantId: TENANT_SALON,
          activityId: ACT_SALON,
          name: 'Salon Branch',
          code: 'SAL',
          isDefault: true,
          isActive: true,
        },
        {
          id: BRANCH_AUTO,
          tenantId: TENANT_AUTO,
          activityId: ACT_AUTO,
          name: 'Service Branch',
          code: 'SVC',
          isDefault: true,
          isActive: true,
        },
        {
          id: BRANCH_RETAIL,
          tenantId: TENANT_RETAIL,
          activityId: ACT_RETAIL,
          name: 'Retail Branch',
          code: 'RET',
          isDefault: true,
          isActive: true,
        },
      ])

      await tx.insert(schema.commissionPlans).values({
        id: PLAN_SALON,
        tenantId: TENANT_SALON,
        name: 'Salon Plan',
        plan: PLAN_BODY,
        isActive: true,
        createdBy: USER_SALON,
      })

      await tx.insert(schema.commissionPlanVersions).values({
        id: VERSION_SALON,
        tenantId: TENANT_SALON,
        planId: PLAN_SALON,
        userId: USER_SALON,
        version: 1,
        effectiveFrom: '2026-01-01',
        wholePeriod: false,
        plan: PLAN_BODY,
        createdBy: USER_SALON,
      })

      const today = new Date().toISOString().split('T')[0]
      await tx.insert(schema.appointments).values({
        id: APPOINTMENT_AUTO,
        tenantId: TENANT_AUTO,
        branchId: BRANCH_AUTO,
        scheduledDate: today,
        scheduledTime: '10:00:00',
        durationMinutes: 60,
        status: 'scheduled',
      })
    })
  }, 240_000)

  beforeEach(async () => {
    jest.clearAllMocks()
    process.env.DATABASE_APP_ROLE = 'app_user'
    mockQuotaBlocked = false
  })

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  // ==================== 1. THE VERSION OF A PLAN ====================

  describe('1. The version of a plan of the salon', () => {
    it('answers the version to a salon and refuses a company of another type before the body of the request is read', async () => {
      useActor(TENANT_SALON, 'salon')

      const okRes = await getPlanVersion(
        makeRequest('http://localhost/api/commission-plan-versions/' + VERSION_SALON, 'GET'),
        idParams(VERSION_SALON)
      )
      expect(okRes.status).toBe(200)
      expect(await okRes.json()).toMatchObject({ id: VERSION_SALON, planId: PLAN_SALON })

      // A company that does not run the engine of the salon never learns that
      // the route exists, and it learns it before the body of the request is
      // read: an id that is not even an id is answered with the refusal of
      // the business type and not with the refusal of the body.
      useActor(TENANT_AUTO, 'auto_service')
      const foreignRes = await getPlanVersion(
        makeRequest('http://localhost/api/commission-plan-versions/not-a-uuid', 'GET'),
        idParams('not-a-uuid')
      )
      expect(foreignRes.status).toBe(404)
      expect(await foreignRes.json()).toEqual({ error: 'Not found' })

      // A salon reads the body of the request after the refusals of the
      // person and of the business type.
      useActor(TENANT_SALON, 'salon')
      const brokenRes = await getPlanVersion(
        makeRequest('http://localhost/api/commission-plan-versions/not-a-uuid', 'GET'),
        idParams('not-a-uuid')
      )
      expect(brokenRes.status).toBe(400)
    })
  })

  // ==================== 2. THE SELF-SERVICE OF THE COMMISSIONS ====================

  describe('2. The self-service of the commissions', () => {
    it('answers 404 to a salon and the legacy answer to a company that runs the legacy engine', async () => {
      useActor(TENANT_SALON, 'salon')
      const salonRes = await getMyCommissions(
        makeRequest('http://localhost/api/my/commissions', 'GET')
      )
      expect(salonRes.status).toBe(404)
      expect(await salonRes.json()).toEqual({ error: 'Not found' })

      useActor(TENANT_AUTO, 'auto_service')
      const otherRes = await getMyCommissions(
        makeRequest('http://localhost/api/my/commissions', 'GET')
      )
      expect(otherRes.status).toBe(200)
    })
  })

  // ==================== 3. THE QUOTA OF THE PLAN ====================

  describe('3. The quota of the legacy engine', () => {
    it('refuses a broken body and a body with no commission to pay with 400 before it asks the quota, and answers 402 for a body that has one', async () => {
      mockQuotaBlocked = true
      useActor(TENANT_AUTO, 'auto_service')

      const brokenRes = await createCommissionPayout(
        makeRequest('http://localhost/api/commission-payouts', 'POST', {}),
      )
      expect(brokenRes.status).toBe(400)

      // The quota of the plan comes LAST: a request that is refused for a
      // reason of its own never reaches it. There is no commission to pay in
      // this period, so the refusal of the request itself answers first.
      const noCommissionRes = await createCommissionPayout(
        makeRequest('http://localhost/api/commission-payouts', 'POST', {
          userId: USER_AUTO,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31',
        }),
      )
      expect(noCommissionRes.status).toBe(400)

      // A request that has a commission to pay reaches the quota of the
      // plan, and the plan refuses it.
      await withoutTenant(async (tx) => {
        await tx.insert(schema.commissions).values({
          id: COMMISSION_AUTO,
          tenantId: TENANT_AUTO,
          userId: USER_AUTO,
          itemName: 'Service',
          amount: '100.000',
          rate: '10',
          rateType: 'percentage',
          commissionAmount: '10.000',
          status: 'approved',
          createdAt: new Date('2026-01-15T10:00:00.000Z'),
        })
      })

      const blockedRes = await createCommissionPayout(
        makeRequest('http://localhost/api/commission-payouts', 'POST', {
          userId: USER_AUTO,
          periodStart: '2026-01-01',
          periodEnd: '2026-01-31',
        }),
      )
      expect(blockedRes.status).toBe(402)

      // The suite leaves the company of the test as it found it.
      await withoutTenant(async (tx) => {
        await tx.delete(schema.commissions).where(eq(schema.commissions.id, COMMISSION_AUTO))
      })
    })
  })

  // ==================== 4. THE COUNTER OF THE APPOINTMENTS ====================

  describe('4. The counter of the appointments', () => {
    it('is answered to a company of the service center and to a person that manages the appointments alone', async () => {
      useActor(TENANT_AUTO, 'auto_service')
      const ownerRes = await getDashboardStats()
      expect(ownerRes.status).toBe(200)
      const ownerStats = (await ownerRes.json()) as {
        stats: Record<string, number>
      }
      expect(ownerStats.stats.todayAppointments).toBe(1)

      useActor(TENANT_AUTO, 'auto_service', 'report_user', USER_REPORT)
      const reportRes = await getDashboardStats()
      const reportStats = (await reportRes.json()) as {
        stats: Record<string, number>
      }
      expect(reportStats.stats.todayAppointments).toBeUndefined()

      useActor(TENANT_SALON, 'salon')
      const salonRes = await getDashboardStats()
      const salonStats = (await salonRes.json()) as {
        stats: Record<string, number>
      }
      expect(salonStats.stats.todayAppointments).toBeUndefined()
    })
  })

  // ==================== 5. THE CARD OF THE APPOINTMENTS ====================

  describe('5. The card of the appointments of the workspace', () => {
    it('is read for a company of the service center and left out for the others', async () => {
      useActor(TENANT_AUTO, 'auto_service')
      const ownerRes = await getNumberCard(
        makeRequest('http://localhost/api/workspace/number-card?keys=today_appointments', 'GET'),
      )
      expect(ownerRes.status).toBe(200)
      expect(await ownerRes.json()).toHaveProperty('today_appointments')

      useActor(TENANT_SALON, 'salon')
      const salonRes = await getNumberCard(
        makeRequest('http://localhost/api/workspace/number-card?keys=today_appointments', 'GET'),
      )
      expect(salonRes.status).toBe(200)
      expect(await salonRes.json()).not.toHaveProperty('today_appointments')
    })
  })

  // ==================== 6. ONE READ OF THE SESSION ====================

  describe('6. The session of the update of an appointment', () => {
    it('is read once: the guard hands its session to the transaction', async () => {
      useActor(TENANT_AUTO, 'auto_service')

      const res = await updateAppointment(
        makeRequest('http://localhost/api/appointments/' + APPOINTMENT_AUTO, 'PUT', {
          status: 'confirmed',
        }),
        idParams(APPOINTMENT_AUTO),
      )
      expect(res).toBeDefined()
      expect(res!.status).toBe(200)
      expect(mockAuthWithCompany).toHaveBeenCalledTimes(1)

      const [row] = await withoutTenant((tx) =>
        tx.select().from(schema.appointments).where(eq(schema.appointments.id, APPOINTMENT_AUTO))
      )
      expect(row.status).toBe('confirmed')
    })
  })
})
