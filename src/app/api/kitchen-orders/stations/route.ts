import { NextResponse } from 'next/server'
import { withTenant } from '@/lib/db'
import { scopeOf } from '@/lib/branches/scope'
import { stationBranch, stationEndpoint, stationError } from '@/lib/pos/kitchen-station-access'
import { discoverStations } from '@/lib/pos/kitchen-stations'
import { stationQuery } from '@/lib/validation/schemas/kitchen-stations'

export async function GET(request: Request) {
  return stationEndpoint(false, async actor => {
    const params = new URL(request.url).searchParams
    const query = stationQuery.safeParse(Object.fromEntries(params))
    if (!query.success || params.getAll('branchId').length !== 1) {
      return stationError('KITCHEN_STATION_ASSIGNMENT_INVALID')
    }
    return withTenant(actor.session, async db => {
      const state = await stationBranch(db, actor, scopeOf(actor.session), query.data.branchId)
      return NextResponse.json(await discoverStations(db, state))
    })
  })
}
