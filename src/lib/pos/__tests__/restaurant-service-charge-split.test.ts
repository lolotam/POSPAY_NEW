/** @jest-environment node */
import { fromMinor, toMinor } from '@/lib/money'
import {
  allocateBill, residualSources, SplitError,
  type Allocation, type ResidualLine, type SplitSource,
} from '../restaurant-bill-split'

function source(id: string, fields: Partial<SplitSource> = {}): SplitSource {
  return {
    id,
    quantity: fields.quantity ?? 1,
    unitPrice: fields.unitPrice ?? '0.000',
    discount: fields.discount ?? '0.000',
    taxes: fields.taxes ?? [],
    cost: fields.cost ?? null,
    trackStock: fields.trackStock ?? false,
    trackSerialNumbers: fields.trackSerialNumbers ?? false,
    ...(fields.serviceEligibleBase !== undefined ? { serviceEligibleBase: fields.serviceEligibleBase } : {}),
    ...(fields.isGiftCard ? { isGiftCard: true } : {}),
    ...(fields.notes !== undefined ? { notes: fields.notes } : {}),
  }
}

const line = (restaurantOrderItemId: string, quantity = '1') => ({ restaurantOrderItemId, quantity })
const equalRequest = (partCount: number): Allocation => ({ mode: 'equal', partCount })
const itemParts = (...parts: Array<Array<ReturnType<typeof line>>>): Allocation => ({
  mode: 'item',
  parts: parts.map((lines, index) => ({ partNo: index + 1, lines })),
})

function sumMinor(values: Array<string | undefined>, currency: string) {
  return values.reduce<bigint>((total, value) => total + toMinor(value ?? '0', currency), BigInt(0))
}

function splitFailure(run: () => unknown): SplitError {
  try {
    run()
  } catch (error) {
    if (error instanceof SplitError) return error
    throw error
  }
  throw new Error('expected a SplitError')
}

