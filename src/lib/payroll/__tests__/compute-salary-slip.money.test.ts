/**
 * Money correctness of the salary slip (PR 5, money-3dp).
 *
 * The decimals of every amount on a slip come from the tenant's currency: three
 * for KWD, two for SAR (FR-014). A pro-rated component is one exact rational
 * step (`amount x payment days / working days`) rounded once at the component
 * boundary, the gross pay is the sum of the components plus the commission, and
 * the net pay is the gross pay minus the deductions to the last minor unit
 * (FR-010, FR-012, FR-019, SC-002, SC-003, SC-007).
 *
 * The database is the only boundary that is mocked here; the money module and the
 * formula engine are the real ones.
 */

import { computeSalarySlip } from '../compute-salary-slip'
import { calculateCommissionAmount } from '@/lib/utils/commission'
import type { TenantDb } from '@/lib/db'

jest.mock('drizzle-orm', () => ({
  ...jest.requireActual('drizzle-orm'),
  eq: jest.fn(),
  and: jest.fn(),
  asc: jest.fn(),
  or: jest.fn(),
}))

/** The columns of `salary_structure_components` joined with `salary_components`. */
interface StructureComponent {
  componentId: string
  name: string
  abbreviation: string
  componentType: 'earning' | 'deduction'
  formulaExpression: string | null
  defaultAmount: string | null
  dependsOnPaymentDays: boolean
  doNotIncludeInTotal?: boolean
  isPayableByEmployer?: boolean
  sortOrder: number
}

/** A basic pay of 100.000 that follows the attendance. */
const PRORATED_BASIC_PAY: StructureComponent = {
  componentId: 'comp-bp',
  name: 'Basic Pay',
  abbreviation: 'BP',
  componentType: 'earning',
  formulaExpression: null,
  defaultAmount: '100.000',
  dependsOnPaymentDays: true,
  sortOrder: 0,
}

/** A deduction of 5.000 that does not follow the attendance. */
const FIXED_DEDUCTION: StructureComponent = {
  componentId: 'comp-tax',
  name: 'Staff Tax',
  abbreviation: 'TAX',
  componentType: 'deduction',
  formulaExpression: null,
  defaultAmount: '5.000',
  dependsOnPaymentDays: false,
  sortOrder: 1,
}

interface MockDbOptions {
  currency: string
  baseSalary: string
  components: StructureComponent[]
  advances?: Array<{ balanceAmount: string; recoveryAmountPerInstallment: string | null }>
}

function createMockDb(options: MockDbOptions): TenantDb {
  const rows = options.components.map((component) => ({
    componentId: component.componentId,
    overrideFormula: null,
    overrideAmount: null,
    sortOrder: component.sortOrder,
    name: component.name,
    abbreviation: component.abbreviation,
    componentType: component.componentType,
    formulaExpression: component.formulaExpression,
    defaultAmount: component.defaultAmount,
    isStatutory: false,
    isFlexibleBenefit: false,
    dependsOnPaymentDays: component.dependsOnPaymentDays,
    doNotIncludeInTotal: component.doNotIncludeInTotal ?? false,
    isPayableByEmployer: component.isPayableByEmployer ?? false,
  }))

  const selectChain = {
    from: jest.fn().mockReturnThis(),
    innerJoin: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockResolvedValue(rows),
  }

  return {
    query: {
      employeeProfiles: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'emp-1',
          tenantId: 'tenant-1',
          baseSalary: options.baseSalary,
          salaryStructureId: 'struct-1',
        }),
      },
      salaryStructures: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'struct-1',
          name: 'Monthly',
          isActive: true,
        }),
      },
      employeeAdvances: {
        findMany: jest.fn().mockResolvedValue(options.advances ?? []),
      },
      // The currency of the tenant decides the decimals of the whole slip.
      tenants: {
        findFirst: jest.fn().mockResolvedValue({ currency: options.currency }),
      },
    },
    select: jest.fn().mockReturnValue(selectChain),
  } as unknown as TenantDb
}

