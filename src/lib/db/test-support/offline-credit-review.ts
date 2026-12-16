import { type commandsFor } from './offline-commands'
import { call, prove } from './offline-fixture'
import { cashBill, attempt } from './offline-cash'
import { canonical, sealCommand, type QueueContext } from '@/lib/pos/offline/queue'
import { PUT as issue } from '@/app/api/pos/offline/devices/[deviceId]/credit/route'
import { POST as revoke } from '@/app/api/pos/offline/devices/[deviceId]/revoke/route'
import { POST as snapshot } from '@/app/api/pos/offline/snapshot/route'
import { POST as challenge } from '@/app/api/pos/offline/quarantine/challenges/route'
import { POST as status } from '@/app/api/pos/offline/quarantine/status/route'
import { POST as reset } from '@/app/api/pos/offline/devices/[deviceId]/reset/route'
import { POST as upload } from '@/app/api/pos/offline/quarantine/route'

export async function creditReview(f:Awaited<ReturnType<typeof commandsFor>>,kind:'conflict'|'device'|'grant'|'stock'|'paid'|'missing-parent'){
  const {pg,deviceId,grantId,scope:{tenantId}}=f
  const query=(text:string,args:string[])=>'exec' in pg?pg.query(text,args):pg.query(text,args)
  const customerId=crypto.randomUUID()
  await query("insert into customers(id,tenant_id,name,credit_limit) values($1,$2,'Buyer',5)",[customerId,tenantId])
  const allocation=await (await call(issue,{currency:'KWD',settingsRevision:'0',grantId,reason:'Dinner service',
    allocations:[{customerId,amount:'2.500'}]},{deviceId})).json()
  const fresh=await (await call(snapshot,{deviceId,grantId,grant:f.token,openingId:f.scope.openingId,
    ...await prove(f.key,{deviceId,purpose:'prepare'})})).json()
  const {order,body,common,pay}=await cashBill(f)
  let originalSale:string|null=null
  let resetDevice:(()=>Promise<Response>)|undefined
  if(kind==='paid'){
    const original=await attempt(pay)
    expect(original.status).toBe(200)
    originalSale=(await original.json()).id
    body.offlineReceiptNo=body.offlineReceiptNo.slice(0,-1)+'2'
  }
  if(kind==='missing-parent'){
    // Expiry holds the sale before dependency replay, even when the bill exists.
    common.dependsOn=[crypto.randomUUID()]
    await query("update pos_offline_grants set issued_at=now()-interval '25 hours',expires_at=now()-interval '1 hour' where tenant_id=$1 and id=$2",
      [tenantId,grantId])
  }
  const cmd=f.make(kind==='paid'?3:2,{...common,snapshotId:fresh.snapshotId,evidence:{manifest:fresh.manifest,prices:fresh.content.prices},
    origin:'online',operation:'sale.create',body:{...body,generationId:allocation.generationId,
      allocationId:allocation.allocations[0].allocationId,cashRetained:'0.000',cashTendered:'0.000',change:'0.000',
      request:{...body.request,customerId,payments:[{method:'credit',amount:'2.500'}]}}})
  const restoreBuyer=()=>query('update restaurant_orders set customer_id=$3 where tenant_id=$1 and id=$2',[tenantId,order.id,customerId])
  if(kind==='stock'){
    await restoreBuyer()
    await query('update items set track_stock=true where tenant_id=$1 and id=$2',[tenantId,f.line.itemId])
    await query('insert into warehouse_stock(tenant_id,item_id,warehouse_id,current_stock) values($1,$2,$3,1)',
      [tenantId,f.line.itemId,f.scope.warehouseId])
    expect((await attempt(cmd)).status).toBe(409)
  }else if(kind==='conflict'||kind==='paid'||kind==='missing-parent'){
    // The online order lost its buyer or was paid before the signed receipt arrived.
    expect((await attempt(cmd)).status).toBe(409)
  }else{
    await restoreBuyer()
    const signingKey=await crypto.subtle.importKey('jwk',f.key.privateKey.export({format:'jwk'}),{name:'ECDSA',namedCurve:'P-256'},false,['sign'])
    const q={scope:f.scope,grant:f.token,recovery:f.rsa.publicKey.export({format:'jwk'}),
      recoveryId:'archive',signingKey} as unknown as QueueContext
    const parent=(await query('select request_body from pos_offline_actions where tenant_id=$1 and id=$2',
      [tenantId,common.dependsOn[0]])).rows[0] as {request_body:object}
    const items=[await sealCommand(q,parent.request_body),await sealCommand(q,cmd)]
    if(kind==='device')expect((await call(revoke,{expectedGrantVersion:1,reason:'Retired'},{deviceId})).status).toBe(200)
    else await query("update pos_offline_grants set revoked_at=now(),revoked_by=user_id,revocation_reason='Removed' where tenant_id=$1 and id=$2",[tenantId,grantId])
    const proof=async(items:object[],purpose:string)=>{
      const requestDigest=f.hash(canonical(items)),routing={grant:f.token,deviceId}
      const {challengeId,challenge:value}=await (await call(challenge,{...routing,purpose,requestDigest})).json()
      return {...routing,items,challengeId,challenge:value,deviceProof:f.proof(canonical({challenge:value,purpose,requestDigest}))}
    }
    const uploaded=await call(upload,await proof(items,'quarantine_upload'))
    expect(uploaded.status).toBe(202)
    const {receipts}=await uploaded.json()
    resetDevice=async()=>{
      const {results}=await (await call(status,await proof(receipts,'quarantine_ack'))).json()
      return call(reset,{acks:results.map((row:{ack:string})=>row.ack),userId:f.cashier},{deviceId})
    }
  }
  const review=(await query('select id,chain_digest,category from pos_offline_reviews where tenant_id=$1 and action_id=$2',
    [tenantId,cmd.actionId])).rows[0] as {id:string,chain_digest:string,category:string}
  expect(review.category).toBe(kind==='device'||kind==='grant'||kind==='missing-parent'?'quarantine':kind==='stock'?'stock':'conflict')
  return {cmd,order,allocation,restoreBuyer,originalSale,resetDevice,params:{reviewId:review.id},
    decision:{decisionId:crypto.randomUUID(),expectedReviewVersion:'1',chainDigest:review.chain_digest,reason:'Verified receipt'}}
}
