/** @jest-environment node */
// src/app/api/__tests__/salary-slip-pdf.pglite.test.ts
import { fixture } from '@/lib/attendance/test-support/routes'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { NextRequest } from 'next/server'
import type { Company } from '@/lib/attendance/test-support/fixtures'
import { authWithCompany } from '@/lib/auth'
import { seedSupportEmployees } from '@/lib/payroll/test-support/fixtures'
import type { PayslipComponentProjection } from '@/lib/payroll/payslip'
import { toMinor, type MoneyInput } from '@/lib/money'
import * as pdfMod from '@/lib/payroll/pdf'
import { GET as listMySlips } from '../my/salary-slips/route'
import { GET as getMySlip } from '../my/salary-slips/[id]/route'
import { GET as getMySlipPdf } from '../my/salary-slips/[id]/pdf/route'
import { POST as createSlip } from '../salary-slips/route'
import { GET as getHrSlip } from '../salary-slips/[id]/route'
import { GET as getHrSlipPdf } from '../salary-slips/[id]/pdf/route'

jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: async () => null }))
jest.mock('@/lib/websocket/broadcast', () => ({ broadcastChange: jest.fn(), logAndBroadcast: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.setTimeout(30_000)

type Role = 'owner' | 'manager' | 'hr_manager' | 'cashier'
type JsonRecord = Record<string, unknown>
type Period = { payrollYear: number; payrollMonth: number }
type SlipStatus = 'draft' | 'submitted' | 'cancelled'

const FORBIDDEN_DETAIL_KEYS = [
  'evidence',
  'facts',
  'unresolvedFacts',
  'confirmations',
  'reviewFlags',
  'confirmableAbsenceIds',
  'sourceDigest',
  'advanceId',
  'payoutId',
  'branchId',
  'occurrenceId',
  'decisionId',
  'factId',
  'employeeProfileId',
  'payrollRunId',
  'formulaUsed',
  'componentId',
] as const

const EXPECTED_LIST_ITEM_KEYS = [
  'id',
  'slipNo',
  'companyName',
  'employeeName',
  'payrollMonth',
  'payrollYear',
  'startDate',
  'endDate',
  'currency',
  'totalWorkingDays',
  'paymentDays',
  'baseSalary',
  'grossPay',
  'totalDeductions',
  'totalEmployerContributions',
  'netPay',
  'commissionAmount',
  'advanceDeduction',
  'status',
  'paidAt',
] as const

const EXPECTED_DETAIL_KEYS = [
  'id',
  'slipNo',
  'companyName',
  'employeeName',
  'payrollMonth',
  'payrollYear',
  'startDate',
  'endDate',
  'currency',
  'totalWorkingDays',
  'paymentDays',
  'baseSalary',
  'grossPay',
  'totalDeductions',
  'totalEmployerContributions',
  'netPay',
  'commissionAmount',
  'advanceDeduction',
  'advanceRemainingBalance',
  'adjustments',
  'status',
  'paidAt',
  'components',
] as const

const ALLOCATED_YEARS = [2020, 2021, 2022, 2023, 2024, 2025, 2027, 2028, 2029, 2030] as const
let nextAllocIndex = 0
const allocatePeriod = (): Period => {
  const yearIndex = Math.floor(nextAllocIndex / 12)
  const month = (nextAllocIndex % 12) + 1
  nextAllocIndex += 1
  const year = ALLOCATED_YEARS[yearIndex]
  if (year === undefined) {
    throw new Error('Period allocator exceeded reserved year range')
  }
  return { payrollYear: year, payrollMonth: month }
}

const monthBounds = ({ payrollYear, payrollMonth }: Period) => {
  const mm = String(payrollMonth).padStart(2, '0')
  const lastDay = String(new Date(Date.UTC(payrollYear, payrollMonth, 0)).getUTCDate()).padStart(2, '0')
  return {
    startDate: `${payrollYear}-${mm}-01`,
    endDate: `${payrollYear}-${mm}-${lastDay}`,
    mm,
    days: Number(lastDay),
  }
}

const params = (id: string) => ({ params: Promise.resolve({ id }) })

const makeGetReq = (url: string): NextRequest => new NextRequest(url, { method: 'GET' })

const makePostReq = (
  url: string,
  body: unknown,
  options: { key?: string } = {},
): NextRequest => {
  const headers = new Headers({ 'Content-Type': 'application/json' })
  if (options.key !== undefined) headers.set('Idempotency-Key', options.key)
  return new NextRequest(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
}

const asRecord = (value: unknown): JsonRecord => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Expected JSON object')
  }
  return value as JsonRecord
}

const readJson = async (res: Response): Promise<{ text: string; data: unknown; record: JsonRecord }> => {
  const text = await res.text()
  const data: unknown = JSON.parse(text)
  return { text, data, record: asRecord(data) }
}

const expectPrivateNoStore = (res: Response): void => {
  const directives = (res.headers.get('cache-control') ?? '')
    .toLowerCase()
    .split(',')
    .map((part) => part.trim())
  expect(directives).toContain('private')
  expect(directives).toContain('no-store')
}

const expectPdfHeaders = (res: Response, expectedFilename: string): void => {
  expect(res.status).toBe(200)
  expect(res.headers.get('content-type')).toBe('application/pdf')
  expect(res.headers.get('content-disposition')).toBe(`attachment; filename="${expectedFilename}"`)
  expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  expectPrivateNoStore(res)
}

const expectValidEmbeddedPdf = (bytes: Buffer): void => {
  const latin1 = bytes.toString('latin1')
  expect(latin1.startsWith('%PDF-1.')).toBe(true)
  expect(latin1).toContain('%%EOF')
  expect(latin1).toContain('/FontFile2')
  expect(latin1).toContain('/Type0')
  expect(latin1).toContain('NotoSansArabic')
  expect(latin1).toContain('NotoSans')
  expect(latin1).not.toContain('/Helvetica')
  expect(latin1).not.toContain('Inter')
}

const countPdfPages = (bytes: Buffer): number => {
  const latin1 = bytes.toString('latin1')
  let maxCount = 0
  for (const match of latin1.matchAll(/\/Count\s+(\d+)/g)) {
    const count = Number(match[1])
    if (Number.isFinite(count) && count > maxCount) {
      maxCount = count
    }
  }
  return maxCount
}

const collectAllKeys = (value: unknown, out: Set<string> = new Set()): Set<string> => {
  if (Array.isArray(value)) {
    for (const item of value) collectAllKeys(item, out)
    return out
  }
  if (typeof value === 'object' && value !== null) {
    for (const [k, v] of Object.entries(value)) {
      out.add(k)
      collectAllKeys(v, out)
    }
  }
  return out
}

const q = <T>(c: Company, sql: string, values: unknown[] = []) =>
  fixture.pg.transaction(async (tx) => {
    await tx.query(`select set_config('app.tenant_id', $1, true)`, [c.tenantId])
    await tx.query(`select set_config('app.branch_ids', '*', true)`)
    return (await tx.query<T>(sql, values)).rows
  })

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

const asUnauthenticated = (): void => {
  jest.mocked(authWithCompany).mockResolvedValue(null as Awaited<ReturnType<typeof authWithCompany>>)
}

interface SeededEmployeeInfo {
  userId: string
  profileId: string
  fullName: string
}

const seedEmployee = async (
  c: Company,
  options: { role?: Role; scope?: string; fullName?: string; baseSalary?: string } = {},
): Promise<SeededEmployeeInfo> => {
  const role = options.role ?? 'cashier'
  const scope = options.scope ?? c.branchId
  const fullName = options.fullName ?? `Staff ${randomUUID().slice(0, 8)}`
  const baseSalary = options.baseSalary ?? '300.000'
  const userId = await c.person(role, scope, 'active', true)
  await q(
    c,
    `update users set full_name = $3 where tenant_id = $1 and id = $2`,
    [c.tenantId, userId, fullName],
  )
  const rows = await q<{ id: string }>(
    c,
    `update employee_profiles
     set department = 'Salon',
         employment_type = 'full_time',
         base_salary = $3,
         salary_frequency = 'monthly'
     where tenant_id = $1 and user_id = $2
     returning id`,
    [c.tenantId, userId, baseSalary],
  )
  const row = rows[0]
  if (!row) throw new Error('Expected updated employee_profiles row')
  return { userId, profileId: row.id, fullName }
}

const seedLinkedEmployee = async (
  c: Company,
  options: { role?: Role; scope?: 'company' | string; fullName?: string; isActiveMembership?: boolean } = {},
) => {
  const linked = await c.linked(options.isActiveMembership ?? true)
  const role = options.role ?? 'cashier'
  const accessMode = options.scope === 'company' ? 'company' : 'scoped'
  const fullName = options.fullName ?? `Linked ${randomUUID().slice(0, 8)}`
  await q(
    c,
    `update users set role = $3, access_mode = $4, full_name = $5 where tenant_id = $1 and id = $2`,
    [c.tenantId, linked.id, role, accessMode, fullName],
  )
  await q(
    c,
    `update account_tenants set role = $3, is_active = $4 where tenant_id = $1 and id = $2`,
    [c.tenantId, linked.membershipId, role, options.isActiveMembership ?? true],
  )
  const rows = await q<{ id: string }>(
    c,
    `update employee_profiles
     set department = 'Salon', employment_type = 'full_time', base_salary = '300.000', salary_frequency = 'monthly'
     where tenant_id = $1 and user_id = $2
     returning id`,
    [c.tenantId, linked.id],
  )
  const row = rows[0]
  if (!row) throw new Error('Expected linked employee_profiles row')
  return { ...linked, userId: linked.id, profileId: row.id, fullName }
}

interface SeededQuickstartSlip {
  slipId: string
  slipNo: string
  runId: string
  period: Period
  companyName: string
  employeeName: string
  privateIds: {
    advanceId: string
    payoutId: string
    branchId: string
    occurrenceId: string
    decisionId: string
    factId: string
    sourceDigest: string
    componentIds: string[]
  }
}

const seedQuickstartSlip = async (
  c: Company,
  emp: SeededEmployeeInfo,
  options: {
    period?: Period
    status?: SlipStatus
    slipNo?: string
    companyName?: string
    employeeName?: string
    extraComponentCount?: number
  } = {},
): Promise<SeededQuickstartSlip> => {
  const period = options.period ?? allocatePeriod()
  const { startDate, endDate, mm } = monthBounds(period)
  const status = options.status ?? 'submitted'
  const slipNo = options.slipNo ?? `SAL-${period.payrollYear}-${mm}-${randomUUID().slice(0, 6).toUpperCase()}`
  const companyName = options.companyName ?? 'Al Noor Beauty Salon'
  const employeeName = options.employeeName ?? emp.fullName
  const runId = randomUUID()
  const slipId = randomUUID()
  const advanceId = randomUUID()
  const payoutId = randomUUID()
  const occurrenceId = randomUUID()
  const decisionId = randomUUID()
  const factId = `occ:${occurrenceId}`
  const sourceDigest = `digest-${randomUUID()}`
  const runStatus = status === 'submitted' ? 'completed' : status === 'cancelled' ? 'cancelled' : 'draft'

  await q(
    c,
    `insert into payroll_runs (
       id, tenant_id, run_no, payroll_month, payroll_year, total_employees,
       total_gross_pay, total_deductions, total_employer_contributions, total_net_pay,
       total_commissions, status, review_version, created_by
     ) values (
       $1, $2, $3, $4, $5, 1,
       '306.250', '21.000', '3.000', '285.250',
       '25.000', $6, 1, $7
     )`,
    [runId, c.tenantId, `PR-${period.payrollYear}-${mm}-${randomUUID().slice(0, 6)}`, period.payrollMonth, period.payrollYear, runStatus, c.owner],
  )

  const evidence = {
    version: 1,
    company: companyName,
    employee: employeeName,
    currency: 'KWD',
    startDate,
    endDate,
    calendarDays: 30,
    paymentDays: 28,
    sourceDigest,
    policyVersion: '4.12-v1',
    baseSalary: '300.000',
    absenceReduction: '10.000',
    unpaidReduction: '10.000',
    overtimePay: '1.250',
    commissionAmount: '25.000',
    advanceDeduction: '15.000',
    netPay: '285.250',
    facts: [
      {
        id: factId,
        revision: 'rev-1',
        branchId: c.branchId,
        workingDate: startDate,
        zone: 'Asia/Kuwait',
        occurrenceId,
        disposition: 'possible_absence',
        units: 1,
        leave: null,
        decisionId,
        approvedMinutes: 60,
        overtimeStatus: 'partial',
      },
    ],
    unresolvedFacts: [
      {
        id: `unres-${randomUUID().slice(0, 6)}`,
        revision: 'rev-u',
        branchId: c.branchId,
        workingDate: endDate,
        zone: 'Asia/Kuwait',
        disposition: 'unresolved',
      },
    ],
    confirmations: [
      {
        factId,
        revision: 'rev-1',
        confirmedBy: c.owner,
        confirmedAt: '2026-11-30T10:00:00.000Z',
      },
    ],
    confirmableAbsenceIds: [factId],
    reviewFlags: [{ id: `rf-${randomUUID().slice(0, 6)}`, workingDate: startDate, reason: 'overtime_review' }],
    advances: [{ id: advanceId, amount: '15.000', balanceAfter: '25.000' }],
    commissions: {
      totalPayable: '25.000',
      totalApprovedDue: '25.000',
      totalDifference: '0.000',
      editions: [{ payoutId, payable: '25.000' }],
      excluded: [],
    },
  }

  await q(
    c,
    `insert into salary_slips (
       id, tenant_id, slip_no, employee_profile_id, user_id, employee_name,
       payroll_month, payroll_year, start_date, end_date,
       total_working_days, payment_days, base_salary,
       gross_pay, total_deductions, total_employer_contributions, net_pay,
       commission_amount, advance_deduction, status, payroll_run_id, evidence, created_by
     ) values (
       $1, $2, $3, $4, $5, $6,
       $7, $8, $9, $10,
       '30.0', '28.0', '300.000',
       '306.250', '21.000', '3.000', '285.250',
       '25.000', '15.000', 'draft', $11, $12::jsonb, $13
     )`,
    [
      slipId,
      c.tenantId,
      slipNo,
      emp.profileId,
      emp.userId,
      employeeName,
      period.payrollMonth,
      period.payrollYear,
      startDate,
      endDate,
      runId,
      JSON.stringify(evidence),
      c.owner,
    ],
  )

  const basicCompId = randomUUID()
  const statCompId = randomUUID()
  const empCompId = randomUUID()
  const componentIds = [basicCompId, statCompId, empCompId]

  await q(
    c,
    `insert into salary_components (id, tenant_id, name, abbreviation, component_type, default_amount, is_statutory, is_payable_by_employer, is_active, sort_order)
     values
       ($1, $4, 'Basic Salary', $5, 'earning', '300.000', false, false, true, 1),
       ($2, $4, 'Social Security Employee', $6, 'deduction', '6.000', true, false, true, 2),
       ($3, $4, 'Social Security Employer', $7, 'deduction', '3.000', true, true, true, 3)`,
    [
      basicCompId,
      statCompId,
      empCompId,
      c.tenantId,
      `BSC${basicCompId.slice(0, 5)}`,
      `SSE${statCompId.slice(0, 5)}`,
      `SSR${empCompId.slice(0, 5)}`,
    ],
  )

  await q(
    c,
    `insert into salary_slip_components (
       tenant_id, salary_slip_id, component_id, component_name, component_type,
       abbreviation, formula_used, amount, is_statutory, do_not_include_in_total,
       is_payable_by_employer, sort_order
     ) values
       ($1, $2, $3, 'Basic Salary', 'earning', 'BASIC', 'base', '300.000', false, false, false, 1),
       ($1, $2, $4, 'Social Security Employee', 'deduction', 'GOSI_EMP', 'base * 0.02', '6.000', true, false, false, 2),
       ($1, $2, $5, 'Social Security Employer', 'deduction', 'GOSI_ER', 'base * 0.01', '3.000', true, true, true, 3)`,
    [c.tenantId, slipId, basicCompId, statCompId, empCompId],
  )

  const extraCount = options.extraComponentCount ?? 0
  for (let i = 1; i <= extraCount; i += 1) {
    const label = i % 2 === 0
      ? `بدل إضافي رقم ${i} للموظفة`
      : `Allowance Line Item ${i}`
    await q(
      c,
      `insert into salary_slip_components (
         tenant_id, salary_slip_id, component_name, component_type,
         abbreviation, formula_used, amount, is_statutory, do_not_include_in_total,
         is_payable_by_employer, sort_order
       ) values (
         $1, $2, $3, 'earning', $4, null, '0.000', false, false, false, $5
       )`,
      [c.tenantId, slipId, label, `EX${i}`, 10 + i],
    )
  }

  await q(
    c,
    `insert into employee_advances (
       id, tenant_id, advance_no, employee_profile_id, user_id, employee_name,
       requested_amount, approved_amount, disbursed_amount, recovered_amount, balance_amount,
       recovery_method, recovery_amount_per_installment, status
     ) values (
       $1, $2, $3, $4, $5, $6,
       '40.000', '40.000', '40.000', $7, $8,
       'salary_deduction', '15.000', $9
     )`,
    [
      advanceId,
      c.tenantId,
      `ADV-${advanceId.slice(0, 8)}`,
      emp.profileId,
      emp.userId,
      employeeName,
      status === 'submitted' ? '15.000' : '0.000',
      status === 'submitted' ? '25.000' : '40.000',
      status === 'submitted' ? 'partially_recovered' : 'disbursed',
    ],
  )

  if (status === 'submitted') {
    await q(
      c,
      `update salary_slips
       set status = 'submitted', submitted_at = now(), submitted_by = $3
       where tenant_id = $1 and id = $2 and status = 'draft'`,
      [c.tenantId, slipId, c.owner],
    )
    await q(
      c,
      `insert into advance_recovery_records (
         tenant_id, advance_id, salary_slip_id, user_id, amount, balance_after, applied_at
       ) values ($1, $2, $3, $4, '15.000', '25.000', now())`,
      [c.tenantId, advanceId, slipId, emp.userId],
    )
  } else if (status === 'cancelled') {
    await q(
      c,
      `update salary_slips
       set status = 'cancelled', cancelled_at = now(), cancelled_by = $3, cancellation_reason = 'Reissue'
       where tenant_id = $1 and id = $2 and status = 'draft'`,
      [c.tenantId, slipId, c.owner],
    )
  }

  return {
    slipId,
    slipNo,
    runId,
    period,
    companyName,
    employeeName,
    privateIds: {
      advanceId,
      payoutId,
      branchId: c.branchId,
      occurrenceId,
      decisionId,
      factId,
      sourceDigest,
      componentIds,
    },
  }
}

beforeAll(async () => {
  await seedSupportEmployees(fixture)
})

beforeEach(() => {
  jest.clearAllMocks()
})

afterEach(() => {
  jest.restoreAllMocks()
})

describe('Slice 5: My salary slips projection & PDF downloads (032 T036–T037 / 033 T064)', () => {
  it('GET /api/my/salary-slips returns only caller submitted slips across tenants and omits evidence', async () => {
    const empA1 = await seedEmployee(fixture.a, { fullName: 'Amina One' })
    const empA2 = await seedEmployee(fixture.a, { fullName: 'Fatima Two' })
    const empB1 = await seedEmployee(fixture.b, { fullName: 'Sara Foreign' })

    const ownSubmitted = await seedQuickstartSlip(fixture.a, empA1, { status: 'submitted' })
    const ownDraft = await seedQuickstartSlip(fixture.a, empA1, { status: 'draft' })
    const ownCancelled = await seedQuickstartSlip(fixture.a, empA1, { status: 'cancelled' })
    const otherUserSubmitted = await seedQuickstartSlip(fixture.a, empA2, { status: 'submitted' })
    const otherTenantSubmitted = await seedQuickstartSlip(fixture.b, empB1, { status: 'submitted' })

    asUser(fixture.a, empA1.userId, 'cashier')
    const res = await listMySlips(makeGetReq('https://example.test/api/my/salary-slips'))
    expect(res.status).toBe(200)
    expectPrivateNoStore(res)

    const { record } = await readJson(res)
    const rows = record.data as JsonRecord[]
    const ids = rows.map((row) => row.id)

    expect(ids).toEqual([ownSubmitted.slipId])
    expect(ids).not.toContain(ownDraft.slipId)
    expect(ids).not.toContain(ownCancelled.slipId)
    expect(ids).not.toContain(otherUserSubmitted.slipId)
    expect(ids).not.toContain(otherTenantSubmitted.slipId)

    const item = rows[0]
    expect('evidence' in item).toBe(false)
    expect(Object.keys(item).sort()).toEqual([...EXPECTED_LIST_ITEM_KEYS].sort())
    expect(item.slipNo).toBe(ownSubmitted.slipNo)
    expect(item.companyName).toBe(ownSubmitted.companyName)
    expect(item.employeeName).toBe(ownSubmitted.employeeName)
    expect(item.currency).toBe('KWD')
    expect(item.status).toBe('submitted')
    expect(item.netPay).toBe('285.250')

    const pagination = asRecord(record.pagination)
    expect(pagination).toEqual({
      page: 1,
      pageSize: expect.any(Number),
      total: 1,
      totalPages: 1,
    })
  })

  it('GET /api/my/salary-slips/[id] returns Quickstart D1-D3 values with zero evidence or private source IDs', async () => {
    const emp = await seedEmployee(fixture.a, { fullName: 'Nadia Quickstart' })
    const seeded = await seedQuickstartSlip(fixture.a, emp, { status: 'submitted' })

    asUser(fixture.a, emp.userId, 'cashier')
    const res = await getMySlip(
      makeGetReq(`https://example.test/api/my/salary-slips/${seeded.slipId}`),
      params(seeded.slipId),
    )
    expect(res.status).toBe(200)
    expectPrivateNoStore(res)

    const { text, record } = await readJson(res)
    expect(Object.keys(record).sort()).toEqual([...EXPECTED_DETAIL_KEYS].sort())
    expect(record.id).toBe(seeded.slipId)
    expect(record.slipNo).toBe(seeded.slipNo)
    expect(record.companyName).toBe(seeded.companyName)
    expect(record.employeeName).toBe(seeded.employeeName)
    expect(record.currency).toBe('KWD')
    expect(record.baseSalary).toBe('300.000')
    expect(record.adjustments).toEqual({
      absenceReduction: '10.000',
      unpaidReduction: '10.000',
      overtimePay: '1.250',
    })
    expect(record.commissionAmount).toBe('25.000')
    expect(record.advanceDeduction).toBe('15.000')
    expect(record.advanceRemainingBalance).toBe('25.000')
    expect(record.grossPay).toBe('306.250')
    expect(record.totalDeductions).toBe('21.000')
    expect(record.totalEmployerContributions).toBe('3.000')
    expect(record.netPay).toBe('285.250')
    expect(record.status).toBe('submitted')

    const components = record.components as JsonRecord[]
    expect(components).toHaveLength(3)
    expect(Object.keys(components[0]).sort()).toEqual([
      'abbreviation',
      'amount',
      'componentName',
      'componentType',
      'doNotIncludeInTotal',
      'isPayableByEmployer',
      'isStatutory',
      'sortOrder',
    ])

    const allKeys = collectAllKeys(record)
    for (const forbiddenKey of FORBIDDEN_DETAIL_KEYS) {
      expect(allKeys.has(forbiddenKey)).toBe(false)
    }

    expect(text).not.toContain(seeded.privateIds.advanceId)
    expect(text).not.toContain(seeded.privateIds.payoutId)
    expect(text).not.toContain(seeded.privateIds.branchId)
    expect(text).not.toContain(seeded.privateIds.occurrenceId)
    expect(text).not.toContain(seeded.privateIds.decisionId)
    expect(text).not.toContain(seeded.privateIds.factId)
    expect(text).not.toContain(seeded.privateIds.sourceDigest)
    expect(text).not.toContain(emp.profileId)
    expect(text).not.toContain(seeded.runId)
    for (const compId of seeded.privateIds.componentIds) {
      expect(text).not.toContain(compId)
    }
  })

  it('denies foreign user, other tenant, draft, cancelled, and reissued old slip with 404 on self detail & PDF', async () => {
    const emp = await seedEmployee(fixture.a, { fullName: 'Huda Self' })
    const foreignUser = await seedEmployee(fixture.a, { fullName: 'Other User' })
    const foreignTenantEmp = await seedEmployee(fixture.b, { fullName: 'Tenant B Staff' })
    const sharedPeriod = allocatePeriod()

    const draftSlip = await seedQuickstartSlip(fixture.a, emp, { status: 'draft' })
    const cancelledSlip = await seedQuickstartSlip(fixture.a, emp, { status: 'cancelled', period: sharedPeriod })
    const reissuedSlip = await seedQuickstartSlip(fixture.a, emp, { status: 'submitted', period: sharedPeriod })
    const foreignTenantSlip = await seedQuickstartSlip(fixture.b, foreignTenantEmp, { status: 'submitted' })

    const deniedIds = [
      randomUUID(),
      draftSlip.slipId,
      cancelledSlip.slipId,
      foreignTenantSlip.slipId,
    ]

    asUser(fixture.a, emp.userId, 'cashier')
    for (const slipId of deniedIds) {
      const detailRes = await getMySlip(
        makeGetReq(`https://example.test/api/my/salary-slips/${slipId}`),
        params(slipId),
      )
      expect(detailRes.status).toBe(404)
      expectPrivateNoStore(detailRes)

      const pdfRes = await getMySlipPdf(
        makeGetReq(`https://example.test/api/my/salary-slips/${slipId}/pdf?locale=en`),
        params(slipId),
      )
      expect(pdfRes.status).toBe(404)
      expectPrivateNoStore(pdfRes)
    }

    // Foreign user inside same tenant cannot read reissuedSlip
    asUser(fixture.a, foreignUser.userId, 'cashier')
    const foreignDetailRes = await getMySlip(
      makeGetReq(`https://example.test/api/my/salary-slips/${reissuedSlip.slipId}`),
      params(reissuedSlip.slipId),
    )
    expect(foreignDetailRes.status).toBe(404)
    expectPrivateNoStore(foreignDetailRes)

    const foreignPdfRes = await getMySlipPdf(
      makeGetReq(`https://example.test/api/my/salary-slips/${reissuedSlip.slipId}/pdf?locale=ar`),
      params(reissuedSlip.slipId),
    )
    expect(foreignPdfRes.status).toBe(404)
    expectPrivateNoStore(foreignPdfRes)

    // Owner of reissued submitted slip succeeds on both detail & PDF
    asUser(fixture.a, emp.userId, 'cashier')
    const okDetail = await getMySlip(
      makeGetReq(`https://example.test/api/my/salary-slips/${reissuedSlip.slipId}`),
      params(reissuedSlip.slipId),
    )
    expect(okDetail.status).toBe(200)
    expectPrivateNoStore(okDetail)

    const okPdf = await getMySlipPdf(
      makeGetReq(`https://example.test/api/my/salary-slips/${reissuedSlip.slipId}/pdf?locale=en`),
      params(reissuedSlip.slipId),
    )
    expectPdfHeaders(okPdf, `payslip-${reissuedSlip.slipNo}-en.pdf`)
  })

  it('returns 403 private,no-store after revoking viewOwnPaySlips or deactivating account_tenants membership', async () => {
    const emp = await seedEmployee(fixture.a, { role: 'cashier', scope: fixture.a.branchId })
    const seeded = await seedQuickstartSlip(fixture.a, emp, { status: 'submitted' })

    const overrideId = randomUUID()
    try {
      await q(
        fixture.a,
        `insert into role_permission_overrides (id, tenant_id, role, permission_key, is_granted)
         values ($1, $2, 'cashier', 'viewOwnPaySlips', false)`,
        [overrideId, fixture.a.tenantId],
      )

      asUser(fixture.a, emp.userId, 'cashier')
      const rList = await listMySlips(makeGetReq('https://example.test/api/my/salary-slips'))
      const rDetail = await getMySlip(
        makeGetReq(`https://example.test/api/my/salary-slips/${seeded.slipId}`),
        params(seeded.slipId),
      )
      const rPdf = await getMySlipPdf(
        makeGetReq(`https://example.test/api/my/salary-slips/${seeded.slipId}/pdf?locale=en`),
        params(seeded.slipId),
      )
      for (const res of [rList, rDetail, rPdf]) {
        expect(res.status).toBe(403)
        expectPrivateNoStore(res)
      }
    } finally {
      await q(
        fixture.a,
        `delete from role_permission_overrides where tenant_id = $1 and id = $2`,
        [fixture.a.tenantId, overrideId],
      )
    }

    const linked = await seedLinkedEmployee(fixture.a, { role: 'cashier', isActiveMembership: true })
    const linkedSlip = await seedQuickstartSlip(fixture.a, linked, { status: 'submitted' })

    await q(
      fixture.a,
      `update account_tenants set is_active = false where tenant_id = $1 and id = $2`,
      [fixture.a.tenantId, linked.membershipId],
    )

    asUser(fixture.a, linked.userId, 'cashier', { accountId: linked.accountId })
    for (const res of [
      await listMySlips(makeGetReq('https://example.test/api/my/salary-slips')),
      await getMySlip(
        makeGetReq(`https://example.test/api/my/salary-slips/${linkedSlip.slipId}`),
        params(linkedSlip.slipId),
      ),
      await getMySlipPdf(
        makeGetReq(`https://example.test/api/my/salary-slips/${linkedSlip.slipId}/pdf?locale=ar`),
        params(linkedSlip.slipId),
      ),
    ]) {
      expect(res.status).toBe(403)
      expectPrivateNoStore(res)
    }
  })

  it('returns 403 private,no-store on HR PDF for revoked viewPayroll, branch-scoped HR, revoked membership, and suspended tenant', async () => {
    const emp = await seedEmployee(fixture.a)
    const seeded = await seedQuickstartSlip(fixture.a, emp, { status: 'submitted' })
    const callHrPdf = () =>
      getHrSlipPdf(
        makeGetReq(`https://example.test/api/salary-slips/${seeded.slipId}/pdf?locale=en`),
        params(seeded.slipId),
      )

    // Branch-scoped HR manager
    const scopedHr = await fixture.a.person('hr_manager', fixture.a.branchId)
    asUser(fixture.a, scopedHr, 'hr_manager')
    const rScoped = await callHrPdf()
    expect(rScoped.status).toBe(403)
    expectPrivateNoStore(rScoped)

    const rScopedBadLocale = await getHrSlipPdf(
      makeGetReq(`https://example.test/api/salary-slips/${seeded.slipId}/pdf?locale=fr`),
      params(seeded.slipId),
    )
    expect(rScopedBadLocale.status).toBe(403)
    expectPrivateNoStore(rScopedBadLocale)

    const rScopedBadId = await getHrSlipPdf(
      makeGetReq('https://example.test/api/salary-slips/not-a-uuid/pdf'),
      params('not-a-uuid'),
    )
    expect(rScopedBadId.status).toBe(403)
    expectPrivateNoStore(rScopedBadId)

    // Revoked viewPayroll via role downgrade in DB (stale hr_manager session)
    const downgraded = await fixture.a.person('hr_manager', 'company')
    await q(
      fixture.a,
      `update users set role = 'cashier' where tenant_id = $1 and id = $2`,
      [fixture.a.tenantId, downgraded],
    )
    asUser(fixture.a, downgraded, 'hr_manager')
    const rDowngraded = await callHrPdf()
    expect(rDowngraded.status).toBe(403)
    expectPrivateNoStore(rDowngraded)

    // Revoked account_tenants membership for HR manager
    const revokedHr = await seedLinkedEmployee(fixture.a, {
      role: 'hr_manager',
      scope: 'company',
      isActiveMembership: false,
    })
    asUser(fixture.a, revokedHr.userId, 'hr_manager', { accountId: revokedHr.accountId })
    const rMembership = await callHrPdf()
    expect(rMembership.status).toBe(403)
    expectPrivateNoStore(rMembership)

    // Inactive salon tenant
    try {
      await q(fixture.a, `update tenants set status = 'suspended' where id = $1`, [fixture.a.tenantId])
      asOwner(fixture.a)
      const rSuspended = await callHrPdf()
      expect(rSuspended.status).toBe(403)
      expectPrivateNoStore(rSuspended)
    } finally {
      await q(fixture.a, `update tenants set status = 'active' where id = $1`, [fixture.a.tenantId])
    }
  })

  it('enforces 401, 400 invalid UUID, 400 INVALID_LOCALE, 409 SALARY_SLIP_NOT_SUBMITTED, and 404 foreign HR PDF', async () => {
    const empA = await seedEmployee(fixture.a)
    const empB = await seedEmployee(fixture.b)
    const submitted = await seedQuickstartSlip(fixture.a, empA, { status: 'submitted' })
    const draft = await seedQuickstartSlip(fixture.a, empA, { status: 'draft' })
    const cancelled = await seedQuickstartSlip(fixture.a, empA, { status: 'cancelled' })
    const foreign = await seedQuickstartSlip(fixture.b, empB, { status: 'submitted' })

    // 401 unauthenticated on both PDF routes
    asUnauthenticated()
    for (const res of [
      await getHrSlipPdf(
        makeGetReq(`https://example.test/api/salary-slips/${submitted.slipId}/pdf`),
        params(submitted.slipId),
      ),
      await getMySlipPdf(
        makeGetReq(`https://example.test/api/my/salary-slips/${submitted.slipId}/pdf`),
        params(submitted.slipId),
      ),
    ]) {
      expect(res.status).toBe(401)
      expectPrivateNoStore(res)
    }

    // 400 invalid UUID on both PDF routes
    asOwner(fixture.a)
    const hrBadId = await getHrSlipPdf(
      makeGetReq('https://example.test/api/salary-slips/not-a-uuid/pdf'),
      params('not-a-uuid'),
    )
    expect(hrBadId.status).toBe(400)
    expectPrivateNoStore(hrBadId)

    asUser(fixture.a, empA.userId, 'cashier')
    const selfBadId = await getMySlipPdf(
      makeGetReq('https://example.test/api/my/salary-slips/not-a-uuid/pdf'),
      params('not-a-uuid'),
    )
    expect(selfBadId.status).toBe(400)
    expectPrivateNoStore(selfBadId)

    // 400 INVALID_LOCALE on both PDF routes
    asOwner(fixture.a)
    const hrBadLocale = await getHrSlipPdf(
      makeGetReq(`https://example.test/api/salary-slips/${submitted.slipId}/pdf?locale=fr`),
      params(submitted.slipId),
    )
    expect(hrBadLocale.status).toBe(400)
    expectPrivateNoStore(hrBadLocale)
    expect((await readJson(hrBadLocale)).record).toEqual({
      error: 'Invalid locale',
      code: 'INVALID_LOCALE',
    })

    asUser(fixture.a, empA.userId, 'cashier')
    const selfBadLocale = await getMySlipPdf(
      makeGetReq(`https://example.test/api/my/salary-slips/${submitted.slipId}/pdf?locale=fr`),
      params(submitted.slipId),
    )
    expect(selfBadLocale.status).toBe(400)
    expectPrivateNoStore(selfBadLocale)
    expect((await readJson(selfBadLocale)).record).toEqual({
      error: 'Invalid locale',
      code: 'INVALID_LOCALE',
    })

    // 409 SALARY_SLIP_NOT_SUBMITTED on HR PDF for draft and cancelled
    asOwner(fixture.a)
    for (const nonSubmitted of [draft, cancelled]) {
      const res = await getHrSlipPdf(
        makeGetReq(`https://example.test/api/salary-slips/${nonSubmitted.slipId}/pdf?locale=en`),
        params(nonSubmitted.slipId),
      )
      expect(res.status).toBe(409)
      expectPrivateNoStore(res)
      expect((await readJson(res)).record).toEqual({
        error: 'Only submitted salary slips can be downloaded as PDF',
        code: 'SALARY_SLIP_NOT_SUBMITTED',
      })
    }

    // 404 on HR PDF for foreign tenant and missing slip
    for (const missingId of [foreign.slipId, randomUUID()]) {
      const res = await getHrSlipPdf(
        makeGetReq(`https://example.test/api/salary-slips/${missingId}/pdf?locale=en`),
        params(missingId),
      )
      expect(res.status).toBe(404)
      expectPrivateNoStore(res)
    }
  })

  it('generates real embedded Noto PDFs for HR & self routes in ar, en, and omitted locale (defaults to en)', async () => {
    const emp = await seedEmployee(fixture.a, { fullName: 'نادية الشمري Nadia Al-Shammari' })
    const seeded = await seedQuickstartSlip(fixture.a, emp, {
      status: 'submitted',
      companyName: 'صالون النور Al Noor Salon',
      employeeName: 'نادية الشمري Nadia Al-Shammari',
    })

    asOwner(fixture.a)
    for (const query of ['?locale=ar', '?locale=en', ''] as const) {
      const expectedLocale = query === '?locale=ar' ? 'ar' : 'en'
      const res = await getHrSlipPdf(
        makeGetReq(`https://example.test/api/salary-slips/${seeded.slipId}/pdf${query}`),
        params(seeded.slipId),
      )
      expectPdfHeaders(res, `payslip-${seeded.slipNo}-${expectedLocale}.pdf`)
      const bytes = Buffer.from(await res.arrayBuffer())
      expectValidEmbeddedPdf(bytes)
    }

    asUser(fixture.a, emp.userId, 'cashier')
    for (const locale of ['ar', 'en'] as const) {
      const res = await getMySlipPdf(
        makeGetReq(`https://example.test/api/my/salary-slips/${seeded.slipId}/pdf?locale=${locale}`),
        params(seeded.slipId),
      )
      expectPdfHeaders(res, `payslip-${seeded.slipNo}-${locale}.pdf`)
      const bytes = Buffer.from(await res.arrayBuffer())
      expectValidEmbeddedPdf(bytes)
    }
  })

  it('sanitizes unsafe slipNo characters in Content-Disposition filename', async () => {
    const emp = await seedEmployee(fixture.a)
    const seeded = await seedQuickstartSlip(fixture.a, emp, {
      status: 'submitted',
      slipNo: 'SAL 2026/11"01',
    })

    asUser(fixture.a, emp.userId, 'cashier')
    const res = await getMySlipPdf(
      makeGetReq(`https://example.test/api/my/salary-slips/${seeded.slipId}/pdf?locale=en`),
      params(seeded.slipId),
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/pdf')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expectPrivateNoStore(res)

    const disposition = res.headers.get('content-disposition') ?? ''
    expect(disposition).toBe('attachment; filename="payslip-SAL-2026-11-01-en.pdf"')
    const filenameMatch = /^attachment; filename="([^"]+)"$/.exec(disposition)
    expect(filenameMatch).not.toBeNull()
    const filename = filenameMatch?.[1] ?? ''
    expect(filename).toBe('payslip-SAL-2026-11-01-en.pdf')
    expect(filename).not.toContain('/')
    expect(filename).not.toContain('\\')
    expect(filename).not.toContain('"')
    expect(filename).not.toContain('\r')
    expect(filename).not.toContain('\n')
    expect(filename).not.toContain(' ')
  })

  it('preserves frozen company and employee labels after post-submission rename', async () => {
    const frozenCompany = 'Frozen Salon Original'
    const frozenEmployee = 'Frozen Employee Original'
    const emp = await seedEmployee(fixture.a, { fullName: frozenEmployee })
    const seeded = await seedQuickstartSlip(fixture.a, emp, {
      status: 'submitted',
      companyName: frozenCompany,
      employeeName: frozenEmployee,
    })

    const [{ name: origTenantName }] = await q<{ name: string }>(
      fixture.a,
      `select name from tenants where id = $1`,
      [fixture.a.tenantId],
    )

    try {
      await q(
        fixture.a,
        `update tenants set name = 'Renamed Salon Live' where id = $1`,
        [fixture.a.tenantId],
      )
      await q(
        fixture.a,
        `update users set full_name = 'Renamed Employee Live' where tenant_id = $1 and id = $2`,
        [fixture.a.tenantId, emp.userId],
      )

      asUser(fixture.a, emp.userId, 'cashier')
      const detailRes = await getMySlip(
        makeGetReq(`https://example.test/api/my/salary-slips/${seeded.slipId}`),
        params(seeded.slipId),
      )
      expect(detailRes.status).toBe(200)
      expectPrivateNoStore(detailRes)
      const detail = (await readJson(detailRes)).record
      expect(detail.companyName).toBe(frozenCompany)
      expect(detail.employeeName).toBe(frozenEmployee)

      const renderSpy = jest.spyOn(pdfMod, 'renderPayslipPdf')
      try {
        const pdfRes = await getMySlipPdf(
          makeGetReq(`https://example.test/api/my/salary-slips/${seeded.slipId}/pdf?locale=ar`),
          params(seeded.slipId),
        )
        expectPdfHeaders(pdfRes, `payslip-${seeded.slipNo}-ar.pdf`)
        expect(renderSpy).toHaveBeenCalledTimes(1)
        const projection = renderSpy.mock.calls[0][0] as { companyName?: string; employeeName?: string }
        expect(projection.companyName).toBe(frozenCompany)
        expect(projection.employeeName).toBe(frozenEmployee)
      } finally {
        renderSpy.mockRestore()
      }
    } finally {
      await q(
        fixture.a,
        `update tenants set name = $2 where id = $1`,
        [fixture.a.tenantId, origTenantName],
      )
    }
  })

  it('produces a valid multi-page PDF when a salary slip has 35+ components', async () => {
    const emp = await seedEmployee(fixture.a, { fullName: 'مها عبد الله Maha Abdullah' })
    const seeded = await seedQuickstartSlip(fixture.a, emp, {
      status: 'submitted',
      extraComponentCount: 36,
    })

    asUser(fixture.a, emp.userId, 'cashier')
    const res = await getMySlipPdf(
      makeGetReq(`https://example.test/api/my/salary-slips/${seeded.slipId}/pdf?locale=ar`),
      params(seeded.slipId),
    )
    expectPdfHeaders(res, `payslip-${seeded.slipNo}-ar.pdf`)
    const bytes = Buffer.from(await res.arrayBuffer())
    expectValidEmbeddedPdf(bytes)
    expect(countPdfPages(bytes)).toBeGreaterThanOrEqual(2)
  })

  it('omits informational (doNotIncludeInTotal, non-employer) components from payslip PDF tables', async () => {
    const basic: PayslipComponentProjection = {
      componentName: 'Basic Salary',
      componentType: 'earning',
      abbreviation: 'BASIC',
      amount: '300.000',
      isStatutory: false,
      doNotIncludeInTotal: false,
      isPayableByEmployer: false,
      sortOrder: 1,
    }
    const infoEarning: PayslipComponentProjection = {
      componentName: 'Informational Bonus',
      componentType: 'earning',
      abbreviation: 'INFO_EARN',
      amount: '50.000',
      isStatutory: false,
      doNotIncludeInTotal: true,
      isPayableByEmployer: false,
      sortOrder: 2,
    }
    const employeeSocSec: PayslipComponentProjection = {
      componentName: 'Social Security Employee',
      componentType: 'deduction',
      abbreviation: 'GOSI_EMP',
      amount: '6.000',
      isStatutory: true,
      doNotIncludeInTotal: false,
      isPayableByEmployer: false,
      sortOrder: 3,
    }
    const infoDeduction: PayslipComponentProjection = {
      componentName: 'Informational Deduction',
      componentType: 'deduction',
      abbreviation: 'INFO_DED',
      amount: '12.000',
      isStatutory: false,
      doNotIncludeInTotal: true,
      isPayableByEmployer: false,
      sortOrder: 4,
    }
    const employerSocSec: PayslipComponentProjection = {
      componentName: 'Social Security Employer',
      componentType: 'deduction',
      abbreviation: 'GOSI_ER',
      amount: '3.000',
      isStatutory: true,
      doNotIncludeInTotal: true,
      isPayableByEmployer: true,
      sortOrder: 5,
    }

    expect(
      pdfMod.selectPayslipTableComponents([
        basic,
        infoEarning,
        employeeSocSec,
        infoDeduction,
        employerSocSec,
      ]),
    ).toEqual({
      earnings: [basic],
      deductions: [employeeSocSec],
      employerContributions: [employerSocSec],
    })

    const emp = await seedEmployee(fixture.a, { fullName: 'Laila Informational' })
    const seeded = await seedQuickstartSlip(fixture.a, emp, { status: 'submitted' })

    for (let i = 1; i <= 36; i += 1) {
      const componentType = i % 2 === 0 ? 'deduction' : 'earning'
      await q(
        fixture.a,
        `insert into salary_slip_components (
           tenant_id, salary_slip_id, component_name, component_type,
           abbreviation, formula_used, amount, is_statutory, do_not_include_in_total,
           is_payable_by_employer, sort_order
         ) values (
           $1, $2, $3, $4, $5, null, '10.000', false, true, false, $6
         )`,
        [fixture.a.tenantId, seeded.slipId, `Informational Line ${i}`, componentType, `INFO${i}`, 100 + i],
      )
    }

    asUser(fixture.a, emp.userId, 'cashier')
    const res = await getMySlipPdf(
      makeGetReq(`https://example.test/api/my/salary-slips/${seeded.slipId}/pdf?locale=en`),
      params(seeded.slipId),
    )
    expectPdfHeaders(res, `payslip-${seeded.slipNo}-en.pdf`)
    const bytes = Buffer.from(await res.arrayBuffer())
    expectValidEmbeddedPdf(bytes)
    expect(countPdfPages(bytes)).toBe(1)
  })

  it('fails closed with 500 PDF_GENERATION_FAILED JSON and zero %PDF- bytes on renderer failure', async () => {
    const emp = await seedEmployee(fixture.a)
    const seeded = await seedQuickstartSlip(fixture.a, emp, { status: 'submitted' })

    const originalStatSync: typeof fs.statSync = fs.statSync.bind(fs)
    let fontFailureTriggered = false
    const statSpy = jest.spyOn(fs, 'statSync').mockImplementation(((
      filePath: fs.PathLike,
      options?: Parameters<typeof fs.statSync>[1],
    ): ReturnType<typeof fs.statSync> => {
      if (String(filePath).endsWith('.ttf')) {
        fontFailureTriggered = true
        throw new Error('Simulated missing font file')
      }
      return options === undefined ? originalStatSync(filePath) : originalStatSync(filePath, options)
    }) as typeof fs.statSync)
    try {
      asUser(fixture.a, emp.userId, 'cashier')
      const res = await getMySlipPdf(
        makeGetReq(`https://example.test/api/my/salary-slips/${seeded.slipId}/pdf?locale=en`),
        params(seeded.slipId),
      )
      expect(fontFailureTriggered).toBe(true)
      expect(res.status).toBe(500)
      expect(res.headers.get('content-disposition')).toBeNull()
      expect(res.headers.get('content-type') ?? '').toContain('application/json')
      expectPrivateNoStore(res)
      const { text, record } = await readJson(res)
      expect(text.startsWith('%PDF-')).toBe(false)
      expect(record).toEqual({
        error: 'Failed to generate salary slip PDF',
        code: 'PDF_GENERATION_FAILED',
      })
    } finally {
      statSpy.mockRestore()
    }
  })

  it('redacts actionable evidence keys for a viewPayroll-only HR viewer while preserving numeric adjustments and full owner evidence', async () => {
    const viewer = await seedEmployee(fixture.a, {
      scope: 'company',
      fullName: 'HR Viewer Only',
    })
    await q(
      fixture.a,
      `update users set role = 'manager' where tenant_id = $1 and id = $2`,
      [fixture.a.tenantId, viewer.userId],
    )
    const seeded = await seedQuickstartSlip(fixture.a, viewer, { status: 'submitted' })

    asUser(fixture.a, viewer.userId, 'manager')
    const viewerRes = await getHrSlip(
      makeGetReq(`https://example.test/api/salary-slips/${seeded.slipId}`),
      params(seeded.slipId),
    )
    expect(viewerRes.status).toBe(200)
    expectPrivateNoStore(viewerRes)
    const { text, record } = await readJson(viewerRes)
    const evidence = asRecord(record.evidence)
    expect(evidence.absenceReduction).toBe('10.000')
    expect(evidence.unpaidReduction).toBe('10.000')
    expect(evidence.overtimePay).toBe('1.250')
    for (const key of ['facts', 'unresolvedFacts', 'confirmableAbsenceIds', 'reviewFlags', 'confirmations']) {
      expect(key in evidence).toBe(false)
    }
    expect(text).not.toContain(seeded.privateIds.factId)
    expect(text).not.toContain(seeded.privateIds.occurrenceId)
    expect(text).not.toContain(seeded.privateIds.decisionId)

    asOwner(fixture.a)
    const ownerRes = await getHrSlip(
      makeGetReq(`https://example.test/api/salary-slips/${seeded.slipId}`),
      params(seeded.slipId),
    )
    expect(ownerRes.status).toBe(200)
    expectPrivateNoStore(ownerRes)
    const ownerEvidence = asRecord((await readJson(ownerRes)).record.evidence)
    expect(Array.isArray(ownerEvidence.facts)).toBe(true)
    expect(Array.isArray(ownerEvidence.confirmations)).toBe(true)
  })

  const seedParityStructure = async (c: Company): Promise<string> => {
    const structureId = randomUUID()
    const basicId = randomUUID()
    const allowanceId = randomUUID()
    const infoEarningId = randomUUID()
    const employeeDeductionId = randomUUID()
    const employerDeductionId = randomUUID()
    await q(
      c,
      `insert into salary_structures (id, tenant_id, name, is_active) values ($1, $2, $3, true)`,
      [structureId, c.tenantId, `Parity Structure ${structureId.slice(0, 8)}`],
    )
    await q(
      c,
      `insert into salary_components (
         id, tenant_id, name, abbreviation, component_type, default_amount,
         is_statutory, do_not_include_in_total, is_payable_by_employer, is_active, sort_order
       ) values
         ($1, $6, 'Basic Salary', 'BASIC', 'earning', '300.000', false, false, false, true, 1),
         ($2, $6, 'Housing Allowance', 'ALLOW', 'earning', '25.000', false, false, false, true, 2),
         ($3, $6, 'Informational Bonus', 'INFO_EARN', 'earning', '50.000', false, true, false, true, 3),
         ($4, $6, 'Social Security Employee', 'GOSI_EMP', 'deduction', '6.000', true, false, false, true, 4),
         ($5, $6, 'Social Security Employer', 'GOSI_ER', 'deduction', '3.000', true, false, true, true, 5)`,
      [basicId, allowanceId, infoEarningId, employeeDeductionId, employerDeductionId, c.tenantId],
    )
    await q(
      c,
      `insert into salary_structure_components (tenant_id, structure_id, component_id, sort_order, is_active)
       values ($1, $2, $3, 1, true), ($1, $2, $4, 2, true), ($1, $2, $5, 3, true),
              ($1, $2, $6, 4, true), ($1, $2, $7, 5, true)`,
      [c.tenantId, structureId, basicId, allowanceId, infoEarningId, employeeDeductionId, employerDeductionId],
    )
    return structureId
  }

  const seedParityUnpaidLeave = async (
    c: Company,
    userId: string,
    branchId: string,
    day: string,
  ): Promise<void> => {
    const typeId = randomUUID()
    const requestId = randomUUID()
    const dateId = randomUUID()
    const eventId = randomUUID()
    await q(
      c,
      `insert into leave_types (tenant_id, id, name, paid, created_by) values ($1, $2, $3, false, $4)`,
      [c.tenantId, typeId, `Parity-Unpaid-${typeId.slice(0, 8)}`, c.owner],
    )
    await q(
      c,
      `insert into leave_requests (
         tenant_id, id, user_id, branch_id, type_id, type_name, paid,
         start_date, end_date, time_zone, state, version
       ) values ($1, $2, $3, $4, $5, $6, false, $7, $7, 'UTC', 'approved', 2)`,
      [c.tenantId, requestId, userId, branchId, typeId, `Parity-Unpaid-${typeId.slice(0, 8)}`, day],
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
  }

  const seedParityAdvance = async (
    c: Company,
    emp: { userId: string; profileId: string },
  ): Promise<void> => {
    const advanceId = randomUUID()
    await q(
      c,
      `insert into employee_advances (
         id, tenant_id, advance_no, employee_profile_id, user_id, employee_name,
         requested_amount, approved_amount, disbursed_amount, recovered_amount, balance_amount,
         recovery_method, recovery_amount_per_installment, status
       ) values ($1, $2, $3, $4, $5, 'Parity Employee', '20.000', '20.000', '20.000', '0.000', '20.000',
                 'salary_deduction', '10.000', 'disbursed')`,
      [advanceId, c.tenantId, `ADV-${advanceId.slice(0, 8)}`, emp.profileId, emp.userId],
    )
  }

  const createSubmittedParitySlip = async (
    c: Company,
    employeeProfileId: string,
    period: Period,
  ): Promise<{ slipId: string; slipNo: string }> => {
    asOwner(c)
    const res = await createSlip(
      makePostReq('https://example.test/api/salary-slips', {
        employeeProfileId,
        ...period,
      }, { key: randomUUID() }),
    )
    expectPrivateNoStore(res)
    const parsed = await readJson(res)
    expect(res.status).toBe(201)
    const slipId = String(parsed.record.id)
    expect(slipId.length).toBeGreaterThan(0)
    // POST /api/salary-slips computed the rows and totals with the production
    // calculator. The direct draft -> submitted update below is a test-only
    // display transition for the read/PDF routes: it does not process payroll,
    // post GL, allocate commissions, or create advance_recovery_records.
    const updated = await q<{ id: string; slip_no: string }>(
      c,
      `update salary_slips
          set status = 'submitted', submitted_at = now(), submitted_by = $3
        where tenant_id = $1 and id = $2 and status = 'draft' and evidence is not null
        returning id, slip_no`,
      [c.tenantId, slipId, c.owner],
    )
    expect(updated).toHaveLength(1)
    return { slipId, slipNo: updated[0].slip_no }
  }

  it.each([
    { label: 'structure-ful', structured: true },
    { label: 'structure-less', structured: false },
  ])('projects structure-ful/zero-component payslip fields identically to HR, self and PDF ($label)', async ({ structured }) => {
    const period: Period = structured
      ? { payrollYear: 2026, payrollMonth: 4 }
      : { payrollYear: 2026, payrollMonth: 5 }
    const emp = await seedEmployee(fixture.a, {
      fullName: `Parity ${structured ? 'Structure' : 'Structure-less'}`,
      baseSalary: structured ? '300.000' : '325.000',
    })

    let structureId: string | null = null
    if (structured) {
      structureId = await seedParityStructure(fixture.a)
      const linked = await q<{ id: string }>(
        fixture.a,
        `update employee_profiles
            set salary_structure_id = $3
          where tenant_id = $1 and id = $2
          returning id`,
        [fixture.a.tenantId, emp.profileId, structureId],
      )
      expect(linked).toEqual([{ id: emp.profileId }])
      await seedParityUnpaidLeave(
        fixture.a,
        emp.userId,
        fixture.a.branchId,
        `${period.payrollYear}-${String(period.payrollMonth).padStart(2, '0')}-10`,
      )
      await seedParityAdvance(fixture.a, emp)
    }

    const seeded = await createSubmittedParitySlip(fixture.a, emp.profileId, period)
    const [storedSlip] = await q<{
      salary_structure_id: string | null
      gross_pay: string
      total_deductions: string
      total_employer_contributions: string
      net_pay: string
      advance_deduction: string
    }>(
      fixture.a,
      `select salary_structure_id, gross_pay::text, total_deductions::text,
              total_employer_contributions::text, net_pay::text, advance_deduction::text
         from salary_slips
        where tenant_id = $1 and id = $2`,
      [fixture.a.tenantId, seeded.slipId],
    )
    const [storedProfile] = await q<{ salary_structure_id: string | null }>(
      fixture.a,
      `select salary_structure_id from employee_profiles where tenant_id = $1 and id = $2`,
      [fixture.a.tenantId, emp.profileId],
    )
    if (structured) {
      expect(structureId).not.toBeNull()
      expect(storedSlip?.salary_structure_id).toBe(structureId)
      expect(storedProfile?.salary_structure_id).toBe(structureId)
      expect(storedSlip).toMatchObject({
        gross_pay: '315.000',
        total_deductions: '16.000',
        total_employer_contributions: '3.000',
        net_pay: '299.000',
        advance_deduction: '10.000',
      })
    } else {
      expect(structureId).toBeNull()
      expect(storedSlip?.salary_structure_id).toBeNull()
      expect(storedProfile?.salary_structure_id).toBeNull()
      expect(storedSlip).toMatchObject({
        gross_pay: '325.000',
        total_deductions: '0.000',
        total_employer_contributions: '0.000',
        net_pay: '325.000',
        advance_deduction: '0.000',
      })
    }

    asOwner(fixture.a)
    const hrRes = await getHrSlip(
      makeGetReq(`https://example.test/api/salary-slips/${seeded.slipId}`),
      params(seeded.slipId),
    )
    expect(hrRes.status).toBe(200)
    expectPrivateNoStore(hrRes)
    const hr = (await readJson(hrRes)).record
    expect(hr.salaryStructureId).toBe(structureId)

    asUser(fixture.a, emp.userId, 'cashier')
    const myRes = await getMySlip(
      makeGetReq(`https://example.test/api/my/salary-slips/${seeded.slipId}`),
      params(seeded.slipId),
    )
    expect(myRes.status).toBe(200)
    expectPrivateNoStore(myRes)
    const my = (await readJson(myRes)).record

    const renderSpy = jest.spyOn(pdfMod, 'renderPayslipPdf')
    let pdf: JsonRecord = {}
    try {
      asOwner(fixture.a)
      const pdfRes = await getHrSlipPdf(
        makeGetReq(`https://example.test/api/salary-slips/${seeded.slipId}/pdf?locale=en`),
        params(seeded.slipId),
      )
      expectPdfHeaders(pdfRes, `payslip-${seeded.slipNo}-en.pdf`)
      expect(renderSpy).toHaveBeenCalledTimes(1)
      pdf = asRecord(renderSpy.mock.calls[0][0])
    } finally {
      renderSpy.mockRestore()
    }

    const componentFields = (component: JsonRecord) => ({
      componentName: component.componentName,
      componentType: component.componentType,
      abbreviation: component.abbreviation,
      amount: component.amount,
      isStatutory: component.isStatutory,
      doNotIncludeInTotal: component.doNotIncludeInTotal,
      isPayableByEmployer: component.isPayableByEmployer,
      sortOrder: component.sortOrder,
    })
    const hrEvidence = asRecord(hr.evidence)
    const hrComparable = {
      baseSalary: hr.baseSalary,
      grossPay: hr.grossPay,
      totalDeductions: hr.totalDeductions,
      totalEmployerContributions: hr.totalEmployerContributions,
      netPay: hr.netPay,
      commissionAmount: hr.commissionAmount,
      advanceDeduction: hr.advanceDeduction,
      adjustments: {
        absenceReduction: hrEvidence.absenceReduction,
        unpaidReduction: hrEvidence.unpaidReduction,
        overtimePay: hrEvidence.overtimePay,
      },
      components: (hr.components as JsonRecord[]).map(componentFields),
    }
    const myComponents = my.components as JsonRecord[]
    const myComparable = {
      baseSalary: my.baseSalary,
      grossPay: my.grossPay,
      totalDeductions: my.totalDeductions,
      totalEmployerContributions: my.totalEmployerContributions,
      netPay: my.netPay,
      commissionAmount: my.commissionAmount,
      advanceDeduction: my.advanceDeduction,
      adjustments: asRecord(my.adjustments),
      components: myComponents.map(componentFields),
    }
    const pdfComparable = {
      baseSalary: pdf.baseSalary,
      grossPay: pdf.grossPay,
      totalDeductions: pdf.totalDeductions,
      totalEmployerContributions: pdf.totalEmployerContributions,
      netPay: pdf.netPay,
      commissionAmount: pdf.commissionAmount,
      advanceDeduction: pdf.advanceDeduction,
      adjustments: asRecord(pdf.adjustments),
      components: (pdf.components as JsonRecord[]).map(componentFields),
    }

    expect(hrComparable).toEqual(myComparable)
    expect(pdfComparable).toEqual(myComparable)
    expect('advanceRemainingBalance' in hr).toBe(false)
    // The display-only transition never runs payroll processing, so no
    // advance_recovery_records row exists for the seeded structured advance
    // (and the structure-less slip has no advance); both projections report
    // null here. The non-null recovered balance is asserted separately by the
    // seeded submitted-slip test above.
    expect(my.advanceRemainingBalance).toBeNull()
    expect(pdf.advanceRemainingBalance).toBeNull()

    if (structured) {
      const shownEarnings = myComponents.filter((component) =>
        component.componentType === 'earning' &&
        component.isPayableByEmployer !== true &&
        component.doNotIncludeInTotal !== true)
      const shownDeductions = myComponents.filter((component) =>
        component.componentType === 'deduction' &&
        component.isPayableByEmployer !== true &&
        component.doNotIncludeInTotal !== true)
      const employerContributions = myComponents.filter((component) =>
        component.isPayableByEmployer === true)

      expect(myComponents.map((component) => component.abbreviation).sort()).toEqual([
        'ALLOW', 'BASIC', 'GOSI_EMP', 'GOSI_ER', 'INFO_EARN',
      ])
      expect(shownEarnings.map((component) => component.abbreviation).sort()).toEqual(['ALLOW', 'BASIC'])
      expect(shownDeductions.map((component) => component.abbreviation)).toEqual(['GOSI_EMP'])
      expect(employerContributions.map((component) => component.abbreviation)).toEqual(['GOSI_ER'])
      expect(myComparable).toEqual({
        baseSalary: '300.000',
        grossPay: '315.000',
        totalDeductions: '16.000',
        totalEmployerContributions: '3.000',
        netPay: '299.000',
        commissionAmount: '0.000',
        advanceDeduction: '10.000',
        adjustments: {
          absenceReduction: '0.000',
          unpaidReduction: '10.000',
          overtimePay: '0.000',
        },
        components: [
          {
            componentName: 'Basic Salary',
            componentType: 'earning',
            abbreviation: 'BASIC',
            amount: '300.000',
            isStatutory: false,
            doNotIncludeInTotal: false,
            isPayableByEmployer: false,
            sortOrder: 1,
          },
          {
            componentName: 'Housing Allowance',
            componentType: 'earning',
            abbreviation: 'ALLOW',
            amount: '25.000',
            isStatutory: false,
            doNotIncludeInTotal: false,
            isPayableByEmployer: false,
            sortOrder: 2,
          },
          {
            componentName: 'Informational Bonus',
            componentType: 'earning',
            abbreviation: 'INFO_EARN',
            amount: '50.000',
            isStatutory: false,
            doNotIncludeInTotal: true,
            isPayableByEmployer: false,
            sortOrder: 3,
          },
          {
            componentName: 'Social Security Employee',
            componentType: 'deduction',
            abbreviation: 'GOSI_EMP',
            amount: '6.000',
            isStatutory: true,
            doNotIncludeInTotal: false,
            isPayableByEmployer: false,
            sortOrder: 4,
          },
          {
            componentName: 'Social Security Employer',
            componentType: 'deduction',
            abbreviation: 'GOSI_ER',
            amount: '3.000',
            isStatutory: true,
            doNotIncludeInTotal: false,
            isPayableByEmployer: true,
            sortOrder: 5,
          },
        ],
      })

      const asMoneyInput = (value: unknown): MoneyInput => {
        if (typeof value !== 'string' && typeof value !== 'number') {
          throw new TypeError(`Expected a concrete money value, received ${typeof value}`)
        }
        return value
      }
      const toKwdMinor = (value: unknown): bigint => toMinor(asMoneyInput(value), 'KWD')
      const sumKwdMinor = (rows: JsonRecord[]): bigint =>
        rows.reduce((sum, row) => sum + toKwdMinor(row.amount), BigInt(0))
      const adjustments = asRecord(my.adjustments)
      const grossFromShown =
        sumKwdMinor(shownEarnings) +
        toKwdMinor(my.commissionAmount) -
        toKwdMinor(adjustments.absenceReduction) -
        toKwdMinor(adjustments.unpaidReduction) +
        toKwdMinor(adjustments.overtimePay)
      expect(grossFromShown).toBe(toKwdMinor(my.grossPay))
      expect(sumKwdMinor(shownDeductions) + toKwdMinor(my.advanceDeduction)).toBe(
        toKwdMinor(my.totalDeductions),
      )
      expect(toKwdMinor(my.grossPay) - toKwdMinor(my.totalDeductions)).toBe(toKwdMinor(my.netPay))
      expect(sumKwdMinor(employerContributions)).toBe(toKwdMinor(my.totalEmployerContributions))
    } else {
      // Structure-less exception: the profile synthesizes BASIC only for the
      // calculator; no component row is invented on the slip and row arithmetic
      // is not asserted, while stored totals still match across all three views.
      expect(myComparable.components).toEqual([])
      expect(myComparable).toMatchObject({
        baseSalary: '325.000',
        grossPay: '325.000',
        totalDeductions: '0.000',
        totalEmployerContributions: '0.000',
        netPay: '325.000',
        commissionAmount: '0.000',
        advanceDeduction: '0.000',
        adjustments: {
          absenceReduction: '0.000',
          unpaidReduction: '0.000',
          overtimePay: '0.000',
        },
      })
    }
  })
})
