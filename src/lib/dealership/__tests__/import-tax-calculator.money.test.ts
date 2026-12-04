/**
 * Money correctness of the vehicle import cost sheet (PR 5, money-3dp).
 *
 * A vehicle import cost sheet mixes two currencies on purpose: the purchase
 * currency on the source side and LKR on the tax side (owner decision 1.2). The
 * calculator therefore rounds every computed amount at the platform billing
 * currency's two decimals (LKR) and never at a tenant currency's three (KWD),
 * and every total is the exact sum of the amounts it is built from (FR-010,
 * FR-014, FR-019, SC-003).
 *
 * The expected numbers below are reasoned from the formulas in
 * `src/lib/dealership/import-tax-calculator.ts` and the rates in
 * `src/lib/dealership/tax-rates.ts`; they are literals, never the calculator's
 * own output.
 */

import { calculateImportTax, formatTaxSummary, type ImportTaxInput } from '../import-tax-calculator'
import { DEFAULT_CURRENCY_CODE } from '@/lib/money'

/**
 * A petrol car bought in USD. The exchange rate carries five decimals, so the
 * LKR side of the sheet really does have to round: 10,300 x 300.15555 =
 * 3,091,602.165, which is 3,091,602.17 at LKR's two decimals.
 */
const MAIN_IMPORT: ImportTaxInput = {
  fobValue: 10000,
  freightCost: 200,
  insuranceCost: 100,
  exchangeRate: 300.15555,
  engineCapacityCc: 1500,
  fuelType: 'petrol',
  vehicleType: 'car',
  condition: 'new',
  yearOfManufacture: 2026,
}

