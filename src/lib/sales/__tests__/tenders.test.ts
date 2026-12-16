/**
 * The tenders of a sale and the split of a refund (station 3.4).
 *
 * The rules of the split of a refund (decision D3) are the rules of the
 * server: the cashier chooses the split, the server checks it against what is
 * left of every tender of the original sale.
 */

import {
  computeRefundableTenders,
  computeReturnRefundPlan,
  planTenders,
  planSplitTenders,
  saleRefundRows,
  splitRefundByTender,
  validateRefundSplit,
} from '@/lib/sales/tenders'

const KWD = 'KWD'

describe('split collections', () => {
  const input = { total: '2.000', creditUsed: '0', currency: KWD, customerId: 'customer' }
  it('uses customer credit admission for a partial collection without inventing a payment',()=>{
    const partial={currency:'KWD',total:'3.250',creditUsed:'0.250',customerId:'member',tenders:[{method:'cash',amount:'1.000'}]}
    expect(planSplitTenders(partial,'issue')).toMatchObject({ok:true,plan:{moneyTotal:'1.000',onAccountTotal:'2.000',change:'0.000'}})
    expect(planSplitTenders({...partial,customerId:null,creditUsed:'0'},'issue')).toMatchObject({ok:false})
  })
  it('permits on-account only at issue and keeps change separate', () => {
    const tenders = [{ method: 'credit', amount: '1' }, { method: 'cash', amount: '1' }]
    expect(planSplitTenders({ ...input, tenders: [{ method: 'cash', amount: '3' }] }, 'issue'))
      .toMatchObject({ ok: true, plan: { change: '1.000' } })
    expect(planSplitTenders({ ...input, tenders }, 'issue')).toMatchObject({ ok: true })
    expect(planSplitTenders({ ...input, tenders }, 'later')).toMatchObject({ ok: false })
    expect(planSplitTenders({ ...input, customerId: null, tenders }, 'issue')).toMatchObject({ ok: false })
  })
  it('bounds tender count and refuses unsupported later operations', () => {
    const tenders = Array(20).fill({ method: 'cash', amount: '0.100' })
    expect(planSplitTenders({ ...input, tenders }, 'issue')).toMatchObject({ ok: true })
    expect(planSplitTenders({ ...input, tenders: [...tenders, tenders[0]] }, 'issue')).toMatchObject({ ok: false })
    for (const method of ['gift_card', 'online', 'credit']) {
      expect(planSplitTenders({ ...input, tenders: [{ method, amount: '2' }] }, 'later')).toMatchObject({ ok: false })
    }
  })
})

