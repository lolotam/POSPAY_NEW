import {recoverPaid,canPayRestaurant} from '@/lib/pos/restaurant-queue'
it('refreshes delivery conflicts and never follows a different invoice',async()=>{
 const order={id:'order',updatedAt:'version1',saleId:'sale',paid:true,items:[{id:'i'}]}
 expect(canPayRestaurant(order,false)).toBe(false)
 const send=jest.fn().mockResolvedValueOnce({status:409}).mockResolvedValueOnce({ok:true,json:async()=>({...order,updatedAt:'version2'})})
   .mockResolvedValueOnce({ok:true,json:async()=>({...order,status:'completed'})})
 await recoverPaid(send,order)
 expect(send.mock.calls[2][0]).toBe('/api/restaurant-orders/order')
 expect(JSON.parse(send.mock.calls[2][1].body)).toEqual({status:'completed',saleId:'sale',skipSaleCreation:true,expectedUpdatedAt:'version2'})
 expect(send.mock.calls[2][1].headers['Idempotency-Key']).not.toBe(send.mock.calls[0][1].headers['Idempotency-Key'])
 send.mockResolvedValueOnce({status:409}).mockResolvedValueOnce({ok:true,json:async()=>({...order,saleId:'other'})})
 await expect(recoverPaid(send,order)).rejects.toThrow()
 expect(send).toHaveBeenCalledTimes(5)
})