describe('service charge allocation across split parts', () => {
  it('AC-022 splits item service 0.600 / 0.400 and payables 6.600 / 4.400', () => {
    const parts = allocateBill(
      'KWD',
      [source('a', { unitPrice: '6.000', serviceEligibleBase: '6.000' }),
        source('b', { unitPrice: '4.000', serviceEligibleBase: '4.000' })],
      '0.000',
      itemParts([line('a')], [line('b')]),
      false,
      '1.000',
    )
    expect(parts.map(part => part.serviceAmount)).toEqual(['0.600', '0.400'])
    expect(parts.map(part => part.total)).toEqual(['6.600', '4.400'])
    expect(parts.map(part => part.subtotal)).toEqual(['6.000', '4.000'])
    expect(parts.map(part => part.lines[0].total)).toEqual(['6.000', '4.000'])
    expect(parts.map(part => part.lines[0].serviceEligibleBase)).toEqual(['6.000', '4.000'])
  })

  it('AC-023 divides discounted service 0.900 into 0.540 and 0.360 on bases 5.400 / 3.600', () => {
    const parts = allocateBill(
      'KWD',
      [source('a', { unitPrice: '6.000', discount: '0.600', serviceEligibleBase: '5.400' }),
        source('b', { unitPrice: '4.000', discount: '0.400', serviceEligibleBase: '3.600' })],
      '0.000',
      itemParts([line('a')], [line('b')]),
      false,
      '0.900',
    )
    expect(parts.map(part => part.discountAmount)).toEqual(['0.600', '0.400'])
    expect(parts.map(part => part.lines[0].total)).toEqual(['5.400', '3.600'])
    expect(parts.map(part => part.lines[0].serviceEligibleBase)).toEqual(['5.400', '3.600'])
    expect(parts.map(part => part.serviceAmount)).toEqual(['0.540', '0.360'])
    expect(parts.map(part => part.total)).toEqual(['5.940', '3.960'])
  })

  it('AC-024 divides 10.000 and 1.000 equally among three guests with the shared cursor', () => {
    const parts = allocateBill(
      'KWD',
      [source('s', { unitPrice: '10.000', serviceEligibleBase: '10.000' })],
      '0.000',
      equalRequest(3),
      false,
      '1.000',
    )
    expect(parts.map(part => part.subtotal)).toEqual(['3.334', '3.333', '3.333'])
    expect(parts.map(part => part.serviceAmount)).toEqual(['0.333', '0.334', '0.333'])
    expect(parts.map(part => part.total)).toEqual(['3.667', '3.667', '3.666'])
    expect(parts.map(part => part.lines[0].serviceEligibleBase)).toEqual(['3.334', '3.333', '3.333'])
    expect(parts.map(part => part.tipAmount)).toEqual(['0.000', '0.000', '0.000'])
  })

  it('AC-024 allocates the tip after service without moving the service shares', () => {
    const parts = allocateBill(
      'KWD',
      [source('s', { unitPrice: '10.000', serviceEligibleBase: '10.000' })],
      '0.100',
      equalRequest(3),
      false,
      '1.000',
    )
    expect(parts.map(part => part.serviceAmount)).toEqual(['0.333', '0.334', '0.333'])
    expect(parts.map(part => part.tipAmount)).toEqual(['0.033', '0.033', '0.034'])
    expect(parts.map(part => part.total)).toEqual(['3.700', '3.700', '3.700'])
  })

  it('equal thirds with included tax keep gross, tax and service reconciled', () => {
    const parts = allocateBill(
      'KWD',
      [source('s', {
        unitPrice: '10.000',
        taxes: [{ id: 't', included: true, amount: '0.005' }],
        serviceEligibleBase: '10.000',
      })],
      '0.000',
      equalRequest(3),
      false,
      '1.000',
    )
    expect(parts.map(part => part.lines[0].total)).toEqual(['3.334', '3.333', '3.333'])
    expect(parts.map(part => part.taxAmount)).toEqual(['0.002', '0.001', '0.002'])
    expect(parts.map(part => part.lines[0].taxAmount)).toEqual(['0.002', '0.001', '0.002'])
    expect(parts.map(part => part.serviceAmount)).toEqual(['0.333', '0.334', '0.333'])
    expect(parts.map(part => part.total)).toEqual(['3.667', '3.667', '3.666'])
    expect(parts.map(part => part.lines[0].serviceEligibleBase)).toEqual(['3.334', '3.333', '3.333'])
  })

  it('equal thirds of 0.010 with 0.003 service keep exact minor units', () => {
    const parts = allocateBill(
      'KWD',
      [source('s', { unitPrice: '0.010', serviceEligibleBase: '0.010' })],
      '0.000',
      equalRequest(3),
      false,
      '0.003',
    )
    expect(parts.map(part => part.subtotal)).toEqual(['0.004', '0.003', '0.003'])
    expect(parts.map(part => part.serviceAmount)).toEqual(['0.001', '0.001', '0.001'])
    expect(parts.map(part => part.total)).toEqual(['0.005', '0.004', '0.004'])
  })

  it('equal quarters of 0.011 with 0.005 service round service to the last part', () => {
    const parts = allocateBill(
      'KWD',
      [source('s', { unitPrice: '0.011', serviceEligibleBase: '0.011' })],
      '0.000',
      equalRequest(4),
      false,
      '0.005',
    )
    expect(parts.map(part => part.subtotal)).toEqual(['0.003', '0.003', '0.003', '0.002'])
    expect(parts.map(part => part.serviceAmount)).toEqual(['0.001', '0.001', '0.001', '0.002'])
    expect(parts.map(part => part.total)).toEqual(['0.004', '0.004', '0.004', '0.004'])
  })

  it('tiny equal thirds of 0.002 with 0.001 service never leave a zero part', () => {
    const parts = allocateBill(
      'KWD',
      [source('s', { unitPrice: '0.002', serviceEligibleBase: '0.002' })],
      '0.000',
      equalRequest(3),
      false,
      '0.001',
    )
    expect(parts.map(part => part.subtotal)).toEqual(['0.001', '0.001', '0.000'])
    expect(parts.map(part => part.serviceAmount)).toEqual(['0.000', '0.000', '0.001'])
    expect(parts.map(part => part.total)).toEqual(['0.001', '0.001', '0.001'])
  })

  it('tiny equal fifths of 0.005 with 0.001 service give the unit to the first part', () => {
    const parts = allocateBill(
      'KWD',
      [source('s', { unitPrice: '0.005', serviceEligibleBase: '0.005' })],
      '0.000',
      equalRequest(5),
      false,
      '0.001',
    )
    expect(parts.map(part => part.subtotal)).toEqual(['0.001', '0.001', '0.001', '0.001', '0.001'])
    expect(parts.map(part => part.serviceAmount)).toEqual(['0.001', '0.000', '0.000', '0.000', '0.000'])
    expect(parts.map(part => part.total)).toEqual(['0.002', '0.001', '0.001', '0.001', '0.001'])
  })

  it('tiny item split of 0.002 with 0.001 service assigns one fils to the first part', () => {
    const parts = allocateBill(
      'KWD',
      [source('a', { quantity: 2, unitPrice: '0.001', serviceEligibleBase: '0.002' })],
      '0.000',
      itemParts([line('a')], [line('a')]),
      false,
      '0.001',
    )
    expect(parts.map(part => part.serviceAmount)).toEqual(['0.001', '0.000'])
    expect(parts.map(part => part.total)).toEqual(['0.002', '0.001'])
  })

  it('item quantities weight the service proportionally across the parts', () => {
    const parts = allocateBill(
      'KWD',
      [source('a', { quantity: 3, unitPrice: '2.000', serviceEligibleBase: '6.000' })],
      '0.000',
      itemParts([line('a', '1')], [line('a', '2')]),
      false,
      '4.000',
    )
    expect(parts.map(part => part.serviceAmount)).toEqual(['1.333', '2.667'])
    expect(parts.map(part => part.lines[0].total)).toEqual(['2.000', '4.000'])
    expect(parts.map(part => part.total)).toEqual(['3.333', '6.667'])
    expect(parts.map(part => part.lines[0].serviceEligibleBase)).toEqual(['2.000', '4.000'])
  })

  it('a free item carries zero weight and receives no service', () => {
    const parts = allocateBill(
      'KWD',
      [source('a', { unitPrice: '0.000', serviceEligibleBase: '0.000' }),
        source('b', { unitPrice: '11.000', serviceEligibleBase: '11.000' })],
      '0.000',
      itemParts([line('a')], [line('b')]),
      false,
      '1.000',
    )
    expect(parts.map(part => part.serviceAmount)).toEqual(['0.000', '1.000'])
    expect(parts.map(part => part.total)).toEqual(['0.000', '12.000'])
    expect(parts.map(part => part.lines[0].serviceEligibleBase)).toEqual(['0.000', '11.000'])
  })

  it('a discounted item weights the service by its accepted eligible base', () => {
    const parts = allocateBill(
      'KWD',
      [source('a', { unitPrice: '10.000', discount: '6.000', serviceEligibleBase: '4.000' }),
        source('b', { unitPrice: '4.000', serviceEligibleBase: '4.000' })],
      '0.000',
      itemParts([line('a')], [line('b')]),
      false,
      '0.800',
    )
    expect(parts.map(part => part.serviceAmount)).toEqual(['0.400', '0.400'])
    expect(parts.map(part => part.total)).toEqual(['4.400', '4.400'])
    expect(parts.map(part => part.lines[0].total)).toEqual(['4.000', '4.000'])
  })

  it('item service weights follow the eligible base with included and excluded taxes', () => {
    const parts = allocateBill(
      'KWD',
      [source('a', {
        unitPrice: '10.000',
        taxes: [{ id: 'inc', included: true, amount: '1.000' }],
        serviceEligibleBase: '9.000',
      }),
      source('b', {
        unitPrice: '10.000',
        taxes: [{ id: 'exc', included: false, amount: '0.000' }],
        serviceEligibleBase: '10.000',
      })],
      '0.000',
      itemParts([line('a')], [line('b')]),
      false,
      '1.900',
    )
    expect(parts.map(part => part.serviceAmount)).toEqual(['0.900', '1.000'])
    expect(parts.map(part => part.lines[0].total)).toEqual(['10.000', '10.000'])
    expect(parts.map(part => part.taxAmount)).toEqual(['1.000', '0.000'])
    expect(parts.map(part => part.total)).toEqual(['10.900', '11.000'])
    expect(parts.map(part => part.lines[0].serviceEligibleBase)).toEqual(['9.000', '10.000'])
  })

  it('item service weight is derived from gross less discount and included tax when no base is sent', () => {
    const parts = allocateBill(
      'KWD',
      [source('a', {
        unitPrice: '10.000',
        taxes: [{ id: 'inc', included: true, amount: '1.000' }],
      }),
      source('b', { unitPrice: '10.000' })],
      '0.000',
      itemParts([line('a')], [line('b')]),
      false,
      '1.900',
    )
    expect(parts.map(part => part.serviceAmount)).toEqual(['0.900', '1.000'])
    expect(parts.map(part => part.lines[0].serviceEligibleBase)).toEqual(['9.000', '10.000'])
    expect(parts.map(part => part.total)).toEqual(['10.900', '11.000'])
  })

  it('item service uses the accepted serviceEligibleBase rather than the derived net', () => {
    const parts = allocateBill(
      'KWD',
      [source('a', { unitPrice: '6.000', serviceEligibleBase: '4.000' }),
        source('b', { unitPrice: '4.000', serviceEligibleBase: '6.000' })],
      '0.000',
      itemParts([line('a')], [line('b')]),
      false,
      '1.000',
    )
    expect(parts.map(part => part.serviceAmount)).toEqual(['0.400', '0.600'])
    expect(parts.map(part => part.total)).toEqual(['6.400', '4.600'])
    expect(parts.map(part => part.lines[0].serviceEligibleBase)).toEqual(['4.000', '6.000'])
  })

  it('item split with derived weights uses gross less discount when no base is sent', () => {
    const parts = allocateBill(
      'KWD',
      [source('a', { unitPrice: '6.000', discount: '2.000' }),
        source('b', { unitPrice: '4.000' })],
      '0.000',
      itemParts([line('a')], [line('b')]),
      false,
      '1.200',
    )
    expect(parts.map(part => part.serviceAmount)).toEqual(['0.600', '0.600'])
    expect(parts.map(part => part.lines[0].total)).toEqual(['4.000', '4.000'])
    expect(parts.map(part => part.total)).toEqual(['4.600', '4.600'])
  })

  it('item split of a taxed quantity shares the exclusive tax with the service', () => {
    const parts = allocateBill(
      'KWD',
      [source('a', {
        quantity: 2,
        unitPrice: '10.000',
        taxes: [{ id: 'vat', included: false, amount: '0.500' }],
        serviceEligibleBase: '20.000',
      })],
      '0.000',
      itemParts([line('a')], [line('a')]),
      false,
      '2.000',
    )
    expect(parts.map(part => part.taxAmount)).toEqual(['0.250', '0.250'])
    expect(parts.map(part => part.lines[0].total)).toEqual(['10.250', '10.250'])
    expect(parts.map(part => part.serviceAmount)).toEqual(['1.000', '1.000'])
    expect(parts.map(part => part.total)).toEqual(['11.250', '11.250'])
    expect(parts.map(part => part.lines[0].serviceEligibleBase)).toEqual(['10.000', '10.000'])
  })

  it('equal split of an exclusively taxed bill keeps tax and service separate', () => {
    const parts = allocateBill(
      'KWD',
      [source('s', {
        unitPrice: '10.000',
        taxes: [{ id: 'vat', included: false, amount: '0.500' }],
        serviceEligibleBase: '10.000',
      })],
      '0.000',
      equalRequest(2),
      false,
      '1.000',
    )
    expect(parts.map(part => part.subtotal)).toEqual(['5.000', '5.000'])
    expect(parts.map(part => part.taxAmount)).toEqual(['0.250', '0.250'])
    expect(parts.map(part => part.lines[0].total)).toEqual(['5.250', '5.250'])
    expect(parts.map(part => part.serviceAmount)).toEqual(['0.500', '0.500'])
    expect(parts.map(part => part.total)).toEqual(['5.750', '5.750'])
    expect(parts.map(part => part.lines[0].serviceEligibleBase)).toEqual(['5.000', '5.000'])
  })

  it('equal split over several sources sums every source into every part', () => {
    const parts = allocateBill(
      'KWD',
      [source('a', { unitPrice: '5.000', serviceEligibleBase: '5.000' }),
        source('b', { unitPrice: '3.000', serviceEligibleBase: '3.000' })],
      '0.000',
      equalRequest(2),
      false,
      '0.800',
    )
    expect(parts.map(part => part.subtotal)).toEqual(['4.000', '4.000'])
    expect(parts.map(part => part.serviceAmount)).toEqual(['0.400', '0.400'])
    expect(parts.map(part => part.total)).toEqual(['4.400', '4.400'])
    for (const part of parts) {
      expect(part.lines.map(item => item.grossAmount)).toEqual(['2.500', '1.500'])
      expect(part.lines.map(item => item.serviceEligibleBase)).toEqual(['2.500', '1.500'])
    }
  })

  it('equal split of a discounted source shares gross, discount and service', () => {
    const parts = allocateBill(
      'KWD',
      [source('a', { unitPrice: '6.000', discount: '1.000', serviceEligibleBase: '5.000' })],
      '0.000',
      equalRequest(2),
      false,
      '0.500',
    )
    expect(parts.map(part => part.subtotal)).toEqual(['3.000', '3.000'])
    expect(parts.map(part => part.discountAmount)).toEqual(['0.500', '0.500'])
    expect(parts.map(part => part.lines[0].grossAmount)).toEqual(['3.000', '3.000'])
    expect(parts.map(part => part.lines[0].discountAmount)).toEqual(['0.500', '0.500'])
    expect(parts.map(part => part.lines[0].total)).toEqual(['2.500', '2.500'])
    expect(parts.map(part => part.serviceAmount)).toEqual(['0.250', '0.250'])
    expect(parts.map(part => part.total)).toEqual(['2.750', '2.750'])
    expect(parts.map(part => part.lines[0].serviceEligibleBase)).toEqual(['2.500', '2.500'])
  })

  it('a gift card line carries zero service eligibility when merged with goods', () => {
    const parts = allocateBill(
      'KWD',
      [source('a', { unitPrice: '5.000', isGiftCard: true, serviceEligibleBase: '0.000' }),
        source('b', { unitPrice: '5.000', serviceEligibleBase: '5.000' })],
      '0.000',
      itemParts([line('a')], [line('b')]),
      false,
      '1.000',
    )
    expect(parts.map(part => part.serviceAmount)).toEqual(['0.000', '1.000'])
    expect(parts.map(part => part.total)).toEqual(['5.000', '6.000'])
    expect(parts.map(part => part.lines[0].serviceEligibleBase)).toEqual(['0.000', '5.000'])
  })

  it('refuses a gift card in an equal split and a fractional item move', () => {
    const gift = source('a', { quantity: 2, unitPrice: '5.000', isGiftCard: true, serviceEligibleBase: '0.000' })
    expect(splitFailure(() => allocateBill('KWD', [gift], '0.000', equalRequest(2), false, '0.000')).message)
      .toBe('SPLIT_GIFT_CARD')
    expect(splitFailure(() => allocateBill(
      'KWD',
      [gift],
      '0.000',
      itemParts([line('a', '0.500')], [line('a', '1.500')]),
      false,
      '0.000',
    )).message).toBe('SPLIT_GIFT_CARD')
  })

  it('a tracked bill with zero service still writes explicit service evidence', () => {
    const parts = allocateBill(
      'KWD',
      [source('a', { unitPrice: '6.000', serviceEligibleBase: '6.000' }),
        source('b', { unitPrice: '4.000', serviceEligibleBase: '4.000' })],
      '0.000',
      itemParts([line('a')], [line('b')]),
      false,
      '0.000',
    )
    expect('serviceAmount' in parts[0]).toBe(true)
    expect(parts.map(part => part.serviceAmount)).toEqual(['0.000', '0.000'])
    expect(parts.map(part => part.total)).toEqual(['6.000', '4.000'])
    expect(parts.map(part => part.lines[0].serviceEligibleBase)).toEqual(['6.000', '4.000'])
  })

  it('a legacy bill without a service snapshot keeps the pre-service shape', () => {
    const parts = allocateBill(
      'KWD',
      [source('a', { unitPrice: '6.000' }), source('b', { unitPrice: '4.000' })],
      '0.000',
      itemParts([line('a')], [line('b')]),
    )
    expect('serviceAmount' in parts[0]).toBe(false)
    expect('serviceEligibleBase' in parts[0].lines[0]).toBe(false)
    expect(parts.map(part => part.total)).toEqual(['6.000', '4.000'])
  })

  it('a manager merge into one part carries the full service and eligible bases', () => {
    const parts = allocateBill(
      'KWD',
      [source('a', { unitPrice: '6.000', serviceEligibleBase: '6.000' }),
        source('b', { unitPrice: '4.000', serviceEligibleBase: '4.000' })],
      '0.000',
      equalRequest(1),
      true,
      '1.000',
    )
    expect(parts).toHaveLength(1)
    expect(parts[0]).toMatchObject({ subtotal: '10.000', serviceAmount: '1.000', total: '11.000' })
    expect(parts[0].lines.map(item => item.serviceEligibleBase)).toEqual(['6.000', '4.000'])
  })
})

