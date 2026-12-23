import { NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { BranchScopeError } from '@/lib/branches/errors'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import type { Identity } from '@/lib/attendance/access'
import { AbortWrite, hashRequest, runIdempotentWrite, type IdempotentWriteOptions } from '@/lib/idempotency/server'
import { logActivityTx } from '@/lib/utils/activity-log'

export { jsonBody } from '@/lib/attendance/http'
import { MAX_ATTENDANCE_PAGE_SIZE } from '@/lib/attendance/limits'

export function queryInput(request: Request) {
  const params = new URL(request.url).searchParams
  const values = Object.fromEntries(params)
  if (params.size !== Object.keys(values).length || request.body || request.headers.has('transfer-encoding') ||
    Number(request.headers.get('content-length')) !== 0) return null
  return values
}

export function invalid(error?: { issues: { message:string }[] }) {
  const code = error?.issues.find(issue => ['ROSTER_DAY_LIMIT','ATTENDANCE_PAGE_SIZE_LIMIT','DATE_ORDER'].includes(issue.message))
  return failure(code?.message ?? 'INVALID_REQUEST',400)
}

export function paginate<T extends {id:string}>(rows:T[],tenantId:string,actor:string,kind:string,
  query:{cursor?:string;pageSize?:number}) {
  const {cursor,...filters}=query
  const size=filters.pageSize??MAX_ATTENDANCE_PAGE_SIZE
  const encode=(row:T)=>hashRequest(kind,{tenantId,actor,filters},row.id)
  const offset=cursor?rows.findIndex(row=>encode(row)===cursor)+1:0
  if(cursor&&!offset) return null
  const items=rows.slice(offset,offset+size)
  return {items,total:rows.length,nextCursor:offset+size<rows.length?encode(items[size-1]):null}
}

export function failure(code: string, status: number) {
  return NextResponse.json({ code }, { status })
}

export async function leaveResponse(handle: (session: TenantSessionContext) => Promise<NextResponse>) {
  let response: NextResponse
  try {
    const session = await authWithCompany()
    response = session ? await handle(session) : failure('UNAUTHENTICATED', 401)
  } catch (error) {
    if (error instanceof AbortWrite) response = error.response
    else if (error instanceof BranchScopeError) response = NextResponse.json(
      { code: error.reason, reason: error.reason }, { status: 403 })
    else if (error instanceof Error && error.message === 'PERIOD_PROTECTED') response = failure(error.message, 409)
    else if (error instanceof Error && error.message === 'REPLAY_FORBIDDEN') response = failure(error.message, 403)
    else response = failure('SERVICE_UNAVAILABLE', 503)
  }
  response.headers.set('Cache-Control', 'private, no-store')
  return response
}

export type LeaveAudit = (entry: Omit<Parameters<typeof logActivityTx>[1], 'tenantId' | 'userId'>) => Promise<void>

export async function leaveWrite(tx: TenantDb, actor: Identity, input: {
  tenantId: string; key: string; operation: string; resources: Record<string, string>; intent: unknown
}, options: IdempotentWriteOptions & Required<Pick<IdempotentWriteOptions, 'authorizeReplay'>>,
  write: (audit: LeaveAudit) => Promise<NextResponse>) {
  const { tenantId, key, operation, resources, intent } = input
  const response = await runIdempotentWrite(tx, {
    tenantId, key, scope: operation, userId: actor.id, membershipId: actor.membershipId, membershipActive: true,
    routeResources: resources, requestHash: hashRequest(operation, resources, intent),
  }, () => write(async entry => { await logActivityTx(tx, { ...entry, tenantId, userId: actor.id }) }), options)
  if (response.ok) return response
  return failure(response.status === 422 ? 'IDEMPOTENCY_CONFLICT'
    : response.status === 503 ? 'REQUEST_IN_PROGRESS' : 'REPLAY_FORBIDDEN', response.status)
}