describe('calculateImportTax money correctness', () => {
  it('a usd import keeps the source amounts in usd and computes the taxes in lkr', () => {
    const breakdown = calculateImportTax(MAIN_IMPORT)

    // The four source amounts stay in the purchase currency: they are neither
    // converted nor relabelled.
    expect(breakdown.fobValue).toBe(10000)
    expect(breakdown.freightCost).toBe(200)
    expect(breakdown.insuranceCost).toBe(100)
    expect(breakdown.exchangeRate).toBe(300.15555)

    // CIF in the purchase currency is the plain sum of the three source amounts.
    expect(breakdown.cifValueOriginal).toBe(10300)

    // CIF in LKR is that sum at the exchange rate, rounded at LKR's two decimals:
    // 10,300 x 300.15555 = 3,091,602.165 -> 3,091,602.17.
    // A tenant currency of three decimals (KWD) would have kept 3,091,602.165:
    // the import sheet is LKR whatever the tenant currency is.
    expect(breakdown.cifValueLkr).toBe(3091602.17)

    // The computed amounts are LKR amounts: the duty is 20 % of the LKR CIF,
    // not of the 10,300 USD CIF.
    expect(breakdown.customsImportDutyRate).toBe(20)
    expect(breakdown.customsImportDuty).toBe(618320.43)
  })

  it('the total taxes are the sum of the seven components and the landed cost adds the cif in lkr', () => {
    const breakdown = calculateImportTax(MAIN_IMPORT)

    // 618,320.43 + 309,160.22 + 4,019,082.82 + 309,160.22 + 231,870.16
    //   + 23,187.02 + 1,604,077.79 = 7,114,858.66
    expect(breakdown.totalTaxes).toBe(7114858.66)

    // 3,091,602.17 + 7,114,858.66 = 10,206,460.83
    expect(breakdown.totalLandedCost).toBe(10206460.83)
  })

  it('the vat base is the cif with its markup plus every tax that precedes vat', () => {
    const breakdown = calculateImportTax(MAIN_IMPORT)

    expect(breakdown.vatRate).toBe(18)

    // 3,091,602.17 x 110 % = 3,400,762.387 -> 3,400,762.39, then every tax that
    // precedes VAT: 3,400,762.39 + 618,320.43 + 309,160.22 + 4,019,082.82
    //   + 309,160.22 + 231,870.16 + 23,187.02 = 8,911,543.26
    expect(breakdown.vatBase).toBe(8911543.26)

    // 8,911,543.26 x 18 % = 1,604,077.7868 -> 1,604,077.79
    expect(breakdown.vatAmount).toBe(1604077.79)
  })

  it('each tax component is charged on its own base', () => {
    const breakdown = calculateImportTax(MAIN_IMPORT)

    // Customs Import Duty: 20 % of the CIF in LKR.
    expect(breakdown.customsImportDutyRate).toBe(20)
    expect(breakdown.customsImportDuty).toBe(618320.43)

    // Surcharge: 50 % of the Customs Import Duty.
    expect(breakdown.surchargeRate).toBe(50)
    expect(breakdown.surcharge).toBe(309160.22)

    // Ports Authority Levy: 7.5 % of the CIF in LKR.
    expect(breakdown.palRate).toBe(7.5)
    expect(breakdown.palCharge).toBe(231870.16)

    // CESS: 2.5 % of the duty plus the surcharge, not of the CIF.
    expect(breakdown.cessRate).toBe(2.5)
    expect(breakdown.cessFee).toBe(23187.02)
  })

  it.each([
    {
      label: 'a cheap vehicle',
      input: {
        ...MAIN_IMPORT,
        fobValue: 1000,
        freightCost: 100,
        insuranceCost: 50,
        exchangeRate: 2000.15555,
      },
      expectedCifValueLkr: 2300178.88,
      expectedLuxuryTaxRate: 0,
      expectedLuxuryTax: 0,
    },
    {
      label: 'an expensive vehicle',
      input: {
        ...MAIN_IMPORT,
        fobValue: 12000,
        freightCost: 300,
        insuranceCost: 0,
        exchangeRate: 2100.15555,
      },
      expectedCifValueLkr: 25831913.27,
      expectedLuxuryTaxRate: 25,
      expectedLuxuryTax: 6457978.32,
    },
  ])(
    'the luxury tax uses the bracket of the cif in lkr for $label',
    ({ input, expectedCifValueLkr, expectedLuxuryTaxRate, expectedLuxuryTax }) => {
      const breakdown = calculateImportTax(input)

      expect(breakdown.cifValueLkr).toBe(expectedCifValueLkr)
      expect(breakdown.luxuryTaxRate).toBe(expectedLuxuryTaxRate)
      expect(breakdown.luxuryTax).toBe(expectedLuxuryTax)
    },
  )

  it('a third decimal in the purchase currency is kept on the source side and rounded on the lkr side', () => {
    const breakdown = calculateImportTax({
      ...MAIN_IMPORT,
      insuranceCost: 100.005,
      exchangeRate: 305.15555,
    })

    // The source side keeps the third decimal: 10,000 + 200 + 100.005.
    expect(breakdown.insuranceCost).toBe(100.005)
    expect(breakdown.cifValueOriginal).toBe(10300.005)

    // The LKR side is rounded at LKR's two decimals: 10,300.01 x 305.15555
    // = 3,143,105.2165555 -> 3,143,105.22.
    expect(breakdown.cifValueLkr).toBe(3143105.22)
  })

  it('every computed amount is a finite two decimal lkr amount', () => {
    const breakdown = calculateImportTax(MAIN_IMPORT)

    const computedMoney = {
      cifValueLkr: breakdown.cifValueLkr,
      customsImportDuty: breakdown.customsImportDuty,
      surcharge: breakdown.surcharge,
      exciseDuty: breakdown.exciseDuty,
      luxuryTax: breakdown.luxuryTax,
      vatAmount: breakdown.vatAmount,
      palCharge: breakdown.palCharge,
      cessFee: breakdown.cessFee,
      totalTaxes: breakdown.totalTaxes,
      totalLandedCost: breakdown.totalLandedCost,
    }

    expect(
      Object.entries(computedMoney).map(([field, value]) => [
        field,
        Number.isFinite(value) && Number(value.toFixed(2)) === value,
      ]),
    ).toEqual(Object.keys(computedMoney).map((field) => [field, true]))
  })

  it('labels the sheet in the billing currency and never in the tenant currency', () => {
    const breakdown = calculateImportTax(MAIN_IMPORT)
    const summary = formatTaxSummary(breakdown)

    // The tenant currency of the product is KWD, and the import sheet is not a KWD
    // document: no amount of it is ever labelled with the tenant currency.
    expect(summary).not.toContain(DEFAULT_CURRENCY_CODE)

    // Every computed amount of the sheet is an LKR amount formatted in en-US,
    // independent of the host locale.
    expect(summary).toContain('CIF Value: LKR 3,091,602.17')
    expect(summary).toContain('Total Taxes: LKR 7,114,858.66')
    expect(summary).toContain('Total Landed Cost: LKR 10,206,460.83')

    // ... and the source amounts keep the purchase currency: they are neither
    // converted nor relabelled.
    expect(summary).toContain('Insurance: 100)')
  })

  it('produces the same en-US summary even when the host default locale differs', () => {
    const breakdown = calculateImportTax(MAIN_IMPORT)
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
      expect(summary).toContain('CIF Value: LKR 3,091,602.17')
      expect(summary).toContain('Total Taxes: LKR 7,114,858.66')
      expect(summary).toContain('Total Landed Cost: LKR 10,206,460.83')
    } finally {
      spy.mockRestore()
    }
  })
})
