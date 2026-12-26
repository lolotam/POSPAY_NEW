import { assessAuthority, type Authority, type Clock } from './authority'
import { partitionKey, read, seal, type Envelope, type Partition } from './crypto'

const MiB = 1024 * 1024
const stores = ['installation', 'authority', 'snapshots', 'bills', 'actions', 'receipts', 'allowances', 'deliveryDrafts']

export function matchesInstallationWriteGuard(current:{revision?:number;writerLease?:{until:number}}|undefined,expectedRevision:number,now=Date.now()):boolean{
  return !!current&&current.revision===expectedRevision&&!(current.writerLease&&current.writerLease.until>now)
}
export function matchesBillWriteGuard(current:{revision?:number;tail?:string}|undefined,
  expected:{revision:number;tail?:string}|undefined):boolean{
  return expected?!!current&&current.revision===expected.revision&&current.tail===expected.tail:current===undefined
}
export function checkBudget(snapshot: number, evidence: number, action: number, available: number, count = 0) {
  if (![snapshot, evidence, action, available, count].every(n => Number.isSafeInteger(n) && n >= 0)
    || snapshot > 25 * MiB || evidence > 50 * MiB || action > 256 * 1024 || count > 10000
    || available < snapshot + evidence + 5 * MiB) throw Error('Insufficient protected storage')
}

export function openStore(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('pospay-offline', 2)
    request.onupgradeneeded = () => {
      for (const name of stores) {
        if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name)
      }
    }
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => db.close()
      resolve(db)
    }
  })
}

interface Preparation {
  scope: Partition
  installationId: string
  signingKey: CryptoKey
  wrappedDataKey: Envelope
  key: CryptoKey
  snapshotId: string
  text: string
  revision: number
  writer: string
  counters: { device: number, receipt: number }
  stage?: boolean
  previousDeviceId?: string
  free: number
}

interface Installation {
  deviceId: string
  signingKey: CryptoKey
  revision: number
  counters: Preparation['counters']
  writerLease: { owner: string, until: number }
}

export async function commitSnapshot(db: IDBDatabase, input: Preparation) {
  const { scope, installationId, writer, revision, counters, signingKey, snapshotId, wrappedDataKey } = input
  if (!writer || !installationId || signingKey.extractable || signingKey.type !== 'private'
    || signingKey.algorithm.name !== 'ECDSA' || !signingKey.usages.includes('sign')
    || ![revision, counters.device, counters.receipt].every(n => Number.isSafeInteger(n) && n >= 0)) {
    throw Error('Invalid installation')
  }
  const encrypted = await seal(scope, snapshotId, input.key, input.text)
  const partition = partitionKey(scope)
  const id = [scope.tenantId, installationId]
  const size = encrypted.bytes.byteLength + encrypted.iv.byteLength + wrappedDataKey.bytes.byteLength
    + wrappedDataKey.iv.byteLength + new TextEncoder().encode(JSON.stringify([partition, id, snapshotId])).byteLength
  checkBudget(size, 0, 0, input.free)

  // Finish crypto first. No external awaits between the revision check and commit.
  return new Promise<number>((resolve, reject) => {
    const tx = db.transaction(['installation', 'authority', 'snapshots'], 'readwrite', { durability: 'strict' })
    tx.onabort = () => reject(tx.error ?? Error('Register write aborted'))
    tx.oncomplete = () => resolve(revision + 1)
    const installations = tx.objectStore('installation')
    const current = installations.get(id)
    const authority = tx.objectStore('authority')
    const prior = authority.get(partition)
    prior.onsuccess = () => {
      const old: Installation | undefined = current.result
      const now = Date.now()
      if ((old?.revision ?? 0) !== revision || (old && (
        (old.deviceId !== scope.deviceId && (!input.stage || input.previousDeviceId !== old.deviceId)) || old.counters.device > counters.device || old.counters.receipt > counters.receipt
        || (old.writerLease.owner !== writer && old.writerLease.until > now)
      ))) return tx.abort()
      try {
        installations.put({
          ...old, installationId, deviceId: scope.deviceId, signingKey: old?.signingKey ?? signingKey,
          counters, revision: revision + 1, writerLease: { owner: writer, until: now + 15000 },
        }, id)
        if (!input.stage) authority.put({
          ...prior.result, ...scope, snapshotId, wrappedDataKey: prior.result?.wrappedDataKey ?? wrappedDataKey,
          lockState: 'locked', elapsedCheckpoints: prior.result?.elapsedCheckpoints ?? [],
        }, partition)
        tx.objectStore('snapshots').add(encrypted, [...partition, snapshotId])
      } catch {
        tx.abort()
      }
    }
  })
}

export async function loadSnapshot(db: IDBDatabase, scope: Partition, snapshotId: string, key: CryptoKey) {
  const record = await new Promise<Envelope>((resolve, reject) => {
    const request = db.transaction('snapshots').objectStore('snapshots').get([...partitionKey(scope), snapshotId])
    request.onerror = () => reject(request.error)
    request.onsuccess = () => request.result ? resolve(request.result) : reject(Error('Snapshot unavailable'))
  })
  return read(scope, snapshotId, key, record)
}

