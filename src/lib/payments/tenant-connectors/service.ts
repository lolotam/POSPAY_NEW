import { and, eq } from 'drizzle-orm'
import { paymentConnections, tenants } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import {
  decryptSecret,
  encryptSecret,
  paymentConnectionAad,
  SecretBoxError,
} from '@/lib/crypto/secret-box'
import { logActivityTx } from '@/lib/utils/activity-log'
import { tapKeyMatchesMode } from '../gateways/connections'
import type { ConnectionTestOutcome } from '../gateways/test-connection'
import { GATEWAY_PROVIDERS, type GatewayMode, type GatewayProvider } from '../gateways/types'
import { TenantConnectorError } from './errors'

/**
 * The payment connectors of a company.
 *
 * The row of a connection holds the encrypted credentials of the sandbox and
 * of the live mode, the mode the company runs with, and the result of the
 * last read-only test. The secrets are read here, in the same transaction that
 * writes them, and they never leave the server: a response of these routes
 * says "set" and the last four characters of the key, never the key.
 */

/** The client that reads and writes the rows of the company. */
export type ConnectorDb = Pick<TenantDb, 'select' | 'insert' | 'update' | 'execute'>

/** What is known about the credentials of one mode. */
export interface ConnectorModeState {
  /** Whether the mode carries a secret. */
  configured: boolean
  /** The last four characters of the key, when it is long enough to show them. */
  last4: string | null
}

/** What the screen may show about one connection. */
export interface ConnectorSummary {
  id: string
  provider: GatewayProvider
  mode: GatewayMode
  label: string | null
  baseCurrency: string
  createdAt: Date
  sandbox: ConnectorModeState
  live: ConnectorModeState
  lastTestedAt: Date | null
  lastTestOk: boolean | null
  lastTestMode: GatewayMode | null
}

/** The credentials of one mode, as they are stored. */
export interface StoredCredentials {
  apiKey: string
  webhookSecret: string
  merchantId: string
}

/** The credentials a company sends. A field that is not there keeps its value. */
export interface CredentialInput {
  apiKey?: string
  webhookSecret?: string
  merchantId?: string
}

/**
 * The last four characters of a key, or null.
 *
 * A key shorter than twelve characters is not shown at all: its last four
 * characters would be most of the secret itself.
 */
export function last4OfApiKey(apiKey: string): string | null {
  const value = (apiKey ?? '').trim()
  if (value.length < 12) return null
  return value.slice(-4)
}

/** The AAD of the blob of a mode of a row. */
function aadOf(row: { id: string; tenantId: string; provider: string }, mode: GatewayMode): string {
  return paymentConnectionAad({
    tenantId: row.tenantId,
    connectionId: row.id,
    provider: row.provider,
    mode,
  })
}

/**
 * The blob of a mode.
 *
 * It is read from outside the service too: the route of the test keeps the
 * blob it tested, so it can tell whether the credentials are still the ones
 * the provider answered about.
 */
export function blobOf(
  row: typeof paymentConnections.$inferSelect,
  mode: GatewayMode,
): string | null {
  return mode === 'sandbox' ? row.sandboxSecretEnc : row.liveSecretEnc
}

/**
 * Reads the credentials of a mode out of its blob.
 *
 * A blob that is not readable is a failure and not an empty set: the company
 * has to enter its credentials again, and the screen has to say so.
 */
export function readCredentials(
  row: typeof paymentConnections.$inferSelect,
  mode: GatewayMode,
): StoredCredentials | null {
  const blob = blobOf(row, mode)
  if (!blob) return null

  const plaintext = decryptSecret(blob, aadOf(row, mode))
  let parsed: unknown
  try {
    parsed = JSON.parse(plaintext)
  } catch {
    throw new TenantConnectorError(
      'SECRETS_UNREADABLE',
      'The stored credentials cannot be read. Please enter them again.',
      409,
    )
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new TenantConnectorError(
      'SECRETS_UNREADABLE',
      'The stored credentials cannot be read. Please enter them again.',
      409,
    )
  }

  const record = parsed as Record<string, unknown>
  return {
    apiKey: typeof record.apiKey === 'string' ? record.apiKey : '',
    webhookSecret: typeof record.webhookSecret === 'string' ? record.webhookSecret : '',
    merchantId: typeof record.merchantId === 'string' ? record.merchantId : '',
  }
}