describe('residual split sources with service evidence', () => {
  it('preserves the service eligible base and redistributes the residual service', () => {
    const original = source('a', { quantity: 3, unitPrice: '2.000', serviceEligibleBase: '6.000' })
    const first = allocateBill('KWD', [original], '0.000', itemParts([line('a', '1')], [line('a', '2')]), false, '0.600')
    expect(first.map(part => part.serviceAmount)).toEqual(['0.200', '0.400'])
    expect(first.map(part => part.total)).toEqual(['2.200', '4.400'])

    const residualLine: ResidualLine = {
      restaurantOrderItemId: 'a',
      quantityNumerator: '2',
      quantityDenominator: '1',
      postingQuantity: '2.000',
      grossAmount: first[1].lines[0].grossAmount,
      discountAmount: first[1].lines[0].discountAmount,
      taxBreakdown: [],
      allocatedCost: null,
      serviceEligibleBase: first[1].lines[0].serviceEligibleBase ?? null,
    }
    const residual = residualSources('KWD', [original], [residualLine])
    expect(residual).toHaveLength(1)
    expect(residual[0]).toMatchObject({
      id: 'a', quantity: 3, unitPrice: '2.000', discount: '0.000', taxes: [],
      serviceEligibleBase: '4.000',
      residual: { numerator: '2', denominator: '1', gross: '4.000' },
    })

    const second = allocateBill('KWD', residual, '0.000', equalRequest(2), false, '0.400')
    expect(second.map(part => part.serviceAmount)).toEqual(['0.200', '0.200'])
    expect(second.map(part => part.total)).toEqual(['2.200', '2.200'])
    expect(second.map(part => part.lines[0].grossAmount)).toEqual(['2.000', '2.000'])
    expect(second.map(part => part.lines[0].serviceEligibleBase)).toEqual(['2.000', '2.000'])
    expect(sumMinor(second.map(part => part.serviceAmount), 'KWD')).toBe(toMinor('0.400', 'KWD'))
  })

  it('keeps the legacy residual shape when the accepted lines carry no service base', () => {
    const original = source('a', { quantity: 3, unitPrice: '2.000' })
    const first = allocateBill('KWD', [original], '0.000', itemParts([line('a', '1')], [line('a', '2')]))
    expect('serviceEligibleBase' in first[1].lines[0]).toBe(false)

    const residualLine: ResidualLine = {
      restaurantOrderItemId: 'a',
      quantityNumerator: '2',
      quantityDenominator: '1',
      postingQuantity: '2.000',
      grossAmount: '4.000',
      discountAmount: '0.000',
      taxBreakdown: [],
      allocatedCost: null,
      serviceEligibleBase: null,
    }
    const residual = residualSources('KWD', [original], [residualLine])
    expect('serviceEligibleBase' in residual[0]).toBe(false)
    const second = allocateBill('KWD', residual, '0.000', equalRequest(2))
    expect('serviceAmount' in second[0]).toBe(false)
    expect(second.map(part => part.total)).toEqual(['2.000', '2.000'])
  })

  it('aggregates repeated residual lines with their discount, taxes and service base', () => {
    const original = source('a', { quantity: 2, unitPrice: '1.500', serviceEligibleBase: '2.500' })
    const residualLine = (numerator: string, numeratorPart: string, tax: string, eligible: string): ResidualLine => ({
      restaurantOrderItemId: 'a',
      quantityNumerator: numerator,
      quantityDenominator: '2',
      postingQuantity: numeratorPart,
      grossAmount: '1.500',
      discountAmount: '0.100',
      taxBreakdown: [{ id: 'vat', included: false, amount: tax }],
      allocatedCost: null,
      serviceEligibleBase: eligible,
    })
    const residual = residualSources('KWD', [original], [
      residualLine('1', '0.500', '0.050', '1.250'),
      residualLine('1', '0.500', '0.025', '1.250'),
    ])
    expect(residual).toHaveLength(1)
    expect(residual[0]).toMatchObject({
      id: 'a', discount: '0.200', serviceEligibleBase: '2.500',
      taxes: [{ id: 'vat', included: false, amount: '0.075' }],
      residual: { numerator: '1', denominator: '1', gross: '3.000' },
    })
    expect(residual[0].cost).toBeNull()
  })
})

