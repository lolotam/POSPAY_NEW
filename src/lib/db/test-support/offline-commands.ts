import {fromMinor} from '@/lib/money'
jest.mock('@/lib/websocket/broadcast',()=>({broadcastChange:jest.fn(),logAndBroadcast:jest.fn()}))
import {createHash,generateKeyPairSync,sign} from 'node:crypto'
import {setup,enroll,pair,prove,call,origin} from './offline-fixture'
import {signed} from '@/lib/pos/offline/signing'
import {POST as snapshot} from '@/app/api/pos/offline/snapshot/route'
import {canonical,type Command} from '@/lib/pos/offline/queue'

export async function commands(price=fromMinor(BigInt(1250),'KWD')){
 return commandsFor(await setup(),price)
}
type Seed=Omit<Awaited<ReturnType<typeof setup>>,'pg'>
export async function commandsFor<T extends Seed & {pg:Awaited<ReturnType<typeof setup>>['pg']|import('pg').Pool}>(f:T,price=fromMinor(BigInt(1250),'KWD'),signer=pair()){
 const key=pair(),server=signer,rsa=generateKeyPairSync('rsa',{modulusLength:2048})
 process.env.POS_OFFLINE_SIGNING_ID='current'
 process.env.POS_OFFLINE_SIGNING_KEY=server.privateKey.export({format:'pem',type:'pkcs8'}).toString()
 process.env.POS_OFFLINE_PUBLIC_KEYS=JSON.stringify({current:server.jwk})
 process.env.POS_OFFLINE_RECOVERY_ID='archive'
 process.env.POS_OFFLINE_RECOVERY_PUBLIC=rsa.publicKey.export({format:'pem',type:'spki'}).toString()
 process.env.POS_OFFLINE_RECOVERY_KEY=rsa.privateKey.export({format:'pem',type:'pkcs8'}).toString()
 const device=await enroll(f,key)
 const id=()=>crypto.randomUUID(),grantId=id()
 const {deviceId,installationId}=device
 const op=f.openings[0]
 const db=f.pg
 const pg={query:(text:string,values:unknown[])=>'exec' in db?db.query(text,values):db.query(text,values)}
 const scope={tenantId:f.a.tenantId,branchId:op.branchId,deviceId,posProfileId:op.posProfileId,openingId:op.id,
   userId:f.cashier,membershipId:null,warehouseId:op.warehouseId,activityId:((await pg.query('select activity_id id from branches where tenant_id=$1 and id=$2',[op.tenantId,op.branchId])).rows[0] as {id:string}).id}
 const actions=['order.create','order.update','line.add','line.update','line.remove','kitchen.send','kitchen.handoff','sale.create','order.complete','payment.verify','service.remove']
 const now=Math.floor(Date.now()/1000)
 const token=signed(origin,'offline-pos',{...scope,jti:grantId,deviceId,installationId,grantVersion:1,deviceKeyThumbprint:key.keyThumbprint,iat:now,exp:now+86400,allowedActions:actions}).token
 const hash=(s:string)=>createHash('sha256').update(s).digest('hex')
 await pg.query(`with c as (insert into pos_offline_credentials(tenant_id,branch_id,device_id,user_id,credential_id,public_key,algorithm,user_handle,rp_id,origin)
   select tenant_id,branch_id,id,enrolled_by,id::text,'x',-7,'h',$7,$1 from pos_offline_devices where tenant_id=$2 and id=$3 returning *)
   insert into pos_offline_grants(id,tenant_id,branch_id,device_id,user_id,credential_id,credential_version,grant_version,signing_key_id,grant_digest,permissions,idle_minutes,expires_at)
   select $4,tenant_id,branch_id,device_id,user_id,id,1,1,'current',$5,$6,5,now()+interval '24 hours' from c`,
   [origin,scope.tenantId,deviceId,grantId,hash(token),JSON.stringify(actions),new URL(origin).hostname])
 await pg.query('update items set selling_price=$1 where tenant_id=$2 and id=$3',[price,scope.tenantId,f.a1.line.itemId])
 const response=await call(snapshot,{deviceId,grantId,grant:token,openingId:op.id,...await prove(key,{deviceId,purpose:'prepare'})})
 if(!response.ok)throw Error(await response.text())
 const {content,snapshotId,manifest}=await response.json()
 const proof=(s:string)=>sign('sha256',Buffer.from(s),{key:key.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url')
 const line={id:id(),itemId:f.a1.line.itemId,quantity:2,unitPrice:price}
 function make(sequence=1,overrides:Partial<Command>={}):Command{
   const draft={formatVersion:1,actionId:id(),idempotencyKey:id(),deviceSequence:String(sequence),origin:'offline',scope,deviceId,installationId,
     grantId,snapshotId,clientOrderId:id(),operation:'order.create',capturedAt:new Date().toISOString(),dependsOn:[],
     body:{orderType:'takeaway',items:[{...line,id:id()}]},evidence:{prices:content.prices,manifest},...overrides}
   const commandDigest=hash(canonical(draft))
   return {...draft,commandDigest,deviceProof:proof(commandDigest)}
 }
 return {...f,key,deviceId,installationId,grantId,token,scope,make,line,proof,rsa,content,hash,server}
}

import {direct} from '@/lib/pos/offline/replay'
export function submit(cmd:Command){
 return call(req=>direct(req,cmd.operation),{prepared:cmd},{},cmd.idempotencyKey as ReturnType<typeof crypto.randomUUID>)
}

import {submitPortions,freezeBatch,disposition} from '@/lib/pos/offline/queue'
export async function preparedKitchen(f:Awaited<ReturnType<typeof commands>>){
 const parent=f.make()
 const order=await (await submit(parent)).json()
 const {batch}=submitPortions({...order,localRevision:0})
 const key=await crypto.subtle.importKey('jwk',f.key.privateKey.export({format:'jwk'}),{name:'ECDSA',namedCurve:'P-256'},false,['sign'])
 const command=f.make(2,{origin:'online',operation:'kitchen.send',body:batch,clientOrderId:parent.clientOrderId,
   restaurantOrderId:order.id,baseVersion:order.updatedAt,dependsOn:[parent.actionId]})
 return {...command,frozen:await freezeBatch(disposition(batch,'not_handed'),key)}
}
