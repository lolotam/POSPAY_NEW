import { restaurantCommandSucceeded } from '@/lib/pos/checkout-intent'
it('cannot report a failed settlement as completed',()=>{
 expect(restaurantCommandSucceeded('complete',{status:'closed'})).toBe(false)
 expect(restaurantCommandSucceeded('complete',{status:'completed',id:'o'})).toBe(false)
 expect(restaurantCommandSucceeded('complete',{status:'completed',id:'o',saleId:'sale'})).toBe(true)
})
