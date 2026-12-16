import { NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { BranchScopeError } from '@/lib/branches/errors'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import type { Identity } from '@/lib/attendance/access'
import { AbortWrite, hashRequest, runIdempotentWrite, type IdempotentWriteOptions } from '@/lib/idempotency/server'
import { logActivityTx } from '@/lib/utils/activity-log'

export { jsonBody } from '@/lib/attendance/http'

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
    else if (error instanceof BranchScopeError) response = failure(error.reason, 403)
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
