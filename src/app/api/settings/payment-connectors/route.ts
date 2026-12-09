import { NextRequest, NextResponse } from 'next/server'
import { and, eq } from 'drizzle-orm'
import { withTenant, withTenantTransaction } from '@/lib/db'
import { paymentConnections } from '@/lib/db/schema'
import { logError } from '@/lib/ai/error-logger'
import { validateBody } from '@/lib/validation/helpers'
import { isSupportedCurrency } from '@/lib/money/currencies'
import { GATEWAY_PROVIDERS, type GatewayProvider } from '@/lib/payments/gateways/types'
import { readConnectorVisibility } from '@/lib/payments/gateways/visibility'
import { requireConnectorOwner } from '@/lib/payments/tenant-connectors/auth'
import { TenantConnectorError } from '@/lib/payments/tenant-connectors/errors'
import { connectorErrorResponse } from '@/lib/payments/tenant-connectors/http'
import {
  createConnector,
  listConnectors,
  readTenantCurrency,
} from '@/lib/payments/tenant-connectors/service'
import { createConnectionSchema } from '@/lib/payments/tenant-connectors/validation'

/**
 * The payment connectors of a company.
 *
 * GET answers what the screen shows: for every provider, whether the super
 * admin offers it, and the connection of the company when it has one. The
 * answer never carries a secret: a mode says "set" and the last four
 * characters of its key, never the key.
 *
 * POST creates the connection of a provider. The row starts in the sandbox and
 * carries no secret: the company enters its credentials afterwards.
 */

/** GET the connectors of the company. */
export async function GET() {
  try {
    const auth = await requireConnectorOwner()
    if (!auth.ok) return auth.response
    const tenantId = auth.session.user.tenantId

    // The visibility is read outside the tenant scope: the setting is a
    // setting of the platform. It fails closed for the company: a visibility
    // that cannot be verified is no permission.
    const visibility = await Promise.all(
      GATEWAY_PROVIDERS.map(async (provider) => ({
        provider,
        state: await readConnectorVisibility(provider),
      })),
    )

    const connections = await withTenant(auth.session, (db) => listConnectors(db, tenantId))

    return NextResponse.json({
      visibilityUnknown: visibility.some((entry) => entry.state.unknown),
      providers: GATEWAY_PROVIDERS.map((provider) => {
        const entry = visibility.find((item) => item.provider === provider)
        const connection = connections.find((item) => item.provider === provider) ?? null
        return {
          provider,
          visible: entry?.state.visible ?? false,
          visibilityUnknown: entry?.state.unknown ?? true,
          connection,
        }
      }),
    })
  } catch (error) {
    logError('api/settings/payment-connectors', error)
    return NextResponse.json({ error: 'Failed to fetch the payment connectors' }, { status: 500 })
  }
}

/** POST create the connection of a provider for the company. */
export async function POST(request: NextRequest) {
  try {
    const auth = await requireConnectorOwner()
    if (!auth.ok) return auth.response
    const tenantId = auth.session.user.tenantId

    const parsed = await validateBody(request, createConnectionSchema)
    if (!parsed.success) return parsed.response

    const provider = parsed.data.provider as GatewayProvider

    // A provider the super admin hid takes no new connection. A visibility
    // that cannot be read is no permission either: the company is told that
    // it cannot be verified, not that the provider is hidden.
    const visibility = await readConnectorVisibility(provider)
    if (visibility.unknown) {
      return NextResponse.json(
        {
          error: 'The availability of this provider cannot be verified right now.',
          code: 'PROVIDER_VISIBILITY_UNKNOWN',
        },
        { status: 409 },
      )
    }
    if (!visibility.visible) {
      return NextResponse.json(
        { error: 'This provider is not available.', code: 'PROVIDER_HIDDEN' },
        { status: 409 },
      )
    }

    const created = await withTenantTransaction(auth.session, async (tx) => {
      const existing = await tx
        .select({ id: paymentConnections.id })
        .from(paymentConnections)
        .where(
          and(
            eq(paymentConnections.tenantId, tenantId),
            eq(paymentConnections.provider, provider),
          ),
        )
        .limit(1)
      if (existing.length > 0) {
        throw new TenantConnectorError(
          'CONNECTION_EXISTS',
          'This provider is already connected.',
          409,
        )
      }

      // The currency of the connection is the currency of the company at this
      // moment, and it never changes afterwards.
      const currency = await readTenantCurrency(tx, tenantId)
      if (!currency || !isSupportedCurrency(currency)) {
        throw new TenantConnectorError(
          'INVALID_CURRENCY',
          'The currency of the company cannot be used for a payment connection.',
          409,
        )
      }

      return createConnector(tx, {
        tenantId,
        provider,
        label: parsed.data.label,
        userId: auth.session.user.id,
        baseCurrency: currency,
      })
    })

    return NextResponse.json(created, { status: 201 })
  } catch (error) {
    const known = connectorErrorResponse(error)
    if (known) return known
    logError('api/settings/payment-connectors', error)
    return NextResponse.json({ error: 'Failed to create the payment connector' }, { status: 500 })
  }
}
