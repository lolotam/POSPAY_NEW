import { NextRequest, NextResponse } from 'next/server'
import { accountAuth } from '@/lib/auth/account-auth'
import { db } from '@/lib/db'
import { gatewayTransactions, subscriptions } from '@/lib/db/schema'
import { and, eq, isNull, lt, or, sql } from 'drizzle-orm'
import { connectionSettlesCurrency, envConnectionSource } from '@/lib/payments/gateways/connections'
import { createGateway } from '@/lib/payments/gateways/index'
import { getGatewayFetchImpl } from '@/lib/payments/gateways/config'
import { reserveProviderCheck } from '@/lib/payments/gateways/provider-check'
import { parseReturnParams, type ReturnParams } from '@/lib/payments/return-params'
import {
  applyGatewayStatus,
  type GatewayTransactionRow,
} from '@/lib/payments/gateways/webhook'
import { logError } from '@/lib/ai/error-logger'

// GET /api/billing/return - where the provider sends the customer back.
//
// Only two paths may change payment state: the signed webhook and an owner-session
// return. A sessionless visitor never calls the provider and never changes any row:
// it always receives the neutral /account/billing?payment=processing redirect.
//
// For the owner of the order:
// - a payment that is already settled (or in needs_review) is never asked about again;
// - an unconfigured connector changes nothing and redirects neutrally;
// - the provider is asked at most once every five seconds via an atomic reservation.

/**
 * How long the owner of the order is not asked about the same payment again.
 *
 * The window is short because the owner is waiting for confirmation, while an
 * atomic reservation prevents concurrent visits from spending provider quota.
 */
export const OWNER_RECHECK_SECONDS = 5

/**
 * The statuses a provider check is not needed for.
 *
 * A payment that is settled is never asked about again. A payment that waits
 * for a human is not asked about either: only a person may move it.
 *
 * Every other status is asked about, including a payment that was cancelled
 * (the company of the payment may have been deleted while the customer was on
 * the page of the provider) and a payment that failed (the customer may pay
 * the same invoice again).
 */
export const NO_RECHECK_GATEWAY_STATUSES = [
  'success',
  'duplicate',
  'refunded',
  'charged_back',
  'needs_review',
] as const

export async function GET(request: NextRequest) {
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'
  const session = await accountAuth()
  const accountId = session?.user?.accountId

  // A sessionless return never calls the provider and never changes any row.
  if (!accountId) {
    return NextResponse.redirect(neutralBillingUrl(baseUrl))
  }

  // The url of a return names the order and, for a provider that names every
  // attempt, the attempt the customer paid with. It decides nothing else: the
  // status of the payment is always the status the provider answers with,
  // server to server, and never a status written in the url.
  const params = parseReturnParams(request.nextUrl.searchParams)
  const orderRef = params.orderRef
  if (!orderRef) {
    return NextResponse.redirect(new URL('/account?error=missing_order', baseUrl).toString())
  }

  const row = await db.query.gatewayTransactions.findFirst({
    where: eq(gatewayTransactions.orderRef, orderRef),
  })
  if (!row || row.accountId !== accountId) {
    return NextResponse.redirect(
      new URL('/account?error=transaction_not_found', baseUrl).toString(),
    )
  }

  const transaction = row as GatewayTransactionRow

  let asked = false

  if (!(NO_RECHECK_GATEWAY_STATUSES as readonly string[]).includes(transaction.status)) {
    const connection = await envConnectionSource.getConnection(transaction.connectionId)

    // When the connector is unconfigured or its base currency cannot settle the
    // order, change nothing and return the neutral redirect so the row recovers
    // once configuration is fixed.
    if (!connection || !connectionSettlesCurrency(connection, transaction.currency)) {
      return NextResponse.redirect(neutralBillingUrl(baseUrl))
    }

    // The track id of the return url is the attempt the customer paid with.
    // UPayments names every attempt with a reference of its own, so the
    // attempt of the return url is the one the provider is asked about: the
    // row may still carry the attempt that failed.
    //
    // The session of the payment is the reference of the payment as a whole,
    // and it knows the attempts that came after the one the row names. It is
    // therefore asked about before the reference of the row: a customer who
    // paid again after a failed attempt is settled by the answer about the
    // session, and not by the answer about the attempt that failed.
    const trackId =
      transaction.provider === 'upayments' ? readTrackId(params) : null
    const sessionId =
      transaction.provider === 'upayments'
        ? (transaction.providerSessionId ?? null)
        : null
    const providerRef = transaction.providerRef

    // UPayments knows a transaction by its track id or by its session id:
    // without one of the two there is nothing to ask the provider about.
    const canAsk =
      transaction.provider !== 'upayments' ||
      trackId !== null ||
      sessionId !== null ||
      providerRef !== null

    // The throttle is reserved only when the provider is really asked: a
    // visit that asks nothing must not spend the reservation of the next one.
    const reserved = canAsk
      ? await reserveProviderCheck(db, transaction.id, OWNER_RECHECK_SECONDS)
      : false

    if (reserved) {
      try {
        const gateway = createGateway(connection, getGatewayFetchImpl())
        // The provider is asked by the id of the payment when there is one, and
        // by our own order reference when the id was never written: the
        // reference is what the provider knows the payment by. A connector that
        // cannot look a payment up by our reference refuses the call, and the
        // page stays what it is: the webhook finishes the work.
        //
        // UPayments names the track id of a transaction only once the customer
        // chose a payment method, so the row of the payment may carry none.
        // The track id of the return url is then read, and the answer of the
        // provider is only accepted when it is about our own order.
        //
        // The session of the payment is asked about before the attempt the row
        // names: the row may still carry the attempt that failed, and the
        // session knows the attempt that paid.
        const reference = trackId ?? sessionId ?? providerRef ?? transaction.orderRef
        const keyType = trackId
          ? 'providerRef'
          : sessionId
            ? 'sessionRef'
            : providerRef
              ? 'providerRef'
              : 'orderRef'
        const status = await gateway.fetchStatus(reference, keyType)

        if (
          transaction.provider === 'upayments' &&
          status.orderRef !== transaction.orderRef
        ) {
          // The answer of the provider is about another order: nothing of
          // it is written, and the customer goes back to the neutral page.
          logError(
            'api/billing/return',
            new Error(
              'UPayments answered about the order ' +
                status.orderRef +
                ', not about the order ' +
                transaction.orderRef,
            ),
          )
          return NextResponse.redirect(neutralBillingUrl(baseUrl))
        }

        asked = true
        await applyGatewayStatus(transaction, status)
      } catch (error) {
        // The status of the order is still shown; the webhook will finish the work.
        logError('api/billing/return', error)
      }
    }
  }

  const current = await db.query.gatewayTransactions.findFirst({
    where: eq(gatewayTransactions.id, transaction.id),
  })

  const status = current?.status ?? transaction.status

  // The status the row was in when the provider answered is kept for the admin.
  // The throttle itself only reads the moment of the check, which the
  // reservation has written.
  if (asked) {
    await db
      .update(gatewayTransactions)
      .set({
        lastCheckedStatus: status,
        updatedAt: new Date(),
      })
      .where(eq(gatewayTransactions.id, transaction.id))
  }

  const redirectUrl = await billingPageUrl(baseUrl, transaction, status, orderRef)
  return NextResponse.redirect(redirectUrl)
}

