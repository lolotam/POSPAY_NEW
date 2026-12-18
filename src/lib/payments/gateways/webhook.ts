import { and, eq, inArray, isNull, like, ne, notInArray, or, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import { db } from '@/lib/db'
import type { TenantContext } from '@/lib/db/tenant-context'
import {
  accounts,
  gatewayTransactions,
  pendingCompanies,
  subscriptions,
  tenants,
} from '@/lib/db/schema'
import { compareMoneyExact } from '@/lib/money'
import { findApprovedBankDeposit } from '@/lib/billing/payment-crossing'
import { getCurrentPlan } from '@/lib/billing/plan'
import { planExpiresAtFor } from '@/lib/billing/plan-expiry'
import {
  activateCompanyFromPending,
  ActivationError,
  type ActivationTx,
} from '@/lib/billing/activate-company'
import { broadcastAccountChange } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { createGateway, parseGatewayEvent } from './index'
import {
  appendedEvents,
  lastEventValue,
  MAX_RECORDED_EVENTS,
  SUPERSEDE_EVENT_CODE,
} from './events'
import { getGatewayFetchImpl } from './config'
import {
  connectionIdMode,
  connectionSettlesCurrency,
  parsePlatformConnectionId,
  platformConnectionIdsForMode,
  type ConnectionSource,
} from './connections'
import {
  applyTenantSalePayment,
  suspendOtherOpenLinks,
  type TenantPaymentRow,
} from './tenant-sale-payment'
import { lockSaleForPayment } from './sale-lock'
import { systemTenant } from '@/lib/db/system-tenant'
import type {
  GatewayConnection,
  GatewayEventPeek,
  GatewayFetch,
  GatewayOwnerScope,
  GatewayProvider,
  GatewayRefundReference,
  GatewayStatusResult,
  GatewayVerifiedEvent,
  GatewayWebhookHeaders,
  PaymentGateway,
} from './types'
import { providerTraits } from './types'

/**
 * The pipeline a payment webhook runs through.
 *
 * It is written once and works for every owner: the route hands over the connection
 * source, the pipeline finds the row the event belongs to, resolves the connection of
 * that row, verifies the signature with it, reads the status from the provider again
 * and applies the payment.
 *
 * The status of a payment is never taken from the body of the webhook. The body
 * carries the identity of the payment and the signature; the status comes from the
 * provider, server to server, so a forged body cannot grant a plan.
 */

/**
 * The statuses a webhook must never move a row out of.
 *
 * `failed` is not one of them: a payment that failed once can still be paid later on the
 * same invoice, and a failed attempt inside a pending invoice is not a failed payment.
 */
export const TERMINAL_GATEWAY_STATUSES = [
  'success',
  'duplicate',
  'refunded',
  'charged_back',
  'cancelled',
] as const

/**
 * The statuses that need a human. They are never overwritten, but a paid delivery may
 * try the apply again: the apply is what decides whether the row can become a success.
 */
export const REVIEW_GATEWAY_STATUSES = ['needs_review'] as const

/**
 * How close two payments of the same plan have to be to be one payment taken twice.
 *
 * Two checkouts that race each other are minutes apart; two renewals a day apart are
 * two renewals.
 */
export const DUPLICATE_PAYMENT_WINDOW_HOURS = 24

export { MAX_RECORDED_EVENTS }

/** The row of the gateway transactions table the pipeline works on. */
export interface GatewayTransactionRow {
  id: string
  provider: 'tap' | 'myfatoorah' | 'upayments'
  ownerScope: 'platform' | 'tenant'
  tenantId: string | null
  connectionId: string
  /** The account of the platform. A row of a company has none. */
  accountId: string | null
  subscriptionId: string | null
  pendingCompanyId: string | null
  orderRef: string
  providerRef: string | null
  amount: string
  currency: string
  /** The months of the plan of the platform. A row of a company has none. */
  periodMonths: number | null
  /** The sale a row of a company pays for. */
  saleId?: string | null
  depositId?: string | null
  /** The member of the company who created the link. */
  createdBy?: string | null
  /** The payment this row created. */
  paymentId?: string | null
  /** The url of the provider the customer pays on. */
  paymentUrl?: string | null
  /**
   * The session of the payment at the provider, when the provider names one.
   *
   * It is the reference of the payment as a whole, and it exists before any
   * attempt exists: it is what the provider can be asked about when the
   * customer paid and the webhook never arrived.
   */
  providerSessionId?: string | null
  status: string
  createdAt: Date
  /** The last moment the provider was asked about this transaction. */
  lastCheckedAt?: Date | null
  /** The status the row was in when the provider was asked the last time. */
  lastCheckedStatus?: string | null
  /** The moment the payment became a success. */
  succeededAt?: Date | null
  /** Whether a verified refund or dispute flagged this row for manual review. */
  reviewRequired?: boolean
  /** Reason for the review flag ('refund' | 'dispute'). */
  reviewReason?: string | null
  /** When the review flag was set. */
  reviewFlaggedAt?: Date | null
  /** Latched true when any verified refund or dispute prevents automatic activation. */
  activationBlocked?: boolean
  /** Reason for the activation block ('refund' | 'dispute'). */
  activationBlockedReason?: string | null
  /** When the activation block was set. */
  activationBlockedAt?: Date | null
  /** The audit trail of the events this transaction received. */
  events?: unknown
}

/** What the pipeline did with a webhook. */
export type GatewayWebhookOutcome =
  | { kind: 'invalid_signature' }
  | { kind: 'not_found' }
  | { kind: 'gateway_error'; message: string }
  | { kind: 'ignored' }
  | { kind: 'pending' }
  | { kind: 'recorded'; status: string }
  | { kind: 'applied'; subscriptionId: string | null }
  | { kind: 'duplicate' }
  | { kind: 'needs_review'; reason: string }
  | { kind: 'unconfigured'; reason: string }
  | { kind: 'mismatch'; reason: string }
  | { kind: 'already_final'; status: string }

/** The options of the pipeline. */
export interface GatewayWebhookOptions {
  tenantId?: string
  /** The HTTP client the connector uses. */
  fetchImpl?: GatewayFetch
  /** The provider whose events this route accepts. */
  provider: GatewayProvider
  /** The owner scope this route accepts. */
  ownerScope: GatewayOwnerScope
  /**
   * The connections this route accepts, when the route knows them.
   *
   * The route of the platform knows its own connections: a row of another
   * connection is never looked at, not even to try its signature on it.
   */
  connectionIds?: readonly string[]
}

/** Whether a status is one a webhook must never move a row out of. */
export function isTerminalGatewayStatus(status: string): boolean {
  return (TERMINAL_GATEWAY_STATUSES as readonly string[]).includes(status)
}

/**
 * Handles a payment webhook of a connection.
 *
 * The route of the platform calls it with the connection source of the platform and the
 * platform owner scope; a route of a tenant calls it with the source of that tenant and
 * the tenant owner scope. The connection that verifies the signature is always the one
 * the transaction was started with, never the one the route happens to hold.
 */
export async function handleGatewayWebhook(
  connectionSource: ConnectionSource,
  rawBody: string,
  headers: GatewayWebhookHeaders,
  options: GatewayWebhookOptions,
): Promise<GatewayWebhookOutcome> {
  const fetchImpl = options.fetchImpl ?? getGatewayFetchImpl()

  // 1. Read the identity of the event. This is a lookup and nothing is written from it:
  //    the row carries the connection the payment was started with, and only that
  //    connection's secret can verify the signature.
  const peek = parseGatewayEvent(options.provider, rawBody)
  if (!peek) {
    logError('api/billing/webhook', new Error('A webhook arrived with an unreadable body'))
    return { kind: 'invalid_signature' }
  }

  // The events that carry no payment of ours are acknowledged and change nothing.
  if (!peek.handled) return { kind: 'ignored' }

  // A refund of a provider that does not sign the charge it belongs to is
  // matched by the charge the provider names, read server to server. The
  // signature is verified first, so a forged event never reaches the provider.
  if (peek.kind === 'refund') {
    const refundOutcome = await handleRefundEvent(
      connectionSource,
      rawBody,
      headers,
      options,
      peek,
      fetchImpl,
    )
    if (refundOutcome) return refundOutcome
  }

  // 2. Find the row the event belongs to: by our order reference first, else by the
  //    provider's own reference.
  const candidates = await findTransactionCandidates(
    peek,
    options.provider,
    options.ownerScope,
    options.connectionIds,
    null,
    options.tenantId,
  )
  if (candidates.length === 0) {
    logError(
      'api/billing/webhook',
      new Error('No gateway transaction for the webhook of order ' + String(peek.orderRef)),
    )
    return { kind: 'not_found' }
  }

  // 3. Verify the signature with the connection of the row. A tenant payment is signed
  //    with the secret of its own tenant, so the platform secret cannot verify it.
  let row: GatewayTransactionRow | null = null
  let gateway: PaymentGateway | null = null
  let event: GatewayVerifiedEvent | null = null
  let connection: GatewayConnection | null = null

  for (const candidate of candidates) {
    const candidateConnection = await connectionSource.getConnection(candidate.connectionId)
    if (!candidateConnection) continue
    if (candidate.depositId && (!options.tenantId || candidate.tenantId !== options.tenantId ||
      candidateConnection.tenantId !== options.tenantId || candidateConnection.id !== candidate.connectionId ||
      candidateConnection.mode !== connectionIdMode(candidate.connectionId))) continue
    let candidateGateway: PaymentGateway
    try {
      candidateGateway = createGateway(candidateConnection, fetchImpl)
    } catch {
      // A connection the connector refuses is no connection of this event:
      // the event is tried with the next one.
      continue
    }
    const verified = candidateGateway.verifyWebhook(rawBody, headers)
    if (!verified) continue
    if (row) {
      if (row.depositId || candidate.depositId) return { kind: 'not_found' }
      continue
    }
    row = candidate
    connection = candidateConnection
    gateway = candidateGateway
    event = verified
  }

  if (!row || !gateway || !event || !connection) {
    logError(
      'api/billing/webhook',
      new Error('A webhook arrived with an invalid signature'),
    )
    return { kind: 'invalid_signature' }
  }

  // 4. Every verified refund or dispute event (whatever its status) sets
  //    activation_blocked = true, activation_blocked_reason, activation_blocked_at,
  //    and review_required = true in one atomic UPDATE, and appends to the
  //    informational events log without ever changing `status`.
  //    The kind of the event decides, never the name the provider gives it.
  if (event.kind === 'refund' || event.kind === 'dispute') {
    return flagRefundOrDisputeForReview(row, event)
  }

  // 5. For payment events, an unconfigured (missing API key or non-KWD) connection
  //    changes nothing and responds 503 so the provider retries once configuration is fixed.
  if (!connection.credentials.apiKey) {
    const reason = 'The payment provider connection is missing an API key'
    logError('api/billing/webhook', new Error(reason + ' (order ' + row.orderRef + ')'))
    return { kind: 'unconfigured', reason }
  }
  if (!connectionSettlesCurrency(connection, row.currency)) {
    const reason = 'The account of the payment provider is not in the currency of the order'
    logError('api/billing/webhook', new Error(reason + ' (order ' + row.orderRef + ')'))
    return { kind: 'unconfigured', reason }
  }

  // A provider that names every attempt with a reference of its own is
  // asked about the attempt the notification carries: only the attempt that
  // paid names the money that arrived. A provider whose reference names the
  // payment itself keeps the reference the row already has.
  const providerRef = providerTraits(options.provider).providerRefPerAttempt
    ? event.providerRef ?? row.providerRef
    : row.providerRef ?? event.providerRef
  if (!providerRef) {
    logError(
      'api/billing/webhook',
      new Error('The webhook of order ' + row.orderRef + ' carries no provider reference'),
    )
    return { kind: 'not_found' }
  }

  // The status always comes from the provider, never from the body.
  let status: GatewayStatusResult
  try {
    status = await gateway.fetchStatus(providerRef)
  } catch (error) {
    logError('api/billing/webhook', error)
    return {
      kind: 'gateway_error',
      message: error instanceof Error ? error.message : String(error),
    }
  }

  if (row.depositId) {
    const { applyVerifiedDepositCapture } = await import('./tenant-deposit-payment')
    return applyVerifiedDepositCapture(row, connection, status, event)
  }
  return applyGatewayStatus(row, status, event)
}

/**
 * Handles a refund event of a provider that does not sign the charge it
 * belongs to.
 *
 * The webhook of such a refund names no charge of ours: it signs the refund
 * itself, and the body of the provider names the charge in a field the
 * signature does not cover. The charge is therefore read from the provider,
 * server to server, and the row is found by the reference the provider
 * answered with.
 *
 * The signature is verified before the provider is asked: a forged event never
 * reaches the provider, and it never reaches a row.
 *
 * It returns null when the connector of the provider does not resolve the
 * reference of a refund: the generic path of the pipeline handles those
 * refunds, because their provider signs the charge they belong to.
 */
async function handleRefundEvent(
  connectionSource: ConnectionSource,
  rawBody: string,
  headers: GatewayWebhookHeaders,
  options: GatewayWebhookOptions,
  peek: GatewayEventPeek,
  fetchImpl: GatewayFetch,
): Promise<GatewayWebhookOutcome | null> {
  const connections = await refundCandidateConnections(connectionSource, options)

  // A provider that resolves the charge of a refund itself owns this path.
  // When none of its connections verifies the signature, the event is refused
  // here and never falls through to the generic path of the pipeline, which
  // would look for a row by the references of an unsigned body.
  let sawResolver = false

  for (const connection of connections) {
    let gateway: PaymentGateway
    try {
      gateway = createGateway(connection, fetchImpl)
    } catch {
      // A connection the connector refuses is no connection of this event.
      continue
    }
    if (!gateway.resolveRefundReference) continue
    sawResolver = true

    const verified = gateway.verifyWebhook(rawBody, headers)
    if (!verified) continue

    // A connection that is not set up changes nothing and answers 503, so
    // the provider tries again once the configuration is fixed. The refund
    // path needs the very same connection as the payment path.
    if (!connection.credentials.apiKey || !connection.credentials.webhookSecret) {
      const reason =
        'The payment provider connection is missing its API key or its secret key'
      logError('api/billing/webhook', new Error(reason + ' (refund)'))
      return { kind: 'unconfigured', reason }
    }

    // The signature is valid: the refund may now be read from the provider.
    let reference: GatewayRefundReference | null = null
    try {
      reference = await gateway.resolveRefundReference(verified.providerRef ?? '')
    } catch (error) {
      logError('api/billing/webhook', error)
      reference = null
    }

    if (!reference) {
      // The provider named no charge: the event is refused like an event of an
      // unknown reference, and nothing is written.
      logError(
        'api/billing/webhook',
        new Error('The provider named no charge for the refund of the webhook'),
      )
      return { kind: 'not_found' }
    }

    // Only the rows of the environment that verified the signature are looked
    // at: a refund that was signed with the key of the sandbox never flags a
    // row of the live environment, and the other way round.
    const scope = refundConnectionScope(connection, options.connectionIds)

    const rows = await findTransactionCandidates(
      {
        eventCode: verified.eventCode,
        kind: 'refund',
        // Only the reference of the provider may match: the order reference of
        // the body is not signed, so it never picks a row.
        orderRef: null,
        providerRef: reference.providerRef,
        handled: true,
        raw: verified.raw,
      },
      options.provider,
      options.ownerScope,
      scope,
      null,
      options.tenantId,
    )

    // The row of the charge may carry no reference of the provider: the
    // reference of the provider is the reference of the attempt, and the
    // order reference the provider confirmed is then the only way to find
    // the row. The scope of the connection that verified the signature
    // still holds: a refund of the sandbox never flags a row of the live
    // environment.
    const scopedRows =
      rows.length > 0 || !reference.orderRef
        ? rows
        : await findTransactionCandidates(
            {
              eventCode: verified.eventCode,
              kind: 'refund',
              orderRef: null,
              providerRef: null,
              handled: true,
              raw: verified.raw,
            },
            options.provider,
            options.ownerScope,
            scope,
            reference.orderRef,
            options.tenantId,
          )

    // The row is the one of the very connection that verified the signature.
    const candidates = scopedRows.filter((row) => rowMatchesConnection(row, connection))

    if (candidates.length === 0) {
      logError(
        'api/billing/webhook',
        new Error(
          'No gateway transaction for the charge ' + reference.providerRef + ' of a refund',
        ),
      )
      return { kind: 'not_found' }
    }

    // More than one row of the same charge is ambiguous: the event is refused
    // like an event of an unknown reference, and nothing is written.
    if (candidates.length > 1) {
      logError(
        'api/billing/webhook',
        new Error(
          'More than one gateway transaction for the charge ' +
            reference.providerRef +
            ' of a refund',
        ),
      )
      return { kind: 'not_found' }
    }

    const event: GatewayVerifiedEvent = {
      ...verified,
      // The charge the provider named is the payment the refund belongs to.
      providerRef: reference.providerRef,
      refundStatus: reference.status ?? verified.refundStatus,
      refundAmount: reference.amount ?? verified.refundAmount,
      currency: reference.currency ?? verified.currency,
    }

    return flagRefundOrDisputeForReview(candidates[0], event)
  }

  // The provider resolves the charge of a refund itself and no connection of
  // it verified the signature: the event is a forged one.
  if (sawResolver) {
    logError(
      'api/billing/webhook',
      new Error('A refund webhook arrived with an invalid signature'),
    )
    return { kind: 'invalid_signature' }
  }

  return null
}

/**
 * The connections whose rows a refund of this connection may flag.
 *
 * Only the environment that verified the signature is looked at, and only the
 * connections the route serves are looked at at all.
 */
function refundConnectionScope(
  connection: GatewayConnection,
  routeConnectionIds?: readonly string[],
): string[] {
  let ids: string[]

  if (connection.ownerScope === 'platform') {
    const parsed = parsePlatformConnectionId(connection.id)
    ids = parsed
      ? platformConnectionIdsForMode(parsed.mode).filter((id) =>
          id.startsWith('platform:' + parsed.provider + ':'),
        )
      : [connection.id]
  } else {
    ids = [connection.id]
  }

  if (routeConnectionIds && routeConnectionIds.length > 0) {
    const allowed = new Set(routeConnectionIds)
    ids = ids.filter((id) => allowed.has(id))
  }

  return ids
}

/**
 * Whether a row belongs to the very connection that verified the signature.
 *
 * The comparison is on the provider and on the environment, never on the
 * text of the id: the sandbox used to be written as 'test', and a row of
 * the old name still belongs to the sandbox.
 */
function rowMatchesConnection(
  row: GatewayTransactionRow,
  connection: GatewayConnection,
): boolean {
  if (connection.ownerScope === 'platform') {
    const parsed = parsePlatformConnectionId(row.connectionId)
    return (
      parsed !== null &&
      parsed.provider === connection.provider &&
      parsed.mode === connection.mode
    )
  }

  return row.connectionId === connection.id
}

/**
 * The connections a refund event may be verified with.
 *
 * The route of the platform serves its own connections only, so an event of
 * another connection is never verified with another secret.
 */
async function refundCandidateConnections(
  connectionSource: ConnectionSource,
  options: GatewayWebhookOptions,
): Promise<GatewayConnection[]> {
  const connections: GatewayConnection[] = []
  const seen = new Set<string>()

  const ids = options.connectionIds
  if (ids && ids.length > 0) {
    for (const id of ids) {
      const connection = await connectionSource.getConnection(id)
      if (!connection) continue
      const key = connection.provider + ':' + connection.mode
      if (seen.has(key)) continue
      seen.add(key)
      connections.push(connection)
    }
    return connections
  }

  const connection = await connectionSource.getPlatformConnection(options.provider)
  if (connection) connections.push(connection)
  return connections
}

/**
 * The rows an event may belong to.
 *
 * Our order reference is unique, so it names one row. The provider's reference may be
 * reused by another merchant, so it may name several; each of them is tried with its own
 * connection until one of them verifies the signature.
 */
async function findTransactionCandidates(
  peek: GatewayEventPeek,
  provider: GatewayProvider,
  ownerScope: GatewayOwnerScope,
  connectionIds?: readonly string[],
  trustedOrderRef?: string | null,
  tenantId?: string,
): Promise<GatewayTransactionRow[]> {
  // The kind of the event decides how the row is found: a refund or a dispute
  // is matched by the signed reference of the provider only, and by the order
  // reference the provider itself confirmed when it is given.
  const isRefundOrDispute = peek.kind === 'refund' || peek.kind === 'dispute'

  const conditions = []
  if (isRefundOrDispute) {
    // Refund and dispute events must match ONLY by the signed invoice reference
    // against provider_ref, never by an order/customer reference.
    if (peek.providerRef) {
      conditions.push(
        and(
          eq(gatewayTransactions.provider, provider),
          eq(gatewayTransactions.providerRef, peek.providerRef),
        ),
      )
    }
    // The reference of our own order, confirmed by the provider itself, may
    // pick a row: the reference of the provider is the reference of the
    // attempt, and the row of the order may carry none.
    if (trustedOrderRef) {
      conditions.push(eq(gatewayTransactions.orderRef, trustedOrderRef))
    }
  } else {
    if (peek.orderRef) {
      conditions.push(eq(gatewayTransactions.orderRef, peek.orderRef))
    }
    if (peek.providerRef) {
      conditions.push(
        and(
          eq(gatewayTransactions.provider, provider),
          eq(gatewayTransactions.providerRef, peek.providerRef),
        ),
      )
    }
  }
  if (conditions.length === 0) return []

  const filters = [
    or(...conditions),
    // The route of the platform never touches a tenant row, and the other way round.
    eq(gatewayTransactions.ownerScope, ownerScope),
    eq(gatewayTransactions.provider, provider),
  ]
  if (tenantId) filters.push(eq(gatewayTransactions.tenantId, tenantId))
  if (connectionIds && connectionIds.length > 0) {
    // The route only accepts the rows of the connections it serves: a row of
    // another connection is not even read.
    filters.push(inArray(gatewayTransactions.connectionId, [...connectionIds]))
  }

  const rows = await db
    .select()
    .from(gatewayTransactions)
    .where(and(...filters))

  return rows as GatewayTransactionRow[]
}

/**
 * The event of a status the provider reports about a payment.
 *
 * The status of a payment is read from the provider and never from the body
 * of a notification: a money that came back is a refund, and a money that
 * was taken back is a dispute. Both flag the row for a person, and neither
 * of them is a failure of the payment.
 */
function statusReviewEvent(
  status: GatewayStatusResult,
  event: GatewayVerifiedEvent | null,
): GatewayVerifiedEvent {
  const isDispute = status.status === 'charged_back'

  return {
    eventCode: event?.eventCode ?? 'GATEWAY_STATUS',
    kind: isDispute ? 'dispute' : 'refund',
    handled: true,
    orderRef: status.orderRef || event?.orderRef || null,
    providerRef: status.providerRef,
    amount: status.amount,
    currency: status.currency,
    refundStatus: isDispute ? null : status.status,
    refundId: isDispute ? null : status.providerRef,
    refundAmount: isDispute ? null : status.amount,
    disputeStatus: isDispute ? status.status : null,
    disputeId: isDispute ? status.providerRef : null,
    signedData: event?.signedData ?? null,
    raw: event?.raw ?? null,
  }
}

/**
 * The reason a closed checkout gives for a payment that arrives late.
 *
 * A pending checkout is closed for two reasons: the company it paid for is
 * gone, or a newer checkout replaced it. The trail of the order tells which
 * one it was: the close of a replaced checkout carries the event code of the
 * supersede.
 *
 * The trail keeps the newest events only, so a very late payment may find no
 * trace of the close. The two paths that close the checkout of a company that
 * is gone take the link to the subscription away with it, and that is the
 * other way of telling the two apart.
 */
function closedCheckoutReason(row: {
  events?: unknown
  subscriptionId?: string | null
  pendingCompanyId?: string | null
}): string {
  const events = Array.isArray(row.events) ? row.events : []
  const superseded = events.some(
    (entry) =>
      !!entry &&
      typeof entry === 'object' &&
      (entry as { eventCode?: unknown }).eventCode === SUPERSEDE_EVENT_CODE,
  )
  if (superseded) {
    return 'The payment arrived after the checkout was superseded by a new checkout'
  }
  // A checkout of a company that was never activated names a pending company
  // and no subscription, so the subscription alone does not tell that the
  // company is gone.
  if (!row.subscriptionId && !row.pendingCompanyId) {
    return 'The payment arrived after the company was deleted'
  }
  return 'The payment arrived after the checkout was closed'
}

/**
 * Applies the status the provider reported to a transaction.
 *
 * The answer of the provider is matched against the row before anything is
 * written: an answer about another order belongs to no row of ours, and the
 * reference of another order written on a row would take the place of the
 * reference of that row.
 *
 * The amount and the currency are compared exactly against the row: a payment of a
 * different amount is a failed payment, and nothing is activated for it.
 */
export async function applyGatewayStatus(
  row: GatewayTransactionRow,
  status: GatewayStatusResult,
  event: GatewayVerifiedEvent | null = null,
  options: { allowReviewRetry?: boolean; context?: TenantContext } = {},
): Promise<GatewayWebhookOutcome> {
  if (row.depositId) return { kind: 'ignored' }
  // A provider that names every attempt with a reference of its own
  // (UPayments) tells a failed attempt from a failed payment: the customer
  // may pay the same link again with another attempt, and the provider says
  // when the session is over (the payment link expired and no other attempt
  // can be made on it).
  //
  // The attempt is settled before the amount and the currency are compared.
  // An attempt that failed is never a capture: it may name another amount
  // (the amount the customer typed, the amount of a partial attempt), and a
  // difference of that kind is not a difference of money. The link of the
  // company therefore stays open after an attempt that failed: it is the one
  // open link of the sale, and closing it would let a second checkout be
  // started while the first link may still be paid.
  //
  // The rule belongs to the provider and not to the owner of the money: a
  // row of the platform is the checkout of a plan, and the customer of the
  // platform may pay it again with another attempt exactly like the customer
  // of a company pays its link again. A row of the platform therefore gets
  // the same per-attempt links as a row of a company.
  const perAttemptLink = providerTraits(row.provider).providerRefPerAttempt

  const mismatch = findPaymentMismatch(row, status)

  // The provider answered about another order. Nothing of that answer belongs
  // to this row, and the check comes before every write and before every close
  // of a link: a reference of another order written here would take the place
  // of the reference of this order, and the unique index on
  // (connectionId, providerRef) would then refuse the settlement of the other
  // order, with its payment and its entries of the ledger.
  if (status.orderRef && status.orderRef !== row.orderRef) {
    const reason =
      'The provider answered about the order ' + status.orderRef + ', not about this one'
    // A provider that names every attempt with a reference of its own
    // (UPayments) answers about one attempt of one order: an answer about
    // another order says nothing about this row, and the customer may still
    // pay this link. Nothing is written on the row, and the link stays open.
    if (!perAttemptLink) {
      await markFailed(db, row, reason, event, {
        moneyTaken: mismatch !== null && status.status === 'paid',
      })
    }
    logError(
      'api/billing/webhook',
      new Error(reason + ' (order ' + row.orderRef + ')'),
    )
    return { kind: 'mismatch', reason }
  }

  if (perAttemptLink && (status.status === 'pending' || status.status === 'failed')) {
    const terminal = status.terminal === true || event?.terminal === true
    if (terminal) {
      // The provider says that nothing will change any more: the link is
      // closed, and the money of the customer was never taken.
      await closeExpiredLink(db, row, event)
      return { kind: 'recorded', status: 'cancelled' }
    }
    if (status.status === 'pending') {
      await rememberProviderRef(db, row, status, event)
      return { kind: 'pending' }
    }
    await recordFailedAttempt(db, row, status, event)
    return { kind: 'pending' }
  }

  // The money went back: the row is flagged for a person and waits for one.
  // It is never pushed into a failure: the payment was made, and the money
  // of it came back.
  //
  // The check comes before the comparison of the amount: a partial refund
  // carries the amount of the refund and not the amount of the order, and a
  // difference of that kind is not a payment of another amount. The row keeps
  // the link of the customer, the evidence of the money is written, and the
  // sale is not charged again while a person has not settled it.
  if (status.status === 'refunded' || status.status === 'charged_back') {
    return flagRefundOrDisputeForReview(row, statusReviewEvent(status, event))
  }

  if (mismatch) {
    // The money is the customer's when the provider says the payment went
    // through and the amount is not the amount of the plan: the row is
    // flagged for a person, so the customer may not pay a second time.
    await markFailed(db, row, mismatch, event, { moneyTaken: status.status === 'paid' })
    return { kind: 'mismatch', reason: mismatch }
  }

  if (status.status === 'pending') {
    await rememberProviderRef(db, row, status, event)
    return { kind: 'pending' }
  }

  if (status.status !== 'paid') {
    // A provider that names the payment itself (Tap, MyFatoorah) has no
    // attempt of its own: a failed payment is a failed payment, and the
    // customer may pay the same invoice again.
    //
    // A provider that names every attempt with a reference of its own
    // (UPayments) never reaches this point: its attempt was settled above,
    // before the amount and the currency were compared.
    await markFailed(db, row, 'The provider reported a failed payment', event)
    return { kind: 'recorded', status: 'failed' }
  }

  // The owner of the money decides what a paid payment means. The path of the
  // platform locks the account of the plan and extends a subscription; the
  // path of a company locks the sale of the invoice and writes a payment of
  // the company. The dispatch comes before any of the work of the platform,
  // because a row of a company names no account and no subscription.
  if (row.ownerScope === 'tenant') {
    const outcome = await applyTenantSalePayment(toTenantPaymentRow(row), event, status, {
      allowReviewRetry: options.allowReviewRetry === true,
      // The person of the company that asks, when a person asks. The signed
      // webhook of the provider carries no person: the payment is then applied
      // by the system.
      context: options.context,
    })
    switch (outcome.kind) {
      case 'applied':
        return { kind: 'applied', subscriptionId: null }
      case 'duplicate':
        return { kind: 'duplicate' }
      case 'needs_review':
        return { kind: 'needs_review', reason: outcome.reason }
      case 'already_final':
        return { kind: 'already_final', status: outcome.status }
      default:
        return { kind: 'not_found' }
    }
  }

  return applyPaidPayment(row, event, status)
}

/**
 * The row of the link of a company, as the apply of a payment of a sale reads it.
 */
function toTenantPaymentRow(row: GatewayTransactionRow): TenantPaymentRow {
  return {
    id: row.id,
    orderRef: row.orderRef,
    provider: row.provider,
    providerRef: row.providerRef,
    amount: row.amount,
    currency: row.currency,
    tenantId: row.tenantId,
    saleId: row.saleId ?? null,
    createdBy: row.createdBy ?? null,
    status: row.status,
  }
}

/**
 * Applies a paid payment.
 *
 * The transition is atomic: the row only becomes a success in the same transaction that
 * extends the subscription or activates the pending company. When the apply cannot
 * happen, the row becomes `needs_review` and waits for a human; it is never a success
 * without the apply.
 */
export async function applyPaidPayment(
  row: GatewayTransactionRow,
  event: GatewayVerifiedEvent | null,
  status: GatewayStatusResult,
): Promise<GatewayWebhookOutcome> {
  if (row.depositId) return { kind: 'ignored' }
  // A row of the platform always names its account: the shape of the row is
  // held by a check of the database. The guard is here so a row that somehow
  // does not is a loud failure and never a silent one.
  const accountId = row.accountId
  if (!accountId) {
    const reason = 'The row of the payment names no account'
    await markNeedsReview(db, row, event, reason, status.providerRef)
    return { kind: 'needs_review', reason }
  }

  const outcome = await db.transaction(async (tx) => {
    // The lock order of the billing paths is
    //   accounts -> subscriptions -> tenants -> pending_companies ->
    //   gateway_transactions -> payment_deposits
    // and this path follows it, so it cannot deadlock with the company delete,
    // the subscription cron, the approval of a deposit or the admin edit of a
    // subscription.
    await tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.id, accountId))
      .for('update')

    let subscription: typeof subscriptions.$inferSelect | null = null
    if (row.subscriptionId) {
      const [found] = await tx
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, row.subscriptionId))
        .for('update')
      subscription = found ?? null
    }

    // The tenant comes after the subscription: the company delete path locks the
    // subscription before the tenant as well, so the two orders are the same.
    if (subscription?.tenantId) {
      await tx
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.id, subscription.tenantId))
        .for('update')
    }

    let pending: typeof pendingCompanies.$inferSelect | null = null
    if (row.pendingCompanyId) {
      const [found] = await tx
        .select()
        .from(pendingCompanies)
        .where(eq(pendingCompanies.id, row.pendingCompanyId))
        .for('update')
      pending = found ?? null
    }

    const [locked] = await tx
      .select()
      .from(gatewayTransactions)
      .where(eq(gatewayTransactions.id, row.id))
      .for('update')
    if (!locked) return { kind: 'not_found' as const }

    // A payment that waits for a human never leaves that state on its own: the
    // money was taken, so the row stays in the review until a person moves it.
    // A later event only records what the provider says about it.
    if (locked.status === 'needs_review') {
      await recordEventOnly(tx, locked.id, event, 'needs_review')
      return {
        kind: 'needs_review' as const,
        reason: 'The payment waits for a review',
      }
    }

    // The row moved under us: another delivery already finished it.
    if (isTerminalGatewayStatus(locked.status)) {
      // A payment that arrives after the company was deleted is money taken for a
      // plan that is gone. It waits for a human instead of being swallowed: the
      // row was cancelled because the checkout it belonged to was closed, and the
      // money still has to be settled.
      if (locked.status === 'cancelled') {
        // The checkout this payment belongs to was closed: the company it
        // paid for is gone, or a newer checkout replaced it. The trail of the
        // order says which one it was, so the person who settles the payment
        // knows what happened.
        const reason = closedCheckoutReason(locked)
        await markNeedsReview(tx, locked, event, reason, status.providerRef)
        return { kind: 'needs_review' as const, reason }
      }
      return { kind: 'already_final' as const, status: locked.status }
    }

    // Decide solely from `activation_blocked` on the FOR UPDATE locked row
    // (`events` is informational only). If true and the row is not yet
    // `success`, move to `needs_review` with no activation and no extension.
    // Never clear `activation_blocked` automatically; only a super admin may
    // clear it after manual review (that admin action is NOT in this PR).
    if (locked.activationBlocked) {
      const blockReason = locked.activationBlockedReason ?? locked.reviewReason
      const reason =
        blockReason === 'dispute'
          ? 'The payment carries a dispute flag and cannot activate without review'
          : blockReason === 'refund'
            ? 'The payment carries a refund flag and cannot activate without review'
            : 'The payment carries an activation block and cannot activate without review'
      await markNeedsReview(tx, locked, event, reason, status.providerRef)
      return { kind: 'needs_review' as const, reason }
    }

    // A payment that another payment of the same plan already covered is a duplicate:
    // it is recorded for the admin and never applied. It never credits the wallet
    // either (owner rule WSR-013).
    if (await hasCompetingPaidPayment(tx, locked, status)) {
      await markDuplicate(tx, locked, event, status)
      return { kind: 'duplicate' as const }
    }

    // A bank deposit of the same plan was approved in the same window: the
    // customer paid for the plan twice, so this payment is recorded and never
    // applied. The approval of the deposit refuses the other way round.
    const deposit = await findApprovedBankDeposit(tx, {
      subscriptionId: locked.subscriptionId,
      pendingCompanyId: locked.pendingCompanyId,
    })
    if (deposit) {
      await markDuplicate(tx, locked, event, status)
      return { kind: 'duplicate' as const }
    }

    // The pending company was activated already, by another payment or by an approved
    // bank deposit.
    if (row.pendingCompanyId && pending && pending.status === 'approved') {
      await markDuplicate(tx, locked, event, status)
      return { kind: 'duplicate' as const }
    }

    if (row.pendingCompanyId) {
      if (!pending) {
        const reason = 'The pending company of the payment is gone'
        await markNeedsReview(tx, locked, event, reason, status.providerRef)
        return { kind: 'needs_review' as const, reason }
      }
      try {
        // The activation runs in this transaction: the payment is only a success when
        // the company exists.
        await activateCompanyFromPending(
          pending,
          row.amount,
          row.periodMonths ?? 12,
          tx,
        )
      } catch (error) {
        if (error instanceof ActivationError) {
          await markNeedsReview(tx, locked, event, error.message, status.providerRef)
          return { kind: 'needs_review' as const, reason: error.message }
        }
        throw error
      }
    } else if (row.subscriptionId) {
      if (!subscription) {
        const reason = 'The subscription of the payment is gone'
        await markNeedsReview(tx, locked, event, reason, status.providerRef)
        return { kind: 'needs_review' as const, reason }
      }
      await applySubscriptionPayment(tx, subscription, row)
    }

    await tx
      .update(gatewayTransactions)
      .set({
        status: 'success',
        providerRef: providerTraits(row.provider).providerRefPerAttempt
          ? status.providerRef || locked.providerRef
          : locked.providerRef ?? status.providerRef,
        // The moment the money arrived: the time the provider confirmed, or
        // the moment of the check when it confirmed none. The crossing window
        // of the card and the bank deposit counts from here, and so does the
        // window of a duplicate payment. The creation of the row is never
        // used: an invoice may sit open for days.
        succeededAt: locked.succeededAt ?? status.paidAt ?? new Date(),
        lastEvent: lastEventValue(event?.raw ?? null),
        events: appendedEvents(eventEntry(event, 'success')),
        updatedAt: new Date(),
      })
      .where(eq(gatewayTransactions.id, row.id))

    return { kind: 'applied' as const, subscriptionId: row.subscriptionId }
  })

  if (outcome.kind === 'applied' && outcome.subscriptionId) {
    broadcastAccountChange(
      accountId,
      'account-subscription',
      'updated',
      outcome.subscriptionId,
    )
  }

  if (outcome.kind === 'duplicate') {
    logError(
      'api/billing/webhook',
      new Error(
        'Duplicate payment for order ' + row.orderRef + ': recorded for review, not applied',
      ),
    )
  }

  if (outcome.kind === 'needs_review') {
    logError(
      'api/billing/webhook',
      new Error(
        'The payment of order ' + row.orderRef + ' needs a review: ' + outcome.reason,
      ),
    )
  }

  return outcome
}