/**
 * The credentials that are there, and whether they could be read.
 *
 * A key that is missing or that is not 32 bytes is a failure of the server:
 * it is thrown, and the route answers 503. A blob that cannot be read (a key
 * of a version this deployment does not have, a blob that was tampered with,
 * a blob that is not the JSON of a credential set) is not: the old set is
 * treated as no set at all, and the company that sends the whole set again
 * gets its credentials written with the current key.
 */
function readOldCredentials(
  row: typeof paymentConnections.$inferSelect,
  mode: GatewayMode,
): { value: StoredCredentials | null; unreadable: boolean } {
  try {
    return { value: readCredentials(row, mode), unreadable: false }
  } catch (error) {
    if (error instanceof TenantConnectorError && error.code === 'SECRETS_UNREADABLE') {
      return { value: null, unreadable: true }
    }
    if (error instanceof SecretBoxError) {
      if (error.code === 'SECRETS_KEY_MISSING' || error.code === 'SECRETS_KEY_INVALID') {
        throw error
      }
      return { value: null, unreadable: true }
    }
    throw error
  }
}

/**
 * The credentials of a mode after the change of the company.
 *
 * A field the company did not send keeps the value it had. Tap is the
 * exception: it signs its webhooks with the key of the account, so the secret
 * of the webhook always follows the key.
 */
export function mergeCredentials(
  provider: GatewayProvider,
  old: StoredCredentials | null,
  input: CredentialInput,
): StoredCredentials {
  const apiKey = input.apiKey ?? old?.apiKey ?? ''
  let webhookSecret = input.webhookSecret ?? old?.webhookSecret ?? ''
  if (provider === 'tap') webhookSecret = apiKey

  return {
    apiKey,
    webhookSecret,
    merchantId: input.merchantId ?? old?.merchantId ?? '',
  }
}

/**
 * Whether the credentials fit the provider and the mode.
 *
 * Tap names the environment of the merchant in the key itself: a key of the
 * sandbox in a live connection is a key of another merchant. MyFatoorah and
 * UPayments sign their webhooks with a secret of their own, so a connection
 * without it is not a connection.
 */
export function validateCredentials(
  provider: GatewayProvider,
  mode: GatewayMode,
  credentials: StoredCredentials,
): string | null {
  if (!credentials.apiKey) {
    return 'The API key of the connection is required.'
  }
  if (provider === 'tap' && !tapKeyMatchesMode(credentials.apiKey, mode)) {
    return mode === 'live'
      ? 'The key of Tap carries the prefix of the live environment (sk_live_).'
      : 'The key of Tap carries the prefix of the sandbox (sk_test_).'
  }
  if (provider !== 'tap' && !credentials.webhookSecret) {
    return provider === 'myfatoorah'
      ? 'The webhook secret of MyFatoorah is required.'
      : 'The secret key of UPayments is required.'
  }
  return null
}

/** The state of a mode, as the screen may show it. */
function modeState(
  row: typeof paymentConnections.$inferSelect,
  mode: GatewayMode,
): ConnectorModeState {
  const blob = blobOf(row, mode)
  return {
    configured: !!blob,
    last4:
      mode === 'sandbox' ? row.sandboxSecretLast4 : row.liveSecretLast4,
  }
}

/** The summary of one row. */
export function summarize(row: typeof paymentConnections.$inferSelect): ConnectorSummary {
  return {
    id: row.id,
    provider: row.provider,
    mode: row.mode,
    label: row.label,
    baseCurrency: row.baseCurrency,
    createdAt: row.createdAt,
    sandbox: modeState(row, 'sandbox'),
    live: modeState(row, 'live'),
    lastTestedAt: row.lastTestedAt,
    lastTestOk: row.lastTestOk,
    lastTestMode: row.lastTestMode,
  }
}

