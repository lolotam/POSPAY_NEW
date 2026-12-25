import { registerOrigin } from '@/lib/http/tenant-host'
import { withDeferredEffects,flushEffects } from '@/lib/effects/scope'
import { createHash, randomBytes, createPublicKey, verify } from 'node:crypto'
import { NextResponse } from 'next/server'
import { and, eq, isNull } from 'drizzle-orm'
import type { CompanySession } from '@/lib/auth'
import { requirePermission, type Permission } from '@/lib/auth/roles'
import { scopeOf, requireBranchAccess } from '@/lib/branches/scope'
import { BranchScopeError } from '@/lib/branches/errors'
import type { TenantDb } from '@/lib/db/tenant-context'
import { withAuthTenantTransaction } from '@/lib/db/with-auth-tenant'
import { accounts, users, tenants, activities, branches, posProfiles, posProfileUsers, warehouses,
  posOfflineCredentials as credentials, posOfflineGrants as grants, posOfflineDevices as devices, posOfflineChallenges as challenges } from '@/lib/db/schema'
import { AbortWrite, hashRequest, parseIdempotencyKey, resolveMembership, runIdempotentWrite } from '@/lib/idempotency'
import { logActivityTx } from '@/lib/utils/activity-log'
import type { z } from 'zod'
import type { enrollment, transition, retirement, ceremony } from '@/lib/validation/schemas/offline-pos'

export const digest = (text: string) => createHash('sha256').update(text).digest('hex')
export const fail = (status = 403, error = 'REGISTER_UNAVAILABLE'): never => {
  throw new AbortWrite(NextResponse.json({ error }, { status }))
}
export type Device = typeof devices.$inferSelect
export interface Context {
  db: TenantDb
  session: CompanySession
  tenantId: string
  userId: string
  membershipId: string | null
  sessionDigest: string
  origin: string
  access: typeof requireBranchAccess
}
export async function authenticated(request: Request, access: typeof requireBranchAccess, work: (c: Context) => Promise<Response>, permission?: Permission, preflight?: (session:CompanySession)=>void) {
  let response: Response
  try {
    const pending = await withDeferredEffects(()=>withAuthTenantTransaction(async (session, db) => {
      preflight?.(session)
      const { tenantId, accountId, sessionToken } = session.user
      if (!sessionToken) return fail(401)
      const [actor] = await db.select({ slug: tenants.slug, id: users.id, accountId: users.accountId, version: users.sessionVersion })
        .from(users).innerJoin(tenants,eq(tenants.id,users.tenantId))
        .where(and(eq(users.tenantId,tenantId),eq(users.id,session.user.id),eq(users.isActive,true),eq(tenants.status,'active')))
      if (!actor || actor.accountId !== (accountId ?? null) || actor.version !== session.user.sessionVersion) return fail(403,'USER_INACTIVE')
      const origin = registerOrigin(request, actor.slug)
      if (!origin) return fail()
      const member = await resolveMembership(db,accountId,tenantId)
      if (accountId) {
        const [account] = await db.select({ id:accounts.id }).from(accounts).where(and(eq(accounts.id,accountId),eq(accounts.isActive,true)))
        if (!account || !member?.isActive) return fail(403,'MEMBERSHIP_INACTIVE')
      }
      if (permission && requirePermission(session, permission)) return fail()
      return work({db, session, tenantId, userId:actor.id, membershipId:member?.id ?? null, sessionDigest:digest(sessionToken), origin, access})
     }))
    flushEffects(pending.effects)
    response=pending.value ?? NextResponse.json({error:'UNAUTHORIZED'},{status:401})
  } catch (error) {
    if (error instanceof AbortWrite) response = error.response
    else if (error instanceof BranchScopeError && error.reason==='COMPANY_SCOPE_REQUIRED')
      response=NextResponse.json({error:error.message,reason:error.reason},{status:403})
    else if (error instanceof BranchScopeError) response = NextResponse.json({error:'BRANCH_ACCESS_DENIED'},{status:403})
    else if ((error as {cause?:{code?:string}})?.cause?.code === '23505') response = NextResponse.json({error:'CONFLICT'},{status:409})
    else throw error
  }
  response.headers.set('Cache-Control','private, no-store')
  return response
}

