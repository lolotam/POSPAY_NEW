/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  seedRestaurantDeliveryFixture,
  type FixtureRole,
} from '@/lib/db/test-support/restaurant-delivery-fixture'
import { authWithCompany } from '@/lib/auth'
import type { DeliveryDayHours } from '@/lib/pos/delivery/types'

let pg: PGlite

jest.mock('@/lib/db/pool', () => {
  function pool() {
    const clients = pgliteAsPool(pg)
    return {
      ...clients,
      query: async (q: string, v?: unknown[]) => (await clients.connect()).query(q, v),
    }
  }
  return { getSharedPool: pool, getTenantPool: pool, closeSharedPool: jest.fn() }
})
jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(async (session: { user: { id: string } }) => session.user.id),
}))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

import { GET, PUT } from '@/app/api/branches/[id]/delivery-policy/route'

const oldRole = process.env.DATABASE_APP_ROLE
let f: Awaited<ReturnType<typeof seedRestaurantDeliveryFixture>>

type RouteSession = NonNullable<Parameters<typeof seedRestaurantDeliveryFixture>[0]> extends never
  ? never
  : Record<string, unknown>

function sessionFor(
  user: FixtureRole,
  tenantId: string,
  tenantSlug: string,
  options: { role?: string; businessType?: string; name?: string } = {},
): RouteSession {
  const role = options.role ?? user.role
  return {
    user: {
      id: user.id,
      role,
      customRoleId: null,
      businessType: options.businessType ?? 'restaurant',
      mode: 'company',
      isOwner: role === 'owner',
      tenantId,
      tenantSlug,
      name: options.name ?? user.name,
      email: user.email,
    },
  }
}

function signIn(session: RouteSession) {
  ;(authWithCompany as jest.Mock).mockResolvedValue(session)
}

function getRequest(branchId: string): NextRequest {
  return new NextRequest(`http://localhost/api/branches/${branchId}/delivery-policy`)
}

