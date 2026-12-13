import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { accountAuth as auth } from '@/lib/auth/account-auth'
import { db } from '@/lib/db'
import { accounts, gatewayTransactions, pendingCompanies, subscriptions } from '@/lib/db/schema'
import { eq, sql } from 'drizzle-orm'
import { AMOUNT_INTEGER_DIGITS, getCurrentPlanPrice } from '@/lib/billing/plan'
import { toDbAmount, toMinor } from '@/lib/money'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'
import {
  paymentAlreadyReceivedBody,
  paymentInProgressBody,
  paymentReceivedNotAppliedBody,
} from '@/lib/billing/wallet-reservations'
import { guardPendingCheckout } from '@/lib/billing/pending-checkout-guard'
import {
  resolveGatewayAppUrl,
  resolvePlatformGatewayWithDiagnostics,
} from '@/lib/payments/gateways/config'
import { appendedEvents } from '@/lib/payments/gateways/events'
import { LOCALE_COOKIE, toAppLocale } from '@/i18n/config'
import { logError } from '@/lib/ai/error-logger'
import { validateBody } from '@/lib/validation/helpers'
import { billingCheckoutSchema } from '@/lib/validation/schemas/public'
import { isReservedSlug } from '@/lib/utils/reserved-slugs'

// POST /api/billing/checkout - start a card payment for the yearly plan.
//
// The price is never taken from the client: it comes from the plan table on the
// server, in the platform currency. The client only says what is paid for.

/** Our own reference for the order. It travels to the provider and comes back. */
function generateOrderRef(): string {
  return 'PP-' + Date.now().toString(36).toUpperCase() + '-' + crypto.randomUUID().slice(0, 8).toUpperCase()
}

/**
 * The language of the page of the provider.
 *
 * It follows the language of the app: the cookie of the browser, then the
 * language the account saved, and the language of the browser only as the last
 * fallback. This is the same order the app itself uses to pick its language.
 */
function gatewayLanguage(request: NextRequest, accountLanguage: string | null): 'EN' | 'AR' {
  const cookieLocale = toAppLocale(request.cookies.get(LOCALE_COOKIE)?.value)
  const accountLocale = toAppLocale(accountLanguage)
  const locale = cookieLocale ?? accountLocale
  if (locale === 'ar') return 'AR'
  if (locale === 'en') return 'EN'

  const header = request.headers.get('accept-language') ?? ''
  const first = header.split(',')[0] ?? ''
  return /^\s*ar\b/i.test(first) ? 'AR' : 'EN'
}

/**
 * Fails an order that cannot be paid.
 *
 * The reason and the invoice id are kept in the trail of the order: the money of
 * the customer may have been taken, and only a person can settle it.
 */
async function failCheckout(orderRef: string, reason: string, invoiceId?: string | null) {
  await db
    .update(gatewayTransactions)
    .set({
      status: 'failed',
      events: appendedEvents({
        at: new Date().toISOString(),
        eventCode: null,
        outcome: 'failed',
        reason,
        invoiceId: invoiceId ?? null,
      }),
      updatedAt: new Date(),
    })
    .where(eq(gatewayTransactions.orderRef, orderRef))
}

