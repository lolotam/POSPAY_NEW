import { calculateMonthlyPayroll } from '../compute-salary-slip'

type Currency = 'KWD' | 'BHD' | 'OMR' | 'SAR' | 'AED' | 'QAR'
type ComponentType = 'earning' | 'deduction'
interface ComponentInput {
  abbreviation: string
  componentType: ComponentType
  amount: string
  formula?: string
  isBasic?: boolean
  doNotIncludeInTotal?: boolean
  isPayableByEmployer?: boolean
  sortOrder: number
}
interface MonthlyPayrollInput {
  currency: Currency
  payrollYear: number
  payrollMonth: number
  basic: string
  confirmedAbsenceDates: string[]
  unpaidLeaveDates: string[]
  overtime: { occurrenceId: string, approvedMinutes: number }[]
  commissionPayables: string[]
  components: ComponentInput[]
}

const comp = (abbreviation: string, componentType: ComponentType, amount: string, sortOrder: number, extra: Partial<ComponentInput> = {}): ComponentInput => (
  { abbreviation, componentType, amount, sortOrder, ...extra }
)
const basicComp = (amount: string, extra: Partial<ComponentInput> = {}): ComponentInput => comp('B', 'earning', amount, 1, { isBasic: true, ...extra })
const makeInput = (overrides: Partial<MonthlyPayrollInput> = {}): MonthlyPayrollInput => {
  const basic = 'basic' in overrides ? (overrides.basic as string) : '300.000'
  return {
    currency: 'KWD', payrollYear: 2026, payrollMonth: 11, basic,
    confirmedAbsenceDates: [], unpaidLeaveDates: [], overtime: [], commissionPayables: [],
    components: [basicComp(basic)], ...overrides,
  }
}
const dateRange = (ym: string, start: number, count: number): string[] =>
  Array.from({ length: count }, (_, i) => ym + '-' + String(start + i).padStart(2, '0'))
const MAX_MONEY = '99999999999.999'

