/** @jest-environment node */
import 'fake-indexeddb/auto'
import {createHash,generateKeyPairSync,sign} from 'node:crypto'
import {unlockPrepared,clock} from '../offline/local'
import {personalKey,createVault,installationKey,partitionKey} from '../offline/crypto'
import {commitSnapshot,openStore} from '../offline/store'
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
