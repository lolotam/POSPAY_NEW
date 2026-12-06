import { NextRequest, NextResponse } from 'next/server'
import { accountAuth } from '@/lib/auth/account-auth'
import { db } from '@/lib/db'
import { gatewayTransactions, subscriptions } from '@/lib/db/schema'
import { and, eq, isNull, lt, or, sql } from 'drizzle-orm'
import { connectionSettlesCurrency, envConnectionSource } from '@/lib/payments/gateways/connections'
import { createGateway } from '@/lib/payments/gateways/index'
import { getGatewayFetchImpl } from '@/lib/payments/gateways/config'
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

  const orderRef = request.nextUrl.searchParams.get('orderRef')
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
    const trackId =
      transaction.provider === 'upayments'
        ? readTrackId(request) ?? transaction.providerRef
        : transaction.providerRef

    // UPayments knows a transaction by its track id only: without one
    // there is nothing to ask the provider about.
    const canAsk = transaction.provider !== 'upayments' || trackId !== null

    // The throttle is reserved only when the provider is really asked: a
    // visit that asks nothing must not spend the reservation of the next one.
    const reserved = canAsk
      ? await reserveProviderCheck(transaction.id, OWNER_RECHECK_SECONDS)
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
        const reference = trackId ?? transaction.orderRef
        const keyType = trackId ? 'providerRef' : 'orderRef'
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
 * UPayments puts the track id of the transaction in the query of the return
 * url. It is only a hint: the answer of the provider is checked against the
 * order of the row before anything is written.
 */
function readTrackId(request: NextRequest): string | null {
  const value =
    request.nextUrl.searchParams.get('track_id') ??
    request.nextUrl.searchParams.get('trackId')
  const text = (value ?? '').trim()
  return text === '' ? null : text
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
 * Reserves the check of the provider for a row.
 *
 * The reservation is taken with one conditional write, so two visits at the
 * same moment ask the provider once: only the writer that wins the update
 * calls the provider.
 *
 * The window is counted by the clock of the database, so every writer of the
 * row agrees on it, and it is the moment of the reservation alone that holds
 * the next visit: the answer of the provider is written afterwards and never
 * opens the throttle again.
 */
async function reserveProviderCheck(id: string, seconds: number): Promise<boolean> {
  const reserved = await db
    .update(gatewayTransactions)
    .set({ lastCheckedAt: sql`now()`, updatedAt: sql`now()` })
    .where(
      and(
        eq(gatewayTransactions.id, id),
        or(
          isNull(gatewayTransactions.lastCheckedAt),
          lt(
            gatewayTransactions.lastCheckedAt,
            sql`now() - (${seconds} * interval '1 second')`,
          ),
        ),
      ),
    )
    .returning({ id: gatewayTransactions.id })

  return reserved.length > 0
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