export function admin(c:Context) {
  if (!['owner','manager'].includes(c.session.user.role) || requirePermission(c.session,'managePOS')) fail()
}
/**
 * The register may take orders.
 *
 * Preparing the register, writing the orders and sending them to the kitchen
 * ask the permission to take restaurant orders only: the waiter takes the
 * orders of his tables and of his cars, and his register works without a
 * connection.
 */
export function orderingAccess(c:Context) {
  if (requirePermission(c.session,'takeRestaurantOrders')) fail()
}

/**
 * The register may take the money.
 *
 * The sale and the settlement of an order ask the permission to create a sale
 * on top of the permission to take the orders: a waiter whose company took
 * createSales from his role never takes the money of the register.
 */
export function sellingAccess(c:Context) {
  if (requirePermission(c.session,'takeRestaurantOrders') || requirePermission(c.session,'createSales')) fail()
}
export async function profile(c:Context, branchId:string, profileId:string, assigned=false) {
  c.access(scopeOf(c.session),branchId)
  // Station 0189: follow warehouses (FOR SHARE) -> pos_profiles (FOR SHARE),
  // matching DELETE warehouses/[id] and assertResourcesMovable.
  const [pre] = await c.db.select({warehouseId:posProfiles.warehouseId})
    .from(posProfiles)
    .where(and(eq(posProfiles.tenantId,c.tenantId),eq(posProfiles.branchId,branchId),eq(posProfiles.id,profileId)))
    .limit(1)
  if (!pre) return fail(409,'DEVICE_SCOPE_CHANGED')
  if (pre.warehouseId) {
    await c.db.select({id:warehouses.id}).from(warehouses)
      .where(and(eq(warehouses.tenantId,c.tenantId),eq(warehouses.id,pre.warehouseId)))
      .for('share')
  }
  const [row] = await c.db.select({activityId:activities.id,warehouseId:posProfiles.warehouseId})
    .from(posProfiles).innerJoin(branches,and(eq(branches.id,posProfiles.branchId),eq(branches.tenantId,c.tenantId)))
    .innerJoin(activities,and(eq(activities.id,branches.activityId),eq(activities.tenantId,c.tenantId)))
    .where(and(eq(posProfiles.tenantId,c.tenantId),eq(posProfiles.branchId,branchId),eq(posProfiles.id,profileId),
      eq(posProfiles.status,'active'),eq(branches.isActive,true),eq(activities.isActive,true),eq(activities.businessType,'restaurant'))).for('share')
  if (!row || row.warehouseId !== pre.warehouseId) return fail(409,'DEVICE_SCOPE_CHANGED')
  if (assigned) {
    const [match] = await c.db.select({id:posProfileUsers.id}).from(posProfileUsers).where(and(eq(posProfileUsers.tenantId,c.tenantId),
      eq(posProfileUsers.posProfileId,profileId),eq(posProfileUsers.userId,c.userId))).for('share')
    if (!match) fail()
  }
  return row
}

export const deviceWhere = (c:Pick<Context,'tenantId'>,id:string) => and(eq(devices.tenantId,c.tenantId),eq(devices.id,id))
export async function locked(c:Context,id:string,allowRetired=false) {
  const [row] = await c.db.select().from(devices).where(deviceWhere(c,id)).for('no key update')
  if (!row) return fail(404)
  c.access(scopeOf(c.session),row.branchId)
  if (!allowRetired && row.revokedAt) fail(403,'DEVICE_REVOKED')
  return row
}

