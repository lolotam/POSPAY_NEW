import { isUomError } from '../errors'
import {
  allocateLineReturnComponents,
  allocateReturnEntitlement,
  allocateTaxBreakdownForReturn,
  type ReturnComponentAmounts,
} from '../returns'

function zeroComponents(overrides: Partial<ReturnComponentAmounts> = {}): ReturnComponentAmounts {
  return {
    gross: BigInt(0),
    discount: BigInt(0),
    tax: BigInt(0),
    exclusiveTax: BigInt(0),
    invoiceDiscount: BigInt(0),
    cost: BigInt(0),
    loyalty: BigInt(0),
    ...overrides,
  }
}

function addComponents(a: ReturnComponentAmounts, b: ReturnComponentAmounts): ReturnComponentAmounts {
  return {
    gross: a.gross + b.gross,
    discount: a.discount + b.discount,
    tax: a.tax + b.tax,
    exclusiveTax: a.exclusiveTax + b.exclusiveTax,
    invoiceDiscount: a.invoiceDiscount + b.invoiceDiscount,
    cost: a.cost + b.cost,
    loyalty: a.loyalty + b.loyalty,
  }
}

function expectCode(fn: () => unknown, code: string) {
  try {
    fn()
    throw new Error(`Expected refusal ${code}`)
  } catch (error) {
    expect(isUomError(error)).toBe(true)
    if (isUomError(error)) expect(error.code).toBe(code)
  }
}

const COMPONENT_KEYS: Array<keyof ReturnComponentAmounts> = [
  'gross',
  'discount',
  'tax',
  'exclusiveTax',
  'invoiceDiscount',
  'cost',
  'loyalty',
]

