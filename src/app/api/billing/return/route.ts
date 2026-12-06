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
  markNeedsReview,
  type GatewayTransactionRow,
} from '@/lib/payments/gateways/webhook'
import { logError } from '@/lib/ai/error-logger'

// GET /api/billing/return - where the provider sends the customer back.
//
// The webhook may not have arrived yet, so the status is read from the provider here
// as well and the payment is applied on the same path. The pipeline is idempotent: a
// payment that is already applied changes nothing.
//
// Three rules keep this path from becoming a way to look at payments and to spend
// the query quota of the provider:
//
// - a payment that is already settled is never asked about again;
// - a payment is asked about at most once every thirty seconds, and once every
//   five seconds for the owner of the order, who is the one who waits for the
//   answer of the provider;
// - a visitor that cannot be identified learns nothing about the payment: the
//   answer is the neutral one, and only the owner of the order sees its status.

/**
 * How long the provider is not asked about the same payment again.
 *
 * The provider charges for every answer, and a customer may come back to the page
 * of the provider as often as he likes. One answer every thirty seconds is enough
 * to settle a payment.
 */
export const PROVIDER_RECHECK_SECONDS = 30

/**
 * How long the owner of the order is not asked about the same payment again.
 *
 * The owner is not held by the window of a visitor: he is the one who waits
 * for the answer of the provider, and the answer is what settles the payment.
 * The window is short all the same, because the provider charges for every
 * answer and a customer may come back to the page of the provider as often
 * as he likes.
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
  const orderRef = request.nextUrl.searchParams.get('orderRef')
  // The provider sends the id of the payment it made back to us. It is not
  // read: a query parameter is not a proof that the customer paid, and it may
  // not open the throttle of the provider.

  if (!orderRef) {
    return NextResponse.redirect(new URL('/account?error=missing_order', baseUrl).toString())
  }

  const session = await accountAuth()
  const accountId = session?.user?.accountId

  const row = await db.query.gatewayTransactions.findFirst({
    where: eq(gatewayTransactions.orderRef, orderRef),
  })
  if (!row) {
    // A visitor that cannot be identified learns nothing: the answer is the
    // same for an order that does not exist and for one that does.
    if (!accountId) {
      return NextResponse.redirect(neutralBillingUrl(baseUrl))
    }
    return NextResponse.redirect(
      new URL('/account?error=transaction_not_found', baseUrl).toString(),
    )
  }

  const transaction = row as GatewayTransactionRow

  // Another account's order gets the same answer as an unknown order reference.
  const isOwner = !!accountId && accountId === transaction.accountId
  if (accountId && !isOwner) {
    return NextResponse.redirect(
      new URL('/account?error=transaction_not_found', baseUrl).toString(),
    )
  }

  // The provider is asked about a payment that is not settled yet.
  //
  // The check is reserved before the provider is asked, so two visits at the
  // same moment ask the provider once: only the writer that wins the
  // reservation calls the provider. The owner of the order has a shorter
  // window than a visitor, because the owner is the one who waits for the
  // answer of the provider.
  let asked = false

  if (!(NO_RECHECK_GATEWAY_STATUSES as readonly string[]).includes(transaction.status)) {
    const connection = await envConnectionSource.getConnection(transaction.connectionId)

    // The account of the provider may not settle our money: an account that
    // declares no currency, or another one, writes its invoices in a currency
    // that is not ours. The payment waits for a person and is never a success.
    if (!connection || !connectionSettlesCurrency(connection, transaction.currency)) {
      await markNeedsReview(
        db,
        transaction,
        null,
        'The account of the payment provider is not in the currency of the order',
      )
    } else {
      const reserved = await reserveProviderCheck(
        transaction.id,
        isOwner ? OWNER_RECHECK_SECONDS : PROVIDER_RECHECK_SECONDS,
      )
      if (reserved) {
        try {
          const gateway = createGateway(connection, getGatewayFetchImpl())
          // The provider is asked by the id of the invoice when there is one, and
          // by our own order reference when the id was never written: the
          // reference is what the provider knows the invoice by.
          const reference = transaction.providerRef ?? transaction.orderRef
          const keyType = transaction.providerRef ? 'InvoiceId' : 'CustomerReference'
          const status = await gateway.fetchStatus(reference, keyType)
          asked = true
          await applyGatewayStatus(transaction, status)
        } catch (error) {
          // The status of the order is still shown; the webhook will finish the work.
          logError('api/billing/return', error)
        }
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

  // A visitor that cannot be identified learns nothing about the payment: the
  // status is not told and the order reference is not carried along.
  if (!isOwner) {
    return NextResponse.redirect(neutralBillingUrl(baseUrl))
  }

  const redirectUrl = await billingPageUrl(baseUrl, transaction, status, orderRef)
  return NextResponse.redirect(redirectUrl)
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