/**
 * The track id of a payment of UPayments, as the customer comes back with it.
 *
 * UPayments puts the track id of the transaction in the return url, under
 * `track_id` or `trackId`, and it may glue it to the reference of the order
 * with a question mark instead of joining it to the query. It is only a hint:
 * the answer of the provider is checked against the order of the row before
 * anything is written.
 *
 * The `payment_id` of the return url is never read as a track id: the status
 * endpoint of the provider takes a track id, a session id or an encrypted
 * invoice id, and the payment id of the notification is a number of the
 * provider that names no attempt
 * (https://developers.upayments.com/reference/checkpaymentstatus). Asking
 * the provider about it answers "no such payment" for a payment that exists.
 */
function readTrackId(params: ReturnParams): string | null {
  return params.get('track_id') ?? params.get('trackId')
}

/**
 * The page a visitor that cannot be identified is sent to.
 *
 * It is the same page for every visitor without a session, whether the order
 * exists or not: the answer tells nothing about the payment.
 */
function neutralBillingUrl(baseUrl: string): string {
  const neutral = new URL('/account/billing', baseUrl)
  neutral.searchParams.set('payment', 'processing')
  return neutral.toString()
}


/**
 * Where the customer goes back to: the billing page of the company, or the account.
 *
 * Only the owner of the order comes here; a visitor that cannot be identified is
 * sent to the neutral page of the billing.
 */
async function billingPageUrl(
  baseUrl: string,
  transaction: GatewayTransactionRow,
  status: string,
  orderRef: string,
): Promise<string> {
  const target = new URL('/account', baseUrl)
  target.searchParams.set('payment', paymentLabel(status))
  target.searchParams.set('orderRef', orderRef)

  if (transaction.subscriptionId) {
    const subscription = await db.query.subscriptions.findFirst({
      where: eq(subscriptions.id, transaction.subscriptionId),
      columns: { tenantId: true },
    })
    if (subscription?.tenantId) {
      const billing = new URL(
        '/account/subscription/' + encodeURIComponent(subscription.tenantId),
        baseUrl,
      )
      billing.searchParams.set('payment', target.searchParams.get('payment') ?? 'processing')
      billing.searchParams.set('orderRef', orderRef)
      return billing.toString()
    }
  }

  return target.toString()
}

/** What the account page shows for a status of the order. */
function paymentLabel(status: string): 'success' | 'failed' | 'processing' {
  if (status === 'success') return 'success'
  if (status === 'failed' || status === 'cancelled') return 'failed'
  return 'processing'
}
