/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { isDeepStrictEqual } from 'node:util'
import { eq } from 'drizzle-orm'

jest.mock('server-only', () => ({}), { virtual: true })

const poolState: { current: unknown } = { current: undefined }

jest.mock('@/lib/db/pool', () => ({
  getTenantPool: () => {
    if (!poolState.current) {
      throw new Error('Test tenant pool is not initialized')
    }
    return poolState.current
  },
}))
jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(async (session: { user: { id: string } }) => session.user.id),
}))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: async () => null }))
jest.mock('@/lib/websocket/broadcast', () => ({ broadcastChange: jest.fn(), logAndBroadcast: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withTenant } from '@/lib/db/tenant-context'
import { pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  attendanceFixture,
  signingFixture,
  type Company,
  type Fixture,
} from '@/lib/attendance/test-support/fixtures'
import { seedSupportEmployees } from '@/lib/payroll/test-support/fixtures'
import { broadcastChange, logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { readAttendanceFacts } from '@/lib/attendance/results'
import { overtimeSource } from '@/lib/leave/overtime'
import { loadBranchScope } from '@/lib/branches/scope'
import { glEntries } from '@/lib/db/schema'
import * as gl from '@/lib/accounting/gl'
import * as salonPayrollAccounting from '@/lib/accounting/salon-payroll'
import { POST as createRun } from '@/app/api/payroll-runs/route'
import { GET as getRun } from '@/app/api/payroll-runs/[id]/route'
import { POST as reviewRun } from '@/app/api/payroll-runs/[id]/review/route'
import { POST as processRun } from '@/app/api/payroll-runs/[id]/process/route'
import { POST as cancelRun } from '@/app/api/payroll-runs/[id]/cancel/route'
import { POST as createSlip } from '@/app/api/salary-slips/route'
import { GET as getSlip } from '@/app/api/salary-slips/[id]/route'
import { POST as submitSlip } from '@/app/api/salary-slips/[id]/submit/route'
import { POST as cancelSlip } from '@/app/api/salary-slips/[id]/cancel/route'
import { POST as cancelAdvance } from '@/app/api/employee-advances/[id]/cancel/route'

jest.setTimeout(90_000)

type Role = 'owner' | 'manager' | 'hr_manager' | 'cashier'
type Period = { payrollYear: number; payrollMonth: number }
type JsonRecord = Record<string, unknown>
type LinkedMember = Awaited<ReturnType<Company['linked']>>

interface PayrollAccounts {
  fiscalYearId: string
  salaryExpenseId: string
  salaryPayableId: string
  employerContributionExpenseId: string
  statutoryPayableId: string
  employeeAdvanceId: string
}

const ALLOCATED_YEARS = [2020, 2021, 2022, 2023, 2024, 2025, 2027, 2028, 2029, 2030] as const
let nextAllocIndex = 0

function allocatePeriod(): Period {
  const yearIndex = Math.floor(nextAllocIndex / 12)
  const month = (nextAllocIndex % 12) + 1
  nextAllocIndex += 1
  const year = ALLOCATED_YEARS[yearIndex]
  if (year === undefined) {
    throw new Error('Period allocator exceeded reserved range')
  }
  return { payrollYear: year, payrollMonth: month }
}

function nextPeriodOf(period: Period): Period {
  if (period.payrollMonth === 12) {
    return { payrollYear: period.payrollYear + 1, payrollMonth: 1 }
  }
  return { payrollYear: period.payrollYear, payrollMonth: period.payrollMonth + 1 }
}

function monthBounds(period: Period): { startDate: string; endDate: string; mm: string } {
  const mm = String(period.payrollMonth).padStart(2, '0')
  const lastDay = String(new Date(Date.UTC(period.payrollYear, period.payrollMonth, 0)).getUTCDate()).padStart(2, '0')
  return {
    startDate: `${period.payrollYear}-${mm}-01`,
    endDate: `${period.payrollYear}-${mm}-${lastDay}`,
    mm,
  }
}

const normalizeJson = (value: unknown): unknown =>
  value === undefined ? undefined : JSON.parse(JSON.stringify(value))

function asRecord(value: unknown): JsonRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Expected JSON object')
  }
  return value as JsonRecord
}

function params(id: string) {
  return { params: Promise.resolve({ id }) }
}

function makeReq(
  url: string,
  method: 'GET' | 'POST',
  options: { body?: unknown; key?: string } = {},
): NextRequest {
  const headers = new Headers()
  const init: { method: string; headers: Headers; body?: string } = { method, headers }
  if (options.key !== undefined) headers.set('Idempotency-Key', options.key)
  if (options.body !== undefined) {
    headers.set('content-type', 'application/json')
    init.body = JSON.stringify(options.body)
  }
  return new NextRequest(url, init)
}

function expectPrivateNoStore(res: Response): void {
  const directives = (res.headers.get('cache-control') ?? '')
    .toLowerCase()
    .split(',')
    .map((part) => part.trim())
  expect(directives).toContain('private')
  expect(directives).toContain('no-store')
}

async function readJson(res: Response): Promise<{ text: string; data: unknown; record: JsonRecord }> {
  const text = await res.text()
  const data: unknown = JSON.parse(text)
  return { text, data, record: asRecord(data) }
}

function asUser(
  c: Company,
  id: string,
  role: Role,
  options: { accountId?: string; businessType?: 'salon' | 'retail' } = {},
): void {
  const session = c.session(id, options.accountId)
  const resolved = {
    ...session,
    user: {
      ...session.user,
      id,
      tenantId: c.tenantId,
      role,
      businessType: options.businessType ?? ('salon' as const),
      isOwner: role === 'owner',
      ...(options.accountId !== undefined ? { accountId: options.accountId } : {}),
    },
  } as Awaited<ReturnType<typeof authWithCompany>>
  jest.mocked(authWithCompany).mockResolvedValue(resolved)
  jest.mocked(resolveUserIdRequired).mockResolvedValue(id)
}

function asOwner(c: Company): void {
  asUser(c, c.owner, 'owner')
}

let fx: Fixture
let accountsA: PayrollAccounts

async function q<T>(c: Company, text: string, values: unknown[] = []): Promise<T[]> {
  return fx.pg.transaction(async (tx) => {
    await tx.query("SELECT set_config('app.tenant_id', $1, true)", [c.tenantId])
    await tx.query("SELECT set_config('app.branch_ids', '*', true)")
    return (await tx.query<T>(text, values)).rows
  })
}

async function seedAccount(
  c: Company,
  name: string,
  rootType: 'asset' | 'liability' | 'expense',
  accountType: 'current_asset' | 'current_liability' | 'expense_account',
): Promise<string> {
  const id = randomUUID()
  await q(
    c,
    `INSERT INTO chart_of_accounts (
       id, tenant_id, name, account_number, root_type, account_type,
       is_group, currency, is_active
     ) VALUES ($1, $2, $3, $4, $5, $6, false, 'KWD', true)`,
    [id, c.tenantId, name, `A-${id.slice(0, 8)}`, rootType, accountType],
  )
  return id
}

async function seedFiscalYear(
  c: Company,
  input: { startDate?: string; endDate?: string; isClosed?: boolean; name?: string } = {},
): Promise<string> {
  const id = randomUUID()
  await q(
    c,
    `INSERT INTO fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)
     VALUES ($1, $2, $3, $4::date, $5::date, $6)`,
    [
      id,
      c.tenantId,
      input.name ?? `FY-${id.slice(0, 8)}`,
      input.startDate ?? '2026-01-01',
      input.endDate ?? '2026-12-31',
      input.isClosed ?? false,
    ],
  )
  return id
}

async function seedPayrollAccounts(c: Company): Promise<PayrollAccounts> {
  const fiscalYearId = await seedFiscalYear(c)
  const salaryExpenseId = await seedAccount(c, 'Salary Expense', 'expense', 'expense_account')
  const salaryPayableId = await seedAccount(c, 'Salary Payable', 'liability', 'current_liability')
  const employerContributionExpenseId = await seedAccount(c, 'Employer Contribution Expense', 'expense', 'expense_account')
  const statutoryPayableId = await seedAccount(c, 'Statutory Payable', 'liability', 'current_liability')
  const employeeAdvanceId = await seedAccount(c, 'Employee Advance Receivable', 'asset', 'current_asset')
  return {
    fiscalYearId,
    salaryExpenseId,
    salaryPayableId,
    employerContributionExpenseId,
    statutoryPayableId,
    employeeAdvanceId,
  }
}

async function setAccountingSettings(
  c: Company,
  input: {
    autoPostSales: boolean
    fiscalYearId?: string | null
    salaryExpenseId?: string | null
    salaryPayableId?: string | null
    employerContributionExpenseId?: string | null
    statutoryPayableId?: string | null
    employeeAdvanceId?: string | null
  },
): Promise<void> {
  await q(
    c,
    `INSERT INTO accounting_settings (
       id, tenant_id, auto_post_sales, auto_post_purchases,
       current_fiscal_year_id,
       default_salary_expense_account_id,
       default_salary_payable_account_id,
       default_employer_contribution_account_id,
       default_statutory_payable_account_id,
       default_employee_advance_account_id
     ) VALUES ($1, $2, $3, false, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (tenant_id) DO UPDATE SET
       auto_post_sales = EXCLUDED.auto_post_sales,
       current_fiscal_year_id = EXCLUDED.current_fiscal_year_id,
       default_salary_expense_account_id = EXCLUDED.default_salary_expense_account_id,
       default_salary_payable_account_id = EXCLUDED.default_salary_payable_account_id,
       default_employer_contribution_account_id = EXCLUDED.default_employer_contribution_account_id,
       default_statutory_payable_account_id = EXCLUDED.default_statutory_payable_account_id,
       default_employee_advance_account_id = EXCLUDED.default_employee_advance_account_id`,
    [
      randomUUID(),
      c.tenantId,
      input.autoPostSales,
      input.fiscalYearId ?? null,
      input.salaryExpenseId ?? null,
      input.salaryPayableId ?? null,
      input.employerContributionExpenseId ?? null,
      input.statutoryPayableId ?? null,
      input.employeeAdvanceId ?? null,
    ],
  )
}

async function resetDefaultAccountsA(autoPostSales: boolean): Promise<void> {
  await setAccountingSettings(fx.a, {
    autoPostSales,
    fiscalYearId: accountsA.fiscalYearId,
    salaryExpenseId: accountsA.salaryExpenseId,
    salaryPayableId: accountsA.salaryPayableId,
    employerContributionExpenseId: accountsA.employerContributionExpenseId,
    statutoryPayableId: accountsA.statutoryPayableId,
    employeeAdvanceId: accountsA.employeeAdvanceId,
  })
}

async function seedEmployee(
  c: Company,
  options: { department?: string; baseSalary?: string; salaryStructureId?: string | null; scope?: string; role?: Role } = {},
): Promise<{ userId: string; profileId: string; department: string; baseSalary: string }> {
  const department = options.department ?? `s4-dept-${randomUUID().slice(0, 8)}`
  const baseSalary = options.baseSalary ?? '300.000'
  const userId = await c.person(options.role ?? 'cashier', options.scope ?? 'company', 'active', true)
  const rows = await q<{ id: string }>(
    c,
    `UPDATE employee_profiles
        SET department = $3,
            employment_type = 'full_time',
            base_salary = $4,
            salary_frequency = 'monthly',
            salary_structure_id = $5
      WHERE tenant_id = $1 AND user_id = $2
      RETURNING id`,
    [c.tenantId, userId, department, baseSalary, options.salaryStructureId ?? null],
  )
  const row = rows[0]
  if (!row) throw new Error('Expected updated employee_profiles row')
  return { userId, profileId: row.id, department, baseSalary }
}

async function setLinkedMembership(c: Company, member: LinkedMember, role: Role, isActive: boolean): Promise<void> {
  await q(c, `UPDATE users SET role = $3, access_mode = 'company' WHERE tenant_id = $1 AND id = $2`, [
    c.tenantId,
    member.id,
    role,
  ])
  await q(c, `UPDATE account_tenants SET role = $3, is_active = $4 WHERE tenant_id = $1 AND id = $2`, [
    c.tenantId,
    member.membershipId,
    role,
    isActive,
  ])
}

async function seedQuickstartStructure(c: Company): Promise<string> {
  const structureId = randomUUID()
  const basicId = randomUUID()
  const socId = randomUUID()
  const empSocId = randomUUID()
  await q(c, 'INSERT INTO salary_structures (id, tenant_id, name, is_active) VALUES ($1, $2, $3, true)', [
    structureId,
    c.tenantId,
    `QS-Struct-${structureId.slice(0, 8)}`,
  ])
  await q(
    c,
    `INSERT INTO salary_components (
       id, tenant_id, name, abbreviation, component_type, default_amount,
       is_statutory, do_not_include_in_total, is_payable_by_employer, is_active, sort_order
     ) VALUES
       ($1, $4, 'Basic Pay', 'BASIC', 'earning', '300.000', false, false, false, true, 1),
       ($2, $4, 'Social Security', 'SOC', 'deduction', '6.000', true, false, false, true, 2),
       ($3, $4, 'Employer Social Security', 'EMP_SOC', 'deduction', '3.000', true, false, true, true, 3)`,
    [basicId, socId, empSocId, c.tenantId],
  )
  await q(
    c,
    `INSERT INTO salary_structure_components (tenant_id, structure_id, component_id, sort_order, is_active)
     VALUES ($1, $2, $3, 1, true), ($1, $2, $4, 2, true), ($1, $2, $5, 3, true)`,
    [c.tenantId, structureId, basicId, socId, empSocId],
  )
  return structureId
}

async function seedAdvance(
  c: Company,
  emp: { userId: string; profileId: string },
  options: { balanceAmount: string; installment: string | null; status?: 'disbursed' | 'partially_recovered' },
): Promise<string> {
  const advanceId = randomUUID()
  await q(
    c,
    `INSERT INTO employee_advances (
       id, tenant_id, advance_no, employee_profile_id, user_id, employee_name,
       requested_amount, approved_amount, disbursed_amount, recovered_amount, balance_amount,
       recovery_method, recovery_amount_per_installment, status
     ) VALUES (
       $1, $2, $3, $4, $5, 'Salon Stylist',
       $6, $6, $6, '0.000', $6,
       'salary_deduction', $7, $8
     )`,
    [
      advanceId,
      c.tenantId,
      `ADV-${advanceId.slice(0, 8)}`,
      emp.profileId,
      emp.userId,
      options.balanceAmount,
      options.installment,
      options.status ?? 'disbursed',
    ],
  )
  return advanceId
}

async function seedSalonStatement(
  c: Company,
  input: {
    userId: string
    period: Period
    edition: number
    totalAmount: string
    status?: 'approved' | 'paid'
  },
): Promise<string> {
  const id = randomUUID()
  const { startDate, endDate } = monthBounds(input.period)
  await q(
    c,
    `INSERT INTO commission_payouts (
       id, tenant_id, payout_no, user_id, period_start, period_end,
       total_amount, commissions_count, status, origin, employee_name,
       currency, edition, created_by, created_at
     ) VALUES (
       $1, $2, $3, $4, $5::date, $6::date,
       $7::numeric(14,3), 1, 'draft', 'salon', 'Salon Stylist',
       'KWD', $8, $9, CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
     )`,
    [id, c.tenantId, `PAY-${id.slice(0, 8)}`, input.userId, startDate, endDate, input.totalAmount, input.edition, c.owner],
  )
  await q(
    c,
    `UPDATE commission_payouts
        SET status = 'approved',
            approved_by = $3,
            approved_at = '2026-12-01T07:00:00.000Z'::timestamp,
            disposition = 'payable'
      WHERE tenant_id = $1 AND id = $2`,
    [c.tenantId, id, c.owner],
  )
  if (input.status === 'paid') {
    await q(
      c,
      `UPDATE commission_payouts
          SET status = 'paid',
              paid_by = $3,
              paid_at = '2026-12-01T08:00:00.000Z'::timestamp,
              payment_method = 'bank_transfer',
              payment_reference = $4,
              settled_amount = $5::numeric(14,3),
              auto_posted = false,
              posting_note = 'posting skipped: auto-post off'
        WHERE tenant_id = $1 AND id = $2`,
      [c.tenantId, id, c.owner, `BNK-${id.slice(0, 8)}`, input.totalAmount],
    )
  }
  return id
}

async function seedOccurrence(
  c: Company,
  userId: string,
  branchId: string,
  workingDate: string,
  publishedAt: string,
): Promise<{ defId: string; occId: string }> {
  const defId = randomUUID()
  const occId = randomUUID()
  const name = `Shift-${defId.slice(0, 8)}`
  await q(
    c,
    `INSERT INTO attendance_shift_definitions (tenant_id, updated_by, version, branch_id, id, name, start_time, end_time, retired, updated_at)
     VALUES ($1, $2, 1, $3, $4, $5, '08:00', '16:00', false, CURRENT_TIMESTAMP)`,
    [c.tenantId, c.owner, branchId, defId, name],
  )
  await q(
    c,
    `INSERT INTO attendance_occurrences (
       id, tenant_id, published_by, published_at, branch_id, user_id, definition_id,
       definition_version, name, working_date, end_date, time_zone, start_time, end_time,
       start_offset_minutes, end_offset_minutes, starts_at, ends_at, grace_minutes, policy_version
     ) VALUES (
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
  return { defId, occId }
}

async function seedApprovedUnpaidLeave(
  c: Company,
  userId: string,
  branchId: string,
  day: string,
): Promise<void> {
  const typeId = randomUUID()
  const requestId = randomUUID()
  const dateId = randomUUID()
  const eventId = randomUUID()
  const typeName = `Unpaid-${typeId.slice(0, 8)}`
  await q(
    c,
    `INSERT INTO leave_types (tenant_id, id, name, paid, created_by) VALUES ($1, $2, $3, false, $4)`,
    [c.tenantId, typeId, typeName, c.owner],
  )
  await q(
    c,
    `INSERT INTO leave_requests (tenant_id, id, user_id, branch_id, type_id, type_name, paid, start_date, end_date, time_zone, state, version)
     VALUES ($1, $2, $3, $4, $5, $6, false, $7, $7, 'UTC', 'approved', 2)`,
    [c.tenantId, requestId, userId, branchId, typeId, typeName, day],
  )
  await q(
    c,
    `INSERT INTO leave_dates (tenant_id, id, user_id, branch_id, request_id, day, binding_revision, active)
     VALUES ($1, $2, $3, $4, $5, $6, 'off', true)`,
    [c.tenantId, dateId, userId, branchId, requestId, day],
  )
  await q(
    c,
    `INSERT INTO leave_events (tenant_id, id, user_id, branch_id, request_id, actor_id, state, request_version)
     VALUES ($1, $2, $3, $4, $5, $6, 'approved', 2)`,
    [c.tenantId, eventId, userId, branchId, requestId, c.owner],
  )
}

async function seedApprovedOvertime(
  c: Company,
  userId: string,
  branchId: string,
  day: string,
  period: Period,
): Promise<string> {
  const { occId } = await seedOccurrence(c, userId, branchId, day, `${day}T00:00:00Z`)
  await q(
    c,
    `INSERT INTO attendance_past_corrections (
       tenant_id, recorded_by, recorded_at, branch_id, user_id, kind,
       reason, before_results, after_results,
       start_at, start_timezone, start_local_date, start_local_time, start_offset_minutes,
       end_at, end_timezone, end_local_date, end_local_time, end_offset_minutes
     ) VALUES (
       $1, $2, $3::timestamptz, $4, $5, 'visit',
       'Overtime evidence', '[]', '[]',
       $6::timestamptz, 'UTC', $7::date, '08:00', 0,
       $8::timestamptz, 'UTC', $7::date, '17:00', 0
     )`,
    [
      c.tenantId,
      c.owner,
      `${day}T18:00:00Z`,
      branchId,
      userId,
      `${day}T08:00:00Z`,
      day,
      `${day}T17:00:00Z`,
    ],
  )
  const { startDate, endDate } = monthBounds(period)
  const ownerSession = {
    user: { id: c.owner, tenantId: c.tenantId },
  }
  const source = await withTenant(ownerSession, async (tx) => {
    const scope = await loadBranchScope(tx, c.tenantId, c.owner)
    const facts = await readAttendanceFacts(tx, ownerSession, scope, {
      from: startDate,
      to: endDate,
      userId,
      asOf: `${endDate}T23:59:59.000Z`,
    })
    const fact = facts.find((item) => item.occurrenceId === occId)
    if (!fact) throw new Error('Expected overtime occurrence fact')
    return overtimeSource(tx, fact)
  })
  if (source.proposedMinutes !== 60) {
    throw new Error(`Expected 60 proposed overtime minutes, got ${String(source.proposedMinutes)}`)
  }
  await q(
    c,
    `INSERT INTO overtime_decisions (
       id, tenant_id, occurrence_id, user_id, branch_id,
       source_revision, proposed_minutes, approved_minutes, decision, reason, decided_by
     ) VALUES ($1, $2, $3, $4, $5, $6, 60, 60, 'approved', NULL, $7)`,
    [randomUUID(), c.tenantId, occId, userId, branchId, source.sourceRevision, c.owner],
  )
  return occId
}

async function createRunForDept(c: Company, period: Period, department: string) {
  asOwner(c)
  const res = await createRun(
    makeReq('https://example.test/api/payroll-runs', 'POST', {
      body: { ...period, departments: [department] },
      key: randomUUID(),
    }),
  )
  expectPrivateNoStore(res)
  expect(res.status).toBe(201)
  const body = await readJson(res)
  const runId = String(body.record.id)
  const detailRes = await getRun(makeReq(`https://example.test/api/payroll-runs/${runId}`, 'GET'), params(runId))
  expectPrivateNoStore(detailRes)
  expect(detailRes.status).toBe(200)
  const detail = await readJson(detailRes)
  const slips = detail.record.salarySlips as JsonRecord[]
  return { runId, detail: detail.record, slips }
}

async function createSingleSlip(c: Company, employeeProfileId: string, period: Period) {
  asOwner(c)
  const res = await createSlip(
    makeReq('https://example.test/api/salary-slips', 'POST', {
      body: { employeeProfileId, ...period },
      key: randomUUID(),
    }),
  )
  expectPrivateNoStore(res)
  expect(res.status).toBe(201)
  const body = await readJson(res)
  return {
    slipId: String(body.record.id),
    runId: String(body.record.payrollRunId),
  }
}

async function glCountForRun(c: Company, runId: string): Promise<number> {
  const rows = await withTenant(
    { user: { id: c.owner, tenantId: c.tenantId } },
    (db) =>
      db
        .select({ id: glEntries.id })
        .from(glEntries)
        .where(eq(glEntries.voucherId, runId)),
  )
  return rows.length
}

async function allocRowsForSlip(c: Company, slipId: string) {
  return q<{ payout_id: string; released_at: string | null; released_by: string | null }>(
    c,
    `SELECT payout_id, released_at::text, released_by
       FROM salon_payroll_allocations
      WHERE tenant_id = $1 AND slip_id = $2
      ORDER BY payout_id`,
    [c.tenantId, slipId],
  )
}

async function recoveryRowsForAdvance(c: Company, advanceId: string) {
  return q<{
    id: string
    salary_slip_id: string
    amount: string
    balance_after: string
    applied_at: string | null
    reversed_at: string | null
    reversed_by: string | null
  }>(
    c,
    `SELECT id, salary_slip_id, amount::text, balance_after::text,
            applied_at::text, reversed_at::text, reversed_by
       FROM advance_recovery_records
      WHERE tenant_id = $1 AND advance_id = $2
      ORDER BY created_at, id`,
    [c.tenantId, advanceId],
  )
}

async function advanceState(c: Company, advanceId: string) {
  const [row] = await q<{ status: string; recovered_amount: string; balance_amount: string }>(
    c,
    `SELECT status::text, recovered_amount::text, balance_amount::text
       FROM employee_advances
      WHERE tenant_id = $1 AND id = $2`,
    [c.tenantId, advanceId],
  )
  return row
}

async function runRow(c: Company, runId: string) {
  const [row] = await q<{ status: string; review_version: number | null; posting: unknown }>(
    c,
    `SELECT status::text, review_version, posting FROM payroll_runs WHERE tenant_id = $1 AND id = $2`,
    [c.tenantId, runId],
  )
  return row
}

async function slipRow(c: Company, slipId: string) {
  const [row] = await q<{ status: string; submitted_at: string | null; journal_entry_id: string | null; cancelled_at: string | null }>(
    c,
    `SELECT status::text, submitted_at::text, journal_entry_id, cancelled_at::text
       FROM salary_slips WHERE tenant_id = $1 AND id = $2`,
    [c.tenantId, slipId],
  )
  return row
}

async function activityOpsForRun(c: Company, runId: string): Promise<string[]> {
  const rows = await q<{ metadata: unknown }>(
    c,
    `SELECT metadata FROM activity_logs WHERE tenant_id = $1 AND entity_id = $2 ORDER BY created_at, id`,
    [c.tenantId, runId],
  )
  return rows.map((row) => String(asRecord(normalizeJson(row.metadata)).operation ?? ''))
}

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  Object.assign(process.env, signingFixture())
  fx = await attendanceFixture()
  poolState.current = pgliteAsPool(fx.pg)
  await seedSupportEmployees(fx)
  accountsA = await seedPayrollAccounts(fx.a)
  await resetDefaultAccountsA(true)
}, 120_000)

