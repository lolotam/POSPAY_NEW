import { and, eq, gt, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { posOfflineGrants as grants } from '@/lib/db/schema'
import { NextResponse } from 'next/server'
import { requireBranchAccess } from '@/lib/branches/scope'
import { authenticated, fail, locked, orderingAccess, profile } from '@/lib/pos/offline/device'
import { validateParams } from '@/lib/validation/helpers'
import { deviceParam } from '@/lib/validation/schemas/offline-pos'

export async function GET(request: Request, context: {params:Promise<{deviceId:string}>}){
  return authenticated(request,requireBranchAccess,async c=>{
    const params=validateParams(await context.params,deviceParam,request)
    if(!params.success)return params.response
    orderingAccess(c)
    const d=await locked(c,params.data.deviceId)
    if(d.storageGap)return fail(409,'RECONCILIATION_REQUIRED')
    await profile(c,d.branchId,d.posProfileId,true)
    const requested = request.headers.get('X-Offline-Grant')
    if (requested !== null) {
      const id = z.string().uuid().safeParse(requested)
      if (!id.success) return fail()
      const [grant] = await c.db.select({membershipId: grants.membershipId}).from(grants).where(and(
        eq(grants.tenantId,c.tenantId), eq(grants.branchId,d.branchId), eq(grants.deviceId,d.id),
        eq(grants.id,id.data), eq(grants.userId,c.userId), eq(grants.grantVersion,d.grantVersion),
        isNull(grants.revokedAt), gt(grants.expiresAt,new Date())))
      if (!grant || grant.membershipId !== c.membershipId) return fail()
    }
    return NextResponse.json({tenantId:c.tenantId,userId:c.userId,grantVersion:d.grantVersion,
      deviceId:d.id,installationId:d.installationId,serverTime:Date.now()})
  })
}
