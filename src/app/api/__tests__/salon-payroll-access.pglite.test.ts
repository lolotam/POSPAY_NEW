/** @jest-environment node */
// src/app/api/__tests__/salon-payroll-access.pglite.test.ts
import {fixture} from '@/lib/attendance/test-support/routes'
import {randomUUID} from 'node:crypto'
import {NextRequest} from 'next/server'
import type {Company} from '@/lib/attendance/test-support/fixtures'
import {authWithCompany} from '@/lib/auth'
import {seedSupportEmployees} from '@/lib/payroll/test-support/fixtures'
import {POST as create} from '../payroll-runs/route'

jest.mock('@/lib/db/storage-quota', () => ({requireQuota: async () => null}))
jest.mock('@/lib/websocket/broadcast', () => ({broadcastChange: jest.fn(), logAndBroadcast: jest.fn()}))
jest.mock('@/lib/ai/error-logger', () => ({logError: jest.fn()}))

type Role = 'owner' | 'hr_manager' | 'cashier'
type AccessMode = 'company' | 'scoped'
type Period = {payrollYear: number, payrollMonth: number}
type Counts = {runs: number, slips: number}
type LinkedMember = Awaited<ReturnType<Company['linked']>>

const body = (period: Period, branchId?: string) => ({...period, departments: ['Support'], ...(branchId !== undefined ? {branchId} : {})})
const makeRequest = (payload: ReturnType<typeof body>, key?: string): NextRequest => {
  const headers = new Headers({'content-type': 'application/json'})
  if (key !== undefined) headers.set('Idempotency-Key', key)
  return new NextRequest('https://example.test/api/payroll-runs', {method: 'POST', headers, body: JSON.stringify(payload)})
}
const asUser = (c: Company, id: string, role: Role, accountId?: string): void => {
  const session = c.session(id, accountId)
  const user = {...session.user, id, tenantId: c.tenantId, role, businessType: 'salon' as const, ...(accountId !== undefined ? {accountId} : {})}
  jest.mocked(authWithCompany).mockResolvedValue({...session, user} as Awaited<ReturnType<typeof authWithCompany>>)
}
const asOwner = (c: Company): void => asUser(c, c.owner, 'owner')
const q = <T>(c: Company, sql: string, params: unknown[] = []) =>
  fixture.pg.transaction(async tx => {
    await tx.query(`select set_config('app.tenant_id', $1, true)`, [c.tenantId])
    return (await tx.query<T>(sql, params)).rows
  })
const snapshot = async (c: Company): Promise<Counts> => {
  const [row] = await q<Counts>(c, `select (select count(*)::int from payroll_runs where tenant_id = $1) as runs, (select count(*)::int from salary_slips where tenant_id = $1) as slips`, [c.tenantId])
  if (!row) throw new Error(`Missing snapshot for tenant ${c.tenantId}`)
  return row
}
const runIds = async (c: Company, period: Period): Promise<string[]> =>
  (await q<{id: string}>(c, `select id from payroll_runs where tenant_id = $1 and payroll_year = $2 and payroll_month = $3`, [c.tenantId, period.payrollYear, period.payrollMonth])).map(r => r.id)
const expectAccess = async (c: Company, id: string, role: Role, mode: AccessMode): Promise<void> =>
  expect(await q<{id: string, role: string, access_mode: string}>(c, `select id, role, access_mode from users where tenant_id = $1 and id = $2`, [c.tenantId, id])).toEqual([{id, role, access_mode: mode}])
const setAccess = async (c: Company, id: string, role: Role, mode: AccessMode): Promise<void> =>
  expect(await q<{id: string, role: string, access_mode: string}>(c, `update users set role = $3, access_mode = $4 where tenant_id = $1 and id = $2 returning id, role, access_mode`, [c.tenantId, id, role, mode])).toEqual([{id, role, access_mode: mode}])
