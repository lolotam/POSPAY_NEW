import { NextRequest, NextResponse } from 'next/server'
import { accountAuth } from '@/lib/auth/account-auth'
import { db } from '@/lib/db'
import { gatewayTransactions, subscriptions } from '@/lib/db/schema'
import { and, eq, isNull, lt, or } from 'drizzle-orm'
import { envConnectionSource } from '@/lib/payments/gateways/connections'
import { createGateway } from '@/lib/payments/gateways/index'
import { getGatewayFetchImpl } from '@/lib/payments/gateways/config'
import {
  applyGatewayStatus,
  isTerminalGatewayStatus,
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
// - a payment is asked about at most once every thirty seconds;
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

export async function GET(request: NextRequest) {
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'
  const orderRef = request.nextUrl.searchParams.get('orderRef')

  if (!orderRef) {
    return NextResponse.redirect(new URL('/account?error=missing_order', baseUrl).toString())
  }

  const row = await db.query.gatewayTransactions.findFirst({
    where: eq(gatewayTransactions.orderRef, orderRef),
  })
  if (!row) {
    return NextResponse.redirect(
      new URL('/account?error=transaction_not_found', baseUrl).toString(),
    )
  }

  // Another account's order gets the same answer as an unknown order reference.
  const session = await accountAuth()
  const accountId = session?.user?.accountId
  const isOwner = !!accountId && accountId === row.accountId
  if (accountId && !isOwner) {
    return NextResponse.redirect(
      new URL('/account?error=transaction_not_found', baseUrl).toString(),
    )
  }

  const transaction = row as GatewayTransactionRow

  // The provider is only asked about a payment that is not settled yet, and at
  // most once every thirty seconds.
  if (
    !isTerminalGatewayStatus(transaction.status) &&
    (await claimProviderCheck(transaction.id))
  ) {
    try {
      const connection = await envConnectionSource.getConnection(transaction.connectionId)
      if (connection) {
        const gateway = createGateway(connection, getGatewayFetchImpl())
        // The provider is asked by the id of the invoice when there is one, and
        // by our own order reference when the id was never written: the
        // reference is what the provider knows the invoice by.
        const reference = transaction.providerRef ?? transaction.orderRef
        const keyType = transaction.providerRef ? 'InvoiceId' : 'CustomerReference'
        const status = await gateway.fetchStatus(reference, keyType)
        await applyGatewayStatus(transaction, status)
      }
    } catch (error) {
      // The status of the order is still shown; the webhook will finish the work.
      logError('api/billing/return', error)
    }
  }

  const current = await db.query.gatewayTransactions.findFirst({
    where: eq(gatewayTransactions.id, transaction.id),
  })

  const status = current?.status ?? transaction.status

  // A visitor that cannot be identified learns nothing about the payment: the
  // status is not told and the order reference is not carried along.
  if (!isOwner) {
    const neutral = new URL('/account/billing', baseUrl)
    neutral.searchParams.set('payment', 'processing')
    return NextResponse.redirect(neutral.toString())
  }

  const redirectUrl = await billingPageUrl(baseUrl, transaction, status, orderRef)
  return NextResponse.redirect(redirectUrl)
}

/**
 * Whether the provider may be asked about this payment now.
 *
 * The claim is taken with a conditional write, so two visits at the same moment
 * ask the provider once.
 */
async function claimProviderCheck(rowId: string): Promise<boolean> {
  const threshold = new Date(Date.now() - PROVIDER_RECHECK_SECONDS * 1000)
  const claimed = await db
    .update(gatewayTransactions)
    .set({ lastCheckedAt: new Date(), updatedAt: new Date() })
    .where(
      and(
        eq(gatewayTransactions.id, rowId),
        or(
          isNull(gatewayTransactions.lastCheckedAt),
          lt(gatewayTransactions.lastCheckedAt, threshold),
        ),
      ),
    )
    .returning({ id: gatewayTransactions.id })

  return claimed.length > 0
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
