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

async function withIsolatedCloseReissueFixture(run: () => Promise<void>): Promise<void> {
  const sharedFixture = fx
  const sharedPool = poolState.current
  const isolated = await attendanceFixture()
  try {
    await seedSupportEmployees(isolated)
    await isolated.setTime(sharedFixture.now())
    fx = isolated
    poolState.current = isolated.pool
    await run()
  } finally {
    fx = sharedFixture
    poolState.current = sharedPool
    await isolated.pg.close()
  }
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

  it('IV03-BRIDGE ties one cash disbursement to reviewed payroll, recovery and cancellation', async () => {
    const { POST: create } = jest.requireActual<typeof import('@/app/api/employee-advances/route')>(
      '@/app/api/employee-advances/route',
    )
    const { POST: approve } = jest.requireActual<typeof import('@/app/api/employee-advances/[id]/approve/route')>(
      '@/app/api/employee-advances/[id]/approve/route',
    )
    const { POST: disburse } = jest.requireActual<typeof import('@/app/api/employee-advances/[id]/disburse/route')>(
      '@/app/api/employee-advances/[id]/disburse/route',
    )
    const c = fx.a
    asOwner(c)
    const period = { payrollYear: 2026, payrollMonth: 6 }
    const emp = await seedEmployee(c, { baseSalary: '281.250' })
    const asset = await seedAccount(c, 'Bridge advances', 'asset', 'current_asset')
    const expense = await seedAccount(c, 'Bridge expense', 'expense', 'expense_account')
    const payable = await seedAccount(c, 'Bridge payable', 'liability', 'current_liability')
    const cash = randomUUID()
    await q(c, `INSERT INTO chart_of_accounts
      (tenant_id, id, name, account_number, root_type, account_type, currency, is_group, is_active)
      VALUES ($1, $2, 'Bridge cash', $3, 'asset', 'cash', 'KWD', false, true)`,
    [c.tenantId, cash, `C-${cash.slice(0, 8)}`])
    await setAccountingSettings(c, {
      autoPostSales: true, fiscalYearId: accountsA.fiscalYearId, employeeAdvanceId: asset,
      salaryExpenseId: expense, salaryPayableId: payable,
    })
    await q(c, 'UPDATE accounting_settings SET default_cash_account_id = $2 WHERE tenant_id = $1', [c.tenantId, cash])
    const accountIds = [asset, cash, expense, payable]
    const balances = async () => {
      const rows = await q<{ id: string; balance: string }>(c,
        `SELECT id, balance::text FROM chart_of_accounts WHERE tenant_id = $1 AND id IN ($2,$3,$4,$5) AND currency = 'KWD'`,
        [c.tenantId, ...accountIds])
      return Object.fromEntries(rows.map(row => [row.id, row.balance]))
    }
    const opening = { [asset]: '0.000', [cash]: '0.000', [expense]: '0.000', [payable]: '0.000' }
    const outstanding = { ...opening, [asset]: '5.000', [cash]: '-5.000' }
    const settled = { ...opening, [cash]: '-5.000', [expense]: '288.250', [payable]: '-283.250' }
    // Advance routes use JS UTC, independently of payroll's database clock.
    async function atFixtureTime(write: () => Promise<Response>) {
      jest.useFakeTimers({
        now: new Date(fx.now()),
        doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout',
          'setInterval', 'clearInterval', 'performance', 'hrtime'],
      })
      try {
        return await write()
      } finally {
        jest.useRealTimers()
      }
    }
    const api = 'https://example.test/api/employee-advances'
    const created = await atFixtureTime(() => create(makeReq(api, 'POST', { body: {
      employeeProfileId: emp.profileId, requestedAmount: '5.000', recoveryMethod: 'salary_deduction', recoveryInstallments: 1,
    } })))
    expect(created.status).toBe(200)
    const advance = (await readJson(created)).record
    expect(advance).toMatchObject({ status: 'draft', userId: emp.userId, tenantId: c.tenantId, requestedAmount: '5.000' })
    const advanceId = String(advance.id)
    const approved = await atFixtureTime(() => approve(makeReq(`${api}/${advanceId}/approve`, 'POST', {
      body: { approvedAmount: '5.000' },
    }), params(advanceId)))
    expect(approved.status).toBe(200)
    expect((await readJson(approved)).record).toMatchObject({
      id: advanceId, status: 'approved', approvedBy: c.owner, approvedAmount: '5.000',
      recoveryAmountPerInstallment: '5.000', disbursedAmount: null, balanceAmount: '0.000',
    })

    const { runId, slips } = await createRunForDept(c, period, emp.department)
    expect(slips).toHaveLength(1)
    const slipId = String(slips[0].id)
    const runApi = `https://example.test/api/payroll-runs/${runId}`
    const totals = () => q(c,
      `SELECT s.status, s.base_salary::text, s.commission_amount::text, s.gross_pay::text, s.advance_deduction::text,
              s.total_deductions::text, s.net_pay::text, s.evidence->'advances' AS advances,
              r.status AS run_status, r.review_version, r.total_gross_pay::text, r.total_net_pay::text, r.branch_id
         FROM salary_slips s JOIN payroll_runs r ON r.tenant_id = s.tenant_id AND r.id = s.payroll_run_id
        WHERE s.tenant_id = $1 AND r.id = $2 AND s.id = $3 AND s.user_id = $4 AND s.employee_profile_id = $5`,
      [c.tenantId, runId, slipId, emp.userId, emp.profileId])
    expect(await totals()).toEqual([{
      status: 'draft', base_salary: '281.250', commission_amount: '0.000', gross_pay: '281.250', advance_deduction: '0.000',
      total_deductions: '0.000', net_pay: '281.250', advances: [], run_status: 'draft', review_version: 1,
      total_gross_pay: '281.250', total_net_pay: '281.250', branch_id: null,
    }])
    const ledger = () => q<{ id: string; voucher_id: string; voucher_number: string; debit: string; credit: string }>(c,
      `SELECT id, voucher_type, voucher_id, voucher_number, fiscal_year_id, posting_date::text,
              account_id, debit::text, credit::text, party_type, party_id
         FROM gl_entries WHERE tenant_id = $1 AND (account_id IN ($2,$3,$4,$5) OR voucher_id IN ($6,$7)) ORDER BY id`,
      [c.tenantId, ...accountIds, advanceId, runId])
    expect(await ledger()).toEqual([])
    expect(await balances()).toEqual(opening)
    const payOut = () => atFixtureTime(() => disburse(makeReq(`${api}/${advanceId}/disburse`, 'POST', {
      body: { disbursementMethod: 'cash', disbursementReference: advance.advanceNo },
    }), params(advanceId)))
    const paid = await payOut()
    expect(paid.status).toBe(200)
    expect((await readJson(paid)).record).toMatchObject({
      id: advanceId, status: 'disbursed', disbursedAmount: '5.000', disbursedBy: c.owner, disbursementMethod: 'cash',
    })
    const original = await ledger()
    const issue = {
      id: expect.any(String), voucher_type: 'employee_advance', voucher_id: advanceId, voucher_number: advance.advanceNo,
      fiscal_year_id: accountsA.fiscalYearId, posting_date: '2026-12-12',
    }
    expect(original).toHaveLength(2)
    expect(original).toEqual(expect.arrayContaining([
      { ...issue, account_id: asset, debit: '5.000', credit: '0.000', party_type: 'employee', party_id: emp.userId },
      { ...issue, account_id: cash, debit: '0.000', credit: '5.000', party_type: null, party_id: null },
    ]))
    const disbursed = { status: 'disbursed', recovered_amount: '0.000', balance_amount: '5.000' }
    expect(await advanceState(c, advanceId)).toEqual(disbursed)
    expect(await balances()).toEqual(outstanding)
    const repeated = await payOut()
    expect(repeated.status).toBe(400)
    expect((await readJson(repeated)).record.error).toBe('Only approved advances can be disbursed')
    expect(await ledger()).toEqual(original)

    const payoutId = await seedSalonStatement(c, { userId: emp.userId, period, edition: 1, totalAmount: '7.000' })
    const unpaid = async () => {
      expect(await q(c, `SELECT id, status, paid_at, settled_amount FROM commission_payouts
        WHERE tenant_id = $1 AND user_id = $2`, [c.tenantId, emp.userId])).toEqual([
        { id: payoutId, status: 'approved', paid_at: null, settled_amount: null },
      ])
    }
    const review = await reviewRun(makeReq(`${runApi}/review`, 'POST', {
      key: randomUUID(), body: { reviewVersion: 1, confirmations: [] },
    }), params(runId))
    expect(review.status).toBe(200)
    expect((await readJson(review)).record).toMatchObject({ id: runId, reviewVersion: 2, slipChanges: [{ slipId, changed: true }] })
    const reviewed = {
      status: 'draft', base_salary: '281.250', commission_amount: '7.000', gross_pay: '288.250', advance_deduction: '5.000',
      total_deductions: '5.000', net_pay: '283.250', advances: [{ id: advanceId, amount: '5.000' }], run_status: 'draft',
      review_version: 2, total_gross_pay: '288.250', total_net_pay: '283.250', branch_id: null,
    }
    expect(await totals()).toEqual([reviewed])
    expect(await allocRowsForSlip(c, slipId)).toEqual([])
    expect(await recoveryRowsForAdvance(c, advanceId)).toEqual([])
    expect(await advanceState(c, advanceId)).toEqual(disbursed)
    expect(await ledger()).toEqual(original)
    expect(await balances()).toEqual(outstanding)
    await unpaid()

    const processKey = randomUUID()
    const submit = () => processRun(makeReq(`${runApi}/process`, 'POST', {
      key: processKey, body: { reviewVersion: 2 },
    }), params(runId))
    const processed = await submit()
    expect(processed.status).toBe(200)
    const posting = asRecord((await readJson(processed)).record.posting)
    const [{ run_no: runNo }] = await q<{ run_no: string }>(c,
      'SELECT run_no FROM payroll_runs WHERE tenant_id = $1 AND id = $2', [c.tenantId, runId])
    const posted = await ledger()
    const legs = posted.filter(row => row.voucher_id === runId)
    const accrual = {
      id: expect.any(String), voucher_type: 'payroll_run', voucher_id: runId, voucher_number: runNo,
      fiscal_year_id: accountsA.fiscalYearId, posting_date: '2026-12-13', party_type: null, party_id: null,
    }
    expect(posted).toHaveLength(5)
    expect(posted).toEqual(expect.arrayContaining([...original,
      { ...accrual, account_id: expense, debit: '288.250', credit: '0.000' },
      { ...accrual, account_id: asset, debit: '0.000', credit: '5.000' },
      { ...accrual, account_id: payable, debit: '0.000', credit: '283.250' },
    ]))
    expect(posting).toMatchObject({
      outcome: 'posted', currency: 'KWD', mappings: { employeeAdvanceAccountId: asset },
      voucher: { id: runId, number: runNo, type: 'payroll_run' }, reversal: null,
    })
    expect([...(posting.entryIds as string[])].sort()).toEqual(legs.map(row => row.id).sort())
    expect((await runRow(c, runId)).posting).toEqual(posting)
    const recoveries = await recoveryRowsForAdvance(c, advanceId)
    expect(recoveries).toHaveLength(1)
    expect(recoveries[0]).toMatchObject({
      salary_slip_id: slipId, amount: '5.000', balance_after: '0.000', applied_at: expect.any(String),
      reversed_at: null, reversed_by: null,
    })
    const checkSubmitted = async () => {
      expect(await totals()).toEqual([{ ...reviewed, status: 'submitted', run_status: 'completed' }])
      expect(await advanceState(c, advanceId)).toEqual({ status: 'fully_recovered', recovered_amount: '5.000', balance_amount: '0.000' })
      expect(await recoveryRowsForAdvance(c, advanceId)).toEqual(recoveries)
      expect(await allocRowsForSlip(c, slipId)).toEqual([{ payout_id: payoutId, released_at: null, released_by: null }])
      expect(await balances()).toEqual(settled)
      expect(await ledger()).toEqual(posted)
      await unpaid()
    }
    await checkSubmitted()
    const replay = await submit()
    expect(replay.status).toBe(200)
    expect(replay.headers.get('Idempotent-Replay')).toBe('true')
    await checkSubmitted()

    const cancelKey = randomUUID()
    const cancel = () => cancelRun(makeReq(`${runApi}/cancel`, 'POST', {
      key: cancelKey, body: { reviewVersion: 2, cancellationReason: 'Reverse payroll only' },
    }), params(runId))
    const cancelled = await cancel()
    expect(cancelled.status).toBe(200)
    const finalPosting = asRecord((await readJson(cancelled)).record.posting)
    const reversal = asRecord(finalPosting.reversal)
    expect(finalPosting).toEqual({ ...posting, reversal })
    expect((await runRow(c, runId)).posting).toEqual(finalPosting)
    const reversed = await ledger()
    const inverse = reversed.filter(row => row.voucher_number === `REV-${runNo}`)
    expect(reversed).toHaveLength(8)
    expect(reversed).toEqual(expect.arrayContaining([...posted, ...legs.map(row => ({
      ...row, id: expect.any(String), voucher_number: `REV-${runNo}`, debit: row.credit, credit: row.debit,
    }))]))
    expect([...(reversal.entryIds as string[])].sort()).toEqual(inverse.map(row => row.id).sort())
    const restored = await recoveryRowsForAdvance(c, advanceId)
    expect(restored).toEqual([{ ...recoveries[0], reversed_at: expect.any(String), reversed_by: c.owner }])
    const released = await allocRowsForSlip(c, slipId)
    expect(released).toEqual([{ payout_id: payoutId, released_at: expect.any(String), released_by: c.owner }])
    const checkCancelled = async () => {
      expect((await runRow(c, runId)).status).toBe('cancelled')
      expect((await slipRow(c, slipId)).status).toBe('cancelled')
      expect(await advanceState(c, advanceId)).toEqual(disbursed)
      expect(await recoveryRowsForAdvance(c, advanceId)).toEqual(restored)
      expect(await allocRowsForSlip(c, slipId)).toEqual(released)
      expect(await balances()).toEqual(outstanding)
      expect(await ledger()).toEqual(reversed)
      await unpaid()
    }
    await checkCancelled()
    const retry = await cancel()
    expect(retry.status).toBe(200)
    expect(retry.headers.get('Idempotent-Replay')).toBe('true')
    await checkCancelled()
    console.info('IV03-BRIDGE bindings', JSON.stringify({
      tenantId: c.tenantId, branchId: reviewed.branch_id, currency: posting.currency, advanceId, slipId, runId, payoutId,
      recoveryId: restored[0].id, accounts: { asset, cash, expense, payable }, opening, outstanding, settled,
      afterCancellation: await balances(), entries: reversed,
    }))
  })

  it('IV03-BOOKS reconciles the trial balance GET to cash advance, payroll and cancellation, denying branch scope', async () => {
    const { GET: trialBalance } = jest.requireActual<typeof import('@/app/api/accounting/reports/trial-balance/route')>(
      '@/app/api/accounting/reports/trial-balance/route',
    )
    const { toMinor, fromMinor } = jest.requireActual<typeof import('@/lib/money')>('@/lib/money')
    const { POST: create } = jest.requireActual<typeof import('@/app/api/employee-advances/route')>(
      '@/app/api/employee-advances/route',
    )
    const { POST: approve } = jest.requireActual<typeof import('@/app/api/employee-advances/[id]/approve/route')>(
      '@/app/api/employee-advances/[id]/approve/route',
    )
    const { POST: disburse } = jest.requireActual<typeof import('@/app/api/employee-advances/[id]/disburse/route')>(
      '@/app/api/employee-advances/[id]/disburse/route',
    )
    // Company B has no earlier payroll vouchers, even when the whole suite runs.
    const c = fx.b
    const fiscalYearId = await seedFiscalYear(c)
    asOwner(c)
    const period = { payrollYear: 2026, payrollMonth: 6 }
    const emp = await seedEmployee(c, { baseSalary: '281.250' })
    const asset = await seedAccount(c, 'Books advances', 'asset', 'current_asset')
    const expense = await seedAccount(c, 'Books expense', 'expense', 'expense_account')
    const payable = await seedAccount(c, 'Books payable', 'liability', 'current_liability')
    const cash = randomUUID()
    await q(c, `INSERT INTO chart_of_accounts
      (tenant_id, id, name, account_number, root_type, account_type, currency, is_group, is_active)
      VALUES ($1, $2, 'Books cash', $3, 'asset', 'cash', 'KWD', false, true)`,
    [c.tenantId, cash, `C-${cash.slice(0, 8)}`])
    await setAccountingSettings(c, {
      autoPostSales: true, fiscalYearId, employeeAdvanceId: asset,
      salaryExpenseId: expense, salaryPayableId: payable,
    })
    await q(c, 'UPDATE accounting_settings SET default_cash_account_id = $2 WHERE tenant_id = $1', [c.tenantId, cash])
    const accountIds = [asset, cash, expense, payable]
    expect(await q(c, 'SELECT id FROM gl_entries WHERE tenant_id = $1', [c.tenantId])).toEqual([])
    // Advance routes use JS UTC, independently of payroll's database clock.
    async function atFixtureTime(write: () => Promise<Response>) {
      jest.useFakeTimers({
        now: new Date(fx.now()),
        doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout',
          'setInterval', 'clearInterval', 'performance', 'hrtime'],
      })
      try {
        return await write()
      } finally {
        jest.useRealTimers()
      }
    }
    const api = 'https://example.test/api/employee-advances'
    const created = await atFixtureTime(() => create(makeReq(api, 'POST', { body: {
      employeeProfileId: emp.profileId, requestedAmount: '5.000', recoveryMethod: 'salary_deduction', recoveryInstallments: 1,
    } })))
    expect(created.status).toBe(200)
    const advance = (await readJson(created)).record
    expect(advance).toMatchObject({ status: 'draft', userId: emp.userId, tenantId: c.tenantId, requestedAmount: '5.000' })
    const advanceId = String(advance.id)
    const approved = await atFixtureTime(() => approve(makeReq(`${api}/${advanceId}/approve`, 'POST', {
      body: { approvedAmount: '5.000' },
    }), params(advanceId)))
    expect(approved.status).toBe(200)
    const payOut = () => atFixtureTime(() => disburse(makeReq(`${api}/${advanceId}/disburse`, 'POST', {
      body: { disbursementMethod: 'cash', disbursementReference: advance.advanceNo },
    }), params(advanceId)))
    const paid = await payOut()
    expect(paid.status).toBe(200)
    expect((await readJson(paid)).record).toMatchObject({
      id: advanceId, status: 'disbursed', disbursedAmount: '5.000', disbursedBy: c.owner, disbursementMethod: 'cash',
    })

    await fx.setTime('2026-12-13T16:00:00.000Z')
    const payoutId = await seedSalonStatement(c, { userId: emp.userId, period, edition: 1, totalAmount: '7.000' })
    const { runId, slips } = await createRunForDept(c, period, emp.department)
    expect(slips).toHaveLength(1)
    const slipId = String(slips[0].id)
    const runApi = `https://example.test/api/payroll-runs/${runId}`
    const review = await reviewRun(makeReq(`${runApi}/review`, 'POST', {
      key: randomUUID(), body: { reviewVersion: 1, confirmations: [] },
    }), params(runId))
    expect(review.status).toBe(200)
    expect((await readJson(review)).record.reviewVersion).toBe(2)
    const processed = await processRun(makeReq(`${runApi}/process`, 'POST', {
      key: randomUUID(), body: { reviewVersion: 2 },
    }), params(runId))
    expect(processed.status).toBe(200)
    const posting = asRecord((await readJson(processed)).record.posting)
    expect(posting).toMatchObject({
      outcome: 'posted', currency: 'KWD', processingDay: '2026-12-13', voucher: { id: runId, fiscalYearId },
    })
    expect(await q(c, `SELECT gross_pay::text, commission_amount::text, advance_deduction::text, net_pay::text
      FROM salary_slips WHERE tenant_id = $1 AND payroll_run_id = $2 AND id = $3 AND user_id = $4`,
    [c.tenantId, runId, slipId, emp.userId])).toEqual([{
      gross_pay: '288.250', commission_amount: '7.000', advance_deduction: '5.000', net_pay: '283.250',
    }])
    expect(await allocRowsForSlip(c, slipId)).toEqual([{ payout_id: payoutId, released_at: null, released_by: null }])
    expect(await recoveryRowsForAdvance(c, advanceId)).toMatchObject([{ salary_slip_id: slipId, amount: '5.000' }])

    const filters = { fromDate: '2026-12-12', toDate: '2026-12-13' }
    const getBooks = () => trialBalance(makeReq(
      `https://example.test/api/accounting/reports/trial-balance?${new URLSearchParams(filters)}`, 'GET',
    ))
    const columns = ['openingDebit', 'openingCredit', 'periodDebit', 'periodCredit', 'closingDebit', 'closingCredit'] as const
    function amounts(record: JsonRecord) {
      return columns.map(column => {
        const value = record[column]
        expect(typeof value).toBe('number')
        expect(String(value)).toMatch(/^\d+(?:\.\d{1,3})?$/)
        return fromMinor(toMinor(String(value), 'KWD'), 'KWD')
      })
    }
    const ledger = () => q<{
      id: string; account_id: string; voucher_type: string; voucher_id: string; voucher_number: string
      posting_date: string; debit: string; credit: string
    }>(c, `SELECT id, account_id, voucher_type, voucher_id, voucher_number, posting_date::text, debit::text, credit::text
      FROM gl_entries WHERE tenant_id = $1 ORDER BY id`, [c.tenantId])
    const zero = '0.000'
    const row = (dr: string, cr: string, closingDr: string, closingCr: string) => [zero, zero, dr, cr, closingDr, closingCr]
    const checkBooks = async (entries: Awaited<ReturnType<typeof ledger>>, expected: Record<string, string[]>,
      movement: string, closing: string) => {
      const response = await getBooks()
      expect(response.status).toBe(200)
      const { record } = await readJson(response)
      expect(record.filters).toEqual(filters)
      const rows = record.rows as JsonRecord[]
      const accounts = await q<{ id: string; balance: string }>(c, `SELECT id, balance::text FROM chart_of_accounts
        WHERE tenant_id = $1 AND is_active AND NOT is_group AND currency = 'KWD' ORDER BY id`, [c.tenantId])
      expect(rows.map(item => item.accountId).sort()).toEqual(accounts.map(item => item.id).sort())
      expect(accounts.map(item => item.id)).toEqual(expect.arrayContaining(accountIds))
      for (const account of accounts) {
        const matches = rows.filter(item => item.accountId === account.id)
        expect(matches).toHaveLength(1)
        const actual = amounts(matches[0])
        expect({ id: account.id, amounts: actual }).toEqual({
          id: account.id, amounts: expected[account.id] ?? row(zero, zero, zero, zero),
        })
        const legs = entries.filter(entry => entry.account_id === account.id)
        const sum = (side: 'debit' | 'credit') => legs.reduce((total, leg) => total + toMinor(leg[side], 'KWD'), BigInt(0))
        expect(actual.slice(2, 4)).toEqual([fromMinor(sum('debit'), 'KWD'), fromMinor(sum('credit'), 'KWD')])
        expect(fromMinor(toMinor(actual[4], 'KWD') - toMinor(actual[5], 'KWD'), 'KWD')).toBe(account.balance)
      }
      expect(amounts(asRecord(record.totals))).toEqual(row(movement, movement, closing, closing))
      return { rows, totals: record.totals, accounts }
    }

    const posted = await ledger()
    const issue = posted.filter(entry => entry.voucher_id === advanceId)
    const accrual = posted.filter(entry => entry.voucher_id === runId)
    const runNo = asRecord(posting.voucher).number
    expect(posted).toHaveLength(5)
    expect(issue).toHaveLength(2)
    expect(issue).toMatchObject(issue.map(() => ({
      voucher_type: 'employee_advance', voucher_number: advance.advanceNo, posting_date: filters.fromDate,
    })))
    expect(accrual).toHaveLength(3)
    expect(accrual).toMatchObject(accrual.map(() => ({
      voucher_type: 'payroll_run', voucher_number: runNo, posting_date: filters.toDate,
    })))
    expect(accrual.map(entry => entry.id).sort()).toEqual([...(posting.entryIds as string[])].sort())
    const atPayroll = await checkBooks(posted, {
      [cash]: row(zero, '5.000', zero, '5.000'),
      [asset]: row('5.000', '5.000', zero, zero),
      [expense]: row('288.250', zero, '288.250', zero),
      [payable]: row(zero, '283.250', zero, '283.250'),
    }, '293.250', '288.250')

    asUser(c, c.manager, 'manager')
    const denied = await getBooks()
    expect(denied.status).toBe(403)
    const refusal = (await readJson(denied)).record
    expect(refusal).toEqual({ reason: 'COMPANY_SCOPE_REQUIRED', error: 'This screen is only available to company-wide users.' })
    asOwner(c)
    expect(await ledger()).toEqual(posted)

    const cancelled = await cancelRun(makeReq(`${runApi}/cancel`, 'POST', {
      key: randomUUID(), body: { reviewVersion: 2, cancellationReason: 'Payroll books reversal' },
    }), params(runId))
    expect(cancelled.status).toBe(200)
    const reversedPosting = asRecord((await readJson(cancelled)).record.posting)
    const after = await ledger()
    expect(after).toHaveLength(8)
    expect(after).toEqual(expect.arrayContaining([...posted, ...accrual.map(entry => ({
      ...entry, id: expect.any(String), voucher_number: `REV-${runNo}`, debit: entry.credit, credit: entry.debit,
    }))]))
    const inverseIds = after.filter(entry => entry.voucher_number === `REV-${runNo}`).map(entry => entry.id)
    expect(inverseIds.sort()).toEqual([...(asRecord(reversedPosting.reversal).entryIds as string[])].sort())
    // Period movements are gross even for fully reversed accounts; only closing balances are net.
    const atCancellation = await checkBooks(after, {
      [cash]: row(zero, '5.000', zero, '5.000'),
      [asset]: row('10.000', '5.000', '5.000', zero),
      [expense]: row('288.250', '288.250', zero, zero),
      [payable]: row('283.250', '283.250', zero, zero),
    }, '581.500', '5.000')
    console.info('IV03-BOOKS bindings', JSON.stringify({
      tenantId: c.tenantId, deniedBranchId: c.branchId, refusal, filters, currency: posting.currency,
      advanceId, payoutId, runId, slipId, cash, asset, expense, payable, entries: after, atPayroll, atCancellation,
    }))
  })

  it('CLOSE-REISSUE reverses frozen accounts after drift and reclaims the same payout and disbursed advance once', () => withIsolatedCloseReissueFixture(async () => {
    const { loadShiftDrawerEntry, computeShiftDrawerSummary } = jest.requireActual<typeof import('@/lib/pos/shift-drawer-cash')>(
      '@/lib/pos/shift-drawer-cash',
    )
    const { POST: create } = jest.requireActual<typeof import('@/app/api/employee-advances/route')>(
      '@/app/api/employee-advances/route',
    )
    const { POST: approve } = jest.requireActual<typeof import('@/app/api/employee-advances/[id]/approve/route')>(
      '@/app/api/employee-advances/[id]/approve/route',
    )
    const { POST: disburse } = jest.requireActual<typeof import('@/app/api/employee-advances/[id]/disburse/route')>(
      '@/app/api/employee-advances/[id]/disburse/route',
    )
    // This case owns its database; Company B in the shared fixture already has books.
    const c = fx.b
    const fiscalYearId = await seedFiscalYear(c)
    asOwner(c)
    const period = { payrollYear: 2026, payrollMonth: 6 }
    const emp = await seedEmployee(c, { baseSalary: '281.250' })
    const asset = await seedAccount(c, 'Reissue advances', 'asset', 'current_asset')
    const expense = await seedAccount(c, 'Reissue expense', 'expense', 'expense_account')
    const payable = await seedAccount(c, 'Reissue payable', 'liability', 'current_liability')
    const cash = randomUUID()
    await q(c, `INSERT INTO chart_of_accounts
      (tenant_id, id, name, account_number, root_type, account_type, currency, is_group, is_active)
      VALUES ($1, $2, 'Reissue cash', $3, 'asset', 'cash', 'KWD', false, true)`,
    [c.tenantId, cash, `C-${cash.slice(0, 8)}`])
    await setAccountingSettings(c, {
      autoPostSales: true, fiscalYearId, employeeAdvanceId: asset,
      salaryExpenseId: expense, salaryPayableId: payable,
    })
    await q(c, 'UPDATE accounting_settings SET default_cash_account_id = $2 WHERE tenant_id = $1', [c.tenantId, cash])
    const tenantId = c.tenantId
    const otherAsset = await seedAccount(c, 'Replacement advance', 'asset', 'current_asset')
    const otherExpense = await seedAccount(c, 'Replacement expense', 'expense', 'expense_account')
    const otherPayable = await seedAccount(c, 'Replacement payable', 'liability', 'current_liability')
    const warehouse = randomUUID()
    const register = randomUUID()
    const shift = randomUUID()
    await q(c, `INSERT INTO warehouses (tenant_id, id, branch_id, name, code)
      VALUES ($1, $2, $3, 'Payroll sentinel', 'REISSUE')`, [tenantId, warehouse, c.branchId])
    await q(c, `INSERT INTO pos_profiles (tenant_id, id, branch_id, warehouse_id, name)
      VALUES ($1, $2, $3, $4, 'Payroll register')`, [tenantId, register, c.branchId, warehouse])
    await q(c, `INSERT INTO pos_opening_entries
      (tenant_id, id, branch_id, warehouse_id, pos_profile_id, user_id, entry_number, status, opening_time)
      VALUES ($1, $2, $3, $4, $5, $6, 'PAY-REISSUE', 'open', '2026-12-12 21:00:00')`,
    [tenantId, shift, c.branchId, warehouse, register, c.owner])
    await q(c, `INSERT INTO pos_opening_balances (tenant_id, opening_entry_id, payment_method, opening_amount)
      VALUES ($1, $2, 'cash', '31.125')`, [tenantId, shift])
    const drawer = () => withTenant(c.session(c.owner), async db => {
      const entry = await loadShiftDrawerEntry(db, tenantId, shift)
      if (!entry) throw new Error('Expected the open payroll sentinel shift')
      return computeShiftDrawerSummary({ db, tenantId, entry, currency: 'KWD' })
    })
    const openingDrawer = await drawer()
    expect(openingDrawer).toMatchObject({
      openingByMethod: { cash: '31.125' }, keptByMethod: { cash: '0.000' }, expectedCash: '31.125', transactionCount: 0,
    })
    const ledger = () => q<{
      id: string; account_id: string; voucher_type: string; voucher_id: string; voucher_number: string
      fiscal_year_id: string; posting_date: string; debit: string; credit: string
    }>(c, `SELECT id, account_id, voucher_type, voucher_id, voucher_number, fiscal_year_id, posting_date::text,
                   debit::text, credit::text FROM gl_entries WHERE tenant_id = $1 ORDER BY id`, [tenantId])
    const balances = async () => {
      const rows = await q<{ id: string; balance: string }>(c, `SELECT id, balance::text FROM chart_of_accounts
        WHERE tenant_id = $1 AND currency = 'KWD' AND id IN ($2,$3,$4,$5,$6,$7,$8)`,
      [tenantId, cash, asset, expense, payable, otherAsset, otherExpense, otherPayable])
      return Object.fromEntries(rows.map(row => [row.id, row.balance]))
    }
    const zero = '0.000'
    const empty = { [cash]: zero, [asset]: zero, [expense]: zero, [payable]: zero,
      [otherAsset]: zero, [otherExpense]: zero, [otherPayable]: zero }
    expect(await ledger()).toEqual([])
    expect(await balances()).toEqual(empty)
    // Advance routes use JS UTC, independently of payroll's database clock.
    async function atFixtureTime(write: () => Promise<Response>) {
      jest.useFakeTimers({
        now: new Date(fx.now()),
        doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout',
          'setInterval', 'clearInterval', 'performance', 'hrtime'],
      })
      try {
        return await write()
      } finally {
        jest.useRealTimers()
      }
    }
    const api = 'https://example.test/api/employee-advances'
    const created = await atFixtureTime(() => create(makeReq(api, 'POST', { body: {
      employeeProfileId: emp.profileId, requestedAmount: '5.000', recoveryMethod: 'salary_deduction', recoveryInstallments: 1,
    } })))
    expect(created.status).toBe(200)
    const advance = (await readJson(created)).record
    expect(advance).toMatchObject({ status: 'draft', userId: emp.userId, tenantId: c.tenantId, requestedAmount: '5.000' })
    const advanceId = String(advance.id)
    const approved = await atFixtureTime(() => approve(makeReq(`${api}/${advanceId}/approve`, 'POST', {
      body: { approvedAmount: '5.000' },
    }), params(advanceId)))
    expect(approved.status).toBe(200)
    const payOut = () => atFixtureTime(() => disburse(makeReq(`${api}/${advanceId}/disburse`, 'POST', {
      body: { disbursementMethod: 'cash', disbursementReference: advance.advanceNo },
    }), params(advanceId)))
    const paid = await payOut()
    expect(paid.status).toBe(200)
    expect((await readJson(paid)).record).toMatchObject({
      id: advanceId, status: 'disbursed', disbursedAmount: '5.000', disbursedBy: c.owner, disbursementMethod: 'cash',
    })

    await fx.setTime('2026-12-13T16:00:00.000Z')
    const payoutId = await seedSalonStatement(c, { userId: emp.userId, period, edition: 1, totalAmount: '7.000' })
    const issue = await ledger()
    const issueLeg = { id: expect.any(String), voucher_type: 'employee_advance', voucher_id: advanceId,
      voucher_number: advance.advanceNo, fiscal_year_id: fiscalYearId, posting_date: '2026-12-12' }
    expect(issue).toHaveLength(2)
    expect(issue).toEqual(expect.arrayContaining([
      { ...issueLeg, account_id: asset, debit: '5.000', credit: zero },
      { ...issueLeg, account_id: cash, debit: zero, credit: '5.000' },
    ]))
    const outstanding = { ...empty, [cash]: '-5.000', [asset]: '5.000' }
    expect(await balances()).toEqual(outstanding)
    expect(await drawer()).toEqual(openingDrawer)

    const claims = () => q<{ slip_id: string; released_at: string | null }>(c,
      `SELECT slip_id, payout_id, user_id, currency, approved_due::text, payable::text, difference::text,
              created_by, created_at::text, released_at::text, released_by
         FROM salon_payroll_allocations WHERE tenant_id = $1 ORDER BY slip_id`, [tenantId])
    const recoveries = () => recoveryRowsForAdvance(c, advanceId)
    const salaries = () => q(c,
      `SELECT s.id, s.payroll_run_id, s.status, s.user_id, s.employee_profile_id, s.base_salary::text,
              s.commission_amount::text, s.gross_pay::text, s.advance_deduction::text, s.net_pay::text,
              s.evidence->'advances' AS advances, r.status AS run_status, r.total_net_pay::text
         FROM salary_slips s JOIN payroll_runs r ON r.tenant_id = s.tenant_id AND r.id = s.payroll_run_id
        WHERE s.tenant_id = $1 AND s.user_id = $2 ORDER BY s.id`, [tenantId, emp.userId])
    const expectedSalary = (runId: string, slipId: string, cancelled = false) => ({
      id: slipId, payroll_run_id: runId, status: cancelled ? 'cancelled' : 'submitted', user_id: emp.userId,
      employee_profile_id: emp.profileId, base_salary: '281.250', commission_amount: '7.000', gross_pay: '288.250',
      advance_deduction: '5.000', net_pay: '283.250', advances: [{ id: advanceId, amount: '5.000' }],
      run_status: cancelled ? 'cancelled' : 'completed', total_net_pay: '283.250',
    })
    const expectedClaim = (slipId: string) => ({
      slip_id: slipId, payout_id: payoutId, user_id: emp.userId, currency: 'KWD', approved_due: '7.000', payable: '7.000',
      difference: zero, created_by: c.owner, created_at: expect.any(String), released_at: null, released_by: null,
    })
    const expectedRecovery = (slipId: string) => ({
      id: expect.any(String), salary_slip_id: slipId, amount: '5.000', balance_after: zero,
      applied_at: expect.any(String), reversed_at: null, reversed_by: null,
    })
    const consumed = { status: 'fully_recovered', recovered_amount: '5.000', balance_amount: zero }
    const draft = async () => {
      const { runId, slips } = await createRunForDept(c, period, emp.department)
      expect(slips).toHaveLength(1)
      const slipId = String(slips[0].id)
      const [{ run_no: runNo }] = await q<{ run_no: string }>(c,
        'SELECT run_no FROM payroll_runs WHERE tenant_id = $1 AND id = $2', [tenantId, runId])
      const key = randomUUID()
      const submit = () => processRun(makeReq(`https://example.test/api/payroll-runs/${runId}/process`, 'POST', {
        key, body: { reviewVersion: 1 },
      }), params(runId))
      return { runId, slipId, runNo, submit }
    }
    const processDraft = async (target: Awaited<ReturnType<typeof draft>>, dr: string, cr: string) => {
      const result = await target.submit()
      expect(result.status).toBe(200)
      const receipt = (await readJson(result)).record
      expect(receipt).toMatchObject({ id: target.runId, status: 'completed', slipIds: [target.slipId] })
      const posting = asRecord(receipt.posting)
      expect((await runRow(c, target.runId)).posting).toEqual(posting)
      expect(posting).toMatchObject({ outcome: 'posted', currency: 'KWD', reversal: null,
        voucher: { id: target.runId, number: target.runNo, type: 'payroll_run', fiscalYearId },
        mappings: { employeeAdvanceAccountId: asset, salaryExpenseAccountId: dr, salaryPayableAccountId: cr },
      })
      const rows = (await ledger()).filter(row => row.voucher_id === target.runId)
      const leg = { id: expect.any(String), voucher_type: 'payroll_run', voucher_id: target.runId,
        voucher_number: target.runNo, fiscal_year_id: fiscalYearId, posting_date: '2026-12-13' }
      expect(rows).toHaveLength(3)
      expect(rows).toEqual(expect.arrayContaining([
        { ...leg, account_id: dr, debit: '288.250', credit: zero },
        { ...leg, account_id: asset, debit: zero, credit: '5.000' },
        { ...leg, account_id: cr, debit: zero, credit: '283.250' },
      ]))
      expect([...(posting.entryIds as string[])].sort()).toEqual(rows.map(row => row.id).sort())
      expect(await advanceState(c, advanceId)).toEqual(consumed)
      expect(await balances()).toEqual({ ...empty, [cash]: '-5.000', [dr]: '288.250', [cr]: '-283.250' })
      expect(await drawer()).toEqual(openingDrawer)
      return { rows, posting }
    }
    const first = await draft()
    const original = await processDraft(first, expense, payable)
    expect(await salaries()).toEqual([expectedSalary(first.runId, first.slipId)])
    const firstClaims = await claims()
    const firstRecoveries = await recoveries()
    expect(firstClaims).toEqual([expectedClaim(first.slipId)])
    expect(firstRecoveries).toEqual([expectedRecovery(first.slipId)])
    const posted = await ledger()
    expect(posted).toHaveLength(5)
    expect(posted).toEqual(expect.arrayContaining([...issue, ...original.rows]))

    const remap = async (receivable: string) => {
      await setAccountingSettings(c, { autoPostSales: true, fiscalYearId, salaryExpenseId: otherExpense,
        salaryPayableId: otherPayable, employeeAdvanceId: receivable })
      expect(await q(c, `SELECT default_employee_advance_account_id AS asset, default_salary_expense_account_id AS expense,
        default_salary_payable_account_id AS payable, default_cash_account_id AS cash
        FROM accounting_settings WHERE tenant_id = $1`, [tenantId])).toEqual([
        { asset: receivable, expense: otherExpense, payable: otherPayable, cash },
      ])
    }
    await remap(otherAsset)
    const cancelKey = randomUUID()
    const cancel = (key: string) => cancelRun(makeReq(`https://example.test/api/payroll-runs/${first.runId}/cancel`, 'POST', {
      key, body: { reviewVersion: 1, cancellationReason: 'Reissue after chart remap' },
    }), params(first.runId))
    const cancelled = await cancel(cancelKey)
    expect(cancelled.status).toBe(200)
    const frozen = asRecord((await readJson(cancelled)).record.posting)
    const reversal = asRecord(frozen.reversal)
    expect(frozen).toEqual({ ...original.posting, reversal })
    expect((await runRow(c, first.runId)).posting).toEqual(frozen)
    const reversed = await ledger()
    expect(reversed).toHaveLength(8)
    expect(reversed).toEqual(expect.arrayContaining([...posted, ...original.rows.map(row => ({
      ...row, id: expect.any(String), voucher_number: `REV-${first.runNo}`, debit: row.credit, credit: row.debit,
    }))]))
    const inverse = reversed.filter(row => row.voucher_number === `REV-${first.runNo}`)
    expect([...(reversal.entryIds as string[])].sort()).toEqual(inverse.map(row => row.id).sort())
    const oldSlip = expectedSalary(first.runId, first.slipId, true)
    const released = await claims()
    const reversedRecoveries = await recoveries()
    expect(released).toEqual([{ ...firstClaims[0], released_at: expect.any(String), released_by: c.owner }])
    expect(reversedRecoveries).toEqual([{ ...firstRecoveries[0], reversed_at: expect.any(String), reversed_by: c.owner }])
    expect(await salaries()).toEqual([oldSlip])
    const checkReleased = async () => {
      expect(await claims()).toEqual(released)
      expect(await recoveries()).toEqual(reversedRecoveries)
      expect(await advanceState(c, advanceId)).toEqual({ status: 'disbursed', recovered_amount: zero, balance_amount: '5.000' })
      expect(await balances()).toEqual(outstanding)
      expect(await ledger()).toEqual(reversed)
      expect(await drawer()).toEqual(openingDrawer)
    }
    await checkReleased()
    const refused = await cancel(randomUUID())
    expect(refused.status).toBe(409)
    expect((await readJson(refused)).record.code).toBe('PAYROLL_RUN_ALREADY_CANCELLED')
    await checkReleased()

    // Reissue clears the original receivable; only the salary accounts stay remapped.
    await remap(asset)
    const replacement = await draft()
    expect(replacement.runId).not.toBe(first.runId)
    expect(replacement.runNo).not.toBe(first.runNo)
    expect(replacement.slipId).not.toBe(first.slipId)
    await checkReleased()
    const reissued = await processDraft(replacement, otherExpense, otherPayable)
    const finalLedger = await ledger()
    expect(finalLedger).toHaveLength(11)
    expect(finalLedger).toEqual(expect.arrayContaining([...reversed, ...reissued.rows]))
    const finalClaims = await claims()
    const finalRecoveries = await recoveries()
    const finalSalaries = await salaries()
    expect(finalClaims).toHaveLength(2)
    expect(finalClaims).toEqual(expect.arrayContaining([...released, expectedClaim(replacement.slipId)]))
    expect(finalRecoveries).toHaveLength(2)
    expect(finalRecoveries).toEqual(expect.arrayContaining([...reversedRecoveries, expectedRecovery(replacement.slipId)]))
    expect(new Set(finalRecoveries.map(row => row.id)).size).toBe(2)
    expect(finalSalaries).toHaveLength(2)
    expect(finalSalaries).toEqual(expect.arrayContaining([oldSlip, expectedSalary(replacement.runId, replacement.slipId)]))
    const checkReissued = async () => {
      expect(await ledger()).toEqual(finalLedger)
      expect(await claims()).toEqual(finalClaims)
      expect(await recoveries()).toEqual(finalRecoveries)
      expect(await salaries()).toEqual(finalSalaries)
      expect((await runRow(c, first.runId)).posting).toEqual(frozen)
      expect((await runRow(c, replacement.runId)).posting).toEqual(reissued.posting)
      expect(await q(c, `SELECT id, disbursed_amount::text, recovered_amount::text, balance_amount::text, status
        FROM employee_advances WHERE tenant_id = $1 AND user_id = $2`, [tenantId, emp.userId])).toEqual([{
        id: advanceId, disbursed_amount: '5.000', ...consumed,
      }])
      expect(await balances()).toEqual({ ...empty, [cash]: '-5.000', [otherExpense]: '288.250', [otherPayable]: '-283.250' })
      expect(await drawer()).toEqual(openingDrawer)
    }
    await checkReissued()
    const lateCancel = await cancel(cancelKey)
    expect(lateCancel.status).toBe(200)
    expect(lateCancel.headers.get('Idempotent-Replay')).toBe('true')
    await checkReissued()
    const submitRetry = await replacement.submit()
    expect(submitRetry.status).toBe(200)
    expect(submitRetry.headers.get('Idempotent-Replay')).toBe('true')
    await checkReissued()
    console.info('CLOSE-REISSUE bindings', JSON.stringify({
      tenantId, branchId: c.branchId, shift, openingCash: openingDrawer.expectedCash, finalCash: (await drawer()).expectedCash,
      advanceId, payoutId, currency: 'KWD', fiscalYearId, accounts: { cash, asset, expense, payable, otherAsset, otherExpense, otherPayable },
      salaries: finalSalaries, claims: finalClaims, recoveries: finalRecoveries, entries: finalLedger, balances: await balances(),
    }))
  }))
})