const setMembership = async (c: Company, m: LinkedMember, role: Role, isActive: boolean): Promise<void> => {
  if (isActive) await setAccess(c, m.id, role, 'company')
  const sql = isActive
    ? `update account_tenants set role = $4 where tenant_id = $1 and id = $2 and account_id = $3 and is_active = true returning id, role, is_active`
    : `update account_tenants set is_active = false where tenant_id = $1 and id = $2 and account_id = $3 and is_active = true and role = $4 returning id, role, is_active`
  expect(await q<{id: string, role: string, is_active: boolean}>(c, sql, [c.tenantId, m.membershipId, m.accountId, role])).toEqual([{id: m.membershipId, role, is_active: isActive}])
  if (!isActive) await expectAccess(c, m.id, role, 'company')
}
const expectCreated = async (payload: ReturnType<typeof body>, userId: string, key = randomUUID()) => {
  type KeyRow = {tenant_id: string, scope: string, key: string, user_id: string, status: string, branch_id: string | null, resource_id: string | null, response_status: number, response_body: unknown, request_hash: string, [column: string]: unknown}
  type RunRow = {id: string, tenant_id: string, payroll_year: number, payroll_month: number, review_version: number}
  type SlipRow = {id: string, tenant_id: string, user_id: string, payroll_run_id: string, payroll_year: number, payroll_month: number}
  const {isDeepStrictEqual: eq} = await import('node:util')
  const readRes = async (res: Response) => {
    const text = await res.text()
    const parsed: unknown = JSON.parse(text)
    const isJson = true
    const obj = typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null
    const id = typeof obj?.id === 'string' && obj.id.length > 0 ? obj.id : null
    const version = typeof obj?.reviewVersion === 'number' ? obj.reviewVersion : obj !== null && 'reviewVersion' in obj ? typeof obj.reviewVersion : 'missing'
    let headerText = ''
    res.headers.forEach(v => { headerText += v + '\n' })
    return {status: res.status, replayHeader: res.headers.get('Idempotent-Replay'), headerText, text, parsed, isJson, obj, id, version}
  }
  const readRuns = (period: Period) => q<RunRow>(fixture.a, `select id, tenant_id, payroll_year, payroll_month, review_version from payroll_runs where tenant_id = $1 and payroll_year = $2 and payroll_month = $3 order by id`, [fixture.a.tenantId, period.payrollYear, period.payrollMonth])
  const readSlips = (period: Period) => q<SlipRow>(fixture.a, `select id, tenant_id, user_id, payroll_run_id, payroll_year, payroll_month from salary_slips where tenant_id = $1 and payroll_year = $2 and payroll_month = $3 order by id`, [fixture.a.tenantId, period.payrollYear, period.payrollMonth])
  const readKeys = () => q<KeyRow>(fixture.a, `select * from idempotency_keys where tenant_id = $1 and key = $2 order by scope`, [fixture.a.tenantId, key])
  const readState = async (period: Period) => ({counts: await snapshot(fixture.a), runs: await readRuns(period), slips: await readSlips(period), keys: await readKeys()})
  const before = await snapshot(fixture.a)
  const res = await readRes(await create(makeRequest(payload, key)))
  const state = await readState(payload)
  const run = state.runs.length === 1 ? state.runs[0] : undefined
  const slip = state.slips.length === 1 ? state.slips[0] : undefined
  const row = state.keys.length === 1 ? state.keys[0] : undefined
  const storedResponseBody: unknown =
    row?.response_body === undefined ? undefined : JSON.parse(JSON.stringify(row.response_body))
  const actual = {
    status: res.status,
    hasId: res.id !== null,
    version: res.version,
    runDelta: state.counts.runs - before.runs,
    slipDelta: state.counts.slips - before.slips,
    runCount: state.runs.length,
    runMatches: run !== undefined && res.id !== null && run.id === res.id && run.tenant_id === fixture.a.tenantId && run.payroll_year === payload.payrollYear && run.payroll_month === payload.payrollMonth && run.review_version === 1,
    slipCount: state.slips.length,
    slipMatches: slip !== undefined && res.id !== null && slip.tenant_id === fixture.a.tenantId && slip.user_id === fixture.a.employee && slip.payroll_run_id === res.id && slip.payroll_year === payload.payrollYear && slip.payroll_month === payload.payrollMonth,
    keyCount: state.keys.length,
    keyDone: row?.status === 'done',
    keyBranchless: row !== undefined && row.branch_id === null,
    keyUserMatch: row !== undefined && row.user_id === userId,
    keyResponseStatus: typeof row?.response_status === 'number' ? row.response_status : null,
    keyResponseMatch: row !== undefined && res.id !== null && res.isJson && row.tenant_id === fixture.a.tenantId && row.key === key && row.resource_id === res.id && row.response_status === res.status && eq(storedResponseBody, res.parsed),
  }
  const expected = {status: 201, hasId: true, version: 1, runDelta: 1, slipDelta: 1, runCount: 1, runMatches: true, slipCount: 1, slipMatches: true, keyCount: 1, keyDone: true, keyBranchless: true, keyUserMatch: true, keyResponseStatus: 201, keyResponseMatch: true}
  return {res, state, actual, expected, eq, readRes, readRuns, readSlips, readState}
}
const periodSlipIds = async (c: Company, period: Period): Promise<string[]> =>
  (await q<{id: string}>(c, `select id from salary_slips where tenant_id = $1 and payroll_year = $2 and payroll_month = $3 order by id`, [c.tenantId, period.payrollYear, period.payrollMonth])).map(r => r.id)
const expectRejected = async (period: Period, status: number, key: string | null = randomUUID()): Promise<void> => {
  const before = await snapshot(fixture.a)
  const response = await create(makeRequest(body(period), key ?? undefined))
  const after = {status: response.status, runs: await runIds(fixture.a, period), slips: await periodSlipIds(fixture.a, period), counts: await snapshot(fixture.a)}
  expect(after).toEqual({status, runs: [], slips: [], counts: before})
}

beforeAll(async () => {
  const seeded = await seedSupportEmployees(fixture)
  expect(seeded.a.userId).toBe(fixture.a.employee)
  expect(seeded.b.userId).toBe(fixture.b.employee)
  expect(seeded.a.profileId.length).toBeGreaterThan(0)
  expect(seeded.b.profileId.length).toBeGreaterThan(0)
})
beforeEach(() => {
  jest.clearAllMocks()
})