/** The connections of the company, one per provider. */
export async function listConnectors(
  db: ConnectorDb,
  tenantId: string,
): Promise<ConnectorSummary[]> {
  const rows = await db
    .select()
    .from(paymentConnections)
    .where(eq(paymentConnections.tenantId, tenantId))

  const byProvider = new Map<GatewayProvider, ConnectorSummary>()
  for (const row of rows) {
    byProvider.set(row.provider, summarize(row))
  }

  return GATEWAY_PROVIDERS.map((provider) => byProvider.get(provider)).filter(
    (entry): entry is ConnectorSummary => entry !== undefined,
  )
}

/**
 * Creates the connection of a provider for the company.
 *
 * The row starts in the sandbox and carries no secret: the company enters its
 * credentials afterwards. The currency of the connection is the currency of
 * the company at this moment, and it never changes afterwards.
 */
export async function createConnector(
  tx: ConnectorDb,
  params: {
    tenantId: string
    provider: GatewayProvider
    label?: string
    userId?: string
    baseCurrency: string
  },
): Promise<ConnectorSummary> {
  const [row] = await tx
    .insert(paymentConnections)
    .values({
      tenantId: params.tenantId,
      provider: params.provider,
      mode: 'sandbox',
      label: params.label?.trim() || null,
      baseCurrency: params.baseCurrency,
      createdBy: params.userId ?? null,
    })
    .onConflictDoNothing({
      target: [paymentConnections.tenantId, paymentConnections.provider],
    })
    .returning()

  if (!row) {
    // Two tabs of the same company asked for the same provider at the same
    // moment: the first one won, and the second one is told that the
    // connection exists.
    throw new TenantConnectorError(
      'CONNECTION_EXISTS',
      'This provider is already connected.',
      409,
    )
  }

  await logActivityTx(tx as TenantDb, {
    tenantId: params.tenantId,
    userId: params.userId,
    action: 'create',
    entityType: 'payment_connection',
    entityId: row.id,
    entityName: params.provider,
    metadata: {
      provider: params.provider,
      connectionId: row.id,
      field: 'connection',
      from: null,
      to: 'created',
    },
  })

  return summarize(row)
}

/** The currency of the company, which is the currency of its connection. */
export async function readTenantCurrency(
  db: ConnectorDb,
  tenantId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ currency: tenants.currency })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1)
  return row?.currency ?? null
}

/**
 * Reads the row of a connection of the company, locked for the write.
 *
 * The lock is taken before the row is read: two writes of the same connection
 * at the same time are one after the other, and the second one reads what the
 * first one wrote.
 */
export async function lockConnector(
  tx: ConnectorDb,
  tenantId: string,
  connectionId: string,
): Promise<typeof paymentConnections.$inferSelect> {
  const [row] = await tx
    .select()
    .from(paymentConnections)
    .where(eq(paymentConnections.id, connectionId))
    .for('update')

  if (!row || row.tenantId !== tenantId) {
    throw new TenantConnectorError(
      'CONNECTION_NOT_FOUND',
      'This connection does not exist.',
      404,
    )
  }
  return row
}

/**
 * Writes the credentials of a mode.
 *
 * The secrets are read, merged and written again in the same transaction and
 * under the same lock: a company that sends only the API key keeps the secret
 * of the webhook it entered before.
 */
