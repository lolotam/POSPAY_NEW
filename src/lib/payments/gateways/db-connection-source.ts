import { eq, sql } from 'drizzle-orm'
import { withoutTenant } from '@/lib/db'
import type { TenantDb } from '@/lib/db/tenant-context'
import { paymentConnections } from '@/lib/db/schema'
import { decryptSecret, paymentConnectionAad } from '@/lib/crypto/secret-box'
import { tapKeyMatchesMode, type ConnectionSource } from './connections'
import {
  parseTenantConnectionId,
  tenantConnectionId,
  tenantWebhookUrl,
} from './tenant-connections'
import type { GatewayConnection, GatewayCredentials, GatewayMode } from './types'

/**
 * The source of the connections of the companies.
 *
 * A connection of a company lives in the table `payment_connections`: the
 * credentials of the provider are encrypted at rest and are read here, with
 * the privileged client, only when a call to the provider or a signature of a
 * webhook needs them.
 *
 * The invariant of the privileged read (the important one):
 *
 *   The privileged login (DATABASE_PRIVILEGED_URL) has to be a superuser or
 *   to have BYPASSRLS.
 *
 * The table is under FORCE row level security, so a login that is neither
 * reads no rows at all: the row of a company would look like a connection that
 * does not exist, and a webhook of that company would be refused as the
 * signature of an unknown connection. That is why the read checks the
 * privilege of the login first and throws when it is missing: a connection
 * that cannot be read is a loud failure, never a silent "no connection".
 */

/** The privilege of the login the privileged read runs on. */
const PRIVILEGED_BYPASS_CHECK = sql`SELECT rolsuper OR rolbypassrls AS privileged
  FROM pg_catalog.pg_roles WHERE rolname = current_user`

/** The client the privileged read runs on. */
type PrivilegedDb = Pick<TenantDb, 'select' | 'execute'>

/**
 * Refuses to read when the login cannot leave the row level security.
 *
 * The check runs on the very connection the read runs on, so a deployment
 * that lost its privileged login fails with a sentence that says what to do,
 * and never with an empty answer.
 */
export async function assertPrivilegedBypass(db: PrivilegedDb): Promise<void> {
  const result = await db.execute(PRIVILEGED_BYPASS_CHECK)
  const row = result.rows[0] as { privileged?: boolean } | undefined
  if (!row || row.privileged !== true) {
    throw new Error(
      'The privileged database login has to be a superuser or to have BYPASSRLS: ' +
        'without it the payment connections of the companies are invisible, because ' +
        'the table is under forced row level security.',
    )
  }
}

/** The credentials of a mode, as they are stored in the blob. */
interface StoredCredentials {
  apiKey?: string
  webhookSecret?: string
  merchantId?: string
}

/**
 * Reads the credentials of a mode out of its blob.
 *
 * The blob holds the whole set of the mode as JSON. A blob that is not JSON,
 * or that carries no API key, is a blob that is not usable: the connection
 * then reads as a connection without a key.
 */
function readStoredCredentials(plaintext: string): StoredCredentials {
  let parsed: unknown
  try {
    parsed = JSON.parse(plaintext)
  } catch {
    return {}
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}

  const record = parsed as Record<string, unknown>
  const apiKey = typeof record.apiKey === 'string' ? record.apiKey : ''
  const webhookSecret = typeof record.webhookSecret === 'string' ? record.webhookSecret : ''
  const merchantId = typeof record.merchantId === 'string' ? record.merchantId : undefined

  return {
    apiKey,
    webhookSecret,
    ...(merchantId ? { merchantId } : {}),
  }
}

/**
 * The connection of a company, for one mode, out of its row.
 *
 * It is null when the mode of the row carries no secret: a connection that
 * was never set up is not a connection, and the caller has to hear so without
 * an error.
 */
