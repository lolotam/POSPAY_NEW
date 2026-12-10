import { NextRequest, NextResponse } from 'next/server'
import { and, desc, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { gatewayTransactions, sales } from '@/lib/db/schema'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { loadTenantConnection } from '@/lib/payments/gateways/db-connection-source'
import { parseTenantConnectionId } from '@/lib/payments/gateways/tenant-connections'
import { createGateway } from '@/lib/payments/gateways/index'
import { getGatewayFetchImpl } from '@/lib/payments/gateways/config'
import { reserveTenantProviderCheck } from '@/lib/payments/gateways/provider-check'
import { providerTraits } from '@/lib/payments/gateways/types'
import {
  applyGatewayStatus,
  type GatewayTransactionRow,
} from '@/lib/payments/gateways/webhook'
import { logError } from '@/lib/ai/error-logger'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { scopeOf, visibleRow } from '@/lib/branches/scope'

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
 * provider. The reservation is taken only when the provider is really
 * asked: a visit that asks nothing must not spend the reservation of the
 * next one.
 *
 * A row that waits for a person may be applied again: a member of the
 * company is asking about it, and the money of the customer is waiting for
 * the sale of the company.
 */

/** The states of a row that may still be asked about. */
const CHECKABLE_STATUSES = ['pending', 'failed', 'needs_review', 'cancelled'] as const

/**
 * The order the rows are looked at in, when the member of the company names
 * no row.
 *
 * The link that is open comes first: the customer is waiting for it, and it
 * is the row the screen shows. A row that waits for a person comes after it:
 * the member of the company names that row when they ask about it, so a
 * closed link never hides the link that is open.
 */
const CHECK_PRIORITY = ['pending', 'needs_review', 'cancelled', 'failed'] as const

/** The row the member of the company names, when they name one. */
const checkPaymentLinkSchema = z.object({
  linkId: z.string().uuid().optional(),
})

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

    // The row the member of the company names, when they name one. A body
    // that is not JSON is read as no row at all: the sale alone is enough.
    let linkId: string | undefined
    if ((request.headers.get('content-type') ?? '').includes('application/json')) {
      const bodyParsed = await validateBody(request, checkPaymentLinkSchema)
      if (!bodyParsed.success) return bodyParsed.response
      linkId = bodyParsed.data.linkId
    }

    const tenantId = session.user.tenantId

    const row = await withTenant(session, async (db) => {
      // Station 1.9b, disposition P: the rows of the link are the children of the
      // sale. A sale outside the scope of the person answers exactly like a sale
      // that carries no link.
      const [sale] = await db
        .select({ id: sales.id, branchId: sales.branchId })
        .from(sales)
        .where(and(eq(sales.id, saleId), eq(sales.tenantId, tenantId)))
      if (!visibleRow(scopeOf(session), sale)) return null

      const rows = await db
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

      if (linkId) {
        const named = rows.find((candidate) => candidate.id === linkId)
        return named ?? null
      }

      return pickRowToCheck(rows)
    })

    if (!row) {
      return NextResponse.json(
        { error: 'This sale has no online payment link', code: 'NO_PAYMENT_LINK' },
        { status: 404 },
      )
    }

    // The connection is read before the reservation: a row whose connection
    // cannot be read is not a row the provider can be asked about.
    const connectionRef = parseTenantConnectionId(row.connectionId)
    if (!connectionRef) {
      return NextResponse.json(
        {
          error: 'The provider of this payment is not connected',
          code: 'CONNECTOR_NOT_READY',
        },
        { status: 409 },
      )
    }

    let connection
    try {
      connection = await loadTenantConnection(connectionRef.connectionId, connectionRef.mode)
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

    // The provider is asked by the reference of the payment when the row
    // carries one, and by our own order reference when it carries none. A
    // provider that cannot look a payment up by our reference is not asked
    // at all: the row answers with the state it is in, and no reservation
    // of the provider is spent.
    const traits = providerTraits(row.provider)
    const reference = row.providerRef ?? row.orderRef
    const keyType = row.providerRef ? 'providerRef' : 'orderRef'

    if (!row.providerRef && !traits.canLookupByOrderRef) {
      return NextResponse.json({ status: row.status })
    }

    // The reservation is taken with one conditional write, so two members of
    // the company pressing the button at the same moment ask the provider
    // once.
    const reserved = await withTenant(session, (db) =>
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

    const gateway = createGateway(connection, getGatewayFetchImpl())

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

    // A member of the company is asking about the row: a row that waits for
    // a person may be applied again. The session travels with it, so the
    // money of the customer is written under the branch scope of that person.
    const outcome = await applyGatewayStatus(row as unknown as GatewayTransactionRow, status, null, {
      allowReviewRetry: true,
      context: session,
    })

    return NextResponse.json({
      status: outcome.kind,
      ...(outcome.kind === 'needs_review' ? { reason: outcome.reason } : {}),
    })
  } catch (error) {
    // A branch outside the scope of the member of the company is a 403 with a
    // stable reason, never a 500.
    const hierarchyResponse = hierarchyErrorResponse(error)
    if (hierarchyResponse) return hierarchyResponse

    logError('api/sales/[id]/payment-link/check', error)
    return NextResponse.json({ error: 'Failed to check the payment link' }, { status: 500 })
  }
}

/**
 * The row that is asked about, when the member of the company names no row.
 *
 * The link that is open comes first: the customer is waiting for it, and it
 * is the row the screen shows. A row that waits for a person comes after it:
 * the member of the company names that row when they ask about it, so a
 * closed link never hides the link that is open.
 */
function pickRowToCheck<
  T extends { status: string; createdAt: Date },
>(rows: T[]): T | null {
  if (rows.length === 0) return null

  const rank = (row: T): number => {
    const index = (CHECK_PRIORITY as readonly string[]).indexOf(row.status)
    return index === -1 ? CHECK_PRIORITY.length : index
  }

  return [...rows].sort((left, right) => {
    const byRank = rank(left) - rank(right)
    if (byRank !== 0) return byRank
    return right.createdAt.getTime() - left.createdAt.getTime()
  })[0]
}