export async function issue(c:Context, input:z.infer<typeof ceremony>, options?: (challenge:string,d:Device)=>Promise<Record<string,unknown>>) {
  const challenge=randomBytes(32).toString('base64url')
  const expiresAt=new Date(Date.now()+300000)
  let branchId:string, deviceId:string|null=null, binding:Record<string,unknown>, params
  if(input.purpose==='enroll'){
    admin(c)
    branchId=input.branchId
    await profile(c,branchId,input.posProfileId)
    binding={keyThumbprint:input.keyThumbprint,posProfileId:input.posProfileId}
  } else {
    const d=await locked(c,input.deviceId)
    if(input.purpose==='prepare' && ['manager','owner'].includes(c.session.user.role)) admin(c)
    else orderingAccess(c)
    branchId=d.branchId
    deviceId=d.id
    binding={keyThumbprint:d.keyThumbprint,version:d.grantVersion}
    if(options){
      params=await options(challenge,d)
      binding={...binding,options:params}
    }
  }
  const [row]=await c.db.insert(challenges).values({tenantId:c.tenantId,branchId,userId:c.userId,deviceId,
    purpose:input.purpose,challengeDigest:digest(challenge),sessionDigest:c.sessionDigest,binding,expiresAt}).returning({id:challenges.id})
  return NextResponse.json({challengeId:row.id,challenge,purpose:input.purpose,expiresAt,options:params})
}

export async function consume(c:Context, proof:{challenge:string,challengeId:string,deviceProof:string},
  purpose:string,d:Pick<Device,'branchId'|'publicKey'|'keyThumbprint'|'posProfileId'> & Partial<Device>) {
  const where=and(eq(challenges.tenantId,c.tenantId),eq(challenges.id,proof.challengeId),eq(challenges.branchId,d.branchId),
    eq(challenges.userId,c.userId),eq(challenges.purpose,purpose),eq(challenges.sessionDigest,c.sessionDigest),
    d.id ? eq(challenges.deviceId,d.id) : isNull(challenges.deviceId),isNull(challenges.consumedAt))
  const [row]=await c.db.select().from(challenges).where(where).for('update')
  if(!row || row.expiresAt.getTime()<=Date.now() || row.challengeDigest!==digest(proof.challenge)) return fail(403,'CHALLENGE_INVALID')
  const binding=row.binding as {keyThumbprint:string,version?:number,posProfileId?:string,options?:Record<string,unknown>}
  if(binding.keyThumbprint!==d.keyThumbprint || (d.id ? binding.version!==d.grantVersion : binding.posProfileId!==d.posProfileId)) fail()
  try {
    const key=createPublicKey({key:d.publicKey as import('node:crypto').JsonWebKey,format:'jwk'})
    if(!verify('sha256',Buffer.from(proof.challenge),{key,dsaEncoding:'ieee-p1363'},Buffer.from(proof.deviceProof,'base64url'))) fail()
  } catch {return fail(403,'DEVICE_PROOF_INVALID')}
  await c.db.update(challenges).set({consumedAt:new Date()}).where(where)
  return binding
}

export async function audit(c:Context,id:string,metadata:Record<string,unknown>) {
  await logActivityTx(c.db,{tenantId:c.tenantId,userId:c.userId,entityType:'pos_offline_device',entityId:id,action:'update',metadata})
}

export function retry(c:Context,request:Request,operation:string,branchId:string,body:unknown,write:(key:string)=>Promise<NextResponse>){
  const header=parseIdempotencyKey(request)
  if('error' in header || !header.key) return fail(400)
  const key=header.key
  return runIdempotentWrite(c.db,{tenantId:c.tenantId,scope:operation,key,userId:c.userId,
    membershipId:c.membershipId,membershipActive:true,routeResources:{},requestHash:hashRequest(operation,{},body)},
    ()=>write(key),{scope:scopeOf(c.session),operationBranch:()=>branchId})
}

async function insert(c:Context,input:{branchId:string,posProfileId:string,label:string,publicKey:unknown,keyThumbprint:string},source?:Device){
  const {activityId}=await profile(c,input.branchId,input.posProfileId)
  const [d]=await c.db.insert(devices).values({...input,tenantId:c.tenantId,activityId,enrolledBy:c.userId,
    receiptPrefix:randomBytes(4).toString('hex').toUpperCase(),installationId:source?.installationId,
    lastReceivedSequence:source?.lastReceivedSequence,lastReceiptSequence:source?.lastReceiptSequence}).returning()
  await audit(c,d.id,{branchId:d.branchId,profileId:d.posProfileId,thumbprint:d.keyThumbprint,previous:source?.id})
  return NextResponse.json({installationId:d.installationId,deviceId:d.id,receiptPrefix:d.receiptPrefix,
    grantVersion:d.grantVersion,status:'enrolled',requiresFreshSignIn:true},{status:201})
}

