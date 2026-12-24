/** @jest-environment node */
import 'fake-indexeddb/auto'
import { openStore,completed,freezeCredit } from '../offline/store'
import { createVault,installationKey,personalKey,partitionKey } from '../offline/crypto'
import { accept,chargeAccount,availableCredit,receipts,restore } from '../offline/queue'
import { spendAllowance } from '../offline/credit'

it('shares KWD 8 across bills and refuses even one excess fils',()=>{
  const first=spendAllowance({remaining:'8.000',customers:{a:'5.000',b:'4.000'}},'a','5.000','KWD')
  expect(()=>spendAllowance(first,'a','0.001','KWD')).toThrow()
  expect(()=>spendAllowance(first,'b','3.001','KWD')).toThrow()
  expect(spendAllowance(first,'b','3.000','KWD').remaining).toBe('0.000')
})

it('rolls back the receipt and bill on allowance failure and shares consumption across cashier vaults',async()=>{
 const id=()=>crypto.randomUUID()
 const scope={tenantId:id(),userId:id(),branchId:id(),activityId:id(),posProfileId:id(),deviceId:id()}
 const db=await openStore(),installationId=id(),snapshotId=id()
 const {key}=await createVault(scope,await personalKey(scope,new Uint8Array(32)))
 const signing=await installationKey()
 const recovery=await crypto.subtle.generateKey({name:'RSA-OAEP',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['encrypt','decrypt'])
 const q={scope,installationId,snapshotId,grantId:id(),openingId:id(),warehouseId:id(),membershipId:null,key,signingKey:signing.privateKey,
   recovery:await crypto.subtle.exportKey('jwk',recovery.publicKey),recoveryId:'r',grant:'signed',evidence:{},check:async()=>60000,allowedActions:['sale.create','order.complete'],receiptPrefix:'ABCD1234',
   credit:{generationId:id(),currency:'KWD',deviceCap:'8.000',assignments:[
     {customerId:'a',allocationId:id(),amount:'5.000'},{customerId:'b',allocationId:id(),amount:'3.000'}]}}
 const tx=db.transaction(['installation','authority'],'readwrite')
 tx.objectStore('installation').put({deviceId:scope.deviceId,counters:{device:0,receipt:0},revision:0},[scope.tenantId,installationId])
 tx.objectStore('authority').put({snapshotId},partitionKey(scope))
 const bill={clientOrderId:id(),localRevision:0,orderType:'takeaway' as const,items:[{id:id(),itemId:id(),quantity:1,unitPrice:'4.750'}]}

 await completed(tx)
 const quote=(amount:string)=>({currency:'KWD',amount,request:{total:amount,cartItems:[]}} as unknown as Parameters<typeof chargeAccount>[3])
 const buyer={...bill,customerId:'a'}
 await expect(chargeAccount(db,q,{...buyer,orderType:'delivery',deliveryFee:'0.000'},quote('5.000')))
   .rejects.toThrow('DELIVERY_REQUIRES_ONLINE')
 const put=IDBObjectStore.prototype.put
 const broken=jest.spyOn(IDBObjectStore.prototype,'put').mockImplementation(function(this:IDBObjectStore,value,key){
   if(this.name==='allowances')throw Error('quota')
   return put.call(this,value,key)
 })
 try{
   await expect(chargeAccount(db,q,buyer,quote('5.000'))).rejects.toThrow()
 }finally{broken.mockRestore()}
 expect((await restore(db,q)).actions).toHaveLength(0)
 expect(await receipts(db,q)).toHaveLength(0)
 expect((await availableCredit(db,q)).remaining).toBe('8.000')
 await chargeAccount(db,q,buyer,quote('5.000'))
 expect(await receipts(db,q)).toMatchObject([{cashTendered:'0.000',amount:'5.000',receiptReference:'OFF-ABCD1234-00000001'}])
 await expect(chargeAccount(db,q,buyer,quote('5.000'))).rejects.toThrow()
 db.close()
 const reopened=await openStore()
 const second={...scope,userId:id()}
 const vault=await createVault(second,await personalKey(second,new Uint8Array(32)))
 const next={...q,scope:second,key:vault.key,grantId:id(),snapshotId:id()}
 const auth=reopened.transaction('authority','readwrite')
 auth.objectStore('authority').put({snapshotId:next.snapshotId},partitionKey(second))
 await completed(auth)
 expect(await availableCredit(reopened,next)).toEqual({remaining:'3.000',customers:{a:'0.000',b:'3.000'}})
 const other={...buyer,clientOrderId:id(),customerId:'b'}
 await expect(chargeAccount(reopened,next,other,quote('3.001'))).rejects.toThrow()
 // Expiry, quarantine, a different branch and a replacement enrollment cannot reset this counter.
 await expect(chargeAccount(reopened,{...next,check:async()=>0},other,quote('3.000'))).rejects.toThrow()
 for(const scope of [{...second,branchId:id()},{...second,deviceId:id()}]){
   await expect(chargeAccount(reopened,{...next,scope},other,quote('3.000'))).rejects.toThrow()
 }
 const suspend=async(suspended:boolean)=>{
   const tx=reopened.transaction('authority','readwrite')
   tx.objectStore('authority').put({snapshotId:next.snapshotId,suspended},partitionKey(second))
   await completed(tx)
 }
 await suspend(true)
 await expect(chargeAccount(reopened,next,other,quote('3.000'))).rejects.toThrow()
 await suspend(false)
 expect((await availableCredit(reopened,next)).remaining).toBe('3.000')
 await chargeAccount(reopened,next,other,quote('3.000'))
 expect((await availableCredit(reopened,q)).remaining).toBe('0.000')
 const freeze=()=>freezeCredit(reopened,scope.tenantId,installationId,scope.deviceId,q.credit.generationId,'End shift')
 const frozen=await freeze()
 expect(frozen.finalSequence).toBe('2')
 expect(frozen.confirmedActions).toHaveLength(2)
 expect(await freeze()).toEqual(frozen)
 // A failed settlement leaves the device open to non-credit actions; the retry
 // must report the current device sequence, or the server refuses it forever.
 await accept(reopened,next,{...bill,clientOrderId:id()},'order.complete',{status:'completed'})
 const retried=await freeze()
 expect(retried).toEqual({...frozen,finalSequence:'3'})
 await expect(chargeAccount(reopened,next,other,quote('0.001'))).rejects.toThrow()
 await expect(availableCredit(reopened,next)).rejects.toThrow('CREDIT_RECONCILIATION_REQUIRED')
 await freezeCredit(reopened,scope.tenantId,installationId,scope.deviceId,id(),'Later generation')
 await expect(availableCredit(reopened,q)).rejects.toThrow('CREDIT_RECONCILIATION_REQUIRED')
 reopened.close()
})
