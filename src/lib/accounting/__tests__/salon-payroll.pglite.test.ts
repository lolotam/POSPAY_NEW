/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'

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
jest.mock('@/lib/websocket/broadcast', () => ({ broadcastChange: jest.fn(), logAndBroadcast: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

import { pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { withTenant, withTenantTransaction } from '@/lib/db/tenant-context'
import { glEntries } from '@/lib/db/schema'
import {
  attendanceFixture,
  signingFixture,
  type Company,
  type Fixture,
} from '@/lib/attendance/test-support/fixtures'
import { seedSupportEmployees } from '@/lib/payroll/test-support/fixtures'
import {
  PAYROLL_POSTING_SKIPPED_NOTE,
  PAYROLL_ZERO_ACCRUAL_NOTE,
  PayrollAccountingError,
  assertStrictAutoPostSetting,
  parseSalonPayrollPosting,
  postSalonPayrollRun,
  reverseSalonPayrollRunPosting,
  type SalonPayrollPostingInput,
  type SalonPayrollPostingLineInput,
  type SalonPayrollPostingOutcome,
} from '@/lib/accounting/salon-payroll'
import {
  postIfEnabled,
  type ConditionalPostingSettings,
} from '@/lib/accounting/post-if-enabled'
import { createExactGLEntries } from '@/lib/accounting/gl'

jest.setTimeout(60_000)

interface PayrollAccounts {
  fiscalYearId: string
  salaryExpenseId: string
  salaryPayableId: string
  employerContributionExpenseId: string
  statutoryPayableId: string
  employeeAdvanceId: string
  nonStatutoryPayableId: string
}

let fx: Fixture

function sessionOf(c: Company, id: string = c.owner) {
  return { user: { id, tenantId: c.tenantId } }
}

function makePostIfEnabledSpy() {
  const calls: Array<{ settings: ConditionalPostingSettings | null }> = []
  const spy: typeof postIfEnabled = async <T,>(
    settings: ConditionalPostingSettings | null,
    post: () => Promise<T>,
  ) => {
    calls.push({ settings })
    return postIfEnabled(settings, post)
  }
  return { calls, spy }
}

async function q<T>(c: Company, text: string, values: unknown[] = []): Promise<T[]> {
  return fx.pg.transaction(async (tx) => {
    await tx.query("SELECT set_config('app.tenant_id', $1, true)", [c.tenantId])
    await tx.query("SELECT set_config('app.branch_ids', '*', true)")
    return (await tx.query<T>(text, values)).rows
  })
}

async function seedAccount(
  c: Company,
  input: {
    name: string
    rootType: 'asset' | 'liability' | 'income' | 'expense' | 'equity'
    accountType: 'expense_account' | 'current_liability' | 'current_asset' | 'payable' | 'receivable'
    currency?: string
    isActive?: boolean
    isGroup?: boolean
  },
): Promise<string> {
  const id = randomUUID()
  const accountNumber = `P-${id.slice(0, 8)}`
  await q(
    c,
    `INSERT INTO chart_of_accounts (
       id, tenant_id, name, account_number, root_type, account_type,
       is_group, currency, is_active
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      id,
      c.tenantId,
      input.name,
      accountNumber,
      input.rootType,
      input.accountType,
      input.isGroup ?? false,
      input.currency ?? 'KWD',
      input.isActive ?? true,
    ],
  )
  return id
}

async function seedFiscalYear(
  c: Company,
  input: { startDate?: string; endDate?: string; isClosed?: boolean; name?: string } = {},
): Promise<string> {
  const id = randomUUID()
  const name = input.name ?? `FY-${id.slice(0, 8)}`
  await q(
    c,
    `INSERT INTO fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)
     VALUES ($1, $2, $3, $4::date, $5::date, $6)`,
    [id, c.tenantId, name, input.startDate ?? '2026-01-01', input.endDate ?? '2026-12-31', input.isClosed ?? false],
  )
  return id
}

async function seedPayrollAccounts(c: Company): Promise<PayrollAccounts> {
  const fiscalYearId = await seedFiscalYear(c)
  const salaryExpenseId = await seedAccount(c, {
    name: 'Salary Expense',
    rootType: 'expense',
    accountType: 'expense_account',
  })
  const salaryPayableId = await seedAccount(c, {
    name: 'Salary Payable',
    rootType: 'liability',
    accountType: 'current_liability',
  })
  const employerContributionExpenseId = await seedAccount(c, {
    name: 'Employer Contribution Expense',
    rootType: 'expense',
    accountType: 'expense_account',
  })
  const statutoryPayableId = await seedAccount(c, {
    name: 'Statutory Payable',
    rootType: 'liability',
    accountType: 'current_liability',
  })
  const employeeAdvanceId = await seedAccount(c, {
    name: 'Employee Advance Receivable',
    rootType: 'asset',
    accountType: 'current_asset',
  })
  const nonStatutoryPayableId = await seedAccount(c, {
    name: 'Union Dues Payable',
    rootType: 'liability',
    accountType: 'current_liability',
  })
  return {
    fiscalYearId,
    salaryExpenseId,
    salaryPayableId,
    employerContributionExpenseId,
    statutoryPayableId,
    employeeAdvanceId,
    nonStatutoryPayableId,
  }
}

async function upsertAccountingSettings(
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

async function deleteAccountingSettings(c: Company): Promise<void> {
  await q(c, 'DELETE FROM accounting_settings WHERE tenant_id = $1', [c.tenantId])
}

async function glRowsForRun(c: Company, runId: string) {
  return withTenant(sessionOf(c), (db) =>
    db
      .select({
        id: glEntries.id,
        accountId: glEntries.accountId,
        postingDate: glEntries.postingDate,
        debit: glEntries.debit,
        credit: glEntries.credit,
        voucherType: glEntries.voucherType,
        voucherId: glEntries.voucherId,
        fiscalYearId: glEntries.fiscalYearId,
        remarks: glEntries.remarks,
      })
      .from(glEntries)
      .where(and(eq(glEntries.tenantId, c.tenantId), eq(glEntries.voucherType, 'payroll_run'), eq(glEntries.voucherId, runId))),
  )
}

function zeroAccrualInput(c: Company, runId: string = randomUUID()): SalonPayrollPostingInput {
  return {
    tenantId: c.tenantId,
    runId,
    runNo: `PR-ZERO-${runId.slice(0, 8)}`,
    currency: 'KWD',
    processingDay: '2026-12-13',
    slips: [
      {
        slipId: randomUUID(),
        slipNo: 'SAL-ZERO-1',
        grossPay: '0.000',
        netPay: '0.000',
        advanceDeduction: '0.000',
        lines: [],
      },
    ],
  }
}

function quickstartNonzeroInput(
  c: Company,
  options: { runId?: string; processingDay?: string; includeZeroLine?: boolean } = {},
): SalonPayrollPostingInput {
  const runId = options.runId ?? randomUUID()
  // Quickstart Checks 11-12 KWD numbers:
  // Basic 300.000, absence -10.000, unpaid -10.000, OT +1.250, commission +25.000 -> gross 306.250
  // Statutory deduction 6.000, employer contribution 3.000, advance instalment 15.000 -> net 285.250
  const lines: SalonPayrollPostingLineInput[] = [
    {
      abbreviation: 'BASIC',
      componentName: 'Basic Pay',
      componentType: 'earning',
      amount: '300.000',
      isStatutory: false,
      doNotIncludeInTotal: false,
      isPayableByEmployer: false,
      expenseAccountId: null,
      payableAccountId: null,
    },
    {
      abbreviation: 'SOC',
      componentName: 'Social Security',
      componentType: 'deduction',
      amount: '6.000',
      isStatutory: true,
      doNotIncludeInTotal: false,
      isPayableByEmployer: false,
      expenseAccountId: null,
      payableAccountId: null,
    },
    {
      abbreviation: 'EMP_SOC',
      componentName: 'Employer Social Security',
      componentType: 'deduction',
      amount: '3.000',
      isStatutory: true,
      doNotIncludeInTotal: false,
      isPayableByEmployer: true,
      expenseAccountId: null,
      payableAccountId: null,
    },
  ]
  if (options.includeZeroLine) {
    lines.push({
      abbreviation: 'ZERO_DED',
      componentName: 'Zero Deduction',
      componentType: 'deduction',
      amount: '0.000',
      isStatutory: false,
      doNotIncludeInTotal: false,
      isPayableByEmployer: false,
      expenseAccountId: null,
      payableAccountId: null,
    })
  }
  return {
    tenantId: c.tenantId,
    runId,
    runNo: `PR-QS-${runId.slice(0, 8)}`,
    currency: 'KWD',
    processingDay: options.processingDay ?? '2026-12-13',
    slips: [
      {
        slipId: randomUUID(),
        slipNo: 'SAL-QS-1',
        grossPay: '306.250',
        netPay: '285.250',
        advanceDeduction: '15.000',
        lines,
      },
    ],
  }
}

async function expectAccountingError(
  promise: Promise<unknown>,
  code: PayrollAccountingError['code'],
  status: 409 | 500,
): Promise<void> {
  let caught: unknown
  try {
    await promise
  } catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(PayrollAccountingError)
  const err = caught as PayrollAccountingError
  expect(err.code).toBe(code)
  expect(err.status).toBe(status)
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

describe('salon payroll accounting strict posting and reversal (032 T023 / 033 T054)', () => {
  it('validates autoPostSales strictly before postIfEnabled and refuses absent or non-boolean values even at zero accrual', async () => {
    for (const invalidRow of [
      null,
      undefined,
      {},
      { autoPostSales: null },
      { autoPostSales: undefined },
      { autoPostSales: 'true' },
      { autoPostSales: 1 },
      { autoPostSales: {} },
    ]) {
      expect(() => assertStrictAutoPostSetting(invalidRow)).toThrow(PayrollAccountingError)
    }
    expect(assertStrictAutoPostSetting({ autoPostSales: true })).toBe(true)
    expect(assertStrictAutoPostSetting({ autoPostSales: false })).toBe(false)

    // Absent accounting_settings row in DB -> 409 even at zero accrual, and postIfEnabled is never called
    await deleteAccountingSettings(fx.a)
    await upsertAccountingSettings(fx.b, { autoPostSales: true })
    const postIfEnabledSpy = makePostIfEnabledSpy()
    const absentInput = zeroAccrualInput(fx.a)
    await expectAccountingError(
      withTenantTransaction(sessionOf(fx.a), (tx) =>
        postSalonPayrollRun(tx, absentInput, { postIfEnabled: postIfEnabledSpy.spy }),
      ),
      'ACCOUNTING_CONFIGURATION_REQUIRED',
      409,
    )
    expect(postIfEnabledSpy.calls).toHaveLength(0)
    expect(await glRowsForRun(fx.a, absentInput.runId)).toHaveLength(0)

    // Non-boolean values returned by readSettings -> 409 before postIfEnabled even at zero accrual
    for (const badValue of [null, undefined, 'true', 1, {}] as unknown[]) {
      const postSpy = makePostIfEnabledSpy()
      const input = zeroAccrualInput(fx.a)
      await expectAccountingError(
        withTenantTransaction(sessionOf(fx.a), (tx) =>
          postSalonPayrollRun(tx, input, {
            readSettings: async () => ({ autoPostSales: badValue }),
            postIfEnabled: postSpy.spy,
          }),
        ),
        'ACCOUNTING_CONFIGURATION_REQUIRED',
        409,
      )
      expect(postSpy.calls).toHaveLength(0)
      expect(await glRowsForRun(fx.a, input.runId)).toHaveLength(0)
    }

    const missingKeySpy = makePostIfEnabledSpy()
    await expectAccountingError(
      withTenantTransaction(sessionOf(fx.a), (tx) =>
        postSalonPayrollRun(tx, zeroAccrualInput(fx.a), {
          readSettings: async () => ({}),
          postIfEnabled: missingKeySpy.spy,
        }),
      ),
      'ACCOUNTING_CONFIGURATION_REQUIRED',
      409,
    )
    expect(missingKeySpy.calls).toHaveLength(0)
  })

  it('skips posting with explicit autoPostSales: false and distinguishes zero_accrual when enabled', async () => {
    await upsertAccountingSettings(fx.a, { autoPostSales: false })
    const offInput = quickstartNonzeroInput(fx.a)
    const offOutcome = await withTenantTransaction(sessionOf(fx.a), (tx) =>
      postSalonPayrollRun(tx, offInput),
    )
    expect(offOutcome).toEqual({
      version: 1,
      autoPostSales: false,
      processingDay: '2026-12-13',
      currency: 'KWD',
      outcome: 'skipped_auto_post_off',
      reason: PAYROLL_POSTING_SKIPPED_NOTE,
      voucher: null,
      entryIds: [],
      mappings: null,
      reversal: null,
    })
    expect(await glRowsForRun(fx.a, offInput.runId)).toHaveLength(0)

    await upsertAccountingSettings(fx.a, { autoPostSales: true })
    const zeroSpy = makePostIfEnabledSpy()
    const zeroInput = zeroAccrualInput(fx.a)
    const zeroOutcome = await withTenantTransaction(sessionOf(fx.a), (tx) =>
      postSalonPayrollRun(tx, zeroInput, { postIfEnabled: zeroSpy.spy }),
    )
    expect(zeroOutcome).toEqual({
      version: 1,
      autoPostSales: true,
      processingDay: '2026-12-13',
      currency: 'KWD',
      outcome: 'zero_accrual',
      reason: PAYROLL_ZERO_ACCRUAL_NOTE,
      voucher: null,
      entryIds: [],
      mappings: null,
      reversal: null,
    })
    expect(zeroSpy.calls).toHaveLength(0)
    expect(await glRowsForRun(fx.a, zeroInput.runId)).toHaveLength(0)
  })

  it('posts one balanced KWD payroll_run voucher for Quickstart Checks 11-12 and omits zero legs', async () => {
    const acc = await seedPayrollAccounts(fx.a)
    await upsertAccountingSettings(fx.a, {
      autoPostSales: true,
      fiscalYearId: acc.fiscalYearId,
      salaryExpenseId: acc.salaryExpenseId,
      salaryPayableId: acc.salaryPayableId,
      employerContributionExpenseId: acc.employerContributionExpenseId,
      statutoryPayableId: acc.statutoryPayableId,
      employeeAdvanceId: acc.employeeAdvanceId,
    })

    const input = quickstartNonzeroInput(fx.a, { processingDay: '2026-12-13', includeZeroLine: true })
    const outcome = await withTenantTransaction(sessionOf(fx.a), (tx) =>
      postSalonPayrollRun(tx, input),
    )

    expect(outcome.outcome).toBe('posted')
    expect(outcome.autoPostSales).toBe(true)
    expect(outcome.processingDay).toBe('2026-12-13')
    expect(outcome.reason).toBeNull()
    expect(outcome.voucher).toEqual({
      type: 'payroll_run',
      id: input.runId,
      number: input.runNo,
      fiscalYearId: acc.fiscalYearId,
    })
    expect(outcome.entryIds).toHaveLength(5)
    expect(outcome.reversal).toBeNull()

    const rows = await glRowsForRun(fx.a, input.runId)
    expect(rows).toHaveLength(5)
    const byAccount = new Map(rows.map((row) => [row.accountId, row]))
    expect(byAccount.get(acc.salaryExpenseId)).toMatchObject({
      postingDate: '2026-12-13',
      debit: '306.250',
      credit: '0.000',
    })
    expect(byAccount.get(acc.employerContributionExpenseId)).toMatchObject({
      postingDate: '2026-12-13',
      debit: '3.000',
      credit: '0.000',
    })
    expect(byAccount.get(acc.salaryPayableId)).toMatchObject({
      postingDate: '2026-12-13',
      debit: '0.000',
      credit: '285.250',
    })
    expect(byAccount.get(acc.employeeAdvanceId)).toMatchObject({
      postingDate: '2026-12-13',
      debit: '0.000',
      credit: '15.000',
    })
    expect(byAccount.get(acc.statutoryPayableId)).toMatchObject({
      postingDate: '2026-12-13',
      debit: '0.000',
      credit: '9.000',
    })

    // Every leg is strictly nonzero (zero legs omitted) and total debit === total credit === 309.250
    for (const row of rows) {
      expect(Number(row.debit) > 0 || Number(row.credit) > 0).toBe(true)
    }
    const debitSum = rows.reduce((sum, row) => sum + Number(row.debit), 0)
    const creditSum = rows.reduce((sum, row) => sum + Number(row.credit), 0)
    expect(debitSum.toFixed(3)).toBe('309.250')
    expect(creditSum.toFixed(3)).toBe('309.250')
  })

  it('refuses missing non-statutory deduction payable or advance account without falling back to statutory payable', async () => {
    const acc = await seedPayrollAccounts(fx.a)
    await upsertAccountingSettings(fx.a, {
      autoPostSales: true,
      fiscalYearId: acc.fiscalYearId,
      salaryExpenseId: acc.salaryExpenseId,
      salaryPayableId: acc.salaryPayableId,
      employerContributionExpenseId: acc.employerContributionExpenseId,
      statutoryPayableId: acc.statutoryPayableId,
      employeeAdvanceId: acc.employeeAdvanceId,
    })

    const nonStatInput: SalonPayrollPostingInput = {
      tenantId: fx.a.tenantId,
      runId: randomUUID(),
      runNo: 'PR-NONSTAT-1',
      currency: 'KWD',
      processingDay: '2026-12-13',
      slips: [
        {
          slipId: randomUUID(),
          slipNo: 'SAL-NS-1',
          grossPay: '300.000',
          netPay: '290.000',
          advanceDeduction: '0.000',
          lines: [
            {
              abbreviation: 'DUES',
              componentName: 'Union Dues',
              componentType: 'deduction',
              amount: '10.000',
              isStatutory: false,
              doNotIncludeInTotal: false,
              isPayableByEmployer: false,
              expenseAccountId: null,
              payableAccountId: null,
            },
          ],
        },
      ],
    }
    await expectAccountingError(
      withTenantTransaction(sessionOf(fx.a), (tx) => postSalonPayrollRun(tx, nonStatInput)),
      'ACCOUNTING_CONFIGURATION_REQUIRED',
      409,
    )
    expect(await glRowsForRun(fx.a, nonStatInput.runId)).toHaveLength(0)

    await upsertAccountingSettings(fx.a, {
      autoPostSales: true,
      fiscalYearId: acc.fiscalYearId,
      salaryExpenseId: acc.salaryExpenseId,
      salaryPayableId: acc.salaryPayableId,
      employerContributionExpenseId: acc.employerContributionExpenseId,
      statutoryPayableId: acc.statutoryPayableId,
      employeeAdvanceId: null,
    })
    const advanceInput = quickstartNonzeroInput(fx.a)
    await expectAccountingError(
      withTenantTransaction(sessionOf(fx.a), (tx) => postSalonPayrollRun(tx, advanceInput)),
      'ACCOUNTING_CONFIGURATION_REQUIRED',
      409,
    )
    expect(await glRowsForRun(fx.a, advanceInput.runId)).toHaveLength(0)
  })

  it('rejects empty or null exact GL posting results with PAYROLL_POSTING_FAILED and leaves no partial GL rows', async () => {
    const acc = await seedPayrollAccounts(fx.a)
    await upsertAccountingSettings(fx.a, {
      autoPostSales: true,
      fiscalYearId: acc.fiscalYearId,
      salaryExpenseId: acc.salaryExpenseId,
      salaryPayableId: acc.salaryPayableId,
      employerContributionExpenseId: acc.employerContributionExpenseId,
      statutoryPayableId: acc.statutoryPayableId,
      employeeAdvanceId: acc.employeeAdvanceId,
    })

    const emptyInput = quickstartNonzeroInput(fx.a)
    await expectAccountingError(
      withTenantTransaction(sessionOf(fx.a), (tx) =>
        postSalonPayrollRun(tx, emptyInput, {
          createExactGLEntries: async () => [],
        }),
      ),
      'PAYROLL_POSTING_FAILED',
      500,
    )
    expect(await glRowsForRun(fx.a, emptyInput.runId)).toHaveLength(0)

    const nullInput = quickstartNonzeroInput(fx.a)
    await expectAccountingError(
      withTenantTransaction(sessionOf(fx.a), (tx) =>
        postSalonPayrollRun(tx, nullInput, {
          createExactGLEntries: async () => null as unknown as string[],
        }),
      ),
      'PAYROLL_POSTING_FAILED',
      500,
    )
    expect(await glRowsForRun(fx.a, nullInput.runId)).toHaveLength(0)

    const partialWriteInput = quickstartNonzeroInput(fx.a)
    await expectAccountingError(
      withTenantTransaction(sessionOf(fx.a), (tx) =>
        postSalonPayrollRun(tx, partialWriteInput, {
          createExactGLEntries: async (innerTx, glInput) => {
            await createExactGLEntries(innerTx, glInput)
            return []
          },
        }),
      ),
      'PAYROLL_POSTING_FAILED',
      500,
    )
    expect(await glRowsForRun(fx.a, partialWriteInput.runId)).toHaveLength(0)
  })

  it('rejects missing, inactive, group, foreign-tenant, wrong root_type, and wrong currency accounts with 409', async () => {
    const acc = await seedPayrollAccounts(fx.a)
    const inactiveExpense = await seedAccount(fx.a, {
      name: 'Inactive Expense',
      rootType: 'expense',
      accountType: 'expense_account',
      isActive: false,
    })
    const groupExpense = await seedAccount(fx.a, {
      name: 'Group Expense',
      rootType: 'expense',
      accountType: 'expense_account',
      isGroup: true,
    })
    const foreignExpense = await seedAccount(fx.b, {
      name: 'Foreign Tenant Expense',
      rootType: 'expense',
      accountType: 'expense_account',
    })
    const wrongRootExpense = await seedAccount(fx.a, {
      name: 'Asset Not Expense',
      rootType: 'asset',
      accountType: 'current_asset',
    })
    const wrongCurrencyExpense = await seedAccount(fx.a, {
      name: 'SAR Expense',
      rootType: 'expense',
      accountType: 'expense_account',
      currency: 'SAR',
    })

    for (const candidate of [
      null,
      inactiveExpense,
      groupExpense,
      foreignExpense,
      wrongRootExpense,
      wrongCurrencyExpense,
    ]) {
      await upsertAccountingSettings(fx.a, {
        autoPostSales: true,
        fiscalYearId: acc.fiscalYearId,
        salaryExpenseId: candidate,
        salaryPayableId: acc.salaryPayableId,
        employerContributionExpenseId: acc.employerContributionExpenseId,
        statutoryPayableId: acc.statutoryPayableId,
        employeeAdvanceId: acc.employeeAdvanceId,
      })
      const input = quickstartNonzeroInput(fx.a)
      await expectAccountingError(
        withTenantTransaction(sessionOf(fx.a), (tx) => postSalonPayrollRun(tx, input)),
        'ACCOUNTING_CONFIGURATION_REQUIRED',
        409,
      )
      expect(await glRowsForRun(fx.a, input.runId)).toHaveLength(0)
    }
  })

  it('rejects closed fiscal year and processingDay outside fiscal year bounds with ACCOUNTING_PERIOD_CLOSED', async () => {
    const acc = await seedPayrollAccounts(fx.a)
    const closedYearId = await seedFiscalYear(fx.a, {
      startDate: '2025-01-01',
      endDate: '2025-12-31',
      isClosed: true,
      name: 'FY-2025-CLOSED',
    })

    await upsertAccountingSettings(fx.a, {
      autoPostSales: true,
      fiscalYearId: closedYearId,
      salaryExpenseId: acc.salaryExpenseId,
      salaryPayableId: acc.salaryPayableId,
      employerContributionExpenseId: acc.employerContributionExpenseId,
      statutoryPayableId: acc.statutoryPayableId,
      employeeAdvanceId: acc.employeeAdvanceId,
    })
    const closedInput = quickstartNonzeroInput(fx.a, { processingDay: '2025-06-15' })
    await expectAccountingError(
      withTenantTransaction(sessionOf(fx.a), (tx) => postSalonPayrollRun(tx, closedInput)),
      'ACCOUNTING_PERIOD_CLOSED',
      409,
    )
    expect(await glRowsForRun(fx.a, closedInput.runId)).toHaveLength(0)

    await upsertAccountingSettings(fx.a, {
      autoPostSales: true,
      fiscalYearId: acc.fiscalYearId,
      salaryExpenseId: acc.salaryExpenseId,
      salaryPayableId: acc.salaryPayableId,
      employerContributionExpenseId: acc.employerContributionExpenseId,
      statutoryPayableId: acc.statutoryPayableId,
      employeeAdvanceId: acc.employeeAdvanceId,
    })
    const outOfRangeInput = quickstartNonzeroInput(fx.a, { processingDay: '2027-01-01' })
    await expectAccountingError(
      withTenantTransaction(sessionOf(fx.a), (tx) => postSalonPayrollRun(tx, outOfRangeInput)),
      'ACCOUNTING_PERIOD_CLOSED',
      409,
    )
    expect(await glRowsForRun(fx.a, outOfRangeInput.runId)).toHaveLength(0)
  })

  it('reverses strictly from frozen Run.posting regardless of later auto_post_sales flips and refuses missing GL or closed year', async () => {
    const acc = await seedPayrollAccounts(fx.a)
    await upsertAccountingSettings(fx.a, {
      autoPostSales: true,
      fiscalYearId: acc.fiscalYearId,
      salaryExpenseId: acc.salaryExpenseId,
      salaryPayableId: acc.salaryPayableId,
      employerContributionExpenseId: acc.employerContributionExpenseId,
      statutoryPayableId: acc.statutoryPayableId,
      employeeAdvanceId: acc.employeeAdvanceId,
    })

    // 1. Posted ON -> flip OFF -> still reverses posted legs once using frozen posting
    const postedInput = quickstartNonzeroInput(fx.a)
    const postedOutcome = await withTenantTransaction(sessionOf(fx.a), (tx) =>
      postSalonPayrollRun(tx, postedInput),
    )
    expect(postedOutcome.outcome).toBe('posted')
    const originalRows = await glRowsForRun(fx.a, postedInput.runId)
    expect(originalRows).toHaveLength(postedOutcome.entryIds.length)
    expect(originalRows.map((row) => row.id).sort()).toEqual([...postedOutcome.entryIds].sort())
    await upsertAccountingSettings(fx.a, {
      autoPostSales: false,
      fiscalYearId: acc.fiscalYearId,
      salaryExpenseId: acc.salaryExpenseId,
      salaryPayableId: acc.salaryPayableId,
      employerContributionExpenseId: acc.employerContributionExpenseId,
      statutoryPayableId: acc.statutoryPayableId,
      employeeAdvanceId: acc.employeeAdvanceId,
    })

    const reversed = await withTenantTransaction(sessionOf(fx.a), (tx) =>
      reverseSalonPayrollRunPosting(tx, {
        tenantId: fx.a.tenantId,
        runId: postedInput.runId,
        actorId: fx.a.owner,
        posting: postedOutcome,
        reversedAt: '2026-12-14T10:00:00.000Z',
      }),
    )
    expect(reversed.reversed).toBe(true)
    expect(reversed.entryIds).toHaveLength(postedOutcome.entryIds.length)
    expect(reversed.updatedPosting.reversal?.entryIds).toEqual(reversed.entryIds)
    const afterReversalRows = await glRowsForRun(fx.a, postedInput.runId)
    expect(afterReversalRows).toHaveLength(postedOutcome.entryIds.length * 2)
    const originalIdSet = new Set(postedOutcome.entryIds)
    const reversalIdSet = new Set(reversed.entryIds)
    const reversalRows = afterReversalRows.filter((row) => !originalIdSet.has(row.id))
    expect(reversalRows).toHaveLength(originalRows.length)
    expect(reversalRows.every((row) => reversalIdSet.has(row.id))).toBe(true)
    const unmatchedReversals = [...reversalRows]
    for (const orig of originalRows) {
      const matchIndex = unmatchedReversals.findIndex(
        (rev) =>
          rev.accountId === orig.accountId &&
          rev.debit === orig.credit &&
          rev.credit === orig.debit &&
          rev.fiscalYearId === orig.fiscalYearId,
      )
      expect(matchIndex).toBeGreaterThanOrEqual(0)
      unmatchedReversals.splice(matchIndex, 1)
    }
    expect(unmatchedReversals).toHaveLength(0)
    const netDebit = afterReversalRows.reduce((sum, row) => sum + Number(row.debit) - Number(row.credit), 0)
    expect(netDebit).toBeCloseTo(0, 6)

    // 2. Reversing again fails because frozen reversal is already populated
    await expectAccountingError(
      withTenantTransaction(sessionOf(fx.a), (tx) =>
        reverseSalonPayrollRunPosting(tx, {
          tenantId: fx.a.tenantId,
          runId: postedInput.runId,
          actorId: fx.a.owner,
          posting: reversed.updatedPosting,
          reversedAt: '2026-12-15T10:00:00.000Z',
        }),
      ),
      'PAYROLL_REVERSAL_FAILED',
      500,
    )

    // 3. OFF -> flip ON -> returns { reversed: false, entryIds: [] }, zero GL writes
    const offInput = quickstartNonzeroInput(fx.a)
    const offOutcome = await withTenantTransaction(sessionOf(fx.a), (tx) =>
      postSalonPayrollRun(tx, offInput),
    )
    expect(offOutcome.outcome).toBe('skipped_auto_post_off')
    await upsertAccountingSettings(fx.a, {
      autoPostSales: true,
      fiscalYearId: acc.fiscalYearId,
      salaryExpenseId: acc.salaryExpenseId,
      salaryPayableId: acc.salaryPayableId,
      employerContributionExpenseId: acc.employerContributionExpenseId,
      statutoryPayableId: acc.statutoryPayableId,
      employeeAdvanceId: acc.employeeAdvanceId,
    })
    const offReversal = await withTenantTransaction(sessionOf(fx.a), (tx) =>
      reverseSalonPayrollRunPosting(tx, {
        tenantId: fx.a.tenantId,
        runId: offInput.runId,
        actorId: fx.a.owner,
        posting: offOutcome,
        reversedAt: '2026-12-14T10:00:00.000Z',
      }),
    )
    expect(offReversal.reversed).toBe(false)
    expect(offReversal.entryIds).toEqual([])
    expect(await glRowsForRun(fx.a, offInput.runId)).toHaveLength(0)

    // 4. ON zero accrual -> returns { reversed: false, entryIds: [] }, zero GL writes
    const zeroInput = zeroAccrualInput(fx.a)
    const zeroOutcome = await withTenantTransaction(sessionOf(fx.a), (tx) =>
      postSalonPayrollRun(tx, zeroInput),
    )
    expect(zeroOutcome.outcome).toBe('zero_accrual')
    const zeroReversal = await withTenantTransaction(sessionOf(fx.a), (tx) =>
      reverseSalonPayrollRunPosting(tx, {
        tenantId: fx.a.tenantId,
        runId: zeroInput.runId,
        actorId: fx.a.owner,
        posting: zeroOutcome,
        reversedAt: '2026-12-14T10:00:00.000Z',
      }),
    )
    expect(zeroReversal.reversed).toBe(false)
    expect(zeroReversal.entryIds).toEqual([])
    expect(await glRowsForRun(fx.a, zeroInput.runId)).toHaveLength(0)

    // 5. Missing expected GL entries on posted run -> PAYROLL_REVERSAL_FAILED (500)
    const missingGlRunId = randomUUID()
    const fabricatedPosted: SalonPayrollPostingOutcome = {
      ...postedOutcome,
      voucher: {
        type: 'payroll_run',
        id: missingGlRunId,
        number: 'PR-MISSING-GL',
        fiscalYearId: acc.fiscalYearId,
      },
      entryIds: [randomUUID(), randomUUID()],
      reversal: null,
    }
    await expectAccountingError(
      withTenantTransaction(sessionOf(fx.a), (tx) =>
        reverseSalonPayrollRunPosting(tx, {
          tenantId: fx.a.tenantId,
          runId: missingGlRunId,
          actorId: fx.a.owner,
          posting: fabricatedPosted,
          reversedAt: '2026-12-14T10:00:00.000Z',
        }),
      ),
      'PAYROLL_REVERSAL_FAILED',
      500,
    )

    // 6. Closed fiscal year on reversal -> ACCOUNTING_PERIOD_CLOSED (409)
    const closeableYearId = await seedFiscalYear(fx.a, {
      startDate: '2024-01-01',
      endDate: '2024-12-31',
      isClosed: false,
      name: 'FY-2024-CLOSE',
    })
    await upsertAccountingSettings(fx.a, {
      autoPostSales: true,
      fiscalYearId: closeableYearId,
      salaryExpenseId: acc.salaryExpenseId,
      salaryPayableId: acc.salaryPayableId,
      employerContributionExpenseId: acc.employerContributionExpenseId,
      statutoryPayableId: acc.statutoryPayableId,
      employeeAdvanceId: acc.employeeAdvanceId,
    })
    const fyCloseInput = quickstartNonzeroInput(fx.a, { processingDay: '2024-06-15' })
    const fyClosePosted = await withTenantTransaction(sessionOf(fx.a), (tx) =>
      postSalonPayrollRun(tx, fyCloseInput),
    )
    await q(
      fx.a,
      'UPDATE fiscal_years SET is_closed = true WHERE tenant_id = $1 AND id = $2',
      [fx.a.tenantId, closeableYearId],
    )
    await expectAccountingError(
      withTenantTransaction(sessionOf(fx.a), (tx) =>
        reverseSalonPayrollRunPosting(tx, {
          tenantId: fx.a.tenantId,
          runId: fyCloseInput.runId,
          actorId: fx.a.owner,
          posting: fyClosePosted,
          reversedAt: '2024-06-16T10:00:00.000Z',
        }),
      ),
      'ACCOUNTING_PERIOD_CLOSED',
      409,
    )

    // 7. Malformed posting payload rejected by parseSalonPayrollPosting
    expect(() =>
      parseSalonPayrollPosting({ ...zeroOutcome, autoPostSales: false }),
    ).toThrow(PayrollAccountingError)
    expect(() =>
      parseSalonPayrollPosting({ ...postedOutcome, extraKey: true }),
    ).toThrow(PayrollAccountingError)
  })

  it('refuses reversal when a frozen GL entry is replaced by an unrelated entry keeping total voucher count identical', async () => {
    const acc = await seedPayrollAccounts(fx.a)
    await upsertAccountingSettings(fx.a, {
      autoPostSales: true,
      fiscalYearId: acc.fiscalYearId,
      salaryExpenseId: acc.salaryExpenseId,
      salaryPayableId: acc.salaryPayableId,
      employerContributionExpenseId: acc.employerContributionExpenseId,
      statutoryPayableId: acc.statutoryPayableId,
      employeeAdvanceId: acc.employeeAdvanceId,
    })

    const swapInput = quickstartNonzeroInput(fx.a)
    const swapPosted = await withTenantTransaction(sessionOf(fx.a), (tx) =>
      postSalonPayrollRun(tx, swapInput),
    )
    expect(swapPosted.outcome).toBe('posted')
    const initialRows = await glRowsForRun(fx.a, swapInput.runId)
    expect(initialRows).toHaveLength(swapPosted.entryIds.length)

    const removedId = swapPosted.entryIds[0]
    const removedRow = initialRows.find((row) => row.id === removedId)
    if (!removedId || !removedRow) {
      throw new Error('Expected at least one posted GL row to replace')
    }

    await q(fx.a, 'DELETE FROM gl_entries WHERE tenant_id = $1 AND id = $2', [
      fx.a.tenantId,
      removedId,
    ])
    await q(
      fx.a,
      `INSERT INTO gl_entries (
         id, tenant_id, posting_date, account_id, debit, credit,
         voucher_type, voucher_id, voucher_number, remarks, is_opening, fiscal_year_id
       ) VALUES ($1, $2, $3::date, $4, $5::numeric, $6::numeric, 'payroll_run', $7, $8, 'Unrelated replacement', false, $9)`,
      [
        randomUUID(),
        fx.a.tenantId,
        removedRow.postingDate,
        removedRow.accountId,
        removedRow.debit,
        removedRow.credit,
        swapInput.runId,
        swapInput.runNo,
        acc.fiscalYearId,
      ],
    )

    // Total voucher count matches swapPosted.entryIds.length, but the frozen entryIds set does not match.
    const replacedRows = await glRowsForRun(fx.a, swapInput.runId)
    expect(replacedRows).toHaveLength(swapPosted.entryIds.length)
    expect(replacedRows.some((row) => row.id === removedId)).toBe(false)

    await expectAccountingError(
      withTenantTransaction(sessionOf(fx.a), (tx) =>
        reverseSalonPayrollRunPosting(tx, {
          tenantId: fx.a.tenantId,
          runId: swapInput.runId,
          actorId: fx.a.owner,
          posting: swapPosted,
          reversedAt: '2026-12-14T10:00:00.000Z',
        }),
      ),
      'PAYROLL_REVERSAL_FAILED',
      500,
    )
    expect(await glRowsForRun(fx.a, swapInput.runId)).toHaveLength(swapPosted.entryIds.length)
  })

  it('posts employer contribution debit and credit legs even when doNotIncludeInTotal is true', async () => {
    const acc = await seedPayrollAccounts(fx.a)
    await upsertAccountingSettings(fx.a, {
      autoPostSales: true,
      fiscalYearId: acc.fiscalYearId,
      salaryExpenseId: acc.salaryExpenseId,
      salaryPayableId: acc.salaryPayableId,
      employerContributionExpenseId: acc.employerContributionExpenseId,
      statutoryPayableId: acc.statutoryPayableId,
      employeeAdvanceId: acc.employeeAdvanceId,
    })

    const runId = randomUUID()
    const input: SalonPayrollPostingInput = {
      tenantId: fx.a.tenantId,
      runId,
      runNo: `PR-EMP-DNIT-${runId.slice(0, 8)}`,
      currency: 'KWD',
      processingDay: '2026-12-13',
      slips: [
        {
          slipId: randomUUID(),
          slipNo: 'SAL-EMP-DNIT-1',
          grossPay: '0.000',
          netPay: '0.000',
          advanceDeduction: '0.000',
          lines: [
            {
              abbreviation: 'EMP_CONTRIB',
              componentName: 'Employer Social Security',
              componentType: 'deduction',
              amount: '30.000',
              isStatutory: true,
              doNotIncludeInTotal: true,
              isPayableByEmployer: true,
              expenseAccountId: null,
              payableAccountId: null,
            },
          ],
        },
      ],
    }

    const outcome = await withTenantTransaction(sessionOf(fx.a), (tx) =>
      postSalonPayrollRun(tx, input),
    )

    expect(outcome.outcome).toBe('posted')
    expect(outcome.entryIds).toHaveLength(2)

    const rows = await glRowsForRun(fx.a, runId)
    expect(rows).toHaveLength(2)
    const byAccount = new Map(rows.map((row) => [row.accountId, row]))
    expect(byAccount.get(acc.employerContributionExpenseId)).toMatchObject({
      postingDate: '2026-12-13',
      debit: '30.000',
      credit: '0.000',
    })
    expect(byAccount.get(acc.statutoryPayableId)).toMatchObject({
      postingDate: '2026-12-13',
      debit: '0.000',
      credit: '30.000',
    })

    const debitSum = rows.reduce((sum, row) => sum + Number(row.debit), 0)
    const creditSum = rows.reduce((sum, row) => sum + Number(row.credit), 0)
    expect(debitSum.toFixed(3)).toBe('30.000')
    expect(creditSum.toFixed(3)).toBe('30.000')
  })

  it('keeps outer transaction usable after a real SQL failure inside createExactGLEntries savepoint', async () => {
    const acc = await seedPayrollAccounts(fx.a)
    await upsertAccountingSettings(fx.a, {
      autoPostSales: true,
      fiscalYearId: acc.fiscalYearId,
      salaryExpenseId: acc.salaryExpenseId,
      salaryPayableId: acc.salaryPayableId,
      employerContributionExpenseId: acc.employerContributionExpenseId,
      statutoryPayableId: acc.statutoryPayableId,
      employeeAdvanceId: acc.employeeAdvanceId,
    })

    const input = quickstartNonzeroInput(fx.a)
    const missingAccountId = randomUUID()
    const probe = await withTenantTransaction(sessionOf(fx.a), async (tx) => {
      let caught: unknown
      try {
        await postSalonPayrollRun(tx, input, {
          createExactGLEntries: async (sp) => {
            await sp.execute(sql`
              INSERT INTO gl_entries (
                id, tenant_id, posting_date, account_id, debit, credit,
                voucher_type, voucher_id, voucher_number, remarks, is_opening, fiscal_year_id
              ) VALUES (
                ${randomUUID()}::uuid, ${fx.a.tenantId}::uuid, ${input.processingDay}::date,
                ${missingAccountId}::uuid, '1.000'::numeric(16,3), '0.000'::numeric(16,3),
                'payroll_run', ${input.runId}::uuid, ${input.runNo},
                'FK violation savepoint probe', false, ${acc.fiscalYearId}::uuid
              )
            `)
            return []
          },
        })
      } catch (error) {
        caught = error
      }
      const check = await tx.execute<{ ok: number }>(sql`SELECT 1 AS ok`)
      return { caught, ok: check.rows[0]?.ok }
    })

    expect(probe.caught).toBeInstanceOf(PayrollAccountingError)
    const err = probe.caught as PayrollAccountingError
    expect(err.code).toBe('PAYROLL_POSTING_FAILED')
    expect(err.status).toBe(500)
    expect(probe.ok).toBe(1)
    expect(await glRowsForRun(fx.a, input.runId)).toHaveLength(0)
  })
})
