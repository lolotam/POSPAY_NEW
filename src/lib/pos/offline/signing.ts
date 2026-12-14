import { createPrivateKey, createPublicKey, sign } from 'node:crypto'
import { fail } from './device'

export function keyRing(){
  const kid=process.env.POS_OFFLINE_SIGNING_ID
  const pem=process.env.POS_OFFLINE_SIGNING_KEY
  const history=process.env.POS_OFFLINE_PUBLIC_KEYS
  const recoveryKeyId=process.env.POS_OFFLINE_RECOVERY_ID
  const recovery=process.env.POS_OFFLINE_RECOVERY_PUBLIC
  if(!kid || !pem || !history || !recoveryKeyId || !recovery || kid===recoveryKeyId)return fail(503,'KEYS_UNAVAILABLE')
  const key=createPrivateKey(pem)
  const current=createPublicKey(key).export({format:'jwk'})
  const publicKeys=JSON.parse(history) as Record<string,JsonWebKey>
  if(current.crv!=='P-256' || publicKeys[kid]?.x!==current.x || publicKeys[kid]?.y!==current.y ||
    Object.values(publicKeys).some(k=>k.d || k.crv!=='P-256') || createPublicKey(recovery).asymmetricKeyType!=='rsa')return fail(503,'KEYS_UNAVAILABLE')
  return {kid,key,publicKeys,recoveryKeyId,recoveryKey:createPublicKey(recovery).export({format:'jwk'})}
}

export function signed(origin:string,aud:string,claims:object){
  const {kid,key,publicKeys,recoveryKeyId}=keyRing()
  const encode=(value:unknown)=>Buffer.from(JSON.stringify(value)).toString('base64url')
  const input=encode({alg:'ES256',kid,typ:'JWT'})+'.'+encode({...claims,iss:origin,aud})
  const token=input+'.'+sign('sha256',Buffer.from(input),{key,dsaEncoding:'ieee-p1363'}).toString('base64url')
  return {token,publicKeys,kid,recoveryKeyId}
}
