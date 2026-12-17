import {displayShare,splitDue} from '../split-payment'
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