describe('POST /api/payroll-runs salon access and idempotency', () => {
  it('rejects missing Idempotency-Key with 400 and no effects', async () => {
    asOwner(fixture.a)
    await expectRejected({payrollYear: 2026, payrollMonth: 1}, 400, null)
  })
  it('rejects unauthenticated requests with 401 and no effects', async () => {
    jest.mocked(authWithCompany).mockResolvedValue(null)
    await expectRejected({payrollYear: 2026, payrollMonth: 2}, 401)
  })
  it('creates for company owner and replays the same receipt once for same key', async () => {
    asOwner(fixture.a)
    const period: Period = {payrollYear: 2026, payrollMonth: 3}
    const key = randomUUID()
    const payload = body(period, fixture.a.branchId)
    const created = await expectCreated(payload, fixture.a.owner, key)
    const replay = await created.readRes(await create(makeRequest(payload, key)))
    const after = await created.readState(period)
    expect({first: created.actual, second: {status: replay.status, replayHeader: replay.replayHeader, sameReceipt: created.res.isJson && replay.isJson && created.eq(replay.parsed, created.res.parsed), sameRuns: created.eq(after.runs, created.state.runs), sameSlips: created.eq(after.slips, created.state.slips), sameCounts: created.eq(after.counts, created.state.counts), sameKeys: created.eq(after.keys, created.state.keys)}}).toEqual({first: created.expected, second: {status: 201, replayHeader: 'true', sameReceipt: true, sameRuns: true, sameSlips: true, sameCounts: true, sameKeys: true}})
  })
  it('allows scoped owner because owner always gets company scope per active DB role', async () => {
    const owner = await fixture.a.person('owner', fixture.a.branchId)
    await setAccess(fixture.a, owner, 'owner', 'scoped')
    asUser(fixture.a, owner, 'owner')
    const created = await expectCreated(body({payrollYear: 2026, payrollMonth: 4}), owner)
    expect(created.actual).toEqual(created.expected)
  })
  it('refuses true branch-scoped hr_manager with 403 and no effects', async () => {
    const hr = await fixture.a.person('hr_manager', fixture.a.branchId)
    await expectAccess(fixture.a, hr, 'hr_manager', 'scoped')
    asUser(fixture.a, hr, 'hr_manager')
    await expectRejected({payrollYear: 2026, payrollMonth: 5}, 403)
  })
  it('refuses company cashier with 403 and no effects', async () => {
    const cashier = await fixture.a.person('cashier', 'company')
    await expectAccess(fixture.a, cashier, 'cashier', 'company')
    asUser(fixture.a, cashier, 'cashier')
    await expectRejected({payrollYear: 2026, payrollMonth: 6}, 403)
  })
  it('enforces fresh stale HR role downgrade to cashier keeping company scope with 403', async () => {
    const hr = await fixture.a.person('hr_manager', 'company')
    await setAccess(fixture.a, hr, 'cashier', 'company')
    asUser(fixture.a, hr, 'hr_manager')
    await expectRejected({payrollYear: 2026, payrollMonth: 7}, 403)
  })
  it('refuses revoked linked membership independently keeping company access and role with 403', async () => {
    const member = await fixture.a.linked()
    await setMembership(fixture.a, member, 'hr_manager', true)
    await setMembership(fixture.a, member, 'hr_manager', false)
    asUser(fixture.a, member.id, 'hr_manager', member.accountId)
    await expectRejected({payrollYear: 2026, payrollMonth: 8}, 403)
  })
  it('hides foreign branch with 404 and no effects in either tenant', async () => {
    asOwner(fixture.a)
    const period: Period = {payrollYear: 2026, payrollMonth: 9}
    const beforeA = await snapshot(fixture.a)
    const beforeB = await snapshot(fixture.b)
    const response = await create(makeRequest(body(period, fixture.b.branchId), randomUUID()))
    const a = {runs: await runIds(fixture.a, period), slips: await periodSlipIds(fixture.a, period), counts: await snapshot(fixture.a)}
    const b = {runs: await runIds(fixture.b, period), slips: await periodSlipIds(fixture.b, period), counts: await snapshot(fixture.b)}
    expect({status: response.status, a, b}).toEqual({status: 404, a: {runs: [], slips: [], counts: beforeA}, b: {runs: [], slips: [], counts: beforeB}})
  })
  it('creates for company hr_manager and rejects changed valid payload with same key as 422', async () => {
    const hr = await fixture.a.person('hr_manager', 'company')
    await expectAccess(fixture.a, hr, 'hr_manager', 'company')
    asUser(fixture.a, hr, 'hr_manager')
    const key = randomUUID()
    const firstPeriod: Period = {payrollYear: 2026, payrollMonth: 10}
    const changedPeriod: Period = {payrollYear: 2026, payrollMonth: 11}
    const created = await expectCreated(body(firstPeriod), hr, key)
    const mismatch = await created.readRes(await create(makeRequest(body(changedPeriod), key)))
    const after = await created.readState(firstPeriod)
    const changedRuns = await created.readRuns(changedPeriod)
    const changedSlips = await created.readSlips(changedPeriod)
    expect({first: created.actual, second: {status: mismatch.status, sameFirstRuns: created.eq(after.runs, created.state.runs), sameFirstSlips: created.eq(after.slips, created.state.slips), sameCounts: created.eq(after.counts, created.state.counts), sameKeys: created.eq(after.keys, created.state.keys), changedRunCount: changedRuns.length, changedSlipCount: changedSlips.length}}).toEqual({first: created.expected, second: {status: 422, sameFirstRuns: true, sameFirstSlips: true, sameCounts: true, sameKeys: true, changedRunCount: 0, changedSlipCount: 0}})
  })
  it.each([
    {label: 'permission', period: {payrollYear: 2026, payrollMonth: 12}, revoke: (m: LinkedMember) => setMembership(fixture.a, m, 'cashier', true)},
    {label: 'membership', period: {payrollYear: 2025, payrollMonth: 1}, revoke: (m: LinkedMember) => setMembership(fixture.a, m, 'hr_manager', false)},
  ])('refuses replay after lost $label with 403 and never returns the receipt', async ({period, revoke}) => {
    const member = await fixture.a.linked()
    await setMembership(fixture.a, member, 'hr_manager', true)
    asUser(fixture.a, member.id, 'hr_manager', member.accountId)
    const key = randomUUID()
    const payload = body(period)
    const created = await expectCreated(payload, member.id, key)
    await revoke(member)
    const replay = await created.readRes(await create(makeRequest(payload, key)))
    const after = await created.readState(period)
    const leakIds = [created.res.id, ...created.state.runs.map(r => r.id), ...created.state.slips.map(s => s.id)].filter((v): v is string => typeof v === 'string' && v.length > 0)
    expect({first: created.actual, second: {status: replay.status, leakedId: leakIds.some(id => replay.text.includes(id) || replay.headerText.includes(id)), leakedReceipt: (replay.obj !== null && ('id' in replay.obj || 'reviewVersion' in replay.obj)) || (created.res.id !== null && replay.isJson && created.eq(replay.parsed, created.res.parsed)), sameRuns: created.eq(after.runs, created.state.runs), sameSlips: created.eq(after.slips, created.state.slips), sameCounts: created.eq(after.counts, created.state.counts), sameKeys: created.eq(after.keys, created.state.keys)}}).toEqual({first: created.expected, second: {status: 403, leakedId: false, leakedReceipt: false, sameRuns: true, sameSlips: true, sameCounts: true, sameKeys: true}})
  })
})

