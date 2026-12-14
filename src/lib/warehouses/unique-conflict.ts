import { NextResponse } from 'next/server'

/** The constraint name of a unique violation (23505), read through the driver's error causes. */
function violatedConstraint(error: unknown): string | undefined {
  for (let depth = 0; depth < 4 && error && typeof error === 'object'; depth++) {
    const dbError = error as { code?: string; constraint?: string; cause?: unknown }
    if (dbError.code === '23505') return dbError.constraint
    error = dbError.cause
  }
  return undefined
}

/**
 * The answer to a write a unique index of migration 0171 refused, or undefined
 * for any other error. A repeated code is the same 400 the code check gives;
 * a second default means another request changed the default meanwhile.
 */
export function warehouseConflictResponse(error: unknown): NextResponse | undefined {
  switch (violatedConstraint(error)) {
    case 'uq_warehouses_tenant_code_lower':
      return NextResponse.json({ error: 'A warehouse with this code already exists' }, { status: 400 })
    case 'uq_warehouses_tenant_default':
      return NextResponse.json(
        { code: 'DEFAULT_CHANGED', error: 'The default warehouse changed meanwhile. Reload and try again.' },
        { status: 409 },
      )
    default:
      return undefined
  }
}
