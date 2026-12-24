import {
  addDeliveryChargeToTotal,
  calculateDeliveryCharge,
  calculateEligibleMerchandise,
  calculateGovernedDelivery,
  calculateLineTotal,
  calculateManualDelivery,
  classifyDeliveryFee,
  DeliveryCalculationError,
  deliveryFeesMatch,
  normalizeDeliveryAmount,
} from '../delivery/calc'

interface CurrencyCase {
  currency: string
  decimals: 2 | 3
  minor: string
  zero: string
  base: string
  storedBase: string
  minimum: string
  belowMinimum: string
  shortfall: string
  free: string
  belowFree: string
  aboveFree: string
}

const CURRENCY_CASES: readonly CurrencyCase[] = [
  {
    currency: 'KWD', decimals: 3, minor: '0.001', zero: '0.000',
    base: '0.750', storedBase: '0.750', minimum: '3.000', belowMinimum: '2.999',
    shortfall: '0.001', free: '10.000', belowFree: '9.999', aboveFree: '10.001',
  },
  {
    currency: 'BHD', decimals: 3, minor: '0.001', zero: '0.000',
    base: '0.750', storedBase: '0.750', minimum: '3.000', belowMinimum: '2.999',
    shortfall: '0.001', free: '10.000', belowFree: '9.999', aboveFree: '10.001',
  },
  {
    currency: 'OMR', decimals: 3, minor: '0.001', zero: '0.000',
    base: '0.750', storedBase: '0.750', minimum: '3.000', belowMinimum: '2.999',
    shortfall: '0.001', free: '10.000', belowFree: '9.999', aboveFree: '10.001',
  },
  {
    currency: 'SAR', decimals: 2, minor: '0.01', zero: '0.00',
    base: '0.75', storedBase: '0.750', minimum: '3.00', belowMinimum: '2.99',
    shortfall: '0.01', free: '10.00', belowFree: '9.99', aboveFree: '10.01',
  },
  {
    currency: 'AED', decimals: 2, minor: '0.01', zero: '0.00',
    base: '0.75', storedBase: '0.750', minimum: '3.00', belowMinimum: '2.99',
    shortfall: '0.01', free: '10.00', belowFree: '9.99', aboveFree: '10.01',
  },
  {
    currency: 'QAR', decimals: 2, minor: '0.01', zero: '0.00',
    base: '0.75', storedBase: '0.750', minimum: '3.00', belowMinimum: '2.99',
    shortfall: '0.01', free: '10.00', belowFree: '9.99', aboveFree: '10.01',
  },
]

const LIMIT_CASES = CURRENCY_CASES.map((item) => ({
  ...item,
  atMinimum: item.minimum,
  dueAtMinimum: item.decimals === 3 ? '3.750' : '3.75',
  dueBelowMinimum: item.decimals === 3 ? '3.749' : '3.74',
  dueBelowFree: item.decimals === 3 ? '10.749' : '10.74',
  discountedEligible: item.decimals === 3 ? '9.500' : '9.50',
  discountedDue: item.decimals === 3 ? '10.250' : '10.25',
  shortfallDue: item.decimals === 3 ? '3.000' : '3.00',
}))

