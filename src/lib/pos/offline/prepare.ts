import { installationKey, personalKey, createVault, rewrap, type Envelope, unlock, partitionKey, type Partition } from './crypto'
import { decode, encode, signedPayload, type Descriptor } from './credential'
import { assertion, clock, type Prepared } from './local'
import { commitSnapshot, openStore, loadSnapshot } from './store'
import { canonicalValue, OFFLINE_KITCHEN_ROUTING_VERSION, parseOfflineKitchenRouting } from './station-receipts'

export async function post(path:string,body:unknown,key=crypto.randomUUID()){
  const response=await fetch('/api/pos/offline/'+path,{method:'POST',cache:'no-store',redirect:'error',
    headers:{'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(body)})
  const value=await response.json()
  if(!response.ok)throw Error(value.error ?? 'REGISTER_UNAVAILABLE')
  return value
}

async function readRecord<T>(store:string,id:string[]):Promise<T|undefined>{
  const db=await openStore()
  try{
    return await new Promise<T|undefined>((resolve,reject)=>{
      const req=db.transaction(store).objectStore(store).get(id)
      req.onsuccess=()=>resolve(req.result)
      req.onerror=()=>reject(req.error)
    })
  }finally{db.close()}
}

export async function persistedKey(tenantId:string){
  const id=[tenantId,'signing-key']
  const db=await openStore()
  try{
    const key=await installationKey()
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction('installation','readwrite',{durability:'strict'})
      const store=tx.objectStore('installation')
      const current=store.get(id)
      current.onsuccess=()=>{if(!current.result)store.add(key,id)}
      tx.oncomplete=()=>resolve()
      tx.onabort=()=>reject(Error('Key persistence failed'))
    })
  }finally{db.close()}
  const restored=await readRecord<CryptoKeyPair>('installation',id)
  if(!restored || restored.privateKey.extractable)throw Error('Key unavailable')
  return restored
}

export async function deviceSignature(key:CryptoKey,challenge:string){
  return encode(new Uint8Array(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,new TextEncoder().encode(challenge))))
}

async function hash(value:string){
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))
  return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')
}

async function ceremony(key:CryptoKey,body:object){
  const {challengeId,challenge,options}=await post('challenges',body)
  return {options,proof:{challengeId,challenge,deviceProof:await deviceSignature(key,challenge)}}
}

export async function enrollment(tenantId:string,branchId:string,posProfileId:string,label:string){
  const key=await persistedKey(tenantId)
  const {crv,kty,x,y}=await crypto.subtle.exportKey('jwk',key.publicKey)
  const publicKey={crv,kty,x,y}
  const keyThumbprint=await hash(JSON.stringify(publicKey))
  const {proof}=await ceremony(key.privateKey,{purpose:'enroll',branchId,posProfileId,keyThumbprint})
  return post('devices',{...proof,branchId,posProfileId,label,publicKey})
}

interface Installation {
  deviceId:string
  revision:number
  counters:{device:number,receipt:number}
}
export async function installationProof(tenantId:string,deviceId:string){
  const key=await persistedKey(tenantId)
  return (await ceremony(key.privateKey,{purpose:'prepare',deviceId})).proof
}

interface Replacement { scope:Partition, credentialId:string, wrapping:CryptoKey, wrappedDataKey:Envelope }

