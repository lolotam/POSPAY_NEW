import {
  cumulativeEligibleServiceReturned,
  eligibleGoodsLineBase,
  originalServiceChargeEvidence,
  serviceChargeEntitlementForReturn,
  sumPriorServiceReversals,
  SERVICE_CHARGE_LINE_KIND,
  type ServiceChargeLineLike,
} from '../service-charge-return'

const CURRENCY = 'KWD'

function goods(overrides: Partial<ServiceChargeLineLike> = {}): ServiceChargeLineLike {
  return {
    id: 'line-1',
    itemId: 'item-1',
    itemName: 'Burger',
    unitPrice: '10.000',
    quantity: '1',
    total: '10.000',
    discount: '0.000',
    taxAmount: '0.000',
    lineKind: 'goods',
    serviceEligibleBase: '10.000',
    ...overrides,
  }
}

function serviceLine(amount: string, id = 'service-line'): ServiceChargeLineLike {
  return {
    id,
    itemId: null,
    itemName: 'Service charge',
    unitPrice: amount,
    quantity: '1.000',
    total: amount,
    discount: '0.000',
    taxAmount: '0.000',
    lineKind: SERVICE_CHARGE_LINE_KIND,
    serviceEligibleBase: null,
  }
}

function returnLine(quantity: string, overrides: Partial<ServiceChargeLineLike> = {}): ServiceChargeLineLike {
  return {
    id: 'return-line',
    itemId: 'item-1',
    itemName: 'Burger',
    unitPrice: '10.000',
    quantity,
    total: '0.000',
    originalSaleItemId: 'line-1',
    lineKind: 'goods',
    ...overrides,
  }
}

const TEN_PERCENT_SALE = {
  servicePolicyRevision: 1,
  serviceRateBps: 1000,
  serviceBase: '10.000',
  serviceAmount: '1.000',
  serviceRemovalId: null,
}

describe('stored-line service evidence', () => {
  it('reads the single positive stored service line as the ceiling and header evidence', () => {
    const evidence = originalServiceChargeEvidence({
      originalSale: TEN_PERCENT_SALE,
      originalLines: [goods(), serviceLine('1.000', 'svc-1')],
      currency: CURRENCY,
    })
    expect(evidence).toMatchObject({
      hasPositiveService: true,
      originalService: '1.000',
      originalBase: '10.000',
      originalRateBps: 1000,
      originalPolicyRevision: 1,
      originalRemovalId: null,
      serviceLineId: 'svc-1',
    })
    expect(evidence.goodsLines).toHaveLength(1)
    expect(evidence.goodsLines[0].id).toBe('line-1')
  })

  it('treats a removed or zero-service sale as no reversible service', () => {
    const removed = originalServiceChargeEvidence({
      originalSale: { ...TEN_PERCENT_SALE, serviceAmount: '0.000', serviceRemovalId: 'removal-1' },
      originalLines: [goods(), serviceLine('0.000', 'svc-1')],
      currency: CURRENCY,
    })
    expect(removed.hasPositiveService).toBe(false)
    expect(removed.originalService).toBe('0.000')
    expect(removed.originalRemovalId).toBe('removal-1')
    expect(() => originalServiceChargeEvidence({
      originalSale: TEN_PERCENT_SALE,
      originalLines: [goods()],
      currency: CURRENCY,
    })).toThrow('SERVICE_CHARGE_MISMATCH')
  })

  it('derives a missing header base from the stored merchandise bases', () => {
    const evidence = originalServiceChargeEvidence({
      originalSale: { ...TEN_PERCENT_SALE, serviceBase: null },
      originalLines: [
        goods({ id: 'a', serviceEligibleBase: '4.000', total: '4.000' }),
        goods({ id: 'b', serviceEligibleBase: null, total: '6.500', taxAmount: '0.500' }),
        serviceLine('1.000', 'svc-1'),
      ],
      currency: CURRENCY,
    })
    expect(evidence.originalBase).toBe('10.000')
  })

  it('uses the stored eligible base and refuses a service line as merchandise', () => {
    expect(eligibleGoodsLineBase(goods({ serviceEligibleBase: '1.675', total: '2.000' }), CURRENCY))
      .toBe('1.675')
    expect(eligibleGoodsLineBase(serviceLine('1.000'), CURRENCY)).toBe('0.000')
    expect(eligibleGoodsLineBase(
      goods({ serviceEligibleBase: null, unitPrice: '2.000', total: '1.750', discount: '0.250', taxAmount: '0.000',
        taxBreakdown: [{ amount: '0.075', includedInPrice: true }] }),
      CURRENCY,
    )).toBe('1.675')
    expect(eligibleGoodsLineBase(
      goods({ serviceEligibleBase: null, total: '1.000', taxAmount: '2.000' }),
      CURRENCY,
    )).toBe('0.000')
  })
})