/**
 * Extends the subscription of a paid payment.
 *
 * The card payment is the whole amount, so no wallet credit is applied and the wallet
 * stays as it is.
 *
 * The paid months are never lost: the new period starts where the current one ends, so
 * a renewal on a subscription that still has six months left adds a year to those six
 * months instead of replacing them.
 */
async function applySubscriptionPayment(
  tx: ActivationTx,
  subscription: typeof subscriptions.$inferSelect,
  row: GatewayTransactionRow,
): Promise<void> {
  const now = new Date()
  const months = row.periodMonths && row.periodMonths > 0 ? row.periodMonths : 12

  const currentEnd = subscription.currentPeriodEnd
    ? new Date(subscription.currentPeriodEnd)
    : null
  const renewing = !!currentEnd && currentEnd.getTime() > now.getTime()
  const base = renewing ? (currentEnd as Date) : now
  const periodEnd = addMonths(base, months)
  const periodStart =
    renewing && subscription.currentPeriodStart
      ? new Date(subscription.currentPeriodStart)
      : now

  const plan = await getCurrentPlan(tx)

  await tx
    .update(subscriptions)
    .set({
      status: 'active',
      planId: plan.id,
      billingCycle: 'yearly',
      lastPaymentAt: now,
      // The amount that was paid is snapshotted, so a receipt can name what was
      // charged even after the plan price changes.
      subscribedPriceYearly: row.amount,
      priceLockedAt: now,
      // A card payment is a payment: the subscription was paid for.
      isPaid: true,
      // The plan is paid for, so it does not stop at the end of the period any more.
      cancelAtPeriodEnd: false,
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
      updatedAt: now,
    })
    .where(eq(subscriptions.id, subscription.id))

  await tx
    .update(tenants)
    .set({
      status: 'active',
      plan: 'standard',
      lockedAt: null,
      lockedReason: null,
      deletionScheduledAt: null,
      planExpiresAt: planExpiresAtFor('active', periodEnd),
      updatedAt: now,
    })
    .where(eq(tenants.id, subscription.tenantId))
}

