import { and,eq,gte,isNotNull } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import type { z } from 'zod'
import { posProfilePaymentMethods as methods, posOfflineCredentials as credentials, posOfflineChallenges as challenges, posOfflineGrants as grants, settings } from '@/lib/db/schema'
import { requirePermission } from '@/lib/auth/roles'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { orderTypeAccess } from '@/lib/pos/restaurant-order-type-access'
import { allowedOrderTypesFor } from '@/lib/pos/restaurant-order-type-policy'
import type { grantRequest } from '@/lib/validation/schemas/offline-pos'
import { type Context, consume,digest,fail,locked,orderingAccess,profile } from './device'
import { fresh,personalWhere } from './webauthn'
import { signed,keyRing } from './signing'

export function grantWindow(auth:{deviceId:string,issuedAt:number,proof:string}|undefined,deviceId:string,proof:string,now:number){
  return !!auth && auth.deviceId===deviceId && auth.proof===proof && now>=auth.issuedAt && now-auth.issuedAt<300000
}

export async function grant(c:Context,input:z.infer<typeof grantRequest>){
  const d=await locked(c,input.deviceId)
  const auth=fresh(c,d)
  if(!grantWindow(auth,d.id,input.signInProof,Date.now()))return fail(403,'FRESH_SIGN_IN_REQUIRED')
  orderingAccess(c)
  await profile(c,d.branchId,d.posProfileId,true)
  if(d.storageGap)return fail(409,'RECONCILIATION_REQUIRED')
  const [credential]=await c.db.select().from(credentials).where(and(personalWhere(c,d),eq(credentials.id,input.credentialId))).for('share')
  if(!credential || credential.origin!==c.origin)return fail(409,'UNLOCK_UNAVAILABLE')
  // Only a verified assertion commits consumption. Its session must be the fresh login.
  const [verified]=await c.db.select({id:challenges.id}).from(challenges).where(and(
    eq(challenges.tenantId,c.tenantId),eq(challenges.branchId,d.branchId),eq(challenges.deviceId,d.id),
    eq(challenges.userId,c.userId),eq(challenges.sessionDigest,c.sessionDigest),eq(challenges.purpose,'credential_assert'),
    isNotNull(challenges.consumedAt),gte(challenges.consumedAt,credential.registeredAt),
    gte(challenges.consumedAt,new Date(auth.issuedAt)))).limit(1)
  if(!verified)return fail(403,'UNLOCK_UNAVAILABLE')
  await consume(c,input,'grant_issue',d)
  // A deterministic opaque grant identity makes the login single-use even after challenge cleanup.
  const hex=digest(JSON.stringify([c.tenantId,c.userId,c.sessionDigest,auth.proof]))
  const jti=[hex.slice(0,8),hex.slice(8,12),'4'+hex.slice(13,16),'8'+hex.slice(17,20),hex.slice(20,32)].join('-')
  const [existing]=await c.db.select({id:grants.id}).from(grants).where(and(eq(grants.tenantId,c.tenantId),eq(grants.id,jti)))
  if(existing)return fail(403,'FRESH_SIGN_IN_REQUIRED')
  const [idle]=await c.db.select({value:settings.value}).from(settings).where(and(eq(settings.tenantId,c.tenantId),eq(settings.key,'pos_offline_idle_minutes')))
  const idleMinutes=idle?Number(idle.value):5
  if(!Number.isSafeInteger(idleMinutes)||idleMinutes<=0)return fail(409)
  const iat=Math.floor(Date.now()/1000),exp=iat+86400
  const enabled=await c.db.select({method:methods.paymentMethod}).from(methods).where(and(
    eq(methods.tenantId,c.tenantId),eq(methods.posProfileId,d.posProfileId)))
  // The money operations leave the grant of a person who may not take the
  // money: the register of a waiter whose company took createSales from his
  // role never offers the sale, and the server refuses it as well.
  const maySell=!requirePermission(c.session,'createSales')
  // Removal authority is read fresh from the company rows and is limited to
  // restaurant registers whose operator may take dine-in orders. It never
  // grants the sale operations on its own.
  const wantsRemoval=!!input.orderEntry && orderTypeAccess(c.session).types.includes('dine_in')
  const removal=wantsRemoval?await requireFreshPermission(c.db,{userId:c.userId,
    accountId:c.session.user.accountId??null,permission:'removeServiceCharge'}):null
  const ordering=removal?.kind==='granted'?await requireFreshPermission(c.db,{userId:c.userId,
    accountId:c.session.user.accountId??null,permission:'takeRestaurantOrders'}):null
  const mayRemoveService=removal?.kind==='granted' && ordering?.kind==='granted' &&
    allowedOrderTypesFor(removal.role,
      ordering.kind === 'granted' && ordering.role === removal.role &&
      ordering.customRoleId === removal.customRoleId).includes('dine_in')
  const allowedActions=allowedOperations(!!input.orderEntry,enabled.some(p=>p.method==='cash'),
    enabled.some(p=>p.method==='knet'||p.method==='card'),maySell,mayRemoveService)
  const common={tenantId:c.tenantId,branchId:d.branchId,deviceId:d.id,userId:c.userId,membershipId:c.membershipId,
    grantVersion:d.grantVersion,credentialId:credential.id,credentialVersion:credential.version,idleMinutes}
  const material=signed(c.origin,'offline-pos',{...common,jti,iat,exp,installationId:d.installationId,activityId:d.activityId,
    deviceKeyThumbprint:d.keyThumbprint,posProfileId:d.posProfileId,allowedActions,
    credentialDigest:digest(JSON.stringify([credential.credentialId,Buffer.from(credential.publicKey).toString('base64url'),credential.userHandle]))})
  await c.db.insert(grants).values({...common,id:jti,signingKeyId:material.kid,grantDigest:digest(material.token),permissions:allowedActions,
    issuedAt:new Date(iat*1000),expiresAt:new Date(exp*1000)})
  return NextResponse.json({grant:material.token,grantId:jti,publicKeys:material.publicKeys,recoveryKeyId:material.recoveryKeyId,recoveryKey:keyRing().recoveryKey,serverTime:new Date()},{status:201})
}

/**
 * The operations the register of a person may run offline.
 *
 * The money operations ask the permission to create a sale: the register of a
 * person who may not take the money never offers the sale, the settlement
 * and the terminal, and the server refuses them as well.
 */
export function allowedOperations(orderEntry:boolean,cash:boolean,terminal=false,maySell=true,mayRemoveService=false){
 return orderEntry?['order.create','order.update','line.add','line.update','line.remove','kitchen.send','kitchen.handoff',
   ...(mayRemoveService?['service.remove']:[]),
   ...(maySell&&terminal?['payment.verify']:[]),...(maySell&&cash?['sale.create']:[]),...(maySell&&(cash||terminal)?['order.complete']:[])]:[]
}