function putRequest(branchId: string, body: unknown): NextRequest {
  return new NextRequest(`http://localhost/api/branches/${branchId}/delivery-policy`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function callGet(branchId: string) {
  return GET(getRequest(branchId), { params: Promise.resolve({ id: branchId }) })
}

function callPut(branchId: string, body: unknown) {
  return PUT(putRequest(branchId, body), { params: Promise.resolve({ id: branchId }) })
}

const closed: DeliveryDayHours = { mode: 'closed' }

function standardWeekly() {
  return {
    sunday: { mode: 'periods' as const, periods: [{ open: '10:00', close: '23:00' }] },
    monday: { mode: 'periods' as const, periods: [{ open: '10:00', close: '23:00' }] },
    tuesday: { mode: 'periods' as const, periods: [{ open: '10:00', close: '23:00' }] },
    wednesday: { mode: 'periods' as const, periods: [{ open: '10:00', close: '23:00' }] },
    thursday: { mode: 'periods' as const, periods: [{ open: '10:00', close: '23:00' }] },
    friday: { mode: 'periods' as const, periods: [{ open: '14:00', close: '23:00' }] },
    saturday: closed,
  }
}

function salmiya(overrides: Record<string, unknown> = {}) {
  return {
    nameAr: 'السالمية',
    nameEn: 'Salmiya',
    fee: '0.750',
    minimumOrder: '3.000',
    freeDeliveryFrom: '8.000',
    isActive: true,
    ...overrides,
  }
}

function hawally(overrides: Record<string, unknown> = {}) {
  return {
    nameAr: 'حولي',
    nameEn: 'Hawally',
    fee: '1.250',
    minimumOrder: '4.000',
    freeDeliveryFrom: null,
    isActive: true,
    ...overrides,
  }
}

async function resetBaseline(): Promise<void> {
  const tenants = [f.a.tenantId, f.b.tenantId]
  await pg.query(
    "delete from activity_logs where tenant_id = any($1::uuid[]) and entity_type = 'restaurant_delivery_policy'",
    [tenants],
  )
  await pg.query('delete from restaurant_delivery_calendar_exceptions where tenant_id = any($1::uuid[])', [tenants])
  await pg.query('delete from restaurant_delivery_areas where tenant_id = any($1::uuid[])', [tenants])
  await pg.query('delete from restaurant_delivery_policies where tenant_id = any($1::uuid[])', [tenants])
  await pg.query('delete from user_scopes where tenant_id = any($1::uuid[])', [tenants])
  await pg.query("update users set access_mode = 'company' where tenant_id = any($1::uuid[])", [tenants])

  const policies: Array<{
    branchId: string
    tenantId: string
    isActive: boolean
    revision: number
    weeklyHours: unknown
    activatedAt: string | null
    updatedBy: string
  }> = [
    {
      branchId: f.a1.branchId,
      tenantId: f.a.tenantId,
      isActive: f.policies.a1!.isActive,
      revision: f.policies.a1!.revision,
      weeklyHours: f.policies.a1!.weeklyHours,
      activatedAt: f.fixedAt,
      updatedBy: f.managerA.id,
    },
    {
      branchId: f.a2.branchId,
      tenantId: f.a.tenantId,
      isActive: f.policies.a2!.isActive,
      revision: f.policies.a2!.revision,
      weeklyHours: f.policies.a2!.weeklyHours,
      activatedAt: null,
      updatedBy: f.managerA.id,
    },
    {
      branchId: f.b1.branchId,
      tenantId: f.b.tenantId,
      isActive: f.policies.b1!.isActive,
      revision: f.policies.b1!.revision,
      weeklyHours: f.policies.b1!.weeklyHours,
      activatedAt: f.fixedAt,
      updatedBy: f.managerB.id,
    },
  ]
  for (const policy of policies) {
    await pg.query(
      `insert into restaurant_delivery_policies
         (tenant_id, branch_id, is_active, revision, weekly_hours, activated_at, updated_by, updated_at)
       values ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)`,
      [
        policy.tenantId,
        policy.branchId,
        policy.isActive,
        policy.revision,
        policy.weeklyHours === null ? null : JSON.stringify(policy.weeklyHours),
        policy.activatedAt,
        policy.updatedBy,
        f.fixedAt,
      ],
    )
  }

  const areas = [
    { area: f.areas.a1Active!, updatedAt: f.fixedAt },
    { area: f.areas.a1Inactive!, updatedAt: f.fixedAt },
    { area: f.areas.a2Active!, updatedAt: f.fixedAt },
    { area: f.areas.b1Active!, updatedAt: f.fixedAt },
  ]
  for (const { area, updatedAt } of areas) {
    await pg.query(
      `insert into restaurant_delivery_areas
         (id, tenant_id, branch_id, name_ar, name_en, normalized_name_ar, normalized_name_en,
          fee, minimum_order, free_delivery_from, is_active, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        area.id,
        area.tenantId,
        area.branchId,
        area.nameAr,
        area.nameEn,
        area.normalizedNameAr,
        area.normalizedNameEn,
        area.fee,
        area.minimumOrder,
        area.freeDeliveryFrom,
        area.isActive,
        updatedAt,
      ],
    )
  }

  const exception = f.exceptions.a1Closed!
  await pg.query(
    `insert into restaurant_delivery_calendar_exceptions
       (id, tenant_id, branch_id, local_date, hours, updated_at)
     values ($1, $2, $3, $4, $5::jsonb, $6)`,
    [
      exception.id,
      exception.tenantId,
      exception.branchId,
      exception.localDate,
      JSON.stringify(exception.hours),
      f.fixedAt,
    ],
  )
}

async function auditRows(tenantId: string, branchId: string) {
  const result = await pg.query<{
    action: string
    user_id: string
    entity_type: string
    metadata: Record<string, unknown>
  }>(
    `select action, user_id, entity_type, metadata
       from activity_logs
      where tenant_id = $1 and entity_type = 'restaurant_delivery_policy' and entity_id = $2`,
    [tenantId, branchId],
  )
  return result.rows
}

beforeAll(async () => {
  pg = await createMigratedPglite()
  f = await seedRestaurantDeliveryFixture(pg)
  process.env.DATABASE_APP_ROLE = 'app_user'
}, 120000)

afterAll(async () => {
  if (oldRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = oldRole
  await pg?.close()
})

beforeEach(async () => {
  jest.clearAllMocks()
  await resetBaseline()
})

describe('GET /api/branches/[id]/delivery-policy', () => {
  it('returns the empty draft for a branch without a policy', async () => {
    signIn(sessionFor(f.ownerB, f.b.tenantId, f.b.slug))
    const response = await callGet(f.b2.branchId)
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body).toMatchObject({
      branch: { id: f.b2.branchId, code: f.b2.code },
      currency: 'KWD',
      timeZone: 'Asia/Kuwait',
      revision: 0,
      isActive: false,
      activatedAt: null,
      weeklyHours: null,
      areas: [],
      calendarExceptions: [],
    })
  })

  it('returns all seven weekly settings, areas and dated replacements', async () => {
    signIn(sessionFor(f.managerA, f.a.tenantId, f.a.slug))
    const response = await callGet(f.a1.branchId)
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body).toMatchObject({
      revision: 3,
      isActive: true,
      weeklyHours: f.policies.a1!.weeklyHours,
      calendarExceptions: [{ localDate: f.exceptions.a1Closed!.localDate, hours: { mode: 'closed' } }],
    })
    expect(body.areas).toHaveLength(2)
    expect(body.areas.find((area: { id: string }) => area.id === f.areas.a1Active!.id)).toMatchObject({
      nameAr: 'السالمية',
      nameEn: 'Salmiya',
      fee: '0.750',
      minimumOrder: '3.000',
      freeDeliveryFrom: '8.000',
      isActive: true,
    })
  })

  it('refuses cashier, waiter, chef and non-restaurant actors with DELIVERY_SETTINGS_FORBIDDEN', async () => {
    for (const role of [f.cashierA, f.waiterA, f.chefA]) {
      signIn(sessionFor(role, f.a.tenantId, f.a.slug))
      const response = await callGet(f.a1.branchId)
      expect(response.status).toBe(403)
      const body = await response.json()
      expect(body.code).toBe('DELIVERY_SETTINGS_FORBIDDEN')
      expect(body.revision).toBeUndefined()
    }
    signIn(sessionFor(f.ownerA, f.a.tenantId, f.a.slug, { businessType: 'retail' }))
    expect((await callGet(f.a1.branchId)).status).toBe(403)
  })

  it('requires authentication', async () => {
    ;(authWithCompany as jest.Mock).mockResolvedValue(null)
    expect((await callGet(f.a1.branchId)).status).toBe(401)
    expect((await callPut(f.a1.branchId, {})).status).toBe(401)
  })

  it('conceals a branch outside the manager scope and other tenants', async () => {
    await pg.query("update users set access_mode = 'scoped' where id = $1", [f.managerA.id])
    await pg.query(
      'insert into user_scopes (tenant_id, user_id, branch_id) values ($1, $2, $3)',
      [f.a.tenantId, f.managerA.id, f.a1.branchId],
    )
    signIn(sessionFor(f.managerA, f.a.tenantId, f.a.slug))
    expect((await callGet(f.a1.branchId)).status).toBe(200)

    const outOfScope = await callGet(f.a2.branchId)
    expect(outOfScope.status).toBe(404)
    expect(await outOfScope.json()).toMatchObject({ reason: 'ROW_NOT_FOUND' })

    const putOutOfScope = await callPut(f.a2.branchId, {
      expectedRevision: 1,
      isActive: false,
      weeklyHours: null,
      areas: [hawally()],
    })
    expect(putOutOfScope.status).toBe(404)

    signIn(sessionFor(f.managerA, f.a.tenantId, f.a.slug))
    const crossTenant = await callGet(f.b1.branchId)
    expect(crossTenant.status).toBe(404)
  })
})

describe('PUT /api/branches/[id]/delivery-policy', () => {
  it('creates the first policy under the parent lock, checks stale revisions and audits activation/deactivation', async () => {
    signIn(sessionFor(f.managerB, f.b.tenantId, f.b.slug))

    const created = await callPut(f.b2.branchId, {
      expectedRevision: 0,
      isActive: false,
      weeklyHours: null,
      areas: [salmiya()],
      calendarExceptions: [],
    })
    expect(created.status).toBe(200)
    const createdBody = await created.json()
    expect(createdBody).toMatchObject({ revision: 1, isActive: false, activatedAt: null })
    expect(createdBody.areas).toHaveLength(1)
    expect(createdBody.areas[0]).toMatchObject({ nameEn: 'Salmiya', fee: '0.750' })

    let audit = await auditRows(f.b.tenantId, f.b2.branchId)
    expect(audit.map((row) => row.metadata.operation)).toEqual(['delivery.policy.publish'])
    expect(audit[0].user_id).toBe(f.managerB.id)
    expect(audit[0].metadata).toMatchObject({ revision: 1, isActive: false, branchId: f.b2.branchId })

    // Stale revision is refused without a change.
    const stale = await callPut(f.b2.branchId, {
      expectedRevision: 0,
      isActive: false,
      weeklyHours: standardWeekly(),
      areas: [salmiya()],
    })
    expect(stale.status).toBe(409)
    expect(await stale.json()).toMatchObject({ code: 'CONFLICT', currentRevision: 1 })
    expect((await callGet(f.b2.branchId)).status).toBe(200)

    const activated = await callPut(f.b2.branchId, {
      expectedRevision: 1,
      isActive: true,
      weeklyHours: standardWeekly(),
      areas: [salmiya({ id: createdBody.areas[0].id, fee: '0.850' })],
      calendarExceptions: [{ localDate: '2026-12-31', hours: { mode: 'closed' } }],
    })
    expect(activated.status).toBe(200)
    const activatedBody = await activated.json()
    expect(activatedBody).toMatchObject({ revision: 2, isActive: true })
    expect(activatedBody.activatedAt).toEqual(expect.any(String))
    expect(activatedBody.areas[0]).toMatchObject({ id: createdBody.areas[0].id, fee: '0.850' })
    expect(activatedBody.calendarExceptions).toEqual([
      { localDate: '2026-12-31', hours: { mode: 'closed' } },
    ])

    audit = await auditRows(f.b.tenantId, f.b2.branchId)
    expect(audit.map((row) => row.metadata.operation).sort()).toEqual([
      'delivery.policy.activate',
      'delivery.policy.publish',
      'delivery.policy.publish',
    ])
    expect(audit.filter((row) => row.metadata.operation === 'delivery.policy.activate')[0].metadata)
      .toMatchObject({ revision: 2, isActive: true, previousActive: false })

    const deactivated = await callPut(f.b2.branchId, {
      expectedRevision: 2,
      isActive: false,
      weeklyHours: standardWeekly(),
      areas: [salmiya({ id: createdBody.areas[0].id, fee: '0.850' })],
      calendarExceptions: [],
    })
    expect(deactivated.status).toBe(200)
    expect(await deactivated.json()).toMatchObject({ revision: 3, isActive: false, activatedAt: null })
    audit = await auditRows(f.b.tenantId, f.b2.branchId)
    expect(audit.filter((row) => row.metadata.operation === 'delivery.policy.deactivate')).toHaveLength(1)
    expect(audit.find((row) => row.metadata.operation === 'delivery.policy.deactivate')!.metadata)
      .toMatchObject({ revision: 3, isActive: false, previousActive: true })
  })

  it('activates one branch while the other branches keep their independent published terms', async () => {
    signIn(sessionFor(f.managerA, f.a.tenantId, f.a.slug))
    const activation = await callPut(f.a2.branchId, {
      expectedRevision: 1,
      isActive: true,
      weeklyHours: standardWeekly(),
      areas: [hawally({ id: f.areas.a2Active!.id, fee: '1.300' })],
      calendarExceptions: [],
    })
    expect(activation.status).toBe(200)
    expect(await activation.json()).toMatchObject({
      revision: 2,
      isActive: true,
      areas: [{ id: f.areas.a2Active!.id, nameEn: 'Hawally', fee: '1.300' }],
    })

    // A1 stays active with its own revision, fee and calendar.
    const a1 = await (await callGet(f.a1.branchId)).json()
    expect(a1).toMatchObject({ revision: 3, isActive: true })
    expect(a1.areas.find((area: { id: string }) => area.id === f.areas.a1Active!.id).fee).toBe('0.750')
    expect(a1.calendarExceptions).toHaveLength(1)

    // Tenant B keeps its own Salmiya tariff and revision.
    signIn(sessionFor(f.ownerB, f.b.tenantId, f.b.slug))
    const b1 = await (await callGet(f.b1.branchId)).json()
    expect(b1).toMatchObject({ revision: 2, isActive: true })
    expect(b1.areas[0]).toMatchObject({ nameEn: 'Salmiya', fee: '0.900', minimumOrder: '2.000' })

    // Another tenant cannot write this branch.
    signIn(sessionFor(f.ownerB, f.b.tenantId, f.b.slug))
    const crossTenant = await callPut(f.a1.branchId, {
      expectedRevision: 3,
      isActive: true,
      weeklyHours: standardWeekly(),
      areas: [salmiya({ id: f.areas.a1Active!.id, fee: '0.100' })],
    })
    expect(crossTenant.status).toBe(404)
    signIn(sessionFor(f.managerA, f.a.tenantId, f.a.slug))
    expect((await (await callGet(f.a1.branchId)).json()).areas
      .find((area: { id: string }) => area.id === f.areas.a1Active!.id).fee).toBe('0.750')
  })

  it('deactivates omitted areas instead of removing them and keeps stable area identifiers', async () => {
    signIn(sessionFor(f.managerA, f.a.tenantId, f.a.slug))
    const expanded = await callPut(f.a2.branchId, {
      expectedRevision: 1,
      isActive: false,
      weeklyHours: standardWeekly(),
      areas: [hawally({ id: f.areas.a2Active!.id, fee: '1.300' }), salmiya()],
      calendarExceptions: [],
    })
    expect(expanded.status).toBe(200)
    const expandedBody = await expanded.json()
    const addedId = expandedBody.areas.find((area: { nameEn: string }) => area.nameEn === 'Salmiya')?.id
    expect(addedId).toEqual(expect.any(String))
    expect(expandedBody.areas.find((area: { id: string }) => area.id === f.areas.a2Active!.id))
      .toMatchObject({ fee: '1.300' })

    const narrowed = await callPut(f.a2.branchId, {
      expectedRevision: 2,
      isActive: false,
      weeklyHours: standardWeekly(),
      areas: [hawally({ id: f.areas.a2Active!.id, fee: '1.300' })],
      calendarExceptions: [],
    })
    expect(narrowed.status).toBe(200)
    const narrowedBody = await narrowed.json()
    expect(narrowedBody.areas.find((area: { id: string }) => area.id === addedId))
      .toMatchObject({ isActive: false })

    const stored = await pg.query<{ id: string; is_active: boolean }>(
      'select id, is_active from restaurant_delivery_areas where tenant_id = $1 and branch_id = $2 and id = $3',
      [f.a.tenantId, f.a2.branchId, addedId],
    )
    expect(stored.rows).toEqual([{ id: addedId, is_active: false }])
  })

  it('refuses activation with incomplete settings and preserves the effective policy', async () => {
    signIn(sessionFor(f.managerA, f.a.tenantId, f.a.slug))
    const beforeAudit = await auditRows(f.a.tenantId, f.a1.branchId)

    const noHours = await callPut(f.a1.branchId, {
      expectedRevision: 3,
      isActive: true,
      weeklyHours: null,
      areas: [salmiya({ id: f.areas.a1Active!.id })],
    })
    expect(noHours.status).toBe(400)
    expect(await noHours.json()).toMatchObject({ code: 'DELIVERY_CONFIG_INCOMPLETE' })

    const noActiveArea = await callPut(f.a1.branchId, {
      expectedRevision: 3,
      isActive: true,
      weeklyHours: standardWeekly(),
      areas: [salmiya({ id: f.areas.a1Active!.id, isActive: false })],
    })
    expect(noActiveArea.status).toBe(400)
    expect(await noActiveArea.json()).toMatchObject({ code: 'DELIVERY_CONFIG_INCOMPLETE' })

    const view = await (await callGet(f.a1.branchId)).json()
    expect(view).toMatchObject({ revision: 3, isActive: true })
    expect(view.areas.find((area: { id: string }) => area.id === f.areas.a1Active!.id).isActive).toBe(true)
    expect(await auditRows(f.a.tenantId, f.a1.branchId)).toHaveLength(beforeAudit.length)
  })

  it.each([
    {
      name: 'negative fee',
      areas: () => [salmiya({ id: f.areas.a1Active!.id, fee: '-0.001' })],
      code: 'DELIVERY_ZONE_INVALID',
      weeklyHours: undefined,
    },
    {
      name: 'excessive KWD precision',
      areas: () => [salmiya({ id: f.areas.a1Active!.id, fee: '0.7501' })],
      code: 'DELIVERY_ZONE_INVALID',
      weeklyHours: undefined,
    },
    {
      name: 'free threshold below minimum',
      areas: () => [salmiya({ id: f.areas.a1Active!.id, minimumOrder: '3.000', freeDeliveryFrom: '2.000' })],
      code: 'DELIVERY_ZONE_INVALID',
      weeklyHours: undefined,
    },
    {
      name: 'duplicate active coverage',
      areas: () => [salmiya({ id: f.areas.a1Active!.id }), salmiya()],
      code: 'DELIVERY_ZONE_OVERLAP',
      weeklyHours: undefined,
    },
    {
      name: 'overlapping opening periods',
      areas: undefined,
      code: 'DELIVERY_HOURS_INVALID',
      weeklyHours: {
        ...standardWeekly(),
        sunday: {
          mode: 'periods',
          periods: [
            { open: '10:00', close: '15:00' },
            { open: '14:00', close: '23:00' },
          ],
        },
      },
    },
    {
      name: 'duplicate dated replacement',
      areas: undefined,
      code: 'DELIVERY_HOURS_INVALID',
      weeklyHours: undefined,
      calendarExceptions: [
        { localDate: '2026-12-31', hours: { mode: 'closed' } },
        { localDate: '2026-12-31', hours: { mode: 'all_day' } },
      ],
    },
  ])('rejects $name without partial change', async ({ areas, code, weeklyHours, ...extra }) => {
    signIn(sessionFor(f.managerA, f.a.tenantId, f.a.slug))
    const response = await callPut(f.a1.branchId, {
      expectedRevision: 3,
      isActive: false,
      weeklyHours: weeklyHours ?? standardWeekly(),
      areas: areas ? areas() : [salmiya({ id: f.areas.a1Active!.id })],
      ...('calendarExceptions' in extra ? { calendarExceptions: extra.calendarExceptions } : {}),
    })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code })

    const view = await (await callGet(f.a1.branchId)).json()
    expect(view).toMatchObject({ revision: 3, isActive: true })
    expect(view.areas.find((area: { id: string }) => area.id === f.areas.a1Active!.id).fee).toBe('0.750')
    expect(view.calendarExceptions).toHaveLength(1)
    expect(await auditRows(f.a.tenantId, f.a1.branchId)).toHaveLength(0)
  })

  it('rejects unknown area identifiers and refuses unauthorized editors', async () => {
    signIn(sessionFor(f.managerA, f.a.tenantId, f.a.slug))
    const unknownArea = await callPut(f.a1.branchId, {
      expectedRevision: 3,
      isActive: true,
      weeklyHours: standardWeekly(),
      areas: [salmiya({ id: '00000000-0000-4000-8000-000000000000' })],
    })
    expect(unknownArea.status).toBe(400)
    expect(await unknownArea.json()).toMatchObject({ code: 'DELIVERY_ZONE_INVALID' })

    signIn(sessionFor(f.cashierA, f.a.tenantId, f.a.slug))
    const cashier = await callPut(f.a1.branchId, {
      expectedRevision: 3,
      isActive: true,
      weeklyHours: standardWeekly(),
      areas: [salmiya({ id: f.areas.a1Active!.id })],
    })
    expect(cashier.status).toBe(403)
    expect(await cashier.json()).toMatchObject({ code: 'DELIVERY_SETTINGS_FORBIDDEN' })

    signIn(sessionFor(f.managerB, f.b.tenantId, f.b.slug))
    const crossTenant = await callPut(f.b1.branchId, {
      expectedRevision: 2,
      isActive: true,
      weeklyHours: standardWeekly(),
      areas: [salmiya({ id: f.areas.b1Active!.id, fee: '5.000' })],
    })
    // Tenant B's own branch is writable; the cross-tenant write below must not touch A.
    expect(crossTenant.status).toBe(200)
    const rows = await pg.query<{ fee: string; tenant_id: string }>(
      `select fee, tenant_id from restaurant_delivery_areas
        where tenant_id = $1 and branch_id = $2 and is_active = true`,
      [f.a.tenantId, f.a1.branchId],
    )
    expect(rows.rows).toMatchObject([{ fee: '0.750', tenant_id: f.a.tenantId }])
  })
})