export async function setConnectorCredentials(
  tx: ConnectorDb,
  params: {
    tenantId: string
    connectionId: string
    mode: GatewayMode
    input: CredentialInput
    userId?: string
  },
): Promise<ConnectorSummary> {
  const row = await lockConnector(tx, params.tenantId, params.connectionId)

  const old = readOldCredentials(row, params.mode)
  const merged = mergeCredentials(row.provider, old.value, params.input)

  const problem = validateCredentials(row.provider, params.mode, merged)
  if (problem) {
    // The credentials that were there could not be read, and the company
    // sent only a part of the set: the answer says that the whole set has
    // to be entered again.
    if (old.unreadable) {
      throw new TenantConnectorError(
        'SECRETS_UNREADABLE',
        'The stored credentials cannot be read. Please enter them again.',
        409,
      )
    }
    throw new TenantConnectorError('INVALID_CREDENTIALS', problem, 400)
  }

  const blob = encryptSecret(
    JSON.stringify({
      apiKey: merged.apiKey,
      webhookSecret: merged.webhookSecret,
      merchantId: merged.merchantId,
    }),
    aadOf(row, params.mode),
  )

  const last4 = last4OfApiKey(merged.apiKey)
  const values =
    params.mode === 'sandbox'
      ? { sandboxSecretEnc: blob, sandboxSecretLast4: last4 }
      : { liveSecretEnc: blob, liveSecretLast4: last4 }

  // The result of the last test is about the credentials that are not there
  // any more: it is not kept.
  const resetTest =
    row.lastTestMode === params.mode
      ? { lastTestedAt: null, lastTestOk: null, lastTestMode: null }
      : {}

  const [updated] = await tx
    .update(paymentConnections)
    .set({ ...values, ...resetTest, updatedAt: new Date() })
    .where(eq(paymentConnections.id, row.id))
    .returning()

  await logActivityTx(tx as TenantDb, {
    tenantId: params.tenantId,
    userId: params.userId,
    action: 'update',
    entityType: 'payment_connection',
    entityId: row.id,
    entityName: row.provider,
    metadata: {
      provider: row.provider,
      connectionId: row.id,
      field: 'credentials',
      from: old.value ? 'set' : 'not set',
      to: 'set',
      mode: params.mode,
    },
  })

  if (!updated) {
    throw new TenantConnectorError(
      'CONNECTION_NOT_FOUND',
      'This connection does not exist.',
      404,
    )
  }
  return summarize(updated)
}

/**
 * Clears the credentials of a mode.
 *
 * Clearing the live mode while the company runs with it puts the company back
 * in the sandbox: a connection that runs with a mode it has no credentials for
 * is a connection that cannot take money.
 */
export async function clearConnectorCredentials(
  tx: ConnectorDb,
  params: {
    tenantId: string
    connectionId: string
    mode: GatewayMode
    userId?: string
  },
): Promise<ConnectorSummary> {
  const row = await lockConnector(tx, params.tenantId, params.connectionId)

  const wasSet = !!blobOf(row, params.mode)
  const values =
    params.mode === 'sandbox'
      ? { sandboxSecretEnc: null, sandboxSecretLast4: null }
      : { liveSecretEnc: null, liveSecretLast4: null }

  const mode =
    params.mode === 'live' && row.mode === 'live' ? 'sandbox' : row.mode

  // The result of the last test is about the credentials that are not there
  // any more: it is not kept.
  const resetTest =
    row.lastTestMode === params.mode
      ? { lastTestedAt: null, lastTestOk: null, lastTestMode: null }
      : {}

  const [updated] = await tx
    .update(paymentConnections)
    .set({ ...values, ...resetTest, mode, updatedAt: new Date() })
    .where(eq(paymentConnections.id, row.id))
    .returning()

  await logActivityTx(tx as TenantDb, {
    tenantId: params.tenantId,
    userId: params.userId,
    action: 'update',
    entityType: 'payment_connection',
    entityId: row.id,
    entityName: row.provider,
    metadata: {
      provider: row.provider,
      connectionId: row.id,
      field: 'credentials',
      from: wasSet ? 'set' : 'not set',
      to: 'not set',
      mode: params.mode,
    },
  })

  // The fall back to the sandbox is a change of the mode of the connection,
  // and it is written to the trail as one.
  if (mode !== row.mode) {
    await logActivityTx(tx as TenantDb, {
      tenantId: params.tenantId,
      userId: params.userId,
      action: 'update',
      entityType: 'payment_connection',
      entityId: row.id,
      entityName: row.provider,
      metadata: {
        provider: row.provider,
        connectionId: row.id,
        field: 'mode',
        from: row.mode,
        to: mode,
      },
    })
  }

  if (!updated) {
    throw new TenantConnectorError(
      'CONNECTION_NOT_FOUND',
      'This connection does not exist.',
      404,
    )
  }
  return summarize(updated)
}

/**
 * Writes the name the company gave to the connection.
 *
 * The name is what the company sees in its own screens; it says nothing about
 * the provider and carries no secret.
 */
