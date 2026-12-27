import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { scopeOf } from '@/lib/branches/scope'
import { logError } from '@/lib/ai/error-logger'
import { AbortWrite } from '@/lib/idempotency'
import { withTenant } from '@/lib/db'
import { abortPlatformValidation, platformRefusalBody } from '@/lib/pos/delivery-platform'
import { updateDeliveryPlatform } from '@/lib/pos/delivery-platform-settings'
import {
  freshDeliveryPlatformAuthority,
  type PlatformAccessSession,
} from '@/lib/pos/delivery-platform-access'
import type { TenantDb } from '@/lib/db/tenant-context'
import { validateBody } from '@/lib/validation/helpers'
import { updateDeliveryPlatformSchema } from '@/lib/validation/schemas/delivery-platforms'
import { uuidSchema } from '@/lib/validation/schemas/common'
import { z } from 'zod'

type Context = { params: Promise<{ id: string }> }

/** Maps a fresh authority refusal to the answer of the settings routes. */
async function requirePlatformSettingsAuthority(db: TenantDb, session: PlatformAccessSession) {
  const decision = await freshDeliveryPlatformAuthority(db, session, 'configure')
  if (decision.kind === 'granted') return
  if (decision.code === 'PLATFORM_INELIGIBLE') {
    throw new AbortWrite(NextResponse.json(
      { error: 'Delivery platforms are available to restaurant companies only', code: 'PLATFORM_INELIGIBLE' },
      { status: 400 },
    ))
  }
  if (decision.code === 'PERMISSION_UNREADABLE') {
    throw new AbortWrite(NextResponse.json(
      { error: 'Permissions are temporarily unavailable' },
      { status: 503 },
    ))
  }
  throw new AbortWrite(NextResponse.json(
    { error: 'Only the owner manages the delivery platforms', code: 'PLATFORM_SETTINGS_FORBIDDEN' },
    { status: 403 },
  ))
}

function failure(error: unknown): NextResponse {
  if (error instanceof AbortWrite) return error.response
  const refusal = hierarchyErrorResponse(error)
  if (refusal) return refusal
  logError('api/restaurant/delivery-platforms/[id]', error)
  return NextResponse.json({ error: 'Failed to update the delivery platform' }, { status: 500 })
}

/**
 * Applies one owner change: rename, deactivate, change a branch rate, enable
 * or disable a branch, or add a branch the platform did not have. The raw
 * body is read strictly so a raw `100.01` or `1.001` rate reaches the station
 * parser and is refused instead of clipped (AC-004), and every accepted
 * change raises the parent revision atomically with its branch rows (AC-081).
 */
export async function PUT(request: NextRequest, context: Context) {
  try {
    const session = await authWithCompany()
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const { id } = await context.params
    return await withTenant(session, async (db) => {
      // Authorization precedes disclosure: the fresh owner gate answers
      // before the body or the platform id is examined in any detail.
      await requirePlatformSettingsAuthority(db, session as PlatformAccessSession)
      if (!uuidSchema.safeParse(id).success) {
        return NextResponse.json(platformRefusalBody('PLATFORM_NOT_FOUND'), { status: 404 })
      }
      const raw = await validateBody(request, z.unknown(), { strictBody: true })
      if (!raw.success) return raw.response
      const parsed = updateDeliveryPlatformSchema.safeParse(raw.data)
      if (!parsed.success) {
        const refusal = abortPlatformValidation(parsed.error, request)
        if (refusal) return NextResponse.json(refusal, { status: refusal.status })
        return NextResponse.json({ error: 'Invalid platform payload', code: 'VALIDATION_FAILED' }, { status: 400 })
      }
      const platform = await updateDeliveryPlatform(db, {
        tenantId: session.user.tenantId,
        userId: session.user.id,
        scope: scopeOf(session),
        platformId: id,
        input: parsed.data,
      })
      return NextResponse.json(platform)
    })
  } catch (error) {
    return failure(error)
  }
}