/** The same day of the month, months later. The day is clamped in a shorter month. */
function addMonths(base: Date, months: number): Date {
  const result = new Date(base.getTime())
  const day = result.getDate()
  result.setMonth(result.getMonth() + months)
  if (result.getDate() < day) result.setDate(0)
  return result
}

/**
 * A payment is a duplicate when another successful payment for the same subscription or
 * pending company covers the same window.
 *
 * The window is the same in both directions: two checkouts that race each other are
 * minutes apart, and the older one may be confirmed first. A row of another owner or of
 * another connection never makes a payment a duplicate.
 */
async function hasCompetingPaidPayment(
  tx: ActivationTx,
  row: typeof gatewayTransactions.$inferSelect,
  status: GatewayStatusResult,
): Promise<boolean> {
  const target = row.subscriptionId
    ? eq(gatewayTransactions.subscriptionId, row.subscriptionId)
    : row.pendingCompanyId
      ? eq(gatewayTransactions.pendingCompanyId, row.pendingCompanyId)
      : null
  if (!target) return false

  // The moment the money of this payment arrived. It is the time the provider
  // confirmed, or the moment of the check when the provider names none. The
  // creation of the row is never used: a checkout of three days ago that was
  // paid an hour ago is a payment of an hour ago.
  const paidAt = (status.paidAt ?? new Date()).toISOString()

  // The rows that may compete with this payment. The connection itself is
  // never compared: two connectors of the same environment are two ways of
  // paying for the same plan.
  const scope = competingConnectionCondition(row)
  if (!scope) return false

  const [other] = await tx
    .select({ id: gatewayTransactions.id })
    .from(gatewayTransactions)
    .where(
      and(
        // The row itself is never the other payment.
        ne(gatewayTransactions.id, row.id),
        eq(gatewayTransactions.status, 'success'),
        // The decision never crosses an owner.
        eq(gatewayTransactions.ownerScope, row.ownerScope),
        scope,
        target,
        // Two payments of the same plan are one payment taken twice when their
        // money arrived at the same time: computed in SQL on timestamptz columns
        // so PostgreSQL session TimeZone never shifts the window.
        sql`abs(extract(epoch from (COALESCE(${gatewayTransactions.succeededAt}, ${gatewayTransactions.createdAt}) - ${paidAt}::timestamptz))) <= ${DUPLICATE_PAYMENT_WINDOW_HOURS * 3600}`,
      ),
    )
    .limit(1)

  return !!other
}