async function bind(key:CryptoKey,deviceId:string,old?:Replacement){
  const registration=await ceremony(key,{purpose:'credential_register',deviceId,replace:old?.credentialId})
  const options=registration.options
  const credential=await navigator.credentials.create({publicKey:{...options,
    excludeCredentials:options.excludeCredentials.map((item:{id:string})=>({...item,id:decode(item.id)})),
    user:{...options.user,id:decode(options.user.id)},challenge:decode(registration.proof.challenge)}})
  if(!(credential instanceof PublicKeyCredential))throw Error('Registration unavailable')
  const r=credential.response as AuthenticatorAttestationResponse
  const prf=(credential.getClientExtensionResults() as {prf?:{enabled:boolean}}).prf
  if(!prf?.enabled)throw Error('PRF unavailable')
  if(old){
    const spki=r.getPublicKey()
    if(!spki || r.getPublicKeyAlgorithm()!==-7)throw Error('Unsupported credential')
    const publicKey=await crypto.subtle.importKey('spki',spki,{name:'ECDSA',namedCurve:'P-256'},true,['verify'])
    const next=await assertion({userHandle:options.user.id,credentialId:credential.id,rpId:options.rp.id,
      origin:location.origin,publicKey:await crypto.subtle.exportKey('jwk',publicKey),signCount:0},registration.proof.challenge)
    const wrapping=await personalKey(old.scope,next.prf)
    next.prf.fill(0)
    const wrapped=await rewrap(old.scope,old.wrapping,wrapping,old.wrappedDataKey)
    await unlock(old.scope,wrapping,wrapped)
    // Stage by credential before retiring the original. A lost reply cannot orphan the vault.
    const db=await openStore()
    try{
      await new Promise<void>((resolve,reject)=>{
        const tx=db.transaction('installation','readwrite',{durability:'strict'})
        tx.objectStore('installation').put(wrapped,[...partitionKey(old.scope),credential.id])
        tx.oncomplete=()=>resolve()
        tx.onabort=()=>reject(Error('Storage unavailable'))
      })
    }finally{db.close()}
  }
  return post('credentials',{deviceId,wrapVerified:old?true:undefined,...registration.proof,response:{type:'public-key',id:credential.id,
    rawId:encode(new Uint8Array(credential.rawId)),clientExtensionResults:{prf:{enabled:true}},
    response:{attestationObject:encode(new Uint8Array(r.attestationObject)),clientDataJSON:encode(new Uint8Array(r.clientDataJSON))}}})
}

