import {
  buildServiceSummary,
  calculateServiceCharge,
  captureServicePolicy,
  cumulativeServiceEntitlement,
  eligibleServiceLineBase,
  formatServicePercentage,
  hasServiceSnapshot,
  includedTaxText,
  operationalServicePolicy,
  parseServicePercentage,
  serviceChargeMinor,
  servicePercentageLabel,
} from '../restaurant-service-charge'

describe('service charge percentage parsing', () => {
  it.each([
    ['12.5', 1250, '12.50'],
    ['12.50', 1250, '12.50'],
    ['0.01', 1, '0.01'],
    ['100', 10000, '100.00'],
    [' 10 ', 1000, '10.00'],
  ] as const)('parses %s to %i basis points', (input, bps, canonical) => {
    expect(parseServicePercentage(input)).toEqual({ ok: true, bps, percentage: canonical })
  })

  it.each(['0', '0.00', '-1', '100.01', '1.234', 'abc', '', '001', '1e2'])('refuses %p', (input) => {
    expect(parseServicePercentage(input)).toEqual({ ok: false })
  })

  it.each([0, 12.5, null, undefined, {}])('refuses non-text %p', (input) => {
    expect(parseServicePercentage(input)).toEqual({ ok: false })
  })

  it('formats and labels basis points', () => {
    expect(formatServicePercentage(1250)).toBe('12.50')
    expect(servicePercentageLabel(1000)).toBe('10')
    expect(servicePercentageLabel(1225)).toBe('12.25')
    expect(() => formatServicePercentage(10001)).toThrow(RangeError)
  })
})

describe('exact half-up service amount', () => {
  it.each([
    ['0.000', 1250, '0.000'],
    ['10.000', 1000, '1.000'],
    ['10.000', 1250, '1.250'],
    ['1.005', 1250, '0.126'],
    ['0.004', 1250, '0.001'],
    ['0.004', 1000, '0.000'],
    ['1.000', 10000, '1.000'],
    ['100.000', 1, '0.010'],
    ['3.333', 1000, '0.333'],
    ['99.995', 1225, '12.249'],
  ] as const)('base %s at %i bps is %s', (base, rateBps, expected) => {
    const baseMinor = BigInt(Math.round(Number(base) * 1000))
    const minor = serviceChargeMinor(baseMinor, rateBps)
    expect(`${minor / BigInt(1000)}.${String(minor % BigInt(1000)).padStart(3, '0')}`).toBe(expected)
  })

  it('returns zero for an empty base and refuses an invalid rate', () => {
    expect(serviceChargeMinor(BigInt(0), 1250)).toBe(BigInt(0))
    expect(serviceChargeMinor(BigInt(-1), 1250)).toBe(BigInt(0))
    expect(() => serviceChargeMinor(BigInt(1000), 10001)).toThrow(RangeError)
    expect(() => serviceChargeMinor(BigInt(1000), -1)).toThrow(RangeError)
  })
})

describe('eligible line contribution', () => {
  it('subtracts line discount and included tax only', () => {
    expect(includedTaxText([
      { amount: '0.050', includedInPrice: true },
      { amount: '0.100', includedInPrice: false },
    ], 'KWD')).toBe('0.050')
    expect(eligibleServiceLineBase({
      gross: '2.000', discountShare: '0.250',
      taxBreakdown: [{ amount: '0.075', includedInPrice: true }],
    }, 'KWD')).toBe('1.675')
  })

  it('excludes gift cards and floors at zero', () => {
    expect(eligibleServiceLineBase({ gross: '5.000', discountShare: '0', giftCard: true }, 'KWD')).toBe('0.000')
    expect(eligibleServiceLineBase({ gross: '1.000', discountShare: '1.500' }, 'KWD')).toBe('0.000')
    expect(eligibleServiceLineBase({ gross: '1.000', discountShare: '0',
      taxBreakdown: [{ amount: '2.000', includedInPrice: true }] }, 'KWD')).toBe('0.000')
  })
})

