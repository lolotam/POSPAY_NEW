import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { scopeOf } from '@/lib/branches/scope'
import { logError } from '@/lib/ai/error-logger'
import { AbortWrite } from '@/lib/idempotency'
import { withTenant } from '@/lib/db'
import {
  createDeliveryPlatform,
  readDeliveryPlatformCatalogue,
} from '@/lib/pos/delivery-platform-settings'
import { abortPlatformValidation } from '@/lib/pos/delivery-platform'
import {
  freshDeliveryPlatformAuthority,
  type PlatformAccessSession,
} from '@/lib/pos/delivery-platform-access'
import type { TenantDb } from '@/lib/db/tenant-context'
import { validateBody } from '@/lib/validation/helpers'
import { createDeliveryPlatformSchema } from '@/lib/validation/schemas/delivery-platforms'
import { z } from 'zod'

// ==================== OWNER DELIVERY PLATFORM CATALOGUE (STATION 5.8, 023 T021) ====================
//
// The owner settings of the delivery platforms: the catalogue of the tenant
// and the terms of every branch. Every handler answers through the fresh
// authority of `T018`, so a genuine owner of a restaurant tenant is the only
// caller that gets past the gate; a stale, custom, revoked or non-restaurant
// owner reads nothing and writes nothing (AC-003, AC-008).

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
  logError('api/restaurant/delivery-platforms', error)
  return NextResponse.json({ error: 'Failed to load the delivery platforms' }, { status: 500 })
}

/** The catalogue of the tenant: its eligible branches and every platform with its branch rows. */
export async function GET(_request?: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return await withTenant(session, async (db) => {
      await requirePlatformSettingsAuthority(db, session as PlatformAccessSession)
      // The catalogue carries the commercial terms of every branch: it is
      // private to the owner session and never cached (R5 finding 5).
      return NextResponse.json(await readDeliveryPlatformCatalogue(
        db,
        session.user.tenantId,
        scopeOf(session),
      ), { headers: { 'Cache-Control': 'private, no-store' } })
    })
  } catch (error) {
    return failure(error)
  }
}

/**
 * Creates a platform with the branch rows it is born with. The authority is
 * decided before the body is read, so an unauthorized caller learns nothing
 * about the shape of a valid payload; the raw body is then read strictly so
 * an over-precise rate reaches the station parser and is refused with
 * `PLATFORM_RATE_INVALID` — never clipped, never rounded, and never answered
 * with a generic validation failure.
 */
export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return await withTenant(session, async (db) => {
      await requirePlatformSettingsAuthority(db, session as PlatformAccessSession)
      const raw = await validateBody(request, z.unknown(), { strictBody: true })
      if (!raw.success) return raw.response
      const parsed = createDeliveryPlatformSchema.safeParse(raw.data)
      if (!parsed.success) {
        const refusal = abortPlatformValidation(parsed.error, request)
        if (refusal) return NextResponse.json(refusal, { status: refusal.status })
        return NextResponse.json({ error: 'Invalid platform payload', code: 'VALIDATION_FAILED' }, { status: 400 })
      }
      const platform = await createDeliveryPlatform(db, {
        tenantId: session.user.tenantId,
        userId: session.user.id,
        scope: scopeOf(session),
        input: parsed.data,
      })
      return NextResponse.json(platform, { status: 201 })
    })
  } catch (error) {
    return failure(error)
  }
}