export async function POST(request: NextRequest) {
  try {
    const session = await auth()
    const accountId = session?.user?.accountId
    if (!accountId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsed = await validateBody(request, billingCheckoutSchema)
    if (!parsed.success) return parsed.response
    const { subscriptionId, pendingCompanyId } = parsed.data

    if (!!subscriptionId === !!pendingCompanyId) {
      return NextResponse.json(
        { error: 'Provide either subscriptionId or pendingCompanyId' },
        { status: 400 },
      )
    }

    // A connector is offered only when it is configured and visible.
    const resolution = await resolvePlatformGatewayWithDiagnostics()
    if (!resolution.ready) {
      // The reason never leaves the server: the answer is the same for every
      // reason, so a party cannot learn the state of the platform.
      if (resolution.reason === 'invalid_app_url') {
        logError(
          'api/billing/checkout',
          new Error('Invalid or missing NEXT_PUBLIC_APP_URL for billing checkout'),
        )
      }
      if (resolution.reason === 'no_primary') {
        logError(
          'api/billing/checkout',
          new Error('No primary payment connector was chosen for the platform'),
        )
      }
      if (resolution.reason === 'primary_hidden') {
        logError(
          'api/billing/checkout',
          new Error('The primary payment connector is hidden from the customers'),
        )
      }
      return NextResponse.json(
        {
          error: 'Card payment is not available yet. Pay by bank deposit.',
          code: 'CARD_PAYMENT_UNAVAILABLE',
        },
        { status: 503 },
      )
    }
    const { connection, gateway } = resolution.active

    // The provider writes every invoice in the base currency of the merchant
    // account. When that currency is not the currency of the plan, the money of
    // the customer is not the money of the plan, so no invoice is made at all.
    if (connection.baseCurrency !== PLATFORM_BILLING_CURRENCY) {
      logError(
        'api/billing/checkout',
        new Error(
          'The account of the payment provider is in ' +
            connection.baseCurrency +
            ', not in ' +
            PLATFORM_BILLING_CURRENCY,
        ),
      )
      return NextResponse.json(
        {
          error: 'Card payment is not available yet. Pay by bank deposit.',
          code: 'CARD_PAYMENT_UNAVAILABLE',
        },
        { status: 503 },
      )
    }

    const account = await db.query.accounts.findFirst({
      where: eq(accounts.id, accountId),
    })
    if (!account) {
      return NextResponse.json({ error: 'Account not found' }, { status: 404 })
    }

    if (subscriptionId) {
      const subscription = await db.query.subscriptions.findFirst({
        where: eq(subscriptions.id, subscriptionId),
        columns: { id: true, billingAccountId: true },
      })
      if (!subscription || subscription.billingAccountId !== accountId) {
        return NextResponse.json({ error: 'Subscription not found' }, { status: 404 })
      }
    } else {
      const pending = await db.query.pendingCompanies.findFirst({
        where: eq(pendingCompanies.id, pendingCompanyId!),
        columns: { accountId: true, status: true, slug: true },
      })
      if (!pending || pending.accountId !== accountId) {
        return NextResponse.json({ error: 'Pending company not found' }, { status: 404 })
      }
      if (pending.status !== 'pending_payment') {
        return NextResponse.json(
          { error: 'Pending company is not awaiting payment' },
          { status: 400 },
        )
      }
      // The business code of a company is the name of its folder in the
      // bucket, and a business code that is the name of a top-level folder of
      // the bucket is reserved: the company would list the folder of every
      // company when it deletes its own files. The payment is not started for
      // a company that cannot be created: the money of the customer would be
      // taken for a plan nobody gets.
      if (isReservedSlug(pending.slug)) {
        return NextResponse.json(
          { error: 'This business code is reserved', code: 'SLUG_RESERVED' },
          { status: 400 },
        )
      }
    }

    const planPrice = await getCurrentPlanPrice()
    if (planPrice.currency !== PLATFORM_BILLING_CURRENCY) {
      return NextResponse.json(
        {
          error:
            'Plan currency ' + planPrice.currency + ' does not match platform billing currency ' +
            PLATFORM_BILLING_CURRENCY,
        },
        { status: 500 },
      )
    }

    // The amount is written with the three decimals of the platform currency.
    const amount = toDbAmount(planPrice.amount, PLATFORM_BILLING_CURRENCY, AMOUNT_INTEGER_DIGITS)
    const amountMinor = toMinor(amount, PLATFORM_BILLING_CURRENCY)
    if (amountMinor <= BigInt(0)) {
      return NextResponse.json({ error: 'Cannot checkout for a free plan' }, { status: 400 })
    }

    const periodMonths = 12
    const orderRef = generateOrderRef()
    const parsedAppUrl = resolveGatewayAppUrl(
      process.env.NEXT_PUBLIC_APP_URL,
      connection.mode,
    )
    if (!parsedAppUrl) {
      logError(
        'api/billing/checkout',
        new Error('Invalid or missing NEXT_PUBLIC_APP_URL for billing checkout'),
      )
      return NextResponse.json(
        {
          error: 'Card payment is not available yet. Pay by bank deposit.',
          code: 'CARD_PAYMENT_UNAVAILABLE',
        },
        { status: 503 },
      )
    }
    const baseUrl = parsedAppUrl.origin + parsedAppUrl.pathname.replace(/\/+$/, '')
    const returnUrl =
      baseUrl + '/api/billing/return?orderRef=' + encodeURIComponent(orderRef)
    // A provider that notifies us (Tap) needs the address of the webhook in
    // the body of the payment.
    const webhookUrl = baseUrl + '/api/billing/webhook/' + connection.provider

    // The guard of the pending checkout decides whether the order may be
    // written. When an open checkout holds the customer, the provider is asked
    // about it outside of the transaction, and the order is written only when
    // the provider says that payment can no longer be made.
    //
    // The row is written before the provider is called, so a webhook that
    // arrives while the provider call is still running already finds its
    // order.
    const outcome = await guardPendingCheckout({
      accountId,
      target: {
        subscriptionId: subscriptionId ?? null,
        pendingCompanyId: pendingCompanyId ?? null,
      },
      newRow: {
        provider: connection.provider,
        ownerScope: connection.ownerScope,
        tenantId: connection.tenantId,
        connectionId: connection.id,
        accountId,
        subscriptionId: subscriptionId ?? null,
        pendingCompanyId: pendingCompanyId ?? null,
        orderRef,
        amount,
        currency: PLATFORM_BILLING_CURRENCY,
        periodMonths,
        status: 'pending',
      },
    })

    if (outcome.kind === 'in_progress') {
      return NextResponse.json(paymentInProgressBody(outcome.retryAfterSeconds), { status: 409 })
    }

    // The payment of an earlier order arrived and was applied: the customer
    // has paid, so a second checkout would take their money twice.
    if (outcome.kind === 'already_received') {
      return NextResponse.json(paymentAlreadyReceivedBody(), { status: 409 })
    }

    // The payment of an earlier order arrived but could not be applied: the
    // money is the customer's and a person has to settle it. A second checkout
    // would take their money twice for a plan they did not get.
    if (outcome.kind === 'payment_received_unapplied') {
      return NextResponse.json(paymentReceivedNotAppliedBody(), { status: 409 })
    }

    // The plan the customer pays for is gone: a bank deposit may have been
    // approved while the provider was asked.
    if (outcome.kind === 'target_gone') {
      return NextResponse.json({ error: outcome.error }, { status: outcome.status })
    }

    // The provider call runs outside the transaction: a network call must not
    // hold the account lock.
    let checkout
    try {
      checkout = await gateway.createCheckout({
        amountMinor,
        currency: PLATFORM_BILLING_CURRENCY,
        orderRef,
        customer: {
          name: account.fullName,
          email: account.email,
          phone: account.phone || undefined,
        },
        callbackUrl: returnUrl,
        errorUrl: returnUrl + '&status=cancelled',
        webhookUrl,
        language: gatewayLanguage(request, account.language),
      })
    } catch (error) {
      logError('api/billing/checkout', error)
      await failCheckout(orderRef, 'The payment provider could not be reached')
      return NextResponse.json(
        { error: 'The payment provider could not be reached' },
        { status: 502 },
      )
    }

    // The invoice has to be in the currency of the plan. When the provider
    // answers with another currency, the money of the customer is not the money
    // of the plan, so the order is failed and settled by a person.
    //
    // The answer of the provider does not always carry a currency. When it
    // carries none, the base currency of the account decides: the checkout is
    // only offered to an account whose base currency is the currency of the
    // plan, and the amount of the invoice is in that currency.
    if (checkout.currency && checkout.currency !== PLATFORM_BILLING_CURRENCY) {
      logError(
        'api/billing/checkout',
        new Error('The provider made the invoice in ' + checkout.currency),
      )
      await failCheckout(
        orderRef,
        'The invoice was made in ' + checkout.currency,
        checkout.providerRef,
      )
      return NextResponse.json(
        { error: 'The payment provider answered with another currency' },
        { status: 502 },
      )
    }

    try {
      await db
        .update(gatewayTransactions)
        .set({
          // The reference of the provider is written when the row carries
          // none: a reference that is already written is never replaced.
          providerRef: sql`coalesce(${gatewayTransactions.providerRef}, ${checkout.providerRef ?? null})`,
          // The session of the payment is the reference of the payment as a
          // whole: it is what the provider can be asked about before any
          // attempt exists.
          providerSessionId: sql`coalesce(${gatewayTransactions.providerSessionId}, ${checkout.providerSessionId ?? null})`,
          updatedAt: new Date(),
        })
        .where(eq(gatewayTransactions.orderRef, orderRef))
    } catch (error) {
      // The invoice exists, but our row does not know its id: the money of the
      // customer may arrive for an order nobody can find. The order is failed
      // and the invoice id is kept in its trail, so the payment can be settled
      // by a person.
      logError('api/billing/checkout', error)
      await failCheckout(
        orderRef,
        'The provider reference could not be saved',
        checkout.providerRef,
      )
      return NextResponse.json(
        { error: 'The payment order could not be recorded' },
        { status: 502 },
      )
    }

    return NextResponse.json({ redirectUrl: checkout.redirectUrl, orderRef })
  } catch (error) {
    logError('api/billing/checkout', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
