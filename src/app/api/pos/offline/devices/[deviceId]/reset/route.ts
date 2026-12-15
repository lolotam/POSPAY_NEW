import {lockCashIdentities} from '@/lib/pos/offline/cash-guard'
import {disposable} from '@/lib/pos/offline/disposal'
import {and,eq} from 'drizzle-orm'
import {NextResponse} from 'next/server'
import {z} from 'zod'
import {posOfflineActions as actions} from '@/lib/db/schema'
import {requirePermission} from '@/lib/auth/roles'
import {requireBranchAccess} from '@/lib/branches/scope'
import {validateBody,validateParams} from '@/lib/validation/helpers'
import {deviceParam} from '@/lib/validation/schemas/offline-pos'
import {authenticated,locked,fail,audit,digest} from '@/lib/pos/offline/device'
import {keyRing,signed} from '@/lib/pos/offline/signing'
import {signedPayload} from '@/lib/pos/offline/credential'
import {canonical} from '@/lib/pos/offline/queue'
const schema=z.object({userId:z.string().uuid(),acks:z.array(z.string().max(4096)).min(1).max(10000)}).strict()
export async function POST(request:Request,ctx:{params:Promise<{deviceId:string}>}){
 return authenticated(request,requireBranchAccess,async c=>{
   if(requirePermission(c.session,'manageSales'))return fail()
   const path=validateParams(await ctx.params,deviceParam,request)
   if(!path.success)return path.response
   const parsed=await validateBody(request,schema)
   if(!parsed.success)return parsed.response
   const {acks,userId}=parsed.data
   const {deviceId}=path.data
   const owner=and(eq(actions.tenantId,c.tenantId),eq(actions.deviceId,deviceId),eq(actions.userId,userId))
   const bills=await c.db.selectDistinct({id:actions.clientOrderId}).from(actions).where(owner)
   const keys=new Set(bills.map(b=>b.id))
   await lockCashIdentities(c.db,c.tenantId,[...keys])
   const d=await locked(c,deviceId,true)
   if(!d.revokedAt||d.storageGap)return fail(409)
   // A concurrent intake may have committed between discovery and the device lock.
   const scope=and(owner,eq(actions.branchId,d.branchId))
   const current=await c.db.selectDistinct({id:actions.clientOrderId}).from(actions).where(scope)
   if(current.some(b=>!keys.has(b.id)))return fail(409)
   const rows=await c.db.select().from(actions).where(scope).for('share')
   for(const row of rows)if(!await disposable(c.db,row))return fail(409)
   const {publicKeys}=keyRing()
   const confirmed=new Set<string>()
   for(const token of acks){
     const ack=await signedPayload<{actionId:string,digest:string,deviceId:string,tenantId:string,state:string}>(token,publicKeys,'offline-ack',c.origin).catch(()=>fail())
     if(ack.tenantId!==c.tenantId||ack.deviceId!==deviceId||ack.state!=='final_disposition_confirmed'||
       !rows.some(row=>row.id===ack.actionId&&row.commandDigest===ack.digest&&['confirmed','resolved'].includes(row.state)))return fail(409)
     confirmed.add(ack.actionId)
   }
   if(confirmed.size!==rows.length||confirmed.size!==acks.length)return fail(409)
   const data={deviceId,userId,tenantId:c.tenantId,digest:digest(canonical(acks)),expires:Date.now()+60000}
   await audit(c,deviceId,{...data,operation:'reset'})
   return NextResponse.json({publicKeys,token:signed(c.origin,'offline-reset',data).token})
 })
}