export function checkpointAuthority(db: IDBDatabase, scope: Partition, grant: Authority, now: Clock) {
  return new Promise<ReturnType<typeof assessAuthority>>((resolve, reject) => {
    const tx = db.transaction('authority', 'readwrite', { durability: 'strict' })
    const store = tx.objectStore('authority')
    const id = partitionKey(scope)
    const request = store.get(id)
    tx.onabort = () => reject(tx.error ?? Error('Authority checkpoint aborted'))
    request.onsuccess = () => {
      const row = request.result
      const result = assessAuthority(grant, row?.suspended ? null : row?.elapsedCheckpoints ?? null, now)
      if (row) {
        const locked = result.status === 'expired' || result.status === 'uncertain'
        store.put({ ...row, elapsedCheckpoints: result.checkpoint, lockState: locked ? 'locked' : row.lockState }, id)
      }
      tx.oncomplete = () => resolve(result)
    }
  })
}
export function requestValue<T>(request:IDBRequest<T>){
  return new Promise<T>((resolve,reject)=>{
    request.onsuccess=()=>resolve(request.result)
    request.onerror=()=>reject(request.error)
  })
}
export function completed(tx:IDBTransaction){
  return new Promise<void>((resolve,reject)=>{
    tx.oncomplete=()=>resolve()
    tx.onabort=()=>reject(tx.error??Error('Transaction aborted'))
  })
}

export async function preserveLegacy(db:IDBDatabase,scope:Partition,key:CryptoKey,attempts:import('../checkout-intent').CheckoutAttempt[]){
 const encrypted=await Promise.all(attempts.map(async attempt=>({
   id:'legacy:'+attempt.key,record:await seal(scope,'legacy:'+attempt.key,key,JSON.stringify(attempt))
 })))
 const tx=db.transaction('snapshots','readwrite',{durability:'strict'})
 const store=tx.objectStore('snapshots')
 for(const row of encrypted)store.put(row.record,[...partitionKey(scope),row.id])
 const records=store.getAll(IDBKeyRange.bound([...partitionKey(scope),'legacy:'],[...partitionKey(scope),'legacy;']))
 const ids=store.getAllKeys(IDBKeyRange.bound([...partitionKey(scope),'legacy:'],[...partitionKey(scope),'legacy;']))
 await completed(tx)
 return Promise.all(records.result.map(async(record,i)=>JSON.parse(await read(scope,String((ids.result[i] as IDBValidKey[]).at(-1)),key,record)) as import('../checkout-intent').CheckoutAttempt))
}

export async function openingMarker(openingId:string){
 const bytes=new TextEncoder().encode('offline-opening:'+openingId)
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).join('.')
}
export async function hasPendingMoney(openingId:string){
 if(typeof indexedDB==='undefined')return false
 const db=await openStore()
 try{
   const marker=await openingMarker(openingId)
   const tx=db.transaction('actions')
   return await new Promise<boolean>((resolve,reject)=>{
     const cursor=tx.objectStore('actions').openCursor()
     cursor.onerror=()=>reject(cursor.error)
     cursor.onsuccess=()=>{
       const current=cursor.result
       if(!current)return resolve(false)
       const row=current.value
       if(row.moneyOpening===marker&&!['confirmed','resolved'].includes(row.state))return resolve(true)
       current.continue()
     }
   })
 }finally{db.close()}
}

/** Freeze this generation before requesting its release. A lost HTTP acknowledgement
 * leaves the same decision available for retry and cannot reopen spending. */
export async function freezeCredit(db:IDBDatabase,tenantId:string,installationId:string,deviceId:string,generationId:string,reason:string){
  const id=[tenantId,installationId]
  const tx=db.transaction(['installation','allowances'],'readwrite',{durability:'strict'})
  const done=completed(tx)
  const installation=tx.objectStore('installation')
  const current=installation.get(id)
  const stored=tx.objectStore('allowances').get([...id,deviceId,generationId])
  stored.onsuccess=()=>{
    const row=current.result
    if(!row||row.deviceId!==deviceId||row.writerLease?.until>Date.now()||
       (row.debitedGeneration===generationId&&!stored.result))return tx.abort()
    const finalSequence=String(row.counters.device)
    // Spending stays closed, but cash and order.complete may still append
    // actions; a retry reports the current sequence so the server can settle.
    if(row.creditClosure?.generationId===generationId){
      if(row.creditClosure.finalSequence!==finalSequence)
        installation.put({...row,creditClosure:{...row.creditClosure,finalSequence},revision:row.revision+1},id)
      return
    }
    const creditClosure={generationId,reason,decisionId:crypto.randomUUID(),expectedState:'active',finalSequence}
    // A different cashier may still have a valid snapshot from an older generation.
    const closedGenerations=[...new Set([...(row.closedGenerations??[]),generationId])]
    installation.put({...row,creditClosure,closedGenerations,revision:row.revision+1},id)
  }
  await done
  const frozen=await requestValue(db.transaction('installation').objectStore('installation').get(id))
  if(frozen?.creditClosure?.generationId!==generationId)throw Error('Generation changed')
  const entry=stored.result
  const confirmedActions=entry?JSON.parse(await read(creditScope(tenantId,installationId,deviceId,generationId),
    'allowance',entry.key,entry.record)).confirmedActions:[]
  return {...frozen.creditClosure,confirmedActions}
}

export function creditScope(tenantId:string,installationId:string,deviceId:string,generationId:string):Partition{
  return {tenantId,deviceId,branchId:installationId,userId:generationId,activityId:'credit',posProfileId:'shared'}
}
