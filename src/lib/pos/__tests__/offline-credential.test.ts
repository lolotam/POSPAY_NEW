/** @jest-environment node */
import { createHash,generateKeyPairSync,sign } from 'node:crypto'
import { verifyLocal } from '../offline/credential'
const digest=(value:string|Buffer)=>createHash('sha256').update(value).digest()
it('checks the signed ES256 ceremony, UV, user, counter and exact RP',async()=>{
  const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'})
  const descriptor={publicKey:publicKey.export({format:'jwk'}),userHandle:'dXNlcg',credentialId:'Y3JlZA',signCount:1,origin:'https://register.test',rpId:'register.test'}
  function assertion(flags=5){
    const client=Buffer.from(JSON.stringify({type:'webauthn.get',origin:descriptor.origin,challenge:'fresh'}))
    const auth=Buffer.concat([digest(descriptor.rpId),Buffer.from([flags,0,0,0,2])])
    return {id:descriptor.credentialId,response:{userHandle:descriptor.userHandle,clientDataJSON:client.toString('base64url'),
      authenticatorData:auth.toString('base64url'),signature:sign('sha256',Buffer.concat([auth,digest(client)]),privateKey).toString('base64url')}}
  }
  const good=assertion()
  expect(await verifyLocal(descriptor,good,'fresh')).toBe(2)
  for(const change of [{rpId:'else.test'},{origin:'https://else.test'},{userHandle:'other'},{credentialId:'other'},{signCount:2}]){
    await expect(verifyLocal({...descriptor,...change},good,'fresh')).rejects.toThrow()
  }
  await expect(verifyLocal(descriptor,assertion(1),'fresh')).rejects.toThrow()
  await expect(verifyLocal(descriptor,good,'stale')).rejects.toThrow()
})