describe('T005 creation gate', () => {
  const expectBranchRejected = async (period: Period, branchId: string, status: number, key: string = randomUUID()): Promise<void> => {
    const before = await snapshot(fixture.a)
    const response = await create(makeRequest(body(period, branchId), key))
    const after = {status: response.status, runs: await runIds(fixture.a, period), slips: await periodSlipIds(fixture.a, period), counts: await snapshot(fixture.a)}
    expect(after).toEqual({status, runs: [], slips: [], counts: before})
  }

  it('rejects salon creation with a malformed idempotency header', async () => {
    asOwner(fixture.a)
    await expectRejected({payrollYear: 2024, payrollMonth: 1}, 400, 'not a uuid')
  })

  it('rejects salon creation with an invalid branch UUID and valid idempotency key', async () => {
    asOwner(fixture.a)
    await expectBranchRejected({payrollYear: 2024, payrollMonth: 2}, 'not-a-uuid', 400, randomUUID())
  })

  it('rejects salon creation with an inactive branch and valid idempotency key', async () => {
    asOwner(fixture.a)
    await expectBranchRejected({payrollYear: 2024, payrollMonth: 3}, fixture.a.inactiveBranch, 404, randomUUID())
  })

  it('rejects stored salon tenant with stale retail session businessType and missing header', async () => {
    expect(await q<{id: string, business_type: string}>(
      fixture.a,
      `select id, business_type from tenants where id = $1`,
      [fixture.a.tenantId],
    )).toEqual([{id: fixture.a.tenantId, business_type: 'salon'}])
    const session = fixture.a.session(fixture.a.owner)
    const user = {...session.user, id: fixture.a.owner, tenantId: fixture.a.tenantId, role: 'owner' as const, businessType: 'retail' as const}
    jest.mocked(authWithCompany).mockResolvedValue({...session, user} as Awaited<ReturnType<typeof authWithCompany>>)
    await expectRejected({payrollYear: 2024, payrollMonth: 4}, 400, null)
  })

  it('allows stored retail tenant with stale salon session businessType and no header without affecting tenant a', async () => {
    const period: Period = {payrollYear: 2024, payrollMonth: 5}
    const beforeA = await snapshot(fixture.a)
    const beforeB = await snapshot(fixture.b)
    let switched = false
    try {
      const [updated] = await q<{id: string, business_type: string}>(
        fixture.b,
        `update tenants set business_type = $2 where id = $1 and business_type = $3 returning id, business_type`,
        [fixture.b.tenantId, 'retail', 'salon'],
      )
      switched = updated !== undefined
      expect(updated).toEqual({id: fixture.b.tenantId, business_type: 'retail'})
      asOwner(fixture.b)
      const response = await create(makeRequest(body(period)))
      const runsB = await runIds(fixture.b, period)
      const slipsB = await periodSlipIds(fixture.b, period)
      const afterB = await snapshot(fixture.b)
      const runsA = await runIds(fixture.a, period)
      const slipsA = await periodSlipIds(fixture.a, period)
      const afterA = await snapshot(fixture.a)
      expect({
        status: response.status,
        runsB: runsB.length,
        slipsB: slipsB.length,
        countsB: afterB,
        runsA,
        slipsA,
        countsA: afterA,
      }).toEqual({
        status: 200,
        runsB: 1,
        slipsB: 1,
        countsB: {runs: beforeB.runs + 1, slips: beforeB.slips + 1},
        runsA: [],
        slipsA: [],
        countsA: beforeA,
      })
    } finally {
      if (switched) {
        const [restored] = await q<{id: string, business_type: string}>(
          fixture.b,
          `update tenants set business_type = $2 where id = $1 and business_type = $3 returning id, business_type`,
          [fixture.b.tenantId, 'salon', 'retail'],
        )
        expect(restored).toEqual({id: fixture.b.tenantId, business_type: 'salon'})
      }
    }
  })

  it('retains a valid branchId in createPayrollRunSchema.parse', async () => {
    const {createPayrollRunSchema} = await import('@/lib/validation/schemas/hr')
    const branchId = randomUUID()
    const parsed = createPayrollRunSchema.parse(body({payrollYear: 2024, payrollMonth: 6}, branchId))
    expect(parsed).toHaveProperty('branchId', branchId)
  })
})

describe('T005 branch eligibility', () => {
  type BranchCase = { name: string, month: number, target: 'first' | 'second' | 'none' | 'transfer' }

  const sorted = (ids: string[]) => [...ids].sort()

  const seedStaff = async (scope: string, department: string, employmentType: 'full_time' | 'part_time') => {
    const userId = await fixture.a.person('cashier', scope, 'active')
    const updated = await q<{ user_id: string }>(
      fixture.a,
      "update employee_profiles set department = $3, employment_type = $4, base_salary = '300.000', salary_frequency = 'monthly' where tenant_id = $1 and user_id = $2 returning user_id",
      [fixture.a.tenantId, userId, department, employmentType],
    )
    expect(updated).toEqual([{ user_id: userId }])
    return userId
  }

  const moveBranch = async (userId: string, fromBranchId: string, toBranchId: string) => {
    const moved = await q<{ branch_id: string }>(
      fixture.a,
      'update user_scopes set branch_id = $3 where tenant_id = $1 and user_id = $2 and branch_id = $4 returning branch_id',
      [fixture.a.tenantId, userId, toBranchId, fromBranchId],
    )
    expect(moved).toEqual([{ branch_id: toBranchId }])
  }

  it.each<BranchCase>([
    { name: 'first branch', month: 1, target: 'first' },
    { name: 'second branch', month: 2, target: 'second' },
    { name: 'no branch filter', month: 3, target: 'none' },
    { name: 'transferred first to second', month: 4, target: 'transfer' },
  ])('$name', async ({ month, target }) => {
    const department = `t005-dept-${month}`
    const otherDepartment = `t005-other-${month}`
    const branchId = target === 'none' ? undefined : target === 'first' ? fixture.a.branchId : fixture.a.second
    const controlScope = branchId ?? fixture.a.branchId

    const first = await seedStaff(fixture.a.branchId, department, 'full_time')
    const second = await seedStaff(fixture.a.second, department, 'full_time')
    const company = await seedStaff('company', department, 'full_time')
    const activity = await seedStaff('activity', department, 'full_time')
    await seedStaff(controlScope, otherDepartment, 'full_time')
    await seedStaff(controlScope, department, 'part_time')
    if (target === 'transfer') {
      // Keep one employee in the old branch, deliberately excluded from expectedUserIds,
      // so a missing filter cannot pass when all four existing employees qualify after transfer.
      await seedStaff(fixture.a.branchId, department, 'full_time')
      await moveBranch(first, fixture.a.branchId, fixture.a.second)
    }

    const expectedUserIds = target === 'first'
      ? [first, company, activity]
      : target === 'second'
        ? [second, company, activity]
        : [first, second, company, activity]
    const period = { payrollYear: 2023, payrollMonth: month }
    const body = { ...period, departments: [department], employmentTypes: ['full_time'], ...(branchId ? { branchId } : {}) }

    const beforeB = await snapshot(fixture.b)
    asOwner(fixture.a)
    const response = await create(makeRequest(body, randomUUID()))

    const runs = await q<{ id: string, branch_id: string | null }>(
      fixture.a,
      'select id, branch_id from payroll_runs where tenant_id = $1 and payroll_year = $2 and payroll_month = $3 order by id',
      [fixture.a.tenantId, period.payrollYear, period.payrollMonth],
    )
    const run = runs.length === 1 ? runs[0] : undefined
    const slips = run
      ? await q<{ user_id: string }>(
          fixture.a,
          'select user_id from salary_slips where tenant_id = $1 and payroll_run_id = $2 order by user_id',
          [fixture.a.tenantId, run.id],
        )
      : []
    const afterB = await snapshot(fixture.b)

    expect({
      ok: response.ok,
      runCount: runs.length,
      runBranchIds: runs.map((row) => row.branch_id),
      slipUserIds: sorted(slips.map((row) => row.user_id)),
      otherTenantAfter: afterB,
    }).toEqual({
      ok: true,
      runCount: 1,
      runBranchIds: [branchId ?? null],
      slipUserIds: sorted(expectedUserIds),
      otherTenantAfter: beforeB,
    })
  })
})

