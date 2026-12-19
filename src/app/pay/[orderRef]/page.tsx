import { cookies, headers } from 'next/headers'
import { and, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { gatewayTransactions, tenants } from '@/lib/db/schema'
import { LOCALE_COOKIE, resolveLocale } from '@/i18n/config'
import { loadMessages } from '@/i18n/messages'
import { formatMoney } from '@/lib/money'
import { exceedsPublicReadLimit } from '@/lib/auth/public-read-limit'
import type { RateLimitConfig } from '@/lib/auth/rate-limit'

/**
 * GET /pay/[orderRef] - where the customer comes back after paying.
 *
 * The page is read-only: it never asks the provider, it never writes a row,
 * and it never shows anything about the sale or the customer of the company.
 * It shows the name of the company, the amount and a neutral state, and
 * nothing else.
 *
 * An unknown reference gets the same neutral answer as a payment that did
 * not go through: a visitor learns nothing about the payments of a company.
 *
 * The state of the page is the state of the row of the link: a row that
 * waits for a person (the money was taken and the payment of the sale was
 * not written yet) is a payment that is being processed, and never a payment
 * that was not completed.
 */

export const dynamic = 'force-dynamic'

type PublicPaymentState = 'received' | 'processing' | 'not_completed'

interface PublicPayment {
  companyName: string | null
  amount: string | null
  currency: string | null
  state: PublicPaymentState
}

/** The attempts of one address in a minute. */
const PUBLIC_PAYMENT_RATE_LIMIT: RateLimitConfig = {
  maxAttempts: 60,
  windowMs: 60_000,
  category: 'public-payment',
}

async function readPublicPayment(orderRef: string): Promise<PublicPayment> {
  const [row] = await db
    .select({
      amount: gatewayTransactions.amount,
      currency: gatewayTransactions.currency,
      status: gatewayTransactions.status,
      depositId: gatewayTransactions.depositId,
      depositExpiresAt: gatewayTransactions.depositExpiresAt,
      reviewRequired: gatewayTransactions.reviewRequired,
      companyName: tenants.name,
    })
    .from(gatewayTransactions)
    .innerJoin(tenants, eq(gatewayTransactions.tenantId, tenants.id))
    .where(
      and(
        eq(gatewayTransactions.orderRef, orderRef),
        eq(gatewayTransactions.ownerScope, 'tenant'),
      ),
    )
    .limit(1)

  if (!row) {
    return { companyName: null, amount: null, currency: null, state: 'not_completed' }
  }

  // The money of the customer was taken and the payment of the sale is not
  // written yet: the payment is being processed, whatever the row is
  // waiting for. Only a payment that failed or a link that was closed is a
  // payment that was not completed.
  const state: PublicPaymentState =
    row.status === 'success'
      ? 'received'
      : (row.depositId && row.reviewRequired) || (row.status === 'pending' &&
          (!row.depositExpiresAt || row.depositExpiresAt.getTime() > Date.now())) ||
          row.status === 'needs_review' ||
          row.status === 'duplicate'
        ? 'processing'
        : 'not_completed'

  return {
    companyName: row.companyName,
    amount: row.amount,
    currency: row.currency,
    state,
  }
}

export default async function PublicPaymentPage({
  params,
}: {
  params: Promise<{ orderRef: string }>
}) {
  const { orderRef } = await params
  const cookieStore = await cookies()
  const locale = resolveLocale(cookieStore.get(LOCALE_COOKIE)?.value, null)
  const messages = await loadMessages(locale)
  const text = messages.common.publicPayment
  const direction = locale === 'ar' ? 'rtl' : 'ltr'

  // The page is public: the attempts of one address are counted, so a
  // visitor cannot read the payments of the companies of the platform one by
  // one. A page that is refused reads nothing at all.
  const headerList = await headers()
  const limited = await exceedsPublicReadLimit(
    {
      headers: { get: (name: string) => headerList.get(name) },
      nextUrl: { pathname: '/pay/' + orderRef },
    },
    PUBLIC_PAYMENT_RATE_LIMIT,
  )

  const payment = limited ? null : await readPublicPayment(orderRef)

  return (
    <main
      dir={direction}
      lang={locale}
      className="flex min-h-dvh items-center justify-center bg-pp-surface-2 p-4"
    >
      <section className="w-full max-w-md rounded-[var(--pp-radius-lg)] border border-pp-border bg-pp-surface p-6 text-center shadow-sm">
        <h1 className="text-pp-lg font-semibold text-pp-fg">{text.title}</h1>

        {limited ? (
          <p
            role="status"
            className="mt-6 rounded-[var(--pp-radius-md)] border border-pp-border bg-pp-surface-2 px-4 py-3 text-pp-sm text-pp-fg-soft"
          >
            {text.tooManyRequests}
          </p>
        ) : (
          <>
            {payment && payment.companyName ? (
              <p className="mt-2 text-pp-sm text-pp-fg-muted">{payment.companyName}</p>
            ) : null}

            {payment && payment.amount && payment.currency ? (
              <p className="mt-4 text-pp-2xl font-bold text-pp-fg">
                {formatMoney(payment.amount, payment.currency)}
              </p>
            ) : null}

            <p
              role="status"
              className="mt-6 rounded-[var(--pp-radius-md)] border border-pp-border bg-pp-surface-2 px-4 py-3 text-pp-sm text-pp-fg-soft"
            >
              {payment && payment.state === 'received'
                ? text.received
                : payment && payment.state === 'processing'
                  ? text.processing
                  : text.notCompleted}
            </p>
          </>
        )}
      </section>
    </main>
  )
}