export async function prepare(tenantId:string,userId:string,openingId:string,locale:string,replace=false):Promise<Prepared>{
  if(!isSecureContext || !navigator.storage || !navigator.serviceWorker || !await navigator.storage.persist())throw Error('Storage unavailable')
  const {quota,usage}=await navigator.storage.estimate()
  if(!quota || usage===undefined)throw Error('Quota unavailable')
  const registration=await navigator.serviceWorker.register('/sw.js',{scope:'/',updateViaCache:'none'})
  await navigator.serviceWorker.ready
  if(!registration.active || registration.waiting || registration.installing)throw Error('Shell update pending')
  const shell=await new Promise<boolean>(resolve=>{
    const channel=new MessageChannel()
    const timer=setTimeout(()=>resolve(false),4000)
    channel.port1.onmessage=e=>{clearTimeout(timer);channel.port1.close();resolve(e.data===true)}
    registration.active?.postMessage({type:'register-check',format:1},[channel.port2])
  })
  if(!shell)throw Error('Shell unavailable')
  const session=await (await fetch('/api/auth/session',{cache:'no-store'})).json()
  const auth=session?.user?.offlineSignIn
  if(!auth || session.user.id!==userId || session.user.tenantId!==tenantId)throw Error('FRESH_SIGN_IN_REQUIRED')
  const {deviceId}=auth
  const {privateKey,publicKey}=await persistedKey(tenantId)
  const assert=()=>ceremony(privateKey,{deviceId,purpose:'credential_assert'})
  const challenge=await assert().catch(async error=>{
    if(replace || error.message!=='UNLOCK_UNAVAILABLE')throw error
    await bind(privateKey,deviceId)
    return assert()
  })
  const {descriptor,credentialId}=challenge.options as {descriptor:Descriptor,credentialId:string}
  const {response,prf}=await assertion(descriptor,challenge.proof.challenge)
  const scope:Partition={tenantId,userId,deviceId,branchId:challenge.options.branchId,
    posProfileId:challenge.options.posProfileId,activityId:challenge.options.activityId}
  const wrapping=await personalKey(scope,prf)
  prf.fill(0)
  const prior=await readRecord<Prepared>('authority',partitionKey(scope))
  const staged=await readRecord<Envelope>('installation',[...partitionKey(scope),descriptor.credentialId])
  const wrappedDataKey=staged ?? prior?.wrappedDataKey ?? (await createVault(scope,wrapping)).wrappedDataKey
  const key=await unlock(scope,wrapping,wrappedDataKey)
  const verified=await post('credentials/'+credentialId+'/verify',{deviceId,...challenge.proof,response,wrapVerified:true})
  if(replace){
    if(!prior)throw Error('UNLOCK_UNAVAILABLE')
    await bind(privateKey,deviceId,{scope,credentialId,wrapping,wrappedDataKey})
    return prepare(tenantId,userId,openingId,locale)
  }
  const grantProof=await ceremony(privateKey,{deviceId,purpose:'grant_issue'})
  const result=await post('grants',{deviceId,credentialId,...grantProof.proof,signInProof:auth.proof,orderEntry:true})
  const grant=await signedPayload<Partition & {installationId:string,idleMinutes:number,iat:number,exp:number,grantVersion:number}>(result.grant,result.publicKeys,'offline-pos',location.origin)
  if(JSON.stringify(partitionKey(scope))!==JSON.stringify(partitionKey(grant)))throw Error('Register changed')
  const base={deviceId,grantId:result.grantId,grant:result.grant,openingId}
  const data=await post('snapshot',{...base,...(await ceremony(privateKey,{deviceId,purpose:'prepare'})).proof})
  const manifest=await signedPayload<{contentDigest:string,snapshotId:string}>(data.manifest,result.publicKeys,'pos-snapshot',location.origin)
  if(manifest.snapshotId!==data.snapshotId || manifest.contentDigest!==await hash(JSON.stringify(data.content)))throw Error('Snapshot invalid')
  if(data.content.kitchenRoutingVersion!==undefined || data.content.kitchenRouting!==undefined){
    if(data.content.kitchenRoutingVersion!==OFFLINE_KITCHEN_ROUTING_VERSION)throw Error('Snapshot invalid')
    const parsedRouting=parseOfflineKitchenRouting(data.content.kitchenRouting)
    if(!parsedRouting || parsedRouting.branchId!==scope.branchId)throw Error('Snapshot invalid')
    const priceProof=await signedPayload<{snapshotId:string,grantId:string,tenantId:string,posProfileId:string,kitchenRouting?:unknown}>(
      data.content.prices,result.publicKeys,'pos-prices',location.origin).catch(()=>{throw Error('Snapshot invalid')})
    if(priceProof.snapshotId!==data.snapshotId || priceProof.grantId!==result.grantId || priceProof.tenantId!==tenantId ||
      priceProof.posProfileId!==scope.posProfileId ||
      canonicalValue(priceProof.kitchenRouting??null)!==canonicalValue(parsedRouting))throw Error('Snapshot invalid')
  }
  const installationId=grant.installationId
  const old=await readRecord<Installation>('installation',[tenantId,installationId])
  const counters=old?.counters ?? {device:0,receipt:0}
  const text=JSON.stringify({...data,publicKeys:result.publicKeys,descriptor:verified.descriptor,recovery:result.recoveryKey,recoveryId:result.recoveryKeyId,grant:result.grant,title:data.content.company.name,lastCompleteSync:Date.parse(data.serverTime)})
  const db=await openStore()
  try{
    const writer=crypto.randomUUID()
    await commitSnapshot(db,{scope,installationId,signingKey:privateKey,wrappedDataKey,key,snapshotId:data.snapshotId,
      text,revision:old?.revision ?? 0,writer,counters,free:Math.floor(quota-usage),stage:true,previousDeviceId:old?.deviceId})
    if(await loadSnapshot(db,scope,data.snapshotId,key)!==text)throw Error('Storage verification failed')
    const proof=await ceremony(privateKey,{deviceId,purpose:'sync'})
    const confirmed=await post('ready',{...base,...proof.proof,manifest:data.manifest,snapshotId:data.snapshotId,counters,
      checks:{secure:true,shell:true,storage:true,credential:true}})
    if(!confirmed.ready || confirmed.snapshotId!==data.snapshotId)throw Error('Not ready')
    const prepared:Prepared={...scope,installationId,grantId:result.grantId,installationPublicKey:await crypto.subtle.exportKey('jwk',publicKey),issuedAt:grant.iat*1000,grantVersion:grant.grantVersion,wrappedDataKey,descriptor:verified.descriptor,publicKeys:result.publicKeys,
      timeZone:data.content.company.timezone,idleMinutes:grant.idleMinutes,snapshotId:data.snapshotId,lastCompleteSync:Date.parse(confirmed.lastSyncAt)}
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction(['installation','authority'],'readwrite',{durability:'strict'})
      const store=tx.objectStore('installation')
      const id=[tenantId,installationId]
      const req=store.get(id)
      req.onsuccess=()=>{
        const row=req.result
        if(row?.writerLease.owner!==writer || row.deviceId!==deviceId)return tx.abort()
        const elapsed=prepared.lastCompleteSync-grant.iat*1000
        tx.objectStore('authority').put({...prepared,lockState:'locked',elapsedCheckpoints:{...clock(),elapsed}},partitionKey(scope))
        store.put({...row,writerLease:{owner:writer,until:0}},id)
      }
      tx.oncomplete=()=>resolve()
      tx.onabort=()=>reject(Error('Register changed'))
    })
    localStorage.setItem('pospay-register-language',locale)
    localStorage.setItem('pospay-register-partition',JSON.stringify(partitionKey(scope)))
    return prepared
  }finally{db.close()}
}
