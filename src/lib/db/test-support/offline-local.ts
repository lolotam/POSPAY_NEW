import {fromMinor} from '@/lib/money'
import { openStore } from '@/lib/pos/offline/store'
import { createVault,installationKey,personalKey,partitionKey } from '@/lib/pos/offline/crypto'
export async function localRegister(){
 const id=()=>crypto.randomUUID()
 const scope={tenantId:id(),userId:id(),branchId:id(),activityId:id(),posProfileId:id(),deviceId:id()}
 const db=await openStore(),installationId=id(),snapshotId=id()
 const {key}=await createVault(scope,await personalKey(scope,new Uint8Array(32)))
 const signing=await installationKey()
 const recovery=await crypto.subtle.generateKey({name:'RSA-OAEP',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['encrypt','decrypt'])
 const q={scope,installationId,snapshotId,grantId:id(),openingId:id(),warehouseId:id(),membershipId:null,key,signingKey:signing.privateKey,
   recovery:await crypto.subtle.exportKey('jwk',recovery.publicKey),recoveryId:'r',grant:'signed',evidence:{},check:async()=>60000,allowedActions:['order.create','line.update','sale.create','order.complete','kitchen.send']}
 const tx=db.transaction(['installation','authority'],'readwrite')
 tx.objectStore('installation').put({deviceId:scope.deviceId,signingKey:signing.privateKey,counters:{device:0,receipt:0},revision:0},[scope.tenantId,installationId])
 tx.objectStore('authority').put({snapshotId},partitionKey(scope))
 const bill={clientOrderId:id(),localRevision:0,orderType:'takeaway' as const,items:[{id:id(),itemId:id(),quantity:1,unitPrice:fromMinor(BigInt(4750),'KWD')}]}
 return {id,scope,db,q,bill}
}