export async function enroll(c:Context,request:Request,input:z.infer<typeof enrollment>){
  admin(c)
  const {branchId,posProfileId,label,publicKey}=input
  c.access(scopeOf(c.session),branchId)
  const {crv,kty,x,y}=publicKey
  const keyThumbprint=digest(JSON.stringify({crv,kty,x,y}))
  return retry(c,request,'offline.enroll',branchId,input,async()=>{
    const data={branchId,posProfileId,label,publicKey,keyThumbprint}
    await consume(c,input,'enroll',data)
    const [old]=await c.db.select({id:devices.id}).from(devices).where(and(eq(devices.tenantId,c.tenantId),eq(devices.keyThumbprint,keyThumbprint)))
    if(old)return fail(409)
    return insert(c,data)
  })
}

export async function revokeBindings(c:Context,id:string,revokedAt:Date,revocationReason:string){
  await c.db.update(credentials).set({revokedAt}).where(and(eq(credentials.tenantId,c.tenantId),
    eq(credentials.deviceId,id),isNull(credentials.revokedAt)))
  await c.db.update(grants).set({revokedAt,revokedBy:c.userId,revocationReason}).where(and(eq(grants.tenantId,c.tenantId),
    eq(grants.deviceId,id),isNull(grants.revokedAt)))
}

export async function retire(c:Context,request:Request,id:string,input:z.infer<typeof transition>|z.infer<typeof retirement>){
  admin(c)
  const old=await locked(c,id,true)
  if('branchId' in input)c.access(scopeOf(c.session),input.branchId)
  return retry(c,request,'branchId' in input?'offline.move':'offline.revoke',old.branchId,{id,input},async()=>{
    if(old.revokedAt || old.grantVersion!==input.expectedGrantVersion)return fail(409)
    if('branchId' in input){
      if(old.activeGenerationId)return fail(409,'CREDIT_RECONCILIATION_REQUIRED')
      if(old.storageGap || input.branchId===old.branchId)return fail(409)
      await consume(c,input,'prepare',old)
    }
    const grantVersion=old.grantVersion+1, revokedAt=new Date()
    await c.db.update(devices).set({grantVersion,revokedAt,revokedBy:c.userId,revocationReason:input.reason}).where(deviceWhere(c,id))
    await revokeBindings(c,id,revokedAt,input.reason)
    await audit(c,id,{reason:input.reason,grantVersion,branchId:old.branchId})
    if('branchId' in input)return insert(c,{branchId:input.branchId,posProfileId:input.posProfileId,label:old.label,
      publicKey:old.publicKey,keyThumbprint:old.keyThumbprint},old)
    return NextResponse.json({deviceId:id,grantVersion,revokedAt,recoveryRequired:true})
  })
}

export async function list(c:Context,branchId:string){
  admin(c)
  c.access(scopeOf(c.session),branchId)
  const rows=await c.db.select({deviceId:devices.id,installationId:devices.installationId,label:devices.label,
    posProfileId:devices.posProfileId,receiptPrefix:devices.receiptPrefix,revokedAt:devices.revokedAt,grantVersion:devices.grantVersion,
    ...(scopeOf(c.session).mode==='company'&&!requirePermission(c.session,'manageCustomerCredit')?
      {activeGenerationId:devices.activeGenerationId}:{}),
    storageGap:devices.storageGap,lastSyncAt:devices.lastSyncAt}).from(devices).where(and(eq(devices.tenantId,c.tenantId),eq(devices.branchId,branchId)))
  return NextResponse.json({devices:rows.map(row=>({...row,status:row.revokedAt?'retired':'enrolled'}))})
}
