import { and, eq, isNull, lt, or, sql } from 'drizzle-orm'
import { gatewayTransactions } from '@/lib/db/schema'

/**
 * The throttle of the check of a provider.
 *
 * The provider is asked about a payment at most once every few seconds, so a
 * page that is opened again and again does not spend the quota of the
 * provider. The reservation is taken with one conditional write, so two
 * requests at the same moment ask the provider once: only the writer that
 * wins the update calls the provider.
 *
 * The window is counted by the clock of the database, so every writer of the
 * row agrees on it.
 */

/** The window of the throttle, in seconds. */
export const PROVIDER_CHECK_SECONDS = 5

/**
 * The client that writes the row: the pool of the platform or a transaction.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbLike = any

/**
 * Reserves the check of the provider for a row of the platform.
 *
 * It answers true for the one writer that may ask the provider.
 */
export async function reserveProviderCheck(
  client: DbLike,
  id: string,
  seconds: number = PROVIDER_CHECK_SECONDS,
): Promise<boolean> {
  const reserved = await client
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
 * Reserves the check of the provider for a row of a company.
 *
 * The row of the company is named by its company as well, so a reservation of
 * one company can never open the throttle of another one.
 */
export async function reserveTenantProviderCheck(
  client: DbLike,
  tenantId: string,
  id: string,
  seconds: number = PROVIDER_CHECK_SECONDS,
): Promise<boolean> {
  const reserved = await client
    .update(gatewayTransactions)
    .set({ lastCheckedAt: sql`now()`, updatedAt: sql`now()` })
    .where(
      and(
        eq(gatewayTransactions.id, id),
        eq(gatewayTransactions.tenantId, tenantId),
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
