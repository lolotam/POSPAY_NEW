import { NextResponse } from 'next/server'
import { withTenant } from '@/lib/db'
import { scopeOf } from '@/lib/branches/scope'
import { branchOutputs } from '@/lib/print/branch-outputs'
import { checkStationAccess, stationEndpoint } from '@/lib/pos/kitchen-station-access'

export async function GET() {
  return stationEndpoint(true, actor => withTenant(actor.session, async db => {
    await checkStationAccess(db, actor)
    const { session } = actor
    const branches = await branchOutputs(db, session.user.tenantId, scopeOf(session))
    return NextResponse.json(branches.map(({ id, name, nameAr }) => ({ id, name, nameAr })))
  }))
}
