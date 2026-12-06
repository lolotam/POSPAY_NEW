import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { adminRateLimitKey, validateAdminSession, withRateLimit } from '@/lib/admin'
import { logError } from '@/lib/ai/error-logger'
import { validateBody } from '@/lib/validation/helpers'
import { sysPrimaryConnectorSchema } from '@/lib/validation/schemas/sys-control'
import { platformConnectionForMode } from '@/lib/payments/gateways/connections'
import { PRIMARY_CONNECTOR_SETTING_KEY, readConnectorMode } from '@/lib/payments/gateways/settings'
import { CONNECTOR_VISIBILITY_SETTING_KEY, connectorVisibleFromSetting } from '@/lib/payments/gateways/visibility'
import { isPlatformGatewayCheckoutReady } from '@/lib/payments/gateways/config'
import {
  adminAuditContext,
  insertSettingAudit,
  lockConnectorSettings,
  upsertSettingMap,
} from '@/lib/payments/gateways/admin-settings'

// PUT /api/sys-control/payment-connectors/primary - the connector the platform pays with.
//
// The platform pays with one connector only, and the checkout uses only that
// one: there is no fallback. The choice therefore has to be a connector the
// customers may see and that is ready for the environment it is in: a
// connector that is not ready would turn every card payment into a 503.
//
// The guard, the write and the trail of the admin are one transaction, so the
// connector that is checked is the connector that is written, and a change
// that is refused never leaves a row behind.

export async function PUT(request: NextRequest) {
  try {
    const session = await validateAdminSession()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const rateLimited = await withRateLimit(
      adminRateLimitKey(session.superAdminId),
      '/api/sys-control/payment-connectors/primary',
    )
    if (rateLimited) return rateLimited

    // The null of the provider is kept: it means the platform takes no card
    // payment at all, and the general helper would strip it.
    const parsed = await validateBody(request, sysPrimaryConnectorSchema, {
      keepNulls: true,
    })
    if (!parsed.success) return parsed.response
    const provider = parsed.data.provider
    const auditContext = adminAuditContext(request)

    const outcome = await db.transaction(async (tx) => {
      // The rows of the settings are locked in a fixed order, so two admins
      // that change the connectors at the same moment never wait for each
      // other in a circle.
      const values = await lockConnectorSettings(tx)

      if (provider) {
        // The visibility is read from the locked row of the settings, never
        // from a check that fails open: a settings table that cannot be read
        // may not name a connector.
        const visible = connectorVisibleFromSetting(
          values[CONNECTOR_VISIBILITY_SETTING_KEY],
          provider,
        )

        // The environment of the connector is read inside the transaction as
        // well. An environment that cannot be read is no environment at all,
        // so the connector is refused rather than guessed.
        const mode = await readConnectorMode(provider, tx)
        const configured =
          mode !== null &&
          isPlatformGatewayCheckoutReady(platformConnectionForMode(provider, mode))

        if (!visible || !configured) {
          return {
            refused: true as const,
            visible,
            configured,
          }
        }
      }

      const current = values[PRIMARY_CONNECTOR_SETTING_KEY]
      const map: Record<string, unknown> =
        current && typeof current === 'object' && !Array.isArray(current)
          ? { ...(current as Record<string, unknown>) }
          : {}
      const from =
        typeof map.provider === 'string' ? (map.provider as typeof provider) : null

      const written = await upsertSettingMap(
        tx,
        PRIMARY_CONNECTOR_SETTING_KEY,
        { provider },
        'The payment connector the platform pays with',
      )

      await insertSettingAudit(tx, {
        superAdminId: session.superAdminId,
        resourceId: written.id,
        key: PRIMARY_CONNECTOR_SETTING_KEY,
        provider,
        from,
        to: provider,
        ipAddress: auditContext.ipAddress,
        userAgent: auditContext.userAgent,
      })

      return { refused: false as const, from, to: provider, value: written.value }
    })

    if (outcome.refused) {
      return NextResponse.json(
        {
          error: !outcome.visible
            ? 'This connector is hidden from the customers'
            : 'This connector is not configured for its current environment',
          code: 'CONNECTOR_NOT_AVAILABLE',
        },
        { status: 409 },
      )
    }

    return NextResponse.json({
      key: PRIMARY_CONNECTOR_SETTING_KEY,
      value: { provider: outcome.to },
      provider: outcome.to,
    })
  } catch (error) {
    logError('api/sys-control/payment-connectors/primary', error)
    return NextResponse.json(
      { error: 'Failed to update the primary payment connector' },
      { status: 500 },
    )
  }
}
