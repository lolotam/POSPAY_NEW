import type { PayslipComponentProjection } from '@/lib/payroll/payslip'
import {
  readSlipAdjustments,
  selectPayslipTableComponents,
} from '@/lib/payroll/payslip-selection'

type HrSlipComponent = PayslipComponentProjection & {
  id: string
  formulaUsed: string | null
}

function component(
  overrides: Partial<PayslipComponentProjection> &
    Pick<PayslipComponentProjection, 'componentName' | 'componentType' | 'abbreviation' | 'amount'>,
): PayslipComponentProjection {
  return {
    isStatutory: false,
    doNotIncludeInTotal: false,
    isPayableByEmployer: false,
    sortOrder: 1,
    ...overrides,
  }
}

const projectionComponents: PayslipComponentProjection[] = [
  component({
    componentName: 'Basic Salary',
    componentType: 'earning',
    abbreviation: 'BASIC',
    amount: '325.000',
    sortOrder: 1,
  }),
  component({
    componentName: 'Informational Bonus',
    componentType: 'earning',
    abbreviation: 'INFO_EARN',
    amount: '50.000',
    doNotIncludeInTotal: true,
    sortOrder: 2,
  }),
  component({
    componentName: 'Social Security Employee',
    componentType: 'deduction',
    abbreviation: 'GOSI_EMP',
    amount: '6.000',
    isStatutory: true,
    sortOrder: 3,
  }),
  component({
    componentName: 'Informational Deduction',
    componentType: 'deduction',
    abbreviation: 'INFO_DED',
    amount: '12.000',
    doNotIncludeInTotal: true,
    sortOrder: 4,
  }),
  component({
    componentName: 'Employer Earning',
    componentType: 'earning',
    abbreviation: 'EMP_EARN',
    amount: '3.000',
    isPayableByEmployer: true,
    sortOrder: 5,
  }),
  component({
    componentName: 'Employer Deduction',
    componentType: 'deduction',
    abbreviation: 'EMP_DED',
    amount: '2.000',
    doNotIncludeInTotal: true,
    isPayableByEmployer: true,
    sortOrder: 6,
  }),
]

const hrComponents: HrSlipComponent[] = projectionComponents.map((item, index) => ({
  ...item,
  id: `hr-component-${index + 1}`,
  formulaUsed: index === 0 ? 'base' : null,
}))

function expectBuckets<T extends PayslipComponentProjection>(components: readonly T[]): void {
  const result = selectPayslipTableComponents(components)
  expect(result.earnings).toEqual([components[0]])
  expect(result.deductions).toEqual([components[2]])
  expect(result.employerContributions).toEqual([components[4], components[5]])
  expect(result.earnings[0]).toBe(components[0])
  expect(result.deductions[0]).toBe(components[2])
  expect(result.employerContributions[0]).toBe(components[4])
  expect(result.employerContributions[1]).toBe(components[5])
}

describe('payslip-selection', () => {
  it('selects the same three buckets for projection and HR component shapes', () => {
    expectBuckets(projectionComponents)
    expectBuckets(hrComponents)

    const hrResult = selectPayslipTableComponents(hrComponents)
    expect(hrResult.earnings[0]).toMatchObject({
      id: 'hr-component-1',
      formulaUsed: 'base',
    })
    expect(hrResult.employerContributions).toHaveLength(2)
  })

  it('reads frozen adjustment decimals and ignores unrelated evidence internals', () => {
    const evidence = {
      absenceReduction: '-2.500',
      unpaidReduction: '0',
      overtimePay: '1.25',
      lines: [{ amount: '999.999' }],
      componentInputs: [{ abbreviation: 'BASIC', amount: '777.777' }],
      commissions: { totalPayable: '25.000', totalApprovedDue: '20.000', excluded: [] },
    }

    expect(readSlipAdjustments(evidence)).toEqual({
      absenceReduction: '-2.500',
      unpaidReduction: '0',
      overtimePay: '1.25',
    })
  })

  it.each([
    { label: 'null evidence', evidence: null },
    { label: 'undefined evidence', evidence: undefined },
    { label: 'array evidence', evidence: [] },
    { label: 'string evidence', evidence: 'not-an-object' },
    { label: 'missing keys', evidence: { version: 1, currency: 'KWD' } },
    {
      label: 'malformed and numeric values',
      evidence: {
        absenceReduction: 'abc',
        unpaidReduction: 12.5,
        overtimePay: null,
      },
    },
    {
      label: 'whitespace and malformed decimals',
      evidence: {
        absenceReduction: '10.000.000',
        unpaidReduction: '',
        overtimePay: ' 1.250',
      },
    },
  ])('falls back to 0.000 for $label', ({ evidence }) => {
    expect(readSlipAdjustments(evidence)).toEqual({
      absenceReduction: '0.000',
      unpaidReduction: '0.000',
      overtimePay: '0.000',
    })
  })
})