describe('the tenders that can still be refunded', () => {
  it('takes the change out of the cash and what was refunded off the method', () => {
    const result = computeRefundableTenders({
      rows: [
        { method: 'cash', amount: '20.000' },
        { method: 'card', amount: '10.000' },
      ],
      saleTotal: '25.000',
      creditedOverpayment: '0.000',
      refundedByMethod: [{ method: 'card', amount: '4.000' }],
      currency: KWD,
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.change).toBe('5.000')
    expect(result.tenders).toEqual([
      { method: 'cash', amount: '15.000', refunded: '0.000', refundable: '15.000' },
      { method: 'card', amount: '10.000', refunded: '4.000', refundable: '6.000' },
    ])
  })

  it('refuses a sale whose rows do not add up', () => {
    const result = computeRefundableTenders({
      rows: [
        { method: 'cash', amount: '5.000' },
        { method: 'card', amount: '10.000' },
      ],
      saleTotal: '8.000',
      creditedOverpayment: '0.000',
      refundedByMethod: [],
      currency: KWD,
    })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('SALE_PAYMENTS_INCONSISTENT')
  })
})

describe('the plan of the tenders', () => {
  it('refuses a sale that is put on the account of a customer and gives change', () => {
    const result = planTenders({
      tenders: [
        { method: 'cash', amount: '20.000' },
        { method: 'credit', amount: '10.000' },
      ],
      total: '20.000',
      creditUsed: '0.000',
      currency: KWD,
    })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('CHANGE_WITH_ON_ACCOUNT')
  })

  it('accepts a sale that is put on the account of a customer without change', () => {
    const result = planTenders({
      tenders: [
        { method: 'cash', amount: '10.000' },
        { method: 'credit', amount: '10.000' },
      ],
      total: '20.000',
      creditUsed: '0.000',
      currency: KWD,
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.plan.change).toBe('0.000')
    expect(result.plan.onAccountTotal).toBe('10.000')
    expect(result.plan.netMoneyReceived).toBe('10.000')
  })
})

describe('the split the cashier chose', () => {
  const refundableTenders = [
    { method: 'cash', amount: '15.000', refunded: '0.000', refundable: '15.000' },
    { method: 'card', amount: '10.000', refunded: '0.000', refundable: '10.000' },
  ]

  it('accepts a split that adds up and stays inside every tender', () => {
    const checked = validateRefundSplit({
      shares: [
        { method: 'cash', amount: '12.500' },
        { method: 'card', amount: '7.500' },
      ],
      refundableTenders,
      refundAmount: '20.000',
      currency: KWD,
    })

    expect(checked.ok).toBe(true)
  })

  it('refuses a share that is more than what is left of the tender', () => {
    const checked = validateRefundSplit({
      shares: [
        { method: 'cash', amount: '16.000' },
        { method: 'card', amount: '4.000' },
      ],
      refundableTenders,
      refundAmount: '20.000',
      currency: KWD,
    })

    expect(checked.ok).toBe(false)
    if (checked.ok) return
    expect(checked.error.code).toBe('REFUND_SPLIT_OVER_CAP')
  })

  it('refuses a split that does not add up to the refund', () => {
    const checked = validateRefundSplit({
      shares: [
        { method: 'cash', amount: '12.500' },
        { method: 'card', amount: '7.000' },
      ],
      refundableTenders,
      refundAmount: '20.000',
      currency: KWD,
    })

    expect(checked.ok).toBe(false)
    if (checked.ok) return
    expect(checked.error.code).toBe('REFUND_SPLIT_TOTAL_MISMATCH')
  })

  it('refuses a method the sale was not paid with', () => {
    const checked = validateRefundSplit({
      shares: [{ method: 'knet', amount: '20.000' }],
      refundableTenders,
      refundAmount: '20.000',
      currency: KWD,
    })

    expect(checked.ok).toBe(false)
    if (checked.ok) return
    expect(checked.error.code).toBe('REFUND_SPLIT_UNKNOWN_METHOD')
  })

  it('refuses a method that is split over two shares', () => {
    const checked = validateRefundSplit({
      shares: [
        { method: 'cash', amount: '15.000' },
        { method: 'cash', amount: '5.000' },
      ],
      refundableTenders,
      refundAmount: '20.000',
      currency: KWD,
    })

    expect(checked.ok).toBe(false)
    if (checked.ok) return
    expect(checked.error.code).toBe('REFUND_SPLIT_DUPLICATE_METHOD')
  })

  it('drops a share that carries no money', () => {
    const checked = validateRefundSplit({
      shares: [
        { method: 'cash', amount: '20.000' },
        { method: 'card', amount: '0.000' },
      ],
      refundableTenders: [
        { method: 'cash', amount: '20.000', refunded: '0.000', refundable: '20.000' },
        { method: 'card', amount: '10.000', refunded: '0.000', refundable: '10.000' },
      ],
      refundAmount: '20.000',
      currency: KWD,
    })

    expect(checked.ok).toBe(true)
    if (!checked.ok) return
    expect(checked.shares).toEqual([{ method: 'cash', amount: '20.000' }])
  })
})


describe('the plan of a return (station 3.4, decision D4)', () => {
  it('pays back only the money that was handed over and leaves the rest on the receivable', () => {
    const result = computeReturnRefundPlan({
      // 10.000 = 4.000 cash + 6.000 on the account of the customer.
      rows: [{ method: 'cash', amount: '4.000' }],
      saleTotal: '10.000',
      creditedOverpayment: '0.000',
      refundedByMethod: [],
      // The customer still owes the 6.000 that was on account.
      receivableOutstanding: '6.000',
      returnTotal: '10.000',
      currency: KWD,
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.plan.refundableMoneyTotal).toBe('4.000')
    expect(result.plan.moneyTotal).toBe('4.000')
    expect(result.plan.nonMoneyTotal).toBe('6.000')
    expect(result.plan.receivableTotal).toBe('6.000')
    expect(result.plan.storeCreditTotal).toBe('0.000')
  })

  it('gives the rest of a settled sale to the store credit of the customer', () => {
    const result = computeReturnRefundPlan({
      rows: [{ method: 'cash', amount: '4.000' }],
      saleTotal: '10.000',
      creditedOverpayment: '0.000',
      refundedByMethod: [],
      // The sale is settled: the customer owes nothing on it.
      receivableOutstanding: '0.000',
      returnTotal: '10.000',
      currency: KWD,
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.plan.moneyTotal).toBe('4.000')
    expect(result.plan.receivableTotal).toBe('0.000')
    expect(result.plan.storeCreditTotal).toBe('6.000')
  })

  it('pays no money out for a sale that was paid on account only', () => {
    const result = computeReturnRefundPlan({
      rows: [],
      saleTotal: '10.000',
      creditedOverpayment: '0.000',
      refundedByMethod: [],
      receivableOutstanding: '10.000',
      returnTotal: '10.000',
      currency: KWD,
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.plan.tenders).toEqual([])
    expect(result.plan.moneyTotal).toBe('0.000')
    expect(result.plan.receivableTotal).toBe('10.000')
    expect(result.plan.storeCreditTotal).toBe('0.000')
  })

  it('never pays back the store credit of the customer as money', () => {
    const result = computeReturnRefundPlan({
      // The sale was paid with the store credit of the customer.
      rows: [{ method: 'credit', amount: '10.000' }],
      saleTotal: '10.000',
      creditedOverpayment: '0.000',
      refundedByMethod: [],
      receivableOutstanding: '0.000',
      returnTotal: '10.000',
      currency: KWD,
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.plan.tenders).toEqual([])
    expect(result.plan.moneyTotal).toBe('0.000')
    expect(result.plan.storeCreditTotal).toBe('10.000')
  })

  it('pays back the money of a sale that was paid without a tender list', () => {
    const result = computeReturnRefundPlan({
      // The sale has no payment row: the money of the sale is in its header,
      // the way the engine of the shift reads it.
      rows: [],
      saleTotal: '2.150',
      creditedOverpayment: '0.000',
      refundedByMethod: [],
      receivableOutstanding: '0.000',
      headerPaymentMethod: 'cash',
      headerPaidAmount: '2.150',
      returnTotal: '0.720',
      currency: KWD,
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.plan.tenders).toEqual([
      { method: 'cash', amount: '2.150', refunded: '0.000', refundable: '2.150' },
    ])
    expect(result.plan.moneyTotal).toBe('0.720')
  })
})

describe('the proportional prefill of the split', () => {
  it('puts the remainder of the rounding on the last tender', () => {
    const shares = splitRefundByTender(
      '10.000',
      [
        { method: 'cash', amount: '3.333' },
        { method: 'card', amount: '6.667' },
      ],
      KWD,
    )

    expect(shares.map((share) => share.amount).join(',')).toBe('3.333,6.667')
  })

  it('drops a share that the rounding brought to zero', () => {
    const shares = splitRefundByTender(
      '0.001',
      [
        { method: 'cash', amount: '10.000' },
        { method: 'card', amount: '10.000' },
      ],
      KWD,
    )

    expect(shares).toEqual([{ method: 'cash', amount: '0.001' }])
  })
})


describe('the tenders a return can pay back (fix round 8)', () => {
  it('never pays back more than the receipt settled of the invoice', () => {
    // 96.000 of the invoice were paid with the store credit of the
    // customer, and the 100.000 of cash settled the 4.000 that were left:
    // 96.000 of the receipt were credited to the customer. A return pays
    // back 4.000 of cash, not 100.000.
    const result = computeRefundableTenders({
      rows: [
        { method: 'credit', amount: '96.000', appliedAmount: '96.000' },
        { method: 'cash', amount: '100.000', appliedAmount: '4.000' },
      ],
      saleTotal: '100.000',
      creditedOverpayment: '96.000',
      refundedByMethod: [],
      currency: KWD,
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.tenders).toEqual([
      { method: 'cash', amount: '4.000', refunded: '0.000', refundable: '4.000' },
    ])
  })

  it('keeps the money a sale was paid with before the tenders existed', () => {
    // 4.000 in cash were paid before the tenders existed, and 6.000 with
    // the card after: both are tenders of the sale.
    const rows = saleRefundRows({
      rows: [{ method: 'card', amount: '6.000' }],
      headerPaymentMethod: 'cash',
      headerPaidAmount: '10.000',
      legacyHeaderAmount: '4.000',
      currency: KWD,
    })

    expect(rows).toEqual([
      { method: 'cash', amount: '4.000' },
      { method: 'card', amount: '6.000' },
    ])
  })

  it('falls back to the header of a sale that carries no payment row', () => {
    const rows = saleRefundRows({
      rows: [],
      headerPaymentMethod: 'cash',
      headerPaidAmount: '4.000',
      currency: KWD,
    })

    expect(rows).toEqual([{ method: 'cash', amount: '4.000' }])
  })
})
