import {AbortWrite} from '@/lib/idempotency'
import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto'
import { verifyRegistrationResponse, verifyAuthenticationResponse } from '@simplewebauthn/server'
import { decodeCredentialPublicKey } from '@simplewebauthn/server/helpers'
import { and,eq,isNull,gte,sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import type { z } from 'zod'
import { posOfflineCredentials as credentials,posOfflineChallenges as challenges,posOfflineGrants as grants } from '@/lib/db/schema'
import type { personal } from '@/lib/validation/schemas/offline-pos'
import { decode, p256SignatureToRaw } from './credential'
import { type Context, type Device, consume, digest, fail, locked, orderingAccess, profile } from './device'
import { signed } from './signing'

export function fresh(c:Context,d:Device){
  const auth=c.session.user.offlineSignIn
  if(!auth || auth.deviceId!==d.id || auth.issuedAt<Date.parse(d.enrolledAt.toISOString()) ||
    auth.issuedAt>Date.now() || Date.now()-auth.issuedAt>=300000)return fail(403,'FRESH_SIGN_IN_REQUIRED')
  return auth
}

export const personalWhere=(c:Context,d:Device)=>and(eq(credentials.tenantId,c.tenantId),eq(credentials.branchId,d.branchId),
  eq(credentials.deviceId,d.id),eq(credentials.userId,c.userId),isNull(credentials.revokedAt))

export async function options(c:Context,d:Device,register:boolean,replace?:string){
  fresh(c,d)
  orderingAccess(c)
  await profile(c,d.branchId,d.posProfileId,true)
  const [old]=await c.db.select().from(credentials).where(personalWhere(c,d))
  const id=new URL(c.origin).hostname
  if(register){
    if(old?.id!==replace)return fail(409,'CREDENTIAL_ALREADY_BOUND')
    if(old){
      const [proof]=await c.db.select({id:challenges.id}).from(challenges).where(and(
        eq(challenges.tenantId,c.tenantId),eq(challenges.branchId,d.branchId),eq(challenges.deviceId,d.id),
        eq(challenges.userId,c.userId),eq(challenges.sessionDigest,c.sessionDigest),eq(challenges.purpose,'credential_assert'),
        gte(challenges.consumedAt,new Date(Math.max(old.registeredAt.getTime(),fresh(c,d).issuedAt))))).limit(1)
      if(!proof)return fail(403,'UNLOCK_UNAVAILABLE')
    }
    const handle=randomBytes(32).toString('base64url')
    return {rp:{id,name:'PosPay'},user:{id:handle,name:handle,displayName:'PosPay'},attestation:'none',
      authenticatorSelection:{userVerification:'required'},pubKeyCredParams:[{type:'public-key',alg:-7}],
      extensions:{prf:{}},replace,excludeCredentials:old?[{type:"public-key",id:old.credentialId}]:[]}
  }
  if(!old)return fail(409,'UNLOCK_UNAVAILABLE')
  return {descriptor:publicDescriptor(old),credentialId:old.id,branchId:d.branchId,activityId:d.activityId,posProfileId:d.posProfileId,
    rpId:id,userVerification:'required',allowCredentials:[{type:'public-key',id:old.credentialId}],
    extensions:{prf:{eval:{first:digest(old.userHandle)}}}}
}

function publicDescriptor(row:typeof credentials.$inferSelect){
  const cose=decodeCredentialPublicKey(new Uint8Array(row.publicKey)) as Map<number,unknown>
  if(cose.get(1)!==2 || cose.get(3)!==-7 || cose.get(-1)!==1)return fail(422,'UNSUPPORTED_CREDENTIAL')
  const coordinate=(i:number)=>Buffer.from(cose.get(i) as Uint8Array).toString('base64url')
  return {credentialId:row.credentialId,userHandle:row.userHandle,signCount:Number(row.signCount),
    rpId:row.rpId,origin:row.origin,publicKey:{kty:'EC',crv:'P-256',x:coordinate(-2),y:coordinate(-3)}}
}

type AssertionOptions = Parameters<typeof verifyAuthenticationResponse>[0]

async function verifyES256Assertion(
  config: Omit<AssertionOptions, 'response' | 'authenticator'>,
  response: AssertionOptions['response'],
  credential: typeof credentials.$inferSelect,
) {
  const assertion = response.response
  const rawSignature = p256SignatureToRaw(decode(assertion.signature))
  const result = await verifyAuthenticationResponse({
    ...config,
    response,
    authenticator: {
      credentialID: Buffer.from(credential.credentialId, 'base64url'),
      credentialPublicKey: new Uint8Array(credential.publicKey),
      counter: Number(credential.signCount),
    },
  })

  // v9 returns verified:false only for signature failure, after the ceremony checks.
  // Retry short ES256 components with their full width until we can upgrade past v9.
  // https://github.com/MasterKale/SimpleWebAuthn/pull/594
  if (result.verified || (rawSignature[0] !== 0 && rawSignature[32] !== 0)) return result

  const clientHash = createHash('sha256').update(decode(assertion.clientDataJSON)).digest()
  const signedBytes = Buffer.concat([decode(assertion.authenticatorData), clientHash])
  const key = createPublicKey({ key: publicDescriptor(credential).publicKey, format: 'jwk' })
  return { ...result, verified: verify('sha256', signedBytes, { key, dsaEncoding: 'ieee-p1363' }, rawSignature) }
}

export async function person(c:Context,input:z.infer<typeof personal>,id?:string){
  const d=await locked(c,input.deviceId)
  const auth=fresh(c,d)
  orderingAccess(c)
  await profile(c,d.branchId,d.posProfileId,true)
  const binding=await consume(c,input,id?'credential_assert':'credential_register',d)
  const config={expectedChallenge:input.challenge,expectedOrigin:c.origin,expectedRPID:new URL(c.origin).hostname,requireUserVerification:true}
  const response=input.response
  const where=personalWhere(c,d)
  const [old]=await c.db.select().from(credentials).where(where).for('update')
  if(!id){
    const replace=binding.options?.replace
    if(old?.id!==replace)return fail(409,'CREDENTIAL_ALREADY_BOUND')
    const handle=(binding.options?.user as {id?:string})?.id
    if(!handle || !response.clientExtensionResults.prf?.enabled)return fail(409,'UNLOCK_UNAVAILABLE')
    const result=await verifyRegistrationResponse({...config,supportedAlgorithmIDs:[-7],
      response:response as Parameters<typeof verifyRegistrationResponse>[0]['response']}).catch(()=>null)
    const info=result?.registrationInfo
    if(!result?.verified || !info?.userVerified || info.fmt!=='none' || Buffer.from(info.credentialID).toString('base64url')!==response.id)return fail(403,'CREDENTIAL_BINDING_INVALID')
    if(old){
      if(!input.wrapVerified || old.credentialId===response.id)return fail(409,'UNLOCK_UNAVAILABLE')
      const revokedAt=new Date()
      await c.db.update(credentials).set({revokedAt}).where(and(where,eq(credentials.id,old.id)))
      await c.db.update(grants).set({revokedAt,revokedBy:c.userId,revocationReason:'credential_replaced'}).where(and(
        eq(grants.tenantId,c.tenantId),eq(grants.deviceId,d.id),eq(grants.userId,c.userId),
        eq(grants.credentialId,old.id),isNull(grants.revokedAt)))
    }
    const [row]=await c.db.insert(credentials).values({tenantId:c.tenantId,branchId:d.branchId,userId:c.userId,deviceId:d.id,
      credentialId:response.id,userHandle:handle,publicKey:Buffer.from(info.credentialPublicKey),algorithm:-7,
      version:(old?.version??0)+1,signCount:BigInt(info.counter),origin:c.origin,rpId:config.expectedRPID}).returning()
    return NextResponse.json({credentialId:row.id,descriptor:publicDescriptor(row),requiresAssertion:true},{status:201})
  }
  if(!old || old.id!==id || !input.wrapVerified || old.credentialId!==response.id || old.origin!==c.origin ||
    old.rpId!==config.expectedRPID || (response.response.userHandle!=null && old.userHandle!==response.response.userHandle))return fail(403,'CREDENTIAL_BINDING_INVALID')
  const result=await verifyES256Assertion(config,response as AssertionOptions['response'],old).catch(()=>null)
  if(!result?.verified)return fail(403,'CREDENTIAL_BINDING_INVALID')
  const [row]=await c.db.update(credentials).set({signCount:BigInt(result.authenticationInfo.newCounter)})
    .where(and(where,eq(credentials.id,id))).returning()
  const descriptor=publicDescriptor(row)
  const data=signed(c.origin,'pos-unlock',{...descriptor,tenantId:c.tenantId,userId:c.userId,deviceId:d.id,installationId:d.installationId,
    posProfileId:d.posProfileId,branchId:d.branchId,activityId:d.activityId,bindingId:id,version:row.version,
    sessionDigest:digest(auth.proof),ceremony:input.challengeId})
  return NextResponse.json({credentialVersion:row.version,descriptor:data.token,publicKeys:data.publicKeys,ceremony:input.challengeId})
}

// Roll back any credential changes, then invalidate the failed nonce without
// turning it into the successful assertion that grant issuance requires.
export async function attemptOnce(c:Context,id:string,work:()=>Promise<Response>){
  await c.db.execute(sql`SAVEPOINT personal_ceremony`)
  try{
    const res=await work()
    if(!res.ok)throw new AbortWrite(new NextResponse(res.body,{status:res.status,headers:res.headers}))
    await c.db.execute(sql`RELEASE SAVEPOINT personal_ceremony`)
    return res
  }catch(error){
    if(!(error instanceof AbortWrite))throw error
    await c.db.execute(sql`ROLLBACK TO SAVEPOINT personal_ceremony`)
    await c.db.execute(sql`RELEASE SAVEPOINT personal_ceremony`)
    await c.db.update(challenges).set({expiresAt:new Date()}).where(and(eq(challenges.tenantId,c.tenantId),
      eq(challenges.id,id),eq(challenges.userId,c.userId),eq(challenges.sessionDigest,c.sessionDigest),isNull(challenges.consumedAt)))
    return error.response
  }
}
