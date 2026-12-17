import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { adminRateLimitKey, validateAdminSession, withRateLimit } from '@/lib/admin'
import { logError } from '@/lib/ai/error-logger'
import { validateBody } from '@/lib/validation/helpers'
import { sysPaymentConnectorSchema } from '@/lib/validation/schemas/sys-control'
import { GATEWAY_PROVIDERS } from '@/lib/payments/gateways/types'
import {
  CONNECTOR_VISIBILITY_SETTING_KEY,
  connectorVisibleFromSetting,
  isConnectorVisible,
} from '@/lib/payments/gateways/visibility'
import { getGatewayStatus } from '@/lib/payments/gateways/config'
import { isLiveAllowed } from '@/lib/payments/gateways/connections'
import { readPrimaryConnector } from '@/lib/payments/gateways/settings'
import { countConnectedTenantsByProvider } from '@/lib/payments/tenant-connectors/connected-count'
import {
  adminAuditContext,
  insertSettingAudit,
  lockConnectorSettings,
  upsertSettingMap,
} from '@/lib/payments/gateways/admin-settings'

// GET /api/sys-control/payment-connectors - the connectors of the platform and their state.
// PUT /api/sys-control/payment-connectors - show a connector to the customers, or hide it.
//
// The visibility lives in the system settings table as jsonb, so no migration is
// needed for it. Every toggle is written to the audit trail of the admin.

export async function GET(_request: NextRequest) {
  try {
    const session = await validateAdminSession()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
    }

    const rateLimited = await withRateLimit(
      adminRateLimitKey(session.superAdminId),
      '/api/sys-control/payment-connectors',
    )
    if (rateLimited) return rateLimited

    // The connector the platform pays with: the checkout uses this one only.
    const primary = await readPrimaryConnector()

    // How many companies have a connection of their own for every provider.
    // The count is a number: no secret is read and none is kept.
    // A count that cannot be read is told as unknown: the rest of the state
    // of the connectors still loads, and the failure is logged, never hidden.
    let connectedTenants: Record<string, number> | null = null
    try {
      connectedTenants = await countConnectedTenantsByProvider()
    } catch (error) {
      logError('api/sys-control/payment-connectors:connected-count', error)
    }

    const providers = await Promise.all(
      GATEWAY_PROVIDERS.map(async (provider) => {
        const status = await getGatewayStatus(provider)
        return {
          provider,
          visible: await isConnectorVisible(provider),
          configured: status.configured,
          // The environment the connector is in, as it is stored. It is told
          // even when the connector is not ready: the admin has to see which
          // environment the platform is in.
          mode: status.mode,
          // The state of every environment of the connector, so the card can
          // say which one is set up.
          modes: status.modes,
          // Whether the platform may take real money with this connector.
          liveAllowed: isLiveAllowed(provider),
          // The companies that have a connection of this provider.
          // null when the count could not be read.
          connectedTenants: connectedTenants ? (connectedTenants[provider] ?? 0) : null,
        }
      }),
    )

    return NextResponse.json({ providers, primary })
  } catch (error) {
    logError('api/sys-control/payment-connectors', error)
    return NextResponse.json({ error: 'Failed to fetch payment connectors' }, { status: 500 })
  }
}

export async function PUT(request: NextRequest) {
  try {
    const session = await validateAdminSession()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
    }

    const rateLimited = await withRateLimit(
      adminRateLimitKey(session.superAdminId),
      '/api/sys-control/payment-connectors',
    )
    if (rateLimited) return rateLimited

    const parsed = await validateBody(request, sysPaymentConnectorSchema)
    if (!parsed.success) return parsed.response
    const { provider, visible } = parsed.data
    const auditContext = adminAuditContext(request)

    // The read of the setting, the write of the setting and the trail of the
    // admin are one transaction, so two admins that toggle at the same moment
    // do not lose a change of the other one, and a change always has a trail.
    const outcome = await db.transaction(async (tx) => {
      const values = await lockConnectorSettings(tx)

      const from = connectorVisibleFromSetting(
        values[CONNECTOR_VISIBILITY_SETTING_KEY],
        provider,
      )

      const written = await upsertSettingMap(
        tx,
        CONNECTOR_VISIBILITY_SETTING_KEY,
        { [provider]: visible },
        'The payment connectors the customers may see',
      )

      await insertSettingAudit(tx, {
        superAdminId: session.superAdminId,
        resourceId: written.id,
        key: CONNECTOR_VISIBILITY_SETTING_KEY,
        provider,
        from,
        to: visible,
        ipAddress: auditContext.ipAddress,
        userAgent: auditContext.userAgent,
      })

      return { value: written.value, from, to: visible }
    })

    return NextResponse.json({
      key: CONNECTOR_VISIBILITY_SETTING_KEY,
      value: outcome.value,
      provider,
      visible: outcome.to,
    })
  } catch (error) {
    logError('api/sys-control/payment-connectors', error)
    return NextResponse.json(
      { error: 'Failed to update payment connector visibility', code: 'CONNECTOR_VISIBILITY_FAILED' },
      { status: 500 },
    )
  }
}
