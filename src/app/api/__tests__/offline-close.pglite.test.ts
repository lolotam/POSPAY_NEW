/** @jest-environment node */
import {commands} from '@/lib/db/test-support/offline-commands'
import {cashBill,attempt} from '@/lib/db/test-support/offline-cash'
import {closeRequest} from '@/lib/db/test-support/shift-checkout'
import {POST} from '../pos-opening-entries/[id]/close/route'
it('refuses closure under the original opening lock until every cash obligation is resolved',async()=>{
 const f=await commands()
 try{
   const {body,common}=await cashBill(f)
   const id=f.scope.openingId
   const uncertain=f.make(2,{...common,operation:'sale.create',body:{...body,status:'prepared_uncertain'}})
   expect((await attempt(uncertain)).status).toBe(409)
   const res=await POST(closeRequest(id,'100.000'),{params:Promise.resolve({id})})
   expect([res.status,(await res.json()).code]).toEqual([409,'OFFLINE_MONEY_PENDING'])
   for(const tenant of [f.a,f.b])expect((await f.pg.query('select id from pos_closing_entries where tenant_id=$1',[tenant.tenantId])).rows).toHaveLength(0)
 }finally{await f.pg.close()}
},120000)
