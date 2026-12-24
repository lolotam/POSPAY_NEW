import {NextResponse} from 'next/server'
import {requireBranchAccess} from '@/lib/branches/scope'
import {authenticated,consume,digest,fail,locked} from '@/lib/pos/offline/device'
import {lockCashIdentity} from '@/lib/pos/offline/cash-guard'
import {replay,signature,outcome} from '@/lib/pos/offline/replay'
import {canonical} from '@/lib/pos/offline/queue'
import {validateBody} from '@/lib/validation/helpers'
import {batch} from '@/lib/validation/schemas/offline-pos'

export async function POST(request:Request){
 if(Number(request.headers.get('content-length'))>2097152|| (await request.clone().arrayBuffer()).byteLength>2097152)
   return NextResponse.json({error:'BATCH_LIMIT'},{status:413})
 const parsed=await validateBody(request,batch,{keepNulls:true,preserveBlankFields:['reason']})
 if(!parsed.success)return parsed.response
 const {actions,chains,deviceId,currentGrantId}=parsed.data
 const results=[]
 let session=''
 for(const [index,action] of actions.entries()){
   const res=await authenticated(request,requireBranchAccess,async c=>{
     if(index===0){
       await lockCashIdentity(c.db,c.tenantId,action.clientOrderId)
       const d=await locked(c,deviceId)
       session=c.sessionDigest
       await consume(c,parsed.data,'sync',d)
       const seen=new Set<string>()
       for(const {digest:hash,signature:proof,...chain} of chains){
         if(seen.has(chain.clientOrderId)||digest(canonical(chain))!==hash||chain.deviceId!==deviceId||
           chain.installationId!==d.installationId||chain.tenantId!==c.tenantId||chain.userId!==c.userId||chain.branchId!==d.branchId||
           new Set(chain.entries.map(e=>e.id)).size!==chain.entries.length)return fail(409)
         signature(d,hash,proof)
         seen.add(chain.clientOrderId)
         const group=actions.filter(a=>a.clientOrderId===chain.clientOrderId)
         let last=-1
         for(const item of group){
           const at=chain.entries.findIndex(e=>e.id===item.actionId)
           if(at<=last||chain.entries[at].digest!==item.commandDigest||canonical(chain.entries[at].dependsOn)!==canonical(item.dependsOn)
            ||chain.openingId!==item.scope.openingId||Number(item.deviceSequence)<Number(chain.firstSequence)
            ||Number(item.deviceSequence)>Number(chain.lastSequence))return fail(409)
           last=at
         }
         if(!group.length)return fail(409)
       }
       if(actions.some((a,i)=>a.deviceId!==deviceId||a.grantId!==currentGrantId||!seen.has(a.clientOrderId)||
         (i>0&&Number(actions[i-1].deviceSequence)>=Number(a.deviceSequence))))return fail(409)
     }
     if(session!==c.sessionDigest)return fail()
     const {row,replayed}=await replay(c,action,false,'sync')
     return NextResponse.json(outcome(row,replayed))
   })
   if(!res.ok)return res
   results.push(await res.json())
 }
 return NextResponse.json({serverTime:new Date(),deviceId,results,refreshRequired:true},{headers:{'Cache-Control':'private, no-store'}})
}