describe('calculateMonthlyPayroll', () => {
  it.each<[number, number, number]>([
    [2026, 2, 28], [2024, 2, 29], [2000, 2, 29], [2100, 2, 28], [2026, 11, 30], [2026, 1, 31],
  ])('uses Gregorian calendar days for %i-%i (%i)', (payrollYear, payrollMonth, calendarDays) => {
    expect(calculateMonthlyPayroll(makeInput({ payrollYear, payrollMonth }))).toEqual({
      calendarDays, paymentDays: calendarDays, absenceReduction: '0.000', unpaidReduction: '0.000',
      overtimePay: '0.000', grossPay: '300.000', totalDeductions: '0.000',
      totalEmployerContributions: '0.000', netPay: '300.000', components: [{ abbreviation: 'B', amount: '300.000' }],
    })
  })
  it.each<[string, string[], string[], number, string, string, string]>([
    ['one absence and one unpaid', ['2026-11-02'], ['2026-11-03'], 28, '10.000', '10.000', '280.000'],
    ['duplicate dates in category', ['2026-11-02', '2026-11-02'], ['2026-11-03', '2026-11-03'], 28, '10.000', '10.000', '280.000'],
    ['rest days inside unpaid leave', [], ['2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08'], 26, '0.000', '40.000', '260.000'],
  ])('prorates %s in Nov 2026', (_, confirmedAbsenceDates, unpaidLeaveDates, paymentDays, absenceReduction, unpaidReduction, netPay) => {
    expect(calculateMonthlyPayroll(makeInput({ confirmedAbsenceDates, unpaidLeaveDates }))).toMatchObject({
      calendarDays: 30, paymentDays, absenceReduction, unpaidReduction, grossPay: netPay, netPay,
    })
  })
  it('accepts Feb 29 and prorates over 29 days in leap Feb 2024', () => {
    expect(calculateMonthlyPayroll(makeInput({ payrollYear: 2024, payrollMonth: 2, confirmedAbsenceDates: ['2024-02-29'] }))).toMatchObject({
      calendarDays: 29, paymentDays: 28, absenceReduction: '10.345', unpaidReduction: '0.000', grossPay: '289.655', netPay: '289.655',
    })
  })
  it.each<[Currency, number[], string, string]>([
    ['KWD', [60], '1.250', '301.250'], ['KWD', [2, 2], '0.084', '300.084'],
    ['KWD', [4], '0.083', '300.083'], ['SAR', [2, 2], '0.080', '300.080'], ['SAR', [4], '0.080', '300.080'],
  ])('rounds %s overtime shifts %j separately at 1x rate', (currency, mins, overtimePay, grossPay) => {
    const overtime = mins.map((approvedMinutes, i) => ({ occurrenceId: 'ot-' + (i + 1), approvedMinutes }))
    expect(calculateMonthlyPayroll(makeInput({ currency, overtime }))).toMatchObject({ overtimePay, grossPay, netPay: grossPay })
  })
  it.each<[Currency, string, string, string]>([
    ['KWD', '15.000', '0.063', '15.063'], ['BHD', '15.000', '0.063', '15.063'], ['OMR', '15.000', '0.063', '15.063'],
    ['SAR', '15.000', '0.060', '15.060'], ['AED', '15.000', '0.060', '15.060'], ['QAR', '15.000', '0.060', '15.060'],
    ['KWD', '30.000', '0.125', '30.125'], ['BHD', '30.000', '0.125', '30.125'], ['OMR', '30.000', '0.125', '30.125'],
    ['SAR', '30.000', '0.130', '30.130'], ['AED', '30.000', '0.130', '30.130'], ['QAR', '30.000', '0.130', '30.130'],
  ])('applies half-up for %s on 1.000/16 and 1.000/8 overtime (basic %s)', (currency, basic, overtimePay, grossPay) => {
    expect(calculateMonthlyPayroll(makeInput({ currency, basic, overtime: [{ occurrenceId: 'ot-1', approvedMinutes: 60 }] }))).toMatchObject({ overtimePay, grossPay, netPay: grossPay })
  })
  it.each<[Currency, string, string, string]>([
    ['KWD', '0.001', '0.001', '0.000'], ['KWD', '0.003', '0.002', '0.001'], ['SAR', '0.010', '0.010', '0.000'],
  ])('caps combined reductions at basic by trimming unpaid (%s %s)', (currency, basic, absenceReduction, unpaidReduction) => {
    const res = calculateMonthlyPayroll(makeInput({ currency, basic, confirmedAbsenceDates: dateRange('2026-11', 1, 15), unpaidLeaveDates: dateRange('2026-11', 16, 15) }))
    expect(res).toMatchObject({ calendarDays: 30, paymentDays: 0, absenceReduction, unpaidReduction, grossPay: '0.000', netPay: '0.000' })
  })
  it.each<[Currency, string, string, string]>([
    ['KWD', 'B / 16', '0.063', '1.063'], ['SAR', 'B / 16', '0.060', '1.060'],
    ['KWD', 'B / 8', '0.125', '1.125'], ['SAR', 'B / 8', '0.130', '1.130'],
    ['KWD', '(B / 16) * 2', '0.125', '1.125'], ['SAR', '(B / 16) * 2', '0.130', '1.130'],
  ])('rounds %s formula %s with exact intermediates and half-up', (currency, formula, expected, grossPay) => {
    const components = [basicComp('1.000'), comp('F', 'earning', '0.000', 2, { formula })]
    expect(calculateMonthlyPayroll(makeInput({ currency, basic: '1.000', components }))).toMatchObject({
      grossPay, netPay: grossPay, components: [{ abbreviation: 'B', amount: '1.000' }, { abbreviation: 'F', amount: expected }],
    })
  })
  it('evaluates earning formulas in sortOrder with exact rational intermediates', () => {
    const components = [comp('C', 'earning', '0.000', 3, { formula: 'A * 2' }), basicComp('100.000'), comp('A', 'earning', '0.000', 2, { formula: '(B / 3) * 3' })]
    expect(calculateMonthlyPayroll(makeInput({ basic: '100.000', components }))).toMatchObject({
      grossPay: '400.000', netPay: '400.000',
      components: [{ abbreviation: 'B', amount: '100.000' }, { abbreviation: 'A', amount: '100.000' }, { abbreviation: 'C', amount: '200.000' }],
    })
  })
  it('applies full-month earnings, overtime, and commissions once before deduction formula uses gross', () => {
    const components = [basicComp('300.000'), comp('H', 'earning', '0.000', 2, { formula: 'B * 0.1' }), comp('D1', 'deduction', '0.000', 3, { formula: 'gross * 0.1' })]
    const res = calculateMonthlyPayroll(makeInput({
      confirmedAbsenceDates: ['2026-11-02'], unpaidLeaveDates: ['2026-11-03'],
      overtime: [{ occurrenceId: 'ot-1', approvedMinutes: 60 }], commissionPayables: ['18.750', '10.000'], components,
    }))
    expect(res).toMatchObject({ calendarDays: 30, paymentDays: 28, absenceReduction: '10.000', unpaidReduction: '10.000', overtimePay: '1.250', grossPay: '340.000', totalDeductions: '34.000', totalEmployerContributions: '0.000', netPay: '306.000' })
    expect(res.components).toEqual(expect.arrayContaining([{ abbreviation: 'B', amount: '300.000' }, { abbreviation: 'H', amount: '30.000' }, { abbreviation: 'D1', amount: '34.000' }]))
  })
  it('excludes doNotIncludeInTotal and employer-only contributions from employee net', () => {
    const components = [
      basicComp('300.000'), comp('EX_E', 'earning', '50.000', 2, { doNotIncludeInTotal: true }),
      comp('EX_D', 'deduction', '25.000', 3, { doNotIncludeInTotal: true }),
      comp('ER_C', 'deduction', '30.000', 4, { isPayableByEmployer: true }), comp('EE_D', 'deduction', '20.000', 5),
    ]
    expect(calculateMonthlyPayroll(makeInput({ components }))).toMatchObject({ grossPay: '300.000', totalDeductions: '20.000', totalEmployerContributions: '30.000', netPay: '280.000' })
  })
  it('accepts numeric(14,3) maximum and exact zero net', () => {
    expect(calculateMonthlyPayroll(makeInput({ basic: MAX_MONEY }))).toMatchObject({ grossPay: MAX_MONEY, netPay: MAX_MONEY, totalDeductions: '0.000' })
    expect(calculateMonthlyPayroll(makeInput({ components: [basicComp('300.000'), comp('D', 'deduction', '300.000', 2)] }))).toMatchObject({ grossPay: '300.000', totalDeductions: '300.000', netPay: '0.000' })
  })
  type PayrollErrorCode = 'INVALID_INPUT' | 'BASIC_INVALID' | 'MONEY_OVERFLOW' | 'NEGATIVE_NET'
  const expectPayrollError = (input: MonthlyPayrollInput, code: PayrollErrorCode): void => {
    expect(typeof calculateMonthlyPayroll).toBe('function')
    let caught: unknown
    try {
      calculateMonthlyPayroll(input)
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(Error)
    expect(caught).not.toBeInstanceOf(TypeError)
    expect(caught).not.toBeInstanceOf(ReferenceError)
    expect((caught as Error).name).toBe('PayrollCalculationError')
    expect((caught as { code?: unknown }).code).toBe(code)
  }
  it.each<[string, 'INVALID_INPUT', MonthlyPayrollInput]>([
    ['null input', 'INVALID_INPUT', null as unknown as MonthlyPayrollInput], ['undefined input', 'INVALID_INPUT', undefined as unknown as MonthlyPayrollInput],
    ['invalid currency', 'INVALID_INPUT', makeInput({ currency: 'USD' as unknown as Currency })], ['month 0', 'INVALID_INPUT', makeInput({ payrollMonth: 0 })],
    ['month 13', 'INVALID_INPUT', makeInput({ payrollMonth: 13 })], ['fractional month', 'INVALID_INPUT', makeInput({ payrollMonth: 1.5 })],
    ['year 0', 'INVALID_INPUT', makeInput({ payrollYear: 0 })], ['fractional year', 'INVALID_INPUT', makeInput({ payrollYear: 2026.5 })],
    ['negative basic', 'INVALID_INPUT', makeInput({ basic: '-1.000' })], ['non-numeric basic', 'INVALID_INPUT', makeInput({ basic: 'abc' })],
    ['scale > 3 basic', 'INVALID_INPUT', makeInput({ basic: '10.0001' })], ['null basic', 'INVALID_INPUT', makeInput({ basic: null as unknown as string })],
    ['non-leap Feb 29', 'INVALID_INPUT', makeInput({ payrollYear: 2026, payrollMonth: 2, confirmedAbsenceDates: ['2026-02-29'] })], ['out-of-month date', 'INVALID_INPUT', makeInput({ unpaidLeaveDates: ['2026-10-31'] })],
    ['malformed date', 'INVALID_INPUT', makeInput({ confirmedAbsenceDates: ['2026-13-01'] })], ['negative overtime', 'INVALID_INPUT', makeInput({ overtime: [{ occurrenceId: 'ot-1', approvedMinutes: -5 }] })],
    ['fractional overtime', 'INVALID_INPUT', makeInput({ overtime: [{ occurrenceId: 'ot-1', approvedMinutes: 1.5 }] })], ['negative commission', 'INVALID_INPUT', makeInput({ commissionPayables: ['-0.001'] })],
    ['malformed commission', 'INVALID_INPUT', makeInput({ commissionPayables: ['bad'] })], ['null components', 'INVALID_INPUT', makeInput({ components: null as unknown as ComponentInput[] })],
    ['negative component', 'INVALID_INPUT', makeInput({ components: [basicComp('300.000'), comp('X', 'earning', '-5.000', 2)] })], ['invalid componentType', 'INVALID_INPUT', makeInput({ components: [basicComp('300.000'), comp('X', 'bonus' as unknown as ComponentType, '5.000', 2)] })],
  ])('rejects %s with %s', (_, code, input) => {
    expectPayrollError(input, code)
  })
  it.each<[string, 'BASIC_INVALID', MonthlyPayrollInput]>([
    ['missing Basic', 'BASIC_INVALID', makeInput({ components: [] })], ['duplicate Basic', 'BASIC_INVALID', makeInput({ components: [basicComp('300.000'), basicComp('300.000', { abbreviation: 'B2', sortOrder: 2 })] })],
    ['Basic mismatch', 'BASIC_INVALID', makeInput({ basic: '300.000', components: [basicComp('299.000')] })], ['Basic excluded', 'BASIC_INVALID', makeInput({ components: [basicComp('300.000', { doNotIncludeInTotal: true })] })],
    ['Basic employer-payable', 'BASIC_INVALID', makeInput({ components: [basicComp('300.000', { isPayableByEmployer: true })] })], ['Basic as deduction', 'BASIC_INVALID', makeInput({ components: [basicComp('300.000', { componentType: 'deduction' })] })],
  ])('rejects %s with %s', (_, code, input) => {
    expectPayrollError(input, code)
  })
  it.each<[string, 'MONEY_OVERFLOW', MonthlyPayrollInput]>([
    ['basic overflow', 'MONEY_OVERFLOW', makeInput({ basic: '100000000000.000' })], ['commission overflow', 'MONEY_OVERFLOW', makeInput({ basic: MAX_MONEY, commissionPayables: ['0.001'] })],
    ['earning overflow', 'MONEY_OVERFLOW', makeInput({ basic: MAX_MONEY, components: [basicComp(MAX_MONEY), comp('E', 'earning', '0.001', 2)] })], ['overtime overflow', 'MONEY_OVERFLOW', makeInput({ basic: MAX_MONEY, overtime: [{ occurrenceId: 'ot-1', approvedMinutes: 1 }] })],
  ])('rejects %s with %s', (_, code, input) => {
    expectPayrollError(input, code)
  })
  it.each<[string, 'NEGATIVE_NET', MonthlyPayrollInput]>([
    ['negative net direct', 'NEGATIVE_NET', makeInput({ components: [basicComp('300.000'), comp('D', 'deduction', '300.001', 2)] })], ['negative net after proration', 'NEGATIVE_NET', makeInput({ confirmedAbsenceDates: ['2026-11-02'], components: [basicComp('300.000'), comp('D', 'deduction', '295.000', 2)] })],
  ])('rejects %s with %s', (_, code, input) => {
    expectPayrollError(input, code)
  })
})
