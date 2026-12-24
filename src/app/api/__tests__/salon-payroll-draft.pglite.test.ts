/** @jest-environment node */
// src/app/api/__tests__/salon-payroll-draft.pglite.test.ts
import { fixture } from '@/lib/attendance/test-support/routes'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { NextRequest } from 'next/server'
import type { Company } from '@/lib/attendance/test-support/fixtures'
import { authWithCompany } from '@/lib/auth'
import { broadcastChange } from '@/lib/websocket/broadcast'
import {
  seedSupportEmployees,
  transferEmployeeBranch,
} from '@/lib/payroll/test-support/fixtures'
import { GET as listRuns, POST as createRun } from '../payroll-runs/route'
import { GET as getRun } from '../payroll-runs/[id]/route'
import { POST as reviewRun } from '../payroll-runs/[id]/review/route'
import { POST as processRun } from '../payroll-runs/[id]/process/route'
import { POST as cancelRun } from '../payroll-runs/[id]/cancel/route'
import { GET as listSlips, POST as createSlip } from '../salary-slips/route'
import { GET as getSlipOptions } from '../salary-slips/options/route'
import { GET as getSlip, PUT as updateSlip } from '../salary-slips/[id]/route'
import { POST as submitSlip } from '../salary-slips/[id]/submit/route'
import { POST as cancelSlip } from '../salary-slips/[id]/cancel/route'
import { GET as listMySlips } from '../my/salary-slips/route'
import { GET as getMySlip } from '../my/salary-slips/[id]/route'

jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: async () => null }))
jest.mock('@/lib/websocket/broadcast', () => ({ broadcastChange: jest.fn(), logAndBroadcast: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.setTimeout(30_000)

type Role = 'owner' | 'manager' | 'hr_manager' | 'cashier'
type Period = { payrollYear: number; payrollMonth: number }
type Counts = { runs: number; slips: number; components: number; keys: number; logs: number }
type LinkedMember = Awaited<ReturnType<Company['linked']>>
type JsonRecord = Record<string, unknown>
type ActivityRow = { entity_id: string | null; action: string; entity_type: string; metadata: unknown }
type IdempotencyRow = {
  scope: string
  status: string
  resource_id: string | null
  response_status: number | null
  response_body: unknown
}

const REDACTED_KEYS = [
  'facts',
  'unresolvedFacts',
  'confirmableAbsenceIds',
  'reviewFlags',
  'confirmations',
] as const

const normalizeJson = (value: unknown): unknown =>
  value === undefined ? undefined : JSON.parse(JSON.stringify(value))

const asRecord = (value: unknown): JsonRecord => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Expected JSON object')
  }
  return value as JsonRecord
}

const sortedKeys = (value: unknown): string[] => Object.keys(asRecord(value)).sort()

const params = (id: string) => ({ params: Promise.resolve({ id }) })

const makeReq = (
  url: string,
  method: 'GET' | 'POST' | 'PUT',
  options: { body?: unknown; key?: string } = {},
): NextRequest => {
  const headers = new Headers()
  const init: { method: string; headers: Headers; body?: string } = { method, headers }
  if (options.key !== undefined) headers.set('Idempotency-Key', options.key)
  if (options.body !== undefined) {
    headers.set('content-type', 'application/json')
    init.body = JSON.stringify(options.body)
  }
  return new NextRequest(url, init)
}

const expectPrivateNoStore = (res: Response): void => {
  const directives = (res.headers.get('cache-control') ?? '')
    .toLowerCase()
    .split(',')
    .map((part) => part.trim())
  expect(directives).toContain('private')
  expect(directives).toContain('no-store')
}

const readJson = async (res: Response): Promise<{ text: string; data: unknown; record: JsonRecord }> => {
  const text = await res.text()
  const data: unknown = JSON.parse(text)
  return { text, data, record: asRecord(data) }
}

const asUser = (
  c: Company,
  id: string,
  role: Role,
  options: { accountId?: string; businessType?: 'salon' | 'retail' } = {},
): void => {
  const session = c.session(id, options.accountId)
  const user = {
    ...session.user,
    id,
    tenantId: c.tenantId,
    role,
    businessType: options.businessType ?? ('salon' as const),
    ...(options.accountId !== undefined ? { accountId: options.accountId } : {}),
  }
  jest.mocked(authWithCompany).mockResolvedValue({
    ...session,
    user,
  } as Awaited<ReturnType<typeof authWithCompany>>)
}

const asOwner = (c: Company): void => asUser(c, c.owner, 'owner')

const q = <T>(c: Company, sql: string, values: unknown[] = []) =>
  fixture.pg.transaction(async (tx) => {
    await tx.query(`select set_config('app.tenant_id', $1, true)`, [c.tenantId])
    await tx.query(`select set_config('app.branch_ids', '*', true)`)
    return (await tx.query<T>(sql, values)).rows
  })

const snapshot = async (c: Company): Promise<Counts> => {
  const [row] = await q<Counts>(
    c,
    `select
      (select count(*)::int from payroll_runs where tenant_id = $1) as runs,
      (select count(*)::int from salary_slips where tenant_id = $1) as slips,
      (select count(*)::int from salary_slip_components where tenant_id = $1) as components,
      (select count(*)::int from idempotency_keys where tenant_id = $1) as keys,
      (select count(*)::int from activity_logs where tenant_id = $1) as logs`,
    [c.tenantId],
  )
  if (!row) throw new Error(`Missing snapshot for tenant ${c.tenantId}`)
  return row
}

const monthBounds = ({ payrollYear, payrollMonth }: Period) => {
  const mm = String(payrollMonth).padStart(2, '0')
  const lastDay = String(new Date(Date.UTC(payrollYear, payrollMonth, 0)).getUTCDate()).padStart(2, '0')
  return {
    startDate: `${payrollYear}-${mm}-01`,
    endDate: `${payrollYear}-${mm}-${lastDay}`,
    mm,
  }
}

const ALLOCATED_YEARS = [2020, 2021, 2022, 2023, 2024, 2025, 2027, 2028, 2029, 2030] as const
let nextAllocIndex = 0
const allocatePeriod = (): Period => {
  const yearIndex = Math.floor(nextAllocIndex / 12)
  const month = (nextAllocIndex % 12) + 1
  nextAllocIndex += 1
  const year = ALLOCATED_YEARS[yearIndex]
  if (year === undefined) {
    throw new Error('Period allocator exceeded reserved 2020-2025, 2027-2030 range')
  }
  return { payrollYear: year, payrollMonth: month }
}

const seedEmployee = async (
  c: Company,
  options: {
    role?: Role
    scope?: string
    department?: string
    employmentType?: 'full_time' | 'part_time'
    employmentStatus?: 'active' | 'suspended'
    baseSalary?: string
    salaryFrequency?: string
    hireDate?: string | null
    terminationDate?: string | null
    salaryStructureId?: string | null
    active?: boolean
  } = {},
) => {
  const role = options.role ?? 'cashier'
  const scope = options.scope ?? 'company'
  const department = options.department ?? `dept-${randomUUID().slice(0, 8)}`
  const employmentType = options.employmentType ?? 'full_time'
  const employmentStatus = options.employmentStatus ?? 'active'
  const baseSalary = options.baseSalary ?? '300.000'
  const salaryFrequency = options.salaryFrequency ?? 'monthly'
  const userId = await c.person(role, scope, employmentStatus, options.active ?? true)
  const rows = await q<{ id: string }>(
    c,
    `update employee_profiles
     set department = $3,
         employment_type = $4,
         base_salary = $5,
         salary_frequency = $6,
         hire_date = $7,
         termination_date = $8,
         salary_structure_id = $9
     where tenant_id = $1 and user_id = $2
     returning id`,
    [
      c.tenantId,
      userId,
      department,
      employmentType,
      baseSalary,
      salaryFrequency,
      options.hireDate ?? null,
      options.terminationDate ?? null,
      options.salaryStructureId ?? null,
    ],
  )
  const row = rows[0]
  if (rows.length !== 1 || !row) throw new Error('Expected one updated employee_profiles row')
  return { userId, profileId: row.id, department, baseSalary }
}

const seedLinkedEmployee = async (
  c: Company,
  options: { department?: string; baseSalary?: string; role?: Role; scope?: string } = {},
) => {
  const linked = await c.linked(true)
  const department = options.department ?? `linked-${randomUUID().slice(0, 8)}`
  const baseSalary = options.baseSalary ?? '300.000'
  if (options.role || options.scope === 'company') {
    await q(
      c,
      `update users set role = $3, access_mode = $4 where tenant_id = $1 and id = $2`,
      [c.tenantId, linked.id, options.role ?? 'cashier', options.scope === 'company' ? 'company' : 'scoped'],
    )
    if (options.role) {
      await q(
        c,
        `update account_tenants set role = $3 where tenant_id = $1 and id = $2`,
        [c.tenantId, linked.membershipId, options.role],
      )
    }
  }
  const rows = await q<{ id: string }>(
    c,
    `update employee_profiles
     set department = $3, employment_type = 'full_time', base_salary = $4, salary_frequency = 'monthly'
     where tenant_id = $1 and user_id = $2
     returning id`,
    [c.tenantId, linked.id, department, baseSalary],
  )
  const row = rows[0]
  if (rows.length !== 1 || !row) throw new Error('Expected one linked employee_profiles row')
  return { ...linked, userId: linked.id, profileId: row.id, department, baseSalary }
}

const setLinkedMembership = async (c: Company, member: LinkedMember, role: Role, isActive: boolean): Promise<void> => {
  await q(c, `update users set role = $3, access_mode = 'company' where tenant_id = $1 and id = $2`, [
    c.tenantId,
    member.id,
    role,
  ])
  const rows = await q<{ id: string }>(
    c,
    `update account_tenants set role = $3, is_active = $4 where tenant_id = $1 and id = $2 returning id`,
    [c.tenantId, member.membershipId, role, isActive],
  )
  expect(rows).toEqual([{ id: member.membershipId }])
}

const seedStructureWithComponents = async (
  c: Company,
  baseSalary: string,
  options: { isActive?: boolean; allowance?: string } = {},
) => {
  const structureId = randomUUID()
  const basicId = randomUUID()
  const active = options.isActive ?? true
  await q(
    c,
    `insert into salary_structures (id, tenant_id, name, is_active) values ($1, $2, $3, $4)`,
    [structureId, c.tenantId, `Struct-${structureId.slice(0, 8)}`, active],
  )
  await q(
    c,
    `insert into salary_components (id, tenant_id, name, abbreviation, component_type, default_amount, is_active, sort_order)
     values ($1, $2, 'Basic Pay', 'BASIC', 'earning', $3, true, 1)`,
    [basicId, c.tenantId, baseSalary],
  )
  await q(
    c,
    `insert into salary_structure_components (tenant_id, structure_id, component_id, sort_order, is_active)
     values ($1, $2, $3, 1, true)`,
    [c.tenantId, structureId, basicId],
  )
  let allowanceId: string | null = null
  if (options.allowance !== undefined) {
    allowanceId = randomUUID()
    await q(
      c,
      `insert into salary_components (id, tenant_id, name, abbreviation, component_type, default_amount, is_active, sort_order)
       values ($1, $2, 'Housing Allowance', 'ALLOW', 'earning', $3, true, 2)`,
      [allowanceId, c.tenantId, options.allowance],
    )
    await q(
      c,
      `insert into salary_structure_components (tenant_id, structure_id, component_id, sort_order, is_active)
       values ($1, $2, $3, 2, true)`,
      [c.tenantId, structureId, allowanceId],
    )
  }
  return { structureId, basicId, allowanceId }
}

const seedAdvance = async (
  c: Company,
  emp: { userId: string; profileId: string },
  options: { balanceAmount: string; installment: string | null; status?: 'disbursed' | 'partially_recovered' },
) => {
  const advanceId = randomUUID()
  const advanceNo = `ADV-${advanceId.slice(0, 8)}`
  await q(
    c,
    `insert into employee_advances (
       id, tenant_id, advance_no, employee_profile_id, user_id, employee_name,
       requested_amount, approved_amount, disbursed_amount, recovered_amount, balance_amount,
       recovery_method, recovery_amount_per_installment, status
     ) values (
       $1, $2, $3, $4, $5, 'Staff Member',
       $6, $6, $6, '0.000', $6,
       'salary_deduction', $7, $8
     )`,
    [
      advanceId,
      c.tenantId,
      advanceNo,
      emp.profileId,
      emp.userId,
      options.balanceAmount,
      options.installment,
      options.status ?? 'disbursed',
    ],
  )
  return advanceId
}

const seedOccurrence = async (
  c: Company,
  userId: string,
  branchId: string,
  workingDate: string,
  publishedAt: string,
) => {
  const defId = randomUUID()
  const occId = randomUUID()
  const name = `Shift-${defId.slice(0, 8)}`
  await q(
    c,
    `insert into attendance_shift_definitions (tenant_id, updated_by, version, branch_id, id, name, start_time, end_time, retired)
     values ($1, $2, 1, $3, $4, $5, '08:00', '16:00', false)`,
    [c.tenantId, c.owner, branchId, defId, name],
  )
  await q(
    c,
    `insert into attendance_occurrences (
       id, tenant_id, published_by, published_at, branch_id, user_id, definition_id,
       definition_version, name, working_date, end_date, time_zone, start_time, end_time,
       start_offset_minutes, end_offset_minutes, starts_at, ends_at, grace_minutes, policy_version
     ) values (
       $1, $2, $3, $4, $5, $6, $7,
       1, $8, $9, $9, 'UTC', '08:00', '16:00',
       0, 0, $10, $11, 0, 1
     )`,
    [
      occId,
      c.tenantId,
      c.owner,
      publishedAt,
      branchId,
      userId,
      defId,
      name,
      workingDate,
      `${workingDate} 08:00Z`,
      `${workingDate} 16:00Z`,
    ],
  )
  return occId
}

const seedApprovedLeave = async (
  c: Company,
  userId: string,
  branchId: string,
  day: string,
  year: number,
) => {
  const typeId = randomUUID()
  const allowanceId = randomUUID()
  const requestId = randomUUID()
  const dateId = randomUUID()
  const eventId = randomUUID()
  const typeName = `Annual-${typeId.slice(0, 8)}`
  await q(
    c,
    `insert into leave_types (tenant_id, id, name, paid, created_by) values ($1, $2, $3, true, $4)`,
    [c.tenantId, typeId, typeName, c.owner],
  )
  await q(
    c,
    `insert into leave_allowances (tenant_id, id, user_id, type_id, calendar_year, opening_days, created_by)
     values ($1, $2, $3, $4, $5, 10, $6)`,
    [c.tenantId, allowanceId, userId, typeId, year, c.owner],
  )
  await q(
    c,
    `insert into leave_requests (tenant_id, id, user_id, branch_id, type_id, type_name, paid, start_date, end_date, time_zone, state, version)
     values ($1, $2, $3, $4, $5, $6, true, $7, $7, 'UTC', 'approved', 2)`,
    [c.tenantId, requestId, userId, branchId, typeId, typeName, day],
  )
  await q(
    c,
    `insert into leave_dates (tenant_id, id, user_id, branch_id, request_id, day, binding_revision, active)
     values ($1, $2, $3, $4, $5, $6, 'off', true)`,
    [c.tenantId, dateId, userId, branchId, requestId, day],
  )
  await q(
    c,
    `insert into leave_events (tenant_id, id, user_id, branch_id, request_id, actor_id, state, request_version)
     values ($1, $2, $3, $4, $5, $6, 'approved', 2)`,
    [c.tenantId, eventId, userId, branchId, requestId, c.owner],
  )
  await q(
    c,
    `insert into leave_movements (tenant_id, allowance_id, user_id, type_id, calendar_year, actor_id, kind, delta_days, request_id)
     values ($1, $2, $3, $4, $5, $6, 'debit', -1, $7)`,
    [c.tenantId, allowanceId, userId, typeId, year, c.owner, requestId],
  )
  return { dateId, factId: `leave-date:${dateId}` }
}

const seedStandaloneSlip = async (
  c: Company,
  emp: { userId: string; profileId: string },
  period: Period,
  status: 'draft' | 'cancelled' = 'draft',
) => {
  const { startDate, endDate } = monthBounds(period)
  const slipNo = `STD-${randomUUID().slice(0, 8)}`
  const [row] = await q<{ id: string }>(
    c,
    `insert into salary_slips (
       tenant_id, employee_profile_id, user_id, slip_no, employee_name,
       payroll_year, payroll_month, start_date, end_date, base_salary, status, payroll_run_id
     ) values ($1, $2, $3, $4, 'Standalone Staff', $5, $6, $7, $8, '300.000', $9, null)
     returning id`,
    [c.tenantId, emp.profileId, emp.userId, slipNo, period.payrollYear, period.payrollMonth, startDate, endDate, status],
  )
  if (!row) throw new Error('Expected inserted standalone slip')
  return row.id
}

const createSalonRunViaApi = async (
  c: Company,
  payload: JsonRecord,
  key = randomUUID(),
) => {
  asOwner(c)
  const res = await createRun(makeReq('https://example.test/api/payroll-runs', 'POST', { body: payload, key }))
  const parsed = await readJson(res)
  expect(res.status).toBe(201)
  expectPrivateNoStore(res)
  return { id: String(parsed.record.id), key, receipt: parsed.record }
}

const createSalonSlipViaApi = async (
  c: Company,
  employeeProfileId: string,
  period: Period,
  key = randomUUID(),
) => {
  asOwner(c)
  const res = await createSlip(
    makeReq('https://example.test/api/salary-slips', 'POST', {
      body: { employeeProfileId, ...period },
      key,
    }),
  )
  const parsed = await readJson(res)
  expect(res.status).toBe(201)
  expectPrivateNoStore(res)
  return {
    slipId: String(parsed.record.id),
    payrollRunId: String(parsed.record.payrollRunId),
    key,
    receipt: parsed.record,
  }
}

const readRunDetail = async (c: Company, runId: string) => {
  const res = await getRun(makeReq(`https://example.test/api/payroll-runs/${runId}`, 'GET'), params(runId))
  expectPrivateNoStore(res)
  return { res, ...(await readJson(res)) }
}

const readActivityForEntity = (c: Company, entityId: string) =>
  q<ActivityRow>(
    c,
    `select entity_id, action, entity_type, metadata from activity_logs where tenant_id = $1 and entity_id = $2 order by created_at, id`,
    [c.tenantId, entityId],
  )

const readKeysByKey = (c: Company, key: string) =>
  q<IdempotencyRow>(
    c,
    `select scope, status, resource_id, response_status, response_body from idempotency_keys where tenant_id = $1 and key = $2 order by scope`,
    [c.tenantId, key],
  )

let seededBase: Awaited<ReturnType<typeof seedSupportEmployees>>

beforeAll(async () => {
  seededBase = await seedSupportEmployees(fixture)
  expect(seededBase.a.profileId.length).toBeGreaterThan(0)
  expect(seededBase.b.profileId.length).toBeGreaterThan(0)
})

beforeEach(() => {
  jest.clearAllMocks()
})

// ============================================================================
// Group 1: Bulk draft roster, filters, exclusions & atomic preflight aborts
// ============================================================================
describe('Group 1: POST /api/payroll-runs roster, filters, exclusions and preflight aborts', () => {
  it('filters by employmentTypes, departments, and branchId including owner/company/branch/activity grants', async () => {
    const period = allocatePeriod()
    const dept = `g1-filter-${randomUUID().slice(0, 8)}`
    const otherDept = `g1-other-${randomUUID().slice(0, 8)}`

    const branchUser = await seedEmployee(fixture.a, { scope: fixture.a.branchId, department: dept })
    const activityUser = await seedEmployee(fixture.a, { scope: 'activity', department: dept })
    const companyUser = await seedEmployee(fixture.a, { scope: 'company', department: dept })
    const scopedOwner = await seedEmployee(fixture.a, { role: 'owner', scope: fixture.a.second, department: dept })
    const otherBranchUser = await seedEmployee(fixture.a, { scope: fixture.a.second, department: dept })
    await seedEmployee(fixture.a, { scope: fixture.a.branchId, department: otherDept })
    await seedEmployee(fixture.a, { scope: fixture.a.branchId, department: dept, employmentType: 'part_time' })

    const created = await createSalonRunViaApi(fixture.a, {
      ...period,
      departments: [dept],
      employmentTypes: ['full_time'],
      branchId: fixture.a.branchId,
    })

    const slips = await q<{ user_id: string }>(
      fixture.a,
      `select user_id from salary_slips where tenant_id = $1 and payroll_run_id = $2 order by user_id`,
      [fixture.a.tenantId, created.id],
    )
    const actualUsers = slips.map((r) => r.user_id).sort()
    const expectedUsers = [branchUser.userId, activityUser.userId, companyUser.userId, scopedOwner.userId].sort()
    expect(actualUsers).toEqual(expectedUsers)
    expect(actualUsers).not.toContain(otherBranchUser.userId)
    expect(created.receipt.totalEmployees).toBe(4)
  })

  it('replays identical bulk payroll run receipt without duplicate rows, audit, or broadcast', async () => {
    const period = allocatePeriod()
    const dept = `g1-replay-${randomUUID().slice(0, 8)}`
    await seedEmployee(fixture.a, { department: dept })
    const key = randomUUID()
    const payload = { ...period, departments: [dept] }

    const created = await createSalonRunViaApi(fixture.a, payload, key)
    const afterFirst = await snapshot(fixture.a)

    jest.mocked(broadcastChange).mockClear()
    asOwner(fixture.a)
    const replayRes = await createRun(
      makeReq('https://example.test/api/payroll-runs', 'POST', { body: payload, key }),
    )
    expectPrivateNoStore(replayRes)
    expect(replayRes.headers.get('Idempotent-Replay')).toBe('true')
    const replayBody = await readJson(replayRes)
    expect(replayRes.status).toBe(201)
    expect(isDeepStrictEqual(normalizeJson(replayBody.data), normalizeJson(created.receipt))).toBe(true)
    expect(await snapshot(fixture.a)).toEqual(afterFirst)
    expect(jest.mocked(broadcastChange)).not.toHaveBeenCalled()
  })

  it('keeps full multi-branch attendance evidence for a transferred employee', async () => {
    const period: Period = { payrollYear: 2026, payrollMonth: 1 }
    const dept = `g1-transfer-${randomUUID().slice(0, 8)}`
    const emp = await seedEmployee(fixture.a, { scope: fixture.a.branchId, department: dept })

    await seedOccurrence(fixture.a, emp.userId, fixture.a.branchId, '2026-01-05', '2026-01-01T00:00:00Z')
    await transferEmployeeBranch(fixture, fixture.a, emp.userId, fixture.a.branchId, fixture.a.second)
    await seedOccurrence(fixture.a, emp.userId, fixture.a.second, '2026-01-12', '2026-01-01T00:00:00Z')

    const created = await createSalonRunViaApi(fixture.a, {
      ...period,
      departments: [dept],
      branchId: fixture.a.second,
    })

    asOwner(fixture.a)
    const detail = await readRunDetail(fixture.a, created.id)
    expect(detail.res.status).toBe(200)
    const slips = detail.record.salarySlips as JsonRecord[]
    expect(slips).toHaveLength(1)
    const evidence = asRecord(slips[0].evidence)
    const facts = (evidence.facts as JsonRecord[]).map((f) => ({
      branchId: f.branchId,
      workingDate: f.workingDate,
    }))
    expect(facts).toEqual([
      { branchId: fixture.a.branchId, workingDate: '2026-01-05' },
      { branchId: fixture.a.second, workingDate: '2026-01-12' },
    ])
  })

  it.each([
    { label: 'foreign tenant branchId', getBranch: () => fixture.b.branchId },
    { label: 'inactive branch', getBranch: () => fixture.a.inactiveBranch },
  ])('returns 404 BRANCH_NOT_FOUND for $label', async ({ getBranch }) => {
    const period = allocatePeriod()
    const key = randomUUID()
    const before = await snapshot(fixture.a)
    asOwner(fixture.a)
    const res = await createRun(
      makeReq('https://example.test/api/payroll-runs', 'POST', {
        body: { ...period, departments: ['Support'], branchId: getBranch() },
        key,
      }),
    )
    expectPrivateNoStore(res)
    const { record } = await readJson(res)
    expect(res.status).toBe(404)
    expect(record.code).toBe('BRANCH_NOT_FOUND')
    expect(await snapshot(fixture.a)).toEqual(before)
  })

  it('excludes existing live slip with EXISTING_LIVE_SLIP and aborts with 409 NO_ELIGIBLE_EMPLOYEES when none remain', async () => {
    const period = allocatePeriod()
    const dept = `g1-excl-${randomUUID().slice(0, 8)}`
    const existing = await seedEmployee(fixture.a, { department: dept })
    await seedStandaloneSlip(fixture.a, existing, period, 'draft')

    const { mm } = monthBounds(period)
    const beforeOnly = await snapshot(fixture.a)
    const abortKey = randomUUID()
    asOwner(fixture.a)
    const emptyRes = await createRun(
      makeReq('https://example.test/api/payroll-runs', 'POST', {
        body: { ...period, departments: [dept] },
        key: abortKey,
      }),
    )
    expectPrivateNoStore(emptyRes)
    const emptyBody = await readJson(emptyRes)
    expect(emptyRes.status).toBe(409)
    expect(emptyBody.record.code).toBe('NO_ELIGIBLE_EMPLOYEES')
    expect(await snapshot(fixture.a)).toEqual(beforeOnly)
    expect(await readKeysByKey(fixture.a, abortKey)).toEqual([])

    const fresh = await seedEmployee(fixture.a, { department: dept })
    const created = await createSalonRunViaApi(fixture.a, { ...period, departments: [dept] })
    expect(created.receipt.totalEmployees).toBe(1)
    expect(created.receipt.exclusionCodes).toEqual(['EXISTING_LIVE_SLIP'])

    const [runRow] = await q<{ run_no: string }>(
      fixture.a,
      `select run_no from payroll_runs where tenant_id = $1 and id = $2`,
      [fixture.a.tenantId, created.id],
    )
    expect(runRow?.run_no).toBe(`PR-${period.payrollYear}-${mm}-01`)
    const slips = await q<{ user_id: string }>(
      fixture.a,
      `select user_id from salary_slips where tenant_id = $1 and payroll_run_id = $2`,
      [fixture.a.tenantId, created.id],
    )
    expect(slips).toEqual([{ user_id: fresh.userId }])
  })

  it.each([
    { field: 'totalWorkingDays', value: 30 },
    { field: 'netPay', value: '100.000' },
  ])('strictly rejects unknown body field $field with 400 and no persisted idempotency key', async ({ field, value }) => {
    const period = allocatePeriod()
    const key = randomUUID()
    const before = await snapshot(fixture.a)
    asOwner(fixture.a)
    const res = await createRun(
      makeReq('https://example.test/api/payroll-runs', 'POST', {
        body: { ...period, departments: ['Support'], [field]: value },
        key,
      }),
    )
    expectPrivateNoStore(res)
    expect(res.status).toBe(400)
    expect(await snapshot(fixture.a)).toEqual(before)
    expect(await readKeysByKey(fixture.a, key)).toEqual([])
  })

  it.each<{
    label: string
    expectedStatus: number
    expectedCode: string
    setup: (dept: string) => Promise<void>
  }>([
    {
      label: 'weekly salary frequency',
      expectedStatus: 400,
      expectedCode: 'UNSUPPORTED_SALARY_FREQUENCY',
      setup: async (dept) => {
        await seedEmployee(fixture.a, { department: dept, salaryFrequency: 'weekly' })
      },
    },
    {
      label: 'inactive salary structure',
      expectedStatus: 400,
      expectedCode: 'SALARY_STRUCTURE_INVALID',
      setup: async (dept) => {
        const struct = await seedStructureWithComponents(fixture.a, '300.000', { isActive: false })
        await seedEmployee(fixture.a, { department: dept, salaryStructureId: struct.structureId })
      },
    },
    {
      label: 'duplicate users for same account_id',
      expectedStatus: 409,
      expectedCode: 'AMBIGUOUS_EMPLOYEE_IDENTITY',
      setup: async (dept) => {
        const linked = await seedLinkedEmployee(fixture.a, { department: dept })
        await q(
          fixture.a,
          `insert into users (id, tenant_id, account_id, email, password_hash, full_name, role, is_active, access_mode)
           values ($1, $2, $3, $4, $5, 'Duplicate Linked', 'cashier', true, 'company')`,
          [randomUUID(), fixture.a.tenantId, linked.accountId, `dup-${randomUUID()}@example.test`, randomUUID()],
        )
      },
    },
    {
      label: 'non-positive advance installment',
      expectedStatus: 400,
      expectedCode: 'INVALID_ADVANCE_INSTALLMENT',
      setup: async (dept) => {
        const emp = await seedEmployee(fixture.a, { department: dept, baseSalary: '300.000' })
        await seedAdvance(fixture.a, emp, { balanceAmount: '50.000', installment: '0.000' })
      },
    },
    {
      label: 'advance recovery exceeding net pay',
      expectedStatus: 400,
      expectedCode: 'NEGATIVE_NET',
      setup: async (dept) => {
        const emp = await seedEmployee(fixture.a, { department: dept, baseSalary: '300.000' })
        await seedAdvance(fixture.a, emp, { balanceAmount: '400.000', installment: null })
      },
    },
  ])('aborts atomically with $expectedStatus $expectedCode on $label', async ({ expectedStatus, expectedCode, setup }) => {
    const period = allocatePeriod()
    const dept = `g1-abort-${randomUUID().slice(0, 8)}`
    // Include one healthy employee in the same department to prove zero partial run/slip rows commit.
    await seedEmployee(fixture.a, { department: dept, baseSalary: '300.000' })
    await setup(dept)

    const before = await snapshot(fixture.a)
    const key = randomUUID()
    asOwner(fixture.a)
    const res = await createRun(
      makeReq('https://example.test/api/payroll-runs', 'POST', {
        body: { ...period, departments: [dept] },
        key,
      }),
    )
    expectPrivateNoStore(res)
    const { record } = await readJson(res)
    expect(res.status).toBe(expectedStatus)
    expect(record.code).toBe(expectedCode)
    expect(await snapshot(fixture.a)).toEqual(before)
    expect(await readKeysByKey(fixture.a, key)).toEqual([])
  })
})

// ============================================================================
// Group 2: Individual salon slip (POST /api/salary-slips)
// ============================================================================
describe('Group 2: POST /api/salary-slips salon individual slip and legacy retail compatibility', () => {
  it('creates draft 1-member run, slip with components and evidence, single audit, and broadcasts once', async () => {
    const period = allocatePeriod()
    const struct = await seedStructureWithComponents(fixture.a, '300.000', { allowance: '25.000' })
    const emp = await seedEmployee(fixture.a, {
      baseSalary: '300.000',
      salaryStructureId: struct.structureId,
    })
    const key = randomUUID()

    jest.mocked(broadcastChange).mockClear()
    asOwner(fixture.a)
    const res = await createSlip(
      makeReq('https://example.test/api/salary-slips', 'POST', {
        body: { employeeProfileId: emp.profileId, ...period },
        key,
      }),
    )
    expectPrivateNoStore(res)
    const { record } = await readJson(res)
    expect(res.status).toBe(201)
    expect(sortedKeys(record)).toEqual(['id', 'payrollRunId', 'reviewVersion', 'status'])
    expect(record.status).toBe('draft')
    expect(record.reviewVersion).toBe(1)

    const slipId = String(record.id)
    const runId = String(record.payrollRunId)

    const [runRow] = await q<{ total_employees: number; status: string; review_version: number; total_gross_pay: string; total_net_pay: string }>(
      fixture.a,
      `select total_employees, status, review_version, total_gross_pay::text, total_net_pay::text
       from payroll_runs where tenant_id = $1 and id = $2`,
      [fixture.a.tenantId, runId],
    )
    expect(runRow).toEqual({
      total_employees: 1,
      status: 'draft',
      review_version: 1,
      total_gross_pay: '325.000',
      total_net_pay: '325.000',
    })

    const [slipRow] = await q<{ status: string; payroll_run_id: string; evidence: unknown; gross_pay: string; net_pay: string }>(
      fixture.a,
      `select status, payroll_run_id, evidence, gross_pay::text, net_pay::text
       from salary_slips where tenant_id = $1 and id = $2`,
      [fixture.a.tenantId, slipId],
    )
    expect(slipRow?.status).toBe('draft')
    expect(slipRow?.payroll_run_id).toBe(runId)
    expect(slipRow?.gross_pay).toBe('325.000')
    expect(slipRow?.net_pay).toBe('325.000')
    expect(typeof asRecord(normalizeJson(slipRow?.evidence)).sourceDigest).toBe('string')

    const comps = await q<{ abbreviation: string; amount: string }>(
      fixture.a,
      `select abbreviation, amount::text from salary_slip_components where tenant_id = $1 and salary_slip_id = $2 order by sort_order`,
      [fixture.a.tenantId, slipId],
    )
    expect(comps).toEqual([
      { abbreviation: 'BASIC', amount: '300.000' },
      { abbreviation: 'ALLOW', amount: '25.000' },
    ])

    const logs = await readActivityForEntity(fixture.a, runId)
    expect(logs).toHaveLength(1)
    expect(logs[0]?.action).toBe('create')
    expect(logs[0]?.entity_type).toBe('payroll_run')
    expect(asRecord(normalizeJson(logs[0]?.metadata)).operation).toBe('payroll.slip.create')

    expect(jest.mocked(broadcastChange).mock.calls).toEqual([
      [fixture.a.tenantId, 'payroll-run', 'created', runId],
      [fixture.a.tenantId, 'salary-slip', 'created', slipId],
    ])
  })

  it('replays identical receipt without new rows/audit/broadcast, rejects changed payload with 422, and rejects missing/malformed keys with 400', async () => {
    const period = allocatePeriod()
    const changedPeriod = allocatePeriod()
    const emp = await seedEmployee(fixture.a)
    const key = randomUUID()
    const payload = { employeeProfileId: emp.profileId, ...period }

    const first = await createSalonSlipViaApi(fixture.a, emp.profileId, period, key)
    const afterFirst = await snapshot(fixture.a)

    jest.mocked(broadcastChange).mockClear()
    asOwner(fixture.a)
    const replayRes = await createSlip(
      makeReq('https://example.test/api/salary-slips', 'POST', { body: payload, key }),
    )
    expectPrivateNoStore(replayRes)
    expect(replayRes.headers.get('Idempotent-Replay')).toBe('true')
    const replayBody = await readJson(replayRes)
    expect(replayRes.status).toBe(201)
    expect(isDeepStrictEqual(normalizeJson(replayBody.data), normalizeJson(first.receipt))).toBe(true)
    expect(await snapshot(fixture.a)).toEqual(afterFirst)
    expect(jest.mocked(broadcastChange)).not.toHaveBeenCalled()

    const mismatchRes = await createSlip(
      makeReq('https://example.test/api/salary-slips', 'POST', {
        body: { employeeProfileId: emp.profileId, ...changedPeriod },
        key,
      }),
    )
    expectPrivateNoStore(mismatchRes)
    expect(mismatchRes.status).toBe(422)
    expect(await snapshot(fixture.a)).toEqual(afterFirst)

    const missingRes = await createSlip(
      makeReq('https://example.test/api/salary-slips', 'POST', { body: payload }),
    )
    expectPrivateNoStore(missingRes)
    expect(missingRes.status).toBe(400)

    const malformedRes = await createSlip(
      makeReq('https://example.test/api/salary-slips', 'POST', { body: payload, key: 'not-a-uuid' }),
    )
    expectPrivateNoStore(malformedRes)
    expect(malformedRes.status).toBe(400)
    expect(await snapshot(fixture.a)).toEqual(afterFirst)
  })

  it.each([
    {
      label: 'revoked permission',
      revoke: async (m: LinkedMember) => {
        await setLinkedMembership(fixture.a, m, 'cashier', true)
      },
    },
    {
      label: 'revoked linked membership',
      revoke: async (m: LinkedMember) => {
        await setLinkedMembership(fixture.a, m, 'hr_manager', false)
      },
    },
    {
      label: 'deactivated user',
      revoke: async (m: LinkedMember) => {
        await q(fixture.a, `update users set is_active = false where tenant_id = $1 and id = $2`, [
          fixture.a.tenantId,
          m.id,
        ])
      },
    },
  ])('refuses replay with 403 and zero receipt leak after $label', async ({ revoke }) => {
    const period = allocatePeriod()
    const actor = await fixture.a.linked(true)
    await setLinkedMembership(fixture.a, actor, 'hr_manager', true)
    const emp = await seedEmployee(fixture.a)
    const key = randomUUID()
    const payload = { employeeProfileId: emp.profileId, ...period }

    asUser(fixture.a, actor.id, 'hr_manager', { accountId: actor.accountId })
    const firstRes = await createSlip(
      makeReq('https://example.test/api/salary-slips', 'POST', { body: payload, key }),
    )
    expect(firstRes.status).toBe(201)
    const first = await readJson(firstRes)
    const slipId = String(first.record.id)
    const runId = String(first.record.payrollRunId)

    await revoke(actor)

    jest.mocked(broadcastChange).mockClear()
    asUser(fixture.a, actor.id, 'hr_manager', { accountId: actor.accountId })
    const replayRes = await createSlip(
      makeReq('https://example.test/api/salary-slips', 'POST', { body: payload, key }),
    )
    expectPrivateNoStore(replayRes)
    const replay = await readJson(replayRes)
    expect(replayRes.status).toBe(403)
    expect(replay.text).not.toContain(slipId)
    expect(replay.text).not.toContain(runId)
    expect('payrollRunId' in replay.record).toBe(false)
    expect('id' in replay.record).toBe(false)
    expect(jest.mocked(broadcastChange)).not.toHaveBeenCalled()
  })

  it('isolates the same Idempotency-Key across payroll.slip.create, payroll.create, and payroll.review', async () => {
    const sharedKey = randomUUID()
    const slipPeriod = allocatePeriod()
    const runPeriod = allocatePeriod()
    const empForSlip = await seedEmployee(fixture.a)
    const deptForRun = `g2-scope-${randomUUID().slice(0, 8)}`
    await seedEmployee(fixture.a, { department: deptForRun })

    const createdSlip = await createSalonSlipViaApi(fixture.a, empForSlip.profileId, slipPeriod, sharedKey)
    const createdRun = await createSalonRunViaApi(fixture.a, { ...runPeriod, departments: [deptForRun] }, sharedKey)

    asOwner(fixture.a)
    const reviewRes = await reviewRun(
      makeReq(`https://example.test/api/payroll-runs/${createdRun.id}/review`, 'POST', {
        body: { reviewVersion: 1, confirmations: [] },
        key: sharedKey,
      }),
      params(createdRun.id),
    )
    expectPrivateNoStore(reviewRes)
    expect(reviewRes.status).toBe(200)
    const reviewBody = await readJson(reviewRes)

    const keyRows = await readKeysByKey(fixture.a, sharedKey)
    expect(keyRows.map((r) => ({ scope: r.scope, status: r.status, resource_id: r.resource_id }))).toEqual([
      { scope: 'payroll.create', status: 'done', resource_id: createdRun.id },
      { scope: 'payroll.review', status: 'done', resource_id: createdRun.id },
      { scope: 'payroll.slip.create', status: 'done', resource_id: createdSlip.slipId },
    ])
    expect(keyRows.map((r) => ({
      scope: r.scope,
      response_status: r.response_status,
      response_body: normalizeJson(r.response_body),
    }))).toEqual([
      { scope: 'payroll.create', response_status: 201, response_body: normalizeJson(createdRun.receipt) },
      { scope: 'payroll.review', response_status: 200, response_body: normalizeJson(reviewBody.data) },
      { scope: 'payroll.slip.create', response_status: 201, response_body: normalizeJson(createdSlip.receipt) },
    ])
  })

  it.each([
    { field: 'totalWorkingDays', value: 26 },
    { field: 'paymentDays', value: 20 },
    { field: 'commissionAmount', value: 15 },
  ])('strictly rejects $field on salon POST /api/salary-slips with 400 and zero key row', async ({ field, value }) => {
    const period = allocatePeriod()
    const emp = await seedEmployee(fixture.a)
    const key = randomUUID()
    const before = await snapshot(fixture.a)

    asOwner(fixture.a)
    const res = await createSlip(
      makeReq('https://example.test/api/salary-slips', 'POST', {
        body: { employeeProfileId: emp.profileId, ...period, [field]: value },
        key,
      }),
    )
    expectPrivateNoStore(res)
    expect(res.status).toBe(400)
    expect(await snapshot(fixture.a)).toEqual(before)
    expect(await readKeysByKey(fixture.a, key)).toEqual([])
  })

  it('strictly rejects boolean payrollMonth: true on salon POST /api/payroll-runs and POST /api/salary-slips with 400 and zero key row', async () => {
    const period = allocatePeriod()
    const emp = await seedEmployee(fixture.a)
    const before = await snapshot(fixture.a)
    const runKey = randomUUID()
    const slipKey = randomUUID()

    asOwner(fixture.a)
    const runRes = await createRun(
      makeReq('https://example.test/api/payroll-runs', 'POST', {
        body: { payrollYear: period.payrollYear, payrollMonth: true, departments: [emp.department] },
        key: runKey,
      }),
    )
    expectPrivateNoStore(runRes)
    expect(runRes.status).toBe(400)
    expect(await readKeysByKey(fixture.a, runKey)).toEqual([])

    const slipRes = await createSlip(
      makeReq('https://example.test/api/salary-slips', 'POST', {
        body: { employeeProfileId: emp.profileId, payrollYear: period.payrollYear, payrollMonth: true },
        key: slipKey,
      }),
    )
    expectPrivateNoStore(slipRes)
    expect(slipRes.status).toBe(400)
    expect(await readKeysByKey(fixture.a, slipKey)).toEqual([])
    expect(await snapshot(fixture.a)).toEqual(before)
  })

  it('returns 404 for foreign tenant employeeProfileId', async () => {
    const period = allocatePeriod()
    const foreignEmp = await seedEmployee(fixture.b)
    const before = await snapshot(fixture.a)
    const key = randomUUID()
    asOwner(fixture.a)
    const res = await createSlip(
      makeReq('https://example.test/api/salary-slips', 'POST', {
        body: { employeeProfileId: foreignEmp.profileId, ...period },
        key,
      }),
    )
    expectPrivateNoStore(res)
    expect(res.status).toBe(404)
    expect(await snapshot(fixture.a)).toEqual(before)
    expect(await readKeysByKey(fixture.a, key)).toEqual([])
  })

  it.each<{
    label: string
    expectedStatus: number
    expectedCode: string
    setup: (period: Period) => Promise<string>
  }>([
    {
      label: 'inactive user',
      expectedStatus: 400,
      expectedCode: 'EMPLOYEE_INELIGIBLE',
      setup: async () => (await seedEmployee(fixture.a, { active: false })).profileId,
    },
    {
      label: 'non-active employment status',
      expectedStatus: 400,
      expectedCode: 'EMPLOYEE_INELIGIBLE',
      setup: async () => (await seedEmployee(fixture.a, { employmentStatus: 'suspended' })).profileId,
    },
    {
      label: 'terminated before month',
      expectedStatus: 400,
      expectedCode: 'EMPLOYEE_INELIGIBLE',
      setup: async (period) => {
        const prevDate = `${period.payrollYear - 1}-12-15`
        return (await seedEmployee(fixture.a, { terminationDate: prevDate })).profileId
      },
    },
    {
      label: 'hired after month',
      expectedStatus: 400,
      expectedCode: 'EMPLOYEE_INELIGIBLE',
      setup: async (period) => {
        const nextDate = `${period.payrollYear + 1}-02-01`
        return (await seedEmployee(fixture.a, { hireDate: nextDate })).profileId
      },
    },
    {
      label: 'revoked linked membership',
      expectedStatus: 400,
      expectedCode: 'EMPLOYEE_INELIGIBLE',
      setup: async () => {
        const linked = await seedLinkedEmployee(fixture.a)
        await setLinkedMembership(fixture.a, linked, 'cashier', false)
        return linked.profileId
      },
    },
    {
      label: 'duplicate live slip',
      expectedStatus: 409,
      expectedCode: 'EXISTING_LIVE_SLIP',
      setup: async (period) => {
        const emp = await seedEmployee(fixture.a)
        await seedStandaloneSlip(fixture.a, emp, period, 'draft')
        return emp.profileId
      },
    },
    {
      label: 'duplicate users for same account_id',
      expectedStatus: 409,
      expectedCode: 'AMBIGUOUS_EMPLOYEE_IDENTITY',
      setup: async () => {
        const linked = await seedLinkedEmployee(fixture.a)
        await q(
          fixture.a,
          `insert into users (id, tenant_id, account_id, email, password_hash, full_name, role, is_active, access_mode)
           values ($1, $2, $3, $4, $5, 'Dup Linked', 'cashier', true, 'company')`,
          [randomUUID(), fixture.a.tenantId, linked.accountId, `dup-${randomUUID()}@example.test`, randomUUID()],
        )
        return linked.profileId
      },
    },
    {
      label: 'duplicate active account_tenants membership',
      expectedStatus: 409,
      expectedCode: 'AMBIGUOUS_EMPLOYEE_IDENTITY',
      setup: async () => {
        const linked = await seedLinkedEmployee(fixture.a)
        await q(
          fixture.a,
          `insert into account_tenants (tenant_id, account_id, role, is_active) values ($1, $2, 'cashier', true)`,
          [fixture.a.tenantId, linked.accountId],
        )
        return linked.profileId
      },
    },
    {
      label: 'non-monthly salary frequency',
      expectedStatus: 400,
      expectedCode: 'UNSUPPORTED_SALARY_FREQUENCY',
      setup: async () => (await seedEmployee(fixture.a, { salaryFrequency: 'daily' })).profileId,
    },
  ])('refuses individual slip with $expectedStatus $expectedCode on $label', async ({ expectedStatus, expectedCode, setup }) => {
    const period = allocatePeriod()
    const profileId = await setup(period)
    const before = await snapshot(fixture.a)
    const key = randomUUID()
    asOwner(fixture.a)
    const res = await createSlip(
      makeReq('https://example.test/api/salary-slips', 'POST', {
        body: { employeeProfileId: profileId, ...period },
        key,
      }),
    )
    expectPrivateNoStore(res)
    const { record } = await readJson(res)
    expect(res.status).toBe(expectedStatus)
    expect(record.code).toBe(expectedCode)
    expect(await snapshot(fixture.a)).toEqual(before)
    expect(await readKeysByKey(fixture.a, key)).toEqual([])
  })

  it('preserves legacy retail 200 POST /api/salary-slips flow without Idempotency-Key', async () => {
    const period = allocatePeriod()
    let switched = false
    try {
      const updated = await q<{ id: string }>(
        fixture.b,
        `update tenants set business_type = 'retail' where id = $1 and business_type = 'salon' returning id`,
        [fixture.b.tenantId],
      )
      switched = updated.length === 1
      expect(switched).toBe(true)

      asUser(fixture.b, fixture.b.owner, 'owner', { businessType: 'retail' })
      const res = await createSlip(
        makeReq('https://example.test/api/salary-slips', 'POST', {
          body: {
            employeeProfileId: seededBase.b.profileId,
            ...period,
            totalWorkingDays: 30,
            paymentDays: 30,
            commissionAmount: 0,
          },
        }),
      )
      const { record } = await readJson(res)
      expect(res.status).toBe(200)
      expect(Array.isArray(record.warnings)).toBe(true)
      expect(typeof record.id).toBe('string')
      expect(record.payrollRunId).toBeNull()
    } finally {
      if (switched) {
        await q(
          fixture.b,
          `update tenants set business_type = 'salon' where id = $1 and business_type = 'retail'`,
          [fixture.b.tenantId],
        )
      }
    }
  })
})

// ============================================================================
// Group 3: Draft review (POST /api/payroll-runs/[id]/review)
// ============================================================================
describe('Group 3: POST /api/payroll-runs/[id]/review confirmations, refreshes and refusals', () => {
  it('confirms absence (D1 exact KWD), stamps confirmations, clears on empty refresh, and reports changed:false when unchanged', async () => {
    const period: Period = { payrollYear: 2026, payrollMonth: 4 }
    const emp = await seedEmployee(fixture.a, { baseSalary: '300.000' })
    await seedOccurrence(fixture.a, emp.userId, fixture.a.branchId, '2026-04-10', '2026-04-01T00:00:00Z')

    const created = await createSalonSlipViaApi(fixture.a, emp.profileId, period)
    const runId = created.payrollRunId
    const slipId = created.slipId

    asOwner(fixture.a)
    const initialDetail = await readRunDetail(fixture.a, runId)
    const initialEvidence = asRecord((initialDetail.record.salarySlips as JsonRecord[])[0].evidence)
    const confirmableIds = initialEvidence.confirmableAbsenceIds as string[]
    expect(confirmableIds).toHaveLength(1)
    const factId = confirmableIds[0]
    const fact = (initialEvidence.facts as JsonRecord[]).find((f) => f.id === factId)
    if (!fact) throw new Error('Expected confirmable absence fact in evidence.facts')
    const revision = String(fact.revision)

    // v1 -> v2: confirm absence on 30-day April 2026 -> 300.000 / 30 = 10.000 deduction
    jest.mocked(broadcastChange).mockClear()
    const keyV2 = randomUUID()
    const v2Res = await reviewRun(
      makeReq(`https://example.test/api/payroll-runs/${runId}/review`, 'POST', {
        body: { reviewVersion: 1, confirmations: [{ slipId, factId, revision }] },
        key: keyV2,
      }),
      params(runId),
    )
    expectPrivateNoStore(v2Res)
    const v2Body = await readJson(v2Res)
    expect(v2Res.status).toBe(200)
    expect(sortedKeys(v2Body.record)).toEqual(['id', 'reviewVersion', 'slipChanges'])
    expect(v2Body.record).toEqual({
      id: runId,
      reviewVersion: 2,
      slipChanges: [{ slipId, changed: true }],
    })
    expect(jest.mocked(broadcastChange).mock.calls).toEqual([
      [fixture.a.tenantId, 'payroll-run', 'updated', runId],
    ])

    const logsAfterV2 = await readActivityForEntity(fixture.a, runId)
    const reviewLogsV2 = logsAfterV2.filter((l) => asRecord(normalizeJson(l.metadata)).operation === 'payroll.review')
    expect(reviewLogsV2).toHaveLength(1)
    expect(asRecord(normalizeJson(reviewLogsV2[0].metadata)).version).toBe(2)

    const [slipV2] = await q<{ gross_pay: string; net_pay: string; payment_days: string; evidence: unknown }>(
      fixture.a,
      `select gross_pay::text, net_pay::text, payment_days::text, evidence from salary_slips where tenant_id = $1 and id = $2`,
      [fixture.a.tenantId, slipId],
    )
    expect(slipV2?.gross_pay).toBe('290.000')
    expect(slipV2?.net_pay).toBe('290.000')
    expect(Number(slipV2?.payment_days)).toBe(29)
    const evV2 = asRecord(normalizeJson(slipV2?.evidence))
    expect(evV2.absenceReduction).toBe('10.000')
    const stamps = evV2.confirmations as JsonRecord[]
    expect(stamps).toHaveLength(1)
    expect(stamps[0].factId).toBe(factId)
    expect(stamps[0].revision).toBe(revision)
    expect(stamps[0].confirmedBy).toBe(fixture.a.owner)
    expect(typeof stamps[0].confirmedAt).toBe('string')

    // Replay v2: identical receipt, no version bump, no extra audit, no broadcast
    jest.mocked(broadcastChange).mockClear()
    const replayV2 = await reviewRun(
      makeReq(`https://example.test/api/payroll-runs/${runId}/review`, 'POST', {
        body: { reviewVersion: 1, confirmations: [{ slipId, factId, revision }] },
        key: keyV2,
      }),
      params(runId),
    )
    expectPrivateNoStore(replayV2)
    expect(replayV2.headers.get('Idempotent-Replay')).toBe('true')
    const replayV2Body = await readJson(replayV2)
    expect(replayV2.status).toBe(200)
    expect(isDeepStrictEqual(normalizeJson(replayV2Body.data), normalizeJson(v2Body.data))).toBe(true)
    expect(jest.mocked(broadcastChange)).not.toHaveBeenCalled()
    const logsAfterReplay = (await readActivityForEntity(fixture.a, runId)).filter(
      (l) => asRecord(normalizeJson(l.metadata)).operation === 'payroll.review',
    )
    expect(logsAfterReplay).toHaveLength(1)

    // v2 -> v3: empty confirmations restores full Basic (changed: true)
    const v3Res = await reviewRun(
      makeReq(`https://example.test/api/payroll-runs/${runId}/review`, 'POST', {
        body: { reviewVersion: 2, confirmations: [] },
        key: randomUUID(),
      }),
      params(runId),
    )
    expectPrivateNoStore(v3Res)
    const v3Body = await readJson(v3Res)
    expect(v3Res.status).toBe(200)
    expect(v3Body.record).toEqual({
      id: runId,
      reviewVersion: 3,
      slipChanges: [{ slipId, changed: true }],
    })
    const [slipV3] = await q<{ gross_pay: string; net_pay: string; payment_days: string; evidence: unknown }>(
      fixture.a,
      `select gross_pay::text, net_pay::text, payment_days::text, evidence from salary_slips where tenant_id = $1 and id = $2`,
      [fixture.a.tenantId, slipId],
    )
    expect(slipV3?.gross_pay).toBe('300.000')
    expect(slipV3?.net_pay).toBe('300.000')
    expect(Number(slipV3?.payment_days)).toBe(30)
    expect(asRecord(normalizeJson(slipV3?.evidence)).confirmations).toEqual([])

    // v3 -> v4: empty confirmations with unchanged facts reports changed: false
    const v4Res = await reviewRun(
      makeReq(`https://example.test/api/payroll-runs/${runId}/review`, 'POST', {
        body: { reviewVersion: 3, confirmations: [] },
        key: randomUUID(),
      }),
      params(runId),
    )
    expectPrivateNoStore(v4Res)
    const v4Body = await readJson(v4Res)
    expect(v4Res.status).toBe(200)
    expect(v4Body.record).toEqual({
      id: runId,
      reviewVersion: 4,
      slipChanges: [{ slipId, changed: false }],
    })
  })

  it('rounds D1 absence deduction at 3 KWD decimals on a 31-day month (300.000 / 31 = 9.677)', async () => {
    const period: Period = { payrollYear: 2026, payrollMonth: 5 }
    const emp = await seedEmployee(fixture.a, { baseSalary: '300.000' })
    await seedOccurrence(fixture.a, emp.userId, fixture.a.branchId, '2026-05-10', '2026-05-01T00:00:00Z')

    const created = await createSalonSlipViaApi(fixture.a, emp.profileId, period)
    asOwner(fixture.a)
    const detail = await readRunDetail(fixture.a, created.payrollRunId)
    const evidence = asRecord((detail.record.salarySlips as JsonRecord[])[0].evidence)
    const factId = (evidence.confirmableAbsenceIds as string[])[0]
    const fact = (evidence.facts as JsonRecord[]).find((f) => f.id === factId)
    if (!fact) throw new Error('Expected confirmable fact')

    const res = await reviewRun(
      makeReq(`https://example.test/api/payroll-runs/${created.payrollRunId}/review`, 'POST', {
        body: { reviewVersion: 1, confirmations: [{ slipId: created.slipId, factId, revision: String(fact.revision) }] },
        key: randomUUID(),
      }),
      params(created.payrollRunId),
    )
    expectPrivateNoStore(res)
    expect(res.status).toBe(200)

    const [slip] = await q<{ gross_pay: string; net_pay: string; payment_days: string; evidence: unknown }>(
      fixture.a,
      `select gross_pay::text, net_pay::text, payment_days::text, evidence from salary_slips where tenant_id = $1 and id = $2`,
      [fixture.a.tenantId, created.slipId],
    )
    expect(slip?.gross_pay).toBe('290.323')
    expect(slip?.net_pay).toBe('290.323')
    expect(Number(slip?.payment_days)).toBe(30)
    expect(asRecord(normalizeJson(slip?.evidence)).absenceReduction).toBe('9.677')
  })

  it('rounds D1 absence deduction half-away-from-zero at 3 KWD decimals (300.015 / 30 = 10.0005 -> 10.001)', async () => {
    const period: Period = { payrollYear: 2026, payrollMonth: 11 }
    const emp = await seedEmployee(fixture.a, { baseSalary: '300.015' })
    await seedOccurrence(fixture.a, emp.userId, fixture.a.branchId, '2026-11-10', '2026-11-01T00:00:00Z')

    const created = await createSalonSlipViaApi(fixture.a, emp.profileId, period)
    asOwner(fixture.a)
    const detail = await readRunDetail(fixture.a, created.payrollRunId)
    const evidence = asRecord((detail.record.salarySlips as JsonRecord[])[0].evidence)
    const factId = (evidence.confirmableAbsenceIds as string[])[0]
    const fact = (evidence.facts as JsonRecord[]).find((f) => f.id === factId)
    if (!fact) throw new Error('Expected confirmable fact')

    const res = await reviewRun(
      makeReq(`https://example.test/api/payroll-runs/${created.payrollRunId}/review`, 'POST', {
        body: { reviewVersion: 1, confirmations: [{ slipId: created.slipId, factId, revision: String(fact.revision) }] },
        key: randomUUID(),
      }),
      params(created.payrollRunId),
    )
    expectPrivateNoStore(res)
    expect(res.status).toBe(200)

    const [slip] = await q<{ gross_pay: string; net_pay: string; payment_days: string; evidence: unknown }>(
      fixture.a,
      `select gross_pay::text, net_pay::text, payment_days::text, evidence from salary_slips where tenant_id = $1 and id = $2`,
      [fixture.a.tenantId, created.slipId],
    )
    expect(slip?.gross_pay).toBe('290.014')
    expect(slip?.net_pay).toBe('290.014')
    expect(Number(slip?.payment_days)).toBe(29)
    expect(asRecord(normalizeJson(slip?.evidence)).absenceReduction).toBe('10.001')
  })

  it('routes confirmation strictly to the targeted slip in a 2-slip draft run and sorts slipChanges ascending', async () => {
    const period: Period = { payrollYear: 2026, payrollMonth: 9 }
    const dept = `g3-routing-${randomUUID().slice(0, 8)}`
    const emp1 = await seedEmployee(fixture.a, { department: dept, baseSalary: '300.000' })
    const emp2 = await seedEmployee(fixture.a, { department: dept, baseSalary: '300.000' })
    await seedOccurrence(fixture.a, emp2.userId, fixture.a.branchId, '2026-09-10', '2026-09-01T00:00:00Z')

    const created = await createSalonRunViaApi(fixture.a, { ...period, departments: [dept] })
    const slips = await q<{ id: string; user_id: string }>(
      fixture.a,
      `select id, user_id from salary_slips where tenant_id = $1 and payroll_run_id = $2 order by id`,
      [fixture.a.tenantId, created.id],
    )
    expect(slips).toHaveLength(2)
    const slip1 = slips.find((s) => s.user_id === emp1.userId)
    const slip2 = slips.find((s) => s.user_id === emp2.userId)
    if (!slip1 || !slip2) throw new Error('Expected slips for both employees')

    asOwner(fixture.a)
    const detail = await readRunDetail(fixture.a, created.id)
    const detailSlips = detail.record.salarySlips as JsonRecord[]
    const detailSlip1 = detailSlips.find((s) => s.id === slip1.id)
    const detailSlip2 = detailSlips.find((s) => s.id === slip2.id)
    if (!detailSlip1 || !detailSlip2) throw new Error('Expected run detail slips for both employees')
    expect(asRecord(detailSlip1.evidence).confirmableAbsenceIds).toEqual([])
    const ev2 = asRecord(detailSlip2.evidence)
    const factId = (ev2.confirmableAbsenceIds as string[])[0]
    const fact = (ev2.facts as JsonRecord[]).find((f) => f.id === factId)
    if (!fact) throw new Error('Expected confirmable absence fact for emp2')

    const res = await reviewRun(
      makeReq(`https://example.test/api/payroll-runs/${created.id}/review`, 'POST', {
        body: { reviewVersion: 1, confirmations: [{ slipId: slip2.id, factId, revision: String(fact.revision) }] },
        key: randomUUID(),
      }),
      params(created.id),
    )
    expectPrivateNoStore(res)
    const body = await readJson(res)
    expect(res.status).toBe(200)
    const expectedChanges = [
      { slipId: slip1.id, changed: false },
      { slipId: slip2.id, changed: true },
    ].sort((a, b) => (a.slipId < b.slipId ? -1 : 1))
    expect(body.record).toEqual({
      id: created.id,
      reviewVersion: 2,
      slipChanges: expectedChanges,
    })

    const afterSlips = await q<{ id: string; net_pay: string; payment_days: string }>(
      fixture.a,
      `select id, net_pay::text, payment_days::text from salary_slips where tenant_id = $1 and payroll_run_id = $2`,
      [fixture.a.tenantId, created.id],
    )
    const slip1After = afterSlips.find((s) => s.id === slip1.id)
    const slip2After = afterSlips.find((s) => s.id === slip2.id)
    expect(slip1After?.net_pay).toBe('300.000')
    expect(Number(slip1After?.payment_days)).toBe(30)
    expect(slip2After?.net_pay).toBe('290.000')
    expect(Number(slip2After?.payment_days)).toBe(29)
  })

  it('detects base_salary and advance mutations during empty review refresh and sorts slipChanges ascending', async () => {
    const period = allocatePeriod()
    const dept = `g3-mutate-${randomUUID().slice(0, 8)}`
    const emp1 = await seedEmployee(fixture.a, { department: dept, baseSalary: '300.000' })
    const emp2 = await seedEmployee(fixture.a, { department: dept, baseSalary: '300.000' })
    const created = await createSalonRunViaApi(fixture.a, { ...period, departments: [dept] })

    const slips = await q<{ id: string; user_id: string; evidence: unknown }>(
      fixture.a,
      `select id, user_id, evidence from salary_slips where tenant_id = $1 and payroll_run_id = $2 order by id`,
      [fixture.a.tenantId, created.id],
    )
    expect(slips).toHaveLength(2)
    const slip1 = slips.find((s) => s.user_id === emp1.userId)
    const slip2 = slips.find((s) => s.user_id === emp2.userId)
    if (!slip1 || !slip2) throw new Error('Expected slips for both employees')
    const digest1Before = asRecord(normalizeJson(slip1.evidence)).sourceDigest

    // Mutate emp1 base_salary only
    await q(
      fixture.a,
      `update employee_profiles set base_salary = '450.000' where tenant_id = $1 and id = $2`,
      [fixture.a.tenantId, emp1.profileId],
    )

    asOwner(fixture.a)
    const v2Res = await reviewRun(
      makeReq(`https://example.test/api/payroll-runs/${created.id}/review`, 'POST', {
        body: { reviewVersion: 1, confirmations: [] },
        key: randomUUID(),
      }),
      params(created.id),
    )
    expectPrivateNoStore(v2Res)
    const v2Body = await readJson(v2Res)
    expect(v2Res.status).toBe(200)
    const expectedV2Changes = [
      { slipId: slip1.id, changed: true },
      { slipId: slip2.id, changed: false },
    ].sort((a, b) => (a.slipId < b.slipId ? -1 : 1))
    expect(v2Body.record).toEqual({ id: created.id, reviewVersion: 2, slipChanges: expectedV2Changes })

    const [slip1After] = await q<{ gross_pay: string; evidence: unknown }>(
      fixture.a,
      `select gross_pay::text, evidence from salary_slips where tenant_id = $1 and id = $2`,
      [fixture.a.tenantId, slip1.id],
    )
    expect(slip1After?.gross_pay).toBe('450.000')
    expect(asRecord(normalizeJson(slip1After?.evidence)).sourceDigest).not.toBe(digest1Before)

    // Add disbursed advance for emp2
    await seedAdvance(fixture.a, emp2, { balanceAmount: '40.000', installment: '40.000' })
    const v3Res = await reviewRun(
      makeReq(`https://example.test/api/payroll-runs/${created.id}/review`, 'POST', {
        body: { reviewVersion: 2, confirmations: [] },
        key: randomUUID(),
      }),
      params(created.id),
    )
    expectPrivateNoStore(v3Res)
    const v3Body = await readJson(v3Res)
    expect(v3Res.status).toBe(200)
    const expectedV3Changes = [
      { slipId: slip1.id, changed: false },
      { slipId: slip2.id, changed: true },
    ].sort((a, b) => (a.slipId < b.slipId ? -1 : 1))
    expect(v3Body.record).toEqual({ id: created.id, reviewVersion: 3, slipChanges: expectedV3Changes })

    const [slip2After] = await q<{ advance_deduction: string; net_pay: string }>(
      fixture.a,
      `select advance_deduction::text, net_pay::text from salary_slips where tenant_id = $1 and id = $2`,
      [fixture.a.tenantId, slip2.id],
    )
    expect(slip2After).toEqual({ advance_deduction: '40.000', net_pay: '260.000' })
  })

  it('marks changed: true when salary_components.is_statutory flips without changing amounts or totals', async () => {
    const period = allocatePeriod()
    const struct = await seedStructureWithComponents(fixture.a, '300.000', { allowance: '25.000' })
    const allowanceId = struct.allowanceId
    if (!allowanceId) throw new Error('Expected allowance component')
    const emp = await seedEmployee(fixture.a, {
      baseSalary: '300.000',
      salaryStructureId: struct.structureId,
    })
    const created = await createSalonSlipViaApi(fixture.a, emp.profileId, period)

    const initialComp = await q<{ is_statutory: boolean; amount: string }>(
      fixture.a,
      `select is_statutory, amount::text from salary_slip_components where tenant_id = $1 and salary_slip_id = $2 and component_id = $3`,
      [fixture.a.tenantId, created.slipId, allowanceId],
    )
    expect(initialComp).toEqual([{ is_statutory: false, amount: '25.000' }])

    const toggled = await q<{ id: string }>(
      fixture.a,
      `update salary_components set is_statutory = true where tenant_id = $1 and id = $2 returning id`,
      [fixture.a.tenantId, allowanceId],
    )
    expect(toggled).toEqual([{ id: allowanceId }])

    asOwner(fixture.a)
    const res = await reviewRun(
      makeReq(`https://example.test/api/payroll-runs/${created.payrollRunId}/review`, 'POST', {
        body: { reviewVersion: 1, confirmations: [] },
        key: randomUUID(),
      }),
      params(created.payrollRunId),
    )
    expectPrivateNoStore(res)
    const body = await readJson(res)
    expect(res.status).toBe(200)
    expect(body.record).toEqual({
      id: created.payrollRunId,
      reviewVersion: 2,
      slipChanges: [{ slipId: created.slipId, changed: true }],
    })

    const updatedComp = await q<{ is_statutory: boolean; amount: string }>(
      fixture.a,
      `select is_statutory, amount::text from salary_slip_components where tenant_id = $1 and salary_slip_id = $2 and component_id = $3`,
      [fixture.a.tenantId, created.slipId, allowanceId],
    )
    expect(updatedComp).toEqual([{ is_statutory: true, amount: '25.000' }])
  })

  it('refuses review replay after actor revocation with 403 and zero receipt leak', async () => {
    const period = allocatePeriod()
    const actor = await fixture.a.linked(true)
    await setLinkedMembership(fixture.a, actor, 'hr_manager', true)
    const emp = await seedEmployee(fixture.a)
    const created = await createSalonSlipViaApi(fixture.a, emp.profileId, period)
    const key = randomUUID()

    asUser(fixture.a, actor.id, 'hr_manager', { accountId: actor.accountId })
    const firstRes = await reviewRun(
      makeReq(`https://example.test/api/payroll-runs/${created.payrollRunId}/review`, 'POST', {
        body: { reviewVersion: 1, confirmations: [] },
        key,
      }),
      params(created.payrollRunId),
    )
    expect(firstRes.status).toBe(200)

    await setLinkedMembership(fixture.a, actor, 'hr_manager', false)
    asUser(fixture.a, actor.id, 'hr_manager', { accountId: actor.accountId })
    const replayRes = await reviewRun(
      makeReq(`https://example.test/api/payroll-runs/${created.payrollRunId}/review`, 'POST', {
        body: { reviewVersion: 1, confirmations: [] },
        key,
      }),
      params(created.payrollRunId),
    )
    expectPrivateNoStore(replayRes)
    const replay = await readJson(replayRes)
    expect(replayRes.status).toBe(403)
    expect(replay.text).not.toContain(created.payrollRunId)
    expect('slipChanges' in replay.record).toBe(false)
  })

  it('refuses stale reviewVersion, unknown slipId, duplicate pair, unknown factId, stale revision, removed fact, and leave fact', async () => {
    const period: Period = { payrollYear: 2026, payrollMonth: 6 }
    const otherPeriod = allocatePeriod()
    const emp = await seedEmployee(fixture.a, { baseSalary: '300.000' })
    const otherEmp = await seedEmployee(fixture.a)
    const occId = await seedOccurrence(fixture.a, emp.userId, fixture.a.branchId, '2026-06-10', '2026-06-01T00:00:00Z')
    const leave = await seedApprovedLeave(fixture.a, emp.userId, fixture.a.branchId, '2026-06-12', 2026)

    const created = await createSalonSlipViaApi(fixture.a, emp.profileId, period)
    const otherCreated = await createSalonSlipViaApi(fixture.a, otherEmp.profileId, otherPeriod)
    const runId = created.payrollRunId
    const slipId = created.slipId

    asOwner(fixture.a)
    const detail = await readRunDetail(fixture.a, runId)
    const ev = asRecord((detail.record.salarySlips as JsonRecord[])[0].evidence)
    const absenceFactId = (ev.confirmableAbsenceIds as string[])[0]
    const facts = ev.facts as JsonRecord[]
    const absenceFact = facts.find((f) => f.id === absenceFactId)
    const leaveFact = facts.find((f) => f.id === leave.factId)
    if (!absenceFact || !leaveFact) throw new Error('Expected absence and leave facts')
    const absenceRev = String(absenceFact.revision)
    const leaveRev = String(leaveFact.revision)

    const cases: Array<{ label: string; body: JsonRecord; status: number; code: string }> = [
      {
        label: 'stale reviewVersion',
        body: { reviewVersion: 99, confirmations: [] },
        status: 409,
        code: 'PAYROLL_REVIEW_VERSION_MISMATCH',
      },
      {
        label: 'unknown slipId from another run',
        body: { reviewVersion: 1, confirmations: [{ slipId: otherCreated.slipId, factId: absenceFactId, revision: absenceRev }] },
        status: 400,
        code: 'UNKNOWN_CONFIRMATION_SLIP',
      },
      {
        label: 'duplicate (slipId, factId)',
        body: {
          reviewVersion: 1,
          confirmations: [
            { slipId, factId: absenceFactId, revision: absenceRev },
            { slipId, factId: absenceFactId, revision: absenceRev },
          ],
        },
        status: 400,
        code: 'DUPLICATE_CONFIRMATION',
      },
      {
        label: 'unknown factId',
        body: { reviewVersion: 1, confirmations: [{ slipId, factId: `occurrence:${randomUUID()}`, revision: 'a'.repeat(64) }] },
        status: 400,
        code: 'INVALID_CONFIRMATION',
      },
      {
        label: 'stale revision on real fact',
        body: { reviewVersion: 1, confirmations: [{ slipId, factId: absenceFactId, revision: 'f'.repeat(64) }] },
        status: 409,
        code: 'CONFIRMATION_FACT_CHANGED',
      },
      {
        label: 'non-confirmable leave fact',
        body: { reviewVersion: 1, confirmations: [{ slipId, factId: leave.factId, revision: leaveRev }] },
        status: 409,
        code: 'CONFIRMATION_FACT_CHANGED',
      },
    ]

    for (const c of cases) {
      const res = await reviewRun(
        makeReq(`https://example.test/api/payroll-runs/${runId}/review`, 'POST', {
          body: c.body,
          key: randomUUID(),
        }),
        params(runId),
      )
      expectPrivateNoStore(res)
      const parsed = await readJson(res)
      expect({ label: c.label, status: res.status, code: parsed.record.code }).toEqual({
        label: c.label,
        status: c.status,
        code: c.code,
      })
    }

    // Extra body field rejected with 400 before key reservation
    const extraKey = randomUUID()
    const extraRes = await reviewRun(
      makeReq(`https://example.test/api/payroll-runs/${runId}/review`, 'POST', {
        body: { reviewVersion: 1, confirmations: [], netPay: '1.000' },
        key: extraKey,
      }),
      params(runId),
    )
    expectPrivateNoStore(extraRes)
    expect(extraRes.status).toBe(400)
    expect(await readKeysByKey(fixture.a, extraKey)).toEqual([])

    // Confirm at v1 -> v2, then cancel the occurrence so the confirmed fact disappears -> v2 -> v3 returns 409
    const confirmRes = await reviewRun(
      makeReq(`https://example.test/api/payroll-runs/${runId}/review`, 'POST', {
        body: { reviewVersion: 1, confirmations: [{ slipId, factId: absenceFactId, revision: absenceRev }] },
        key: randomUUID(),
      }),
      params(runId),
    )
    expect(confirmRes.status).toBe(200)

    await q(
      fixture.a,
      `update attendance_occurrences set cancelled_by = $3, cancelled_at = '2026-07-01T00:00:00Z' where tenant_id = $1 and id = $2`,
      [fixture.a.tenantId, occId, fixture.a.owner],
    )
    const removedRes = await reviewRun(
      makeReq(`https://example.test/api/payroll-runs/${runId}/review`, 'POST', {
        body: { reviewVersion: 2, confirmations: [{ slipId, factId: absenceFactId, revision: absenceRev }] },
        key: randomUUID(),
      }),
      params(runId),
    )
    expectPrivateNoStore(removedRes)
    const removedBody = await readJson(removedRes)
    expect(removedRes.status).toBe(409)
    expect(removedBody.record.code).toBe('CONFIRMATION_FACT_CHANGED')
  })

  it.each<{
    label: string
    mutate: (emp: Awaited<ReturnType<typeof seedLinkedEmployee>>, period: Period) => Promise<void>
  }>([
    {
      label: 'user deactivated',
      mutate: async (emp) => {
        await q(fixture.a, `update users set is_active = false where tenant_id = $1 and id = $2`, [
          fixture.a.tenantId,
          emp.userId,
        ])
      },
    },
    {
      label: 'employee terminated before period',
      mutate: async (emp, period) => {
        const beforeStart = `${period.payrollYear - 1}-12-01`
        await q(fixture.a, `update employee_profiles set termination_date = $3 where tenant_id = $1 and id = $2`, [
          fixture.a.tenantId,
          emp.profileId,
          beforeStart,
        ])
      },
    },
    {
      label: 'linked membership revoked',
      mutate: async (emp) => {
        await setLinkedMembership(fixture.a, emp, 'cashier', false)
      },
    },
    {
      label: 'salary_frequency changed from monthly',
      mutate: async (emp) => {
        await q(fixture.a, `update employee_profiles set salary_frequency = 'weekly' where tenant_id = $1 and id = $2`, [
          fixture.a.tenantId,
          emp.profileId,
        ])
      },
    },
  ])('rolls back with 409 PAYROLL_ROSTER_CHANGED when $label', async ({ mutate }) => {
    const period = allocatePeriod()
    const emp = await seedLinkedEmployee(fixture.a)
    const created = await createSalonSlipViaApi(fixture.a, emp.profileId, period)
    await mutate(emp, period)

    const before = await snapshot(fixture.a)
    jest.mocked(broadcastChange).mockClear()
    asOwner(fixture.a)
    const res = await reviewRun(
      makeReq(`https://example.test/api/payroll-runs/${created.payrollRunId}/review`, 'POST', {
        body: { reviewVersion: 1, confirmations: [] },
        key: randomUUID(),
      }),
      params(created.payrollRunId),
    )
    expectPrivateNoStore(res)
    const { record } = await readJson(res)
    expect(res.status).toBe(409)
    expect(record.code).toBe('PAYROLL_ROSTER_CHANGED')
    expect(await snapshot(fixture.a)).toEqual(before)
    expect(jest.mocked(broadcastChange)).not.toHaveBeenCalled()
  })

  it('refuses non-draft run, legacy salon run, retail tenant, foreign tenant run, viewer-only, and scoped HR', async () => {
    const period = allocatePeriod()
    const emp = await seedEmployee(fixture.a)
    const created = await createSalonSlipViaApi(fixture.a, emp.profileId, period)
    const foreignEmp = await seedEmployee(fixture.b)
    const foreignCreated = await createSalonSlipViaApi(fixture.b, foreignEmp.profileId, allocatePeriod())

    // Viewer-only (company manager) -> 403
    const viewer = await fixture.a.person('manager', 'company')
    asUser(fixture.a, viewer, 'manager')
    const viewerRes = await reviewRun(
      makeReq(`https://example.test/api/payroll-runs/${created.payrollRunId}/review`, 'POST', {
        body: { reviewVersion: 1, confirmations: [] },
        key: randomUUID(),
      }),
      params(created.payrollRunId),
    )
    expectPrivateNoStore(viewerRes)
    expect(viewerRes.status).toBe(403)

    // Scoped HR -> 403
    const scopedHr = await fixture.a.person('hr_manager', fixture.a.branchId)
    asUser(fixture.a, scopedHr, 'hr_manager')
    const scopedRes = await reviewRun(
      makeReq(`https://example.test/api/payroll-runs/${created.payrollRunId}/review`, 'POST', {
        body: { reviewVersion: 1, confirmations: [] },
        key: randomUUID(),
      }),
      params(created.payrollRunId),
    )
    expectPrivateNoStore(scopedRes)
    expect(scopedRes.status).toBe(403)

    // Foreign tenant run -> 404
    asOwner(fixture.a)
    const foreignRes = await reviewRun(
      makeReq(`https://example.test/api/payroll-runs/${foreignCreated.payrollRunId}/review`, 'POST', {
        body: { reviewVersion: 1, confirmations: [] },
        key: randomUUID(),
      }),
      params(foreignCreated.payrollRunId),
    )
    expectPrivateNoStore(foreignRes)
    expect(foreignRes.status).toBe(404)

    // Completed (non-draft) run -> 409 PAYROLL_RUN_NOT_DRAFT
    const completedRunId = randomUUID()
    await q(
      fixture.a,
      `insert into payroll_runs (id, tenant_id, run_no, payroll_year, payroll_month, status, review_version, created_by)
       values ($1, $2, $3, 2019, 1, 'completed', 1, $4)`,
      [completedRunId, fixture.a.tenantId, `PR-COMP-${completedRunId.slice(0, 6)}`, fixture.a.owner],
    )
    const completedRes = await reviewRun(
      makeReq(`https://example.test/api/payroll-runs/${completedRunId}/review`, 'POST', {
        body: { reviewVersion: 1, confirmations: [] },
        key: randomUUID(),
      }),
      params(completedRunId),
    )
    expectPrivateNoStore(completedRes)
    expect(completedRes.status).toBe(409)
    expect((await readJson(completedRes)).record.code).toBe('PAYROLL_RUN_NOT_DRAFT')

    // Legacy salon run (review_version IS NULL) -> 409 SALON_PAYROLL_WORKFLOW_REQUIRED
    const legacyRunId = randomUUID()
    await q(
      fixture.a,
      `insert into payroll_runs (id, tenant_id, run_no, payroll_year, payroll_month, status, review_version, created_by)
       values ($1, $2, $3, 2019, 2, 'draft', null, $4)`,
      [legacyRunId, fixture.a.tenantId, `PR-LEG-${legacyRunId.slice(0, 6)}`, fixture.a.owner],
    )
    const legacyRes = await reviewRun(
      makeReq(`https://example.test/api/payroll-runs/${legacyRunId}/review`, 'POST', {
        body: { reviewVersion: 1, confirmations: [] },
        key: randomUUID(),
      }),
      params(legacyRunId),
    )
    expectPrivateNoStore(legacyRes)
    expect(legacyRes.status).toBe(409)
    expect((await readJson(legacyRes)).record.code).toBe('SALON_PAYROLL_WORKFLOW_REQUIRED')

    // Retail tenant -> 403
    let switched = false
    try {
      const updated = await q<{ id: string }>(
        fixture.b,
        `update tenants set business_type = 'retail' where id = $1 and business_type = 'salon' returning id`,
        [fixture.b.tenantId],
      )
      switched = updated.length === 1
      expect(switched).toBe(true)
      asUser(fixture.b, fixture.b.owner, 'owner', { businessType: 'retail' })
      const retailRes = await reviewRun(
        makeReq(`https://example.test/api/payroll-runs/${foreignCreated.payrollRunId}/review`, 'POST', {
          body: { reviewVersion: 1, confirmations: [] },
          key: randomUUID(),
        }),
        params(foreignCreated.payrollRunId),
      )
      expectPrivateNoStore(retailRes)
      expect(retailRes.status).toBe(403)
    } finally {
      if (switched) {
        await q(
          fixture.b,
          `update tenants set business_type = 'salon' where id = $1 and business_type = 'retail'`,
          [fixture.b.tenantId],
        )
      }
    }
  })

  it('sorts slipChanges strictly ascending by slipId across a 4-slip draft run', async () => {
    const period = allocatePeriod()
    const { mm, endDate } = monthBounds(period)
    const calendarDays = Number(endDate.slice(8, 10))
    const dept = `g3-order-${randomUUID().slice(0, 8)}`
    const emp1 = await seedEmployee(fixture.a, { department: dept, baseSalary: '300.000' })
    const emp2 = await seedEmployee(fixture.a, { department: dept, baseSalary: '300.000' })
    const emp3 = await seedEmployee(fixture.a, { department: dept, baseSalary: '300.000' })
    const emp4 = await seedEmployee(fixture.a, { department: dept, baseSalary: '300.000' })
    expect([emp1, emp2, emp3, emp4]).toHaveLength(4)

    await seedOccurrence(
      fixture.a,
      emp3.userId,
      fixture.a.branchId,
      `${period.payrollYear}-${mm}-10`,
      `${period.payrollYear}-${mm}-01T00:00:00Z`,
    )

    const created = await createSalonRunViaApi(fixture.a, { ...period, departments: [dept] })
    const slips = await q<{ id: string; user_id: string }>(
      fixture.a,
      `select id, user_id from salary_slips where tenant_id = $1 and payroll_run_id = $2 order by id`,
      [fixture.a.tenantId, created.id],
    )
    expect(slips).toHaveLength(4)
    const targetSlip = slips.find((s) => s.user_id === emp3.userId)
    if (!targetSlip) throw new Error('Expected slip for targeted employee')

    asOwner(fixture.a)
    const detail = await readRunDetail(fixture.a, created.id)
    const detailSlips = detail.record.salarySlips as JsonRecord[]
    const targetDetail = detailSlips.find((s) => s.id === targetSlip.id)
    if (!targetDetail) throw new Error('Expected detail slip for targeted employee')
    const ev = asRecord(targetDetail.evidence)
    const factId = (ev.confirmableAbsenceIds as string[])[0]
    const fact = (ev.facts as JsonRecord[]).find((f) => f.id === factId)
    if (!fact) throw new Error('Expected confirmable absence fact for targeted employee')

    const res = await reviewRun(
      makeReq(`https://example.test/api/payroll-runs/${created.id}/review`, 'POST', {
        body: {
          reviewVersion: 1,
          confirmations: [{ slipId: targetSlip.id, factId, revision: String(fact.revision) }],
        },
        key: randomUUID(),
      }),
      params(created.id),
    )
    expectPrivateNoStore(res)
    const body = await readJson(res)
    expect(res.status).toBe(200)
    expect(body.record.id).toBe(created.id)
    expect(body.record.reviewVersion).toBe(2)

    const changes = body.record.slipChanges as Array<{ slipId: string; changed: boolean }>
    expect(changes).toHaveLength(4)
    for (let i = 1; i < changes.length; i += 1) {
      expect(changes[i - 1].slipId < changes[i].slipId).toBe(true)
    }
    const expectedChanges = slips
      .map((s) => ({ slipId: s.id, changed: s.id === targetSlip.id }))
      .sort((a, b) => (a.slipId < b.slipId ? -1 : a.slipId > b.slipId ? 1 : 0))
    expect(changes).toEqual(expectedChanges)

    const afterSlips = await q<{ id: string; payment_days: string }>(
      fixture.a,
      `select id, payment_days::text from salary_slips where tenant_id = $1 and payroll_run_id = $2`,
      [fixture.a.tenantId, created.id],
    )
    expect(afterSlips).toHaveLength(4)
    for (const row of afterSlips) {
      expect(Number(row.payment_days)).toBe(row.id === targetSlip.id ? calendarDays - 1 : calendarDays)
    }
  })

  it('syncs renamed employeeName into salary_slips.employee_name and evidence.employee with changed: true', async () => {
    const period = allocatePeriod()
    const emp = await seedEmployee(fixture.a, { baseSalary: '300.000' })
    const created = await createSalonSlipViaApi(fixture.a, emp.profileId, period)

    const renamed = await q<{ id: string }>(
      fixture.a,
      `update users set full_name = 'Renamed Stylist' where tenant_id = $1 and id = $2 returning id`,
      [fixture.a.tenantId, emp.userId],
    )
    expect(renamed).toEqual([{ id: emp.userId }])

    asOwner(fixture.a)
    const res = await reviewRun(
      makeReq(`https://example.test/api/payroll-runs/${created.payrollRunId}/review`, 'POST', {
        body: { reviewVersion: 1, confirmations: [] },
        key: randomUUID(),
      }),
      params(created.payrollRunId),
    )
    expectPrivateNoStore(res)
    const body = await readJson(res)
    expect(res.status).toBe(200)
    expect(body.record).toEqual({
      id: created.payrollRunId,
      reviewVersion: 2,
      slipChanges: [{ slipId: created.slipId, changed: true }],
    })

    const [slip] = await q<{ employee_name: string; evidence: unknown }>(
      fixture.a,
      `select employee_name, evidence from salary_slips where tenant_id = $1 and id = $2`,
      [fixture.a.tenantId, created.slipId],
    )
    expect(slip?.employee_name).toBe('Renamed Stylist')
    expect(asRecord(normalizeJson(slip?.evidence)).employee).toBe('Renamed Stylist')
  })

  it('normalizes uppercase UUID runId and confirmation slipId on review and replays canonical lowercase receipt', async () => {
    const period = allocatePeriod()
    const { mm } = monthBounds(period)
    const emp = await seedEmployee(fixture.a, { baseSalary: '300.000' })
    await seedOccurrence(
      fixture.a,
      emp.userId,
      fixture.a.branchId,
      `${period.payrollYear}-${mm}-10`,
      `${period.payrollYear}-${mm}-01T00:00:00Z`,
    )

    const created = await createSalonSlipViaApi(fixture.a, emp.profileId, period)
    const runId = created.payrollRunId
    const slipId = created.slipId
    const upperRunId = runId.toUpperCase()
    const upperSlipId = slipId.toUpperCase()

    asOwner(fixture.a)
    const detail = await readRunDetail(fixture.a, runId)
    const ev = asRecord((detail.record.salarySlips as JsonRecord[])[0].evidence)
    const factId = (ev.confirmableAbsenceIds as string[])[0]
    const fact = (ev.facts as JsonRecord[]).find((f) => f.id === factId)
    if (!fact) throw new Error('Expected confirmable absence fact')
    const revision = String(fact.revision)

    const key = randomUUID()
    const expectedReceipt = {
      id: runId,
      reviewVersion: 2,
      slipChanges: [{ slipId, changed: true }],
    }

    jest.mocked(broadcastChange).mockClear()
    const firstRes = await reviewRun(
      makeReq(`https://example.test/api/payroll-runs/${upperRunId}/review`, 'POST', {
        body: { reviewVersion: 1, confirmations: [{ slipId: upperSlipId, factId, revision }] },
        key,
      }),
      params(upperRunId),
    )
    expectPrivateNoStore(firstRes)
    const firstBody = await readJson(firstRes)
    expect(firstRes.status).toBe(200)
    expect(firstBody.record).toEqual(expectedReceipt)
    expect(jest.mocked(broadcastChange)).toHaveBeenCalledTimes(1)

    const replayRes = await reviewRun(
      makeReq(`https://example.test/api/payroll-runs/${upperRunId}/review`, 'POST', {
        body: { reviewVersion: 1, confirmations: [{ slipId: upperSlipId, factId, revision }] },
        key,
      }),
      params(upperRunId),
    )
    expectPrivateNoStore(replayRes)
    expect(replayRes.headers.get('Idempotent-Replay')).toBe('true')
    const replayBody = await readJson(replayRes)
    expect(replayRes.status).toBe(200)
    expect(replayBody.record).toEqual(expectedReceipt)
    expect(jest.mocked(broadcastChange)).toHaveBeenCalledTimes(1)

    const reviewLogs = (await readActivityForEntity(fixture.a, runId)).filter(
      (l) => asRecord(normalizeJson(l.metadata)).operation === 'payroll.review',
    )
    expect(reviewLogs).toHaveLength(1)
  })
})

// ============================================================================
// Group 4: Protected HR reads & evidence redaction
// ============================================================================
describe('Group 4: Protected HR reads, evidence redaction, access refusals and tenant isolation', () => {
  it('exposes full evidence to processor and redacts actionable keys for viewPayroll-only manager across all 3 endpoints', async () => {
    const period: Period = { payrollYear: 2026, payrollMonth: 7 }
    const emp = await seedEmployee(fixture.a, { baseSalary: '300.000' })
    await seedOccurrence(fixture.a, emp.userId, fixture.a.branchId, '2026-07-10', '2026-07-01T00:00:00Z')
    const created = await createSalonSlipViaApi(fixture.a, emp.profileId, period)

    // Processor (owner) receives full evidence
    asOwner(fixture.a)
    const procRun = await readRunDetail(fixture.a, created.payrollRunId)
    expect(procRun.res.status).toBe(200)
    const procEv = asRecord((procRun.record.salarySlips as JsonRecord[])[0].evidence)
    for (const k of REDACTED_KEYS) expect(k in procEv).toBe(true)

    // Viewer (company manager: viewPayroll without processPayroll)
    const viewer = await fixture.a.person('manager', 'company')
    asUser(fixture.a, viewer, 'manager')

    const vRun = await readRunDetail(fixture.a, created.payrollRunId)
    expect(vRun.res.status).toBe(200)
    const vRunEv = asRecord((vRun.record.salarySlips as JsonRecord[])[0].evidence)
    expect(typeof vRunEv.sourceDigest).toBe('string')
    expect(Array.isArray(vRunEv.lines)).toBe(true)
    expect(Array.isArray(vRunEv.advances)).toBe(true)
    for (const k of REDACTED_KEYS) expect(k in vRunEv).toBe(false)

    const vSlipRes = await getSlip(
      makeReq(`https://example.test/api/salary-slips/${created.slipId}`, 'GET'),
      params(created.slipId),
    )
    expectPrivateNoStore(vSlipRes)
    expect(vSlipRes.status).toBe(200)
    const vSlipEv = asRecord((await readJson(vSlipRes)).record.evidence)
    expect(typeof vSlipEv.sourceDigest).toBe('string')
    for (const k of REDACTED_KEYS) expect(k in vSlipEv).toBe(false)

    const vListRes = await listSlips(
      makeReq(`https://example.test/api/salary-slips?payrollRunId=${created.payrollRunId}`, 'GET'),
    )
    expectPrivateNoStore(vListRes)
    expect(vListRes.status).toBe(200)
    const vListRows = (await readJson(vListRes)).record.data as JsonRecord[]
    expect(vListRows).toHaveLength(1)
    const vListEv = asRecord(vListRows[0].evidence)
    expect(typeof vListEv.sourceDigest).toBe('string')
    for (const k of REDACTED_KEYS) expect(k in vListEv).toBe(false)
  })

  it('strips bank, tax, and PII fields from employeeProfile on salon GET /api/salary-slips/[id]', async () => {
    const emp = await seedEmployee(fixture.a, { baseSalary: '300.000' })
    const updated = await q<{ id: string }>(
      fixture.a,
      `update employee_profiles
       set bank_name = 'National Bank',
           bank_account_number = 'KW81CBKU0000000000001234560101',
           tax_id = 'TAX-99999',
           social_security_id = 'SS-88888',
           address = 'Block 1, Street 2, Kuwait City',
           date_of_birth = '1990-05-15',
           emergency_contact_name = 'Jane Doe',
           notes = 'Confidential HR note'
       where tenant_id = $1 and id = $2
       returning id`,
      [fixture.a.tenantId, emp.profileId],
    )
    expect(updated).toEqual([{ id: emp.profileId }])

    const created = await createSalonSlipViaApi(fixture.a, emp.profileId, allocatePeriod())
    asOwner(fixture.a)
    const res = await getSlip(
      makeReq(`https://example.test/api/salary-slips/${created.slipId}`, 'GET'),
      params(created.slipId),
    )
    expectPrivateNoStore(res)
    expect(res.status).toBe(200)
    const parsed = await readJson(res)
    const employeeProfile = asRecord(parsed.record.employeeProfile)
    expect(sortedKeys(employeeProfile)).toEqual([
      'department',
      'designation',
      'employeeCode',
      'employmentType',
      'id',
      'user',
      'userId',
    ])
    for (const key of [
      'bankName',
      'bankAccountNumber',
      'taxId',
      'socialSecurityId',
      'address',
      'baseSalary',
      'dateOfBirth',
      'emergencyContactName',
      'notes',
    ]) {
      expect(key in employeeProfile).toBe(false)
    }
    expect(parsed.text).not.toContain('National Bank')
    expect(parsed.text).not.toContain('KW81CBKU0000000000001234560101')
    expect(parsed.text).not.toContain('TAX-99999')
    expect(parsed.text).not.toContain('SS-88888')
    expect(parsed.text).not.toContain('Block 1, Street 2, Kuwait City')
    expect(parsed.text).not.toContain('Confidential HR note')
    expect(parsed.text).not.toContain('1990-05-15')
    expect(parsed.text).not.toContain('Jane Doe')
  })

  it('refuses scoped HR, revoked viewPayroll, revoked linked membership, and inactive tenant with 403 private,no-store', async () => {
    const period = allocatePeriod()
    const emp = await seedEmployee(fixture.a)
    const created = await createSalonSlipViaApi(fixture.a, emp.profileId, period)

    const callAllReads = async () => {
      const r1 = await listRuns(makeReq('https://example.test/api/payroll-runs', 'GET'))
      const r2 = await getRun(
        makeReq(`https://example.test/api/payroll-runs/${created.payrollRunId}`, 'GET'),
        params(created.payrollRunId),
      )
      const r3 = await listSlips(makeReq('https://example.test/api/salary-slips', 'GET'))
      const r4 = await getSlip(
        makeReq(`https://example.test/api/salary-slips/${created.slipId}`, 'GET'),
        params(created.slipId),
      )
      return [r1, r2, r3, r4]
    }

    // Scoped HR
    const scopedHr = await fixture.a.person('hr_manager', fixture.a.branchId)
    asUser(fixture.a, scopedHr, 'hr_manager')
    for (const res of await callAllReads()) {
      expectPrivateNoStore(res)
      expect(res.status).toBe(403)
    }

    // Revoked viewPayroll (stale session hr_manager downgraded to cashier in DB)
    const downgraded = await fixture.a.person('hr_manager', 'company')
    await q(fixture.a, `update users set role = 'cashier' where tenant_id = $1 and id = $2`, [
      fixture.a.tenantId,
      downgraded,
    ])
    asUser(fixture.a, downgraded, 'hr_manager')
    for (const res of await callAllReads()) {
      expectPrivateNoStore(res)
      expect(res.status).toBe(403)
    }

    // Revoked linked membership
    const linkedViewer = await fixture.a.linked(true)
    await setLinkedMembership(fixture.a, linkedViewer, 'manager', false)
    asUser(fixture.a, linkedViewer.id, 'manager', { accountId: linkedViewer.accountId })
    for (const res of await callAllReads()) {
      expectPrivateNoStore(res)
      expect(res.status).toBe(403)
    }

    // Inactive salon tenant
    let suspended = false
    try {
      const updated = await q<{ id: string }>(
        fixture.a,
        `update tenants set status = 'suspended' where id = $1 and status = 'active' returning id`,
        [fixture.a.tenantId],
      )
      suspended = updated.length === 1
      expect(suspended).toBe(true)
      asOwner(fixture.a)
      for (const res of await callAllReads()) {
        expectPrivateNoStore(res)
        expect(res.status).toBe(403)
      }
    } finally {
      if (suspended) {
        await q(fixture.a, `update tenants set status = 'active' where id = $1`, [fixture.a.tenantId])
      }
    }
  })

  it('hides foreign tenant payroll run and salary slip with 404 private,no-store', async () => {
    const foreignEmp = await seedEmployee(fixture.b)
    const foreignCreated = await createSalonSlipViaApi(fixture.b, foreignEmp.profileId, allocatePeriod())

    asOwner(fixture.a)
    const runRes = await getRun(
      makeReq(`https://example.test/api/payroll-runs/${foreignCreated.payrollRunId}`, 'GET'),
      params(foreignCreated.payrollRunId),
    )
    expectPrivateNoStore(runRes)
    expect(runRes.status).toBe(404)

    const slipRes = await getSlip(
      makeReq(`https://example.test/api/salary-slips/${foreignCreated.slipId}`, 'GET'),
      params(foreignCreated.slipId),
    )
    expectPrivateNoStore(slipRes)
    expect(slipRes.status).toBe(404)
  })

  it('returns only minimal active monthly tenant profiles from GET /api/salary-slips/options and enforces processor, company-scope, and salon access', async () => {
    const empActive = await seedEmployee(fixture.a, {
      employmentStatus: 'active',
      salaryFrequency: 'monthly',
    })
    const empSuspended = await seedEmployee(fixture.a, {
      employmentStatus: 'suspended',
      salaryFrequency: 'monthly',
    })
    const empWeekly = await seedEmployee(fixture.a, {
      employmentStatus: 'active',
      salaryFrequency: 'weekly',
    })
    const foreignEmp = await seedEmployee(fixture.b, {
      employmentStatus: 'active',
      salaryFrequency: 'monthly',
    })

    // Owner (tenant A) -> 200 with minimal columns only
    asOwner(fixture.a)
    const ownerRes = await getSlipOptions()
    expectPrivateNoStore(ownerRes)
    expect(ownerRes.status).toBe(200)
    const ownerData: unknown = await ownerRes.json()
    expect(Array.isArray(ownerData)).toBe(true)
    const ownerRows = ownerData as JsonRecord[]
    const ownerIds = ownerRows.map((row) => String(row.id))
    expect(ownerIds).toContain(empActive.profileId)
    expect(ownerIds).not.toContain(empSuspended.profileId)
    expect(ownerIds).not.toContain(empWeekly.profileId)
    expect(ownerIds).not.toContain(foreignEmp.profileId)
    for (const row of ownerRows) {
      expect(sortedKeys(row)).toEqual([
        'department',
        'employmentStatus',
        'employmentType',
        'fullName',
        'id',
        'salaryFrequency',
      ])
    }

    // Company hr_manager (has processPayroll) -> 200
    const hr = await fixture.a.person('hr_manager', 'company')
    asUser(fixture.a, hr, 'hr_manager')
    const hrRes = await getSlipOptions()
    expectPrivateNoStore(hrRes)
    expect(hrRes.status).toBe(200)
    const hrData: unknown = await hrRes.json()
    expect(Array.isArray(hrData)).toBe(true)
    expect((hrData as JsonRecord[]).map((row) => String(row.id))).toContain(empActive.profileId)

    // Company manager (viewPayroll without processPayroll) -> 403
    const viewer = await fixture.a.person('manager', 'company')
    asUser(fixture.a, viewer, 'manager')
    const viewerRes = await getSlipOptions()
    expectPrivateNoStore(viewerRes)
    expect(viewerRes.status).toBe(403)

    // Scoped hr_manager -> 403
    const scopedHr = await fixture.a.person('hr_manager', fixture.a.branchId)
    asUser(fixture.a, scopedHr, 'hr_manager')
    const scopedRes = await getSlipOptions()
    expectPrivateNoStore(scopedRes)
    expect(scopedRes.status).toBe(403)

    // Retail tenant owner -> 403 (restore business_type in finally)
    let switched = false
    try {
      const updated = await q<{ id: string }>(
        fixture.b,
        `update tenants set business_type = 'retail' where id = $1 and business_type = 'salon' returning id`,
        [fixture.b.tenantId],
      )
      switched = updated.length === 1
      expect(switched).toBe(true)
      asUser(fixture.b, fixture.b.owner, 'owner', { businessType: 'retail' })
      const retailRes = await getSlipOptions()
      expectPrivateNoStore(retailRes)
      expect(retailRes.status).toBe(403)
    } finally {
      if (switched) {
        await q(
          fixture.b,
          `update tenants set business_type = 'salon' where id = $1 and business_type = 'retail'`,
          [fixture.b.tenantId],
        )
      }
    }
  })
})

// ============================================================================
// Group 5: Slice 1 P2-1 legacy workflow guards & own-slip privacy
// ============================================================================
describe('Group 5: Legacy workflow guards and own-slip evidence omission', () => {
  it('refuses PUT directly with 409 SALON_PAYROLL_WORKFLOW_REQUIRED and refuses implemented salon endpoints without Idempotency-Key with 400 leaving DB untouched', async () => {
    const period = allocatePeriod()
    const emp = await seedEmployee(fixture.a)
    const created = await createSalonSlipViaApi(fixture.a, emp.profileId, period)
    const runId = created.payrollRunId
    const slipId = created.slipId
    const before = await snapshot(fixture.a)

    asOwner(fixture.a)
    const updateRes = await updateSlip(
      makeReq(`https://example.test/api/salary-slips/${slipId}`, 'PUT', {
        body: { paymentDays: 20 },
      }),
      params(slipId),
    )
    if (!updateRes) throw new Error('Expected legacy workflow guard response')
    expectPrivateNoStore(updateRes)
    const updateParsed = await readJson(updateRes)
    expect(updateRes.status).toBe(409)
    expect(updateParsed.record.code).toBe('SALON_PAYROLL_WORKFLOW_REQUIRED')

    const rawResponses = [
      await processRun(
        makeReq(`https://example.test/api/payroll-runs/${runId}/process`, 'POST', {
          body: { reviewVersion: 1 },
        }),
        params(runId),
      ),
      await cancelRun(
        makeReq(`https://example.test/api/payroll-runs/${runId}/cancel`, 'POST', {
          body: { reviewVersion: 1, cancellationReason: 'test' },
        }),
        params(runId),
      ),
      await submitSlip(
        makeReq(`https://example.test/api/salary-slips/${slipId}/submit`, 'POST', {
          body: { reviewVersion: 1 },
        }),
        params(slipId),
      ),
      await cancelSlip(
        makeReq(`https://example.test/api/salary-slips/${slipId}/cancel`, 'POST', {
          body: { reviewVersion: 1, cancellationReason: 'test' },
        }),
        params(slipId),
      ),
    ]
    const responses: Response[] = rawResponses.map((res) => {
      if (!res) throw new Error('Expected salon endpoint response')
      return res
    })

    for (const res of responses) {
      expectPrivateNoStore(res)
      expect(res.status).toBe(400)
      const parsed = await readJson(res)
      expect(parsed.record.error).toBe('Idempotency-Key header is required')
    }

    const [runRow] = await q<{ status: string; review_version: number }>(
      fixture.a,
      `select status, review_version from payroll_runs where tenant_id = $1 and id = $2`,
      [fixture.a.tenantId, runId],
    )
    const [slipRow] = await q<{ status: string; payment_days: string }>(
      fixture.a,
      `select status, payment_days::text from salary_slips where tenant_id = $1 and id = $2`,
      [fixture.a.tenantId, slipId],
    )
    expect(runRow).toEqual({ status: 'draft', review_version: 1 })
    expect(slipRow?.status).toBe('draft')
    expect(Number(slipRow?.payment_days)).toBe(Number(monthBounds(period).endDate.slice(8, 10)))
    expect(await snapshot(fixture.a)).toEqual(before)
  })

  it('omits evidence from GET /api/my/salary-slips and GET /api/my/salary-slips/[id] for submitted salon slips', async () => {
    const period = allocatePeriod()
    const emp = await seedEmployee(fixture.a, { role: 'cashier', scope: fixture.a.branchId })
    const created = await createSalonSlipViaApi(fixture.a, emp.profileId, period)

    // Directly transition draft -> submitted (permitted by salary_slips_evidence_status_guard_trg since OLD.status = 'draft')
    const updated = await q<{ id: string }>(
      fixture.a,
      `update salary_slips
       set status = 'submitted', submitted_at = now(), submitted_by = $3
       where tenant_id = $1 and id = $2 and status = 'draft' and evidence is not null
       returning id`,
      [fixture.a.tenantId, created.slipId, fixture.a.owner],
    )
    expect(updated).toEqual([{ id: created.slipId }])

    asUser(fixture.a, emp.userId, 'cashier')
    const listRes = await listMySlips(makeReq('https://example.test/api/my/salary-slips', 'GET'))
    expectPrivateNoStore(listRes)
    expect(listRes.status).toBe(200)
    const listRows = (await readJson(listRes)).record.data as JsonRecord[]
    const ownRow = listRows.find((r) => r.id === created.slipId)
    expect(ownRow).toBeDefined()
    expect('evidence' in (ownRow ?? {})).toBe(false)

    const detailRes = await getMySlip(
      makeReq(`https://example.test/api/my/salary-slips/${created.slipId}`, 'GET'),
      params(created.slipId),
    )
    expectPrivateNoStore(detailRes)
    expect(detailRes.status).toBe(200)
    const detail = (await readJson(detailRes)).record
    expect(detail.id).toBe(created.slipId)
    expect('evidence' in detail).toBe(false)
  })
})
