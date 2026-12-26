import {lockTerminal} from './terminal'
import {lockCashIdentities,lockBatchOpenings} from './cash-guard'
import {disposable} from '@/lib/pos/offline/disposal'
import {consumeRateLimitAttempt} from '@/lib/auth/rate-limit'
import {getClientIp} from '@/lib/http/client-ip'
import { registerOrigin } from '@/lib/http/tenant-host'
import {randomBytes,privateDecrypt,createDecipheriv} from 'node:crypto'
import {NextResponse} from 'next/server'
import {and,eq,isNull} from 'drizzle-orm'
import {z} from 'zod'
import {AbortWrite} from '@/lib/idempotency'
import {withTenantTransaction} from '@/lib/db/tenant-context'
import {systemTenant} from '@/lib/db/system-tenant'
import {tenants,posOfflineGrants as grants,posOfflineDevices as devices,posOfflineChallenges as challenges,
 posOfflineActionEvents as events,posOfflineActions as actions} from '@/lib/db/schema'
import type {requireBranchAccess} from '@/lib/branches/scope'
import {validateBody} from '@/lib/validation/helpers'
import {commandSchema,proof} from '@/lib/validation/schemas/offline-pos'
import {canonical} from './queue'
import {signedPayload} from './credential'
import {keyRing,signed} from './signing'
import {digest,fail} from './device'
import {event,hold,reserve,signature,verifyOriginal} from './replay'

const uuid=z.string().uuid()
const routing=z.object({grant:z.string().max(8192),deviceId:uuid}).strict()
const issue=routing.extend({purpose:z.enum(['quarantine_upload','quarantine_ack']),requestDigest:z.string().regex(/^[a-f0-9]{64}$/)})
const binary=z.string().regex(/^[A-Za-z0-9_-]+$/)
const envelope=routing.extend({keyId:z.string(),wrapped:binary,iv:binary,ciphertext:binary.max(360000),signature:binary})
const receipt=z.object({actionId:uuid,receipt:z.string(),received:z.literal(true)}).strict()
const upload=routing.extend({...proof.shape,items:z.array(z.union([envelope,receipt])).min(1).max(50)})
const claims=z.object({tenantId:uuid,userId:uuid,deviceId:uuid,installationId:uuid,branchId:uuid,jti:uuid,deviceKeyThumbprint:z.string()})
// Only cache confirmed denials. Eviction always goes back to the shared
// counter and cannot reset a grant's budget or block an unrelated device.
const denials=new Map<string,number>()
const denialCapacity=4096
function rateLimited(ms:number){
 return NextResponse.json({error:'RATE_LIMITED'},{status:429,
   headers:{'Retry-After':String(Math.max(1,Math.ceil(ms/1000))),'Cache-Control':'no-store'}})
}
async function throttle(key:string,category:'offline-recovery-ip'|'offline-recovery-grant',maxAttempts:number){
 const id=category+':'+key
 const now=Date.now()
 const until=denials.get(id)
 if(until!==undefined){
   if(until>now)return rateLimited(until-now)
   denials.delete(id)
 }
 const result=await consumeRateLimitAttempt(key,{category,maxAttempts,windowMs:60000})
 if(!result.attempts)return rateLimited(60000)
 if(!result.limited)return
 const retry=result.retryAfterMs??60000
 if(retry>0){
   denials.delete(id)
   if(denials.size>=denialCapacity){
     const oldest=denials.keys().next()
     if(!oldest.done)denials.delete(oldest.value)
   }
   denials.set(id,now+retry)
 }
 return rateLimited(retry)
}
function open(item:z.infer<typeof envelope>){
 const pem=process.env.POS_OFFLINE_RECOVERY_KEY
 if(!pem||item.keyId!==process.env.POS_OFFLINE_RECOVERY_ID)return fail(503)
 try{
   const raw=privateDecrypt({key:pem,oaepHash:'sha256'},Buffer.from(item.wrapped,'base64url'))
   try{
     const encrypted=Buffer.from(item.ciphertext,'base64url')
     const decipher=createDecipheriv('aes-256-gcm',raw,Buffer.from(item.iv,'base64url'))
     decipher.setAAD(Buffer.from(canonical({keyId:item.keyId,grant:item.grant,deviceId:item.deviceId})))
     decipher.setAuthTag(encrypted.subarray(-16))
     const clear=Buffer.concat([decipher.update(encrypted.subarray(0,-16)),decipher.final()])
     return commandSchema.parse(JSON.parse(clear.toString()))
   }finally{raw.fill(0)}
 }catch{return fail()}
}