afterAll(async () => {
  poolState.current = undefined
  await fx?.pg.close()
})

beforeEach(async () => {
  jest.clearAllMocks()
  await fx.setTime('2026-12-12T22:00:00.000Z') // UTC 2026-12-12, Asia/Kuwait 2026-12-13
  await resetDefaultAccountsA(true)
})

describe('salon payroll process and cancel routes (032 T024 / 033 T055)', () => {
  it('runs Quickstart Checks 11-12 full lifecycle: draft -> review -> process ON -> replay -> cancel -> reissue', async () => {
    // April 2026 has 30 days
    const period: Period = { payrollYear: 2026, payrollMonth: 4 }
    const structureId = await seedQuickstartStructure(fx.a)
    const emp = await seedEmployee(fx.a, { baseSalary: '300.000', salaryStructureId: structureId })
    await seedOccurrence(fx.a, emp.userId, fx.a.branchId, '2026-04-10', '2026-04-01T00:00:00Z')
    await seedApprovedUnpaidLeave(fx.a, emp.userId, fx.a.branchId, '2026-04-12')
    await seedApprovedOvertime(fx.a, emp.userId, fx.a.branchId, '2026-04-14', period)
    const ed1 = await seedSalonStatement(fx.a, { userId: emp.userId, period, edition: 1, totalAmount: '20.000' })
    const ed2 = await seedSalonStatement(fx.a, { userId: emp.userId, period, edition: 2, totalAmount: '5.000' })
    const advanceId = await seedAdvance(fx.a, emp, { balanceAmount: '40.000', installment: '15.000' })

    const draft = await createRunForDept(fx.a, period, emp.department)
    const slip = draft.slips[0]
    const slipId = String(slip.id)
    const evidence = asRecord(slip.evidence)
    const factId = (evidence.confirmableAbsenceIds as string[])[0]
    const fact = (evidence.facts as JsonRecord[]).find((item) => item.id === factId)
    if (!fact) throw new Error('Expected confirmable absence fact')

    const reviewRes = await reviewRun(
      makeReq(`https://example.test/api/payroll-runs/${draft.runId}/review`, 'POST', {
        body: { reviewVersion: 1, confirmations: [{ slipId, factId, revision: String(fact.revision) }] },
        key: randomUUID(),
      }),
      params(draft.runId),
    )
    expectPrivateNoStore(reviewRes)
    expect(reviewRes.status).toBe(200)
    const reviewedBody = await readJson(reviewRes)
    expect(reviewedBody.record.reviewVersion).toBe(2)

    const [draftSlipNumbers] = await q<{
      gross_pay: string
      total_deductions: string
      total_employer_contributions: string
      advance_deduction: string
      commission_amount: string
      net_pay: string
    }>(
      fx.a,
      `SELECT gross_pay::text, total_deductions::text, total_employer_contributions::text,
              advance_deduction::text, commission_amount::text, net_pay::text
         FROM salary_slips WHERE tenant_id = $1 AND id = $2`,
      [fx.a.tenantId, slipId],
    )
    expect(draftSlipNumbers).toEqual({
      gross_pay: '306.250',
      total_deductions: '21.000',
      total_employer_contributions: '3.000',
      advance_deduction: '15.000',
      commission_amount: '25.000',
      net_pay: '285.250',
    })

    // Process ON (Asia/Kuwait local date 2026-12-13, NOT UTC 2026-12-12)
    jest.mocked(logAndBroadcast).mockClear()
    const processKey = randomUUID()
    const processRes = await processRun(
      makeReq(`https://example.test/api/payroll-runs/${draft.runId}/process`, 'POST', {
        body: { reviewVersion: 2 },
        key: processKey,
      }),
      params(draft.runId),
    )
    expectPrivateNoStore(processRes)
    expect(processRes.status).toBe(200)
    const processed = await readJson(processRes)
    expect(processed.record.status).toBe('completed')
    const posting = asRecord(processed.record.posting)
    expect(posting.outcome).toBe('posted')
    expect(posting.processingDay).toBe('2026-12-13')
    expect((posting.entryIds as string[]).length).toBe(5)

    // Allocations, advance recovery, GL voucher, slip submission, audit
    const allocs = await allocRowsForSlip(fx.a, slipId)
    expect(allocs.map((row) => row.payout_id).sort()).toEqual([ed1, ed2].sort())
    expect(allocs.every((row) => row.released_at === null)).toBe(true)

    const recoveries = await recoveryRowsForAdvance(fx.a, advanceId)
    expect(recoveries).toHaveLength(1)
    expect(recoveries[0]).toMatchObject({
      salary_slip_id: slipId,
      amount: '15.000',
      balance_after: '25.000',
      reversed_at: null,
      reversed_by: null,
    })
    expect(recoveries[0]?.applied_at).not.toBeNull()
    expect(await advanceState(fx.a, advanceId)).toEqual({
      status: 'partially_recovered',
      recovered_amount: '15.000',
      balance_amount: '25.000',
    })

    const glRows = await q<{ account_id: string; posting_date: string; debit: string; credit: string }>(
      fx.a,
      `SELECT account_id, posting_date::text, debit::text, credit::text
         FROM gl_entries
        WHERE tenant_id = $1 AND voucher_type = 'payroll_run' AND voucher_id = $2`,
      [fx.a.tenantId, draft.runId],
    )
    expect(glRows).toHaveLength(5)
    expect(glRows.every((row) => row.posting_date === '2026-12-13')).toBe(true)
    const debitSum = glRows.reduce((sum, row) => sum + Number(row.debit), 0)
    const creditSum = glRows.reduce((sum, row) => sum + Number(row.credit), 0)
    expect(debitSum.toFixed(3)).toBe('309.250')
    expect(creditSum.toFixed(3)).toBe('309.250')

    const submittedSlip = await slipRow(fx.a, slipId)
    expect(submittedSlip?.status).toBe('submitted')
    expect(submittedSlip?.submitted_at).not.toBeNull()
    expect(submittedSlip?.journal_entry_id).toBeNull()
    expect(await activityOpsForRun(fx.a, draft.runId)).toContain('payroll.process')

    // GET /api/salary-slips/[id] includes compact payrollRun summary
    const slipDetailRes = await getSlip(makeReq(`https://example.test/api/salary-slips/${slipId}`, 'GET'), params(slipId))
    expectPrivateNoStore(slipDetailRes)
    expect(slipDetailRes.status).toBe(200)
    const slipDetail = await readJson(slipDetailRes)
    expect(slipDetail.record.payrollRun).toMatchObject({
      id: draft.runId,
      status: 'completed',
      reviewVersion: 2,
      totalEmployees: 1,
    })

    // Transport retry with same Idempotency-Key -> Idempotent-Replay: true, zero duplicates
    jest.mocked(logAndBroadcast).mockClear()
    const replayRes = await processRun(
      makeReq(`https://example.test/api/payroll-runs/${draft.runId}/process`, 'POST', {
        body: { reviewVersion: 2 },
        key: processKey,
      }),
      params(draft.runId),
    )
    expectPrivateNoStore(replayRes)
    expect(replayRes.headers.get('Idempotent-Replay')).toBe('true')
    expect(replayRes.status).toBe(200)
    const replayBody = await readJson(replayRes)
    expect(isDeepStrictEqual(normalizeJson(replayBody.data), normalizeJson(processed.data))).toBe(true)
    expect(await allocRowsForSlip(fx.a, slipId)).toHaveLength(2)
    expect(await recoveryRowsForAdvance(fx.a, advanceId)).toHaveLength(1)
    expect(await glCountForRun(fx.a, draft.runId)).toBe(5)
    expect(jest.mocked(logAndBroadcast)).not.toHaveBeenCalled()

    // Cancel with reason -> reverses GL once, releases allocations, restores advance 25 -> 40
    const cancelRes = await cancelRun(
      makeReq(`https://example.test/api/payroll-runs/${draft.runId}/cancel`, 'POST', {
        body: { reviewVersion: 2, cancellationReason: 'Check 12 cancel' },
        key: randomUUID(),
      }),
      params(draft.runId),
    )
    expectPrivateNoStore(cancelRes)
    expect(cancelRes.status).toBe(200)
    const cancelled = await readJson(cancelRes)
    expect(cancelled.record.status).toBe('cancelled')
    const cancelledPosting = asRecord(cancelled.record.posting)
    const reversal = asRecord(cancelledPosting.reversal)
    expect((reversal.entryIds as string[]).length).toBe(5)
    expect(await glCountForRun(fx.a, draft.runId)).toBe(10)

    const releasedAllocs = await allocRowsForSlip(fx.a, slipId)
    expect(releasedAllocs).toHaveLength(2)
    expect(releasedAllocs.every((row) => row.released_at !== null && row.released_by === fx.a.owner)).toBe(true)

    const reversedRecoveries = await recoveryRowsForAdvance(fx.a, advanceId)
    expect(reversedRecoveries).toHaveLength(1)
    expect(reversedRecoveries[0]?.reversed_at).not.toBeNull()
    expect(reversedRecoveries[0]?.reversed_by).toBe(fx.a.owner)
    expect(await advanceState(fx.a, advanceId)).toEqual({
      status: 'disbursed',
      recovered_amount: '0.000',
      balance_amount: '40.000',
    })
    expect((await slipRow(fx.a, slipId))?.status).toBe('cancelled')
    expect((await runRow(fx.a, draft.runId))?.status).toBe('cancelled')
    expect(await activityOpsForRun(fx.a, draft.runId)).toContain('payroll.cancel')

    // Reissue new draft for the same period succeeds
    const reissued = await createRunForDept(fx.a, period, emp.department)
    expect(reissued.runId).not.toBe(draft.runId)
    expect(reissued.slips).toHaveLength(1)
  })

  it('delegates single-member submit/cancel through salary-slips routes and refuses multi-member runs with 409 USE_PAYROLL_RUN', async () => {
    const period = allocatePeriod()
    const emp = await seedEmployee(fx.a, { baseSalary: '200.000' })
    const created = await createSingleSlip(fx.a, emp.profileId, period)
    const submitKey = randomUUID()

    const submitRes = await submitSlip(
      makeReq(`https://example.test/api/salary-slips/${created.slipId}/submit`, 'POST', {
        body: { reviewVersion: 1 },
        key: submitKey,
      }),
      params(created.slipId),
    )
    expectPrivateNoStore(submitRes)
    expect(submitRes.status).toBe(200)
    expect((await readJson(submitRes)).record.status).toBe('completed')

    const replaySubmit = await submitSlip(
      makeReq(`https://example.test/api/salary-slips/${created.slipId}/submit`, 'POST', {
        body: { reviewVersion: 1 },
        key: submitKey,
      }),
      params(created.slipId),
    )
    expectPrivateNoStore(replaySubmit)
    expect(replaySubmit.headers.get('Idempotent-Replay')).toBe('true')
    expect(replaySubmit.status).toBe(200)

    const cancelRes = await cancelSlip(
      makeReq(`https://example.test/api/salary-slips/${created.slipId}/cancel`, 'POST', {
        body: { reviewVersion: 1, cancellationReason: 'single cancel' },
        key: randomUUID(),
      }),
      params(created.slipId),
    )
    expectPrivateNoStore(cancelRes)
    expect(cancelRes.status).toBe(200)
    expect((await slipRow(fx.a, created.slipId))?.status).toBe('cancelled')

    // Multi-member run -> 409 USE_PAYROLL_RUN on both submit and cancel
    const dept = `multi-${randomUUID().slice(0, 8)}`
    const multiPeriod = allocatePeriod()
    await seedEmployee(fx.a, { department: dept })
    await seedEmployee(fx.a, { department: dept })
    const multi = await createRunForDept(fx.a, multiPeriod, dept)
    const multiSlipId = String(multi.slips[0].id)

    const multiSubmit = await submitSlip(
      makeReq(`https://example.test/api/salary-slips/${multiSlipId}/submit`, 'POST', {
        body: { reviewVersion: 1 },
        key: randomUUID(),
      }),
      params(multiSlipId),
    )
    expectPrivateNoStore(multiSubmit)
    expect(multiSubmit.status).toBe(409)
    expect((await readJson(multiSubmit)).record.code).toBe('USE_PAYROLL_RUN')

    const multiCancel = await cancelSlip(
      makeReq(`https://example.test/api/salary-slips/${multiSlipId}/cancel`, 'POST', {
        body: { reviewVersion: 1, cancellationReason: 'nope' },
        key: randomUUID(),
      }),
      params(multiSlipId),
    )
    expectPrivateNoStore(multiCancel)
    expect(multiCancel.status).toBe(409)
    expect((await readJson(multiCancel)).record.code).toBe('USE_PAYROLL_RUN')
  })

  it('reverses advance recoveries by delta across multiple slips and guards advance cancellation while live recoveries exist', async () => {
    const p1 = allocatePeriod()
    const p2 = nextPeriodOf(p1)
    const emp = await seedEmployee(fx.a, { baseSalary: '300.000' })
    const advanceId = await seedAdvance(fx.a, emp, { balanceAmount: '40.000', installment: '15.000' })

    const r1 = await createSingleSlip(fx.a, emp.profileId, p1)
    const proc1 = await processRun(
      makeReq(`https://example.test/api/payroll-runs/${r1.runId}/process`, 'POST', {
        body: { reviewVersion: 1 },
        key: randomUUID(),
      }),
      params(r1.runId),
    )
    expect(proc1.status).toBe(200)
    expect(await advanceState(fx.a, advanceId)).toEqual({
      status: 'partially_recovered',
      recovered_amount: '15.000',
      balance_amount: '25.000',
    })

    // Advance cancel refused while live recovery exists
    const blockedCancel = await cancelAdvance(
      makeReq(`https://example.test/api/employee-advances/${advanceId}/cancel`, 'POST', {
        body: { cancellationReason: 'try early' },
      }),
      params(advanceId),
    )
    expect(blockedCancel.status).toBe(409)
    expect((await readJson(blockedCancel)).record.code).toBe('ADVANCE_HAS_LIVE_RECOVERIES')

    const r2 = await createSingleSlip(fx.a, emp.profileId, p2)
    const proc2 = await processRun(
      makeReq(`https://example.test/api/payroll-runs/${r2.runId}/process`, 'POST', {
        body: { reviewVersion: 1 },
        key: randomUUID(),
      }),
      params(r2.runId),
    )
    expect(proc2.status).toBe(200)
    expect(await advanceState(fx.a, advanceId)).toEqual({
      status: 'partially_recovered',
      recovered_amount: '30.000',
      balance_amount: '10.000',
    })

    // Cancel Run 1 -> delta +15 restores 10 -> 25 (partially_recovered), retaining Run 2's live recovery
    const cancel1 = await cancelRun(
      makeReq(`https://example.test/api/payroll-runs/${r1.runId}/cancel`, 'POST', {
        body: { reviewVersion: 1, cancellationReason: 'reverse first' },
        key: randomUUID(),
      }),
      params(r1.runId),
    )
    expect(cancel1.status).toBe(200)
    expect(await advanceState(fx.a, advanceId)).toEqual({
      status: 'partially_recovered',
      recovered_amount: '15.000',
      balance_amount: '25.000',
    })
    const afterFirstCancel = await recoveryRowsForAdvance(fx.a, advanceId)
    expect(afterFirstCancel.find((row) => row.salary_slip_id === r1.slipId)?.reversed_at).not.toBeNull()
    expect(afterFirstCancel.find((row) => row.salary_slip_id === r2.slipId)?.reversed_at).toBeNull()

    // Still guarded while Run 2 recovery is live
    const stillBlocked = await cancelAdvance(
      makeReq(`https://example.test/api/employee-advances/${advanceId}/cancel`, 'POST', {
        body: { cancellationReason: 'still live' },
      }),
      params(advanceId),
    )
    expect(stillBlocked.status).toBe(409)
    expect((await readJson(stillBlocked)).record.code).toBe('ADVANCE_HAS_LIVE_RECOVERIES')

    // Cancel Run 2 -> restores 25 -> 40 (disbursed); now advance cancellation succeeds
    const cancel2 = await cancelRun(
      makeReq(`https://example.test/api/payroll-runs/${r2.runId}/cancel`, 'POST', {
        body: { reviewVersion: 1, cancellationReason: 'reverse second' },
        key: randomUUID(),
      }),
      params(r2.runId),
    )
    expect(cancel2.status).toBe(200)
    expect(await advanceState(fx.a, advanceId)).toEqual({
      status: 'disbursed',
      recovered_amount: '0.000',
      balance_amount: '40.000',
    })

    const allowedCancel = await cancelAdvance(
      makeReq(`https://example.test/api/employee-advances/${advanceId}/cancel`, 'POST', {
        body: { cancellationReason: 'no live recoveries' },
      }),
      params(advanceId),
    )
    expect(allowedCancel.status).toBe(200)
    expect((await readJson(allowedCancel)).record.status).toBe('cancelled')

    // Fully-recovered advance with a live salon recovery record -> 409 ADVANCE_HAS_LIVE_RECOVERIES
    const pFull = allocatePeriod()
    const fullEmp = await seedEmployee(fx.a, { baseSalary: '300.000' })
    const fullAdvId = await seedAdvance(fx.a, fullEmp, { balanceAmount: '15.000', installment: '15.000' })
    const rFull = await createSingleSlip(fx.a, fullEmp.profileId, pFull)
    const procFull = await processRun(
      makeReq(`https://example.test/api/payroll-runs/${rFull.runId}/process`, 'POST', {
        body: { reviewVersion: 1 },
        key: randomUUID(),
      }),
      params(rFull.runId),
    )
    expectPrivateNoStore(procFull)
    expect(procFull.status).toBe(200)
    expect(await advanceState(fx.a, fullAdvId)).toEqual({
      status: 'fully_recovered',
      recovered_amount: '15.000',
      balance_amount: '0.000',
    })

    const blockedFullCancel = await cancelAdvance(
      makeReq(`https://example.test/api/employee-advances/${fullAdvId}/cancel`, 'POST', {
        body: { cancellationReason: 'try cancel fully recovered with live recovery' },
      }),
      params(fullAdvId),
    )
    expectPrivateNoStore(blockedFullCancel)
    expect(blockedFullCancel.status).toBe(409)
    expect((await readJson(blockedFullCancel)).record.code).toBe('ADVANCE_HAS_LIVE_RECOVERIES')
  })

  it('refuses drift on salary, bank-settled commission, new advance, attendance/leave, and version mismatch atomically', async () => {
    // 1. Salary change
    {
      const p = allocatePeriod()
      const emp = await seedEmployee(fx.a, { baseSalary: '300.000' })
      const c = await createSingleSlip(fx.a, emp.profileId, p)
      await q(fx.a, `UPDATE employee_profiles SET base_salary = '350.000' WHERE tenant_id = $1 AND id = $2`, [
        fx.a.tenantId,
        emp.profileId,
      ])
      const res = await processRun(
        makeReq(`https://example.test/api/payroll-runs/${c.runId}/process`, 'POST', {
          body: { reviewVersion: 1 },
          key: randomUUID(),
        }),
        params(c.runId),
      )
      expectPrivateNoStore(res)
      expect(res.status).toBe(409)
      expect((await readJson(res)).record.code).toBe('PAYROLL_REVIEW_CHANGED')
      expect((await runRow(fx.a, c.runId))?.status).toBe('draft')
      expect(await glCountForRun(fx.a, c.runId)).toBe(0)
    }

    // 2. Bank settles previewed commission edition first
    {
      const p = allocatePeriod()
      const emp = await seedEmployee(fx.a, { baseSalary: '300.000' })
      const payoutId = await seedSalonStatement(fx.a, { userId: emp.userId, period: p, edition: 1, totalAmount: '20.000' })
      const c = await createSingleSlip(fx.a, emp.profileId, p)
      await q(
        fx.a,
        `UPDATE commission_payouts
            SET status = 'paid', paid_by = $3, paid_at = '2026-12-05T08:00:00Z'::timestamp,
                payment_method = 'bank_transfer', payment_reference = 'BANK-FIRST',
                settled_amount = '20.000', auto_posted = false, posting_note = 'posting skipped: auto-post off'
          WHERE tenant_id = $1 AND id = $2`,
        [fx.a.tenantId, payoutId, fx.a.owner],
      )
      const res = await processRun(
        makeReq(`https://example.test/api/payroll-runs/${c.runId}/process`, 'POST', {
          body: { reviewVersion: 1 },
          key: randomUUID(),
        }),
        params(c.runId),
      )
      expect(res.status).toBe(409)
      expect((await readJson(res)).record.code).toBe('PAYROLL_REVIEW_CHANGED')
      expect(await allocRowsForSlip(fx.a, c.slipId)).toHaveLength(0)
      expect(await glCountForRun(fx.a, c.runId)).toBe(0)
    }

    // 3. New advance disbursed
    {
      const p = allocatePeriod()
      const emp = await seedEmployee(fx.a, { baseSalary: '300.000' })
      const c = await createSingleSlip(fx.a, emp.profileId, p)
      const advId = await seedAdvance(fx.a, emp, { balanceAmount: '20.000', installment: '10.000' })
      const res = await processRun(
        makeReq(`https://example.test/api/payroll-runs/${c.runId}/process`, 'POST', {
          body: { reviewVersion: 1 },
          key: randomUUID(),
        }),
        params(c.runId),
      )
      expect(res.status).toBe(409)
      expect((await readJson(res)).record.code).toBe('PAYROLL_REVIEW_CHANGED')
      expect(await recoveryRowsForAdvance(fx.a, advId)).toHaveLength(0)
      expect((await advanceState(fx.a, advId))?.balance_amount).toBe('20.000')
    }

    // 4. Attendance / leave change
    {
      const p = allocatePeriod()
      const { startDate } = monthBounds(p)
      const emp = await seedEmployee(fx.a, { baseSalary: '300.000' })
      const c = await createSingleSlip(fx.a, emp.profileId, p)
      const day = `${startDate.slice(0, 8)}15`
      await seedApprovedUnpaidLeave(fx.a, emp.userId, fx.a.branchId, day)
      const res = await processRun(
        makeReq(`https://example.test/api/payroll-runs/${c.runId}/process`, 'POST', {
          body: { reviewVersion: 1 },
          key: randomUUID(),
        }),
        params(c.runId),
      )
      expect(res.status).toBe(409)
      expect((await readJson(res)).record.code).toBe('PAYROLL_REVIEW_CHANGED')
      expect((await runRow(fx.a, c.runId))?.status).toBe('draft')
    }

    // 5. Wrong reviewVersion -> 409 PAYROLL_REVIEW_VERSION_MISMATCH
    {
      const p = allocatePeriod()
      const emp = await seedEmployee(fx.a, { baseSalary: '300.000' })
      const c = await createSingleSlip(fx.a, emp.profileId, p)
      const res = await processRun(
        makeReq(`https://example.test/api/payroll-runs/${c.runId}/process`, 'POST', {
          body: { reviewVersion: 99 },
          key: randomUUID(),
        }),
        params(c.runId),
      )
      expect(res.status).toBe(409)
      expect((await readJson(res)).record.code).toBe('PAYROLL_REVIEW_VERSION_MISMATCH')
      expect((await runRow(fx.a, c.runId))?.status).toBe('draft')
    }
  })

  it('enforces 403 for viewer-only, branch-scoped actor, and replay after permission revocation', async () => {
    const p = allocatePeriod()
    const emp = await seedEmployee(fx.a)
    const c = await createSingleSlip(fx.a, emp.profileId, p)

    const viewer = await fx.a.person('manager', 'company')
    asUser(fx.a, viewer, 'manager')
    const viewerRes = await processRun(
      makeReq(`https://example.test/api/payroll-runs/${c.runId}/process`, 'POST', {
        body: { reviewVersion: 1 },
        key: randomUUID(),
      }),
      params(c.runId),
    )
    expectPrivateNoStore(viewerRes)
    expect(viewerRes.status).toBe(403)

    const scopedHr = await fx.a.person('hr_manager', fx.a.branchId)
    asUser(fx.a, scopedHr, 'hr_manager')
    const scopedRes = await processRun(
      makeReq(`https://example.test/api/payroll-runs/${c.runId}/process`, 'POST', {
        body: { reviewVersion: 1 },
        key: randomUUID(),
      }),
      params(c.runId),
    )
    expectPrivateNoStore(scopedRes)
    expect(scopedRes.status).toBe(403)

    const actor = await fx.a.linked(true)
    await setLinkedMembership(fx.a, actor, 'hr_manager', true)
    const key = randomUUID()
    asUser(fx.a, actor.id, 'hr_manager', { accountId: actor.accountId })
    const first = await processRun(
      makeReq(`https://example.test/api/payroll-runs/${c.runId}/process`, 'POST', {
        body: { reviewVersion: 1 },
        key,
      }),
      params(c.runId),
    )
    expect(first.status).toBe(200)

    await setLinkedMembership(fx.a, actor, 'cashier', true)
    asUser(fx.a, actor.id, 'hr_manager', { accountId: actor.accountId })
    const replayAfterRevoke = await processRun(
      makeReq(`https://example.test/api/payroll-runs/${c.runId}/process`, 'POST', {
        body: { reviewVersion: 1 },
        key,
      }),
      params(c.runId),
    )
    expectPrivateNoStore(replayAfterRevoke)
    expect(replayAfterRevoke.status).toBe(403)
    expect(await replayAfterRevoke.text()).not.toContain(c.runId)
  })

  it('refuses cancelling a paid slip run with 409 PAYROLL_RUN_PAID and cancels draft with zero side effects', async () => {
    const p1 = allocatePeriod()
    const emp1 = await seedEmployee(fx.a, { baseSalary: '200.000' })
    const advId = await seedAdvance(fx.a, emp1, { balanceAmount: '20.000', installment: '10.000' })
    const c1 = await createSingleSlip(fx.a, emp1.profileId, p1)
    const proc1 = await processRun(
      makeReq(`https://example.test/api/payroll-runs/${c1.runId}/process`, 'POST', {
        body: { reviewVersion: 1 },
        key: randomUUID(),
      }),
      params(c1.runId),
    )
    expect(proc1.status).toBe(200)

    await q(
      fx.a,
      `UPDATE salary_slips SET paid_at = '2026-12-13T12:00:00Z', payment_reference = 'PAID-REF', payment_method = 'bank_transfer'
        WHERE tenant_id = $1 AND id = $2`,
      [fx.a.tenantId, c1.slipId],
    )
    const paidCancel = await cancelRun(
      makeReq(`https://example.test/api/payroll-runs/${c1.runId}/cancel`, 'POST', {
        body: { reviewVersion: 1, cancellationReason: 'try cancel paid' },
        key: randomUUID(),
      }),
      params(c1.runId),
    )
    expectPrivateNoStore(paidCancel)
    expect(paidCancel.status).toBe(409)
    expect((await readJson(paidCancel)).record.code).toBe('PAYROLL_RUN_PAID')
    expect((await runRow(fx.a, c1.runId))?.status).toBe('completed')
    expect((await advanceState(fx.a, advId))?.balance_amount).toBe('10.000')
    expect((await recoveryRowsForAdvance(fx.a, advId))[0]?.reversed_at).toBeNull()

    // Draft cancellation creates zero GL / allocation / recovery effects
    const p2 = allocatePeriod()
    const emp2 = await seedEmployee(fx.a, { baseSalary: '200.000' })
    const payoutId = await seedSalonStatement(fx.a, { userId: emp2.userId, period: p2, edition: 1, totalAmount: '15.000' })
    const c2 = await createSingleSlip(fx.a, emp2.profileId, p2)
    const draftCancel = await cancelRun(
      makeReq(`https://example.test/api/payroll-runs/${c2.runId}/cancel`, 'POST', {
        body: { reviewVersion: 1, cancellationReason: 'draft cancel' },
        key: randomUUID(),
      }),
      params(c2.runId),
    )
    expectPrivateNoStore(draftCancel)
    expect(draftCancel.status).toBe(200)
    expect((await readJson(draftCancel)).record.posting).toBeNull()
    expect(await glCountForRun(fx.a, c2.runId)).toBe(0)
    expect(await allocRowsForSlip(fx.a, c2.slipId)).toHaveLength(0)
    const [payoutRow] = await q<{ status: string }>(
      fx.a,
      'SELECT status::text FROM commission_payouts WHERE tenant_id = $1 AND id = $2',
      [fx.a.tenantId, payoutId],
    )
    expect(payoutRow?.status).toBe('approved')
  })

  it('enforces strict D4 accounting rules across process and cancel routes', async () => {
    // 1. Absent accounting_settings refuses atomically at BOTH zero & nonzero accrual for BOTH bulk & individual routes
    for (const baseSalary of ['0.000', '250.000'] as const) {
      for (const mode of ['bulk', 'individual'] as const) {
        const p = allocatePeriod()
        const emp = await seedEmployee(fx.a, { baseSalary })
        const advId = baseSalary === '0.000'
          ? null
          : await seedAdvance(fx.a, emp, { balanceAmount: '40.000', installment: '15.000' })
        const payoutId = baseSalary === '0.000'
          ? null
          : await seedSalonStatement(fx.a, { userId: emp.userId, period: p, edition: 1, totalAmount: '10.000' })
        const c = await createSingleSlip(fx.a, emp.profileId, p)
        try {
          await q(fx.a, 'DELETE FROM accounting_settings WHERE tenant_id = $1', [fx.a.tenantId])
          const res = mode === 'bulk'
            ? await processRun(
                makeReq(`https://example.test/api/payroll-runs/${c.runId}/process`, 'POST', {
                  body: { reviewVersion: 1 },
                  key: randomUUID(),
                }),
                params(c.runId),
              )
            : await submitSlip(
                makeReq(`https://example.test/api/salary-slips/${c.slipId}/submit`, 'POST', {
                  body: { reviewVersion: 1 },
                  key: randomUUID(),
                }),
                params(c.slipId),
              )
          expectPrivateNoStore(res)
          expect(res.status).toBe(409)
          expect((await readJson(res)).record.code).toBe('ACCOUNTING_CONFIGURATION_REQUIRED')
          expect((await runRow(fx.a, c.runId))?.status).toBe('draft')
          expect((await slipRow(fx.a, c.slipId))?.status).toBe('draft')
          expect(await allocRowsForSlip(fx.a, c.slipId)).toHaveLength(0)
          expect(await glCountForRun(fx.a, c.runId)).toBe(0)
          if (advId) {
            expect(await recoveryRowsForAdvance(fx.a, advId)).toHaveLength(0)
            expect((await advanceState(fx.a, advId))?.balance_amount).toBe('40.000')
          }
          if (payoutId) {
            const [pRow] = await q<{ status: string }>(
              fx.a,
              'SELECT status::text FROM commission_payouts WHERE tenant_id = $1 AND id = $2',
              [fx.a.tenantId, payoutId],
            )
            expect(pRow?.status).toBe('approved')
          }
        } finally {
          await resetDefaultAccountsA(true)
        }
      }
    }

    // 1b. null and non-boolean ('true') autoPostSales refuse at route level at zero & nonzero accrual for bulk & individual
    const origPostSalonPayrollRun = salonPayrollAccounting.postSalonPayrollRun
    for (const badValue of [null, 'true'] as unknown[]) {
      for (const baseSalary of ['0.000', '250.000'] as const) {
        for (const mode of ['bulk', 'individual'] as const) {
          const p = allocatePeriod()
          const emp = await seedEmployee(fx.a, { baseSalary })
          const advId = baseSalary === '0.000'
            ? null
            : await seedAdvance(fx.a, emp, { balanceAmount: '40.000', installment: '15.000' })
          const payoutId = baseSalary === '0.000'
            ? null
            : await seedSalonStatement(fx.a, { userId: emp.userId, period: p, edition: 1, totalAmount: '10.000' })
          const c = await createSingleSlip(fx.a, emp.profileId, p)
          const postSpy = jest
            .spyOn(salonPayrollAccounting, 'postSalonPayrollRun')
            .mockImplementation((tx, input, deps) =>
              origPostSalonPayrollRun(tx, input, {
                ...deps,
                readSettings: async () => ({ autoPostSales: badValue }),
              }),
            )
          try {
            const res = mode === 'bulk'
              ? await processRun(
                  makeReq(`https://example.test/api/payroll-runs/${c.runId}/process`, 'POST', {
                    body: { reviewVersion: 1 },
                    key: randomUUID(),
                  }),
                  params(c.runId),
                )
              : await submitSlip(
                  makeReq(`https://example.test/api/salary-slips/${c.slipId}/submit`, 'POST', {
                    body: { reviewVersion: 1 },
                    key: randomUUID(),
                  }),
                  params(c.slipId),
                )
            expect(postSpy).toHaveBeenCalledTimes(1)
            expectPrivateNoStore(res)
            expect(res.status).toBe(409)
            expect((await readJson(res)).record.code).toBe('ACCOUNTING_CONFIGURATION_REQUIRED')
            expect((await runRow(fx.a, c.runId))?.status).toBe('draft')
            expect((await slipRow(fx.a, c.slipId))?.status).toBe('draft')
            expect(await allocRowsForSlip(fx.a, c.slipId)).toHaveLength(0)
            expect(await glCountForRun(fx.a, c.runId)).toBe(0)
            if (advId) {
              expect(await recoveryRowsForAdvance(fx.a, advId)).toHaveLength(0)
              expect((await advanceState(fx.a, advId))?.balance_amount).toBe('40.000')
            }
            if (payoutId) {
              const [pRow] = await q<{ status: string }>(
                fx.a,
                'SELECT status::text FROM commission_payouts WHERE tenant_id = $1 AND id = $2',
                [fx.a.tenantId, payoutId],
              )
              expect(pRow?.status).toBe('approved')
            }
          } finally {
            postSpy.mockRestore()
          }
        }
      }
    }

    // 2. Explicit OFF records skipped_auto_post_off; flipping ON before cancel creates zero GL reversals
    {
      await resetDefaultAccountsA(false)
      const p = allocatePeriod()
      const emp = await seedEmployee(fx.a, { baseSalary: '250.000' })
      const c = await createSingleSlip(fx.a, emp.profileId, p)
      const proc = await processRun(
        makeReq(`https://example.test/api/payroll-runs/${c.runId}/process`, 'POST', {
          body: { reviewVersion: 1 },
          key: randomUUID(),
        }),
        params(c.runId),
      )
      expect(proc.status).toBe(200)
      const posting = asRecord((await readJson(proc)).record.posting)
      expect(posting.outcome).toBe('skipped_auto_post_off')
      expect(posting.reason).toBe('posting skipped: auto-post off')
      expect(await glCountForRun(fx.a, c.runId)).toBe(0)

      await resetDefaultAccountsA(true)
      const canc = await cancelRun(
        makeReq(`https://example.test/api/payroll-runs/${c.runId}/cancel`, 'POST', {
          body: { reviewVersion: 1, cancellationReason: 'off then on' },
          key: randomUUID(),
        }),
        params(c.runId),
      )
      expect(canc.status).toBe(200)
      expect(await glCountForRun(fx.a, c.runId)).toBe(0)
    }

    // 3. ON zero accrual records distinct zero_accrual without voucher and cancels with zero GL entries
    {
      await resetDefaultAccountsA(true)
      const p = allocatePeriod()
      const emp = await seedEmployee(fx.a, { baseSalary: '0.000' })
      const c = await createSingleSlip(fx.a, emp.profileId, p)
      const proc = await processRun(
        makeReq(`https://example.test/api/payroll-runs/${c.runId}/process`, 'POST', {
          body: { reviewVersion: 1 },
          key: randomUUID(),
        }),
        params(c.runId),
      )
      expect(proc.status).toBe(200)
      const posting = asRecord((await readJson(proc)).record.posting)
      expect(posting.outcome).toBe('zero_accrual')
      expect(posting.reason).toBe('posting skipped: zero accrual')
      expect(posting.voucher).toBeNull()
      expect(await glCountForRun(fx.a, c.runId)).toBe(0)

      const cancelZero = await cancelRun(
        makeReq(`https://example.test/api/payroll-runs/${c.runId}/cancel`, 'POST', {
          body: { reviewVersion: 1, cancellationReason: 'cancel zero accrual' },
          key: randomUUID(),
        }),
        params(c.runId),
      )
      expectPrivateNoStore(cancelZero)
      expect(cancelZero.status).toBe(200)
      const cancelledZero = await readJson(cancelZero)
      expect(cancelledZero.record.status).toBe('cancelled')
      expect(asRecord(cancelledZero.record.posting)).toMatchObject({
        outcome: 'zero_accrual',
        reversal: null,
      })
      expect(await glCountForRun(fx.a, c.runId)).toBe(0)
    }

    // 3b. Route-level atomic rollback when createExactGLEntries returns [] or null -> 500 PAYROLL_POSTING_FAILED
    for (const badReturn of [[] as string[], null as unknown as string[]]) {
      await resetDefaultAccountsA(true)
      const p = allocatePeriod()
      const emp = await seedEmployee(fx.a, { baseSalary: '300.000' })
      const advId = await seedAdvance(fx.a, emp, { balanceAmount: '40.000', installment: '15.000' })
      const payoutId = await seedSalonStatement(fx.a, { userId: emp.userId, period: p, edition: 1, totalAmount: '10.000' })
      const c = await createSingleSlip(fx.a, emp.profileId, p)
      const glSpy = jest.spyOn(gl, 'createExactGLEntries').mockResolvedValueOnce(badReturn)
      try {
        const res = await processRun(
          makeReq(`https://example.test/api/payroll-runs/${c.runId}/process`, 'POST', {
            body: { reviewVersion: 1 },
            key: randomUUID(),
          }),
          params(c.runId),
        )
        expect(glSpy).toHaveBeenCalledTimes(1)
        expectPrivateNoStore(res)
        expect(res.status).toBe(500)
        expect((await readJson(res)).record.code).toBe('PAYROLL_POSTING_FAILED')
        expect(await allocRowsForSlip(fx.a, c.slipId)).toHaveLength(0)
        expect(await recoveryRowsForAdvance(fx.a, advId)).toHaveLength(0)
        expect(await advanceState(fx.a, advId)).toEqual({
          status: 'disbursed',
          recovered_amount: '0.000',
          balance_amount: '40.000',
        })
        expect(await slipRow(fx.a, c.slipId)).toMatchObject({
          status: 'draft',
          submitted_at: null,
        })
        expect(await runRow(fx.a, c.runId)).toMatchObject({
          status: 'draft',
          posting: null,
        })
        expect(await glCountForRun(fx.a, c.runId)).toBe(0)
        const [pRow] = await q<{ status: string }>(
          fx.a,
          'SELECT status::text FROM commission_payouts WHERE tenant_id = $1 AND id = $2',
          [fx.a.tenantId, payoutId],
        )
        expect(pRow?.status).toBe('approved')
      } finally {
        glSpy.mockRestore()
      }
    }

    // 4. Closed fiscal year rolls back atomically (advance balance unchanged, zero allocs, zero GL)
    {
      const closedFy = await seedFiscalYear(fx.a, {
        startDate: '2026-01-01',
        endDate: '2026-12-31',
        isClosed: true,
        name: 'FY-CLOSED-ROUTE',
      })
      await setAccountingSettings(fx.a, {
        autoPostSales: true,
        fiscalYearId: closedFy,
        salaryExpenseId: accountsA.salaryExpenseId,
        salaryPayableId: accountsA.salaryPayableId,
        employerContributionExpenseId: accountsA.employerContributionExpenseId,
        statutoryPayableId: accountsA.statutoryPayableId,
        employeeAdvanceId: accountsA.employeeAdvanceId,
      })
      const p = allocatePeriod()
      const emp = await seedEmployee(fx.a, { baseSalary: '300.000' })
      const advId = await seedAdvance(fx.a, emp, { balanceAmount: '40.000', installment: '15.000' })
      const payoutId = await seedSalonStatement(fx.a, { userId: emp.userId, period: p, edition: 1, totalAmount: '10.000' })
      const c = await createSingleSlip(fx.a, emp.profileId, p)
      const res = await processRun(
        makeReq(`https://example.test/api/payroll-runs/${c.runId}/process`, 'POST', {
          body: { reviewVersion: 1 },
          key: randomUUID(),
        }),
        params(c.runId),
      )
      expect(res.status).toBe(409)
      expect((await readJson(res)).record.code).toBe('ACCOUNTING_PERIOD_CLOSED')
      expect((await runRow(fx.a, c.runId))?.status).toBe('draft')
      expect((await advanceState(fx.a, advId))?.balance_amount).toBe('40.000')
      expect(await recoveryRowsForAdvance(fx.a, advId)).toHaveLength(0)
      expect(await allocRowsForSlip(fx.a, c.slipId)).toHaveLength(0)
      expect(await glCountForRun(fx.a, c.runId)).toBe(0)
      const [pRow] = await q<{ status: string }>(
        fx.a,
        'SELECT status::text FROM commission_payouts WHERE tenant_id = $1 AND id = $2',
        [fx.a.tenantId, payoutId],
      )
      expect(pRow?.status).toBe('approved')
    }

    // 5. Missing account mapping rolls back atomically
    {
      await setAccountingSettings(fx.a, {
        autoPostSales: true,
        fiscalYearId: accountsA.fiscalYearId,
        salaryExpenseId: accountsA.salaryExpenseId,
        salaryPayableId: null,
        employerContributionExpenseId: accountsA.employerContributionExpenseId,
        statutoryPayableId: accountsA.statutoryPayableId,
        employeeAdvanceId: accountsA.employeeAdvanceId,
      })
      const p = allocatePeriod()
      const emp = await seedEmployee(fx.a, { baseSalary: '300.000' })
      const advId = await seedAdvance(fx.a, emp, { balanceAmount: '40.000', installment: '15.000' })
      const c = await createSingleSlip(fx.a, emp.profileId, p)
      const res = await processRun(
        makeReq(`https://example.test/api/payroll-runs/${c.runId}/process`, 'POST', {
          body: { reviewVersion: 1 },
          key: randomUUID(),
        }),
        params(c.runId),
      )
      expect(res.status).toBe(409)
      expect((await readJson(res)).record.code).toBe('ACCOUNTING_CONFIGURATION_REQUIRED')
      expect((await runRow(fx.a, c.runId))?.status).toBe('draft')
      expect((await advanceState(fx.a, advId))?.balance_amount).toBe('40.000')
      expect(await glCountForRun(fx.a, c.runId)).toBe(0)
    }

    // 6. Flipping auto_post_sales ON -> OFF before cancel still reverses posted GL once from frozen Run.posting
    {
      await resetDefaultAccountsA(true)
      const p = allocatePeriod()
      const emp = await seedEmployee(fx.a, { baseSalary: '200.000' })
      const c = await createSingleSlip(fx.a, emp.profileId, p)
      const proc = await processRun(
        makeReq(`https://example.test/api/payroll-runs/${c.runId}/process`, 'POST', {
          body: { reviewVersion: 1 },
          key: randomUUID(),
        }),
        params(c.runId),
      )
      expect(proc.status).toBe(200)
      const postedCount = await glCountForRun(fx.a, c.runId)
      expect(postedCount).toBeGreaterThan(0)

      await resetDefaultAccountsA(false)
      const canc = await cancelRun(
        makeReq(`https://example.test/api/payroll-runs/${c.runId}/cancel`, 'POST', {
          body: { reviewVersion: 1, cancellationReason: 'on then off' },
          key: randomUUID(),
        }),
        params(c.runId),
      )
      expect(canc.status).toBe(200)
      expect(await glCountForRun(fx.a, c.runId)).toBe(postedCount * 2)
    }

    // 7. Cancellation rollback when GL reversal fails (closed fiscal year and missing GL row)
    {
      const tempFy = await seedFiscalYear(fx.a, {
        startDate: '2026-01-01',
        endDate: '2026-12-31',
        isClosed: false,
        name: `FY-CANCEL-FAIL-${randomUUID().slice(0, 6)}`,
      })
      await setAccountingSettings(fx.a, {
        autoPostSales: true,
        fiscalYearId: tempFy,
        salaryExpenseId: accountsA.salaryExpenseId,
        salaryPayableId: accountsA.salaryPayableId,
        employerContributionExpenseId: accountsA.employerContributionExpenseId,
        statutoryPayableId: accountsA.statutoryPayableId,
        employeeAdvanceId: accountsA.employeeAdvanceId,
      })
      const pClosed = allocatePeriod()
      const empClosed = await seedEmployee(fx.a, { baseSalary: '300.000' })
      const advClosed = await seedAdvance(fx.a, empClosed, { balanceAmount: '40.000', installment: '15.000' })
      await seedSalonStatement(fx.a, { userId: empClosed.userId, period: pClosed, edition: 1, totalAmount: '10.000' })
      const cClosed = await createSingleSlip(fx.a, empClosed.profileId, pClosed)
      const procClosed = await processRun(
        makeReq(`https://example.test/api/payroll-runs/${cClosed.runId}/process`, 'POST', {
          body: { reviewVersion: 1 },
          key: randomUUID(),
        }),
        params(cClosed.runId),
      )
      expect(procClosed.status).toBe(200)
      const closedPostedCount = await glCountForRun(fx.a, cClosed.runId)
      expect(closedPostedCount).toBeGreaterThan(0)

      await q(fx.a, 'UPDATE fiscal_years SET is_closed = true WHERE tenant_id = $1 AND id = $2', [
        fx.a.tenantId,
        tempFy,
      ])
      const cancelClosed = await cancelRun(
        makeReq(`https://example.test/api/payroll-runs/${cClosed.runId}/cancel`, 'POST', {
          body: { reviewVersion: 1, cancellationReason: 'fy closed before cancel' },
          key: randomUUID(),
        }),
        params(cClosed.runId),
      )
      expectPrivateNoStore(cancelClosed)
      expect(cancelClosed.status).toBe(409)
      expect((await readJson(cancelClosed)).record.code).toBe('ACCOUNTING_PERIOD_CLOSED')
      expect((await runRow(fx.a, cClosed.runId))?.status).toBe('completed')
      expect((await slipRow(fx.a, cClosed.slipId))?.status).toBe('submitted')
      expect((await allocRowsForSlip(fx.a, cClosed.slipId)).every((row) => row.released_at === null)).toBe(true)
      expect((await recoveryRowsForAdvance(fx.a, advClosed)).every((row) => row.reversed_at === null)).toBe(true)
      expect(await advanceState(fx.a, advClosed)).toEqual({
        status: 'partially_recovered',
        recovered_amount: '15.000',
        balance_amount: '25.000',
      })
      expect(await glCountForRun(fx.a, cClosed.runId)).toBe(closedPostedCount)

      await resetDefaultAccountsA(true)
      const pMissing = allocatePeriod()
      const empMissing = await seedEmployee(fx.a, { baseSalary: '300.000' })
      const advMissing = await seedAdvance(fx.a, empMissing, { balanceAmount: '40.000', installment: '15.000' })
      await seedSalonStatement(fx.a, { userId: empMissing.userId, period: pMissing, edition: 1, totalAmount: '10.000' })
      const cMissing = await createSingleSlip(fx.a, empMissing.profileId, pMissing)
      const procMissing = await processRun(
        makeReq(`https://example.test/api/payroll-runs/${cMissing.runId}/process`, 'POST', {
          body: { reviewVersion: 1 },
          key: randomUUID(),
        }),
        params(cMissing.runId),
      )
      expect(procMissing.status).toBe(200)
      const missingPosting = asRecord((await readJson(procMissing)).record.posting)
      const missingEntryIds = missingPosting.entryIds as string[]
      expect(missingEntryIds.length).toBeGreaterThan(0)
      await q(fx.a, 'DELETE FROM gl_entries WHERE tenant_id = $1 AND id = $2', [
        fx.a.tenantId,
        missingEntryIds[0],
      ])

      const cancelMissing = await cancelRun(
        makeReq(`https://example.test/api/payroll-runs/${cMissing.runId}/cancel`, 'POST', {
          body: { reviewVersion: 1, cancellationReason: 'missing gl row' },
          key: randomUUID(),
        }),
        params(cMissing.runId),
      )
      expectPrivateNoStore(cancelMissing)
      expect(cancelMissing.status).toBe(500)
      expect((await readJson(cancelMissing)).record.code).toBe('PAYROLL_REVERSAL_FAILED')
      expect((await runRow(fx.a, cMissing.runId))?.status).toBe('completed')
      expect((await slipRow(fx.a, cMissing.slipId))?.status).toBe('submitted')
      expect((await allocRowsForSlip(fx.a, cMissing.slipId)).every((row) => row.released_at === null)).toBe(true)
      expect((await recoveryRowsForAdvance(fx.a, advMissing)).every((row) => row.reversed_at === null)).toBe(true)
      expect(await advanceState(fx.a, advMissing)).toEqual({
        status: 'partially_recovered',
        recovered_amount: '15.000',
        balance_amount: '25.000',
      })
      expect(await glCountForRun(fx.a, cMissing.runId)).toBe(missingEntryIds.length - 1)
    }

    // 8. Multi-slip bulk run (2 employees) completes and cancels cleanly
    {
      await resetDefaultAccountsA(true)
      const dept = `bulk-2-${randomUUID().slice(0, 8)}`
      const period = allocatePeriod()
      const emp1 = await seedEmployee(fx.a, { department: dept, baseSalary: '300.000' })
      const emp2 = await seedEmployee(fx.a, { department: dept, baseSalary: '250.000' })
      const adv1 = await seedAdvance(fx.a, emp1, { balanceAmount: '40.000', installment: '15.000' })
      const adv2 = await seedAdvance(fx.a, emp2, { balanceAmount: '30.000', installment: '10.000' })
      const payout1 = await seedSalonStatement(fx.a, { userId: emp1.userId, period, edition: 1, totalAmount: '20.000' })
      const payout2 = await seedSalonStatement(fx.a, { userId: emp2.userId, period, edition: 1, totalAmount: '15.000' })

      const bulk = await createRunForDept(fx.a, period, dept)
      expect(bulk.slips).toHaveLength(2)
      const slip1 = bulk.slips.find((s) => s.userId === emp1.userId)
      const slip2 = bulk.slips.find((s) => s.userId === emp2.userId)
      if (!slip1 || !slip2) throw new Error('Expected both employee slips in bulk run')
      const slip1Id = String(slip1.id)
      const slip2Id = String(slip2.id)

      const procBulk = await processRun(
        makeReq(`https://example.test/api/payroll-runs/${bulk.runId}/process`, 'POST', {
          body: { reviewVersion: 1 },
          key: randomUUID(),
        }),
        params(bulk.runId),
      )
      expectPrivateNoStore(procBulk)
      expect(procBulk.status).toBe(200)
      const procBulkBody = await readJson(procBulk)
      expect(procBulkBody.record.status).toBe('completed')
      expect(procBulkBody.record.submittedSlips).toBe(2)

      expect((await slipRow(fx.a, slip1Id))?.status).toBe('submitted')
      expect((await slipRow(fx.a, slip2Id))?.status).toBe('submitted')
      expect((await allocRowsForSlip(fx.a, slip1Id)).map((r) => r.payout_id)).toEqual([payout1])
      expect((await allocRowsForSlip(fx.a, slip2Id)).map((r) => r.payout_id)).toEqual([payout2])
      expect(await advanceState(fx.a, adv1)).toEqual({
        status: 'partially_recovered',
        recovered_amount: '15.000',
        balance_amount: '25.000',
      })
      expect(await advanceState(fx.a, adv2)).toEqual({
        status: 'partially_recovered',
        recovered_amount: '10.000',
        balance_amount: '20.000',
      })
      const bulkPostedCount = await glCountForRun(fx.a, bulk.runId)
      expect(bulkPostedCount).toBeGreaterThan(0)

      const cancelBulk = await cancelRun(
        makeReq(`https://example.test/api/payroll-runs/${bulk.runId}/cancel`, 'POST', {
          body: { reviewVersion: 1, cancellationReason: 'cancel multi-slip bulk run' },
          key: randomUUID(),
        }),
        params(bulk.runId),
      )
      expectPrivateNoStore(cancelBulk)
      expect(cancelBulk.status).toBe(200)
      const cancelBulkBody = await readJson(cancelBulk)
      expect(cancelBulkBody.record.status).toBe('cancelled')
      expect(cancelBulkBody.record.cancelledSlips).toBe(2)
      expect((await slipRow(fx.a, slip1Id))?.status).toBe('cancelled')
      expect((await slipRow(fx.a, slip2Id))?.status).toBe('cancelled')
      expect((await allocRowsForSlip(fx.a, slip1Id)).every((r) => r.released_at !== null)).toBe(true)
      expect((await allocRowsForSlip(fx.a, slip2Id)).every((r) => r.released_at !== null)).toBe(true)
      expect((await recoveryRowsForAdvance(fx.a, adv1)).every((r) => r.reversed_at !== null)).toBe(true)
      expect((await recoveryRowsForAdvance(fx.a, adv2)).every((r) => r.reversed_at !== null)).toBe(true)
      expect(await advanceState(fx.a, adv1)).toEqual({
        status: 'disbursed',
        recovered_amount: '0.000',
        balance_amount: '40.000',
      })
      expect(await advanceState(fx.a, adv2)).toEqual({
        status: 'disbursed',
        recovered_amount: '0.000',
        balance_amount: '30.000',
      })
      const bulkAfterCancelRows = await q<{ debit: string; credit: string }>(
        fx.a,
        `SELECT debit::text, credit::text FROM gl_entries WHERE tenant_id = $1 AND voucher_type = 'payroll_run' AND voucher_id = $2`,
        [fx.a.tenantId, bulk.runId],
      )
      expect(bulkAfterCancelRows).toHaveLength(bulkPostedCount * 2)
      const netDebit = bulkAfterCancelRows.reduce((sum, row) => sum + Number(row.debit) - Number(row.credit), 0)
      expect(netDebit).toBeCloseTo(0, 6)
    }
  })

  it('refuses legacy salon drafts, keeps retail legacy routes working, and rejects invalid headers/bodies with strict validation', async () => {
    // 1. Legacy salon draft (review_version = null, evidence = null) -> 409 SALON_PAYROLL_WORKFLOW_REQUIRED
    const legacyRunId = randomUUID()
    const legacySlipId = randomUUID()
    const emp = await seedEmployee(fx.a)
    await q(
      fx.a,
      `INSERT INTO payroll_runs (id, tenant_id, run_no, payroll_year, payroll_month, status, review_version, created_by)
       VALUES ($1, $2, $3, 2019, 6, 'draft', NULL, $4)`,
      [legacyRunId, fx.a.tenantId, `PR-LEG-${legacyRunId.slice(0, 6)}`, fx.a.owner],
    )
    await q(
      fx.a,
      `INSERT INTO salary_slips (
         id, tenant_id, slip_no, employee_profile_id, user_id, employee_name,
         payroll_year, payroll_month, start_date, end_date, base_salary, status, payroll_run_id, evidence, created_by
       ) VALUES (
         $1, $2, $3, $4, $5, 'Legacy Stylist',
         2019, 6, '2019-06-01', '2019-06-30', '300.000', 'draft', $6, NULL, $7
       )`,
      [legacySlipId, fx.a.tenantId, `SAL-LEG-${legacySlipId.slice(0, 6)}`, emp.profileId, emp.userId, legacyRunId, fx.a.owner],
    )
    asOwner(fx.a)
    const legacyProc = await processRun(
      makeReq(`https://example.test/api/payroll-runs/${legacyRunId}/process`, 'POST'),
      params(legacyRunId),
    )
    expectPrivateNoStore(legacyProc)
    expect(legacyProc.status).toBe(409)
    expect((await readJson(legacyProc)).record.code).toBe('SALON_PAYROLL_WORKFLOW_REQUIRED')

    const legacySub = await submitSlip(
      makeReq(`https://example.test/api/salary-slips/${legacySlipId}/submit`, 'POST'),
      params(legacySlipId),
    )
    expectPrivateNoStore(legacySub)
    expect(legacySub.status).toBe(409)
    expect((await readJson(legacySub)).record.code).toBe('SALON_PAYROLL_WORKFLOW_REQUIRED')

    // 2. Strict payload / Idempotency-Key validation -> 400 / 422
    const p = allocatePeriod()
    const created = await createSingleSlip(fx.a, emp.profileId, p)
    const missingKey = await processRun(
      makeReq(`https://example.test/api/payroll-runs/${created.runId}/process`, 'POST', {
        body: { reviewVersion: 1 },
      }),
      params(created.runId),
    )
    expectPrivateNoStore(missingKey)
    expect(missingKey.status).toBe(400)

    const badKey = await processRun(
      makeReq(`https://example.test/api/payroll-runs/${created.runId}/process`, 'POST', {
        body: { reviewVersion: 1 },
        key: 'bad key with spaces!!',
      }),
      params(created.runId),
    )
    expectPrivateNoStore(badKey)
    expect(badKey.status).toBe(400)

    const extraField = await processRun(
      makeReq(`https://example.test/api/payroll-runs/${created.runId}/process`, 'POST', {
        body: { reviewVersion: 1, netPay: '999.000' },
        key: randomUUID(),
      }),
      params(created.runId),
    )
    expectPrivateNoStore(extraField)
    expect(extraField.status).toBe(400)

    const sharedKey = randomUUID()
    const okProc = await processRun(
      makeReq(`https://example.test/api/payroll-runs/${created.runId}/process`, 'POST', {
        body: { reviewVersion: 1 },
        key: sharedKey,
      }),
      params(created.runId),
    )
    expect(okProc.status).toBe(200)
    const mismatch = await processRun(
      makeReq(`https://example.test/api/payroll-runs/${created.runId}/process`, 'POST', {
        body: { reviewVersion: 2 },
        key: sharedKey,
      }),
      params(created.runId),
    )
    expectPrivateNoStore(mismatch)
    expect(mismatch.status).toBe(422)

    // 3. Retail tenant keeps legacy process/cancel/submit working
    const retailTenantId = randomUUID()
    const retailOwnerId = randomUUID()
    const retailEmpUserId = randomUUID()
    const retailProfileId = randomUUID()
    const retailRunId = randomUUID()
    const retailSlipId = randomUUID()
    const retailStandaloneSlipId = randomUUID()
    await fx.pg.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO tenants (id, slug, name, email, business_type, currency, timezone, status)
         VALUES ($1, $2, 'Retail Co', $3, 'retail', 'KWD', 'UTC', 'active')`,
        [retailTenantId, `retail-${retailTenantId.slice(0, 8)}`, `retail-${retailTenantId.slice(0, 8)}@example.test`],
      )
      await tx.query(`SELECT set_config('app.tenant_id', $1, true)`, [retailTenantId])
      await tx.query(`SELECT set_config('app.branch_ids', '*', true)`)
      await tx.query(
        `INSERT INTO users (id, tenant_id, email, password_hash, full_name, role, access_mode, is_active)
         VALUES ($1, $3, $4, $5, 'Retail Owner', 'owner', 'company', true),
                ($2, $3, $6, $5, 'Retail Staff', 'cashier', 'company', true)`,
        [
          retailOwnerId,
          retailEmpUserId,
          retailTenantId,
          `own-${retailOwnerId}@example.test`,
          randomUUID(),
          `stf-${retailEmpUserId}@example.test`,
        ],
      )
      await tx.query(
        `INSERT INTO employee_profiles (id, tenant_id, user_id, base_salary, salary_frequency, employment_status)
         VALUES ($1, $2, $3, '200.000', 'monthly', 'active')`,
        [retailProfileId, retailTenantId, retailEmpUserId],
      )
      await tx.query(
        `INSERT INTO accounting_settings (id, tenant_id, auto_post_sales, auto_post_purchases)
         VALUES ($1, $2, false, false)`,
        [randomUUID(), retailTenantId],
      )
      await tx.query(
        `INSERT INTO payroll_runs (id, tenant_id, run_no, payroll_year, payroll_month, status, review_version, created_by)
         VALUES ($1, $2, $3, 2026, 8, 'draft', NULL, $4)`,
        [retailRunId, retailTenantId, `PR-RET-${retailRunId.slice(0, 6)}`, retailOwnerId],
      )
      await tx.query(
        `INSERT INTO salary_slips (
           id, tenant_id, slip_no, employee_profile_id, user_id, employee_name,
           payroll_year, payroll_month, start_date, end_date, base_salary, gross_pay, net_pay, status, payroll_run_id, evidence, created_by
         ) VALUES
           ($1, $3, $4, $6, $7, 'Retail Staff', 2026, 8, '2026-08-01', '2026-08-31', '200.000', '200.000', '200.000', 'draft', $8, NULL, $9),
           ($2, $3, $5, $6, $7, 'Retail Staff', 2026, 9, '2026-09-01', '2026-09-30', '200.000', '200.000', '200.000', 'draft', NULL, NULL, $9)`,
        [
          retailSlipId,
          retailStandaloneSlipId,
          retailTenantId,
          `SAL-R1-${retailSlipId.slice(0, 6)}`,
          `SAL-R2-${retailStandaloneSlipId.slice(0, 6)}`,
          retailProfileId,
          retailEmpUserId,
          retailRunId,
          retailOwnerId,
        ],
      )
    })

    const retailSession = {
      user: {
        id: retailOwnerId,
        tenantId: retailTenantId,
        role: 'owner',
        businessType: 'retail' as const,
        isOwner: true,
      },
    } as Awaited<ReturnType<typeof authWithCompany>>
    jest.mocked(authWithCompany).mockResolvedValue(retailSession)
    jest.mocked(resolveUserIdRequired).mockResolvedValue(retailOwnerId)
    jest.mocked(broadcastChange).mockClear()

    const retailProc = await processRun(
      makeReq(`https://example.test/api/payroll-runs/${retailRunId}/process`, 'POST'),
      params(retailRunId),
    )
    expect(retailProc.status).toBe(200)
    expect((await readJson(retailProc)).record.status).toBe('completed')

    const retailCancel = await cancelRun(
      makeReq(`https://example.test/api/payroll-runs/${retailRunId}/cancel`, 'POST', {
        body: { cancellationReason: 'retail cancel ok' },
      }),
      params(retailRunId),
    )
    expect(retailCancel.status).toBe(200)
    expect((await readJson(retailCancel)).record.status).toBe('cancelled')

    const retailSub = await submitSlip(
      makeReq(`https://example.test/api/salary-slips/${retailStandaloneSlipId}/submit`, 'POST'),
      params(retailStandaloneSlipId),
    )
    expect(retailSub.status).toBe(200)
    expect((await readJson(retailSub)).record.status).toBe('submitted')
  })
})