describe('T005 strict creation body', () => {
  it.each<{
    name: string
    field: string
    value: number | string | null
    payrollMonth: number
  }>([
    {
      name: 'rejects totalWorkingDays: 30 (2022-01)',
      field: 'totalWorkingDays',
      value: 30,
      payrollMonth: 1,
    },
    {
      name: 'rejects paymentDays: 20 (2022-02)',
      field: 'paymentDays',
      value: 20,
      payrollMonth: 2,
    },
    {
      name: 'rejects baseSalary: "300.000" (2022-03)',
      field: 'baseSalary',
      value: '300.000',
      payrollMonth: 3,
    },
    {
      name: 'rejects netPay: "1.000" (2022-04)',
      field: 'netPay',
      value: '1.000',
      payrollMonth: 4,
    },
    {
      name: 'rejects extraField: "unexpected" (2022-05)',
      field: 'extraField',
      value: 'unexpected',
      payrollMonth: 5,
    },
    {
      name: 'rejects extraField: null (2022-06)',
      field: 'extraField',
      value: null,
      payrollMonth: 6,
    },
    {
      name: 'rejects extraField: "" (2022-07)',
      field: 'extraField',
      value: '',
      payrollMonth: 7,
    },
  ])('$name', async ({ field, value, payrollMonth }) => {
    asOwner(fixture.a)
    const period: { payrollYear: number; payrollMonth: number } = {
      payrollYear: 2022,
      payrollMonth,
    }
    const key = randomUUID()
    const payload = { ...body(period), [field]: value }

    const before = await snapshot(fixture.a)
    const res = await create(makeRequest(payload, key))
    const after = await snapshot(fixture.a)
    const createdRunIds = await runIds(fixture.a, period)
    const createdSlipIds = await periodSlipIds(fixture.a, period)
    const keyRows = await q<{ count: number }>(
      fixture.a,
      'SELECT count(*)::int AS count FROM idempotency_keys WHERE tenant_id = $1 AND key = $2',
      [fixture.a.tenantId, key],
    )

    expect({
      status: res.status,
      runs: after.runs,
      slips: after.slips,
      periodRuns: createdRunIds.length,
      periodSlips: createdSlipIds.length,
      idempotencyKeyRows: keyRows.length,
      idempotencyKeyCount: keyRows[0]?.count,
    }).toEqual({
      status: 400,
      runs: before.runs,
      slips: before.slips,
      periodRuns: 0,
      periodSlips: 0,
      idempotencyKeyRows: 1,
      idempotencyKeyCount: 0,
    })
  })
})

describe('T005 creation receipt', () => {
  const expectedReceiptKeys = [
    'exclusionCodes',
    'id',
    'reviewVersion',
    'status',
    'totalEmployees',
  ]

  const sortedKeys = (value: unknown): string[] =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? Object.keys(value).sort()
      : []

  it('returns 201 exact receipt and stores done idempotency record on first call', async () => {
    const { isDeepStrictEqual } = await import('node:util')
    const period: Period = { payrollMonth: 8, payrollYear: 2022 }
    const key = randomUUID()
    asOwner(fixture.a)

    const res = await create(makeRequest(body(period), key))
    const rawBody = await res.text()
    const runs = await runIds(fixture.a, period)
    const slips = await periodSlipIds(fixture.a, period)
    const keyRows = await q<{
      response_body: unknown,
      response_status: number | null,
      status: string,
    }>(
      fixture.a,
      'select response_body, response_status, status from idempotency_keys where tenant_id = $1 and key = $2',
      [fixture.a.tenantId, key],
    )
    const receipt: unknown = JSON.parse(rawBody)
    const expected = {
      id: runs[0],
      status: 'draft' as const,
      reviewVersion: 1 as const,
      totalEmployees: slips.length,
      exclusionCodes: [] as [],
    }
    const keyRow = keyRows[0]
    const storedJson =
      keyRow?.response_body === undefined
        ? undefined
        : JSON.stringify(keyRow.response_body)
    const storedBody: unknown =
      typeof storedJson === 'string' ? JSON.parse(storedJson) : undefined
    const hasRunId =
      typeof expected.id === 'string' && expected.id.length > 0
    const cacheDirectives = (res.headers.get('cache-control') ?? '')
      .toLowerCase()
      .split(',')
      .map((directive) => directive.trim())

    expect({
      status: res.status,
      hasPrivateCache: cacheDirectives.includes('private'),
      hasNoStoreCache: cacheDirectives.includes('no-store'),
      runCount: runs.length,
      slipCount: slips.length,
      hasRunId,
      receiptKeys: sortedKeys(receipt),
      receiptMatches: isDeepStrictEqual(receipt, expected),
      keyRowCount: keyRows.length,
      storedStatus: keyRow?.response_status ?? null,
      storedState: keyRow?.status ?? null,
      storedKeys: sortedKeys(keyRow?.response_body),
      storedMatches: isDeepStrictEqual(storedBody, expected),
    }).toEqual({
      status: 201,
      hasPrivateCache: true,
      hasNoStoreCache: true,
      runCount: 1,
      slipCount: 1,
      hasRunId: true,
      receiptKeys: expectedReceiptKeys,
      receiptMatches: true,
      keyRowCount: 1,
      storedStatus: 201,
      storedState: 'done',
      storedKeys: expectedReceiptKeys,
      storedMatches: true,
    })
  })

  it('preserves legacy 200 creation compatibility for stale salon session without key', async () => {
    const period: Period = { payrollMonth: 9, payrollYear: 2022 }
    const tenantId = fixture.b.tenantId
    const beforeA = await snapshot(fixture.a)
    asOwner(fixture.b)

    let updated = false
    try {
      const switched = await q<{ id: string }>(
        fixture.b,
        "update tenants set business_type='retail' where id=$1 and business_type='salon' returning id",
        [tenantId],
      )
      updated = switched.length === 1
      if (!updated) {
        throw new Error('Expected salon tenant update to affect one row')
      }

      const payload = {
        ...body(period),
        totalWorkingDays: 26,
        branchId: 'not-a-uuid',
        unknownField: true,
      }
      const res = await create(makeRequest(payload))
      const responseBody: unknown = JSON.parse(await res.text())
      const runs = await runIds(fixture.b, period)
      const slips = await periodSlipIds(fixture.b, period)
      const runId = runs[0]
      const slipRows =
        typeof runId === 'string'
          ? await q<{ matches_days: boolean | null }>(
              fixture.b,
              'select (total_working_days = 26) as matches_days from salary_slips where tenant_id = $1 and payroll_run_id = $2',
              [tenantId, runId],
            )
          : []
      const runRows =
        typeof runId === 'string'
          ? await q<{ branch_is_null: boolean | null }>(
              fixture.b,
              'select (branch_id is null) as branch_is_null from payroll_runs where tenant_id = $1 and id = $2',
              [tenantId, runId],
            )
          : []
      const afterA = await snapshot(fixture.a)
      const responseRunId =
        typeof responseBody === 'object' &&
        responseBody !== null &&
        !Array.isArray(responseBody)
          ? (responseBody as Record<string, unknown>).id
          : undefined

      expect({
        status: res.status,
        runCount: runs.length,
        slipCount: slips.length,
        runIdMatches:
          typeof runId === 'string' &&
          runId.length > 0 &&
          responseRunId === runId,
        workingDaysRowCount: slipRows.length,
        workingDaysEquals26: slipRows[0]?.matches_days === true,
        runRowCount: runRows.length,
        branchIdIsNull: runRows[0]?.branch_is_null === true,
        aUnchanged:
          afterA.runs === beforeA.runs && afterA.slips === beforeA.slips,
      }).toEqual({
        status: 200,
        runCount: 1,
        slipCount: 1,
        runIdMatches: true,
        workingDaysRowCount: 1,
        workingDaysEquals26: true,
        runRowCount: 1,
        branchIdIsNull: true,
        aUnchanged: true,
      })
    } finally {
      if (updated) {
        const restored = await q<{ id: string }>(
          fixture.b,
          "update tenants set business_type='salon' where id=$1 and business_type='retail' returning id",
          [tenantId],
        )
        if (restored.length !== 1) {
          throw new Error('Expected salon tenant restore to affect one row')
        }
      }
    }
  })
})

