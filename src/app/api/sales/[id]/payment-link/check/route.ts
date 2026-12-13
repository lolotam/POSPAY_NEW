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
import { providerTraits, type GatewayStatusKey } from '@/lib/payments/gateways/types'
import { providerFailureAnswer } from '@/lib/payments/gateways/provider-failure'
import {
  applyGatewayStatus,
  type GatewayTransactionRow,
} from '@/lib/payments/gateways/webhook'
import { parseReturnUrlText, type ReturnParams } from '@/lib/payments/return-params'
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
  /**
   * The return url the customer came back with, when the member of the
   * company has it.
   *
   * A provider that names every attempt with a reference of its own
   * (UPayments) names that reference only once the customer paid, and the
   * row of the link may carry none: the reference of the attempt is then
   * read from the url the customer came back with. It is only a hint, and it
   * is read for that provider only: the answer of the provider has to name
   * the order of the row before anything is written, so a reference that
   * belongs to another order can never move the row of this sale.
   */
  returnParams: z.string().max(8192).optional(),
})

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  /** The company of the request, so an error is logged under its tenant and not as a system error. */
  let logTenantId: string | undefined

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
    let returnParams: string | undefined
    if ((request.headers.get('content-type') ?? '').includes('application/json')) {
      const bodyParsed = await validateBody(request, checkPaymentLinkSchema)
      if (!bodyParsed.success) return bodyParsed.response
      linkId = bodyParsed.data.linkId
      returnParams = bodyParsed.data.returnParams
    }

    const tenantId = session.user.tenantId
    logTenantId = tenantId

    const selection = await withTenant(session, async (db) => {
      // Station 1.9b, disposition P: the rows of the link are the children of the
      // sale. A sale outside the scope of the person answers exactly like a sale
      // that carries no link.
      const [sale] = await db
        .select({ id: sales.id, branchId: sales.branchId })
        .from(sales)
        .where(and(eq(sales.id, saleId), eq(sales.tenantId, tenantId)))
      if (!visibleRow(scopeOf(session), sale)) return { kind: 'none' as const }

      // The row the member of the company names is read whatever its status
      // is: a link that was already paid has to be recognised as paid, and
      // never asked about again.
      if (linkId) {
        const [named] = await db
          .select()
          .from(gatewayTransactions)
          .where(
            and(
              eq(gatewayTransactions.id, linkId),
              eq(gatewayTransactions.tenantId, tenantId),
              eq(gatewayTransactions.ownerScope, 'tenant'),
              eq(gatewayTransactions.saleId, saleId),
            ),
          )
          .limit(1)

        if (!named) return { kind: 'none' as const }
        if ((CHECKABLE_STATUSES as readonly string[]).includes(named.status)) {
          return { kind: 'row' as const, row: named }
        }
        return isPaidRow(named)
          ? { kind: 'paid' as const, row: named }
          : { kind: 'none' as const }
      }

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

      const picked = pickRowToCheck(rows)
      return picked ? { kind: 'row' as const, row: picked } : { kind: 'none' as const }
    })

    // A link that was already paid is never asked about and never applied
    // again: the provider is not called, and the reservation of the next ask
    // is not spent. The screen is told that the link is paid.
    if (selection.kind === 'paid') {
      return NextResponse.json(
        {
          error: 'This payment link was already paid',
          code: 'LINK_ALREADY_PAID',
          status: selection.row.status,
        },
        { status: 409 },
      )
    }

    if (selection.kind === 'none') {
      return NextResponse.json(
        { error: 'This sale has no online payment link', code: 'NO_PAYMENT_LINK' },
        { status: 404 },
      )
    }

    const row = selection.row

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
      logError('api/sales/[id]/payment-link/check', error, { tenantId })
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

    // The provider is asked by the reference the row carries, and by our own
    // order reference when the row carries none. A provider that cannot look
    // a payment up by our reference is not asked at all: the row answers with
    // the state it is in, and no reservation of the provider is spent.
    //
    // A provider that names every attempt with a reference of its own
    // (UPayments) names that reference only once the customer paid, so the
    // row of the link may carry none while the money is already captured.
    // The reference is then read from the return url the customer came back
    // with, with the shared parser every return url is read with.
    //
    // The url is a text a visitor may have typed, and a member of the
    // company may hand over the url of another payment. It is therefore only
    // a hint, and it is only read for the provider whose row may carry no
    // reference of its own: a provider that names the payment itself (Tap,
    // MyFatoorah) is never asked about a payment the row does not carry.
    // And an answer that came from the hint may move the row only when the
    // provider confirms the order of the row.
    const traits = providerTraits(row.provider)
    const hintRef =
      returnParams && traits.providerRefPerAttempt
        ? readReturnTrackId(parseReturnUrlText(returnParams))
        : null
    // The attempt of the return url wins over everything else: it is the
    // attempt the customer came back with, and it is the one that may carry
    // the money.
    const attemptRef = hintRef
    // The session of the payment is the reference of the payment as a whole
    // (UPayments names it in the answer of the checkout). It is asked about
    // before the reference of the row: the row may name an attempt that
    // failed, and the session knows the attempts that came after it.
    const sessionRef = traits.providerRefPerAttempt
      ? (row.providerSessionId ?? null)
      : null
    const reference = attemptRef ?? sessionRef ?? row.providerRef ?? row.orderRef
    const keyType: GatewayStatusKey = attemptRef
      ? 'providerRef'
      : sessionRef
        ? 'sessionRef'
        : row.providerRef
          ? 'providerRef'
          : 'orderRef'

    if (!attemptRef && !sessionRef && !row.providerRef && !traits.canLookupByOrderRef) {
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
      // The failure of the provider stays in the log, under the tenant of
      // the company: the log names the status of the answer and the code of
      // the provider, and it never travels to the screen.
      logError('api/sales/[id]/payment-link/check', error, { tenantId })

      // The kind of the failure is decided by the connector, with the
      // provider, the operation and the code of the answer: a refused
      // request and a reference the provider does not know are 4xx, and a
      // fault of the provider is a 502.
      const answer = providerFailureAnswer(error)
      return NextResponse.json(answer.body, { status: answer.status })
    }

    // The answer of the provider is about another order: nothing of it is
    // written. The reference the member of the company handed over is only a
    // hint, so a wrong one can never fail a row that is waiting for its own
    // money. The webhook finishes the work.
    //
    // An answer that came from the hint has to name the order of the row at
    // all: a provider that names no order leaves nothing to compare, and a
    // payment of another order would then pass for a payment of this one as
    // soon as its amount and its currency are the same.
    const fromHint = hintRef !== null
    if (
      (fromHint && !status.orderRef) ||
      (status.orderRef && status.orderRef !== row.orderRef)
    ) {
      logError(
        'api/sales/[id]/payment-link/check',
        new Error(
          status.orderRef
            ? 'The provider answered about the order ' +
                status.orderRef +
                ', not about the order ' +
                row.orderRef
            : 'The provider named no order for the attempt it was asked about',
        ),
        { tenantId },
      )
      return NextResponse.json({ status: row.status })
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

    logError('api/sales/[id]/payment-link/check', error, { tenantId: logTenantId })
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

/**
 * Whether a row of a link was already paid.
 *
 * A row that is a success always names the payment it created, so a row that
 * carries one is a link that was paid whatever its status is.
 */
function isPaidRow(row: { status: string; paymentId?: string | null }): boolean {
  return row.status === 'success' || (row.paymentId ?? null) !== null
}

/**
 * The reference of the attempt the customer came back with.
 *
 * UPayments puts the track id of the transaction in the return url, under
 * `track_id` or `trackId`, and it may glue it to the value of a parameter
 * with a question mark instead of joining it to the query. The url is read
 * with the shared parser of every return url, and the reference is only a
 * hint: the answer of the provider has to name the order of the row before
 * anything is written.
 *
 * `payment_id` is never read as a track id. The connector asks the provider
 * with `get-payment-status/<track_id>` (`readTransaction` of
 * `upayments.ts`), the webhook of the provider carries a `track_id` and a
 * `payment_id` that are two different values
 * (`__tests__/fixtures/upayments/webhook.json`), and the connector reads its
 * reference from `track_id` only (`parseUpaymentsEvent`). A return url that
 * carries `payment_id` alone therefore names no reference the status
 * endpoint can be asked with, and the row is left where it is until the
 * webhook arrives.
 */
function readReturnTrackId(params: ReturnParams): string | null {
  return params.get('track_id') ?? params.get('trackId')
}
