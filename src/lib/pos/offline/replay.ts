import {z} from 'zod'
import {createPublicKey,verify} from 'node:crypto'
import {and,eq,or,inArray,isNull,sql,lt} from 'drizzle-orm'
import {NextResponse} from 'next/server'
import {posOfflineActions,posOfflineActionEvents,posOfflineReviews,posOfflineGrants as grants,posOfflineDevices as devices} from '@/lib/db/schema'
import {AbortWrite,hashRequest,runIdempotentWrite} from '@/lib/idempotency'
import {requireBranchAccess,scopeOf} from '@/lib/branches/scope'
import {validateBody} from '@/lib/validation/helpers'
import {directBody,type PreparedCommand} from '@/lib/validation/schemas/offline-pos'
import {withDeferredEffects,deferIfCollecting,flushEffects} from '@/lib/effects/scope'
import {broadcastChange} from '@/lib/websocket/broadcast'
import {canonical} from './queue'
import {authenticated,deviceWhere,fail,locked,digest,profile,sellingAccess,type Context,type Device} from './device'
import {historical} from './pricing'
import {writeOrder} from './orders'

export function signature(d:Device,message:string,signature:string){
 const key=createPublicKey({key:d.publicKey as import('node:crypto').JsonWebKey,format:'jwk'})
 if(!verify('sha256',Buffer.from(message),{key,dsaEncoding:'ieee-p1363'},Buffer.from(signature,'base64url')))fail(403,'INVALID_PROOF')
}
export function verifyOriginal(d:Device,command:PreparedCommand){
 const {commandDigest,deviceProof,...original}=command
 const scope=original.scope
 if(d.id!==original.deviceId||d.id!==scope.deviceId||d.installationId!==original.installationId||
   d.tenantId!==scope.tenantId||d.branchId!==scope.branchId||d.posProfileId!==scope.posProfileId||d.activityId!==scope.activityId||
   digest(canonical(original))!==commandDigest)fail(409,'COMMAND_CHANGED')
 signature(d,commandDigest,deviceProof)
}
type EvidenceContext=Pick<Context,'db'|'userId'|'tenantId'>
type Row=typeof posOfflineActions.$inferSelect
export function outcome(row:Row,replayed=false){
 return {actionId:row.id,deviceSequence:String(row.deviceSequence),outcome:replayed&&row.state==='confirmed'?'replayed':row.state,
   restaurantOrderId:row.restaurantOrderId,updatedAt:(row.result as {updatedAt?:string}|null)?.updatedAt,reason:row.reasonCode}
}
export const actionWhere=(c:EvidenceContext,id:string)=>and(eq(posOfflineActions.tenantId,c.tenantId),eq(posOfflineActions.id,id))

