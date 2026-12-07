import { NextRequest, NextResponse } from 'next/server'
import { and, desc, eq, inArray } from 'drizzle-orm'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { gatewayTransactions } from '@/lib/db/schema'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { loadTenantConnection } from '@/lib/payments/gateways/db-connection-source'
import { createGateway } from '@/lib/payments/gateways/index'
import { getGatewayFetchImpl } from '@/lib/payments/gateways/config'
import { reserveTenantProviderCheck } from '@/lib/payments/gateways/provider-check'
import {
  applyGatewayStatus,
  type GatewayTransactionRow,
} from '@/lib/payments/gateways/webhook'
import { logError } from '@/lib/ai/error-logger'

/**
 * POST /api/sales/[id]/payment-link/check - ask the provider about the link.
 *
 * A member of the company asks the provider, server to server, about the
 * payment of the link. The status of the payment is never taken from the
 * request: the request names the sale and nothing else, and the provider is
 * asked about the row that belongs to it.
 *
 * The provider is asked at most once every few seconds for the same row, so
 * a button that is pressed again and again does not spend the quota of the
 * provider.
 */

/** The states of a row that may still be asked about. */
const CHECKABLE_STATUSES = ['pending', 'failed', 'needs_review'] as const

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'createSales')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: saleId } = paramsParsed.data

    const tenantId = session.user.tenantId

    const row = await withTenant(tenantId, async (db) => {
      const [found] = await db
        .select()
        .from(gatewayTransactions)
        .where(
          and(
            eq(gatewayTransactions.tenantId, tenantId),
            eq(gatewayTransactions.ownerScope, 'tenant'),
            eq(gatewayTransactions.saleId, saleId),
            inArray(gatewayTransactions.status, [...CHECKABLE_STATUSES]),
          ),
        )
        .orderBy(desc(gatewayTransactions.createdAt))
        .limit(1)
      return found ?? null
    })

    if (!row) {
      return NextResponse.json(
        { error: 'This sale has no online payment link', code: 'NO_PAYMENT_LINK' },
        { status: 404 },
      )
    }

    // The reservation is taken with one conditional write, so two members of
    // the company pressing the button at the same moment ask the provider
    // once.
    const reserved = await withTenant(tenantId, (db) =>
      reserveTenantProviderCheck(db, tenantId, row.id),
    )

    if (!reserved) {
      return NextResponse.json(
        {
          error: 'The provider was asked about this payment a moment ago',
          code: 'CHECK_THROTTLED',
        },
        { status: 429 },
      )
    }

    let connection
    try {
      connection = await loadTenantConnection(
        row.connectionId.replace(/^tenant:/, '').split(':')[0],
        row.connectionId.endsWith(':live') ? 'live' : 'sandbox',
      )
    } catch (error) {
      logError('api/sales/[id]/payment-link/check', error)
      return NextResponse.json(
        { error: 'The payment connections cannot be read right now' },
        { status: 503 },
      )
    }

    if (!connection) {
      return NextResponse.json(
        {
          error: 'The provider of this payment is not connected',
          code: 'CONNECTOR_NOT_READY',
        },
        { status: 409 },
      )
    }

    const gateway = createGateway(connection, getGatewayFetchImpl())
    const reference = row.providerRef ?? row.orderRef
    const keyType = row.providerRef ? 'providerRef' : 'orderRef'

    let status
    try {
      status = await gateway.fetchStatus(reference, keyType)
    } catch (error) {
      logError('api/sales/[id]/payment-link/check', error)
      return NextResponse.json(
        { error: 'The payment provider could not be reached' },
        { status: 502 },
      )
    }

    const outcome = await applyGatewayStatus(row as unknown as GatewayTransactionRow, status)

    return NextResponse.json({
      status: outcome.kind,
      ...(outcome.kind === 'needs_review' ? { reason: outcome.reason } : {}),
    })
  } catch (error) {
    logError('api/sales/[id]/payment-link/check', error)
    return NextResponse.json({ error: 'Failed to check the payment link' }, { status: 500 })
  }
}
