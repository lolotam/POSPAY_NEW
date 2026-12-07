import { isNotNull, or, sql } from 'drizzle-orm'
import { withoutTenant } from '@/lib/db'
import { paymentConnections } from '@/lib/db/schema'
import { assertPrivilegedBypass } from '../gateways/db-connection-source'
import { GATEWAY_PROVIDERS, type GatewayProvider } from '../gateways/types'

/**
 * How many companies have a connection of a provider.
 *
 * The count is read with the privileged client, because the super admin asks
 * about every company and no tenant context is set. It counts the rows of the
 * companies that have at least one mode with a secret, and it never decrypts
 * anything: the answer is a number, and a number carries no secret.
 */
export async function countConnectedTenantsByProvider(): Promise<
  Record<GatewayProvider, number>
> {
  const counts = await withoutTenant(async (db) => {
    // The count is read with the privileged client: the login has to be a
    // superuser or to have BYPASSRLS, or the table is invisible to it and
    // the answer would be a count of zero companies.
    await assertPrivilegedBypass(db)

    const rows = await db
      .select({
        provider: paymentConnections.provider,
        tenants: sql<number>`count(distinct ${paymentConnections.tenantId})::int`,
      })
      .from(paymentConnections)
      .where(
        or(
          isNotNull(paymentConnections.sandboxSecretEnc),
          isNotNull(paymentConnections.liveSecretEnc),
        ),
      )
      .groupBy(paymentConnections.provider)

    return rows
  })

  const result = {} as Record<GatewayProvider, number>
  for (const provider of GATEWAY_PROVIDERS) {
    result[provider] = 0
  }
  for (const row of counts) {
    if (row.provider in result) {
      result[row.provider] = Number(row.tenants) || 0
    }
  }
  return result
}
