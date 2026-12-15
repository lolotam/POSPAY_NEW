/** @jest-environment node */
import {commands,submit} from '@/lib/db/test-support/offline-commands'
it('retains proven KWD 2.500 with an audit against 2.750 and refuses altered or inactive evidence',async()=>{
 const f=await commands('2.500')
 try{
   const params=[f.scope.tenantId,f.line.itemId]
   await f.pg.query('update items set selling_price=2.750 where tenant_id=$1 and id=$2',params)
   const first=f.make()
   const result=await submit(first)
   expect(result.status).toBe(200)
   expect((await result.json()).items[0]).toMatchObject({quantity:2,unitPrice:'2.500'})
   const audit=await f.pg.query<{details:unknown}>('select details from pos_offline_action_events where tenant_id=$1 and action_id=$2 and event_type=$3',[params[0],first.actionId,'price'])
   expect(audit.rows[0].details).toMatchObject({captured:'2.500',current:'2.750',quantity:2,deviceId:f.deviceId,userId:f.cashier})
   const bad=f.make(2,{evidence:{...first.evidence,prices:'invalid'}})
   expect((await submit(bad)).status).toBe(409)
   await f.pg.query('update items set is_active=false where tenant_id=$1 and id=$2',params)
   expect((await submit(f.make(3))).status).toBe(409)
   expect((await f.pg.query('select id from pos_offline_actions where tenant_id=$1',[f.b.tenantId])).rows).toEqual([])
 }finally{await f.pg.close()}
},120000)
