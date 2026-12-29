/**
 * The quantity of a return line, from the request to the exhaustion of the line
 * of the original sale (station 4.5, section 1.6, prior critique finding 3).
 *
 * Every quantity here is an integer number of thousandths. A float cannot carry
 * the last 0.100 of a line of 0.300: 0.300 - 0.200 is 0.09999999999999998, so
 * the last return of a fractional line was refused as more than what was left.
 */

import { computeReturnAmount, type ReturnCartLine, type ReturnSourceLine } from '../return-amount'

const LINE_ID = 'a0000000-0000-4000-8000-000000000001'
const ITEM_ID = 'b0000000-0000-4000-8000-000000000001'

function originalLine(quantity: string): ReturnSourceLine {
  return {
    id: LINE_ID,
    itemId: ITEM_ID,
    itemName: 'Service',
    unitPrice: '1.000',
    quantity,
    // The stored total of the line is what the line was sold for, not the price of
    // one unit: a return prorates the stored line by the quantity.
    total: quantity,
    discount: '0.000',
    taxAmount: '0.000',
    taxBreakdown: null,
    originalSaleItemId: null,
  }
}

function postedReturnLine(quantity: string): ReturnSourceLine {
  return {
    id: 'c0000000-0000-4000-8000-000000000001',
    itemId: ITEM_ID,
    itemName: 'Service',
    unitPrice: '1.000',
    quantity: `-${quantity}`,
    total: `-${quantity}`,
    discount: '0.000',
    taxAmount: '0.000',
    taxBreakdown: null,
    originalSaleItemId: LINE_ID,
  }
}

function cartLine(quantity: number): ReturnCartLine {
  return {
    itemId: ITEM_ID,
    name: 'Service',
    unitPrice: '1.000',
    quantity,
    originalSaleItemId: LINE_ID,
  }
}

