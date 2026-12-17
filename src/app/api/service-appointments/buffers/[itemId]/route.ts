import { NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { bookingBufferSchema, bookingIdempotencyKeySchema, bookingResourceIdSchema } from '@/lib/validation/schemas/service-appointments'
import { bookingFailure, bookingRouteError, bookingWriteRouteError } from '@/lib/appointments/booking/http'
import { readBuffer, writeBuffer } from '@/lib/appointments/booking/buffer'

type Context = { params: Promise<{ itemId: string }> }

export async function GET(_request: Request, { params }: Context) {
  const session = await authWithCompany()
  if (!session) return bookingFailure('UNAUTHORIZED', 401)
  try {
    return await withTenant(session, async tx => {
      requireCompanyScreen(scopeOf(session))
      const item = bookingResourceIdSchema.safeParse((await params).itemId)
      return item.success ? readBuffer(tx, session, item.data) : bookingFailure('INVALID_INPUT', 400)
    })
  } catch (error) {
    return failure(error)
  }
}

export async function PUT(request: Request, { params }: Context) {
  const session = await authWithCompany()
  if (!session) return bookingFailure('UNAUTHORIZED', 401)
  try {
    return await withTenant(session, async tx => {
      requireCompanyScreen(scopeOf(session))
      const item = bookingResourceIdSchema.safeParse((await params).itemId)
      const key = bookingIdempotencyKeySchema.safeParse(request.headers.get('Idempotency-Key'))
      const input = bookingBufferSchema.safeParse(await request.json().catch(() => null))
      if (!item.success || !key.success || !input.success) return bookingFailure('INVALID_INPUT', 400)
      return writeBuffer(tx, session, item.data, key.data, input.data)
    })
  } catch (error) {
    return failure(error, bookingWriteRouteError)
  }
}

function failure(error: unknown, routeError = bookingRouteError): NextResponse {
  const scopeError = hierarchyErrorResponse(error)
  scopeError?.headers.set('Cache-Control', 'private, no-store')
  return scopeError ?? routeError(error)
}

