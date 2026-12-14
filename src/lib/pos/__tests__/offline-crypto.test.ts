/** @jest-environment node */
import { rewrap, installationKey, personalKey, createVault, unlock, seal, read } from '../offline/crypto'
const scope={tenantId:'a',activityId:'food',branchId:'a1',deviceId:'d',userId:'u',posProfileId:'p'}
it('binds personal wrapping and each ciphertext to all scope fields and its identity',async()=>{
  const pair=await installationKey()
  await expect(crypto.subtle.exportKey('jwk',pair.privateKey)).rejects.toThrow()
  const prf=crypto.getRandomValues(new Uint8Array(32))
  const kek=await personalKey(scope,prf)
  const {key,wrappedDataKey}=await createVault(scope,kek)
  for(const k of [kek,key]) expect(k.extractable).toBe(false)
  const a=await seal(scope,'s1',key,'private')
  const b=await seal(scope,'s1',key,'private')
  expect(a.iv).not.toEqual(b.iv)
  expect(await read(scope,'s1',await unlock(scope,kek,wrappedDataKey),a)).toBe('private')
  for(const field of Object.keys(scope)){
    const other={...scope,[field]:'different'}
    await expect(read(other,'s1',key,a)).rejects.toThrow()
    await expect(unlock(other,kek,wrappedDataKey)).rejects.toThrow()
  }
  await expect(read(scope,'s2',key,a)).rejects.toThrow()
  await expect(read(scope,'',key,a)).rejects.toThrow()
  await expect(unlock(scope,await personalKey(scope,new Uint8Array(32)),wrappedDataKey)).rejects.toThrow()
  new Uint8Array(a.bytes)[0]^=1
  await expect(read(scope,'s1',key,a)).rejects.toThrow()
  await expect(seal(scope,'s1',pair.privateKey,'x')).rejects.toThrow()
})

it('rewraps a vault only after proof of the old key and preserves the encrypted evidence',async()=>{
  const old=await personalKey(scope,crypto.getRandomValues(new Uint8Array(32)))
  const next=await personalKey(scope,crypto.getRandomValues(new Uint8Array(32)))
  const {key,wrappedDataKey}=await createVault(scope,old)
  const record=await seal(scope,'historical',key,'evidence')
  await expect(rewrap(scope,next,old,wrappedDataKey)).rejects.toThrow()
  const changed=await rewrap(scope,old,next,wrappedDataKey)
  await expect(unlock(scope,old,changed)).rejects.toThrow()
  expect(await read(scope,'historical',await unlock(scope,next,changed),record)).toBe('evidence')
})