/**
 * The rows that may compete with a payment.
 *
 * The comparison never crosses an owner, and it never crosses an
 * environment: the sandbox and the live environment are two environments,
 * and a payment of one of them is never a payment taken twice in the other
 * one.
 *
 * The connection itself is not compared: the platform may pay with more than
 * one connector, and a payment of MyFatoorah competes with a payment of Tap
 * of the same environment. The rows of the sandbox compete with the rows of
 * the sandbox, whichever name the connection carries ('test' is the old
 * name of the sandbox).
 */
function competingConnectionCondition(row: {
  ownerScope: GatewayOwnerScope
  tenantId: string | null
  connectionId: string
}): SQL | undefined {
  if (row.ownerScope === 'platform') {
    const parsed = parsePlatformConnectionId(row.connectionId)
    const mode = parsed?.mode ?? connectionIdMode(row.connectionId) ?? 'sandbox'
    return inArray(
      gatewayTransactions.connectionId,
      platformConnectionIdsForMode(mode),
    )
  }

  // A company pays with its own account: the payments of another company
  // never compete with it, and only the payments of the same environment do.
  const mode = connectionIdMode(row.connectionId)
  const sameEnvironment =
    mode === null
      ? eq(gatewayTransactions.connectionId, row.connectionId)
      : or(
          like(gatewayTransactions.connectionId, '%:' + mode),
          ...(mode === 'sandbox'
            ? [like(gatewayTransactions.connectionId, '%:test')]
            : []),
        )

  const tenantId = row.tenantId
  const sameTenant =
    tenantId === null
      ? isNull(gatewayTransactions.tenantId)
      : eq(gatewayTransactions.tenantId, tenantId)

  return and(sameTenant, sameEnvironment)
}