describe('calculateServiceCharge', () => {
  const lines = [
    { gross: '2.000', discountShare: '0.250', taxBreakdown: [{ amount: '0.075', includedInPrice: true }] },
    { gross: '1.000', discountShare: '0', giftCard: true },
    { gross: '1.500', discountShare: '0' },
  ]

  it('calculates one half-up bill amount from eligible merchandise', () => {
    const result = calculateServiceCharge({ lines, rateBps: 1250, eligible: true, currency: 'KWD' })
    expect(result.lineBases).toEqual(['1.675', '0.000', '1.500'])
    expect(result.base).toBe('3.175')
    expect(result.amount).toBe('0.397')
    expect(result.amountMinor).toBe(BigInt(397))
  })

  it('returns zero base and amount for an ineligible order type', () => {
    const result = calculateServiceCharge({ lines, rateBps: 1250, eligible: false, currency: 'KWD' })
    expect(result.base).toBe('0.000')
    expect(result.amount).toBe('0.000')
    expect(result.lineBases).toEqual(['0.000', '0.000', '0.000'])
  })

  it('keeps the base while a removed bill charges zero', () => {
    const result = calculateServiceCharge({ lines, rateBps: 1250, eligible: true, removed: true, currency: 'KWD' })
    expect(result.base).toBe('3.175')
    expect(result.amount).toBe('0.000')
    expect(result.amountMinor).toBe(BigInt(0))
  })

  it('charges zero for a disabled policy', () => {
    expect(calculateServiceCharge({ lines, rateBps: 0, eligible: true, currency: 'KWD' }).amount).toBe('0.000')
    expect(calculateServiceCharge({ lines, rateBps: null, eligible: true, currency: 'KWD' }).amount).toBe('0.000')
  })

  it.each([
    {
      label: 'KWD 0.005 rounds half-up to 0.001',
      currency: 'KWD',
      lines: [{ gross: '0.005', discountShare: '0.000' }],
      lineBases: ['0.005'],
      base: '0.005',
      baseMinor: BigInt(5),
      amount: '0.001',
      amountMinor: BigInt(1),
    },
    {
      label: 'two KWD 0.005 lines round once at bill level to 0.001, not 0.002',
      currency: 'KWD',
      lines: [
        { gross: '0.005', discountShare: '0.000' },
        { gross: '0.005', discountShare: '0.000' },
      ],
      lineBases: ['0.005', '0.005'],
      base: '0.010',
      baseMinor: BigInt(10),
      amount: '0.001',
      amountMinor: BigInt(1),
    },
    {
      label: 'AED 10.05 rounds half-up at two decimals to 1.01',
      currency: 'AED',
      lines: [{ gross: '10.05', discountShare: '0.00' }],
      lineBases: ['10.05'],
      base: '10.05',
      baseMinor: BigInt(1005),
      amount: '1.01',
      amountMinor: BigInt(101),
    },
  ])('rounds 10% once at bill level for $label (AC-013)', ({
    currency, lines: caseLines, lineBases, base, baseMinor, amount, amountMinor,
  }) => {
    const result = calculateServiceCharge({ lines: caseLines, rateBps: 1000, eligible: true, currency })
    expect(result).toEqual({ lineBases, base, baseMinor, amount, amountMinor })
  })

  it.each([
    {
      label: 'empty bill',
      lines: [] as { gross: string; discountShare: string }[],
      lineBases: [] as string[],
    },
    {
      label: 'exact 100% discount',
      lines: [{ gross: '10.000', discountShare: '10.000' }],
      lineBases: ['0.000'],
    },
    {
      label: 'free merchandise',
      lines: [{ gross: '0.000', discountShare: '0.000' }],
      lineBases: ['0.000'],
    },
  ])('returns zero base and service for $label (AC-014)', ({ lines: caseLines, lineBases }) => {
    const result = calculateServiceCharge({ lines: caseLines, rateBps: 1000, eligible: true, currency: 'KWD' })
    expect(result).toEqual({
      lineBases,
      base: '0.000',
      baseMinor: BigInt(0),
      amount: '0.000',
      amountMinor: BigInt(0),
    })
  })
})

