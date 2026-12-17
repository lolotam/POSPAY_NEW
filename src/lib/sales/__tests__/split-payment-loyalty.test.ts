import { earnedPoints, redemptionValue, reversalTargetPoints } from '@/lib/loyalty/points'
import { invoiceAfterRedemption } from '@/lib/sales/invoice-total'

it.each([[105,'0.0005','0.052'],[29,'0.0100','0.290']] as const)('floors %i points once', (points,factor,value)=>{
  expect(redemptionValue(points,'1.00',factor,'KWD')).toBe(value)
})
it('earns exactly 29 points on 290 fils',()=>{
  expect(earnedPoints('0.290','100.0000','1.00','KWD')).toBe(29)
})
it('allows redemption above merchandise and clamps after tip',()=>{
  expect(invoiceAfterRedemption('10','0','0','11','2','KWD')).toBe('1.000')
  expect(invoiceAfterRedemption('10','0','0','13','2','KWD')).toBe('0.000')
})
it('reverses only the increase in cumulative entitlement for the original part',()=>{
  const earned=earnedPoints('1.000','7.0000','1.00','KWD')
  let previous=0
  expect(['0.333','0.666','0.666','1.000'].map(amount=>{
    const target=reversalTargetPoints(earned,amount,'1.000','KWD')
    const increase=target-previous
    previous=target
    return increase
  })).toEqual([2,2,0,3])
})
