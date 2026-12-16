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