export async function intake(request:Request,mode:'issue'|'upload'|'ack',access:typeof requireBranchAccess){
 const origin=registerOrigin(request)
 const reply=(value:object,status=200)=>NextResponse.json(value,{status,headers:{'Cache-Control':'private, no-store'}})
 try{
   if(!origin)return fail()
   const ip=getClientIp(name=>request.headers.get(name))
   if(ip){
     const ipLimit=await throttle(ip,'offline-recovery-ip',600)
     if(ipLimit)return ipLimit
   }
   if(Number(request.headers.get('content-length'))>2097152||(await request.clone().arrayBuffer()).byteLength>2097152)return fail(413)
   const parsed=await validateBody(request,z.union([issue,upload]),{keepNulls:true})
   if(!parsed.success)return parsed.response
   const input=parsed.data
   if(('purpose' in input)!==(mode==='issue'))return fail(400)
   const grantDigest=digest(input.grant)
   const {publicKeys}=keyRing()
   const verified=claims.safeParse(await signedPayload(input.grant,publicKeys,'offline-pos',origin).catch(()=>null))
   if(!verified.success||verified.data.deviceId!==input.deviceId)return fail()
   const {tenantId,branchId,userId,deviceId,jti,installationId,deviceKeyThumbprint}=verified.data
   const grantLimit=await throttle(digest(deviceId+':'+jti),'offline-recovery-grant',120)
   if(grantLimit)return grantLimit
   return await withTenantTransaction(systemTenant(tenantId,'Verify and retain sealed register evidence only'),async db=>{
     const [owner]=await db.select({slug:tenants.slug}).from(tenants).where(eq(tenants.id,tenantId))
     if(!owner||registerOrigin(request,owner.slug)!==origin)return fail()
     const deviceScope=and(eq(devices.tenantId,tenantId),eq(devices.branchId,branchId),eq(devices.id,deviceId))
     const [d]=await db.select().from(devices).where(deviceScope)
     const [g]=await db.select().from(grants).where(and(eq(grants.tenantId,tenantId),eq(grants.branchId,branchId),eq(grants.id,jti),
       eq(grants.deviceId,deviceId),eq(grants.userId,userId),eq(grants.grantDigest,grantDigest)))
     if(!g||!d||d.installationId!==installationId||deviceKeyThumbprint!==d.keyThumbprint)return fail()
     access({mode:'scoped',branchIds:[branchId]},d.branchId)
     const ctx={db,tenantId,userId}
     const routing={grantDigest,installationId,keyThumbprint:d.keyThumbprint}
     if('purpose' in input){
       const challenge=randomBytes(32).toString('base64url'),expiresAt=new Date(Date.now()+60000)
       const [saved]=await db.insert(challenges).values({tenantId,branchId,deviceId,userId,challengeDigest:digest(challenge),expiresAt,
         purpose:input.purpose,binding:{...routing,requestDigest:input.requestDigest}}).returning()
       return reply({challengeId:saved.id,challenge,expiresAt})
     }
     const purpose=mode==='ack'?'quarantine_ack':'quarantine_upload'
     const requestDigest=digest(canonical(input.items))
     const where=and(eq(challenges.tenantId,tenantId),eq(challenges.branchId,branchId),eq(challenges.deviceId,deviceId),
       eq(challenges.id,input.challengeId),eq(challenges.userId,userId),eq(challenges.purpose,purpose),isNull(challenges.consumedAt))
     const [issued]=await db.select().from(challenges).where(where)
     if(!issued||issued.expiresAt.getTime()<=Date.now()||issued.challengeDigest!==digest(input.challenge)||
       canonical(issued.binding)!==canonical({...routing,requestDigest}))return fail()
     signature(d,canonical({purpose,requestDigest,challenge:input.challenge}),input.deviceProof)
     const commands=new Map<typeof input.items[number],ReturnType<typeof open>>()
     for(const item of input.items){
       if('receipt' in item)continue
       if(mode!=='upload'||item.deviceId!==deviceId||item.grant!==input.grant)return fail()
       const {signature:proof,...box}=item
       signature(d,digest(canonical(box)),proof)
       const cmd=open(item)
       if(cmd.grantId!==jti||cmd.scope.userId!==userId||cmd.scope.membershipId!==g.membershipId)return fail()
       verifyOriginal(d,cmd)
       commands.set(item,cmd)
     }
     await lockCashIdentities(db,tenantId,[...commands.values()].map(cmd=>cmd.clientOrderId))
     const [current]=await db.select().from(devices).where(deviceScope).for('no key update')
     if(!current||current.installationId!==installationId||current.keyThumbprint!==deviceKeyThumbprint)return fail()
     const [ticket]=await db.select().from(challenges).where(where).for('update')
     if(!ticket||ticket.expiresAt.getTime()<=Date.now()||ticket.challengeDigest!==digest(input.challenge)||
       canonical(ticket.binding)!==canonical({...routing,requestDigest}))return fail()
     await db.update(challenges).set({consumedAt:new Date()}).where(where)
     const terminals=[...commands.values()].filter(cmd=>cmd.operation==='payment.verify').map(cmd=>String(cmd.body.terminalId))
     for(const id of [...new Set(terminals)].sort())await lockTerminal(ctx,id)
     // Claim actions under the device and cash locks before any hold can bind a bill.
     const reserved=new Map<typeof input.items[number],Awaited<ReturnType<typeof reserve>>>()
     for(const [item,cmd] of commands){
       reserved.set(item,await reserve(ctx,current,cmd))
     }
     await lockBatchOpenings(db,tenantId,branchId,[...commands.values()].map(cmd=>cmd.scope.openingId))
     const results=[]
     for(const item of input.items){
       if('receipt' in item){
         if(mode!=='ack')return fail()
         const [record]=await db.select().from(actions).where(and(eq(actions.tenantId,tenantId),eq(actions.id,item.actionId),
           eq(actions.deviceId,deviceId),eq(actions.grantId,jti),eq(actions.userId,userId)))
         const logs=await db.select().from(events).where(and(eq(events.tenantId,tenantId),eq(events.branchId,branchId),eq(events.actionId,item.actionId)))
         if(!record||!logs.some(e=>e.eventType==='intake'&&(e.details as {receipt:string}).receipt===item.receipt))return fail()
         const state=await disposable(db,record)?'final_disposition_confirmed':'review_pending'
         const ack=signed(origin,'offline-ack',{tenantId,deviceId,actionId:item.actionId,state,digest:record.commandDigest,
           decisionId:logs.sort((x,y)=>(y.reviewRevision??0)-(x.reviewRevision??0)).find(e=>e.decisionId)?.decisionId??(record.result as {decisionId?:string}|null)?.decisionId,at:Date.now()})
         results.push({actionId:item.actionId,state,ack:ack.token})
       }else{
         const entry=reserved.get(item)
         if(!entry)return fail()
         const {row,replayed}=entry
         if(!replayed)await hold(ctx,row,'PROTECTED_TRANSFER','quarantined')
         const [previous]=await db.select().from(events).where(and(eq(events.tenantId,tenantId),eq(events.branchId,branchId),
           eq(events.actionId,row.id),eq(events.eventType,'intake')))
         const token=previous?(previous.details as {receipt:string}).receipt:signed(origin,'offline-receipt',
           {ref:digest(canonical([tenantId,deviceId,row.id,row.commandDigest]))}).token
         if(!previous){
           const frozen=commands.get(item)?.frozen
           const stationSummary=frozen&&frozen.routingVersion===1&&frozen.portions?{
             routingVersion:1 as const,
             batchId:frozen.batchId,
             stations:frozen.portions.map(portion=>({
               stationId:portion.stationId,
               stationName:portion.stationName,
               stationNameAr:portion.stationNameAr,
               frozenRevision:portion.frozenRevision,
               disposition:portion.disposition,
               printStatus:portion.print.status,
             })),
           }:undefined
           await event(ctx,row,'intake',{receipt:token,...(stationSummary?stationSummary:{})})
         }
         results.push({receipt:token,actionId:row.id,received:true})
       }
     }
     return mode==='upload'?reply({receipts:results},202):reply({results,publicKeys})
   })
 }catch(error){
   if(error instanceof AbortWrite)return error.response
   return reply({error:'RECOVERY_UNAVAILABLE'},503)
 }
}