export async function setConnectorLabel(
  tx: ConnectorDb,
  params: {
    tenantId: string
    connectionId: string
    label: string
    userId?: string
  },
): Promise<ConnectorSummary> {
  const row = await lockConnector(tx, params.tenantId, params.connectionId)

  const [updated] = await tx
    .update(paymentConnections)
    .set({ label: params.label.trim() || null, updatedAt: new Date() })
    .where(eq(paymentConnections.id, row.id))
    .returning()

  await logActivityTx(tx as TenantDb, {
    tenantId: params.tenantId,
    userId: params.userId,
    action: 'update',
    entityType: 'payment_connection',
    entityId: row.id,
    entityName: row.provider,
    metadata: {
      provider: row.provider,
      connectionId: row.id,
      field: 'label',
      from: row.label,
      to: params.label.trim() || null,
    },
  })

  if (!updated) {
    throw new TenantConnectorError(
      'CONNECTION_NOT_FOUND',
      'This connection does not exist.',
      404,
    )
  }
  return summarize(updated)
}

/**
 * Writes the mode the company runs with.
 *
 * The live mode is only allowed when the live credentials are there: a
 * company that runs with the live environment and has no live key takes no
 * money and believes it does.
 */
export async function setConnectorMode(
  tx: ConnectorDb,
  params: {
    tenantId: string
    connectionId: string
    mode: GatewayMode
    userId?: string
  },
): Promise<ConnectorSummary> {
  const row = await lockConnector(tx, params.tenantId, params.connectionId)

  if (params.mode === 'live' && !row.liveSecretEnc) {
    throw new TenantConnectorError(
      'LIVE_NOT_CONFIGURED',
      'The live credentials of this connection are not set yet.',
      409,
    )
  }

  const [updated] = await tx
    .update(paymentConnections)
    .set({ mode: params.mode, updatedAt: new Date() })
    .where(eq(paymentConnections.id, row.id))
    .returning()

  await logActivityTx(tx as TenantDb, {
    tenantId: params.tenantId,
    userId: params.userId,
    action: 'update',
    entityType: 'payment_connection',
    entityId: row.id,
    entityName: row.provider,
    metadata: {
      provider: row.provider,
      connectionId: row.id,
      field: 'mode',
      from: row.mode,
      to: params.mode,
    },
  })

  if (!updated) {
    throw new TenantConnectorError(
      'CONNECTION_NOT_FOUND',
      'This connection does not exist.',
      404,
    )
  }
  return summarize(updated)
}

/**
 * Writes the result of the last test of a connection.
 *
 * Only the moment, the outcome and the mode are kept: the answer of the
 * provider is never stored and never returned.
 *
 * The row is locked and the blob that was tested is compared with the blob
 * that is there now: the credentials may have been written again while the
 * provider was answering, and the answer of the provider is then about
 * credentials that are not there any more. Such an answer is not written.
 */
export async function recordConnectorTest(
  tx: ConnectorDb,
  params: {
    tenantId: string
    connectionId: string
    mode: GatewayMode
    ok: boolean | null
    result: ConnectionTestOutcome
    testedBlob: string
    userId?: string
  },
): Promise<ConnectorSummary> {
  const row = await lockConnector(tx, params.tenantId, params.connectionId)

  if (blobOf(row, params.mode) !== params.testedBlob) {
    return summarize(row)
  }

  const [updated] = await tx
    .update(paymentConnections)
    .set({
      lastTestedAt: new Date(),
      lastTestOk: params.ok,
      lastTestMode: params.mode,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(paymentConnections.id, params.connectionId),
        eq(paymentConnections.tenantId, params.tenantId),
      ),
    )
    .returning()

  if (!updated) {
    throw new TenantConnectorError(
      'CONNECTION_NOT_FOUND',
      'This connection does not exist.',
      404,
    )
  }

  await logActivityTx(tx as TenantDb, {
    tenantId: params.tenantId,
    userId: params.userId,
    action: 'update',
    entityType: 'payment_connection',
    entityId: updated.id,
    entityName: updated.provider,
    metadata: {
      provider: updated.provider,
      connectionId: updated.id,
      field: 'test',
      mode: params.mode,
      result: params.result,
    },
  })

  return summarize(updated)
}
