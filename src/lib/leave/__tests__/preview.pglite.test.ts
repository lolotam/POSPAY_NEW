/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { __resetAppRoleCheckForTests, withTenantTransaction, type TenantDb } from '@/lib/db/tenant-context'
import { AbortWrite } from '@/lib/idempotency/server'
import { previewSchema, submissionSchema } from '@/lib/validation/schemas/leave'
import { branchCalendar, localCalendar } from '../calendar'
import { decideLeave } from '../decisions'
import { invalid } from '../http'
import { previewLeave, submitLeave } from '../requests'
import { leaveFixture, type LeaveFixture } from '../test-support/leave-overtime'
import { opening } from '../test-support/routes'

jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => f.pool }))

let f: LeaveFixture
let previousAppRole: string | undefined

beforeAll(async () => {
  previousAppRole = process.env.DATABASE_APP_ROLE
  __resetAppRoleCheckForTests()
  process.env.DATABASE_APP_ROLE = 'app_user'
  f = await leaveFixture()
}, 120000)

afterAll(async () => {
  try {
    await f?.pg.close()
  } finally {
    if (previousAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = previousAppRole
    __resetAppRoleCheckForTests()
  }
})

function run<T>(id: string, work: (tx: TenantDb) => Promise<T>, company = f.a) {
  return withTenantTransaction(company.session(id), async tx => {
    expect((await tx.execute(sql`select current_user`)).rows).toEqual([{ current_user: 'app_user' }])
    return work(tx)
  })
}

async function expectAbortWrite(id: string, work: (tx: TenantDb) => Promise<Response>, company = f.a): Promise<Response> {
  try {
    const response = await run(id, work, company)
    throw new Error(`Expected AbortWrite to roll back rejected write, but resolved with status ${response.status}`)
  } catch (error) {
    if (error instanceof AbortWrite) return error.response
    throw error
  }
}

async function expectSubmitRolledBack(tenantId: string, userId: string, idempotencyKey: string) {
  const keys = await f.pg.query(
    `select key from public.idempotency_keys where tenant_id = $1 and key = $2`,
    [tenantId, idempotencyKey],
  )
  expect(keys.rows).toHaveLength(0)
  const leaves = await f.pg.query(
    `select id from public.leave_requests where tenant_id = $1 and user_id = $2`,
    [tenantId, userId],
  )
  expect(leaves.rows).toHaveLength(0)
}

async function expectErrorResponse(response: Response, status: number, code: string) {
  expect(response.status).toBe(status)
  expect(await response.json()).toMatchObject({ code })
}

test('preview and submit enforce the 7-day branch-local start boundary across time zones', async () => {
  const { a } = f
  const previousTime = f.now()
  try {
    // 22:30 UTC is already the next local calendar day (2026-12-14) in Asia/Kuwait (UTC+3).
    const instant = '2026-12-13T22:30:00Z'
    await f.setTime(instant)
    const kuwaitUser = await a.person('cashier', a.branchId, 'active')
    const kuwaitType = await opening(f, kuwaitUser, 2026, 10)
    const expectedKuwait = localCalendar(instant, null, 'Asia/Kuwait')
    expect(expectedKuwait).toEqual({
      timeZone: 'Asia/Kuwait',
      today: '2026-12-14',
      earliest: '2026-12-07',
    })
    const actualKuwait = await run(kuwaitUser, tx => branchCalendar(tx, a.tenantId, a.branchId, instant))
    expect(actualKuwait).toEqual(expectedKuwait)

    // 2026-12-06 is 7 days ago in UTC, but 8 local days ago in Asia/Kuwait.
    const tooEarlyKuwait = {
      branchId: a.branchId,
      typeId: kuwaitType,
      startDate: '2026-12-06',
      endDate: '2026-12-06',
      reason: 'Too early in branch time zone',
    }
    const tooEarlyPreview = await run(kuwaitUser, tx =>
      previewLeave(tx, a.session(kuwaitUser), COMPANY_SCOPE, tooEarlyKuwait),
    )
    await expectErrorResponse(tooEarlyPreview, 409, 'DATE_LIMIT')

    const kuwaitRejectedKey = randomUUID()
    const tooEarlySubmit = await expectAbortWrite(kuwaitUser, tx =>
      submitLeave(tx, a.session(kuwaitUser), COMPANY_SCOPE, { ...tooEarlyKuwait, previewRevision: 'a'.repeat(64) }, kuwaitRejectedKey),
    )
    await expectErrorResponse(tooEarlySubmit, 409, 'DATE_LIMIT')
    await expectSubmitRolledBack(a.tenantId, kuwaitUser, kuwaitRejectedKey)

    // Exactly 7 branch-local days ago (2026-12-07) is allowed in both preview and submit.
    const boundaryKuwait = {
      branchId: a.branchId,
      typeId: kuwaitType,
      startDate: expectedKuwait.earliest,
      endDate: expectedKuwait.earliest,
      reason: 'At branch boundary',
    }
    const boundaryPreview = await run(kuwaitUser, tx =>
      previewLeave(tx, a.session(kuwaitUser), COMPANY_SCOPE, boundaryKuwait),
    )
    expect(boundaryPreview.status).toBe(200)
    const boundaryBody = await boundaryPreview.json()
    expect(boundaryBody.earliest).toBe('2026-12-07')

    const boundarySubmit = await run(kuwaitUser, tx =>
      submitLeave(tx, a.session(kuwaitUser), COMPANY_SCOPE, { ...boundaryKuwait, previewRevision: boundaryBody.previewRevision }, randomUUID()),
    )
    expect(boundarySubmit.status).toBe(200)

    // 20:30 UTC is still 2026-12-13 in UTC, but already 2026-12-14 in Asia/Dubai (a.second, UTC+4).
    const dubaiInstant = '2026-12-13T20:30:00Z'
    await f.setTime(dubaiInstant)
    const dubaiUser = await a.person('cashier', a.second, 'active')
    const dubaiType = await opening(f, dubaiUser, 2026, 10)
    const expectedDubai = localCalendar(dubaiInstant, 'Asia/Dubai', 'Asia/Kuwait')
    expect(expectedDubai).toEqual({
      timeZone: 'Asia/Dubai',
      today: '2026-12-14',
      earliest: '2026-12-07',
    })
    const actualDubai = await run(dubaiUser, tx => branchCalendar(tx, a.tenantId, a.second, dubaiInstant))
    expect(actualDubai).toEqual(expectedDubai)

    const tooEarlyDubai = {
      branchId: a.second,
      typeId: dubaiType,
      startDate: '2026-12-06',
      endDate: '2026-12-06',
    }
    await expectErrorResponse(
      await run(dubaiUser, tx => previewLeave(tx, a.session(dubaiUser), COMPANY_SCOPE, tooEarlyDubai)),
      409,
      'DATE_LIMIT',
    )
    const dubaiRejectedKey = randomUUID()
    await expectErrorResponse(
      await expectAbortWrite(dubaiUser, tx =>
        submitLeave(tx, a.session(dubaiUser), COMPANY_SCOPE, { ...tooEarlyDubai, previewRevision: 'b'.repeat(64) }, dubaiRejectedKey),
      ),
      409,
      'DATE_LIMIT',
    )
    await expectSubmitRolledBack(a.tenantId, dubaiUser, dubaiRejectedKey)

    const boundaryDubai = {
      branchId: a.second,
      typeId: dubaiType,
      startDate: expectedDubai.earliest,
      endDate: expectedDubai.earliest,
    }
    const dubaiPreview = await run(dubaiUser, tx =>
      previewLeave(tx, a.session(dubaiUser), COMPANY_SCOPE, boundaryDubai),
    )
    expect(dubaiPreview.status).toBe(200)
    const dubaiBody = await dubaiPreview.json()
    const dubaiSubmit = await run(dubaiUser, tx =>
      submitLeave(tx, a.session(dubaiUser), COMPANY_SCOPE, { ...boundaryDubai, previewRevision: dubaiBody.previewRevision }, randomUUID()),
    )
    expect(dubaiSubmit.status).toBe(200)
  } finally {
    await f.setTime(previousTime)
  }
})

test('longer valid leave spanning multiple months remains allowed in preview and submit', async () => {
  const { a } = f
  const previousTime = f.now()
  try {
    await f.setTime('2026-12-13T22:30:00Z')
    const user = await a.person('cashier', a.branchId, 'active')
    const typeId = await opening(f, user, 2026, 40)
    await f.pg.query(
      `insert into leave_allowances(tenant_id,user_id,type_id,calendar_year,opening_days,created_by)
       values ($1,$2,$3,2027,80,$4)`,
      [a.tenantId, user, typeId, a.owner],
    )
    const input = {
      branchId: a.branchId,
      typeId,
      startDate: '2026-12-07',
      endDate: '2027-02-28',
      reason: 'Extended leave',
    }
    const previewRes = await run(user, tx => previewLeave(tx, a.session(user), COMPANY_SCOPE, input))
    expect(previewRes.status).toBe(200)
    const previewBody = await previewRes.json()
    expect(previewBody.slices).toHaveLength(2)

    const submitRes = await run(user, tx =>
      submitLeave(tx, a.session(user), COMPANY_SCOPE, { ...input, previewRevision: previewBody.previewRevision }, randomUUID()),
    )
    expect(submitRes.status).toBe(200)
    expect(await submitRes.json()).toMatchObject({ state: 'pending', version: 1 })
  } finally {
    await f.setTime(previousTime)
  }
})

test('cancelling an approved leave older than seven days still succeeds when not payroll-protected', async () => {
  const { a } = f
  const previousTime = f.now()
  try {
    await f.setTime('2026-12-10T10:00:00Z')
    const user = await a.person('cashier', a.branchId, 'active')
    const typeId = await opening(f, user, 2026, 10)
    const input = {
      branchId: a.branchId,
      typeId,
      startDate: '2026-12-10',
      endDate: '2026-12-10',
    }
    const previewRes = await run(user, tx => previewLeave(tx, a.session(user), COMPANY_SCOPE, input))
    expect(previewRes.status).toBe(200)
    const { previewRevision } = await previewRes.json()

    const submitRes = await run(user, tx =>
      submitLeave(tx, a.session(user), COMPANY_SCOPE, { ...input, previewRevision }, randomUUID()),
    )
    expect(submitRes.status).toBe(200)
    const { id } = await submitRes.json()

    const approveRes = await run(a.owner, tx =>
      decideLeave(tx, a.session(a.owner), COMPANY_SCOPE, id, { action: 'approve', expectedVersion: 1 }, randomUUID()),
    )
    expect(approveRes.status).toBe(200)
    expect(await approveRes.json()).toMatchObject({ state: 'approved', version: 2 })

    // Advance 15 days past the leave start date (outside the 7-day submission window).
    await f.setTime('2026-12-25T10:00:00Z')
    const cancelRes = await run(a.owner, tx =>
      decideLeave(tx, a.session(a.owner), COMPANY_SCOPE, id, { action: 'cancel', expectedVersion: 2, reason: 'Plans changed' }, randomUUID()),
    )
    expect(cancelRes.status).toBe(200)
    expect(await cancelRes.json()).toMatchObject({ state: 'cancelled', version: 3 })
  } finally {
    await f.setTime(previousTime)
  }
})

test('reversed dates return DATE_ORDER separately from ROSTER_DAY_LIMIT, INVALID_REQUEST, and DATE_LIMIT', async () => {
  const { a } = f
  const basePreview = {
    branchId: a.branchId,
    typeId: a.owner,
    startDate: '2026-12-20',
    endDate: '2026-12-10',
  }
  const baseSubmit = {
    ...basePreview,
    previewRevision: 'a'.repeat(64),
  }

  for (const [schema, payload] of [
    [previewSchema, basePreview],
    [submissionSchema, baseSubmit],
  ] as const) {
    const reversed = schema.safeParse(payload)
    expect(reversed.success).toBe(false)
    expect(reversed.error?.issues.some(issue => issue.message === 'DATE_ORDER')).toBe(true)
    await expectErrorResponse(invalid(reversed.error), 400, 'DATE_ORDER')

    const tooLong = schema.safeParse({ ...payload, startDate: '2024-01-01', endDate: '2025-01-01' })
    expect(tooLong.success).toBe(false)
    await expectErrorResponse(invalid(tooLong.error), 400, 'ROSTER_DAY_LIMIT')

    const malformed = schema.safeParse({ ...payload, startDate: 'not-a-date', endDate: '2026-12-20' })
    expect(malformed.success).toBe(false)
    await expectErrorResponse(invalid(malformed.error), 400, 'INVALID_REQUEST')
  }
})