describe('cumulative eligible service returned', () => {
  it('excludes service lines and awards goods by original line identity', () => {
    const original = [goods({ id: 'line-1', quantity: '2', unitPrice: '3.000', total: '6.000', serviceEligibleBase: '6.000' }),
      goods({ id: 'line-2', itemId: 'item-2', itemName: 'Fries', quantity: '1', unitPrice: '4.000', total: '4.000', serviceEligibleBase: '4.000' }),
      serviceLine('1.000', 'svc-1')]
    const prior = [returnLine('-1', { originalSaleItemId: 'line-1', itemId: 'item-1', itemName: 'Burger',
      unitPrice: '3.000', total: '-3.000' })]
    const current = [returnLine('-1', { originalSaleItemId: 'line-1', itemId: 'item-1', itemName: 'Burger',
      unitPrice: '3.000', total: '-3.000' }), serviceLine('-0.500', 'return-svc')]
    const result = cumulativeEligibleServiceReturned({
      originalLines: original,
      priorReturnLines: prior,
      currentReturnLines: current,
      currency: CURRENCY,
    })
    expect(result.before).toBe('3.000')
    expect(result.current).toBe('3.000')
    expect(result.after).toBe('6.000')
    expect(result.hasReturnedQuantity).toBe(true)
    expect(result.allGoodsReturned).toBe(false)
  })

  it('ignores a return that only names the service line', () => {
    const result = cumulativeEligibleServiceReturned({
      originalLines: [goods(), serviceLine('1.000', 'svc-1')],
      priorReturnLines: [],
      currentReturnLines: [serviceLine('-1.000', 'return-svc')],
      currency: CURRENCY,
    })
    expect(result.after).toBe('0.000')
    expect(result.hasReturnedQuantity).toBe(false)
    expect(result.allGoodsReturned).toBe(false)
  })
})

