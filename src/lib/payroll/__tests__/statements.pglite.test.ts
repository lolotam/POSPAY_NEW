/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { eq, sql } from 'drizzle-orm'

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
  commissionPayouts,
  glEntries,
  idempotencyKeys,
  payrollRuns,
  salarySlips,
  salonPayrollAllocations,
} from '@/lib/db/schema'
import { AbortWrite } from '@/lib/idempotency/server'
import {
  attendanceFixture,
  signingFixture,
  type Company,
  type Fixture,
} from '@/lib/attendance/test-support/fixtures'
import { seedSupportEmployees } from '@/lib/payroll/test-support/fixtures'
import {
  allocateSalonCommissionStatements,
  expectedCommissionEditionsFromEvidence,
  releaseSalonStatementAllocations,
} from '@/lib/payroll/statements'
import {
  listPayableSalonStatements,
  readSalonStatement,
} from '@/lib/commissions/statements/read'
import { countUnpaidSalonStatements } from '@/lib/commissions/statements/outstanding'
import { POST as createRun } from '@/app/api/payroll-runs/route'
import { GET as getRun } from '@/app/api/payroll-runs/[id]/route'
import { POST as reviewRun } from '@/app/api/payroll-runs/[id]/review/route'
import { POST as payStatementRoute } from '@/app/api/salon-statements/[id]/pay/route'

jest.setTimeout(60_000)

type Role = 'owner' | 'manager' | 'hr_manager' | 'accounts_manager' | 'cashier'
type Period = { payrollYear: number; payrollMonth: number }
type JsonRecord = Record<string, unknown>

const SALARY_KEYS = [
  'baseSalary',
  'grossPay',
  'netPay',
  'totalDeductions',
  'advanceDeduction',
] as const

const ALLOCATED_YEARS = [2020, 2021, 2022, 2023, 2024, 2025, 2026] as const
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

function prevPeriodOf(period: Period): Period {
  if (period.payrollMonth === 1) {
    return { payrollYear: period.payrollYear - 1, payrollMonth: 12 }
  }
  return { payrollYear: period.payrollYear, payrollMonth: period.payrollMonth - 1 }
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

function asRecord(value: unknown): JsonRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Expected JSON object')
  }
  return value as JsonRecord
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

function asUser(
  c: Company,
  id: string,
  role: Role,
): Awaited<ReturnType<typeof authWithCompany>> {
  const session = c.session(id)
  const resolved = {
    ...session,
    user: {
      ...session.user,
      id,
      tenantId: c.tenantId,
      role,
      businessType: 'salon' as const,
      isOwner: role === 'owner',
    },
  } as Awaited<ReturnType<typeof authWithCompany>>
  jest.mocked(authWithCompany).mockResolvedValue(resolved)
  jest.mocked(resolveUserIdRequired).mockResolvedValue(id)
  return resolved
}

function asOwner(c: Company) {
  return asUser(c, c.owner, 'owner')
}

function sessionOf(c: Company, id: string = c.owner) {
  return { user: { id, tenantId: c.tenantId, role: 'owner', businessType: 'salon' } }
}

function pgCodeOf(error: unknown): string | undefined {
  let candidate: unknown = error
  for (let depth = 0; depth < 8; depth += 1) {
    if (!candidate || typeof candidate !== 'object') break
    const level = candidate as { code?: unknown; cause?: unknown }
    if (typeof level.code === 'string') return level.code
    candidate = level.cause
  }
  return undefined
}

function pgTextOf(error: unknown): string {
  const parts: string[] = []
  let candidate: unknown = error
  for (let depth = 0; depth < 8; depth += 1) {
    if (!candidate || typeof candidate !== 'object') break
    const level = candidate as { message?: unknown; constraint?: unknown; detail?: unknown; cause?: unknown }
    if (typeof level.constraint === 'string') parts.push(level.constraint)
    if (typeof level.message === 'string') parts.push(level.message)
    if (typeof level.detail === 'string') parts.push(level.detail)
    candidate = level.cause
  }
  return parts.join(' ')
}

async function expectAbort409(promise: Promise<unknown>, expectedCode: string): Promise<void> {
  let caught: unknown
  try {
    await promise
  } catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(AbortWrite)
  const abort = caught as AbortWrite
  expect(abort.response.status).toBe(409)
  const body = asRecord(await abort.response.json())
  expect(body.code).toBe(expectedCode)
}

let fx: Fixture

async function q<T>(c: Company, text: string, values: unknown[] = []): Promise<T[]> {
  return fx.pg.transaction(async (tx) => {
    await tx.query("SELECT set_config('app.tenant_id', $1, true)", [c.tenantId])
    await tx.query("SELECT set_config('app.branch_ids', '*', true)")
    return (await tx.query<T>(text, values)).rows
  })
}

async function setTenantCurrency(c: Company, currency: string): Promise<void> {
  await q(c, 'UPDATE tenants SET currency = $2 WHERE id = $1', [c.tenantId, currency])
}