describe('policy capture and operational projection', () => {
  it('captures the frozen policy in GCC currencies only', () => {
    expect(captureServicePolicy({ enabled: true, rateBps: 1250, revision: 3, currency: 'KWD' }))
      .toEqual({ servicePolicyRevision: 3, serviceRateBps: 1250, serviceBase: '0', serviceAmount: '0', serviceCurrency: 'KWD' })
    expect(captureServicePolicy({ enabled: false, rateBps: null, revision: 0, currency: 'KWD' }))
      .toEqual({ servicePolicyRevision: 0, serviceRateBps: 0, serviceBase: '0', serviceAmount: '0', serviceCurrency: 'KWD' })
    expect(captureServicePolicy({ enabled: true, rateBps: 1250, revision: 3, currency: 'USD' })).toBeNull()
  })

  it('projects the operational policy without widening access', () => {
    expect(operationalServicePolicy({ enabled: true, rateBps: 1250, revision: 4 }))
      .toEqual({ enabled: true, percentage: '12.50', rateBps: 1250, revision: 4 })
    expect(operationalServicePolicy({ enabled: false, rateBps: null, revision: 4 }))
      .toEqual({ enabled: false, percentage: '0.00', rateBps: 0, revision: 4 })
  })

  it('detects a complete snapshot only', () => {
    expect(hasServiceSnapshot({ servicePolicyRevision: 1, serviceRateBps: 1250,
      serviceBase: '1.000', serviceAmount: '0.125', serviceCurrency: 'KWD' })).toBe(true)
    expect(hasServiceSnapshot({ servicePolicyRevision: null, serviceRateBps: null,
      serviceBase: null, serviceAmount: null, serviceCurrency: null })).toBe(false)
    expect(hasServiceSnapshot({ servicePolicyRevision: 1, serviceRateBps: null,
      serviceBase: '1.000', serviceAmount: '0.125', serviceCurrency: 'KWD' })).toBe(false)
  })

  it('builds the shared summary and hides legacy orders', () => {
    const calculation = calculateServiceCharge({ lines: [{ gross: '2.000', discountShare: '0' }],
      rateBps: 1250, eligible: true, currency: 'KWD' })
    const summary = buildServiceSummary({
      orderType: 'dine_in', servicePolicyRevision: 2, serviceRateBps: 1250,
      serviceBase: '2.000', serviceAmount: '0.250', serviceCurrency: 'KWD',
      serviceRemovedAt: null, serviceRemovedAmount: null, serviceRemovalId: null,
    }, calculation, 'KWD')
    expect(summary).toMatchObject({
      available: true, eligible: true, rateBps: 1250, percentage: '12.50',
      base: '2.000', amount: '0.250', removed: false,
    })
    const legacy = buildServiceSummary({
      orderType: 'dine_in', servicePolicyRevision: null, serviceRateBps: null,
      serviceBase: null, serviceAmount: null, serviceCurrency: null,
      serviceRemovedAt: null, serviceRemovedAmount: null, serviceRemovalId: null,
    }, calculation, 'KWD')
    expect(legacy.available).toBe(false)
    expect(legacy.amount).toBe('0.000')
  })
})

describe('cumulative invoice service entitlement', () => {
  it('reverses proportionally to the cumulative eligible returned value', () => {
    expect(cumulativeServiceEntitlement({
      originalService: '1.250', originalBase: '10.000',
      cumulativeEligibleReturned: '5.000', priorReversals: '0.000', currency: 'KWD',
    })).toEqual({ entitled: '0.625', currentReversal: '0.625' })
    expect(cumulativeServiceEntitlement({
      originalService: '1.250', originalBase: '10.000',
      cumulativeEligibleReturned: '10.000', priorReversals: '0.625', currency: 'KWD',
    })).toEqual({ entitled: '1.250', currentReversal: '0.625' })
  })

  it('never exceeds the original service line and rounds half-up', () => {
    expect(cumulativeServiceEntitlement({
      originalService: '1.250', originalBase: '10.000',
      cumulativeEligibleReturned: '12.000', priorReversals: '0.000', currency: 'KWD',
    })).toEqual({ entitled: '1.250', currentReversal: '1.250' })
    expect(cumulativeServiceEntitlement({
      originalService: '0.333', originalBase: '3.333',
      cumulativeEligibleReturned: '1.000', priorReversals: '0.000', currency: 'KWD',
    })).toEqual({ entitled: '0.100', currentReversal: '0.100' })
  })

  it('returns zero when already fully reversed or nothing returned', () => {
    expect(cumulativeServiceEntitlement({
      originalService: '1.250', originalBase: '10.000',
      cumulativeEligibleReturned: '5.000', priorReversals: '0.625', currency: 'KWD',
    })).toEqual({ entitled: '0.625', currentReversal: '0.000' })
    expect(cumulativeServiceEntitlement({
      originalService: '1.250', originalBase: '10.000',
      cumulativeEligibleReturned: '0.000', priorReversals: '0.000', currency: 'KWD',
    })).toEqual({ entitled: '0.000', currentReversal: '0.000' })
  })

  it('releases the full accepted service of a zero-base split share on full return', () => {
    expect(cumulativeServiceEntitlement({
      originalService: '0.125', originalBase: '0.000',
      cumulativeEligibleReturned: '1.000', priorReversals: '0.000', currency: 'KWD',
    })).toEqual({ entitled: '0.125', currentReversal: '0.125' })
  })
})