interface AdvanceVoucherInput {
  fiscalYearId: string
  debitAccountId: string
  creditAccountId: string
  voucherNumber?: string
  postingDate?: string
  amount?: string
}

async function advanceCancelState(c: Company, advanceId: string) {
  const [row] = await q<{
    status: string
    cancelled_at: string | null
    cancelled_by: string | null
    cancellation_reason: string | null
    recovered_amount: string
    balance_amount: string
  }>(
    c,
    `SELECT status::text, cancelled_at::text, cancelled_by, cancellation_reason,
            recovered_amount::text, balance_amount::text
       FROM employee_advances
      WHERE tenant_id = $1 AND id = $2`,
    [c.tenantId, advanceId],
  )
  return row
}

async function advanceVoucherRows(c: Company, advanceId: string) {
  return q<{
    id: string
    account_id: string
    debit: string
    credit: string
    voucher_number: string | null
    remarks: string | null
    fiscal_year_id: string | null
  }>(
    c,
    `SELECT id, account_id, debit::text, credit::text, voucher_number, remarks, fiscal_year_id
       FROM gl_entries
      WHERE tenant_id = $1 AND voucher_type = 'employee_advance' AND voucher_id = $2
      ORDER BY created_at, id`,
    [c.tenantId, advanceId],
  )
}