describe('service charge entitlement for a linked return', () => {
  it('produces AC-031 reversals of 0.333, 0.334 and 0.333 on three equal returns', () => {
    const originalLines = [goods({ quantity: '3', unitPrice: '3.000', total: '9.000', serviceEligibleBase: '9.000' }),
      serviceLine('1.000', 'svc-1')]
    const originalSale = {
      servicePolicyRevision: 1,
      serviceRateBps: 1000,
      serviceBase: '9.000',
      serviceAmount: '1.000',
      serviceRemovalId: null,
    }
    const evidence = originalServiceChargeEvidence({ originalSale, originalLines, currency: CURRENCY })
    const prior: ServiceChargeLineLike[] = []
    const reversals: string[] = []
    let priorReversals = '0.000'
    for (let index = 0; index < 3; index += 1) {
      const current = [returnLine('-1', { unitPrice: '3.000', total: '-3.000' })]
      const entitlement = serviceChargeEntitlementForReturn({
        evidence,
        originalLines,
        priorReturnLines: prior,
        currentReturnLines: current,
        priorReversals,
        currency: CURRENCY,
      })
      reversals.push(entitlement.currentReversal)
      priorReversals = sumPriorServiceReversals(
        reversals.map((serviceAmount) => ({ serviceAmount })),
        CURRENCY,
      )
      prior.push(...current.map((line) => ({ ...line, id: 'return-' + index })))
    }
    expect(reversals).toEqual(['0.333', '0.334', '0.333'])
    expect(priorReversals).toBe('1.000')
  })

  it('produces AC-030 reversals of 0.400 then 0.600 independently of the current rate', () => {
    const originalLines = [goods({ quantity: '10', unitPrice: '1.000', total: '10.000', serviceEligibleBase: '10.000' }),
      serviceLine('1.000', 'svc-1')]
    const evidence = originalServiceChargeEvidence({
      originalSale: TEN_PERCENT_SALE,
      originalLines,
      currency: CURRENCY,
    })
    const first = serviceChargeEntitlementForReturn({
      evidence,
      originalLines,
      priorReturnLines: [],
      currentReturnLines: [returnLine('-4', { unitPrice: '1.000', total: '-4.000' })],
      priorReversals: '0.000',
      currency: CURRENCY,
    })
    expect(first.currentReversal).toBe('0.400')
    expect(first.eligibleReturnedAfter).toBe('4.000')
    const second = serviceChargeEntitlementForReturn({
      evidence,
      originalLines,
      priorReturnLines: [returnLine('-4', { unitPrice: '1.000', total: '-4.000' })],
      currentReturnLines: [returnLine('-6', { unitPrice: '1.000', total: '-6.000' })],
      priorReversals: '0.400',
      currency: CURRENCY,
    })
    expect(second.currentReversal).toBe('0.600')
    expect(second.entitled).toBe('1.000')
    expect(second.allGoodsReturned).toBe(true)
  })

  it('releases a zero-base split service only on the final eligible return', () => {
    const originalLines = [goods({ quantity: '1', unitPrice: '0.000', total: '0.000', serviceEligibleBase: '0.000' }),
      serviceLine('0.334', 'svc-1')]
    const evidence = originalServiceChargeEvidence({
      originalSale: {
        servicePolicyRevision: 1, serviceRateBps: 1000, serviceBase: '0.000',
        serviceAmount: '0.334', serviceRemovalId: null,
      },
      originalLines,
      currency: CURRENCY,
    })
    expect(evidence.originalBase).toBe('0.000')
    const partial = serviceChargeEntitlementForReturn({
      evidence,
      originalLines,
      priorReturnLines: [],
      currentReturnLines: [returnLine('-0.500', { unitPrice: '0.000', total: '0.000' })],
      priorReversals: '0.000',
      currency: CURRENCY,
    })
    expect(partial.currentReversal).toBe('0.000')
    const final = serviceChargeEntitlementForReturn({
      evidence,
      originalLines,
      priorReturnLines: [returnLine('-0.500', { unitPrice: '0.000', total: '0.000' })],
      currentReturnLines: [returnLine('-0.500', { unitPrice: '0.000', total: '0.000' })],
      priorReversals: '0.000',
      currency: CURRENCY,
    })
    expect(final.allGoodsReturned).toBe(true)
    expect(final.currentReversal).toBe('0.334')
  })

  it('never reverses more than the remaining stored service', () => {
    const originalLines = [goods(), serviceLine('1.000', 'svc-1')]
    const evidence = originalServiceChargeEvidence({
      originalSale: TEN_PERCENT_SALE,
      originalLines,
      currency: CURRENCY,
    })
    const alreadyReversed = serviceChargeEntitlementForReturn({
      evidence,
      originalLines,
      priorReturnLines: [],
      currentReturnLines: [returnLine('-1')],
      priorReversals: '1.000',
      currency: CURRENCY,
    })
    expect(alreadyReversed.entitled).toBe('1.000')
    expect(alreadyReversed.currentReversal).toBe('0.000')
  })

  it('returns zero for a goods-only sale', () => {
    const originalLines = [goods()]
    const evidence = originalServiceChargeEvidence({
      originalSale: { ...TEN_PERCENT_SALE, serviceAmount: '0.000', serviceRateBps: 0, serviceBase: '0.000' },
      originalLines,
      currency: CURRENCY,
    })
    const entitlement = serviceChargeEntitlementForReturn({
      evidence,
      originalLines,
      priorReturnLines: [],
      currentReturnLines: [returnLine('-1')],
      priorReversals: '0.000',
      currency: CURRENCY,
    })
    expect(entitlement.currentReversal).toBe('0.000')
    expect(entitlement.entitled).toBe('0.000')
  })
})

describe('sumPriorServiceReversals', () => {
  it('sums the absolute stored service reversal of effective returns', () => {
    expect(sumPriorServiceReversals([], CURRENCY)).toBe('0.000')
    expect(sumPriorServiceReversals([
      { serviceAmount: '0.400' },
      { serviceAmount: '-0.333' },
      { serviceAmount: null },
    ], CURRENCY)).toBe('0.733')
  })
})