/**
 * A payment only counts when it carries exactly what the order was created for.
 * A missing amount is a mismatch too: without it nothing shows what was paid.
 *
 * The currency of the invoice is compared with the currency of the row. A provider
 * that names no currency for the invoice names a mismatch: a payment whose currency
 * cannot be read is never a payment of the plan.
 */
export function findPaymentMismatch(
  row: { amount: string; currency: string },
  status: { amount: string; currency: string | null; baseCurrency?: string | null },
): string | null {
  // The amount of an invoice is in the base currency of the account of the
  // merchant. When that currency is not the currency of our own order, the
  // amount is not our money, whatever the provider shows on its page.
  const baseCurrency = status.baseCurrency ?? null
  // A payment whose currency cannot be read is never a payment of the plan:
  // the provider named no currency and the account declares none.
  if (!baseCurrency && !status.currency) {
    return 'Currency mismatch: expected ' + row.currency + ', got none'
  }
  if (baseCurrency && baseCurrency !== row.currency) {
    return 'Base currency mismatch: expected ' + row.currency + ', got ' + baseCurrency
  }
  // A currency the provider names in a field of its own has to be the currency
  // of the order as well.
  if (status.currency && status.currency !== row.currency) {
    return 'Currency mismatch: expected ' + row.currency + ', got ' + status.currency
  }
  try {
    if (compareMoneyExact(row.amount, status.amount) !== 0) {
      return 'Amount mismatch: expected ' + row.amount + ', got ' + status.amount
    }
  } catch {
    return 'Amount mismatch: expected ' + row.amount + ', got ' + status.amount
  }
  return null
}