async function seedEmployee(
  c: Company,
  options: { department?: string; baseSalary?: string; salaryStructureId?: string | null } = {},
): Promise<{ userId: string; profileId: string; department: string; baseSalary: string }> {
  const department = options.department ?? `s3-dept-${randomUUID().slice(0, 8)}`
  const baseSalary = options.baseSalary ?? '300.000'
  const userId = await c.person('cashier', 'company', 'active', true)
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

async function seedStructureWithGrossDeduction(
  c: Company,
  baseSalary: string,
  deductionFormula: string,
): Promise<{ structureId: string; basicId: string; deductionId: string }> {
  const structureId = randomUUID()
  const basicId = randomUUID()
  const deductionId = randomUUID()
  await q(
    c,
    'INSERT INTO salary_structures (id, tenant_id, name, is_active) VALUES ($1, $2, $3, true)',
    [structureId, c.tenantId, `S3-Struct-${structureId.slice(0, 8)}`],
  )
  await q(
    c,
    `INSERT INTO salary_components (id, tenant_id, name, abbreviation, component_type, default_amount, is_active, sort_order)
     VALUES ($1, $2, 'Basic Pay', 'BASIC', 'earning', $3, true, 1)`,
    [basicId, c.tenantId, baseSalary],
  )
  await q(
    c,
    `INSERT INTO salary_components (id, tenant_id, name, abbreviation, component_type, formula_expression, default_amount, is_active, sort_order)
     VALUES ($1, $2, 'Social Security', 'SOC', 'deduction', $3, '0.000', true, 2)`,
    [deductionId, c.tenantId, deductionFormula],
  )
  await q(
    c,
    `INSERT INTO salary_structure_components (tenant_id, structure_id, component_id, sort_order, is_active)
     VALUES ($1, $2, $3, 1, true), ($1, $2, $4, 2, true)`,
    [c.tenantId, structureId, basicId, deductionId],
  )
  return { structureId, basicId, deductionId }
}

async function seedSalonStatement(
  c: Company,
  input: {
    userId: string
    period: Period
    edition: number
    currency?: string
    totalAmount: string
    status: 'draft' | 'approved' | 'paid'
    disposition?: 'payable' | 'closed_zero' | 'carry_forward' | null
    employeeName?: string
  },
): Promise<{ id: string; payoutNo: string }> {
  const id = randomUUID()
  const payoutNo = `PAY-S3-${id.slice(0, 8)}`
  const currency = input.currency ?? 'KWD'
  const { startDate, endDate } = monthBounds(input.period)
  const employeeName = input.employeeName ?? 'Salon Stylist'

  // pospay_salon_payout_guard requires every salon statement to be inserted as draft first.
  await q(
    c,
    `INSERT INTO commission_payouts (
       id, tenant_id, payout_no, user_id, period_start, period_end,
       total_amount, commissions_count, status, origin, employee_name,
       currency, edition, created_by, created_at
     ) VALUES (
       $1, $2, $3, $4, $5::date, $6::date,
       $7::numeric(14,3), 1, 'draft', 'salon', $8,
       $9, $10, $11, CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
     )`,
    [id, c.tenantId, payoutNo, input.userId, startDate, endDate, input.totalAmount, employeeName, currency, input.edition, c.owner],
  )

  if (input.status === 'approved' || input.status === 'paid') {
    const disposition = input.disposition ?? 'payable'
    await q(
      c,
      `UPDATE commission_payouts
          SET status = 'approved',
              approved_by = $3,
              approved_at = '2026-12-01T07:00:00.000Z'::timestamp,
              disposition = $4
        WHERE tenant_id = $1 AND id = $2`,
      [c.tenantId, id, c.owner, disposition],
    )
  }

  if (input.status === 'paid') {
    await q(
      c,
      `UPDATE commission_payouts
          SET status = 'paid',
              paid_by = $3,
              paid_at = '2026-12-01T08:00:00.000Z'::timestamp,
              payment_method = 'bank_transfer',
              payment_reference = $4,
              settled_amount = round(total_amount, CASE WHEN currency IN ('KWD', 'BHD', 'OMR') THEN 3 ELSE 2 END),
              auto_posted = false,
              posting_note = 'posting skipped: auto-post off'
        WHERE tenant_id = $1 AND id = $2`,
      [c.tenantId, id, c.owner, `BNK-${id.slice(0, 8)}`],
    )
  }

  return { id, payoutNo }
}

async function seedLegacyPayout(
  c: Company,
  userId: string,
  period: Period,
  totalAmount: string,
): Promise<string> {
  const id = randomUUID()
  const { startDate, endDate } = monthBounds(period)
  await q(
    c,
    `INSERT INTO commission_payouts (
       id, tenant_id, payout_no, user_id, period_start, period_end,
       total_amount, commissions_count, status, origin, created_by
     ) VALUES ($1, $2, $3, $4, $5::date, $6::date, $7::numeric(14,3), 1, 'approved', 'legacy', $8)`,
    [id, c.tenantId, `LEG-${id.slice(0, 8)}`, userId, startDate, endDate, totalAmount, c.owner],
  )
  return id
}

async function seedDraftSlip(
  c: Company,
  emp: { userId: string; profileId: string },
  period: Period,
): Promise<{ slipId: string; slipNo: string; runId: string; runNo: string }> {
  const runId = randomUUID()
  const runNo = `PR-S3-${runId.slice(0, 8)}`
  const slipId = randomUUID()
  const slipNo = `SAL-S3-${slipId.slice(0, 8)}`
  const { startDate, endDate } = monthBounds(period)
  await q(
    c,
    `INSERT INTO payroll_runs (id, tenant_id, run_no, payroll_year, payroll_month, status, review_version, created_by)
     VALUES ($1, $2, $3, $4, $5, 'draft', 1, $6)`,
    [runId, c.tenantId, runNo, period.payrollYear, period.payrollMonth, c.owner],
  )
  await q(
    c,
    `INSERT INTO salary_slips (
       id, tenant_id, slip_no, employee_profile_id, user_id, employee_name,
       payroll_year, payroll_month, start_date, end_date, base_salary,
       status, payroll_run_id, created_by
     ) VALUES (
       $1, $2, $3, $4, $5, 'Salon Stylist',
       $6, $7, $8::date, $9::date, '300.000',
       'draft', $10, $11
     )`,
    [slipId, c.tenantId, slipNo, emp.profileId, emp.userId, period.payrollYear, period.payrollMonth, startDate, endDate, runId, c.owner],
  )
  return { slipId, slipNo, runId, runNo }
}

async function createDraftRunForDept(
  c: Company,
  period: Period,
  department: string,
): Promise<{
  runId: string
  runNo: string
  totalCommissions: string
  slipId: string
  slipNo: string
  commissionAmount: string
  grossPay: string
  totalDeductions: string
  netPay: string
  evidence: JsonRecord
}> {
  asOwner(c)
  const createRes = await createRun(
    makeReq('https://example.test/api/payroll-runs', 'POST', {
      body: { ...period, departments: [department] },
      key: randomUUID(),
    }),
  )
  expect(createRes.status).toBe(201)
  expectPrivateNoStore(createRes)
  const created = asRecord(await createRes.json())
  const runId = String(created.id)

  const detailRes = await getRun(
    makeReq(`https://example.test/api/payroll-runs/${runId}`, 'GET'),
    { params: Promise.resolve({ id: runId }) },
  )
  expect(detailRes.status).toBe(200)
  const detail = asRecord(await detailRes.json())
  const slips = detail.salarySlips as JsonRecord[]
  expect(slips).toHaveLength(1)
  const slip = slips[0]

  const [runRow] = await withTenant(sessionOf(c), (db) =>
    db
      .select({ runNo: payrollRuns.runNo, totalCommissions: payrollRuns.totalCommissions })
      .from(payrollRuns)
      .where(eq(payrollRuns.id, runId)),
  )
  const [slipRow] = await withTenant(sessionOf(c), (db) =>
    db
      .select({
        slipNo: salarySlips.slipNo,
        commissionAmount: salarySlips.commissionAmount,
        grossPay: salarySlips.grossPay,
        totalDeductions: salarySlips.totalDeductions,
        netPay: salarySlips.netPay,
      })
      .from(salarySlips)
      .where(eq(salarySlips.id, String(slip.id))),
  )

  return {
    runId,
    runNo: runRow.runNo,
    totalCommissions: String(runRow.totalCommissions),
    slipId: String(slip.id),
    slipNo: slipRow.slipNo,
    commissionAmount: String(slipRow.commissionAmount),
    grossPay: String(slipRow.grossPay),
    totalDeductions: String(slipRow.totalDeductions),
    netPay: String(slipRow.netPay),
    evidence: asRecord(slip.evidence),
  }
}

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  Object.assign(process.env, signingFixture())
  fx = await attendanceFixture()
  poolState.current = pgliteAsPool(fx.pg)
  await seedSupportEmployees(fx)
}, 120_000)

