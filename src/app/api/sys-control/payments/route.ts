import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { paymentDeposits, pendingCompanies } from '@/lib/db/schema'
import { eq, desc, inArray } from 'drizzle-orm'
import { validateAdminSession } from '@/lib/admin'
import { logError } from '@/lib/ai/error-logger'
import { getCurrentPlanPrice } from '@/lib/billing/plan'
import { describeDepositExpectation } from '@/lib/billing/deposit-expectation'

export async function GET(request: NextRequest) {
  try {
    const session = await validateAdminSession()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const status = searchParams.get('status') || 'pending'

    const whereClause = status !== 'all'
      ? eq(paymentDeposits.status, status as 'pending' | 'approved' | 'rejected')
      : undefined

    const payments = await db.query.paymentDeposits.findMany({
      where: whereClause,
      with: {
        account: { columns: { id: true, email: true, fullName: true } },
        subscription: {
          with: {
            tenant: true,
          },
        },
      },
      orderBy: [desc(paymentDeposits.createdAt)],
    })

    // The name of a pending company is not a relation of the deposit, so the names are
    // read once for the deposits that point at one.
    const pendingCompanyIds = payments
      .map((payment) => payment.pendingCompanyId)
      .filter((id): id is string => Boolean(id))
    const pendingCompanyNames = new Map<string, string>()
    if (pendingCompanyIds.length > 0) {
      const pendingRows = await db.query.pendingCompanies.findMany({
        where: inArray(pendingCompanies.id, pendingCompanyIds),
        columns: { id: true, name: true },
      })
      for (const row of pendingRows) {
        pendingCompanyNames.set(row.id, row.name)
      }
    }

    // One yearly plan: a non-wallet deposit is expected to carry the yearly price that was
    // in effect when it was submitted, and the price of today is reported next to it.
    const planPrice = await getCurrentPlanPrice()

    const rows = await Promise.all(payments.map(async (payment) => {
      const expectation = await describeDepositExpectation({
        amount: payment.amount,
        currency: payment.currency,
        isWalletDeposit: payment.isWalletDeposit,
        createdAt: payment.createdAt,
        planPrice,
        pendingCompanyName: payment.pendingCompanyId
          ? pendingCompanyNames.get(payment.pendingCompanyId) ?? null
          : null,
        // The deposit carries the price it was accepted for; only a legacy row falls back
        // to the price history of its creation time.
        storedExpectedAmount: payment.expectedAmount,
        storedAmountMatched: payment.amountMatched,
      })

      return {
        ...payment,
        expectedAmount: expectation.expectedAmount,
        amountMatches: expectation.amountMatches,
        planLabel: expectation.planLabel,
        currentPrice: expectation.currentPrice,
      }
    }))

    return NextResponse.json(rows)
  } catch (error) {
    logError('api/sys-control/payments', error)
    return NextResponse.json({ error: 'Failed to fetch payments' }, { status: 500 })
  }
}