describe('US4 exact delivery calculations', () => {
  describe('minimum, free-threshold and charge boundaries across six GCC currencies', () => {
    it.each(CURRENCY_CASES)('reports an exact shortfall below the %s minimum', (item) => {
      const result = calculateGovernedDelivery({
        currency: item.currency,
        eligibleAmount: item.belowMinimum,
        baseFee: item.storedBase,
        minimumOrder: item.minimum,
        freeDeliveryFrom: item.free,
      })
      expect(result).toMatchObject({
        currency: item.currency,
        eligibleAmount: item.belowMinimum,
        minimum: item.minimum,
        shortfall: item.shortfall,
        baseFee: item.base,
        freeDeliveryFrom: item.free,
        minimumMet: false,
        freeDeliveryQualified: false,
        qualification: 'base_fee',
        ordinaryFee: item.base,
        deliveryFee: item.base,
        amountDue: LIMIT_CASES.find((row) => row.currency === item.currency)!.dueBelowMinimum,
        feeState: 'confirmed_positive',
        minimumRefusalCode: 'DELIVERY_MINIMUM_NOT_MET',
      })
    })

    it.each(CURRENCY_CASES)('treats the %s minimum inclusively', (item) => {
      const limit = LIMIT_CASES.find((row) => row.currency === item.currency)!
      const result = calculateGovernedDelivery({
        currency: item.currency,
        eligibleAmount: limit.atMinimum,
        baseFee: item.storedBase,
        minimumOrder: item.minimum,
        freeDeliveryFrom: item.free,
      })
      expect(result).toMatchObject({
        minimumMet: true,
        shortfall: null,
        ordinaryFee: item.base,
        deliveryFee: item.base,
        amountDue: limit.dueAtMinimum,
        minimumRefusalCode: null,
      })
    })

    it.each(CURRENCY_CASES)('charges the base fee one minor unit below the %s free threshold', (item) => {
      const limit = LIMIT_CASES.find((row) => row.currency === item.currency)!
      const result = calculateGovernedDelivery({
        currency: item.currency,
        eligibleAmount: item.belowFree,
        baseFee: item.storedBase,
        minimumOrder: item.minimum,
        freeDeliveryFrom: item.free,
      })
      expect(result).toMatchObject({
        minimumMet: true,
        freeDeliveryQualified: false,
        ordinaryFee: item.base,
        deliveryFee: item.base,
        amountDue: limit.dueBelowFree,
        feeState: 'confirmed_positive',
      })
    })

    it.each(CURRENCY_CASES)('treats the %s free threshold inclusively', (item) => {
      const result = calculateGovernedDelivery({
        currency: item.currency,
        eligibleAmount: item.free,
        baseFee: item.storedBase,
        minimumOrder: item.minimum,
        freeDeliveryFrom: item.free,
      })
      expect(result).toMatchObject({
        freeDeliveryQualified: true,
        qualification: 'free_delivery',
        ordinaryFee: item.zero,
        deliveryFee: item.zero,
        amountDue: item.free,
        feeState: 'confirmed_zero',
      })
    })

    it.each(CURRENCY_CASES)('keeps the %s free delivery above the threshold', (item) => {
      const result = calculateGovernedDelivery({
        currency: item.currency,
        eligibleAmount: item.aboveFree,
        baseFee: item.storedBase,
        minimumOrder: item.minimum,
        freeDeliveryFrom: item.free,
      })
      expect(result).toMatchObject({
        freeDeliveryQualified: true,
        ordinaryFee: item.zero,
        deliveryFee: item.zero,
        amountDue: item.aboveFree,
        feeState: 'confirmed_zero',
      })
    })

    it.each(CURRENCY_CASES)('imposes no missing %s threshold rule', (item) => {
      const result = calculateGovernedDelivery({
        currency: item.currency,
        eligibleAmount: item.zero,
        baseFee: item.storedBase,
      })
      expect(result).toMatchObject({
        minimum: null,
        shortfall: null,
        freeDeliveryFrom: null,
        minimumMet: true,
        freeDeliveryQualified: false,
        qualification: 'base_fee',
        ordinaryFee: item.base,
        deliveryFee: item.base,
        amountDue: item.base,
        minimumRefusalCode: null,
      })
    })

    it.each(CURRENCY_CASES)('applies only the configured %s free threshold without a minimum', (item) => {
      const result = calculateGovernedDelivery({
        currency: item.currency,
        eligibleAmount: item.free,
        baseFee: item.storedBase,
        minimumOrder: null,
        freeDeliveryFrom: item.free,
      })
      expect(result).toMatchObject({
        minimum: null,
        minimumMet: true,
        freeDeliveryQualified: true,
        ordinaryFee: item.zero,
        deliveryFee: item.zero,
        amountDue: item.free,
        feeState: 'confirmed_zero',
      })
    })

    it.each(CURRENCY_CASES)('keeps a configured %s zero base fee as confirmed zero', (item) => {
      const result = calculateGovernedDelivery({
        currency: item.currency,
        eligibleAmount: item.zero,
        baseFee: item.zero,
        minimumOrder: null,
        freeDeliveryFrom: null,
      })
      expect(result).toMatchObject({
        baseFee: item.zero,
        minimum: null,
        freeDeliveryQualified: false,
        qualification: 'base_fee',
        ordinaryFee: item.zero,
        deliveryFee: item.zero,
        amountDue: item.zero,
        feeState: 'confirmed_zero',
      })
    })

    it.each(CURRENCY_CASES)('records the exact %s shortfall for zero merchandise', (item) => {
      const limit = LIMIT_CASES.find((row) => row.currency === item.currency)!
      const result = calculateGovernedDelivery({
        currency: item.currency,
        eligibleAmount: item.zero,
        baseFee: item.storedBase,
        minimumOrder: item.minimum,
        freeDeliveryFrom: item.free,
      })
      expect(result).toMatchObject({
        eligibleAmount: item.zero,
        minimum: item.minimum,
        shortfall: limit.shortfallDue,
        minimumMet: false,
        deliveryFee: item.base,
        amountDue: limit.shortfallDue,
        minimumRefusalCode: 'DELIVERY_MINIMUM_NOT_MET',
      })
    })

    it.each(CURRENCY_CASES)('prices a discount-adjusted %s basket after the discount', (item) => {
      const limit = LIMIT_CASES.find((row) => row.currency === item.currency)!
      const result = calculateGovernedDelivery({
        currency: item.currency,
        eligibleAmount: limit.discountedEligible,
        baseFee: item.storedBase,
        minimumOrder: item.minimum,
        freeDeliveryFrom: item.free,
      })
      expect(result).toMatchObject({
        eligibleAmount: limit.discountedEligible,
        freeDeliveryQualified: false,
        ordinaryFee: item.base,
        deliveryFee: item.base,
        amountDue: limit.discountedDue,
      })
    })

    it.each(CURRENCY_CASES)('keeps a zero %s base fee confirmed when its threshold is not met', (item) => {
      const result = calculateGovernedDelivery({
        currency: item.currency,
        eligibleAmount: item.belowFree,
        baseFee: item.zero,
        minimumOrder: item.minimum,
        freeDeliveryFrom: item.free,
      })
      expect(result).toMatchObject({
        freeDeliveryQualified: false,
        qualification: 'base_fee',
        ordinaryFee: item.zero,
        deliveryFee: item.zero,
        amountDue: item.belowFree,
        feeState: 'confirmed_zero',
      })
    })

    it.each(CURRENCY_CASES)('accepts persisted scale-3 input for %s', (item) => {
      const result = calculateGovernedDelivery({
        currency: item.currency,
        eligibleAmount: item.decimals === 2 ? '9.500' : '9.500',
        baseFee: item.storedBase,
        minimumOrder: item.minimum,
        freeDeliveryFrom: item.free,
      })
      expect(result).toMatchObject({
        eligibleAmount: item.decimals === 2 ? '9.50' : '9.500',
        baseFee: item.base,
        ordinaryFee: item.base,
        feeState: 'confirmed_positive',
      })
    })
  })

  describe('zero, unknown and excessive precision', () => {
    it.each([
      ['KWD', '1.2345'],
      ['KWD', '3.0001'],
      ['KWD', '0.0005'],
      ['KWD', '1.2300'],
      ['BHD', '-0.001'],
      ['OMR', '100.1234'],
      ['SAR', '1.234'],
      ['SAR', '3.001'],
      ['AED', '10.005'],
      ['QAR', '0.001'],
      ['SAR', '1.230'],
      ['SAR', '01.000'],
      ['KWD', ' 1.000'],
      ['KWD', '1e2'],
      ['KWD', '1,000.000'],
      ['KWD', '+1.000'],
      ['KWD', ''],
      ['KWD', '1.'],
      ['KWD', '999999999999.000'],
      ['KWD', '1.2.3'],
    ])('rejects invalid %s amount %p before normalization', (currency, amount) => {
      expect(() => normalizeDeliveryAmount(amount, currency)).toThrow(DeliveryCalculationError)
      expect(() => calculateGovernedDelivery({
        currency,
        eligibleAmount: amount,
        baseFee: '0.750',
      })).toThrow(DeliveryCalculationError)
    })

    it('accepts a zero trailing digit at storage scale for a two-decimal currency', () => {
      expect(normalizeDeliveryAmount('0', 'KWD')).toBe('0.000')
      expect(normalizeDeliveryAmount('1.230', 'SAR')).toBe('1.23')
      expect(normalizeDeliveryAmount('1.2', 'SAR')).toBe('1.20')
      expect(normalizeDeliveryAmount('0.000', 'AED')).toBe('0.00')
    })

    it('rejects an unsupported currency', () => {
      expect(() => normalizeDeliveryAmount('1.000', 'USD')).toThrow(DeliveryCalculationError)
      expect(() => calculateManualDelivery({
        currency: 'USD',
        eligibleAmount: '1.000',
        fee: '0.500',
      })).toThrow(DeliveryCalculationError)
    })

    it('rejects excessive precision on the tariff instead of rounding it', () => {
      expect(() => calculateGovernedDelivery({
        currency: 'KWD',
        eligibleAmount: '6.000',
        baseFee: '0.7505',
        minimumOrder: '3.000',
        freeDeliveryFrom: '10.000',
      })).toThrow(DeliveryCalculationError)
      expect(() => calculateGovernedDelivery({
        currency: 'SAR',
        eligibleAmount: '6.00',
        baseFee: '0.751',
      })).toThrow(DeliveryCalculationError)
    })

    it('keeps an unknown governed fee distinct from a confirmed zero', () => {
      const result = calculateGovernedDelivery({
        currency: 'KWD',
        eligibleAmount: '10.000',
        baseFee: null,
        minimumOrder: '3.000',
        freeDeliveryFrom: '10.000',
      })
      expect(result).toMatchObject({
        eligibleAmount: '10.000',
        baseFee: null,
        freeDeliveryFrom: '10.000',
        minimumMet: true,
        freeDeliveryQualified: false,
        qualification: 'unknown',
        ordinaryFee: null,
        deliveryFee: null,
        amountDue: null,
        feeState: 'unknown',
        minimumRefusalCode: null,
      })
      const zero = calculateGovernedDelivery({
        currency: 'KWD',
        eligibleAmount: '10.000',
        baseFee: '0.000',
        minimumOrder: '3.000',
        freeDeliveryFrom: '10.000',
      })
      expect(zero).toMatchObject({
        deliveryFee: '0.000',
        amountDue: '10.000',
        feeState: 'confirmed_zero',
      })
    })

    it('keeps an unknown manual fee distinct from zero and positive fees', () => {
      expect(calculateManualDelivery({
        currency: 'KWD', eligibleAmount: '6.000', fee: null,
      })).toMatchObject({
        policyMode: 'manual', eligibleAmount: '6.000', deliveryFee: null,
        amountDue: null, feeState: 'unknown', qualification: 'unknown',
      })
      expect(calculateManualDelivery({
        currency: 'KWD', eligibleAmount: '6.000', fee: undefined,
      })).toMatchObject({ deliveryFee: null, feeState: 'unknown' })
      expect(calculateManualDelivery({
        currency: 'KWD', eligibleAmount: '6.000', fee: '0.000',
      })).toMatchObject({
        deliveryFee: '0.000', amountDue: '6.000', feeState: 'confirmed_zero',
        qualification: 'manual', ordinaryFee: null, minimum: null,
      })
      expect(calculateManualDelivery({
        currency: 'KWD', eligibleAmount: '6.000', fee: '0.500',
      })).toMatchObject({
        deliveryFee: '0.500', amountDue: '6.500', feeState: 'confirmed_positive',
        qualification: 'manual',
      })
    })

    it('classifies provisional zero, confirmed zero and positive fees distinctly', () => {
      expect(classifyDeliveryFee(null, 'KWD')).toEqual({
        currency: 'KWD', state: 'unknown', amount: null, confirmed: false,
      })
      expect(classifyDeliveryFee('0.000', 'KWD')).toMatchObject({
        state: 'confirmed_zero', amount: '0.000', confirmed: true,
      })
      expect(classifyDeliveryFee('0.000', 'KWD', { confirmed: false })).toMatchObject({
        state: 'provisional_zero', amount: '0.000', confirmed: false,
      })
      expect(classifyDeliveryFee('0.750', 'KWD')).toMatchObject({
        state: 'confirmed_positive', amount: '0.750', confirmed: true,
      })
      expect(calculateManualDelivery({
        currency: 'KWD', eligibleAmount: '6.000', fee: '0', confirmed: false,
      })).toMatchObject({
        deliveryFee: null, amountDue: null, feeState: 'provisional_zero',
        qualification: 'unknown',
      })
    })
  })

  describe('minimum waiver and authorized fee replacement', () => {
    it('waives only the minimum while retaining its evidence and ordinary fee', () => {
      const result = calculateGovernedDelivery({
        currency: 'KWD',
        eligibleAmount: '2.500',
        baseFee: '0.750',
        minimumOrder: '3.000',
        freeDeliveryFrom: '10.000',
        waiveMinimum: true,
      })
      expect(result).toMatchObject({
        eligibleAmount: '2.500',
        minimum: '3.000',
        shortfall: '0.500',
        minimumMet: false,
        minimumWaived: true,
        minimumWaiver: { eligibleAmount: '2.500', minimum: '3.000', shortfall: '0.500' },
        freeDeliveryQualified: false,
        ordinaryFee: '0.750',
        deliveryFee: '0.750',
        amountDue: '3.250',
        feeChangeApplied: false,
        minimumRefusalCode: null,
      })
    })

    it('keeps refusing below the minimum when only FEE_CHANGE is applied', () => {
      const result = calculateGovernedDelivery({
        currency: 'KWD',
        eligibleAmount: '2.500',
        baseFee: '0.750',
        minimumOrder: '3.000',
        newFee: '0.250',
      })
      expect(result).toMatchObject({
        minimumMet: false,
        minimumWaived: false,
        ordinaryFee: '0.750',
        deliveryFee: '0.250',
        amountDue: '2.750',
        feeChangeApplied: true,
        minimumRefusalCode: 'DELIVERY_MINIMUM_NOT_MET',
      })
    })

    it('applies MINIMUM_NOT_MET and FEE_CHANGE together without changing the ordinary fee', () => {
      const result = calculateGovernedDelivery({
        currency: 'KWD',
        eligibleAmount: '2.500',
        baseFee: '0.750',
        minimumOrder: '3.000',
        waiveMinimum: true,
        newFee: '0.250',
      })
      expect(result).toMatchObject({
        minimumWaiver: { eligibleAmount: '2.500', minimum: '3.000', shortfall: '0.500' },
        ordinaryFee: '0.750',
        deliveryFee: '0.250',
        amountDue: '2.750',
        feeChangeApplied: true,
        minimumRefusalCode: null,
      })
    })

    it('rejects a waiver when no minimum failed and a threshold below the minimum', () => {
      expect(() => calculateGovernedDelivery({
        currency: 'KWD', eligibleAmount: '3.000', baseFee: '0.750',
        minimumOrder: '3.000', waiveMinimum: true,
      })).toThrow(DeliveryCalculationError)
      expect(() => calculateGovernedDelivery({
        currency: 'KWD', eligibleAmount: '2.000', baseFee: '0.750',
        minimumOrder: null, waiveMinimum: true,
      })).toThrow(DeliveryCalculationError)
      expect(() => calculateGovernedDelivery({
        currency: 'KWD', eligibleAmount: '6.000', baseFee: '0.750',
        minimumOrder: '3.000', freeDeliveryFrom: '2.500',
      })).toThrow(DeliveryCalculationError)
    })

    it('allows an explicit replacement fee when the ordinary fee is unknown', () => {
      const result = calculateGovernedDelivery({
        currency: 'KWD',
        eligibleAmount: '6.000',
        baseFee: null,
        newFee: '0.250',
      })
      expect(result).toMatchObject({
        ordinaryFee: null,
        deliveryFee: '0.250',
        amountDue: '6.250',
        feeState: 'confirmed_positive',
        feeChangeApplied: true,
      })
    })
  })

  describe('eligible merchandise, line totals, fee matching and settlement total', () => {
    it('derives eligible merchandise from subtotal less discount only', () => {
      expect(calculateEligibleMerchandise({
        currency: 'KWD', subtotal: '10.500', discount: '1.000',
      })).toBe('9.500')
      expect(calculateEligibleMerchandise({
        currency: 'SAR', subtotal: '10.500', discount: '1.000',
      })).toBe('9.50')
      expect(calculateEligibleMerchandise({
        currency: 'KWD', subtotal: '10.500', discount: '0',
      })).toBe('10.500')
      expect(() => calculateEligibleMerchandise({
        currency: 'KWD', subtotal: '10.500', discount: '10.501',
      })).toThrow(DeliveryCalculationError)
      expect(() => calculateEligibleMerchandise({
        currency: 'SAR', subtotal: '10.511', discount: '0.00',
      })).toThrow(DeliveryCalculationError)
    })

    it('calculates one modifier-inclusive line exactly once', () => {
      expect(calculateLineTotal('9.000', 1, 'KWD')).toBe('9.000')
      expect(calculateLineTotal('1.250', 4, 'KWD')).toBe('5.000')
      expect(calculateLineTotal('1.25', 2, 'SAR')).toBe('2.50')
      expect(calculateLineTotal('1.250', 0, 'KWD')).toBe('0.000')
      expect(() => calculateLineTotal('1.250', -1, 'KWD')).toThrow(DeliveryCalculationError)
      expect(() => calculateLineTotal('1.250', 1.5, 'KWD')).toThrow(DeliveryCalculationError)
      expect(() => calculateLineTotal('1.2505', 1, 'KWD')).toThrow(DeliveryCalculationError)
    })

    it('matches submitted fees strictly and distinguishes unknown from zero', () => {
      expect(deliveryFeesMatch('0.750', '0.75', 'KWD')).toBe(true)
      expect(deliveryFeesMatch('1.250', '1.25', 'SAR')).toBe(true)
      expect(deliveryFeesMatch('0.250', '0.750', 'KWD')).toBe(false)
      expect(deliveryFeesMatch('0.000', '0.750', 'KWD')).toBe(false)
      expect(deliveryFeesMatch(null, '', 'KWD')).toBe(false)
      expect(deliveryFeesMatch(null, null, 'KWD')).toBe(true)
      expect(deliveryFeesMatch(undefined, undefined, 'KWD')).toBe(true)
      expect(deliveryFeesMatch(null, '0.000', 'KWD')).toBe(false)
      expect(deliveryFeesMatch('0.000', null, 'KWD')).toBe(false)
      expect(deliveryFeesMatch('0.000', '0.000', 'KWD')).toBe(true)
      expect(() => deliveryFeesMatch('1.2345', '1.235', 'KWD')).toThrow(DeliveryCalculationError)
    })

    it('adds the accepted delivery charge to the header exactly once', () => {
      expect(addDeliveryChargeToTotal('6.300', '0.750', 'KWD')).toBe('7.050')
      expect(addDeliveryChargeToTotal('6.800', '0.750', 'KWD')).toBe('7.550')
      expect(addDeliveryChargeToTotal('6.30', '0.75', 'SAR')).toBe('7.05')
      expect(() => addDeliveryChargeToTotal('6.300', '0.7505', 'KWD'))
        .toThrow(DeliveryCalculationError)
    })

    it('routes governed and manual inputs through the common dispatcher', () => {
      expect(calculateDeliveryCharge({
        policyMode: 'governed',
        currency: 'KWD',
        eligibleAmount: '6.000',
        baseFee: '0.750',
        minimumOrder: '3.000',
        freeDeliveryFrom: '10.000',
      })).toMatchObject({ policyMode: 'governed', deliveryFee: '0.750', amountDue: '6.750' })
      expect(calculateDeliveryCharge({
        policyMode: 'manual',
        currency: 'KWD',
        eligibleAmount: '6.000',
        fee: '0.500',
      })).toMatchObject({ policyMode: 'manual', deliveryFee: '0.500', amountDue: '6.500' })
    })

    it('returns the same exact result across 100 identical KWD quotations', () => {
      const first = calculateGovernedDelivery({
        currency: 'KWD',
        eligibleAmount: '6.125',
        baseFee: '0.750',
        minimumOrder: '3.000',
        freeDeliveryFrom: '10.000',
      })
      expect(first.amountDue).toBe('6.875')
      for (let i = 0; i < 100; i += 1) {
        const next = calculateGovernedDelivery({
          currency: 'KWD',
          eligibleAmount: '6.125',
          baseFee: '0.750',
          minimumOrder: '3.000',
          freeDeliveryFrom: '10.000',
        })
        expect(next).toEqual(first)
      }
    })
  })
})