const PAYROLL_PERIOD = {
  employeeProfileId: 'emp-1',
  payrollMonth: 12,
  payrollYear: 2026,
}

describe('computeSalarySlip money correctness', () => {
  it('a five percent commission on the qualifying sales is exactly twenty five and is in the gross pay', async () => {
    const db = createMockDb({
      currency: 'KWD',
      baseSalary: '500.000',
      components: [
        {
          ...PRORATED_BASIC_PAY,
          defaultAmount: '500.000',
        },
      ],
    })

    // SC-007 and User Story 4: 5 % on the sales above the 500 KWD threshold.
    // The sales are 1,000 KWD, so the qualifying base is 1,000 - 500 = 500 KWD.
    const commission = calculateCommissionAmount(1000 - 500, 5, 'percentage', 'KWD')

    const slip = await computeSalarySlip(db, {
      ...PAYROLL_PERIOD,
      totalWorkingDays: 30,
      paymentDays: 30,
      commissionAmount: commission,
    })

    expect(commission).toBe(25)
    expect(slip.commissionAmount).toBe(25)

    // The commission is money of its own: it is not a component row.
    expect(slip.components).toHaveLength(1)
    expect(slip.components[0].amount).toBe(500)
    expect(slip.components.map((component) => component.amount)).not.toContain(25)

    // 500.000 of basic pay + 25.000 of commission.
    expect(slip.grossPay).toBe(525)
    expect(slip.netPay).toBe(525)
  })

  it('a pro rated component of a ratio that does not end rounds once at the component boundary', async () => {
    const db = createMockDb({
      currency: 'KWD',
      baseSalary: '100.000',
      components: [PRORATED_BASIC_PAY],
    })

    const slip = await computeSalarySlip(db, {
      ...PAYROLL_PERIOD,
      totalWorkingDays: 30,
      paymentDays: 10,
    })

    // 100.000 x 10 / 30 = 33.3333... rounded once, at the component boundary.
    expect(slip.components[0].amount).toBe(33.333)
    expect(slip.grossPay).toBe(33.333)
    expect(slip.netPay).toBe(33.333)
  })

  it('the net pay is the gross pay minus the deductions to the fil', async () => {
    const db = createMockDb({
      currency: 'KWD',
      baseSalary: '100.000',
      components: [
        PRORATED_BASIC_PAY,
        {
          ...FIXED_DEDUCTION,
          formulaExpression: 'gross * 0.1',
          defaultAmount: '0',
        },
      ],
    })

    const slip = await computeSalarySlip(db, {
      ...PAYROLL_PERIOD,
      totalWorkingDays: 30,
      paymentDays: 10,
    })

    expect(slip.grossPay).toBe(33.333)
    // 10 % of the gross pay, rounded once at the component boundary.
    expect(slip.totalDeductions).toBe(3.333)
    // 33.333 - 3.333 is 30.000.
    expect(slip.netPay).toBe(30)
  })

  it('a fixed commission is added whole and is not a component row', async () => {
    const db = createMockDb({
      currency: 'KWD',
      baseSalary: '500.000',
      components: [
        {
          ...PRORATED_BASIC_PAY,
          defaultAmount: '500.000',
        },
      ],
    })

    // A fixed commission is an amount of its own, not a share of the sales.
    const commission = calculateCommissionAmount(1000, 7.5, 'fixed', 'KWD')

    const slip = await computeSalarySlip(db, {
      ...PAYROLL_PERIOD,
      totalWorkingDays: 30,
      paymentDays: 15,
      commissionAmount: commission,
    })

    // Half a month of basic pay: 500.000 x 15 / 30 = 250.000.
    expect(slip.components[0].amount).toBe(250)

    // The commission is added whole: pro-rating it would have given 3.750.
    expect(slip.commissionAmount).toBe(7.5)
    expect(slip.grossPay).toBe(257.5)

    // And it is not a component row of the slip.
    expect(slip.components).toHaveLength(1)
    expect(slip.components.map((component) => component.amount)).not.toContain(7.5)
  })

  it('the same component rounds at two decimals for a two decimal tenant', async () => {
    const db = createMockDb({
      currency: 'SAR',
      baseSalary: '100.000',
      components: [PRORATED_BASIC_PAY],
    })

    const slip = await computeSalarySlip(db, {
      ...PAYROLL_PERIOD,
      totalWorkingDays: 30,
      paymentDays: 10,
    })

    // The same 100.000 over 10 of 30 days is 33.333 in KWD but 33.33 in SAR:
    // the decimals come from the tenant's currency, not from a fixed 2 or 3.
    expect(slip.components[0].amount).toBe(33.33)
    expect(slip.grossPay).toBe(33.33)
  })

  it('a zero payment month zeroes the pro rated component and leaves the fixed deduction', async () => {
    const db = createMockDb({
      currency: 'KWD',
      baseSalary: '100.000',
      components: [PRORATED_BASIC_PAY, FIXED_DEDUCTION],
    })

    const slip = await computeSalarySlip(db, {
      ...PAYROLL_PERIOD,
      totalWorkingDays: 30,
      paymentDays: 0,
    })

    expect(slip.components[0].amount).toBe(0)
    expect(slip.grossPay).toBe(0)

    // A deduction that does not follow the attendance is still deducted.
    expect(slip.totalDeductions).toBe(5)
    expect(slip.netPay).toBe(-5)
  })

  it('the advance recovery is part of the total deductions and of the net pay', async () => {
    const db = createMockDb({
      currency: 'KWD',
      baseSalary: '12.235',
      components: [{ ...PRORATED_BASIC_PAY, defaultAmount: '12.235' }],
      advances: [
        {
          balanceAmount: '10.999',
          recoveryAmountPerInstallment: '10.999',
        },
      ],
    })

    const slip = await computeSalarySlip(db, {
      ...PAYROLL_PERIOD,
      totalWorkingDays: 30,
      paymentDays: 30,
    })

    expect(slip.grossPay).toBe(12.235)
    expect(slip.advanceDeduction).toBe(10.999)
    expect(slip.totalDeductions).toBe(10.999)

    // 12.235 - 10.999 is 1.236 to the fil; a float subtraction gives 1.2359999999999989.
    expect(slip.netPay).toBe(1.236)
  })

  it('adds component deductions and advance recovery without float drift', async () => {
    const db = createMockDb({
      currency: 'KWD',
      baseSalary: '10.000',
      components: [
        { ...PRORATED_BASIC_PAY, defaultAmount: '10.000' },
        { ...FIXED_DEDUCTION, defaultAmount: '1.235' },
      ],
      advances: [
        {
          balanceAmount: '0.100',
          recoveryAmountPerInstallment: '0.100',
        },
      ],
    })

    const slip = await computeSalarySlip(db, {
      ...PAYROLL_PERIOD,
      totalWorkingDays: 30,
      paymentDays: 30,
    })

    expect(slip.advanceDeduction).toBe(0.1)
    // Raw float 1.235 + 0.100 gives 1.3350000000000002.
    expect(slip.totalDeductions).toBe(1.335)
    expect(slip.netPay).toBe(8.665)
  })

  it('accumulates multiple advances without float drift', async () => {
    const db = createMockDb({
      currency: 'KWD',
      baseSalary: '10.000',
      components: [{ ...PRORATED_BASIC_PAY, defaultAmount: '10.000' }],
      advances: [
        {
          balanceAmount: '0.100',
          recoveryAmountPerInstallment: '0.100',
        },
        {
          balanceAmount: '0.200',
          recoveryAmountPerInstallment: '0.200',
        },
      ],
    })

    const slip = await computeSalarySlip(db, {
      ...PAYROLL_PERIOD,
      totalWorkingDays: 30,
      paymentDays: 30,
    })

    // Raw float 0.100 + 0.200 gives 0.30000000000000004.
    expect(slip.advanceDeduction).toBe(0.3)
    expect(slip.totalDeductions).toBe(0.3)
    expect(slip.netPay).toBe(9.7)
  })
})
