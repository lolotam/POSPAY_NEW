import { canPayRestaurant, completionBody } from '@/lib/pos/restaurant-queue'
it('requires an attached, assigned, confirmed unpaid bill',()=>{
 expect(canPayRestaurant(null,false)).toBe(false)
 const bill={id:'bill',orderType:'dine_in',items:[{id:'line'}]}
 expect(canPayRestaurant(bill,false)).toBe(false)
 for(const orderType of ['takeaway','delivery','dine_in']){
  const current={...bill,orderType,tableId:'table'}
  expect(canPayRestaurant(current,true)).toBe(false)
  expect(canPayRestaurant(current,false)).toBe(true)
  expect(canPayRestaurant({...current,paid:true},false)).toBe(false)
 }
})
it('finishes the confirmed version without repeating financial fields',()=>{
 expect(completionBody('sale','stamp')).toEqual({status:'completed',saleId:'sale',skipSaleCreation:true,expectedUpdatedAt:'stamp'})
})