/** The client that can write a gateway transaction row: the pool or a transaction. */
type GatewayRowWriter = Pick<typeof db, 'update'>

/**
 * A writer that may also open a transaction of its own.
 *
 * The path that flags a row of a company for a person has to take the lock of
 * the sale before it writes, and the lock lives in a transaction: the client
 * that writes the row is the pool, and the pool opens the transaction.
 */
type GatewayRowSession = GatewayRowWriter & {
  transaction: <T>(fn: (tx: GatewayRowWriter) => Promise<T>) => Promise<T>
}

/** Whether the writer can open a transaction of its own. */
function canOpenTransaction(client: unknown): client is GatewayRowSession {
  return (
    typeof client === 'object' &&
    client !== null &&
    typeof (client as { transaction?: unknown }).transaction === 'function'
  )
}

/** One entry of the audit trail of a transaction. */
function eventEntry(
  event: GatewayVerifiedEvent | null,
  outcome: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    at: new Date().toISOString(),
    eventCode: event?.eventCode ?? null,
    outcome,
    ...extra,
  }
}

/**
 * Records a failed payment. Nothing is activated.
 *
 * The state of the row is conditional on its status: a payment that is
 * already settled, or that waits for a human, is never pushed into a failure
 * by a late answer.
 *
 * The evidence that the money of the customer was taken is written on the row
 * whatever its state is, as long as the row was never settled. A link that
 * was closed and was paid anyway carries the money of the customer, and the
 * sale of that link may not be charged a second time because of it.
 */