describe('US4 FR-050/FR-053/FR-055 deterministic return entitlement allocation (T097)', () => {
  it('allocates 3 pieces from a discounted 7.800 KWD carton (24 pieces) to exactly 0.975 KWD', () => {
    const original = {
      baseMills: BigInt(24000),
      components: zeroComponents({ gross: BigInt(7800), cost: BigInt(6000) }),
    }
    const result = allocateLineReturnComponents({
      original,
      prior: { returnedBaseMills: BigInt(0), allocated: zeroComponents() },
      requestedBaseMills: BigInt(3000),
    })

    expect(result.allocated.gross).toBe(BigInt(975))
    expect(result.allocated.cost).toBe(BigInt(750))
    expect(result.nextReturnedBaseMills).toBe(BigInt(3000))
    expect(result.nextAllocated.gross).toBe(BigInt(975))
    expect(result.nextAllocated.cost).toBe(BigInt(750))
    expect(result.remainingBaseMills).toBe(BigInt(24000))
    expect(result.remainingAfter).toBe(BigInt(21000))
    expect(result.remainingBaseAfterMills).toBe(BigInt(21000))
  })

  it('allocates 10.000 KWD * 1 / 24 = 0.417 KWD then remaining 23 pieces = 9.583 KWD (sum = 10.000 KWD)', () => {
    const reExportedFirst = allocateReturnEntitlement({
      originalMinor: BigInt(10000),
      originalBaseMills: BigInt(24000),
      cumulativeReturnedBaseMills: BigInt(1000),
      previouslyAllocatedMinor: BigInt(0),
    })
    expect(reExportedFirst).toBe(BigInt(417))

    const reExportedRest = allocateReturnEntitlement({
      originalMinor: BigInt(10000),
      originalBaseMills: BigInt(24000),
      cumulativeReturnedBaseMills: BigInt(24000),
      previouslyAllocatedMinor: reExportedFirst,
    })
    expect(reExportedRest).toBe(BigInt(9583))
    expect(reExportedFirst + reExportedRest).toBe(BigInt(10000))

    const original = {
      baseMills: BigInt(24000),
      components: zeroComponents({ gross: BigInt(10000) }),
    }
    const first = allocateLineReturnComponents({
      original,
      prior: { returnedBaseMills: BigInt(0), allocated: zeroComponents() },
      requestedBaseMills: BigInt(1000),
    })
    expect(first.allocated.gross).toBe(BigInt(417))
    expect(first.remainingBaseAfterMills).toBe(BigInt(23000))

    const rest = allocateLineReturnComponents({
      original,
      prior: { returnedBaseMills: first.nextReturnedBaseMills, allocated: first.nextAllocated },
      requestedBaseMills: BigInt(23000),
    })
    expect(rest.allocated.gross).toBe(BigInt(9583))
    expect(first.allocated.gross + rest.allocated.gross).toBe(BigInt(10000))
    expect(rest.remainingBaseAfterMills).toBe(BigInt(0))
  })

  it('reproduces the 3 fils over 7 pieces cancellation regression without negative allocations', () => {
    const original = {
      baseMills: BigInt(7000),
      components: zeroComponents({ gross: BigInt(3) }),
    }
    const firstFour: ReturnComponentAmounts[] = []
    let priorReturned = BigInt(0)
    let priorAllocated = zeroComponents()

    for (let i = 0; i < 4; i += 1) {
      const step = allocateLineReturnComponents({
        original,
        prior: { returnedBaseMills: priorReturned, allocated: priorAllocated },
        requestedBaseMills: BigInt(1000),
      })
      firstFour.push(step.allocated)
      priorReturned = step.nextReturnedBaseMills
      priorAllocated = step.nextAllocated
    }

    expect(firstFour.map((item) => item.gross.toString())).toEqual(['0', '1', '0', '1'])

    // Cancel returns #1 and #3, leaving returns #2 and #4 active (2 pieces, 2 fils).
    const activeReturnedAfterCancel = BigInt(2000)
    const activeAllocatedAfterCancel = addComponents(firstFour[1], firstFour[3])
    expect(activeAllocatedAfterCancel.gross).toBe(BigInt(2))

    // Next 1 piece must allocate 0 (never -1).
    const fifth = allocateLineReturnComponents({
      original,
      prior: { returnedBaseMills: activeReturnedAfterCancel, allocated: activeAllocatedAfterCancel },
      requestedBaseMills: BigInt(1000),
    })
    expect(fifth.allocated.gross).toBe(BigInt(0))
    expect(fifth.nextReturnedBaseMills).toBe(BigInt(3000))
    expect(fifth.nextAllocated.gross).toBe(BigInt(2))

    // Last 4 pieces take the exact remaining 1 fil; total active allocations equal 3 fils.
    const last = allocateLineReturnComponents({
      original,
      prior: { returnedBaseMills: fifth.nextReturnedBaseMills, allocated: fifth.nextAllocated },
      requestedBaseMills: BigInt(4000),
    })
    expect(last.allocated.gross).toBe(BigInt(1))
    expect(last.nextAllocated.gross).toBe(BigInt(3))
    expect(last.remainingBaseAfterMills).toBe(BigInt(0))
    expect(activeAllocatedAfterCancel.gross + fifth.allocated.gross + last.allocated.gross).toBe(BigInt(3))
  })

  it('keeps 3 pcs / 2 fils gross / 1 fil discount 3x1 allocations non-negative and total net-before-tax <= 1 fil', () => {
    const original = {
      baseMills: BigInt(3000),
      components: zeroComponents({ gross: BigInt(2), discount: BigInt(1) }),
    }

    let returnedBaseMills = BigInt(0)
    let allocated = zeroComponents()
    const steps: ReturnComponentAmounts[] = []

    for (let i = 0; i < 3; i += 1) {
      const step = allocateLineReturnComponents({
        original,
        prior: { returnedBaseMills, allocated },
        requestedBaseMills: BigInt(1000),
      })
      for (const key of COMPONENT_KEYS) {
        expect(step.allocated[key] >= BigInt(0)).toBe(true)
      }
      const cumulativeNetBeforeTax = step.nextAllocated.gross - step.nextAllocated.discount
      expect(cumulativeNetBeforeTax >= BigInt(0)).toBe(true)
      expect(cumulativeNetBeforeTax <= BigInt(1)).toBe(true)
      steps.push(step.allocated)
      returnedBaseMills = step.nextReturnedBaseMills
      allocated = step.nextAllocated
    }

    expect(steps.map((s) => s.gross.toString())).toEqual(['1', '0', '1'])
    expect(steps.map((s) => s.discount.toString())).toEqual(['0', '1', '0'])
    expect(allocated.gross).toBe(BigInt(2))
    expect(allocated.discount).toBe(BigInt(1))
    expect(allocated.gross - allocated.discount).toBe(BigInt(1))
  })

  it('allocates all 7 components across repeated same-request lines with exact per-step amounts', () => {
    const original = {
      baseMills: BigInt(24000),
      components: {
        gross: BigInt(10000),
        discount: BigInt(1000),
        tax: BigInt(1500),
        exclusiveTax: BigInt(500),
        invoiceDiscount: BigInt(200),
        cost: BigInt(6000),
        loyalty: BigInt(300),
      },
    }

    const requestSequence: Array<{ requestedBaseMills: bigint; expected: ReturnComponentAmounts }> = [
      {
        requestedBaseMills: BigInt(5000),
        expected: {
          gross: BigInt(2083),
          discount: BigInt(208),
          tax: BigInt(313),
          exclusiveTax: BigInt(104),
          invoiceDiscount: BigInt(42),
          cost: BigInt(1250),
          loyalty: BigInt(63),
        },
      },
      {
        requestedBaseMills: BigInt(7000),
        expected: {
          gross: BigInt(2917),
          discount: BigInt(292),
          tax: BigInt(437),
          exclusiveTax: BigInt(146),
          invoiceDiscount: BigInt(58),
          cost: BigInt(1750),
          loyalty: BigInt(87),
        },
      },
      {
        requestedBaseMills: BigInt(12000),
        expected: {
          gross: BigInt(5000),
          discount: BigInt(500),
          tax: BigInt(750),
          exclusiveTax: BigInt(250),
          invoiceDiscount: BigInt(100),
          cost: BigInt(3000),
          loyalty: BigInt(150),
        },
      },
    ]

    let returnedBaseMills = BigInt(0)
    let allocated = zeroComponents()
    let accumulated = zeroComponents()

    for (const { requestedBaseMills, expected } of requestSequence) {
      const priorRemaining = original.baseMills - returnedBaseMills
      const step = allocateLineReturnComponents({
        original,
        prior: { returnedBaseMills, allocated },
        requestedBaseMills,
      })

      expect(step.allocated).toEqual(expected)
      expect(step.remainingBaseMills).toBe(priorRemaining)
      expect(step.remainingAfter).toBe(priorRemaining - requestedBaseMills)
      expect(step.remainingBaseAfterMills).toBe(priorRemaining - requestedBaseMills)

      for (const key of COMPONENT_KEYS) {
        expect(step.allocated[key] >= BigInt(0)).toBe(true)
        expect(step.nextAllocated[key]).toBe(allocated[key] + step.allocated[key])
        expect(step.nextAllocated[key] <= original.components[key]).toBe(true)
      }

      accumulated = addComponents(accumulated, step.allocated)
      returnedBaseMills = step.nextReturnedBaseMills
      allocated = step.nextAllocated
    }

    expect(returnedBaseMills).toBe(original.baseMills)
    expect(accumulated).toEqual(original.components)
    expect(allocated).toEqual(original.components)
  })

  it('allocates tax breakdown components for KWD (taxName) and SAR (legacy name) with canonical taxName on every output item', () => {
    const kwdComponents = [
      {
        taxName: 'Municipal Inclusive',
        rate: 5,
        accountId: 'acc-inc-kwd',
        includedInPrice: true,
        amount: 0.5,
      },
      {
        taxName: 'Sales VAT Exclusive',
        rate: 10,
        accountId: 'acc-exc-kwd',
        includedInPrice: false,
        amount: 1.0,
      },
    ]

    const kwdFirst = allocateTaxBreakdownForReturn({
      originalComponents: kwdComponents,
      priorAllocatedByIndex: [BigInt(0), BigInt(0)],
      originalBaseMills: BigInt(24000),
      priorReturnedBaseMills: BigInt(0),
      requestedBaseMills: BigInt(1000),
      currency: 'KWD',
    })

    expect(kwdFirst.allocatedMinorByIndex).toEqual([BigInt(21), BigInt(42)])
    expect(kwdFirst.exclusiveMinor).toBe(BigInt(42))
    expect(kwdFirst.items).toHaveLength(2)
    expect(kwdFirst.items[0]).toMatchObject({
      taxName: 'Municipal Inclusive',
      rate: 5,
      accountId: 'acc-inc-kwd',
      includedInPrice: true,
      amount: '0.021',
    })
    expect(kwdFirst.items[1]).toMatchObject({
      taxName: 'Sales VAT Exclusive',
      rate: 10,
      accountId: 'acc-exc-kwd',
      includedInPrice: false,
      amount: '0.042',
    })

    const kwdRest = allocateTaxBreakdownForReturn({
      originalComponents: kwdComponents,
      priorAllocatedByIndex: kwdFirst.allocatedMinorByIndex,
      originalBaseMills: BigInt(24000),
      priorReturnedBaseMills: BigInt(1000),
      requestedBaseMills: BigInt(23000),
      currency: 'KWD',
    })

    expect(kwdRest.allocatedMinorByIndex).toEqual([BigInt(479), BigInt(958)])
    expect(kwdRest.exclusiveMinor).toBe(BigInt(958))
    expect(kwdRest.items[0].taxName).toBe('Municipal Inclusive')
    expect(kwdRest.items[1].taxName).toBe('Sales VAT Exclusive')
    expect(kwdFirst.allocatedMinorByIndex[0] + kwdRest.allocatedMinorByIndex[0]).toBe(BigInt(500))
    expect(kwdFirst.allocatedMinorByIndex[1] + kwdRest.allocatedMinorByIndex[1]).toBe(BigInt(1000))

    // Legacy { name } input must also emit canonical taxName on every output item.
    const sarLegacyComponents = [
      {
        name: 'VAT',
        rate: 15,
        accountId: 'acc-vat-sar',
        includedInPrice: false,
        amount: '1.00',
      },
    ]

    const sar1 = allocateTaxBreakdownForReturn({
      originalComponents: sarLegacyComponents,
      priorAllocatedByIndex: [BigInt(0)],
      originalBaseMills: BigInt(3000),
      priorReturnedBaseMills: BigInt(0),
      requestedBaseMills: BigInt(1000),
      currency: 'SAR',
    })
    const sar2 = allocateTaxBreakdownForReturn({
      originalComponents: sarLegacyComponents,
      priorAllocatedByIndex: sar1.allocatedMinorByIndex,
      originalBaseMills: BigInt(3000),
      priorReturnedBaseMills: BigInt(1000),
      requestedBaseMills: BigInt(1000),
      currency: 'SAR',
    })
    const sar3 = allocateTaxBreakdownForReturn({
      originalComponents: sarLegacyComponents,
      priorAllocatedByIndex: [sar1.allocatedMinorByIndex[0] + sar2.allocatedMinorByIndex[0]],
      originalBaseMills: BigInt(3000),
      priorReturnedBaseMills: BigInt(2000),
      requestedBaseMills: BigInt(1000),
      currency: 'SAR',
    })

    for (const [result, amount] of [
      [sar1, '0.33'],
      [sar2, '0.34'],
      [sar3, '0.33'],
    ] as const) {
      expect(result.items[0]).toMatchObject({
        taxName: 'VAT',
        rate: 15,
        accountId: 'acc-vat-sar',
        includedInPrice: false,
        amount,
      })
    }
    expect(
      sar1.allocatedMinorByIndex[0] + sar2.allocatedMinorByIndex[0] + sar3.allocatedMinorByIndex[0],
    ).toBe(BigInt(100))
    expect(sar1.exclusiveMinor + sar2.exclusiveMinor + sar3.exclusiveMinor).toBe(BigInt(100))
  })

  const baseOriginal = {
    baseMills: BigInt(24000),
    components: zeroComponents({ gross: BigInt(7800), tax: BigInt(390), cost: BigInt(6000) }),
  }

  it.each([
    {
      label: 'prior returned exceeds original base',
      original: baseOriginal,
      prior: { returnedBaseMills: BigInt(25000), allocated: zeroComponents() },
    },
    {
      label: 'prior gross exceeds original gross',
      original: baseOriginal,
      prior: { returnedBaseMills: BigInt(1000), allocated: zeroComponents({ gross: BigInt(7801) }) },
    },
    {
      label: 'prior cost exceeds original cost',
      original: baseOriginal,
      prior: { returnedBaseMills: BigInt(1000), allocated: zeroComponents({ cost: BigInt(6001) }) },
    },
    {
      label: 'prior returned base is negative',
      original: baseOriginal,
      prior: { returnedBaseMills: BigInt(-1), allocated: zeroComponents() },
    },
    {
      label: 'prior tax is negative',
      original: baseOriginal,
      prior: { returnedBaseMills: BigInt(0), allocated: zeroComponents({ tax: BigInt(-1) }) },
    },
    {
      label: 'original gross is negative',
      original: { baseMills: BigInt(24000), components: zeroComponents({ gross: BigInt(-10) }) },
      prior: { returnedBaseMills: BigInt(0), allocated: zeroComponents() },
    },
    {
      label: 'original base is zero',
      original: { baseMills: BigInt(0), components: zeroComponents() },
      prior: { returnedBaseMills: BigInt(0), allocated: zeroComponents() },
    },
  ])('refuses inconsistent history ($label) with UOM_SNAPSHOT_INVALID', ({ original, prior }) => {
    expectCode(
      () => allocateLineReturnComponents({ original, prior, requestedBaseMills: BigInt(1000) }),
      'UOM_SNAPSHOT_INVALID',
    )
  })

  it.each([BigInt(0), BigInt(-1000)])(
    'refuses non-positive requestedBaseMills (%s) with UOM_QTY_INVALID',
    (requestedBaseMills) => {
      expectCode(
        () => allocateLineReturnComponents({
          original: baseOriginal,
          prior: { returnedBaseMills: BigInt(0), allocated: zeroComponents() },
          requestedBaseMills,
        }),
        'UOM_QTY_INVALID',
      )
    },
  )

  it('preserves both taxName and name when legacy tax breakdown input uses name', () => {
    const legacyResult = allocateTaxBreakdownForReturn({
      originalComponents: [
        {
          name: 'VAT',
          rate: 5,
          accountId: 'acc-vat-kwd',
          includedInPrice: false,
          amount: '0.500',
        },
        {
          taxName: 'Municipal',
          rate: 2,
          accountId: 'acc-mun-kwd',
          includedInPrice: true,
          amount: 0.2,
        },
      ],
      priorAllocatedByIndex: [BigInt(0), BigInt(0)],
      originalBaseMills: BigInt(2000),
      priorReturnedBaseMills: BigInt(0),
      requestedBaseMills: BigInt(1000),
      currency: 'KWD',
    })

    expect(legacyResult.items).toHaveLength(2)
    expect(legacyResult.items[0]).toMatchObject({
      taxName: 'VAT',
      name: 'VAT',
      rate: 5,
      accountId: 'acc-vat-kwd',
      includedInPrice: false,
      amount: '0.250',
    })
    expect(legacyResult.items[1]).toMatchObject({
      taxName: 'Municipal',
      rate: 2,
      accountId: 'acc-mun-kwd',
      includedInPrice: true,
      amount: '0.100',
    })
    expect(Object.prototype.hasOwnProperty.call(legacyResult.items[1], 'name')).toBe(false)
  })

  it.each([
    {
      label: 'default sale code',
      alreadyReturnedCode: undefined,
      expectedCode: 'RETURN_ITEM_ALREADY_RETURNED',
    },
    {
      label: 'custom supplier code',
      alreadyReturnedCode: 'UOM_SUPPLIER_RETURN_OVER_QUANTITY' as const,
      expectedCode: 'UOM_SUPPLIER_RETURN_OVER_QUANTITY',
    },
  ])('refuses exhausted line ($label) with $expectedCode', ({ alreadyReturnedCode, expectedCode }) => {
    expectCode(
      () => allocateLineReturnComponents({
        original: baseOriginal,
        prior: { returnedBaseMills: BigInt(24000), allocated: baseOriginal.components },
        requestedBaseMills: BigInt(1000),
        ...(alreadyReturnedCode ? { alreadyReturnedCode } : {}),
      }),
      expectedCode,
    )
  })

  it.each([
    {
      label: 'default sale code',
      overQuantityCode: undefined,
      expectedCode: 'RETURN_ITEM_OVER_QUANTITY',
    },
    {
      label: 'custom supplier code',
      overQuantityCode: 'UOM_SUPPLIER_RETURN_OVER_QUANTITY' as const,
      expectedCode: 'UOM_SUPPLIER_RETURN_OVER_QUANTITY',
    },
  ])('refuses overrun ($label) with $expectedCode', ({ overQuantityCode, expectedCode }) => {
    expectCode(
      () => allocateLineReturnComponents({
        original: baseOriginal,
        prior: { returnedBaseMills: BigInt(22000), allocated: zeroComponents({ gross: BigInt(7150) }) },
        requestedBaseMills: BigInt(3000),
        ...(overQuantityCode ? { overQuantityCode } : {}),
      }),
      expectedCode,
    )
  })
})