export async function reserve(c:EvidenceContext,d:Device,command:PreparedCommand){
 const {scope,actionId,idempotencyKey,commandDigest,operation,clientOrderId,baseVersion,capturedAt,snapshotId,origin,grantId,dependsOn}=command
 const deviceSequence=Number(command.deviceSequence)
 const {tenantId,db}=c
 const [existing]=await db.select().from(posOfflineActions).where(and(eq(posOfflineActions.tenantId,tenantId),
   or(eq(posOfflineActions.id,actionId),eq(posOfflineActions.idempotencyKey,idempotencyKey),
     and(eq(posOfflineActions.deviceId,d.id),eq(posOfflineActions.deviceSequence,deviceSequence))))).for('update')
 if(existing){
   if(existing.id!==actionId||existing.commandDigest!==commandDigest||existing.deviceId!==d.id||existing.userId!==scope.userId)return fail(409,'COMMAND_CHANGED')
   return {row:existing,replayed:true}
 }
 const [row]=await db.insert(posOfflineActions).values({id:actionId,tenantId,branchId:d.branchId,deviceId:d.id,grantId,userId:scope.userId,
   membershipId:scope.membershipId,posProfileId:d.posProfileId,posOpeningEntryId:scope.openingId,warehouseId:scope.warehouseId,clientOrderId,
   deviceSequence,idempotencyKey,operation,origin,commandDigest,requestHash:hashRequest(operation,{clientOrderId},command.body),
   requestBody:command,dependsOn,snapshotId,baseVersion:baseVersion?new Date(baseVersion):null,capturedAt:new Date(capturedAt),state:'queued'}).returning()
 if(deviceSequence>d.lastReceivedSequence)await db.update(devices).set({lastReceivedSequence:BigInt(deviceSequence)}).where(and(deviceWhere(c,d.id),lt(devices.lastReceivedSequence,BigInt(deviceSequence))))
 await event(c,row,'received')
 return {row,replayed:false}
}
export async function event(c:EvidenceContext,row:Row,eventType:string,details:object={},reviewId?:string){
 await c.db.insert(posOfflineActionEvents).values({tenantId:c.tenantId,branchId:row.branchId,actionId:row.id,eventType,actorUserId:c.userId,details,reviewId})
}
export async function hold(c:EvidenceContext,row:Row,reasonCode:string,state='conflict'){
 const [saved]=await c.db.update(posOfflineActions).set({state,reasonCode,updatedAt:new Date()}).where(actionWhere(c,row.id)).returning()
 if(state!=='blocked'){
   const [review]=await c.db.insert(posOfflineReviews).values({tenantId:c.tenantId,branchId:row.branchId,actionId:row.id,
     category:state==='quarantined'?'quarantine':'conflict',reasonCode,state:'open',chainDigest:row.commandDigest}).returning()
   await event(c,row,state,{reasonCode},review.id)
 }
 return saved
}
export async function replay(c:Context,command:PreparedCommand,releaseExpired=false){
 const {db,tenantId,userId}=c
 const d=await locked(c,command.deviceId)
 sellingAccess(c)
 requireBranchAccess(scopeOf(c.session),d.branchId)
 await profile(c,d.branchId,d.posProfileId,true)
 verifyOriginal(d,command)
 if(d.storageGap||userId!==command.scope.userId||command.scope.membershipId!==c.membershipId) return fail()
 const [grant]=await db.select().from(grants).where(and(eq(grants.tenantId,tenantId),eq(grants.id,command.grantId),
   eq(grants.branchId,d.branchId),eq(grants.userId,userId),eq(grants.deviceId,d.id),eq(grants.grantVersion,d.grantVersion),isNull(grants.revokedAt)))
 if(!grant||grant.membershipId!==c.membershipId||!(grant.permissions as string[]).includes(command.operation))return fail()
 const reserved=await reserve(c,d,command)
 const {row}=reserved
 if(releaseExpired&&(!reserved.replayed||row.state!=='quarantined'||row.reasonCode!=='EXPIRED'))return fail(409)
 if(!releaseExpired&&reserved.replayed && row.state!=='blocked')return reserved
 if(!releaseExpired&&grant.expiresAt.getTime()<=Date.now())return {row:await hold(c,row,'EXPIRED','quarantined'),replayed:false}
 const ids=command.dependsOn
 const previous=ids.length?await db.select().from(posOfflineActions).where(and(eq(posOfflineActions.tenantId,tenantId),eq(posOfflineActions.deviceId,d.id),
   eq(posOfflineActions.userId,userId),eq(posOfflineActions.clientOrderId,command.clientOrderId),inArray(posOfflineActions.id,ids))):[]
 if(previous.length!==ids.length||previous.some(p=>p.state!=='confirmed'||p.deviceSequence>=row.deviceSequence))
   return {row:await hold(c,row,'DEPENDENCY','blocked'),replayed:false}
 const parent=previous.find(p=>p.id===ids.at(-1))
 const version=(parent?.result as {updatedAt?:string})?.updatedAt??command.baseVersion
 const restaurantOrderId=parent?.restaurantOrderId??command.restaurantOrderId
 const scope=scopeOf(c.session)
 await db.execute(sql`SAVEPOINT offline_write`)
 try{
   const {value,effects}=await withDeferredEffects(async()=>{
     const res=await runIdempotentWrite(db,{tenantId,scope:'offline.'+row.operation,key:row.idempotencyKey,userId,
       membershipId:c.membershipId,membershipActive:true,routeResources:{clientOrderId:row.clientOrderId},requestHash:row.requestHash!},
       async()=>{
         const proof=await historical(c,command)
         for(const change of proof.changes)await event(c,row,'price',change)
         const result=await writeOrder(c,{...command.scope,clientOrderId:command.clientOrderId,operation:command.operation,
           body:command.body,baseVersion:version,restaurantOrderId},proof.links)
         broadcastChange(tenantId,'restaurant-order',command.operation==='order.create'?'created':'updated',result.id,undefined,{branchIds:[d.branchId]})
         return NextResponse.json(result)
       },{scope,operationBranch:()=>d.branchId})
     if(!res.ok)throw new AbortWrite(res)
     const result=await res.json()
     const [saved]=await db.update(posOfflineActions).set({state:'confirmed',confirmedAt:new Date(),updatedAt:new Date(),
       result,restaurantOrderId:result.id,reasonCode:null}).where(actionWhere(c,row.id)).returning()
     await event(c,saved,'confirmed',{restaurantOrderId:result.id})
     return saved
   })
   await db.execute(sql`RELEASE SAVEPOINT offline_write`)
   deferIfCollecting(()=>flushEffects(effects))
   return {row:value,replayed:false}
 }catch(error){
   await db.execute(sql`ROLLBACK TO SAVEPOINT offline_write`)
   await db.execute(sql`RELEASE SAVEPOINT offline_write`)
   const code=(error as {cause?:{code?:string}}).cause?.code
   if(!(error instanceof AbortWrite)&&!['23505','23503','23514'].includes(code??''))throw error
   if(releaseExpired)return fail(409)
   const reason=error instanceof AbortWrite?(await error.response.clone().json()).error:'ORDER_CONFLICT'
   return {row:await hold(c,row,String(reason).slice(0,80)),replayed:false}
 }
}

export async function direct(request:Request,operation:string,id?:string,lineId?:string){
 return authenticated(request,requireBranchAccess,async c=>{
   const parsed=await validateBody(request,directBody,{keepNulls:true})
   if(!parsed.success)return parsed.response
   const action=parsed.data.prepared
   if(action.operation!==operation||request.headers.get('Idempotency-Key')!==action.idempotencyKey||
      (id&&id!==action.restaurantOrderId)||(lineId&&lineId!==action.body.id))return fail(409)
   const {row}=await replay(c,action)
   return row.state==='confirmed'?NextResponse.json(row.result):NextResponse.json(outcome(row),{status:409})
 })
}

export async function isPrepared(request:Request){
 if(request.headers.has('X-Pos-Prepared'))return true
 const parsed=await validateBody(request.clone(),z.unknown(),{keepNulls:true})
 const body=parsed.success?parsed.data:null
 return !!body&&typeof body==='object'&&['prepared','deviceProof','actionId','grantId','clientOrderId','deviceSequence','commandDigest','deviceId','installationId','snapshotId','formatVersion'].some(k=>Object.hasOwn(body,k))
}
