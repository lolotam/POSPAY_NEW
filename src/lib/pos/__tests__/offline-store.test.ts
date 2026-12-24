/** @jest-environment node */
import 'fake-indexeddb/auto'
import { openStore, commitSnapshot, loadSnapshot, checkBudget } from '../offline/store'
import { createVault,personalKey,installationKey } from '../offline/crypto'
const scope={tenantId:'a',activityId:'food',branchId:'a1',deviceId:'d',userId:'u',posProfileId:'p'}
it('enforces recovery reserve, snapshot and evidence limits',()=>{
  const mb=1024*1024
  expect(()=>checkBudget(25*mb,50*mb,256*1024,80*mb)).not.toThrow()
  for(const [s,e,a,f] of [[26,0,0,90],[1,51,0,90],[1,1,257,90],[1,1,1,6]])
    expect(()=>checkBudget(s*mb,e*mb,a*1024,f*mb)).toThrow()
})
it('serializes tabs, rejects rollback and preserves the prior snapshot on interruption or quota failure',async()=>{
  const db=await openStore()
  const other=await openStore()
  const {key,wrappedDataKey}=await createVault(scope,await personalKey(scope,new Uint8Array(32)))
  const input={scope,installationId:'i',signingKey:(await installationKey()).privateKey,wrappedDataKey,key,
    snapshotId:'first',text:'private',revision:0,writer:'tab',counters:{device:1,receipt:2},free:10000000}
  const results=await Promise.allSettled([commitSnapshot(db,input),commitSnapshot(other,{...input,writer:'other'})])
  expect(results.map(r=>r.status).sort()).toEqual(['fulfilled','rejected'])
  const writer=results[0].status==='fulfilled'?'tab':'other'
  const next={...input,revision:1,writer,snapshotId:'second'}
  for(const change of [{free:1},{writer:'third'},{counters:{device:0,receipt:2}},{counters:{device:1,receipt:1}},{key:input.signingKey}]){
    await expect(commitSnapshot(db,{...next,...change})).rejects.toThrow()
  }
  const original=db.transaction.bind(db)
  const abort=jest.spyOn(db,'transaction').mockImplementationOnce((...args)=>{
    const tx=original(...args)
    queueMicrotask(()=>tx.abort())
    return tx
  })
  await expect(commitSnapshot(db,next)).rejects.toThrow()
  abort.mockRestore()
  expect(await loadSnapshot(db,scope,'first',key)).toBe('private')
  await expect(loadSnapshot(db,{...scope,userId:'someone'},'first',key)).rejects.toThrow()
  await expect(loadSnapshot(db,scope,'second',key)).rejects.toThrow()
  const moved={...next,scope:{...scope,deviceId:'new',branchId:'new-branch'},stage:true,snapshotId:'moved'}
  await expect(commitSnapshot(db,moved)).rejects.toThrow()
  await expect(commitSnapshot(db,{...moved,previousDeviceId:scope.deviceId})).resolves.toBe(2)
  db.close()
  other.close()
  await new Promise<void>((resolve,reject)=>{
    const req=indexedDB.open('pospay-offline',3)
    req.onupgradeneeded=()=>{req.result.deleteObjectStore('snapshots');req.transaction!.abort()}
    req.onerror=()=>resolve()
    req.onsuccess=()=>reject(Error('unexpected upgrade'))
  })
  const reopened=await openStore()
  expect(await loadSnapshot(reopened,scope,'first',key)).toBe('private')
  reopened.close()
})