async function seedAdvanceVoucher(
  c: Company,
  advanceId: string,
  input: AdvanceVoucherInput,
): Promise<{ voucherNumber: string; postingDate: string; amount: string }> {
  const voucherNumber = input.voucherNumber ?? `ADV-${advanceId.slice(0, 8)}`
  const postingDate = input.postingDate ?? '2026-06-15'
  const amount = input.amount ?? '40.000'
  await q(
    c,
    `INSERT INTO gl_entries (
       tenant_id, posting_date, account_id, debit, credit,
       voucher_type, voucher_id, voucher_number, is_opening, fiscal_year_id
     ) VALUES
       ($1, $2::date, $3, $7::numeric, '0.000', 'employee_advance', $5, $6, false, $8::uuid),
       ($1, $2::date, $4, '0.000', $7::numeric, 'employee_advance', $5, $6, false, $8::uuid)`,
    [
      c.tenantId,
      postingDate,
      input.debitAccountId,
      input.creditAccountId,
      advanceId,
      voucherNumber,
      amount,
      input.fiscalYearId,
    ],
  )
  return { voucherNumber, postingDate, amount }
}

async function seedAlreadyReversedAdvanceVoucher(
  c: Company,
  advanceId: string,
  input: AdvanceVoucherInput,
): Promise<void> {
  const { voucherNumber, postingDate, amount } = await seedAdvanceVoucher(c, advanceId, input)
  await q(
    c,
    `INSERT INTO gl_entries (
       tenant_id, posting_date, account_id, debit, credit,
       voucher_type, voucher_id, voucher_number, remarks, is_opening, fiscal_year_id
     ) VALUES
       ($1, $2::date, $3, '0.000', $7::numeric, 'employee_advance', $5, $6, $9, false, $8::uuid),
       ($1, $2::date, $4, $7::numeric, '0.000', 'employee_advance', $5, $6, $9, false, $8::uuid)`,
    [
      c.tenantId,
      postingDate,
      input.debitAccountId,
      input.creditAccountId,
      advanceId,
      `REV-${voucherNumber}`,
      amount,
      input.fiscalYearId,
      `Reversal: Advance disbursed ${advanceId}`,
    ],
  )
}