function connectionFromRow(
  row: typeof paymentConnections.$inferSelect,
  mode: GatewayMode,
): GatewayConnection | null {
  const blob = mode === 'sandbox' ? row.sandboxSecretEnc : row.liveSecretEnc
  if (!blob) return null

  const aad = paymentConnectionAad({
    tenantId: row.tenantId,
    connectionId: row.id,
    provider: row.provider,
    mode,
  })
  const stored = readStoredCredentials(decryptSecret(blob, aad))
  if (!stored.apiKey) return null

  const credentials: GatewayCredentials = {
    apiKey: stored.apiKey,
    webhookSecret: stored.webhookSecret ?? '',
    ...(stored.merchantId ? { merchantId: stored.merchantId } : {}),
  }

  // The key of Tap names the environment of the merchant: a key of the
  // sandbox in a live connection is a key of another merchant, so the
  // connection refuses it.
  if (row.provider === 'tap' && !tapKeyMatchesMode(credentials.apiKey, mode)) {
    return null
  }

  // MyFatoorah and UPayments sign their notifications with a secret of their
  // own: a connection without that secret can never verify a webhook, so it
  // is not a connection at all. Tap signs its webhooks with the key of the
  // account, and the key is there.
  if (row.provider !== 'tap' && !credentials.webhookSecret) return null

  // UPayments signs its notifications with the secret key of the account and
  // the signature covers the url of the webhook: a connection whose url
  // cannot be built can never verify anything.
  if (row.provider === 'upayments' && tenantWebhookUrl('upayments', row.id, mode) === '') {
    return null
  }

  return {
    id: tenantConnectionId(row.id, mode),
    ownerScope: 'tenant',
    tenantId: row.tenantId,
    provider: row.provider,
    mode,
    baseCurrency: row.baseCurrency,
    credentials,
    webhookUrl: tenantWebhookUrl(row.provider, row.id, mode),
  }
}

/**
 * Reads the connection of a company of one mode.
 *
 * The row is read through the privileged client (withoutTenant), never through
 * the raw `db`: the raw client is the privileged pool without the tenant
 * context, and the privileged read has to run on the privileged login with
 * its privilege checked.
 */
export async function loadTenantConnection(
  connectionId: string,
  mode: GatewayMode,
): Promise<GatewayConnection | null> {
  return withoutTenant(async (db) => {
    await assertPrivilegedBypass(db)

    const [row] = await db
      .select()
      .from(paymentConnections)
      .where(eq(paymentConnections.id, connectionId))
      .limit(1)

    if (!row) return null
    return connectionFromRow(row, mode)
  })
}

/**
 * The source of the connections of the companies.
 *
 * It resolves the id of a connection of a company, reads its row and decrypts
 * the secrets of the mode the id names. It keeps no plaintext: every call
 * reads the row again and decrypts again, so a secret lives in the memory of
 * the process only for the length of the call that needed it.
 */
export const dbConnectionSource: ConnectionSource = {
  async getConnection(connectionId: string): Promise<GatewayConnection | null> {
    const parsed = parseTenantConnectionId(connectionId)
    if (!parsed) return null
    return loadTenantConnection(parsed.connectionId, parsed.mode)
  },

  async getPlatformConnection(): Promise<GatewayConnection | null> {
    // A company pays with its own account: a webhook of a company is never
    // verified with the secrets of the platform.
    return null
  },
}

/**
 * Reads the row of a connection of a company, with the privileged client.
 *
 * The table of the connections is under forced row level security, so the row
 * of a company is invisible to a plain login. The privilege of the login is
 * checked before the read, and a login without it fails loudly instead of
 * answering that the connection does not exist.
 */
export async function loadTenantConnectionRow(
  connectionId: string,
): Promise<typeof paymentConnections.$inferSelect | null> {
  return withoutTenant(async (db) => {
    await assertPrivilegedBypass(db)

    const [row] = await db
      .select()
      .from(paymentConnections)
      .where(eq(paymentConnections.id, connectionId))
      .limit(1)

    return row ?? null
  })
}
