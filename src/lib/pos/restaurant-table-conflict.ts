import {NextResponse} from 'next/server'
import {AbortWrite} from '@/lib/idempotency'

function conflict() {
  return NextResponse.json({code:'TABLE_UNAVAILABLE', error:'Table is not available'}, {status:409})
}

export function unavailable(): never {
  throw new AbortWrite(conflict())
}

export function isRunningTableConflict(error: unknown): boolean {
  for (let depth=0; depth<4 && error && typeof error==='object'; depth++) {
    const dbError = error as {code?:string;constraint?:string;cause?:unknown}
    if (dbError.code==='23505' && dbError.constraint==='ro_running_table') return true
    error=dbError.cause
  }
  return false
}

export function tableConflict(error: unknown) {
  if (isRunningTableConflict(error)) return conflict()
}
