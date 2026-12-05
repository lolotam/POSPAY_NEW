/**
 * Money correctness of the GCC customs vehicle import calculator.
 *
 * Source amounts use the CIF currency's ISO 4217 decimals (0 for JPY/KRW,
 * 2 for USD/SAR, 3 for KWD/JOD), and local/converted amounts use the company
 * currency's decimals (3 for KWD/BHD/OMR, 2 for SAR/AED/QAR), with half-up
 * rounding once per computed line.
 */

import {
  calculateImportTax,
  formatTaxSummary,
  ImportTaxValidationError,
  type ImportTaxInput,
} from '../import-tax-calculator'
import { DEFAULT_CUSTOMS_DUTY_RATE } from '../tax-rates'

describe('calculateImportTax GCC customs correctness', () => {
  it('defaults customs duty rate to 5.00%', () => {
    expect(DEFAULT_CUSTOMS_DUTY_RATE).toBe('5.00')
  })

  it.each([
    {
      label: 'USD to KWD default 5% rate with freight, insurance and additional costs',
      input: {
        fobValue: '10000.00',
        freightCost: '200.00',
        insuranceCost: '50.00',
        cifCurrency: 'USD',
        exchangeRate: '0.307',
        additionalCosts: '150.000',
        currency: 'KWD',
      } satisfies ImportTaxInput,
      expected: {
        cifValueOriginal: '10250.00',
        cifValueLocal: '3146.750',
        customsDutyRate: '5.00',
        customsDuty: '157.338',
        totalTaxes: '157.338',
        additionalCosts: '150.000',
        totalLandedCost: '3454.088',
      },
    },
    {
      label: 'USD to KWD custom rate 12.50% with numeric inputs',
      input: {
        fobValue: 8000,
        freightCost: 400,
        insuranceCost: 100,
        cifCurrency: 'USD',
        exchangeRate: 0.31,
        customsDutyRate: 12.5,
        additionalCosts: 75.5,
        currency: 'KWD',
      } satisfies ImportTaxInput,
      expected: {
        cifValueOriginal: '8500.00',
        cifValueLocal: '2635.000',
        customsDutyRate: '12.50',
        customsDuty: '329.375',
        totalTaxes: '329.375',
        additionalCosts: '75.500',
        totalLandedCost: '3039.875',
      },
    },
    {
      label: 'USD to KWD 0% duty rate',
      input: {
        fobValue: '5000.00',
        cifCurrency: 'USD',
        exchangeRate: '0.300',
        customsDutyRate: '0',
        additionalCosts: '100.000',
        currency: 'KWD',
      } satisfies ImportTaxInput,
      expected: {
        cifValueOriginal: '5000.00',
        cifValueLocal: '1500.000',
        customsDutyRate: '0.00',
        customsDuty: '0.000',
        totalTaxes: '0.000',
        additionalCosts: '100.000',
        totalLandedCost: '1600.000',
      },
    },
    {
      label: 'KWD when CIF currency equals company currency (exchange rate 1)',
      input: {
        fobValue: '4500.125',
        freightCost: '120.500',
        insuranceCost: '29.375',
        cifCurrency: 'KWD',
        exchangeRate: 1,
        customsDutyRate: '5.00',
        additionalCosts: '50.000',
        currency: 'KWD',
      } satisfies ImportTaxInput,
      expected: {
        cifValueOriginal: '4650.000',
        cifValueLocal: '4650.000',
        customsDutyRate: '5.00',
        customsDuty: '232.500',
        totalTaxes: '232.500',
        additionalCosts: '50.000',
        totalLandedCost: '4932.500',
      },
    },
    {
      label: 'USD to SAR default 5% rate',
      input: {
        fobValue: '10000.00',
        freightCost: '250.50',
        insuranceCost: '49.50',
        cifCurrency: 'USD',
        exchangeRate: '3.75',
        additionalCosts: '500.00',
        currency: 'SAR',
      } satisfies ImportTaxInput,
      expected: {
        cifValueOriginal: '10300.00',
        cifValueLocal: '38625.00',
        customsDutyRate: '5.00',
        customsDuty: '1931.25',
        totalTaxes: '1931.25',
        additionalCosts: '500.00',
        totalLandedCost: '41056.25',
      },
    },
    {
      label: 'SAR custom rate 15.00% with rate 1 when CIF currency equals company currency',
      input: {
        fobValue: '20000.00',
        freightCost: '0',
        insuranceCost: '0',
        cifCurrency: 'SAR',
        exchangeRate: '1',
        customsDutyRate: '15',
        additionalCosts: '250.25',
        currency: 'SAR',
      } satisfies ImportTaxInput,
      expected: {
        cifValueOriginal: '20000.00',
        cifValueLocal: '20000.00',
        customsDutyRate: '15.00',
        customsDuty: '3000.00',
        totalTaxes: '3000.00',
        additionalCosts: '250.25',
        totalLandedCost: '23250.25',
      },
    },
    {
      label: 'USD to SAR 0% duty rate',
      input: {
        fobValue: '12000.00',
        cifCurrency: 'USD',
        exchangeRate: '3.75',
        customsDutyRate: 0,
        currency: 'SAR',
      } satisfies ImportTaxInput,
      expected: {
        cifValueOriginal: '12000.00',
        cifValueLocal: '45000.00',
        customsDutyRate: '0.00',
        customsDuty: '0.00',
        totalTaxes: '0.00',
        additionalCosts: '0.00',
        totalLandedCost: '45000.00',
      },
    },
    {
      label: 'JPY (0 decimals) to KWD (3 decimals)',
      input: {
        fobValue: '1500000',
        freightCost: '120000',
        insuranceCost: '30000',
        cifCurrency: 'JPY',
        exchangeRate: '0.002050',
        customsDutyRate: '5.00',
        additionalCosts: '100.000',
        currency: 'KWD',
      } satisfies ImportTaxInput,
      expected: {
        cifValueOriginal: '1650000',
        cifValueLocal: '3382.500',
        customsDutyRate: '5.00',
        customsDuty: '169.125',
        totalTaxes: '169.125',
        additionalCosts: '100.000',
        totalLandedCost: '3651.625',
      },
    },
    {
      label: 'JOD (3 decimals) to SAR (2 decimals)',
      input: {
        fobValue: '1000.125',
        freightCost: '50.250',
        insuranceCost: '10.125',
        cifCurrency: 'JOD',
        exchangeRate: '5.290000',
        customsDutyRate: '5.00',
        additionalCosts: '100.00',
        currency: 'SAR',
      } satisfies ImportTaxInput,
      expected: {
        cifValueOriginal: '1060.500',
        // 1060.500 * 5.29 = 5610.045 -> 5610.05 SAR
        cifValueLocal: '5610.05',
        customsDutyRate: '5.00',
        // 5610.05 * 5% = 280.5025 -> 280.50 SAR
        customsDuty: '280.50',
        totalTaxes: '280.50',
        additionalCosts: '100.00',
        totalLandedCost: '5990.55',
      },
    },
  ])('$label', ({ input, expected }) => {
    const breakdown = calculateImportTax(input)

    expect(breakdown.cifValueOriginal).toBe(expected.cifValueOriginal)
    expect(breakdown.cifValueLocal).toBe(expected.cifValueLocal)
    expect(breakdown.customsDutyRate).toBe(expected.customsDutyRate)
    expect(breakdown.customsDuty).toBe(expected.customsDuty)
    expect(breakdown.totalTaxes).toBe(expected.totalTaxes)
    expect(breakdown.additionalCosts).toBe(expected.additionalCosts)
    expect(breakdown.totalLandedCost).toBe(expected.totalLandedCost)
  })

  it.each([
    {
      label: 'KWD .0005 boundary on CIF local conversion (1.00 USD x 1.0005 -> 1.001 KWD)',
      input: { fobValue: '1.00', cifCurrency: 'USD', exchangeRate: '1.0005', currency: 'KWD' },
      expectedCifLocal: '1.001',
      expectedDuty: '0.050',
    },
    {
      label: 'KWD .0005 boundary on customs duty (100.010 x 5% = 5.0005 -> 5.001)',
      input: {
        fobValue: '100.010',
        cifCurrency: 'KWD',
        exchangeRate: '1',
        customsDutyRate: '5.00',
        currency: 'KWD',
      },
      expectedCifLocal: '100.010',
      expectedDuty: '5.001',
    },
    {
      label: 'SAR .005 boundary on CIF local conversion (10.00 USD x 3.7505 -> 37.51 SAR)',
      input: { fobValue: '10.00', cifCurrency: 'USD', exchangeRate: '3.7505', currency: 'SAR' },
      expectedCifLocal: '37.51',
      expectedDuty: '1.88',
    },
    {
      label: 'SAR .005 boundary on customs duty (100.10 x 5% = 5.005 -> 5.01)',
      input: {
        fobValue: '100.10',
        cifCurrency: 'SAR',
        exchangeRate: '1',
        customsDutyRate: '5.00',
        currency: 'SAR',
      },
      expectedCifLocal: '100.10',
      expectedDuty: '5.01',
    },
  ])('rounds half-up once per line: $label', ({ input, expectedCifLocal, expectedDuty }) => {
    const breakdown = calculateImportTax(input)
    expect(breakdown.cifValueLocal).toBe(expectedCifLocal)
    expect(breakdown.customsDuty).toBe(expectedDuty)
  })

  it.each([
    {
      label: 'missing cifCurrency',
      input: { fobValue: '1000', cifCurrency: '', exchangeRate: '1', currency: 'KWD' },
    },
    {
      label: 'unsupported cifCurrency code (ZZZ)',
      input: { fobValue: '1000', cifCurrency: 'ZZZ', exchangeRate: '0.307', currency: 'KWD' },
    },
    {
      label: 'JPY FOB with decimal (.55)',
      input: { fobValue: '1500000.55', cifCurrency: 'JPY', exchangeRate: '0.002', currency: 'KWD' },
    },
    {
      label: 'JPY FOB with .00 decimals',
      input: { fobValue: '1500000.00', cifCurrency: 'JPY', exchangeRate: '0.002', currency: 'KWD' },
    },
    {
      label: 'KRW freight with decimal',
      input: {
        fobValue: '15000000',
        freightCost: '50000.5',
        cifCurrency: 'KRW',
        exchangeRate: '0.00023',
        currency: 'KWD',
      },
    },
    {
      label: 'JOD FOB with 4 decimals',
      input: { fobValue: '100.1234', cifCurrency: 'JOD', exchangeRate: '0.433', currency: 'KWD' },
    },
    {
      label: 'duty rate below 0 (number)',
      input: {
        fobValue: '1000',
        cifCurrency: 'KWD',
        exchangeRate: '1',
        customsDutyRate: -0.01,
        currency: 'KWD',
      },
    },
    {
      label: 'duty rate below 0 (string)',
      input: {
        fobValue: '1000',
        cifCurrency: 'SAR',
        exchangeRate: '1',
        customsDutyRate: '-5',
        currency: 'SAR',
      },
    },
    {
      label: 'duty rate above 100',
      input: {
        fobValue: '1000',
        cifCurrency: 'KWD',
        exchangeRate: '1',
        customsDutyRate: '100.01',
        currency: 'KWD',
      },
    },
    {
      label: 'duty rate with more than 2 decimals',
      input: {
        fobValue: '1000',
        cifCurrency: 'KWD',
        exchangeRate: '1',
        customsDutyRate: '5.123',
        currency: 'KWD',
      },
    },
    {
      label: 'negative FOB value',
      input: { fobValue: '-1.000', cifCurrency: 'KWD', exchangeRate: '1', currency: 'KWD' },
    },
    {
      label: 'negative zero (-0) FOB value',
      input: { fobValue: '-0', cifCurrency: 'USD', exchangeRate: '0.307', currency: 'KWD' },
    },
    {
      label: 'trailing decimal dot (100.) FOB value',
      input: { fobValue: '100.', cifCurrency: 'USD', exchangeRate: '0.307', currency: 'KWD' },
    },
    {
      label: 'negative freight cost',
      input: {
        fobValue: '1000',
        freightCost: -10,
        cifCurrency: 'KWD',
        exchangeRate: '1',
        currency: 'KWD',
      },
    },
    {
      label: 'negative insurance cost',
      input: {
        fobValue: '1000',
        insuranceCost: '-0.01',
        cifCurrency: 'SAR',
        exchangeRate: '1',
        currency: 'SAR',
      },
    },
    {
      label: 'negative additional costs',
      input: {
        fobValue: '1000',
        additionalCosts: -5,
        cifCurrency: 'SAR',
        exchangeRate: '1',
        currency: 'SAR',
      },
    },
    {
      label: 'zero exchange rate',
      input: { fobValue: '1000', cifCurrency: 'USD', exchangeRate: 0, currency: 'KWD' },
    },
    {
      label: 'negative exchange rate',
      input: { fobValue: '1000', cifCurrency: 'USD', exchangeRate: '-0.300', currency: 'KWD' },
    },
    {
      label: 'FOB with 4 decimals in KWD',
      input: { fobValue: '100.1234', cifCurrency: 'KWD', exchangeRate: '1', currency: 'KWD' },
    },
    {
      label: 'freight with 4 decimals in KWD',
      input: {
        fobValue: '100',
        freightCost: '1.0001',
        cifCurrency: 'KWD',
        exchangeRate: '1',
        currency: 'KWD',
      },
    },
    {
      label: 'insurance with 3 decimals in SAR',
      input: {
        fobValue: '100',
        insuranceCost: '10.123',
        cifCurrency: 'SAR',
        exchangeRate: '1',
        currency: 'SAR',
      },
    },
    {
      label: 'additional costs with 3 decimals in SAR',
      input: {
        fobValue: '100',
        additionalCosts: '5.005',
        cifCurrency: 'SAR',
        exchangeRate: '1',
        currency: 'SAR',
      },
    },
    {
      label: 'exchange rate with more than 6 decimals (1.0000004)',
      input: {
        fobValue: '10000.00',
        cifCurrency: 'USD',
        exchangeRate: '1.0000004',
        currency: 'KWD',
      },
    },
    {
      label: 'exchange rate exceeding numeric(12,6) whole digits (1000000)',
      input: {
        fobValue: '100.00',
        cifCurrency: 'USD',
        exchangeRate: '1000000',
        currency: 'KWD',
      },
    },
    {
      label: 'same-currency import with exchange rate != 1',
      input: { fobValue: '1000.000', cifCurrency: 'KWD', exchangeRate: '0.307', currency: 'KWD' },
    },
    {
      label: 'USD source FOB with 3 decimals in a KWD company',
      input: { fobValue: '100.125', cifCurrency: 'USD', exchangeRate: '0.307', currency: 'KWD' },
    },
    {
      label: 'SAR additional costs with 3 decimals when KWD source has 3 decimals',
      input: {
        fobValue: '100.125',
        cifCurrency: 'KWD',
        exchangeRate: '12.25',
        additionalCosts: '50.125',
        currency: 'SAR',
      },
    },
    {
      label: 'unbounded exponential string (1e999999999) without RangeError',
      input: { fobValue: '1e999999999', cifCurrency: 'KWD', exchangeRate: '1', currency: 'KWD' },
    },
    {
      label: 'inexact 16-significant-digit JS number',
      input: {
        fobValue: 9999999999999.998,
        cifCurrency: 'KWD',
        exchangeRate: '1',
        currency: 'KWD',
      },
    },
  ])('refuses $label with ImportTaxValidationError', ({ input }) => {
    expect(() => calculateImportTax(input)).toThrow(ImportTaxValidationError)
  })

  it('handles source currency with different decimals from company currency', () => {
    const usdToKwd = calculateImportTax({
      fobValue: '100.12',
      freightCost: '10.03',
      insuranceCost: '5.05',
      cifCurrency: 'USD',
      exchangeRate: '0.307',
      additionalCosts: '25.125',
      currency: 'KWD',
    })
    expect(usdToKwd.cifValueOriginal).toBe('115.20')
    // 115.20 * 0.307 = 35.3664 -> 35.366 KWD
    expect(usdToKwd.cifValueLocal).toBe('35.366')
    // 35.366 * 5% = 1.7683 -> 1.768 KWD
    expect(usdToKwd.customsDuty).toBe('1.768')
    expect(usdToKwd.totalLandedCost).toBe('62.259')

    const kwdToSar = calculateImportTax({
      fobValue: '100.125',
      cifCurrency: 'KWD',
      exchangeRate: '12.25',
      additionalCosts: '50.12',
      currency: 'SAR',
    })
    expect(kwdToSar.cifValueOriginal).toBe('100.125')
    // 100.125 * 12.25 = 1226.53125 -> 1226.53 SAR
    expect(kwdToSar.cifValueLocal).toBe('1226.53')
    // 1226.53 * 5% = 61.3265 -> 61.33 SAR
    expect(kwdToSar.customsDuty).toBe('61.33')
    expect(kwdToSar.totalLandedCost).toBe('1337.98')
  })

  it('formats summary in the company currency independent of host locale', () => {
    const breakdown = calculateImportTax({
      fobValue: '10000.00',
      freightCost: '200.00',
      insuranceCost: '50.00',
      cifCurrency: 'USD',
      exchangeRate: '0.307',
      additionalCosts: '150.000',
      currency: 'KWD',
    })

    const originalToLocaleString = Number.prototype.toLocaleString
    const spy = jest
      .spyOn(Number.prototype, 'toLocaleString')
      .mockImplementation(function (
        this: number,
        locales?: Intl.LocalesArgument,
        options?: Intl.NumberFormatOptions,
      ) {
        return originalToLocaleString.call(this, locales ?? 'de-DE', options)
      })

    try {
      const summary = formatTaxSummary(breakdown)
      expect(summary).toContain('CIF Value (KWD): KWD 3,146.750')
      expect(summary).toContain('Customs Duty (5.00%): KWD 157.338')
      expect(summary).toContain('Additional Costs: KWD 150.000')
      expect(summary).toContain('Total Taxes: KWD 157.338')
      expect(summary).toContain('Total Landed Cost: KWD 3,454.088')
    } finally {
      spy.mockRestore()
    }
  })
})
