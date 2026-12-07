import { gatewayAppBaseUrl } from './app-url'
import type { GatewayMode, GatewayProvider } from './types'

/**
 * The id of a connection of a company.
 *
 * The id of a platform connection is `platform:<provider>:<mode>`; the id of a
 * company connection is `tenant:<connectionId>:<mode>`, where the connectionId
 * is the uuid of the row of the company. The mode is part of the id for the
 * same reason it is part of the id of the platform: a sandbox payment and a
 * live payment of the same invoice number are two different payments.
 *
 * The id travels on the row of the transaction (`gateway_transactions.
 * connection_id`, 100 characters at most), so the whole id has to stay
 * inside that length: `tenant:` (7) + the uuid (36) + `:` (1) + the mode
 * (4 or 7) is 48 or 51 characters.
 */

/** The prefix of the id of a connection of a company. */
export const TENANT_CONNECTION_ID_PREFIX = 'tenant:'

/** The length of the whole id of a connection of a company. */
export const TENANT_CONNECTION_ID_MAX_LENGTH = 100

/** The shape of a uuid, so a text that names no row is refused. */
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Whether a text is a uuid. */
export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value)
}

/**
 * The id of the connection of a company, for one mode.
 */
export function tenantConnectionId(connectionId: string, mode: GatewayMode): string {
  return TENANT_CONNECTION_ID_PREFIX + connectionId + ':' + mode
}

/** The parts of the id of a connection of a company. */
export interface TenantConnectionId {
  /** The uuid of the row of the company. */
  connectionId: string
  /** The mode the connection talks to. */
  mode: GatewayMode
}

/**
 * Reads the id of a connection of a company, or null when it names none.
 *
 * The id has to name exactly one row and one mode: `tenant:a:b:live` names
 * two parts and no uuid, and `tenant:<uuid>` names no mode at all. Both are
 * refused, so an id that a party chose never reaches a row.
 */
export function parseTenantConnectionId(connectionId: string): TenantConnectionId | null {
  const text = (connectionId ?? '').trim()
  if (!text.startsWith(TENANT_CONNECTION_ID_PREFIX)) return null

  const parts = text.split(':')
  if (parts.length !== 3) return null

  const id = parts[1]
  if (!isUuid(id)) return null

  const mode = parts[2]
  if (mode !== 'sandbox' && mode !== 'live') return null

  return { connectionId: id, mode }
}

/**
 * Where the provider sends the webhook of a connection of a company.
 *
 * The url is built from the address of the application and never from the host
 * of a request: the signature of a notification of UPayments covers this url,
 * so a url a party chose must never be signed.
 *
 * The last part of the url is the uuid of the row of the company, and nothing
 * else: the provider signs the url we gave it, so the url of the sandbox and
 * the url of the live environment have to be one and the same url for one
 * row. The id of the connection (with its mode) is the id of the transaction
 * of the payment, not the address of a webhook.
 *
 * It is empty when the id is not the uuid of a row, or when the address of the
 * application is not a usable one: the connector then refuses the connection
 * instead of sending the provider to a page that does not exist.
 */
export function tenantWebhookUrl(
  provider: GatewayProvider,
  connectionId: string,
  mode: GatewayMode,
): string {
  if (!isUuid(connectionId)) return ''
  const base = gatewayAppBaseUrl(process.env.NEXT_PUBLIC_APP_URL, mode)
  if (base === '') return ''
  return base + '/api/payments/webhook/' + provider + '/' + connectionId
}
