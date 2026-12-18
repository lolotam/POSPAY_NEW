import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { adminRateLimitKey, validateAdminSession, withRateLimit } from '@/lib/admin'
import { logError } from '@/lib/ai/error-logger'
import { validateBody } from '@/lib/validation/helpers'
import { sysConnectorModeSchema } from '@/lib/validation/schemas/sys-control'
import {
  isLiveAllowed,
  normalizeGatewayMode,
  readGatewayMode,
} from '@/lib/payments/gateways/connections'
import {
  CONNECTOR_MODE_SETTING_KEY,
  connectorModeFromSetting,
} from '@/lib/payments/gateways/settings'
import {
  adminAuditContext,
  insertSettingAudit,
  lockConnectorSettings,
  upsertSettingMap,
} from '@/lib/payments/gateways/admin-settings'

// PUT /api/sys-control/payment-connectors/mode - the environment of a connector.
//
// The environment is a decision of the platform, not of the deployment: the
// environment of the deployment is only the fallback of a connector that the
// setting says nothing about. The live environment is refused when the
// provider is not set up for it: the platform never takes real money with an
// account that was never set up for real money.
//
// The guard, the write and the trail of the admin are one transaction.

export async function PUT(request: NextRequest) {
  try {
    const session = await validateAdminSession()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
    }

    const rateLimited = await withRateLimit(
      adminRateLimitKey(session.superAdminId),
      '/api/sys-control/payment-connectors/mode',
    )
    if (rateLimited) return rateLimited

    const parsed = await validateBody(request, sysConnectorModeSchema)
    if (!parsed.success) return parsed.response
    const { provider } = parsed.data
    const mode = normalizeGatewayMode(parsed.data.mode) ?? 'sandbox'
    const auditContext = adminAuditContext(request)

    const outcome = await db.transaction(async (tx) => {
      const values = await lockConnectorSettings(tx)

      // The live environment is only allowed when the provider is set up for
      // it: the platform never takes real money with an account that was
      // never set up for real money.
      if (mode === 'live' && !isLiveAllowed(provider)) {
        return { refused: true as const }
      }

      // The environment the connector is in right now is the 'from' of the
      // trail of the admin. It is read from the locked row of the settings,
      // and the environment of the deployment is only the fallback of a
      // setting that says nothing about this connector.
      const from =
        connectorModeFromSetting(values[CONNECTOR_MODE_SETTING_KEY], provider) ??
        readGatewayMode(provider)

      const written = await upsertSettingMap(
        tx,
        CONNECTOR_MODE_SETTING_KEY,
        { [provider]: mode },
        'The environment of every payment connector',
      )

      await insertSettingAudit(tx, {
        superAdminId: session.superAdminId,
        resourceId: written.id,
        key: CONNECTOR_MODE_SETTING_KEY,
        provider,
        from,
        to: mode,
        ipAddress: auditContext.ipAddress,
        userAgent: auditContext.userAgent,
      })

      return { refused: false as const, from, to: mode, value: written.value }
    })

    if (outcome.refused) {
      return NextResponse.json(
        {
          error: 'The live environment of this provider is not configured',
          code: 'LIVE_NOT_CONFIGURED',
        },
        { status: 409 },
      )
    }

    return NextResponse.json({
      key: CONNECTOR_MODE_SETTING_KEY,
      value: outcome.value,
      provider,
      mode: outcome.to,
    })
  } catch (error) {
    logError('api/sys-control/payment-connectors/mode', error)
    return NextResponse.json(
      { error: 'Failed to update the payment connector environment', code: 'CONNECTOR_MODE_FAILED' },
      { status: 500 },
    )
  }
}