afterAll(async () => {
  poolState.current = undefined
  await fx?.pg.close()
})

beforeEach(() => {
  jest.clearAllMocks()
})

describe('slice 3 salon payroll statements (032 T017 / 033 T051)', () => {
  it('previews primary + supplemental KWD editions in draft with zero allocation rows', async () => {
    const period = allocatePeriod()
    const emp = await seedEmployee(fx.a, { baseSalary: '300.000' })
    const ed1 = await seedSalonStatement(fx.a, {
      userId: emp.userId,
      period,
      edition: 1,
      totalAmount: '20.000',
      status: 'approved',
      disposition: 'payable',
    })
    const ed2 = await seedSalonStatement(fx.a, {
      userId: emp.userId,
      period,
      edition: 2,
      totalAmount: '5.000',
      status: 'approved',
      disposition: 'payable',
    })

    const draft = await createDraftRunForDept(fx.a, period, emp.department)
    expect(draft.commissionAmount).toBe('25.000')
    expect(draft.grossPay).toBe('325.000')
    expect(draft.netPay).toBe('325.000')
    expect(draft.totalCommissions).toBe('25.000')

    const editions = expectedCommissionEditionsFromEvidence(draft.evidence)
    expect(editions.map((item) => item.payoutId).sort()).toEqual([ed1.id, ed2.id].sort())

    const allocRows = await withTenant(sessionOf(fx.a), (db) =>
      db
        .select({ payoutId: salonPayrollAllocations.payoutId })
        .from(salonPayrollAllocations)
        .where(eq(salonPayrollAllocations.slipId, draft.slipId)),
    )
    expect(allocRows).toHaveLength(0)
  })

  it('rounds each SAR edition at 2 decimals before summing and preserves negative rounding difference', async () => {
    await setTenantCurrency(fx.a, 'SAR')
    try {
      const periodPositive = allocatePeriod()
      const empPositive = await seedEmployee(fx.a, { baseSalary: '300.000' })
      await seedSalonStatement(fx.a, {
        userId: empPositive.userId,
        period: periodPositive,
        edition: 1,
        currency: 'SAR',
        totalAmount: '10.005',
        status: 'approved',
        disposition: 'payable',
      })
      await seedSalonStatement(fx.a, {
        userId: empPositive.userId,
        period: periodPositive,
        edition: 2,
        currency: 'SAR',
        totalAmount: '10.005',
        status: 'approved',
        disposition: 'payable',
      })

      const positiveDraft = await createDraftRunForDept(fx.a, periodPositive, empPositive.department)
      const positiveComm = asRecord(positiveDraft.evidence.commissions)
      expect(positiveDraft.commissionAmount).toBe('20.020')
      expect(positiveComm.totalPayable).toBe('20.020')
      expect(positiveComm.totalApprovedDue).toBe('20.010')
      expect(positiveComm.totalDifference).toBe('0.010')
      const positiveEditions = positiveComm.editions as JsonRecord[]
      expect(positiveEditions).toHaveLength(2)
      expect(positiveEditions.map((item) => item.payable)).toEqual(['10.01', '10.01'])

      const periodNegative = allocatePeriod()
      const empNegative = await seedEmployee(fx.a, { baseSalary: '300.000' })
      await seedSalonStatement(fx.a, {
        userId: empNegative.userId,
        period: periodNegative,
        edition: 1,
        currency: 'SAR',
        totalAmount: '10.004',
        status: 'approved',
        disposition: 'payable',
      })

      const negativeDraft = await createDraftRunForDept(fx.a, periodNegative, empNegative.department)
      const negativeComm = asRecord(negativeDraft.evidence.commissions)
      expect(negativeDraft.commissionAmount).toBe('10.000')
      expect(negativeComm.totalPayable).toBe('10.000')
      expect(negativeComm.totalApprovedDue).toBe('10.004')
      expect(negativeComm.totalDifference).toBe('-0.004')
      const negativeEditions = negativeComm.editions as JsonRecord[]
      expect(negativeEditions).toHaveLength(1)
      expect(negativeEditions[0].payable).toBe('10.00')
      expect(negativeEditions[0].difference).toBe('-0.004')
    } finally {
      await setTenantCurrency(fx.a, 'KWD')
    }
  })

  it('exposes commission payables in gross before evaluating a 10% gross deduction formula', async () => {
    const period = allocatePeriod()
    const structure = await seedStructureWithGrossDeduction(fx.a, '300.000', 'gross * 0.10')
    const emp = await seedEmployee(fx.a, {
      baseSalary: '300.000',
      salaryStructureId: structure.structureId,
    })
    await seedSalonStatement(fx.a, {
      userId: emp.userId,
      period,
      edition: 1,
      totalAmount: '25.000',
      status: 'approved',
      disposition: 'payable',
    })

    const draft = await createDraftRunForDept(fx.a, period, emp.department)
    expect(draft.commissionAmount).toBe('25.000')
    expect(draft.grossPay).toBe('325.000')
    expect(draft.totalDeductions).toBe('32.500')
    expect(draft.netPay).toBe('292.500')
  })

  it('records every exclusion reason, isolates tenants, excludes legacy/wrong-month, and includes carry-forward next month once', async () => {
    const period = allocatePeriod()
    const nextPeriod = nextPeriodOf(period)
    const prevPeriod = prevPeriodOf(period)
    const { startDate, endDate } = monthBounds(period)
    const emp = await seedEmployee(fx.a, { baseSalary: '300.000' })
    const empB = await seedEmployee(fx.b, { baseSalary: '300.000' })

    // Allocate one edition first so it is the only eligible row during allocation.
    const alreadyAllocated = await seedSalonStatement(fx.a, {
      userId: emp.userId,
      period,
      edition: 1,
      totalAmount: '13.000',
      status: 'approved',
      disposition: 'payable',
    })
    const priorSlip = await seedDraftSlip(fx.a, emp, prevPeriod)
    await withTenant(sessionOf(fx.a), (db) =>
      allocateSalonCommissionStatements(db, {
        tenantId: fx.a.tenantId,
        actorId: fx.a.owner,
        currency: 'KWD',
        slips: [
          {
            slipId: priorSlip.slipId,
            userId: emp.userId,
            startDate,
            endDate,
            expectedEditions: [
              {
                payoutId: alreadyAllocated.id,
                approvedDue: '13.000',
                payableDb: '13.000',
                difference: '0.000',
              },
            ],
          },
        ],
      }),
    )

    const paidStmt = await seedSalonStatement(fx.a, {
      userId: emp.userId,
      period,
      edition: 3,
      totalAmount: '11.000',
      status: 'paid',
      disposition: 'payable',
    })
    const closedZeroStmt = await seedSalonStatement(fx.a, {
      userId: emp.userId,
      period,
      edition: 4,
      totalAmount: '0.000',
      status: 'approved',
      disposition: 'closed_zero',
    })
    const carryStmt = await seedSalonStatement(fx.a, {
      userId: emp.userId,
      period,
      edition: 5,
      totalAmount: '-3.000',
      status: 'approved',
      disposition: 'carry_forward',
    })
    const mismatchStmt = await seedSalonStatement(fx.a, {
      userId: emp.userId,
      period,
      edition: 6,
      currency: 'SAR',
      totalAmount: '12.000',
      status: 'approved',
      disposition: 'payable',
    })
    const eligibleStmt = await seedSalonStatement(fx.a, {
      userId: emp.userId,
      period,
      edition: 7,
      totalAmount: '9.000',
      status: 'approved',
      disposition: 'payable',
    })
    // Seed draft last: salon_payout_active_draft_uq allows only one active draft per (tenant, user, currency, month),
    // and seedSalonStatement inserts every row as draft first before transitioning it.
    const draftStmt = await seedSalonStatement(fx.a, {
      userId: emp.userId,
      period,
      edition: 8,
      totalAmount: '10.000',
      status: 'draft',
    })
    const legacyId = await seedLegacyPayout(fx.a, emp.userId, period, '50.000')
    const wrongMonthStmt = await seedSalonStatement(fx.a, {
      userId: emp.userId,
      period: prevPeriod,
      edition: 1,
      totalAmount: '40.000',
      status: 'approved',
      disposition: 'payable',
    })
    const carryNextMonthStmt = await seedSalonStatement(fx.a, {
      userId: emp.userId,
      period: nextPeriod,
      edition: 1,
      totalAmount: '17.000',
      status: 'approved',
      disposition: 'payable',
    })
    const tenantBStmt = await seedSalonStatement(fx.b, {
      userId: empB.userId,
      period,
      edition: 1,
      totalAmount: '99.000',
      status: 'approved',
      disposition: 'payable',
    })

    const draft = await createDraftRunForDept(fx.a, period, emp.department)
    const comm = asRecord(draft.evidence.commissions)
    const editions = comm.editions as JsonRecord[]
    const excluded = comm.excluded as JsonRecord[]

    expect(draft.commissionAmount).toBe('9.000')
    expect(editions.map((item) => item.payoutId)).toEqual([eligibleStmt.id])

    const reasonsById = new Map<string, string>(
      excluded.map((item) => [String(item.payoutId), String(item.reason)]),
    )
    expect(reasonsById.get(draftStmt.id)).toBe('DRAFT')
    expect(reasonsById.get(paidStmt.id)).toBe('PAID_BY_BANK')
    expect(reasonsById.get(closedZeroStmt.id)).toBe('CLOSED_ZERO')
    expect(reasonsById.get(carryStmt.id)).toBe('CARRY_FORWARD')
    expect(reasonsById.get(mismatchStmt.id)).toBe('CURRENCY_MISMATCH')
    expect(reasonsById.get(alreadyAllocated.id)).toBe('ALREADY_IN_PAYROLL')

    expect(reasonsById.has(legacyId)).toBe(false)
    expect(reasonsById.has(wrongMonthStmt.id)).toBe(false)
    expect(reasonsById.has(carryNextMonthStmt.id)).toBe(false)
    expect(reasonsById.has(tenantBStmt.id)).toBe(false)

    // Tenant B statement is completely invisible under Tenant A RLS session.
    const crossRead = await withTenant(sessionOf(fx.a), (db) =>
      readSalonStatement(db, fx.a.tenantId, tenantBStmt.id, { page: 1, pageSize: 25 }),
    )
    expect(crossRead).toBeNull()
    const payableA = await withTenant(sessionOf(fx.a), (db) =>
      listPayableSalonStatements(db, fx.a.tenantId, { page: 1, pageSize: 100 }),
    )
    expect(payableA.items.some((item) => item.id === tenantBStmt.id)).toBe(false)
    asOwner(fx.a)
    const crossPayRes = await payStatementRoute(
      makeReq(`https://example.test/api/salon-statements/${tenantBStmt.id}/pay`, 'POST', {
        body: { paymentMethod: 'bank_transfer', paymentReference: 'CROSS-TENANT' },
        key: randomUUID(),
      }),
      { params: Promise.resolve({ id: tenantBStmt.id }) },
    )
    expect(crossPayRes.status).toBe(404)

    // Next-month approved payable edition (carrying forward prior balance) is included once at approved total_amount.
    const nextDraft = await createDraftRunForDept(fx.a, nextPeriod, emp.department)
    const nextEditions = expectedCommissionEditionsFromEvidence(nextDraft.evidence)
    expect(nextDraft.commissionAmount).toBe('17.000')
    expect(nextEditions).toEqual([
      {
        payoutId: carryNextMonthStmt.id,
        approvedDue: '17.000',
        payableDb: '17.000',
        difference: '0.000',
      },
    ])
  })

  it('aborts allocation with 409 PAYROLL_REVIEW_CHANGED when bank settles first, then refreshes via review and allocates remaining edition', async () => {
    const period = allocatePeriod()
    const { startDate, endDate } = monthBounds(period)
    const emp = await seedEmployee(fx.a, { baseSalary: '300.000' })
    const ed1 = await seedSalonStatement(fx.a, {
      userId: emp.userId,
      period,
      edition: 1,
      totalAmount: '20.000',
      status: 'approved',
      disposition: 'payable',
    })
    const ed2 = await seedSalonStatement(fx.a, {
      userId: emp.userId,
      period,
      edition: 2,
      totalAmount: '5.000',
      status: 'approved',
      disposition: 'payable',
    })

    const draft = await createDraftRunForDept(fx.a, period, emp.department)
    expect(draft.commissionAmount).toBe('25.000')

    // Bank wins while payroll draft is open.
    asOwner(fx.a)
    const bankRes = await payStatementRoute(
      makeReq(`https://example.test/api/salon-statements/${ed1.id}/pay`, 'POST', {
        body: { paymentMethod: 'bank_transfer', paymentReference: 'BANK-WIN-001' },
        key: randomUUID(),
      }),
      { params: Promise.resolve({ id: ed1.id }) },
    )
    expect(bankRes.status).toBe(200)
    const bankBody = asRecord(await bankRes.json())
    expect(bankBody.status).toBe('PAID')

    const staleExpected = expectedCommissionEditionsFromEvidence(draft.evidence)
    await expectAbort409(
      withTenant(sessionOf(fx.a), (db) =>
        allocateSalonCommissionStatements(db, {
          tenantId: fx.a.tenantId,
          actorId: fx.a.owner,
          currency: 'KWD',
          slips: [
            {
              slipId: draft.slipId,
              userId: emp.userId,
              startDate,
              endDate,
              expectedEditions: staleExpected,
            },
          ],
        }),
      ),
      'PAYROLL_REVIEW_CHANGED',
    )

    const zeroAllocs = await withTenant(sessionOf(fx.a), (db) =>
      db
        .select({ payoutId: salonPayrollAllocations.payoutId })
        .from(salonPayrollAllocations)
        .where(eq(salonPayrollAllocations.slipId, draft.slipId)),
    )
    expect(zeroAllocs).toHaveLength(0)

    // Review refreshes the run: drops paid edition as PAID_BY_BANK and updates commissionAmount.
    asOwner(fx.a)
    const reviewRes = await reviewRun(
      makeReq(`https://example.test/api/payroll-runs/${draft.runId}/review`, 'POST', {
        body: { reviewVersion: 1, confirmations: [] },
        key: randomUUID(),
      }),
      { params: Promise.resolve({ id: draft.runId }) },
    )
    expect(reviewRes.status).toBe(200)
    const reviewBody = asRecord(await reviewRes.json())
    expect(reviewBody.reviewVersion).toBe(2)
    expect(reviewBody.slipChanges).toEqual([{ slipId: draft.slipId, changed: true }])

    const [refreshedSlip] = await withTenant(sessionOf(fx.a), (db) =>
      db
        .select({ commissionAmount: salarySlips.commissionAmount, evidence: salarySlips.evidence })
        .from(salarySlips)
        .where(eq(salarySlips.id, draft.slipId)),
    )
    expect(String(refreshedSlip.commissionAmount)).toBe('5.000')
    const refreshedComm = asRecord(asRecord(refreshedSlip.evidence).commissions)
    const excluded = refreshedComm.excluded as JsonRecord[]
    expect(excluded.find((item) => item.payoutId === ed1.id)?.reason).toBe('PAID_BY_BANK')

    const freshExpected = expectedCommissionEditionsFromEvidence(refreshedSlip.evidence)
    expect(freshExpected.map((item) => item.payoutId)).toEqual([ed2.id])

    const allocated = await withTenant(sessionOf(fx.a), (db) =>
      allocateSalonCommissionStatements(db, {
        tenantId: fx.a.tenantId,
        actorId: fx.a.owner,
        currency: 'KWD',
        slips: [
          {
            slipId: draft.slipId,
            userId: emp.userId,
            startDate,
            endDate,
            expectedEditions: freshExpected,
          },
        ],
      }),
    )
    expect(allocated.allocatedCount).toBe(1)
    expect(allocated.allocations[0].payoutId).toBe(ed2.id)
  })

  it('enforces reciprocal exclusion, privacy, DB unique index 23505, unpaid guard, and edition 3 independence after allocation', async () => {
    const period = allocatePeriod()
    const { startDate, endDate } = monthBounds(period)
    const emp = await seedEmployee(fx.a, { baseSalary: '300.000' })
    const ed1 = await seedSalonStatement(fx.a, {
      userId: emp.userId,
      period,
      edition: 1,
      totalAmount: '20.000',
      status: 'approved',
      disposition: 'payable',
    })

    const draft = await createDraftRunForDept(fx.a, period, emp.department)
    const expected = expectedCommissionEditionsFromEvidence(draft.evidence)

    const unpaidBefore = await withTenant(sessionOf(fx.a), (db) =>
      countUnpaidSalonStatements(db, fx.a.tenantId),
    )

    await withTenant(sessionOf(fx.a), (db) =>
      allocateSalonCommissionStatements(db, {
        tenantId: fx.a.tenantId,
        actorId: fx.a.owner,
        currency: 'KWD',
        slips: [
          {
            slipId: draft.slipId,
            userId: emp.userId,
            startDate,
            endDate,
            expectedEditions: expected,
          },
        ],
      }),
    )

    // Excluded from both total and items of listPayableSalonStatements.
    const queue = await withTenant(sessionOf(fx.a), (db) =>
      listPayableSalonStatements(db, fx.a.tenantId, {
        page: 1,
        pageSize: 100,
        month: `${period.payrollYear}-${String(period.payrollMonth).padStart(2, '0')}`,
      }),
    )
    expect(queue.total).toBe(0)
    expect(queue.items).toHaveLength(0)

    // readSalonStatement preserves APPROVED/payable/payment:null and exposes only safe allocation keys.
    const detail = await withTenant(sessionOf(fx.a), (db) =>
      readSalonStatement(db, fx.a.tenantId, ed1.id, { page: 1, pageSize: 25 }),
    )
    expect(detail).not.toBeNull()
    expect(detail?.status).toBe('APPROVED')
    expect(detail?.disposition).toBe('payable')
    expect(detail?.payment).toBeNull()
    expect(detail?.payrollAllocation).toMatchObject({
      slipId: draft.slipId,
      slipNo: draft.slipNo,
      runId: draft.runId,
      runNo: draft.runNo,
      currency: 'KWD',
      payable: '20.000',
      difference: '0.000',
    })
    expect(typeof detail?.payrollAllocation?.allocatedAt).toBe('string')
    const detailRecord = detail as unknown as JsonRecord
    const allocRecord = detail?.payrollAllocation as unknown as JsonRecord
    for (const salaryKey of SALARY_KEYS) {
      expect(salaryKey in detailRecord).toBe(false)
      expect(salaryKey in allocRecord).toBe(false)
    }

    // Bank payment returns 409 STATEMENT_IN_PAYROLL + private, no-store and writes nothing.
    const payKey = randomUUID()
    asOwner(fx.a)
    const payRes = await payStatementRoute(
      makeReq(`https://example.test/api/salon-statements/${ed1.id}/pay`, 'POST', {
        body: { paymentMethod: 'bank_transfer', paymentReference: 'BLOCKED-BY-PAYROLL' },
        key: payKey,
      }),
      { params: Promise.resolve({ id: ed1.id }) },
    )
    expect(payRes.status).toBe(409)
    expectPrivateNoStore(payRes)
    const payBody = asRecord(await payRes.json())
    expect(payBody.code).toBe('STATEMENT_IN_PAYROLL')
    expect(asRecord(payBody.payrollReference)).toMatchObject({
      slipId: draft.slipId,
      slipNo: draft.slipNo,
      runId: draft.runId,
      runNo: draft.runNo,
    })

    const [payoutAfter] = await withTenant(sessionOf(fx.a), (db) =>
      db
        .select({ status: commissionPayouts.status, paidAt: commissionPayouts.paidAt })
        .from(commissionPayouts)
        .where(eq(commissionPayouts.id, ed1.id)),
    )
    expect(payoutAfter.status).toBe('approved')
    expect(payoutAfter.paidAt).toBeNull()

    const glRows = await withTenant(sessionOf(fx.a), (db) =>
      db.select({ id: glEntries.id }).from(glEntries).where(eq(glEntries.voucherId, ed1.id)),
    )
    expect(glRows).toHaveLength(0)

    const receiptRows = await withTenant(sessionOf(fx.a), (db) =>
      db.select({ key: idempotencyKeys.key }).from(idempotencyKeys).where(eq(idempotencyKeys.key, payKey)),
    )
    expect(receiptRows).toHaveLength(0)

    // Second slip cannot claim via helper (409 PAYROLL_REVIEW_CHANGED) or raw insert (23505).
    const secondSlip = await seedDraftSlip(fx.a, emp, nextPeriodOf(period))
    await expectAbort409(
      withTenant(sessionOf(fx.a), (db) =>
        allocateSalonCommissionStatements(db, {
          tenantId: fx.a.tenantId,
          actorId: fx.a.owner,
          currency: 'KWD',
          slips: [
            {
              slipId: secondSlip.slipId,
              userId: emp.userId,
              startDate,
              endDate,
              expectedEditions: expected,
            },
          ],
        }),
      ),
      'PAYROLL_REVIEW_CHANGED',
    )

    let rawError: unknown
    try {
      await withTenant(sessionOf(fx.a), (db) =>
        db.execute(sql`
          INSERT INTO salon_payroll_allocations (
            tenant_id, slip_id, payout_id, user_id, currency,
            approved_due, payable, difference, created_by
          ) VALUES (
            ${fx.a.tenantId}::uuid, ${secondSlip.slipId}::uuid, ${ed1.id}::uuid,
            ${emp.userId}::uuid, 'KWD', '20.000'::numeric, '20.000'::numeric,
            '0.000'::numeric, ${fx.a.owner}::uuid
          )
        `),
      )
    } catch (error) {
      rawError = error
    }
    expect(pgCodeOf(rawError)).toBe('23505')
    expect(pgTextOf(rawError)).toContain('salon_payroll_allocations_open_payout_uq')

    // Switch-away guard still counts the allocated approved payable statement.
    const unpaidAfter = await withTenant(sessionOf(fx.a), (db) =>
      countUnpaidSalonStatements(db, fx.a.tenantId),
    )
    expect(unpaidAfter).toBe(unpaidBefore)

    // Later edition 3 supplement stays available in 4.6 without modifying allocated slip.
    const ed3 = await seedSalonStatement(fx.a, {
      userId: emp.userId,
      period,
      edition: 3,
      totalAmount: '7.500',
      status: 'approved',
      disposition: 'payable',
    })
    const queueAfterEd3 = await withTenant(sessionOf(fx.a), (db) =>
      listPayableSalonStatements(db, fx.a.tenantId, {
        page: 1,
        pageSize: 100,
        month: `${period.payrollYear}-${String(period.payrollMonth).padStart(2, '0')}`,
      }),
    )
    expect(queueAfterEd3.total).toBe(1)
    expect(queueAfterEd3.items.map((item) => item.id)).toEqual([ed3.id])

    const allocatedAllocs = await withTenant(sessionOf(fx.a), (db) =>
      db
        .select({ payoutId: salonPayrollAllocations.payoutId })
        .from(salonPayrollAllocations)
        .where(eq(salonPayrollAllocations.slipId, draft.slipId)),
    )
    expect(allocatedAllocs.map((row) => row.payoutId)).toEqual([ed1.id])
  })

  it('releases allocations while keeping historical rows, restores 4.6 availability, and allows bank payment or reallocation', async () => {
    // Branch A: release then pay by bank transfer.
    const periodBank = allocatePeriod()
    const boundsBank = monthBounds(periodBank)
    const empBank = await seedEmployee(fx.a, { baseSalary: '300.000' })
    const stmtBank = await seedSalonStatement(fx.a, {
      userId: empBank.userId,
      period: periodBank,
      edition: 1,
      totalAmount: '15.000',
      status: 'approved',
      disposition: 'payable',
    })
    const draftBank = await createDraftRunForDept(fx.a, periodBank, empBank.department)
    await withTenant(sessionOf(fx.a), (db) =>
      allocateSalonCommissionStatements(db, {
        tenantId: fx.a.tenantId,
        actorId: fx.a.owner,
        currency: 'KWD',
        slips: [
          {
            slipId: draftBank.slipId,
            userId: empBank.userId,
            startDate: boundsBank.startDate,
            endDate: boundsBank.endDate,
            expectedEditions: expectedCommissionEditionsFromEvidence(draftBank.evidence),
          },
        ],
      }),
    )

    const releaseBank = await withTenant(sessionOf(fx.a), (db) =>
      releaseSalonStatementAllocations(db, {
        tenantId: fx.a.tenantId,
        actorId: fx.a.owner,
        slipIds: [draftBank.slipId],
      }),
    )
    expect(releaseBank).toEqual({ releasedCount: 1, payoutIds: [stmtBank.id] })

    const retainedRows = await withTenant(sessionOf(fx.a), (db) =>
      db
        .select({
          releasedAt: salonPayrollAllocations.releasedAt,
          releasedBy: salonPayrollAllocations.releasedBy,
        })
        .from(salonPayrollAllocations)
        .where(eq(salonPayrollAllocations.payoutId, stmtBank.id)),
    )
    expect(retainedRows).toHaveLength(1)
    expect(retainedRows[0].releasedAt).not.toBeNull()
    expect(retainedRows[0].releasedBy).toBe(fx.a.owner)

    const restoredQueue = await withTenant(sessionOf(fx.a), (db) =>
      listPayableSalonStatements(db, fx.a.tenantId, {
        page: 1,
        pageSize: 100,
        month: `${periodBank.payrollYear}-${boundsBank.mm}`,
      }),
    )
    expect(restoredQueue.items.map((item) => item.id)).toContain(stmtBank.id)

    const restoredDetail = await withTenant(sessionOf(fx.a), (db) =>
      readSalonStatement(db, fx.a.tenantId, stmtBank.id, { page: 1, pageSize: 25 }),
    )
    expect(restoredDetail?.payrollAllocation).toBeNull()

    asOwner(fx.a)
    const bankPayRes = await payStatementRoute(
      makeReq(`https://example.test/api/salon-statements/${stmtBank.id}/pay`, 'POST', {
        body: { paymentMethod: 'bank_transfer', paymentReference: 'POST-RELEASE-PAY' },
        key: randomUUID(),
      }),
      { params: Promise.resolve({ id: stmtBank.id }) },
    )
    expect(bankPayRes.status).toBe(200)
    expect(asRecord(await bankPayRes.json()).status).toBe('PAID')

    // Branch B: release then reallocate to a fresh reissued slip.
    const periodReissue = allocatePeriod()
    const boundsReissue = monthBounds(periodReissue)
    const empReissue = await seedEmployee(fx.a, { baseSalary: '300.000' })
    const stmtReissue = await seedSalonStatement(fx.a, {
      userId: empReissue.userId,
      period: periodReissue,
      edition: 1,
      totalAmount: '18.000',
      status: 'approved',
      disposition: 'payable',
    })
    const draftReissue = await createDraftRunForDept(fx.a, periodReissue, empReissue.department)
    const reissueExpected = expectedCommissionEditionsFromEvidence(draftReissue.evidence)

    await withTenant(sessionOf(fx.a), (db) =>
      allocateSalonCommissionStatements(db, {
        tenantId: fx.a.tenantId,
        actorId: fx.a.owner,
        currency: 'KWD',
        slips: [
          {
            slipId: draftReissue.slipId,
            userId: empReissue.userId,
            startDate: boundsReissue.startDate,
            endDate: boundsReissue.endDate,
            expectedEditions: reissueExpected,
          },
        ],
      }),
    )
    await withTenant(sessionOf(fx.a), (db) =>
      releaseSalonStatementAllocations(db, {
        tenantId: fx.a.tenantId,
        actorId: fx.a.owner,
        slipIds: [draftReissue.slipId],
      }),
    )

    const freshSlip = await seedDraftSlip(fx.a, empReissue, nextPeriodOf(periodReissue))
    const reallocated = await withTenant(sessionOf(fx.a), (db) =>
      allocateSalonCommissionStatements(db, {
        tenantId: fx.a.tenantId,
        actorId: fx.a.owner,
        currency: 'KWD',
        slips: [
          {
            slipId: freshSlip.slipId,
            userId: empReissue.userId,
            startDate: boundsReissue.startDate,
            endDate: boundsReissue.endDate,
            expectedEditions: reissueExpected,
          },
        ],
      }),
    )
    expect(reallocated.allocatedCount).toBe(1)

    const history = await withTenant(sessionOf(fx.a), (db) =>
      db
        .select({
          slipId: salonPayrollAllocations.slipId,
          releasedAt: salonPayrollAllocations.releasedAt,
        })
        .from(salonPayrollAllocations)
        .where(eq(salonPayrollAllocations.payoutId, stmtReissue.id)),
    )
    expect(history).toHaveLength(2)
    expect(history.filter((row) => row.releasedAt !== null).map((row) => row.slipId)).toEqual([draftReissue.slipId])
    expect(history.filter((row) => row.releasedAt === null).map((row) => row.slipId)).toEqual([freshSlip.slipId])
  })

  it('fails closed with 409 PAYROLL_REVIEW_CHANGED on missing, malformed, or duplicate evidence editions', async () => {
    const dupId = randomUUID()
    const invalidInputs: unknown[] = [
      null,
      undefined,
      'not-an-object',
      [],
      {},
      { commissions: null },
      { commissions: 'bad' },
      { commissions: {} },
      { commissions: { editions: 'bad' } },
      { commissions: { editions: [null] } },
      { commissions: { editions: [{ payoutId: '', approvedDue: '1.000', payableDb: '1.000', difference: '0.000' }] } },
      { commissions: { editions: [{ payoutId: 'not-a-uuid', approvedDue: '1.000', payableDb: '1.000', difference: '0.000' }] } },
      { commissions: { editions: [{ payoutId: dupId, approvedDue: 1, payableDb: '1.000', difference: '0.000' }] } },
      {
        commissions: {
          editions: [
            { payoutId: dupId, approvedDue: '1.000', payableDb: '1.000', difference: '0.000' },
            { payoutId: dupId, approvedDue: '1.000', payableDb: '1.000', difference: '0.000' },
          ],
        },
      },
    ]

    for (const invalid of invalidInputs) {
      await expectAbort409(
        Promise.resolve().then(() => expectedCommissionEditionsFromEvidence(invalid)),
        'PAYROLL_REVIEW_CHANGED',
      )
    }

    const period = allocatePeriod()
    const { startDate, endDate } = monthBounds(period)
    const emp = await seedEmployee(fx.a, { baseSalary: '300.000' })
    const slip = await seedDraftSlip(fx.a, emp, period)
    await expectAbort409(
      withTenant(sessionOf(fx.a), (db) =>
        allocateSalonCommissionStatements(db, {
          tenantId: fx.a.tenantId,
          actorId: fx.a.owner,
          currency: 'KWD',
          slips: [
            {
              slipId: slip.slipId,
              userId: emp.userId,
              startDate,
              endDate,
              expectedEditions: [
                {
                  payoutId: 'not-a-uuid',
                  approvedDue: '1.000',
                  payableDb: '1.000',
                  difference: '0.000',
                },
              ],
            },
          ],
        }),
      ),
      'PAYROLL_REVIEW_CHANGED',
    )
  })

  it('rejects allocation with 403 for non-salon or suspended tenant', async () => {
    const period = allocatePeriod()
    const { startDate, endDate } = monthBounds(period)
    const emp = await seedEmployee(fx.a, { baseSalary: '300.000' })
    await seedSalonStatement(fx.a, {
      userId: emp.userId,
      period,
      edition: 1,
      totalAmount: '10.000',
      status: 'approved',
      disposition: 'payable',
    })
    const draft = await createDraftRunForDept(fx.a, period, emp.department)
    const expected = expectedCommissionEditionsFromEvidence(draft.evidence)

    const blockedStates: Array<{ businessType: string; status: string }> = [
      { businessType: 'retail', status: 'active' },
      { businessType: 'salon', status: 'suspended' },
    ]
    for (const state of blockedStates) {
      await q(
        fx.a,
        'UPDATE tenants SET business_type = $2, status = $3 WHERE id = $1',
        [fx.a.tenantId, state.businessType, state.status],
      )
      try {
        let caught: unknown
        try {
          await withTenant(sessionOf(fx.a), (db) =>
            allocateSalonCommissionStatements(db, {
              tenantId: fx.a.tenantId,
              actorId: fx.a.owner,
              currency: 'KWD',
              slips: [
                {
                  slipId: draft.slipId,
                  userId: emp.userId,
                  startDate,
                  endDate,
                  expectedEditions: expected,
                },
              ],
            }),
          )
        } catch (error) {
          caught = error
        }
        expect(caught).toBeInstanceOf(AbortWrite)
        expect((caught as AbortWrite).response.status).toBe(403)
      } finally {
        await q(
          fx.a,
          "UPDATE tenants SET business_type = 'salon', status = 'active' WHERE id = $1",
          [fx.a.tenantId],
        )
      }
    }
  })

  it('classifies foreign-currency SAR carry_forward as CURRENCY_MISMATCH and allocates KWD payable cleanly', async () => {
    const period = allocatePeriod()
    const { startDate, endDate } = monthBounds(period)
    const emp = await seedEmployee(fx.a, { baseSalary: '300.000' })
    const sarCarryStmt = await seedSalonStatement(fx.a, {
      userId: emp.userId,
      period,
      edition: 1,
      currency: 'SAR',
      totalAmount: '-3.000',
      status: 'approved',
      disposition: 'carry_forward',
    })
    const kwdPayableStmt = await seedSalonStatement(fx.a, {
      userId: emp.userId,
      period,
      edition: 2,
      currency: 'KWD',
      totalAmount: '14.000',
      status: 'approved',
      disposition: 'payable',
    })

    const draft = await createDraftRunForDept(fx.a, period, emp.department)
    const comm = asRecord(draft.evidence.commissions)
    const editions = comm.editions as JsonRecord[]
    const excluded = comm.excluded as JsonRecord[]
    const reasonsById = new Map<string, string>(
      excluded.map((item) => [String(item.payoutId), String(item.reason)]),
    )

    expect(draft.commissionAmount).toBe('14.000')
    expect(editions.map((item) => item.payoutId)).toEqual([kwdPayableStmt.id])
    expect(reasonsById.get(sarCarryStmt.id)).toBe('CURRENCY_MISMATCH')

    const allocated = await withTenant(sessionOf(fx.a), (db) =>
      allocateSalonCommissionStatements(db, {
        tenantId: fx.a.tenantId,
        actorId: fx.a.owner,
        currency: 'KWD',
        slips: [
          {
            slipId: draft.slipId,
            userId: emp.userId,
            startDate,
            endDate,
            expectedEditions: expectedCommissionEditionsFromEvidence(draft.evidence),
          },
        ],
      }),
    )
    expect(allocated.allocatedCount).toBe(1)
    expect(allocated.allocations.map((row) => row.payoutId)).toEqual([kwdPayableStmt.id])
  })
})