describe('computeReturnAmount with fractional quantities', () => {
  it('accepts the last 0.100 of a line of 0.300 after a return of 0.200', () => {
    const result = computeReturnAmount({
      originalTotal: '0.300',
      originalSubtotal: '0.300',
      originalDiscount: '0.000',
      originalLines: [originalLine('0.300')],
      existingReturns: [{ total: '0.200', discountAmount: '0.000' }],
      existingReturnLines: [postedReturnLine('0.200')],
      cartLines: [cartLine(-0.1)],
      currency: 'KWD',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.amount.lines[0].expanded.quantity).toBe(-0.1)
    expect(result.amount.subtotal).toBe('0.100')
  })

  it('accepts the third return of 0.100 of a line of 0.300', () => {
    const result = computeReturnAmount({
      originalTotal: '0.300',
      originalSubtotal: '0.300',
      originalDiscount: '0.000',
      originalLines: [originalLine('0.300')],
      existingReturns: [
        { total: '0.100', discountAmount: '0.000' },
        { total: '0.100', discountAmount: '0.000' },
      ],
      existingReturnLines: [postedReturnLine('0.100'), postedReturnLine('0.100')],
      cartLines: [cartLine(-0.1)],
      currency: 'KWD',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.amount.lines[0].expanded.quantity).toBe(-0.1)
  })

  it('attributes a posted return that carries no original line by item and price', () => {
    const historical = postedReturnLine('0.200')
    historical.originalSaleItemId = null

    const result = computeReturnAmount({
      originalTotal: '0.300',
      originalSubtotal: '0.300',
      originalDiscount: '0.000',
      originalLines: [originalLine('0.300')],
      existingReturns: [{ total: '0.200', discountAmount: '0.000' }],
      existingReturnLines: [historical],
      cartLines: [cartLine(-0.1)],
      currency: 'KWD',
    })

    expect(result.ok).toBe(true)
  })

  it('still refuses a return of more than what is left of the line', () => {
    const result = computeReturnAmount({
      originalTotal: '0.300',
      originalSubtotal: '0.300',
      originalDiscount: '0.000',
      originalLines: [originalLine('0.300')],
      existingReturns: [{ total: '0.200', discountAmount: '0.000' }],
      existingReturnLines: [postedReturnLine('0.200')],
      cartLines: [cartLine(-0.2)],
      currency: 'KWD',
    })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('RETURN_ITEM_OVER_QUANTITY')
  })

  it('refuses a quantity that the column cannot store', () => {
    const result = computeReturnAmount({
      originalTotal: '0.300',
      originalSubtotal: '0.300',
      originalDiscount: '0.000',
      originalLines: [originalLine('0.300')],
      existingReturns: [],
      existingReturnLines: [],
      cartLines: [cartLine(-0.0001)],
      currency: 'KWD',
    })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('RETURN_QUANTITY_NOT_REPRESENTABLE')
  })

  it('reads the stored quantity as decimal text and keeps the quantity a number', () => {
    const result = computeReturnAmount({
      originalTotal: '0.300',
      originalSubtotal: '0.300',
      originalDiscount: '0.000',
      originalLines: [originalLine('0.300')],
      existingReturns: [],
      existingReturnLines: [],
      cartLines: [cartLine(-0.1)],
      currency: 'KWD',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(typeof result.amount.lines[0].expanded.quantity).toBe('number')
    expect(result.amount.lines[0].expanded.quantity).toBe(-0.1)
  })
})


import {computeSplitReturn,remainingShare,type SplitRefundBasis,type Restored} from '../split-return'
it('exhausts a third exactly after two sixths, independent of the sibling invoice',()=>{
  const basis:SplitRefundBasis={invoice:{total:'3.333',restaurantAllocatedTotal:'3.333',restaurantAllocatedTip:'0',restaurantReceiptEvidence:null},
    items:[{id:'line',itemId:ITEM_ID,itemName:'Soup',quantity:'0.333',restaurantBillPartLineId:'part-line',
      serialNumberIds:null,unitPrice:'10',taxTemplateId:null}],
    allocations:[{id:'part-line',quantityNumerator:'1',quantityDenominator:'3',total:'3.333',taxAmount:'0',
      discountAmount:'0',taxBreakdown:[],allocatedCost:null}],history:[]}
  const sixth={originalSaleItemId:'line',restaurantReturnQuantityNumerator:'1',restaurantReturnQuantityDenominator:'6'}
  basis.history.push({...sixth,originalSaleItemId:'sibling'},sixth)
  expect(remainingShare(basis,'line')).toEqual({numerator:'1',denominator:'6'})
  basis.history.push(sixth)
  expect(remainingShare(basis,'line')).toBeUndefined()
})

it('reconstructs two gross fils, one discount fil and a final tip without reversing a posted unit twice',()=>{
  const invoice={total:'0.002',restaurantAllocatedTotal:'0.002',restaurantAllocatedTip:'0.001',restaurantReceiptEvidence:null}
  const item={id:'line',itemId:ITEM_ID,itemName:'Tea',quantity:'0.001',restaurantBillPartLineId:'share',
    serialNumberIds:null,unitPrice:'0.002',taxTemplateId:null}
  const allocation={id:'share',quantityNumerator:'1',quantityDenominator:'3',total:'0.001',taxAmount:'0',
    discountAmount:'0.001',taxBreakdown:[],allocatedCost:'0.001'}
  const history:SplitRefundBasis['history']=[]
  const returns:{total:string}[]=[]
  const claims=[1,2,3].map(()=>{
    const restored=new Map<string,Restored>()
    const result=computeSplitReturn(invoice,[item],history,returns,[{originalSaleItemId:'line',quantity:0,
      quantityShare:{numerator:'1',denominator:'9'},unitPrice:item.unitPrice}],[allocation],new Map(),'KWD',restored)
    if(!result.ok)throw Error(result.error.code)
    const {total,subtotal,discount,lines}=result.amount
    returns.push({total})
    history.push({originalSaleItemId:'line',restaurantReturnQuantityNumerator:'1',restaurantReturnQuantityDenominator:'9'})
    return [total,subtotal,discount,Math.abs(lines[0].expanded.quantity),restored.get('line')?.cost]
  })
  expect(claims).toEqual([
    ['0.000','0.000','0.000',0,'0.000'],
    ['0.001','0.002','0.001',0,'0.001'],
    ['0.001','0.000','0.000',0.001,'0.000']])
})


describe('a gift card on the invoice of the original sale (SAL-P06-GIFT)', () => {
  const GIFT_ITEM_ID = 'b0000000-0000-4000-8000-000000000002'
  const MUG_ITEM_ID = 'b0000000-0000-4000-8000-000000000003'
  const GIFT_LINE_ID = 'a0000000-0000-4000-8000-000000000002'
  const MUG_LINE_ID = 'a0000000-0000-4000-8000-000000000003'

  /**
   * The stored invoice of the scenario: a gift card of 10.999 beside an
   * ordinary line of 2.000, with the 0.200 of the invoice discount in the
   * header of the sale, so the discounted invoice is 12.799. The discount
   * never reaches the face of the gift card: the eligible base of the
   * discount is the ordinary line alone.
   */
  const invoice = {
    originalTotal: '12.799',
    originalSubtotal: '12.999',
    originalDiscount: '0.200',
    originalLines: [
      {
        id: GIFT_LINE_ID,
        itemId: GIFT_ITEM_ID,
        itemName: 'Gift card',
        unitPrice: '10.999',
        quantity: '1',
        total: '10.999',
        discount: '0.000',
        taxAmount: '0.000',
        taxBreakdown: null,
        originalSaleItemId: null,
      },
      {
        id: MUG_LINE_ID,
        itemId: MUG_ITEM_ID,
        itemName: 'Mug',
        unitPrice: '2.000',
        quantity: '1',
        total: '2.000',
        discount: '0.000',
        taxAmount: '0.000',
        taxBreakdown: null,
        originalSaleItemId: null,
      },
    ],
    giftCardItemIds: new Set([GIFT_ITEM_ID]),
    currency: 'KWD',
  }

  function returnOf(quantity: number): ReturnCartLine {
    return {
      itemId: MUG_ITEM_ID,
      name: 'Mug',
      unitPrice: '2.000',
      quantity,
      originalSaleItemId: MUG_LINE_ID,
    }
  }

  it('refuses a return that comes from the line of the gift card', () => {
    const result = computeReturnAmount({
      ...invoice,
      existingReturns: [],
      existingReturnLines: [],
      cartLines: [{
        itemId: GIFT_ITEM_ID,
        name: 'Gift card',
        unitPrice: '10.999',
        quantity: -1,
        originalSaleItemId: GIFT_LINE_ID,
      }],
    })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('GIFT_CARD_NOT_RETURNABLE')
  })

  it('refuses a return of a line whose item the catalogue reclassified into a gift card', () => {
    // The classification is read from the catalogue of the transaction: the
    // set of gift items arrives from the locked rows of the items table, so a
    // line that was ordinary at issuance and whose item the catalogue turned
    // into a gift card after the invoice left is refused as a gift card, on
    // the truthfully named item of the request.
    const result = computeReturnAmount({
      ...invoice,
      giftCardItemIds: new Set([MUG_ITEM_ID]),
      existingReturns: [],
      existingReturnLines: [],
      cartLines: [returnOf(-1)],
    })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('GIFT_CARD_NOT_RETURNABLE')
  })

  describe('a stored discount larger than the eligible subtotal (Sol R6 P1 / Neon R6 P1)', () => {
    /**
     * A historical invoice written before gift cards were excluded from
     * discounts: the face 10.000 beside the ordinary 2.000 with a stored
     * invoice discount of 3.000 — larger than the 2.000 the ordinary line may
     * carry. Reading the invoice must never fail: the shares are clamped and
     * spread as the historical fallback, so the return of the ordinary line
     * succeeds with the clamped share (1.000 of the 3.000) and refunds
     * exactly 1.000.
     */
    const overDiscounted = {
      originalTotal: '9.000',
      originalSubtotal: '12.000',
      originalDiscount: '3.000',
      originalLines: [
        {
          id: GIFT_LINE_ID,
          itemId: GIFT_ITEM_ID,
          itemName: 'Gift card',
          unitPrice: '10.000',
          quantity: '1',
          total: '10.000',
          discount: '0.000',
          taxAmount: '0.000',
          taxBreakdown: null,
          originalSaleItemId: null,
        },
        {
          id: MUG_LINE_ID,
          itemId: MUG_ITEM_ID,
          itemName: 'Mug',
          unitPrice: '2.000',
          quantity: '1',
          total: '2.000',
          discount: '0.000',
          taxAmount: '0.000',
          taxBreakdown: null,
          originalSaleItemId: null,
        },
      ],
      giftCardItemIds: new Set([GIFT_ITEM_ID]),
      currency: 'KWD',
    }

    it('returns the ordinary line of an over-discounted legacy invoice without a RangeError', () => {
      const result = computeReturnAmount({
        ...overDiscounted,
        existingReturns: [],
        existingReturnLines: [],
        cartLines: [returnOf(-1)],
      })

      // The engine must never fail on the stored discount that exceeds the
      // eligible subtotal: the return succeeds and settles a deterministic
      // share of the stored discount (0.500 on this receipt), whatever
      // fallback the stored shares take.
      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.amount.discount).toBe('0.500')
      expect(result.amount.total).toBe('1.500')
    })

    it('refuses the reclassified discounted line with GIFT_CARD_NOT_RETURNABLE instead of a RangeError', () => {
      // The ordinary line 10.000 carried the whole 1.000 of the invoice
      // discount while it was ordinary. The catalogue reclassifies the item
      // into a gift card: the line is now a gift line and must be refused as
      // one — never a 500 from the shares of a discount that exceeds the
      // subtotal left after the exclusion.
      const reclassified = {
        originalTotal: '9.000',
        originalSubtotal: '10.000',
        originalDiscount: '1.000',
        originalLines: [
          {
            id: MUG_LINE_ID,
            itemId: MUG_ITEM_ID,
            itemName: 'Mug',
            unitPrice: '10.000',
            quantity: '1',
            total: '10.000',
            discount: '0.000',
            taxAmount: '0.000',
            taxBreakdown: null,
            originalSaleItemId: null,
          },
        ],
        giftCardItemIds: new Set([MUG_ITEM_ID]),
        currency: 'KWD',
      }
      const result = computeReturnAmount({
        ...reclassified,
        existingReturns: [],
        existingReturnLines: [],
        cartLines: [{
          itemId: MUG_ITEM_ID,
          name: 'Mug',
          unitPrice: '10.000',
          quantity: -1,
          originalSaleItemId: MUG_LINE_ID,
        }],
      })

      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.error.code).toBe('GIFT_CARD_NOT_RETURNABLE')
    })
  })

  it('returns the ordinary line at exactly its discounted 1.800', () => {
    const result = computeReturnAmount({
      ...invoice,
      existingReturns: [],
      existingReturnLines: [],
      cartLines: [returnOf(-1)],
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.amount.subtotal).toBe('2.000')
    // The whole discount of the invoice comes back with the only line it may
    // sit on: the proration over the whole subtotal sent 0.031 back and left
    // 0.169 of the discount trapped in the face of the gift card forever.
    expect(result.amount.discount).toBe('0.200')
    expect(result.amount.total).toBe('1.800')
  })

  it('keeps the discounted 1.800 exact over two split returns of the ordinary line', () => {
    const first = computeReturnAmount({
      ...invoice,
      existingReturns: [],
      existingReturnLines: [],
      cartLines: [returnOf(-0.5)],
    })
    expect(first.ok).toBe(true)
    if (!first.ok) return
    expect(first.amount.total).toBe('0.900')

    const second = computeReturnAmount({
      ...invoice,
      existingReturns: [{ total: '0.900', discountAmount: '0.100' }],
      existingReturnLines: [{
        id: 'c0000000-0000-4000-8000-000000000002',
        itemId: MUG_ITEM_ID,
        itemName: 'Mug',
        unitPrice: '2.000',
        quantity: '-0.500',
        total: '-1.000',
        discount: '-0.100',
        taxAmount: '0.000',
        taxBreakdown: null,
        originalSaleItemId: MUG_LINE_ID,
      }],
      cartLines: [returnOf(-0.5)],
    })

    expect(second.ok).toBe(true)
    if (!second.ok) return
    expect(second.amount.subtotal).toBe('1.000')
    expect(second.amount.discount).toBe('0.100')
    expect(second.amount.total).toBe('0.900')
  })

  /**
   * PM red scratch: a discount of one mill has no proportional share on a
   * return of 1.000 of 13.000 — it rounds to zero — so the last return of the
   * ordinary lines must settle the remaining discount itself. The settlement
   * runs on the exhaustion of the ELIGIBLE lines: the invoice is never fully
   * returned while the gift card sits on it, and the face of the gift card is
   * never refunded.
   */
  it('settles the remaining mill of the discount on the last return of the eligible lines', () => {
    const exhausted = {
      originalTotal: '12.999',
      originalSubtotal: '13.000',
      originalDiscount: '0.001',
      originalLines: [
        {
          id: 'a0000000-0000-4000-8000-000000000004',
          itemId: GIFT_ITEM_ID,
          itemName: 'Gift card',
          unitPrice: '10.000',
          quantity: '1',
          total: '10.000',
          discount: '0.000',
          taxAmount: '0.000',
          taxBreakdown: null,
          originalSaleItemId: null,
        },
        {
          id: 'a0000000-0000-4000-8000-000000000005',
          itemId: MUG_ITEM_ID,
          itemName: 'Mug',
          unitPrice: '1.000',
          quantity: '3',
          total: '3.000',
          discount: '0.000',
          taxAmount: '0.000',
          taxBreakdown: null,
          originalSaleItemId: null,
        },
      ],
      giftCardItemIds: new Set([GIFT_ITEM_ID]),
      currency: 'KWD',
    }
    const postedReturnLine = {
      id: 'c0000000-0000-4000-8000-000000000003',
      itemId: MUG_ITEM_ID,
      itemName: 'Mug',
      unitPrice: '1.000',
      quantity: '-1.000',
      total: '-1.000',
      discount: '0.000',
      taxAmount: '0.000',
      taxBreakdown: null,
      originalSaleItemId: 'a0000000-0000-4000-8000-000000000005',
    }

    const last = computeReturnAmount({
      ...exhausted,
      existingReturns: [
        { total: '1.000', discountAmount: '0.000' },
        { total: '1.000', discountAmount: '0.000' },
      ],
      existingReturnLines: [
        postedReturnLine,
        { ...postedReturnLine, id: 'c0000000-0000-4000-8000-000000000004' },
      ],
      cartLines: [{
        itemId: MUG_ITEM_ID,
        name: 'Mug',
        unitPrice: '1.000',
        quantity: -1,
        originalSaleItemId: 'a0000000-0000-4000-8000-000000000005',
      }],
    })

    expect(last.ok).toBe(true)
    if (!last.ok) return
    expect(last.amount.subtotal).toBe('1.000')
    // The old proration of 0.001 over 13.000 rounded to zero and the last
    // return refunded the whole 1.000: the mill of the discount never came
    // back while the gift card holds the settlement open forever.
    expect(last.amount.discount).toBe('0.001')
    expect(last.amount.total).toBe('0.999')
    // The gift card keeps the invoice partly returned, and nothing of its
    // face is in the lines of the return.
    expect(last.allOriginalLinesReturned).toBe(false)
    expect(last.amount.lines.map((line) => line.expanded.itemId)).toEqual([MUG_ITEM_ID])
    expect(last.amount.lines.map((line) => line.expanded.total)).toEqual([-1])
  })
})
