import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { systemSettings } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { adminAudit, withRateLimit, adminRateLimitKey, validateAdminSession } from '@/lib/admin'
import { logError } from '@/lib/ai/error-logger'
import { validateBody } from '@/lib/validation/helpers'
import { sysUpdateSettingSchema } from '@/lib/validation/schemas/sys-control'
import { PLATFORM_GATEWAY_PROVIDERS, getGatewayStatus } from '@/lib/payments/gateways/config'
import {
  CONNECTOR_MODE_SETTING_KEY,
  PRIMARY_CONNECTOR_SETTING_KEY,
} from '@/lib/payments/gateways/settings'
import { CONNECTOR_VISIBILITY_SETTING_KEY } from '@/lib/payments/gateways/visibility'

// The keys of the payment connectors.
//
// The connectors of the platform are changed through their own routes: those
// routes check the rules of the platform (a hidden connector may not be the
// primary one, the live environment needs the keys of the live environment)
// and write the trail of the admin. The general route may not write around
// them.
/**
 * The reserved records of the progress of the scheduler of the staff file.
 *
 * The scheduler of the staff file is the only writer of these records, and
 * the administrative screen never reads them and never writes them: a
 * reserved record is not a setting of the platform that a person may change.
 */
const RESERVED_SCHEDULER_SETTING_KEYS = [
  'staff_documents.expiry.cursor',
  'staff_documents.cleanup.cursor',
] as const

const PAYMENT_CONNECTOR_SETTING_KEYS = [
  CONNECTOR_VISIBILITY_SETTING_KEY,
  PRIMARY_CONNECTOR_SETTING_KEY,
  CONNECTOR_MODE_SETTING_KEY,
  'payment_gateways_status',
] as const

// GET /api/sys-control/settings - Get all system settings
export async function GET(request: NextRequest) {
  try {
    const session = await validateAdminSession()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
    }

    const rateLimited = await withRateLimit(adminRateLimitKey(session.superAdminId), '/api/sys-control/settings')
    if (rateLimited) return rateLimited

    const { searchParams } = new URL(request.url)
    const key = searchParams.get('key')

    if (key) {
      if ((RESERVED_SCHEDULER_SETTING_KEYS as readonly string[]).includes(key)) {
        return NextResponse.json(
          { error: 'This record is reserved for the scheduler of the platform.', code: 'RESERVED_SETTING' },
          { status: 404 },
        )
      }

      // The payment gateways are derived from the environment, not stored in the DB.
      // The answer never carries a secret: it says whether a provider is set up
      // and which environment it would be used in.
      if (key === 'payment_gateways_status') {
        return NextResponse.json({
          key: 'payment_gateways_status',
          value: {
            providers: await Promise.all(
              PLATFORM_GATEWAY_PROVIDERS.map((provider) => getGatewayStatus(provider)),
            ),
          },
        })
      }

      const setting = await db.query.systemSettings.findFirst({
        where: eq(systemSettings.key, key),
      })
      return NextResponse.json(setting || { key, value: {} })
    }

    const settings = await db.query.systemSettings.findMany()
    return NextResponse.json(
      settings.filter(
        (setting) =>
          !(RESERVED_SCHEDULER_SETTING_KEYS as readonly string[]).includes(setting.key),
      ),
    )
  } catch (error) {
    logError('api/sys-control/settings', error)
    return NextResponse.json({ error: 'Failed to fetch settings' }, { status: 500 })
  }
}

// PUT /api/sys-control/settings - Update a setting
export async function PUT(request: NextRequest) {
  try {
    const session = await validateAdminSession()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
    }

    const rateLimited = await withRateLimit(adminRateLimitKey(session.superAdminId), '/api/sys-control/settings')
    if (rateLimited) return rateLimited

    const parsed = await validateBody(request, sysUpdateSettingSchema)
    if (!parsed.success) return parsed.response
    const { key, value, description } = parsed.data

    if ((RESERVED_SCHEDULER_SETTING_KEYS as readonly string[]).includes(key)) {
      return NextResponse.json(
        {
          error: 'This record is reserved for the scheduler of the platform.',
          code: 'RESERVED_SETTING',
        },
        { status: 400 },
      )
    }

    if ((PAYMENT_CONNECTOR_SETTING_KEYS as readonly string[]).includes(key)) {
      return NextResponse.json(
        {
          error:
            'The payment connectors are changed through /api/sys-control/payment-connectors.',
          code: 'USE_PAYMENT_CONNECTORS_ROUTE',
        },
        { status: 400 },
      )
    }

    // Check if setting exists
    const existing = await db.query.systemSettings.findFirst({
      where: eq(systemSettings.key, key),
    })

    let result
    if (existing) {
      // Update existing (updatedBy is null for super admin updates - they're in a separate table)
      const [updated] = await db.update(systemSettings)
        .set({
          value,
          description: description || existing.description,
          updatedAt: new Date(),
        })
        .where(eq(systemSettings.key, key))
        .returning()
      result = updated
    } else {
      // Create new
      const [created] = await db.insert(systemSettings)
        .values({
          key,
          value,
          description,
        })
        .returning()
      result = created
    }

    // Audit log
    await adminAudit.update(session.superAdminId, 'setting', result.id, { key })

    return NextResponse.json(result)
  } catch (error) {
    logError('api/sys-control/settings', error)
    return NextResponse.json({ error: 'Failed to update setting', code: 'SETTING_UPDATE_FAILED' }, { status: 500 })
  }
}
