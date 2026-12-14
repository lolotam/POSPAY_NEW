import {createRestaurantQueue} from '@/lib/pos/restaurant-queue'
it('retains the confirmed bill and rejected draft for review on conflict',async()=>{
 const queue=createRestaurantQueue(jest.fn().mockResolvedValue({ok:false,status:409}))
 const order={id:'x',updatedAt:new Date().toISOString(),items:[]}
 queue.hydrate(order)
 await expect(queue.header({tipAmount:'2'})).rejects.toThrow()
 expect(queue.current()).toEqual(order)
 expect(queue.disputed()?.data).toMatchObject({tipAmount:'2'})
 await expect(queue.header({tipAmount:'3'})).rejects.toThrow(/review/i)
})

it('retains rejected input separately across a failed reload and requires explicit reapplication',async()=>{
 const fetcher=jest.fn().mockResolvedValueOnce({ok:false,status:409})
 const queue=createRestaurantQueue(fetcher)
 const initial={id:'x',updatedAt:new Date().toISOString(),items:[]}
 queue.hydrate(initial)
 await expect(queue.header({tipAmount:'2.000'})).rejects.toThrow()
 expect(()=>queue.hydrate({...initial,updatedAt:'bad'})).toThrow()
 expect(queue.current()).toEqual(initial)
 const latest={...initial,updatedAt:new Date(Date.now()+60000).toISOString(),tipAmount:'1.000'}
 queue.hydrate(latest)
 expect(queue.reviewDraft()?.data).toMatchObject({tipAmount:'2.000'})
 expect(queue.current()).toEqual(latest)
 expect(fetcher).toHaveBeenCalledTimes(1)
 fetcher.mockResolvedValueOnce({ok:true,json:async()=>({...latest,tipAmount:'2.000'})})
 await queue.reapply()
 const first=fetcher.mock.calls[0][1],last=fetcher.mock.calls[1][1]
 expect(JSON.parse(last.body)).toEqual({tipAmount:'2.000',expectedUpdatedAt:latest.updatedAt})
 expect(last.headers['Idempotency-Key']).not.toBe(first.headers['Idempotency-Key'])
 expect(queue.reviewDraft()).toBeNull()
})
it('isolates an unresolved command and will not overwrite it after a 503',async()=>{
 const fetcher=jest.fn().mockResolvedValue({ok:false,status:503})
 const queue=createRestaurantQueue(fetcher)
 const initial={id:'x',updatedAt:new Date().toISOString(),items:[]}
 queue.hydrate(initial)
 await expect(queue.header({tipAmount:'1'})).rejects.toThrow()
 await expect(queue.header({tipAmount:'2'})).rejects.toThrow()
 expect(fetcher).toHaveBeenCalledTimes(1)
 expect(()=>queue.hydrate({...initial,id:'y'})).toThrow()
})