describe('employee advance cancellation semantics (033 payroll corrections F5)', () => {
  it('returns 409 GL_FISCAL_YEAR_CLOSED, rolls back and broadcasts nothing, then succeeds after reopening the year', async () => {
    const emp = await seedEmployee(fx.a, { baseSalary: '300.000' })
    const advanceId = await seedAdvance(fx.a, emp, { balanceAmount: '40.000', installment: '15.000' })
    const fiscalYearName = `FY-CLOSED-${randomUUID().slice(0, 8)}`
    const closedYearId = await seedFiscalYear(fx.a, {
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      isClosed: true,
      name: fiscalYearName,
    })
    const debitAccountId = await seedAccount(fx.a, 'Advance Receivable', 'asset', 'current_asset')
    const creditAccountId = await seedAccount(fx.a, 'Advance Cash', 'asset', 'current_asset')
    await seedAdvanceVoucher(fx.a, advanceId, {
      fiscalYearId: closedYearId,
      debitAccountId,
      creditAccountId,
      postingDate: '2026-06-15',
    })
    const voucherRowsBefore = await advanceVoucherRows(fx.a, advanceId)
    expect(voucherRowsBefore).toHaveLength(2)

    jest.mocked(logAndBroadcast).mockClear()
    jest.mocked(logError).mockClear()
    asOwner(fx.a)

    const blocked = await cancelAdvance(
      makeReq(`https://example.test/api/employee-advances/${advanceId}/cancel`, 'POST', {
        body: { cancellationReason: 'closed year blocks cancel' },
      }),
      params(advanceId),
    )
    expect(blocked.status).toBe(409)
    expectPrivateNoStore(blocked)
    expect(await readJson(blocked)).toMatchObject({
      record: {
        error: `Cannot post to closed fiscal year "${fiscalYearName}". Reopen the fiscal year first.`,
        code: 'GL_FISCAL_YEAR_CLOSED',
      },
    })
    expect(await advanceCancelState(fx.a, advanceId)).toMatchObject({
      status: 'disbursed',
      cancelled_at: null,
      cancelled_by: null,
      cancellation_reason: null,
      recovered_amount: '0.000',
      balance_amount: '40.000',
    })
    expect(await advanceVoucherRows(fx.a, advanceId)).toEqual(voucherRowsBefore)
    expect(jest.mocked(logAndBroadcast)).not.toHaveBeenCalled()
    expect(
      jest.mocked(logError).mock.calls.some(([source]) => source === 'api/employee-advances/[id]/cancel'),
    ).toBe(false)

    await q(fx.a, 'UPDATE fiscal_years SET is_closed = false WHERE tenant_id = $1 AND id = $2', [
      fx.a.tenantId,
      closedYearId,
    ])
    jest.mocked(logAndBroadcast).mockClear()
    const retry = await cancelAdvance(
      makeReq(`https://example.test/api/employee-advances/${advanceId}/cancel`, 'POST', {
        body: { cancellationReason: 'reopened year retry' },
      }),
      params(advanceId),
    )
    expect(retry.status).toBe(200)
    const retryBody = await readJson(retry)
    expect(retryBody.record).toMatchObject({
      id: advanceId,
      status: 'cancelled',
      cancellationReason: 'reopened year retry',
    })
    expect(await advanceCancelState(fx.a, advanceId)).toMatchObject({
      status: 'cancelled',
      cancelled_by: fx.a.owner,
      cancellation_reason: 'reopened year retry',
    })
    expect((await advanceCancelState(fx.a, advanceId))?.cancelled_at).not.toBeNull()

    const voucherRowsAfter = await advanceVoucherRows(fx.a, advanceId)
    expect(voucherRowsAfter).toHaveLength(4)
    const reversalRows = voucherRowsAfter.filter((row) =>
      Boolean(row.remarks?.startsWith('Reversal:') && row.voucher_number?.startsWith('REV-')),
    )
    expect(reversalRows).toHaveLength(2)
    expect(reversalRows.reduce((sum, row) => sum + Number(row.debit), 0)).toBe(40)
    expect(reversalRows.reduce((sum, row) => sum + Number(row.credit), 0)).toBe(40)
    const debitAccountReversal = reversalRows.find((row) => row.account_id === debitAccountId)
    const creditAccountReversal = reversalRows.find((row) => row.account_id === creditAccountId)
    expect(debitAccountReversal).toMatchObject({ debit: '0.000', credit: '40.000' })
    expect(creditAccountReversal).toMatchObject({ debit: '40.000', credit: '0.000' })
    expect(jest.mocked(logAndBroadcast)).toHaveBeenCalledWith(
      fx.a.tenantId,
      'employee-advance',
      'updated',
      advanceId,
    )
    expect(jest.mocked(logAndBroadcast)).toHaveBeenCalledWith(
      fx.a.tenantId,
      'gl-entry',
      'updated',
      advanceId,
    )
  })

  it('returns 400 GL_FISCAL_YEAR_NOT_FOUND for a foreign-company fiscal year and rolls back', async () => {
    const emp = await seedEmployee(fx.a, { baseSalary: '300.000' })
    const advanceId = await seedAdvance(fx.a, emp, { balanceAmount: '40.000', installment: '15.000' })
    const foreignYearId = await seedFiscalYear(fx.b, {
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      isClosed: false,
      name: `FOREIGN-FY-${randomUUID().slice(0, 8)}`,
    })
    const debitAccountId = await seedAccount(fx.a, 'Advance Receivable', 'asset', 'current_asset')
    const creditAccountId = await seedAccount(fx.a, 'Advance Cash', 'asset', 'current_asset')
    await seedAdvanceVoucher(fx.a, advanceId, {
      fiscalYearId: foreignYearId,
      debitAccountId,
      creditAccountId,
    })
    const voucherRowsBefore = await advanceVoucherRows(fx.a, advanceId)

    jest.mocked(logAndBroadcast).mockClear()
    jest.mocked(logError).mockClear()
    asOwner(fx.a)
    const res = await cancelAdvance(
      makeReq(`https://example.test/api/employee-advances/${advanceId}/cancel`, 'POST', {
        body: { cancellationReason: 'foreign fiscal year' },
      }),
      params(advanceId),
    )
    expect(res.status).toBe(400)
    expectPrivateNoStore(res)
    expect(await readJson(res)).toMatchObject({
      record: {
        error: new gl.GLFiscalYearNotFoundError().message,
        code: 'GL_FISCAL_YEAR_NOT_FOUND',
      },
    })
    expect(await advanceCancelState(fx.a, advanceId)).toMatchObject({
      status: 'disbursed',
      cancelled_at: null,
      cancellation_reason: null,
    })
    expect(await advanceVoucherRows(fx.a, advanceId)).toEqual(voucherRowsBefore)
    expect(jest.mocked(logAndBroadcast)).not.toHaveBeenCalled()
    expect(
      jest.mocked(logError).mock.calls.some(([source]) => source === 'api/employee-advances/[id]/cancel'),
    ).toBe(false)
  })

  it('returns 400 GL_ACCOUNT_INVALID for a foreign-company voucher account and rolls back', async () => {
    const emp = await seedEmployee(fx.a, { baseSalary: '300.000' })
    const advanceId = await seedAdvance(fx.a, emp, { balanceAmount: '40.000', installment: '15.000' })
    const localAccountId = await seedAccount(fx.a, 'Advance Cash', 'asset', 'current_asset')
    const foreignAccountId = await seedAccount(fx.b, 'Foreign Advance Receivable', 'asset', 'current_asset')
    await seedAdvanceVoucher(fx.a, advanceId, {
      fiscalYearId: accountsA.fiscalYearId,
      debitAccountId: foreignAccountId,
      creditAccountId: localAccountId,
    })
    const voucherRowsBefore = await advanceVoucherRows(fx.a, advanceId)

    jest.mocked(logAndBroadcast).mockClear()
    jest.mocked(logError).mockClear()
    asOwner(fx.a)
    const res = await cancelAdvance(
      makeReq(`https://example.test/api/employee-advances/${advanceId}/cancel`, 'POST', {
        body: { cancellationReason: 'foreign voucher account' },
      }),
      params(advanceId),
    )
    expect(res.status).toBe(400)
    expectPrivateNoStore(res)
    const { record } = await readJson(res)
    expect(record.code).toBe('GL_ACCOUNT_INVALID')
    expect(String(record.error)).toContain('not one of the accounts of this company')
    expect(await advanceCancelState(fx.a, advanceId)).toMatchObject({
      status: 'disbursed',
      cancelled_at: null,
      cancellation_reason: null,
    })
    expect(await advanceVoucherRows(fx.a, advanceId)).toEqual(voucherRowsBefore)
    expect(jest.mocked(logAndBroadcast)).not.toHaveBeenCalled()
    expect(
      jest.mocked(logError).mock.calls.some(([source]) => source === 'api/employee-advances/[id]/cancel'),
    ).toBe(false)
  })

  it('returns the generic 500, logs the cancel source, and rolls back for an untyped GL writer failure', async () => {
    const emp = await seedEmployee(fx.a, { baseSalary: '300.000' })
    const advanceId = await seedAdvance(fx.a, emp, { balanceAmount: '40.000', installment: '15.000' })
    const debitAccountId = await seedAccount(fx.a, 'Advance Receivable', 'asset', 'current_asset')
    const inactiveAccountId = await seedAccount(fx.a, 'Advance Cash Inactive', 'asset', 'current_asset')
    await seedAdvanceVoucher(fx.a, advanceId, {
      fiscalYearId: accountsA.fiscalYearId,
      debitAccountId,
      creditAccountId: inactiveAccountId,
    })
    const voucherRowsBefore = await advanceVoucherRows(fx.a, advanceId)
    await q(fx.a, 'UPDATE chart_of_accounts SET is_active = false WHERE tenant_id = $1 AND id = $2', [
      fx.a.tenantId,
      inactiveAccountId,
    ])

    jest.mocked(logAndBroadcast).mockClear()
    jest.mocked(logError).mockClear()
    asOwner(fx.a)
    const res = await cancelAdvance(
      makeReq(`https://example.test/api/employee-advances/${advanceId}/cancel`, 'POST', {
        body: { cancellationReason: 'untyped writer failure' },
      }),
      params(advanceId),
    )
    expect(res.status).toBe(500)
    const { text, record } = await readJson(res)
    expect(record).toEqual({ error: 'Failed to cancel employee advance' })
    expect(text).not.toContain('inactive')
    expect(await advanceCancelState(fx.a, advanceId)).toMatchObject({
      status: 'disbursed',
      cancelled_at: null,
      cancellation_reason: null,
    })
    expect(await advanceVoucherRows(fx.a, advanceId)).toEqual(voucherRowsBefore)
    expect(jest.mocked(logAndBroadcast)).not.toHaveBeenCalled()
    expect(jest.mocked(logError)).toHaveBeenCalledWith(
      'api/employee-advances/[id]/cancel',
      expect.any(Error),
    )
  })

  it('cancels an approved never-disbursed advance with no reversal rows', async () => {
    const emp = await seedEmployee(fx.a, { baseSalary: '300.000' })
    const advanceId = await seedAdvance(fx.a, emp, { balanceAmount: '40.000', installment: '15.000' })
    await q(fx.a, `UPDATE employee_advances SET status = 'approved' WHERE tenant_id = $1 AND id = $2`, [
      fx.a.tenantId,
      advanceId,
    ])
    jest.mocked(logAndBroadcast).mockClear()
    jest.mocked(logError).mockClear()
    asOwner(fx.a)
    const res = await cancelAdvance(
      makeReq(`https://example.test/api/employee-advances/${advanceId}/cancel`, 'POST', {
        body: { cancellationReason: 'approved never disbursed' },
      }),
      params(advanceId),
    )
    expect(res.status).toBe(200)
    expect((await readJson(res)).record.status).toBe('cancelled')
    expect(await advanceCancelState(fx.a, advanceId)).toMatchObject({
      status: 'cancelled',
      cancellation_reason: 'approved never disbursed',
    })
    expect(await advanceVoucherRows(fx.a, advanceId)).toHaveLength(0)
    expect(jest.mocked(logError)).not.toHaveBeenCalled()
    expect(jest.mocked(logAndBroadcast)).toHaveBeenCalledWith(
      fx.a.tenantId,
      'employee-advance',
      'updated',
      advanceId,
    )
  })

  it('cancels a disbursed advance with no GL rows and no configured default accounts as a legitimate no-op', async () => {
    try {
      await setAccountingSettings(fx.a, {
        autoPostSales: true,
        fiscalYearId: null,
        salaryExpenseId: null,
        salaryPayableId: null,
        employerContributionExpenseId: null,
        statutoryPayableId: null,
        employeeAdvanceId: null,
      })
      const emp = await seedEmployee(fx.a, { baseSalary: '300.000' })
      const advanceId = await seedAdvance(fx.a, emp, { balanceAmount: '40.000', installment: '15.000' })
      jest.mocked(logAndBroadcast).mockClear()
      jest.mocked(logError).mockClear()
      asOwner(fx.a)
      const res = await cancelAdvance(
        makeReq(`https://example.test/api/employee-advances/${advanceId}/cancel`, 'POST', {
          body: { cancellationReason: 'disbursed without GL' },
        }),
        params(advanceId),
      )
      expect(res.status).toBe(200)
      expect((await readJson(res)).record.status).toBe('cancelled')
      expect(await advanceCancelState(fx.a, advanceId)).toMatchObject({ status: 'cancelled' })
      expect(await advanceVoucherRows(fx.a, advanceId)).toHaveLength(0)
      expect(jest.mocked(logError)).not.toHaveBeenCalled()
      expect(jest.mocked(logAndBroadcast)).toHaveBeenCalledWith(
        fx.a.tenantId,
        'employee-advance',
        'updated',
        advanceId,
      )
    } finally {
      await resetDefaultAccountsA(true)
    }
  })

  it('cancels an already-reversed voucher without writing a double reversal', async () => {
    const emp = await seedEmployee(fx.a, { baseSalary: '300.000' })
    const advanceId = await seedAdvance(fx.a, emp, { balanceAmount: '40.000', installment: '15.000' })
    const debitAccountId = await seedAccount(fx.a, 'Advance Receivable', 'asset', 'current_asset')
    const creditAccountId = await seedAccount(fx.a, 'Advance Cash', 'asset', 'current_asset')
    await seedAlreadyReversedAdvanceVoucher(fx.a, advanceId, {
      fiscalYearId: accountsA.fiscalYearId,
      debitAccountId,
      creditAccountId,
    })
    const voucherRowsBefore = await advanceVoucherRows(fx.a, advanceId)
    expect(voucherRowsBefore).toHaveLength(4)

    jest.mocked(logAndBroadcast).mockClear()
    jest.mocked(logError).mockClear()
    asOwner(fx.a)
    const res = await cancelAdvance(
      makeReq(`https://example.test/api/employee-advances/${advanceId}/cancel`, 'POST', {
        body: { cancellationReason: 'already reversed voucher' },
      }),
      params(advanceId),
    )
    expect(res.status).toBe(200)
    expect((await readJson(res)).record.status).toBe('cancelled')
    expect(await advanceCancelState(fx.a, advanceId)).toMatchObject({ status: 'cancelled' })
    expect(await advanceVoucherRows(fx.a, advanceId)).toEqual(voucherRowsBefore)
    expect(jest.mocked(logError)).not.toHaveBeenCalled()
    expect(jest.mocked(logAndBroadcast)).toHaveBeenCalledWith(
      fx.a.tenantId,
      'employee-advance',
      'updated',
      advanceId,
    )
  })
})
