import {displayShare,redemptionRefusal,splitDue} from '../split-payment'
it('applies points against tips on the selected invoice',()=>{
  expect(splitDue('3.000','0.200',310,'1.00','0.0100','KWD')).toBe('0.100')
})


it('displays financial thirds on original invoices and signed sixths on returns',()=>{
  expect(displayShare({restaurantBillPartLineId:'A'},{lines:[{id:'A',numerator:'1',denominator:'3'}]})).toBe('1/3')
  expect(displayShare({restaurantReturnQuantityNumerator:'1',restaurantReturnQuantityDenominator:'6'})).toBe('-1/6')
})

it.each([['0.052',105,'0.0005'],['0.290',29,'0.0100']] as const)('shows zero after the exact reduction %s',(amount,points,factor)=>{
  expect(splitDue(amount,'0',points,'1.00',factor,'KWD')).toBe('0.000')
})

it('refuses a redemption below the minimum of the program',()=>{
  expect(redemptionRefusal({points:99,minPoints:100,rate:'1.00',factor:'0.0100',currency:'KWD',preTipPayable:'10.000'}))
    .toBe('LOYALTY_BELOW_MINIMUM')
  expect(redemptionRefusal({points:100,minPoints:100,rate:'1.00',factor:'0.0100',currency:'KWD',preTipPayable:'10.000'}))
    .toBeNull()
})

it('refuses a redemption that is worth more than the amount payable before the tip',()=>{
  // 1000 points are worth 10.000: more than the 9.999 that are payable before
  // the tip.
  expect(redemptionRefusal({points:1000,minPoints:100,rate:'1.00',factor:'0.0100',currency:'KWD',preTipPayable:'9.999'}))
    .toBe('LOYALTY_OVER_PRE_TIP_CAP')
  expect(redemptionRefusal({points:1000,minPoints:100,rate:'1.00',factor:'0.0100',currency:'KWD',preTipPayable:'10.000'}))
    .toBeNull()
})

it('refuses no redemption at all and a redemption without a program',()=>{
  expect(redemptionRefusal({points:0,minPoints:100,rate:'1.00',factor:'0.0100',currency:'KWD',preTipPayable:'1.000'})).toBeNull()
  expect(redemptionRefusal({points:100,minPoints:100,rate:'1.00',factor:undefined,currency:'KWD',preTipPayable:'10.000'}))
    .toBe('LOYALTY_NO_PROGRAM')
})
