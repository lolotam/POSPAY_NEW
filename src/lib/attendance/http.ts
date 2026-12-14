import { NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import type { TenantSessionContext } from '@/lib/db/tenant-context'
import { AbortWrite } from '@/lib/idempotency/server'
import { attendanceDiagnostic } from './diagnostics'
import { refuse, type Refusal } from './access'

export function failure({ code, status, headers }: Refusal) {
  attendanceDiagnostic(code, status)
  return NextResponse.json({ error: code.replaceAll('_', ' ').toLowerCase(), code }, { status, headers })
}

export async function jsonBody(request: Request) {
  if (new URL(request.url).search || request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return null
  try { return await request.json() as unknown } catch { return null }
}

export async function attendanceResponse(handle: (session: TenantSessionContext) => Promise<NextResponse>) {
  let response: NextResponse
  try {
    const session = await authWithCompany()
    response = session ? await handle(session) : failure(refuse('UNAUTHENTICATED', 401))
  } catch (error) {
    if (error instanceof AbortWrite) response = error.response
    else {
      const message = error instanceof Error ? error.message : ''
      const code = ['SIGNING_UNAVAILABLE', 'CLOCK_UNAVAILABLE'].includes(message) ? message : 'SERVICE_UNAVAILABLE'
      response = failure(refuse(code, 503))
    }
  }
  if (response.headers.get('Idempotent-Replay') === 'true') attendanceDiagnostic('IDEMPOTENT_REPLAY', response.status)
  response.headers.set('Cache-Control', 'private, no-store')
  return response
}