async function markFailed(
  client: GatewayRowWriter,
  row: {
    id: string
    orderRef: string
    ownerScope?: GatewayOwnerScope
    tenantId?: string | null
    saleId?: string | null
  },
  reason: string,
  event: GatewayVerifiedEvent | null,
  options: { moneyTaken?: boolean } = {},
): Promise<void> {
  const writeState = async (writer: GatewayRowWriter): Promise<number> => {
    const updated = await writer
      .update(gatewayTransactions)
      .set({
        status: 'failed',
        lastEvent: lastEventValue(event?.raw ?? null),
        events: appendedEvents(eventEntry(event, 'failed')),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(gatewayTransactions.id, row.id),
          notInArray(gatewayTransactions.status, [
            ...TERMINAL_GATEWAY_STATUSES,
            ...REVIEW_GATEWAY_STATUSES,
          ]),
        ),
      )
      .returning({ id: gatewayTransactions.id })
    return updated.length
  }

  /**
   * The evidence that the money of the customer was taken.
   *
   * A payment that was taken and granted nothing is flagged for a person: the
   * money of the customer is there and no plan was given for it, so the
   * customer may not pay a second time for the same plan.
   *
   * The flag is written on a closed row as well: the row of a link that was
   * cancelled and was paid anyway keeps the evidence of the money that was
   * taken, and the sale of that link is never charged again because of it.
   */
  const writeEvidence = async (writer: GatewayRowWriter): Promise<number> => {
    const updated = await writer
      .update(gatewayTransactions)
      .set({
        reviewRequired: true,
        reviewReason: sql`coalesce(${gatewayTransactions.reviewReason}, ${reason})`,
        reviewFlaggedAt: sql`coalesce(${gatewayTransactions.reviewFlaggedAt}, now())`,
        lastEvent: lastEventValue(event?.raw ?? null),
        events: appendedEvents(eventEntry(event, 'capture_taken', { reason })),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(gatewayTransactions.id, row.id),
          // A row that was settled carries no money to settle: the money of
          // the customer is already on the sale, or it came back.
          notInArray(gatewayTransactions.status, [
            'success',
            'duplicate',
            'refunded',
            'charged_back',
          ]),
        ),
      )
      .returning({ id: gatewayTransactions.id })
    return updated.length
  }

  const saleId = row.ownerScope === 'tenant' ? (row.saleId ?? null) : null
  const tenantId = row.tenantId ?? null
  if (saleId && tenantId && canOpenTransaction(client)) {
    // The row of a company is written under the lock of its sale: the flag
    // of the row says whether the sale may be charged again, and the path
    // that issues a link of the sale reads the very same flag under the very
    // same lock. Without it, a link that is created at the same moment as
    // the flag may be created with the money that was already taken.
    //
    // The other links of the sale are suspended in the same transaction: a
    // sale may only be paid once, and a link that is still open while the
    // money of another link is waiting for a person would take the money of
    // the customer a second time.
    await client.transaction(async (tx) => {
      await lockSaleForPayment(tx, tenantId, saleId)

      // The evidence is written first, and the other links of the sale are
      // suspended only when the evidence was really written: a write that
      // touched no row (the money of this row was already settled on it)
      // leaves the other links of the sale alone.
      const evidence = options.moneyTaken ? await writeEvidence(tx) : 0
      await writeState(tx)

      if (evidence > 0) {
        // The webhook of the provider carries no person: the system settles
        // the money of the customer, and it sees every branch of the company.
        await suspendOtherOpenLinks(
          tx,
          tenantId,
          saleId,
          row.id,
          systemTenant(tenantId, 'the webhook of the provider settles the money of the customer'),
        )
      }
    })
  } else {
    if (options.moneyTaken) await writeEvidence(client)
    await writeState(client)
  }

  logError('api/billing/webhook', new Error(reason + ' for order ' + row.orderRef))
}

/**
 * Records the failure of one attempt of a payment of a company.
 *
 * The row stays open: a provider that names every attempt with a reference
 * of its own (UPayments) lets the customer pay the same link again after an
 * attempt failed, and the link is the one open link of the sale. Closing it
 * would let a second checkout be started for a link the customer may still
 * pay.
 *
 * The money of the customer was not taken, so the row is not flagged for a
 * person: the trail of the row keeps the failure of the attempt.
 */
async function recordFailedAttempt(
  client: GatewayRowWriter,
  row: { id: string; orderRef: string },
  status: GatewayStatusResult,
  event: GatewayVerifiedEvent | null,
): Promise<void> {
  await client
    .update(gatewayTransactions)
    .set({
      // The state of the row does not change: it is still open.
      lastCheckedStatus: 'failed',
      lastEvent: lastEventValue(event?.raw ?? null),
      events: appendedEvents(
        eventEntry(event, 'attempt_failed', {
          reason: 'The attempt failed',
          providerStatus: status.providerStatus ?? null,
        }),
      ),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(gatewayTransactions.id, row.id),
        eq(gatewayTransactions.status, 'pending'),
      ),
    )
}

/**
 * Closes a link of a company whose session is over.
 *
 * The provider says that nothing will change any more: the payment link
 * expired and no other attempt can be made on it. The link is closed, and
 * the money of the customer was never taken.
 *
 * A row that waits for a person is never closed: the money of the customer
 * is there, and only a person may settle it. The flag of the review is the
 * authority, and the status of the review is the second way of naming the
 * same rows, for the rows that were parked before the flag existed.
 */
async function closeExpiredLink(
  client: GatewayRowWriter,
  row: { id: string; orderRef: string },
  event: GatewayVerifiedEvent | null,
): Promise<void> {
  await client
    .update(gatewayTransactions)
    .set({
      status: 'cancelled',
      lastCheckedStatus: 'failed',
      lastEvent: lastEventValue(event?.raw ?? null),
      events: appendedEvents(
        eventEntry(event, 'expired', {
          reason: 'The provider says that no further attempt can be made',
        }),
      ),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(gatewayTransactions.id, row.id),
        isNull(gatewayTransactions.paymentId),
        notInArray(gatewayTransactions.status, [
          'success',
          'duplicate',
          'refunded',
          'charged_back',
          'needs_review',
        ]),
        // The flag of the review is the authority: a row that carries it
        // waits for a person, and a link that nobody paid is not it.
        eq(gatewayTransactions.reviewRequired, false),
      ),
    )
}

/**
 * Records a payment that another payment already covered.
 *
 * The write is conditional on the status of the row, so a row that was settled in
 * the meantime is never turned into a duplicate.
 */
async function markDuplicate(
  client: GatewayRowWriter,
  row: typeof gatewayTransactions.$inferSelect,
  event: GatewayVerifiedEvent | null,
  status: GatewayStatusResult,
): Promise<void> {
  await client
    .update(gatewayTransactions)
    .set({
      status: 'duplicate',
      providerRef: providerTraits(row.provider).providerRefPerAttempt
        ? status.providerRef || row.providerRef
        : row.providerRef ?? status.providerRef,
      lastEvent: lastEventValue(event?.raw ?? null),
      events: appendedEvents(eventEntry(event, 'duplicate')),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(gatewayTransactions.id, row.id),
        notInArray(gatewayTransactions.status, [
          ...TERMINAL_GATEWAY_STATUSES,
          ...REVIEW_GATEWAY_STATUSES,
        ]),
      ),
    )
}

/**
 * Records a payment that was paid but cannot be applied.
 *
 * The row waits for a human. It is never a success: money that was taken without a
 * plan is money that has to be settled by a person.
 *
 * A row that is already a success (or refunded, or charged back) is never pushed
 * back into the review.
 */