describe('allocation input guards', () => {
  it('refuses service amounts with sub-minor precision or malformed text', () => {
    const sources = [source('a', { unitPrice: '1.000', serviceEligibleBase: '1.000' })]
    expect(splitFailure(() => allocateBill('SAR', sources, '0.000', equalRequest(2), false, '0.751')).message)
      .toBe('SPLIT_PRECISION')
    expect(splitFailure(() => allocateBill('SAR', sources, '0.001', equalRequest(2))).message)
      .toBe('SPLIT_PRECISION')
    for (const bad of ['0.0001', 'abc', '-1.000', '']) {
      expect(splitFailure(() => allocateBill('KWD', sources, '0.000', equalRequest(2), false, bad)).message)
        .toBe('INVALID_SPLIT')
    }
  })

  it('refuses duplicate sources, incomplete coverage and zero-total equal parts', () => {
    expect(splitFailure(() => allocateBill(
      'KWD',
      [source('a', { unitPrice: '1.000', serviceEligibleBase: '1.000' }),
        source('a', { unitPrice: '1.000', serviceEligibleBase: '1.000' })],
      '0.000', equalRequest(2), false, '0.000',
    )).message).toBe('INVALID_SPLIT')
    expect(splitFailure(() => allocateBill(
      'KWD',
      [source('a', { quantity: 3, unitPrice: '1.000', serviceEligibleBase: '3.000' })],
      '0.000', itemParts([line('a')], [line('a')]), false, '0.000',
    )).message).toBe('SPLIT_COVERAGE')
    expect(splitFailure(() => allocateBill(
      'KWD',
      [source('a', { unitPrice: '1.000', serviceEligibleBase: '1.000' })],
      '0.000', equalRequest(1), false, '0.000',
    )).message).toBe('INVALID_SPLIT')
    expect(splitFailure(() => allocateBill(
      'KWD',
      [source('a', { unitPrice: '0.001', serviceEligibleBase: '0.001' })],
      '0.000', equalRequest(2), false, '0.000',
    )).message).toBe('SPLIT_TOO_SMALL')
  })
})

