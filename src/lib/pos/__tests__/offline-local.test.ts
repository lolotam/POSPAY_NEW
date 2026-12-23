/** @jest-environment node */
import 'fake-indexeddb/auto'
import {createHash,generateKeyPairSync,sign} from 'node:crypto'
import {unlockPrepared,clock} from '../offline/local'
import {personalKey,createVault,installationKey,partitionKey,seal} from '../offline/crypto'
import {commitSnapshot,completed,openStore,requestValue} from '../offline/store'
import {receipts,restore} from '../offline/queue'
import {encode} from '../offline/credential'

it('unlocks only the active signed snapshot with the original installation and a fresh personal assertion',async()=>{
 const scope={tenantId:'t',activityId:'r',branchId:'a',deviceId:'d',posProfileId:'p',userId:'u'}
 const origin='https://register.test',rpId='register.test'
 const id='Y3JlZA',userHandle='dXNlcg'
 const signing=generateKeyPairSync('ec',{namedCurve:'prime256v1'})
 const person=generateKeyPairSync('ec',{namedCurve:'prime256v1'})
 const installation=await installationKey()
 const {kty,crv,x,y}=await crypto.subtle.exportKey('jwk',installation.publicKey)
 const digest=(s:string|Buffer)=>createHash('sha256').update(s).digest()
 const hash=digest(JSON.stringify({crv,kty,x,y})).toString('hex')
 const shared={...scope,installationId:'inst',idleMinutes:5,grantVersion:1}
 const iat=Math.floor(Date.now()/1000)
 function signed(aud:string,body:object){
   const json=(v:unknown)=>Buffer.from(JSON.stringify(v)).toString('base64url')
   const input=json({alg:'ES256',kid:'test'})+'.'+json({...shared,iss:origin,aud,...body})
   return input+'.'+sign('sha256',Buffer.from(input),{key:signing.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url')
 }
 const descriptor=signed('pos-unlock',{origin,rpId,credentialId:id,bindingId:'b',signCount:0,userHandle,version:1,publicKey:person.publicKey.export({format:'jwk'})})
 const grant=signed('offline-pos',{jti:'grant',allowedActions:['order.create'],credentialId:'b',credentialVersion:1,deviceKeyThumbprint:hash,iat,exp:iat+86400})
 const secret=crypto.getRandomValues(new Uint8Array(32))
 const {key,wrappedDataKey}=await createVault(scope,await personalKey(scope,secret))
 const row={...shared,grantId:"grant",wrappedDataKey,descriptor,publicKeys:{test:signing.publicKey.export({format:'jwk'})},snapshotId:'s',
   lastCompleteSync:Date.now(),issuedAt:iat*1000,installationPublicKey:{kty,crv,x,y}}
 let counter=0
 class Personal {
   id=id
   rawId=Buffer.from(id,'base64url')
   response
   constructor(challenge:string){
     const client=Buffer.from(JSON.stringify({type:'webauthn.get',origin,challenge}))
     const auth=Buffer.concat([digest(rpId),Buffer.from([5,0,0,0,++counter])])
     this.response={userHandle:Buffer.from(userHandle,'base64url'),clientDataJSON:client,authenticatorData:auth,
       signature:sign('sha256',Buffer.concat([auth,digest(client)]),person.privateKey)}
   }
   getClientExtensionResults(){return {prf:{results:{first:secret.slice().buffer}}}}
 }
 const get=jest.fn(async({publicKey})=>new Personal(encode(publicKey.challenge)))
 Object.defineProperty(globalThis,'location',{value:{origin},configurable:true})
 Object.defineProperty(globalThis,'PublicKeyCredential',{value:Personal,configurable:true})
 Object.defineProperty(globalThis,'navigator',{value:{credentials:{get}},configurable:true})
 const db=await openStore()
 try{
   await commitSnapshot(db,{scope,installationId:'inst',signingKey:installation.privateKey,key,wrappedDataKey,
     text:JSON.stringify({grant,publicKeys:row.publicKeys,descriptor,content:{rules:{allowDiscountChange:false,maxDiscountPercent:'5.000'},shift:{entryNumber:'A1-1',openingEntryId:'o',warehouseId:'w'},company:{currency:'KWD',timezone:'Asia/Tokyo'},bills:[],menu:[],links:[],tables:[]},title:'Private',snapshotId:'s',lastCompleteSync:row.lastCompleteSync}),snapshotId:'s',revision:0,writer:'a',counters:{device:0,receipt:0},free:10000000})
   db.transaction('authority','readwrite').objectStore('authority').put({...row,elapsedCheckpoints:{...clock(),elapsed:1000}},partitionKey(scope))
   await expect(unlockPrepared({...row,publicKeys:{...row.publicKeys,extra:row.publicKeys.test}})).rejects.toThrow('Register trust changed')
   const view=await unlockPrepared(row)
   expect(view.title).toBe('Private')
   expect(view.register?.data.timeZone).toBe('Asia/Tokyo')
   expect(view.register?.data.currency).toBe('KWD')
   expect(view.entryNumber).toBe('A1-1')
   expect(view.register?.data).toMatchObject({allowDiscountChange:false,maxDiscountPercent:'5.000'})
   view.release()
   await expect(unlockPrepared({...row,userId:'other'})).rejects.toThrow()
   get.mockResolvedValueOnce(await get.mock.results[0].value)
   await expect(unlockPrepared(row)).rejects.toThrow()
   const other=await installationKey()
   db.transaction('installation','readwrite').objectStore('installation').put({deviceId:'d',signingKey:other.privateKey},['t','inst'])
   await expect(unlockPrepared(row)).rejects.toThrow()
 }finally{db.close()}
})
it('reopens a pre-service-charge prepared register without inferring service policy or allowing removal',async()=>{
 const scope={tenantId:'t-legacy',activityId:'r-legacy',branchId:'a-legacy',deviceId:'d-legacy',posProfileId:'p-legacy',userId:'u-legacy'}
 const origin='https://register.test',rpId='register.test'
 const id='Y3JlZC1sZWdhY3k',userHandle='dXNlci1sZWdhY3k'
 const signing=generateKeyPairSync('ec',{namedCurve:'prime256v1'})
 const person=generateKeyPairSync('ec',{namedCurve:'prime256v1'})
 const installation=await installationKey()
 const {kty,crv,x,y}=await crypto.subtle.exportKey('jwk',installation.publicKey)
 const digest=(s:string|Buffer)=>createHash('sha256').update(s).digest()
 const hash=digest(JSON.stringify({crv,kty,x,y})).toString('hex')
 const shared={...scope,installationId:'inst-legacy',idleMinutes:5,grantVersion:1}
 const iat=Math.floor(Date.now()/1000)
 function signed(aud:string,body:object){
   const json=(v:unknown)=>Buffer.from(JSON.stringify(v)).toString('base64url')
   const input=json({alg:'ES256',kid:'test'})+'.'+json({...shared,iss:origin,aud,...body})
   return input+'.'+sign('sha256',Buffer.from(input),{key:signing.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url')
 }
 const descriptor=signed('pos-unlock',{origin,rpId,credentialId:id,bindingId:'b-legacy',signCount:0,userHandle,version:1,publicKey:person.publicKey.export({format:'jwk'})})
 const grant=signed('offline-pos',{jti:'grant-legacy',allowedActions:['order.create'],credentialId:'b-legacy',credentialVersion:1,deviceKeyThumbprint:hash,iat,exp:iat+86400})
 const secret=crypto.getRandomValues(new Uint8Array(32))
 const {key,wrappedDataKey}=await createVault(scope,await personalKey(scope,secret))
 const row={...shared,grantId:'grant-legacy',wrappedDataKey,descriptor,publicKeys:{test:signing.publicKey.export({format:'jwk'})},snapshotId:'s-legacy',
   lastCompleteSync:Date.now(),issuedAt:iat*1000,installationPublicKey:{kty,crv,x,y}}
 let counter=0
 class Personal {
   id=id
   rawId=Buffer.from(id,'base64url')
   response
   constructor(challenge:string){
     const client=Buffer.from(JSON.stringify({type:'webauthn.get',origin,challenge}))
     const auth=Buffer.concat([digest(rpId),Buffer.from([5,0,0,0,++counter])])
     this.response={userHandle:Buffer.from(userHandle,'base64url'),clientDataJSON:client,authenticatorData:auth,
       signature:sign('sha256',Buffer.concat([auth,digest(client)]),person.privateKey)}
   }
   getClientExtensionResults(){return {prf:{results:{first:secret.slice().buffer}}}}
 }
 const get=jest.fn(async({publicKey})=>new Personal(encode(publicKey.challenge)))
 Object.defineProperty(globalThis,'location',{value:{origin},configurable:true})
 Object.defineProperty(globalThis,'PublicKeyCredential',{value:Personal,configurable:true})
 Object.defineProperty(globalThis,'navigator',{value:{credentials:{get}},configurable:true})
 const legacyBill={
   id:'order-legacy',clientOrderId:'client-legacy',status:'open',orderType:'dine_in',tableId:'table-legacy',
   updatedAt:'2026-12-01T09:00:00.000Z',pendingOfflineActionId:'act-legacy-1',
   items:[{id:'line-legacy',itemId:'item-legacy',quantity:1,unitPrice:'4.750'}],
   subtotal:'4.750',total:'4.750',
 }
 const receiptRef='OFF-ABCDE123-00000001'
 const receiptPayload={
   receiptReference:receiptRef,clientOrderId:'client-legacy',actionId:'act-legacy-receipt',
   capturedAt:'2026-12-01T08:55:00.000Z',amount:'4.750',currency:'KWD',
   cashTendered:'5.000',cashRetained:'4.750',change:'0.250',
   request:{
     cartItems:[{restaurantOrderItemId:'line-legacy',itemId:'item-legacy',name:'Tea',quantity:1,unitPrice:'4.750',total:'4.750',discount:'0.000',taxAmount:'0.000'}],
     payments:[{method:'cash',amount:'5.000'}],total:'4.750',subtotal:'4.750',
   },
 }
 const db=await openStore()
 let view:Awaited<ReturnType<typeof unlockPrepared>>|undefined
 try{
   await commitSnapshot(db,{scope,installationId:'inst-legacy',signingKey:installation.privateKey,key,wrappedDataKey,
     text:JSON.stringify({grant,publicKeys:row.publicKeys,descriptor,content:{rules:{allowDiscountChange:false,maxDiscountPercent:'5.000'},shift:{entryNumber:'A1-1',openingEntryId:'o-legacy',warehouseId:'w-legacy'},company:{currency:'KWD',timezone:'Asia/Tokyo'},bills:[legacyBill],menu:[],links:[],tables:[]},title:'Legacy',snapshotId:'s-legacy',lastCompleteSync:row.lastCompleteSync}),
     snapshotId:'s-legacy',revision:0,writer:'a',counters:{device:1,receipt:1},free:10000000})
   const receiptRecord=await seal(scope,'receipt:'+receiptRef,key,JSON.stringify(receiptPayload))
   const priorAuth=await requestValue(db.transaction('authority').objectStore('authority').get(partitionKey(scope)))
   const seedTx=db.transaction(['authority','receipts'],'readwrite',{durability:'strict'})
   seedTx.objectStore('authority').put({...priorAuth,...row,elapsedCheckpoints:{...clock(),elapsed:1000}},partitionKey(scope))
   seedTx.objectStore('receipts').put({id:receiptRef,record:receiptRecord,state:'original'},[...partitionKey(scope),receiptRef])
   await completed(seedTx)

   view=await unlockPrepared(row)
   const reg=view.register!
   expect(reg.data.service).toBeUndefined()
   expect(reg.q.service).toBeUndefined()
   expect(reg.q.allowedActions).not.toContain('service.remove')
   expect(reg.data.bills).toHaveLength(1)
   const openedBill=reg.data.bills[0]
   expect(openedBill).toMatchObject({
     status:'open',clientOrderId:'client-legacy',restaurantOrderId:'order-legacy',
     confirmedVersion:'2026-12-01T09:00:00.000Z',localRevision:0,protectedAttempt:true,
     subtotal:'4.750',total:'4.750',
   })
   for(const field of ['serviceState','serviceRateBps','servicePolicyRevision','serviceCurrency','serviceBase','serviceAmount','serviceRemovalId','serviceRemoval']){
     expect(openedBill).not.toHaveProperty(field)
   }
   expect(await receipts(reg.db,reg.q)).toEqual([{...receiptPayload,printOwnership:'original'}])

   await expect(reg.save(openedBill,'service.remove',{})).rejects.toThrow('SERVICE_CHARGE_REMOVAL_FORBIDDEN')
   expect(await restore(reg.db,reg.q)).toEqual({actions:[],bills:[]})
   expect(await receipts(reg.db,reg.q)).toEqual([{...receiptPayload,printOwnership:'original'}])
   const installAfter=await requestValue(reg.db.transaction('installation').objectStore('installation').get([scope.tenantId,'inst-legacy']))
   expect(installAfter).toMatchObject({counters:{device:1,receipt:1},revision:1})
   expect(openedBill.protectedAttempt).toBe(true)
 }finally{
   view?.release()
   db.close()
 }
})