export async function markNeedsReview(
  client: GatewayRowWriter,
  row: { id: string; orderRef: string; provider?: string },
  event: GatewayVerifiedEvent | null,
  reason: string,
  // The reference of the attempt the provider confirmed as paid, from the
  // server-to-server status. It wins over the webhook's reference.
  paidRef: string | null = null,
): Promise<void> {
  const confirmedRef = paidRef || event?.providerRef || null
  // A provider that names every attempt (UPayments) records the attempt that
  // was paid, so the person who settles the payment refunds the right one.
  const perAttempt =
    row.provider !== undefined &&
    providerTraits(row.provider as GatewayProvider).providerRefPerAttempt
  await client
    .update(gatewayTransactions)
    .set({
      status: 'needs_review',
      // The reference of the provider is written when the row carries none:
      // a person who settles the payment needs to know which attempt it
      // was. A reference that is already written is never replaced.
      providerRef:
        perAttempt && confirmedRef
          ? confirmedRef
          : sql`coalesce(${gatewayTransactions.providerRef}, ${confirmedRef})`,
      // The row is flagged for the person who settles it, and the reason is
      // written where the admin reads it: the trail of the order keeps the
      // newest events only, so the reason of a payment that arrives late
      // would be lost there.
      reviewRequired: true,
      reviewReason: sql`coalesce(${gatewayTransactions.reviewReason}, ${reason})`,
      reviewFlaggedAt: sql`coalesce(${gatewayTransactions.reviewFlaggedAt}, now())`,
      lastEvent: lastEventValue(event?.raw ?? null),
      events: appendedEvents(eventEntry(event, 'needs_review', { reason })),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(gatewayTransactions.id, row.id),
        notInArray(gatewayTransactions.status, [
          'success',
          'duplicate',
          'refunded',
          'charged_back',
        ]),
      ),
    )

  logError(
    'api/billing/webhook',
    new Error('The payment of order ' + row.orderRef + ' needs a review: ' + reason),
  )
}

/**
 * Writes the provider reference of a payment that had none yet.
 *
 * The write is conditional on the status of the row: a payment that is settled or
 * that waits for a human is not touched by a late answer, and the provider
 * reference that is already written is never replaced.
 */
async function rememberProviderRef(
  client: GatewayRowWriter,
  row: { id: string; providerRef: string | null },
  status: GatewayStatusResult,
  event: GatewayVerifiedEvent | null,
): Promise<void> {
  await client
    .update(gatewayTransactions)
    .set({
      providerRef: sql`coalesce(${gatewayTransactions.providerRef}, ${status.providerRef})`,
      lastEvent: lastEventValue(event?.raw ?? null),
      events: appendedEvents(eventEntry(event, 'pending')),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(gatewayTransactions.id, row.id),
        notInArray(gatewayTransactions.status, [
          ...TERMINAL_GATEWAY_STATUSES,
          ...REVIEW_GATEWAY_STATUSES,
        ]),
      ),
    )
}

/**
 * Flags a transaction for manual review when a verified refund or dispute arrives.
 *
 * Any verified refund or dispute event — regardless of provider status (CANCELED,
 * PENDING, WON, REFUNDED, LOST, etc.) — atomically sets `activation_blocked = true`,
 * `activation_blocked_reason`, `activation_blocked_at = now()`, and
 * `review_required = true` without ever changing `status`.
 *
 * `activation_blocked` is never cleared automatically; only a super admin may
 * clear it after manual review (that admin action is NOT in this PR).
 *
 * `events` and `last_event` are informational only: only fields covered by the
 * webhook signature plus our own received time are persisted there.
 */
async function flagRefundOrDisputeForReview(
  row: GatewayTransactionRow,
  event: GatewayVerifiedEvent,
): Promise<GatewayWebhookOutcome> {
  const receivedAt = new Date().toISOString()
  const isRefund = event.kind === 'refund'
  const reason = isRefund ? 'refund' : 'dispute'
  const providerStatus = isRefund ? (event.refundStatus ?? null) : (event.disputeStatus ?? null)

  const entry = isRefund
    ? {
        at: receivedAt,
        eventCode: event.eventCode,
        outcome: reason,
        refundId: event.refundId ?? null,
        amount: event.refundAmount ?? event.amount ?? null,
        referencedInvoiceId: event.providerRef ?? null,
        providerStatus,
      }
    : {
        at: receivedAt,
        eventCode: event.eventCode,
        outcome: reason,
        disputeId: event.disputeId ?? null,
        providerStatus,
        invoiceId: event.providerRef ?? null,
        orderRef: event.orderRef ?? null,
      }

  const signedLastEvent = {
    receivedAt,
    eventCode: event.eventCode,
    Data:
      event.signedData ??
      (isRefund
        ? {
            Refund: {
              Id: event.refundId ?? null,
              Status: event.refundStatus ?? null,
            },
            Amount: {
              ValueInBaseCurrency: event.refundAmount ?? event.amount ?? null,
            },
            ReferencedInvoice: {
              Id: event.providerRef ?? null,
            },
          }
        : {
            Dispute: {
              DisputeTransactionId: event.disputeId ?? null,
              Status: event.disputeStatus ?? null,
            },
            Invoice: {
              Id: event.providerRef ?? null,
              ExternalIdentifier: event.orderRef ?? null,
            },
          }),
  }

  const write = async (
    writer: GatewayRowWriter,
  ): Promise<{ status: string } | undefined> => {
    const [flagged] = await writer
      .update(gatewayTransactions)
      .set({
        reviewRequired: true,
        // The first reason is the one that stays: a dispute that arrives
        // after a refund never erases the reason of the refund, and the moment
        // of the first flag is the moment the payment was flagged.
        reviewReason: sql`coalesce(${gatewayTransactions.reviewReason}, ${reason})`,
        reviewFlaggedAt: sql`coalesce(${gatewayTransactions.reviewFlaggedAt}, now())`,
        activationBlocked: true,
        activationBlockedReason: sql`coalesce(${gatewayTransactions.activationBlockedReason}, ${reason})`,
        activationBlockedAt: sql`coalesce(${gatewayTransactions.activationBlockedAt}, now())`,
        lastEvent: lastEventValue(signedLastEvent),
        events: appendedEvents(entry),
        updatedAt: new Date(),
      })
      .where(eq(gatewayTransactions.id, row.id))
      .returning({ status: gatewayTransactions.status })
    return flagged
  }

  // The flag of a row says whether its sale may be charged again: the path
  // that issues a link of the sale reads the very same flag, and it reads it
  // under the lock of the sale. A flag that is written without the lock may
  // land after a link was already issued for the money that is not settled.
  //
  // The row of a company is therefore flagged under the lock of its sale. A
  // row of the platform names no sale and keeps the plain write.
  const saleId = row.ownerScope === 'tenant' ? (row.saleId ?? null) : null
  const tenantId = row.tenantId ?? null

  const updated = row.depositId && tenantId
    ? await (await import('./tenant-deposit-payment')).underGatewayDepositLock(tenantId, row.depositId, write)
    : saleId && tenantId && canOpenTransaction(db)
      ? await db.transaction(async (tx) => {
          await lockSaleForPayment(tx, tenantId, saleId)

          const written = await write(tx)

          // The money of the customer was taken and came back: the sale may
          // not be charged a second time while a person has not settled it.
          // The other links of the sale are suspended in the very same
          // transaction and under the very same lock: a link that stayed open
          // would take the money of the customer again.
          if (written) {
            await suspendOtherOpenLinks(
              tx,
              tenantId,
              saleId,
              row.id,
              systemTenant(tenantId, 'the webhook of the provider settles the money of the customer'),
            )
          }

          return written
        })
      : await write(db)

  if (!updated) {
    return { kind: 'not_found' }
  }

  const logMessage = isRefund
    ? 'Refund event received; flagged for manual review'
    : 'Dispute event received; flagged for manual review'
  logError('api/billing/webhook', new Error(logMessage + ' for order ' + row.orderRef))
  return { kind: 'recorded', status: updated.status }
}

/**
 * Writes the event into the audit trail without changing the status of the row.
 *
 * The events are appended in the database, so a writer that read the row a moment
 * ago can never erase the events of a writer that was faster.
 */
async function recordEventOnly(
  client: GatewayRowWriter,
  rowId: string,
  event: GatewayVerifiedEvent | null,
  outcome: string,
): Promise<void> {
  await client
    .update(gatewayTransactions)
    .set({
      lastEvent: lastEventValue(event?.raw ?? null),
      events: appendedEvents(eventEntry(event, outcome)),
      updatedAt: new Date(),
    })
    .where(eq(gatewayTransactions.id, rowId))
}