describe('T005 live slip exclusions', () => {
  type SlipStatus = 'draft' | 'cancelled'
  type SeededEmployee = { userId: string; employeeProfileId: string }
  const monthBounds = ({ payrollYear, payrollMonth }: Period) => {
    const month = String(payrollMonth).padStart(2, '0')
    const lastDay = String(new Date(Date.UTC(payrollYear, payrollMonth, 0)).getUTCDate()).padStart(2, '0')
    return { startDate: `${payrollYear}-${month}-01`, endDate: `${payrollYear}-${month}-${lastDay}` }
  }
  const seedEmployeeInDepartment = async (department: string): Promise<SeededEmployee> => {
    const userId = await fixture.a.person('cashier', 'company', 'active')
    const rows = await q<{ id: string }>(fixture.a,
      `update employee_profiles set department = $3, employment_type = 'full_time', base_salary = '300.000', salary_frequency = 'monthly' where tenant_id = $1 and user_id = $2 returning id`,
      [fixture.a.tenantId, userId, department])
    const row = rows[0]
    if (rows.length !== 1 || !row) throw new Error('Expected one updated employee_profiles row')
    return { userId, employeeProfileId: row.id }
  }
  const seedStandaloneSlip = async (emp: SeededEmployee, period: Period, status: SlipStatus) => {
    const { startDate, endDate } = monthBounds(period)
    const slipNo = randomUUID()
    const rows = await q<{ id: string }>(fixture.a,
      `insert into salary_slips (tenant_id, employee_profile_id, user_id, slip_no, employee_name, payroll_year, payroll_month, start_date, end_date, base_salary, status, payroll_run_id) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, '300.000', $10, null) returning id`,
      [fixture.a.tenantId, emp.employeeProfileId, emp.userId, slipNo, `Synthetic Staff ${slipNo.slice(0, 8)}`, period.payrollYear, period.payrollMonth, startDate, endDate, status])
    const row = rows[0]
    if (rows.length !== 1 || !row) throw new Error('Expected one inserted salary_slips row')
    return row.id
  }
  const standaloneSnapshot = (p: Period) => q<{ row: { id: string; status: string; [k: string]: unknown } }>(fixture.a,
    'SELECT to_jsonb(s) AS row FROM salary_slips s WHERE tenant_id=$1 AND payroll_year=$2 AND payroll_month=$3 AND payroll_run_id IS NULL ORDER BY id',
    [fixture.a.tenantId, p.payrollYear, p.payrollMonth])

  const cases: { label: string; period: Period; statuses: SlipStatus[]; fresh: boolean; codes: string[]; total: number }[] = [
    {
      label: 'mixed October 2022 excludes two live draft slips once and creates only the fresh slip',
      period: { payrollYear: 2022, payrollMonth: 10 }, statuses: ['draft', 'draft'], fresh: true, codes: ['EXISTING_LIVE_SLIP'], total: 1,
    },
    {
      label: 'control November 2022 ignores a cancelled standalone slip and creates a draft slip with no exclusions',
      period: { payrollYear: 2022, payrollMonth: 11 }, statuses: ['cancelled'], fresh: false, codes: [], total: 1,
    },
  ]

  it.each(cases)('$label', async (c) => {
    const { startDate, endDate } = monthBounds(c.period)
    const department = `t005-${randomUUID().slice(0, 8)}`
    const seeded: { employee: SeededEmployee; slipId: string; status: SlipStatus }[] = []
    for (const status of c.statuses) {
      const employee = await seedEmployeeInDepartment(department)
      seeded.push({ employee, slipId: await seedStandaloneSlip(employee, c.period, status), status })
    }
    const eligible = c.fresh ? await seedEmployeeInDepartment(department) : seeded[0]?.employee
    if (!eligible) throw new Error('Expected one eligible employee')
    const priorIds = new Set(seeded.map((s) => s.slipId))

    const beforeA = await snapshot(fixture.a)
    const beforeB = await snapshot(fixture.b)
    const beforeRunIds = await runIds(fixture.a, c.period)
    const beforeStandalone = await standaloneSnapshot(c.period)

    asOwner(fixture.a)
    const key = randomUUID()
    const response = await create(makeRequest({ ...body(c.period), departments: [department] }, key))
    const receipt = (await response.json()) as Record<string, unknown> | null

    const afterA = await snapshot(fixture.a)
    const afterB = await snapshot(fixture.b)
    const afterRunIds = await runIds(fixture.a, c.period)
    const afterStandalone = await standaloneSnapshot(c.period)
    const runId = afterRunIds.length === 1 ? afterRunIds[0] : undefined
    const persistedRuns = runId ? await q<{ payroll_year: number; payroll_month: number; status: string; review_version: number; total_employees: number }>(fixture.a,
      'select payroll_year, payroll_month, status, review_version, total_employees from payroll_runs where tenant_id = $1 and id = $2',
      [fixture.a.tenantId, runId]) : []
    const linkedSlips = runId ? await q<{ id: string; employee_profile_id: string; user_id: string; payroll_year: number; payroll_month: number; start_date: string; end_date: string; status: string }>(fixture.a,
      'select id, employee_profile_id, user_id, payroll_year, payroll_month, start_date::text as start_date, end_date::text as end_date, status from salary_slips where tenant_id = $1 and payroll_run_id = $2 order by id',
      [fixture.a.tenantId, runId]) : []
    const idempotencyRows = await q<{ status: string; response_status: number; response_body: unknown }>(fixture.a,
      'select status, response_status, response_body from idempotency_keys where tenant_id = $1 and key = $2',
      [fixture.a.tenantId, key])
    const expectedReceipt = { id: runId ?? null, status: 'draft', reviewVersion: 1, totalEmployees: c.total, exclusionCodes: c.codes }

    const { isDeepStrictEqual } = await import('node:util')
    const normalizeJson = (value: unknown): unknown => (
      value === undefined ? undefined : JSON.parse(JSON.stringify(value))
    )
    const rawExclusionCodes = receipt?.exclusionCodes
    const receiptExclusionCodes =
      Array.isArray(rawExclusionCodes) && rawExclusionCodes.every((code: unknown): code is string => typeof code === 'string')
        ? rawExclusionCodes
        : null
    const idempotencyRow = idempotencyRows.length === 1 ? idempotencyRows[0] : undefined
    const persistedRun = persistedRuns.length === 1 ? persistedRuns[0] : undefined
    const linkedSlip = linkedSlips.length === 1 ? linkedSlips[0] : undefined

    expect({
      status: response.status,
      receiptStatus: typeof receipt?.status === 'string' ? receipt.status : null,
      receiptReviewVersion: typeof receipt?.reviewVersion === 'number' ? receipt.reviewVersion : null,
      totalEmployees: typeof receipt?.totalEmployees === 'number' ? receipt.totalEmployees : null,
      exclusionCodes: receiptExclusionCodes,
      receiptMatches: isDeepStrictEqual(normalizeJson(receipt), normalizeJson(expectedReceipt)),
      idempotencyRowCount: idempotencyRows.length,
      idempotencyStatus: typeof idempotencyRow?.status === 'string' ? idempotencyRow.status : null,
      idempotencyResponseStatus: typeof idempotencyRow?.response_status === 'number' ? idempotencyRow.response_status : null,
      idempotencyResponseMatches: isDeepStrictEqual(
        normalizeJson(idempotencyRows),
        normalizeJson([{ status: 'done', response_status: 201, response_body: expectedReceipt }]),
      ),
      beforeRunCount: beforeRunIds.length,
      afterRunCount: afterRunIds.length,
      tenantARunDelta: afterA.runs - beforeA.runs,
      tenantASlipDelta: afterA.slips - beforeA.slips,
      tenantBUnchanged: isDeepStrictEqual(normalizeJson(afterB), normalizeJson(beforeB)),
      persistedRunCount: persistedRuns.length,
      persistedRun: persistedRun
        ? {
            payroll_year: persistedRun.payroll_year,
            payroll_month: persistedRun.payroll_month,
            status: persistedRun.status,
            review_version: persistedRun.review_version,
            total_employees: persistedRun.total_employees,
          }
        : null,
      linkedSlipCount: linkedSlips.length,
      linkedSlipIsNew: linkedSlip !== undefined && typeof linkedSlip.id === 'string' && !priorIds.has(linkedSlip.id),
      linkedSlipIdentityMatches:
        linkedSlip !== undefined &&
        isDeepStrictEqual(
          normalizeJson({
            employee_profile_id: linkedSlip.employee_profile_id,
            user_id: linkedSlip.user_id,
          }),
          normalizeJson({
            employee_profile_id: eligible.employeeProfileId,
            user_id: eligible.userId,
          }),
        ),
      linkedSlip: linkedSlip
        ? {
            payroll_year: linkedSlip.payroll_year,
            payroll_month: linkedSlip.payroll_month,
            start_date: linkedSlip.start_date,
            end_date: linkedSlip.end_date,
            status: linkedSlip.status,
          }
        : null,
      priorStandaloneRowsPresent: seeded.every(({ slipId, status }) =>
        beforeStandalone.some((r) => r.row.id === slipId && r.row.status === status),
      ),
      standaloneCountDelta: afterStandalone.length - beforeStandalone.length,
      standaloneRowsUnchanged: isDeepStrictEqual(normalizeJson(afterStandalone), normalizeJson(beforeStandalone)),
    }).toEqual({
      status: 201,
      receiptStatus: 'draft',
      receiptReviewVersion: 1,
      totalEmployees: c.total,
      exclusionCodes: c.codes,
      receiptMatches: true,
      idempotencyRowCount: 1,
      idempotencyStatus: 'done',
      idempotencyResponseStatus: 201,
      idempotencyResponseMatches: true,
      beforeRunCount: 0,
      afterRunCount: 1,
      tenantARunDelta: 1,
      tenantASlipDelta: 1,
      tenantBUnchanged: true,
      persistedRunCount: 1,
      persistedRun: {
        payroll_year: c.period.payrollYear,
        payroll_month: c.period.payrollMonth,
        status: 'draft',
        review_version: 1,
        total_employees: c.total,
      },
      linkedSlipCount: 1,
      linkedSlipIsNew: true,
      linkedSlipIdentityMatches: true,
      linkedSlip: {
        payroll_year: c.period.payrollYear,
        payroll_month: c.period.payrollMonth,
        start_date: startDate,
        end_date: endDate,
        status: 'draft',
      },
      priorStandaloneRowsPresent: true,
      standaloneCountDelta: 0,
      standaloneRowsUnchanged: true,
    })
  })

  it.each([
    {
      label: 'no matching staff (2021-10)',
      period: { payrollYear: 2021, payrollMonth: 10 },
      tag: 'empty',
      seedDrafts: false
    },
    {
      label: 'all staff already have active draft slips (2021-11)',
      period: { payrollYear: 2021, payrollMonth: 11 },
      tag: 'draft',
      seedDrafts: true
    }
  ])('returns 409 without side effects then succeeds on follow-up: $label', async ({ period, tag, seedDrafts }) => {
    const { isDeepStrictEqual } = await import('node:util')
    const department = `t005-${tag}-${randomUUID().slice(0, 8)}`
    const ym = `${period.payrollYear}-${String(period.payrollMonth).padStart(2, '0')}`
    const expectedRunNo = `PR-${ym}-01`
    const expectedSlipNo = `SAL-${ym}-001`
    const keySql = 'SELECT 1 AS hit FROM idempotency_keys WHERE tenant_id = $1 AND key = $2'
    const runSql = 'SELECT id, run_no FROM payroll_runs WHERE tenant_id = $1 AND payroll_year = $2 AND payroll_month = $3 ORDER BY run_no'
    const slipSql = 'SELECT slip_no, payroll_run_id, user_id FROM salary_slips WHERE tenant_id = $1 AND payroll_year = $2 AND payroll_month = $3 AND payroll_run_id IS NOT NULL ORDER BY slip_no'
    const tenantParams = [fixture.a.tenantId, period.payrollYear, period.payrollMonth]
    const readCode = async (res: Response): Promise<string | null> => {
      try {
        const data: unknown = await res.json()
        const raw = typeof data === 'object' && data !== null && 'code' in data
          ? (data as { code: unknown }).code
          : null
        if (typeof raw !== 'string') return null
        return /^[A-Z_]{2,48}$/.test(raw) ? raw : 'UNEXPECTED_CODE'
      } catch {
        return null
      }
    }

    if (seedDrafts) {
      await seedStandaloneSlip(await seedEmployeeInDepartment(department), period, 'draft')
      await seedStandaloneSlip(await seedEmployeeInDepartment(department), period, 'draft')
    }

    const beforeA = await snapshot(fixture.a)
    const beforeB = await snapshot(fixture.b)
    const beforeStandalone = await standaloneSnapshot(period)
    const payload = { ...body(period), departments: [department] }
    const key = randomUUID()

    asOwner(fixture.a)
    const firstRes = await create(makeRequest(payload, key))
    const firstCode = await readCode(firstRes)
    const afterFirstA = await snapshot(fixture.a)
    const afterFirstB = await snapshot(fixture.b)
    const afterFirstStandalone = await standaloneSnapshot(period)
    const afterFirstRunIds = await runIds(fixture.a, period)
    const firstKeyRows = await q<{ hit: number }>(fixture.a, keySql, [fixture.a.tenantId, key])

    const freshEmployee = await seedEmployeeInDepartment(department)
    const followupKey = randomUUID()
    asOwner(fixture.a)
    const followupRes = await create(makeRequest(payload, followupKey))
    const afterFollowupA = await snapshot(fixture.a)
    const afterFollowupB = await snapshot(fixture.b)
    const afterFollowupStandalone = await standaloneSnapshot(period)
    const afterFollowupRunIds = await runIds(fixture.a, period)
    const runs = await q<{ id: string, run_no: string }>(fixture.a, runSql, tenantParams)
    const slips = await q<{ slip_no: string, payroll_run_id: string | null, user_id: string }>(fixture.a, slipSql, tenantParams)
    const afterFollowupKeyRows = await q<{ hit: number }>(fixture.a, keySql, [fixture.a.tenantId, key])

    expect({
      first: {
        status: firstRes.status,
        code: firstCode,
        tenantAUnchanged: isDeepStrictEqual(afterFirstA, beforeA),
        tenantBUnchanged: isDeepStrictEqual(afterFirstB, beforeB),
        standaloneUnchanged: isDeepStrictEqual(afterFirstStandalone, beforeStandalone),
        periodRunCount: afterFirstRunIds.length,
        originalKeyCount: firstKeyRows.length
      },
      followup: {
        status: followupRes.status,
        tenantARunDelta: afterFollowupA.runs - beforeA.runs,
        tenantASlipDelta: afterFollowupA.slips - beforeA.slips,
        tenantBUnchanged: isDeepStrictEqual(afterFollowupB, beforeB),
        standaloneUnchanged: isDeepStrictEqual(afterFollowupStandalone, beforeStandalone),
        runCount: runs.length,
        runNos: runs.map((r) => (/^PR-\d{4}-\d{2}-\d{2,}$/.test(r.run_no) ? r.run_no : 'NON_PR_RUN_NO')),
        slipCount: slips.length,
        slipNos: slips.map((s) => (/^SAL-\d{4}-\d{2}-\d{3,}$/.test(s.slip_no) ? s.slip_no : 'NON_SAL_SLIP_NO')),
        runIdsMatchPersistedRun: runs.length === 1 && afterFollowupRunIds.length === 1 && afterFollowupRunIds[0] === runs[0].id,
        slipLinkedToRun: runs.length === 1 && slips.length === 1 && slips[0].payroll_run_id === runs[0].id,
        slipMatchesFreshEmployee: slips.length === 1 && slips[0].user_id === freshEmployee.userId,
        originalKeyCount: afterFollowupKeyRows.length
      }
    }).toEqual({
      first: {
        status: 409,
        code: 'NO_ELIGIBLE_EMPLOYEES',
        tenantAUnchanged: true,
        tenantBUnchanged: true,
        standaloneUnchanged: true,
        periodRunCount: 0,
        originalKeyCount: 0
      },
      followup: {
        status: 201,
        tenantARunDelta: 1,
        tenantASlipDelta: 1,
        tenantBUnchanged: true,
        standaloneUnchanged: true,
        runCount: 1,
        runNos: [expectedRunNo],
        slipCount: 1,
        slipNos: [expectedSlipNo],
        runIdsMatchPersistedRun: true,
        slipLinkedToRun: true,
        slipMatchesFreshEmployee: true,
        originalKeyCount: 0
      }
    })
  })
})