const currencies = ['KWD', 'BHD', 'OMR', 'SAR', 'AED', 'QAR'] as const

const matrixScenarios = [
  {
    name: 'item 6 + 4 with 1 service',
    sources: () => [
      source('a', { unitPrice: '6.000', serviceEligibleBase: '6.000' }),
      source('b', { unitPrice: '4.000', serviceEligibleBase: '4.000' }),
    ],
    request: itemParts([line('a')], [line('b')]),
    service: '1.000',
    expectedService: ['0.600', '0.400'],
    expectedTotals: ['6.600', '4.400'],
    eligibleTotal: '10.000',
  },
  {
    name: 'item quantity 2 with 2 service',
    sources: () => [source('a', { quantity: 2, unitPrice: '5.000', serviceEligibleBase: '10.000' })],
    request: itemParts([line('a')], [line('a')]),
    service: '2.000',
    expectedService: ['1.000', '1.000'],
    expectedTotals: ['6.000', '6.000'],
    eligibleTotal: '10.000',
  },
  {
    name: 'equal halves of 10 with 1 service',
    sources: () => [source('s', { unitPrice: '10.000', serviceEligibleBase: '10.000' })],
    request: equalRequest(2),
    service: '1.000',
    expectedService: ['0.500', '0.500'],
    expectedTotals: ['5.500', '5.500'],
    eligibleTotal: '10.000',
  },
  {
    name: 'equal quarters of 8 with 2 service',
    sources: () => [source('s', { unitPrice: '8.000', serviceEligibleBase: '8.000' })],
    request: equalRequest(4),
    service: '2.000',
    expectedService: ['0.500', '0.500', '0.500', '0.500'],
    expectedTotals: ['2.500', '2.500', '2.500', '2.500'],
    eligibleTotal: '8.000',
  },
  {
    name: 'item discount 5 + 4 with 0.900 service',
    sources: () => [
      source('a', { unitPrice: '6.000', discount: '1.000', serviceEligibleBase: '5.000' }),
      source('b', { unitPrice: '4.000', serviceEligibleBase: '4.000' }),
    ],
    request: itemParts([line('a')], [line('b')]),
    service: '0.900',
    expectedService: ['0.500', '0.400'],
    expectedTotals: ['5.500', '4.400'],
    eligibleTotal: '9.000',
  },
] as const

const matrixCases = currencies.flatMap(currency =>
  matrixScenarios.map(scenario => [currency, scenario.name, scenario] as const))

describe('allocation across supported currencies', () => {
  it.each(matrixCases)('%s %s conserves service and eligible base', (currency, _name, scenario) => {
    const parts = allocateBill(
      currency,
      scenario.sources(),
      fromMinor(BigInt(0), currency),
      scenario.request,
      false,
      scenario.service,
    )
    expect(parts.map(part => part.serviceAmount)).toEqual(scenario.expectedService)
    expect(parts.map(part => part.total)).toEqual(scenario.expectedTotals)
    expect(sumMinor(parts.map(part => part.serviceAmount), currency))
      .toBe(toMinor(scenario.service, currency))
    const eligibleMinor = parts.flatMap(part => part.lines)
      .reduce((total, item) => total + toMinor(item.serviceEligibleBase ?? '0', currency), BigInt(0))
    expect(eligibleMinor).toBe(toMinor(scenario.eligibleTotal, currency))
  })
})
