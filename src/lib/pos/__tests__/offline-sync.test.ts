/** @jest-environment node */
import {sendBatch,retryDelay} from '../offline/sync'
it('retains unknown results through 20 interruptions and backs off without duplicating actions',async()=>{
 const ids=['one','two']
 const transport=jest.fn().mockRejectedValue(Error('connection'))
 for(let i=0;i<20;i++)expect(await sendBatch(ids,transport)).toEqual({one:'unknown',two:'unknown'})
 expect(transport).toHaveBeenCalledTimes(20)
 expect(await sendBatch(ids,async()=>[{actionId:'two',outcome:'confirmed'}])).toEqual({one:'unknown',two:'confirmed'})
 expect([0,1,2,3,4,5,6].map(i=>retryDelay(i,0,0))).toEqual([1000,2000,4000,8000,16000,30000,30000])
 expect(retryDelay(2,70,0)).toBe(70000)
})

import {pendingBatch} from '../offline/sync'
it('blocks descendants only, preserving original IDs after lost replies',()=>{
 const rows=[{actionId:'a',state:'conflict',dependsOn:[]},{actionId:'b',state:'queued',dependsOn:['a']},
 {actionId:'c',state:'uploading',dependsOn:[]}]
 expect(pendingBatch(rows as Parameters<typeof pendingBatch>[0])).toEqual([{actionId:'c',dependsOn:[]}])
})
