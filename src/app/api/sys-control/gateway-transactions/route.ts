import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import {
  accounts,
  gatewayTransactions,
  pendingCompanies,
  subscriptions,
  tenants,
} from '@/lib/db/schema'
import { and, desc, eq, isNull, or, sql } from 'drizzle-orm'
import { validateAdminSession } from '@/lib/admin'
import { logError } from '@/lib/ai/error-logger'

/**
 * The card payments of the platform, for the super admin.
 *
 * The route reads the rows of the platform only: a row of a company is the
 * money of that company and is never shown here. The answer carries the
 * columns the screen shows and nothing else: the trail of the events of the
 * provider stays in the database, and no secret of a connection is ever read.
 */

/** The rows of one page. */
const DEFAULT_PAGE_SIZE = 25

/** The most rows one page may carry. */
const MAX_PAGE_SIZE = 100

/** The statuses of the table of the gateway, as the filter knows them. */
const GATEWAY_STATUSES = [
  'pending',
  'success',
  'failed',
  'cancelled',
  'duplicate',
  'refunded',
  'charged_back',
  'needs_review',
] as const

/** The providers of the table of the gateway, as the filter knows them. */
const GATEWAY_PROVIDERS = ['myfatoorah', 'tap', 'upayments'] as const

export async function GET(request: NextRequest) {
  try {
    const session = await validateAdminSession()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const status = searchParams.get('status') ?? 'all'
    const provider = searchParams.get('provider') ?? 'all'
    const reviewOnly = searchParams.get('review') === 'true'
    const page = readNumber(searchParams.get('page'), 1, 1, 1_000_000)
    const pageSize = readNumber(
      searchParams.get('pageSize'),
      DEFAULT_PAGE_SIZE,
      1,
      MAX_PAGE_SIZE,
    )

    const conditions = [
      // The rows of the platform only: a row of a company names a tenant.
      eq(gatewayTransactions.ownerScope, 'platform'),
      isNull(gatewayTransactions.tenantId),
    ]

    if (status !== 'all' && (GATEWAY_STATUSES as readonly string[]).includes(status)) {
      conditions.push(
        eq(gatewayTransactions.status, status as (typeof GATEWAY_STATUSES)[number]),
      )
    }
    if (provider !== 'all' && (GATEWAY_PROVIDERS as readonly string[]).includes(provider)) {
      conditions.push(
        eq(gatewayTransactions.provider, provider as (typeof GATEWAY_PROVIDERS)[number]),
      )
    }
    if (reviewOnly) {
      // A row that waits for a person: it was flagged by the provider, its
      // activation is blocked, or it was never applied.
      conditions.push(
        or(
          eq(gatewayTransactions.reviewRequired, true),
          eq(gatewayTransactions.activationBlocked, true),
          eq(gatewayTransactions.status, 'needs_review'),
        )!,
      )
    }

    const where = and(...conditions)

    const rows = await db
      .select({
        id: gatewayTransactions.id,
        provider: gatewayTransactions.provider,
        status: gatewayTransactions.status,
        orderRef: gatewayTransactions.orderRef,
        providerRef: gatewayTransactions.providerRef,
        amount: gatewayTransactions.amount,
        currency: gatewayTransactions.currency,
        createdAt: gatewayTransactions.createdAt,
        succeededAt: gatewayTransactions.succeededAt,
        reviewRequired: gatewayTransactions.reviewRequired,
        reviewReason: gatewayTransactions.reviewReason,
        reviewFlaggedAt: gatewayTransactions.reviewFlaggedAt,
        activationBlocked: gatewayTransactions.activationBlocked,
        activationBlockedReason: gatewayTransactions.activationBlockedReason,
        activationBlockedAt: gatewayTransactions.activationBlockedAt,
        accountId: gatewayTransactions.accountId,
        accountName: accounts.fullName,
        accountEmail: accounts.email,
        subscriptionId: gatewayTransactions.subscriptionId,
        tenantName: tenants.name,
        tenantSlug: tenants.slug,
        pendingCompanyId: gatewayTransactions.pendingCompanyId,
        pendingCompanyName: pendingCompanies.name,
      })
      .from(gatewayTransactions)
      .leftJoin(accounts, eq(accounts.id, gatewayTransactions.accountId))
      .leftJoin(subscriptions, eq(subscriptions.id, gatewayTransactions.subscriptionId))
      .leftJoin(tenants, eq(tenants.id, subscriptions.tenantId))
      .leftJoin(
        pendingCompanies,
        eq(pendingCompanies.id, gatewayTransactions.pendingCompanyId),
      )
      .where(where)
      // The order of the pages is stable: two rows of the same moment keep
      // their order from one page to the next.
      .orderBy(desc(gatewayTransactions.createdAt), desc(gatewayTransactions.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize)

    const [count] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(gatewayTransactions)
      .where(where)

    return NextResponse.json({
      rows,
      page,
      pageSize,
      total: count?.total ?? 0,
    })
  } catch (error) {
    logError('api/sys-control/gateway-transactions', error)
    return NextResponse.json({ error: 'Failed to fetch gateway transactions' }, { status: 500 })
  }
}

/**
 * A number of the query, or the fallback when it is not one.
 *
 * A number that is not a number is never a page of the screen: the fallback
 * keeps the route from answering with a page of a million rows.
 */
function readNumber(raw: string | null, fallback: number, min: number, max: number): number {
  if (raw === null || raw.trim() === '') return fallback
  const value = Number(raw)
  if (!Number.isFinite(value)) return fallback
  const rounded = Math.trunc(value)
  if (rounded < min) return min
  if (rounded > max) return max
  return rounded
}
