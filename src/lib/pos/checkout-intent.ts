/**
 * Checkout intent for the POS (station 1.10, revision K1).
 *
 * The POS sends a sale or a return to `POST /api/sales` with an `Idempotency-Key` header. The
 * server records the key with the request body and replays the stored response when the same key
 * arrives again, so a lost response must never be retried with a different key or a rebuilt body.
 *
 * This module owns that contract on the client:
 * - the key is minted when the cart starts, not when Pay is pressed;
 * - the key AND the exact request body are persisted before the first send, so an unknown outcome
 *   can be retried with the very same request;
 * - a pending attempt is scoped by tenant, user and kind. Only non-restaurant attempts expire after 24 h;
 * - the state of the attempt says what may happen next: a new key is minted only when there is no
 *   stored attempt, after an explicit discard, or after a request that certainly did not commit;
 * - the response is classified so the caller knows whether to keep the intent, drop it, or ask the
 *   cashier to discard it.
 *
 * The module is pure logic: no React, no globals except `window.sessionStorage` (injectable) and
 * the clock (injectable), so it can be unit tested.
 *
 * Client components import this module, so it imports nothing of the server: the unit
 * identity of a checkout (station 6.1, 018 T091) is read with the pure decimal helpers only,
 * and the code of a refusal with the pure reader of `@/lib/pos/refusal`.
 */

import { readRefusalCode } from '@/lib/pos/refusal'
import {
  exactDecimalToString,
  formatConversionFactor,
  parseConversionFactor,
  parseExactDecimal,
} from '@/lib/uom/decimal'
import { hasOwnKey, UOM_METADATA_KEYS } from '@/lib/uom/snapshot'

export type CheckoutIntentKind = 'sale' | 'return'

/**
 * The state of a stored attempt:
 * - `sending`: the request was persisted and sent, no outcome was recorded yet;
 * - `unknown`: the outcome is unknown, the very same request must be sent again;
 * - `conflict`: the key was used with another request, only the cashier may clear the attempt.
 */
export type CheckoutAttemptState = 'sending' | 'unknown' | 'conflict'

/** The scope of an intent: one tenant, one user, one kind of checkout. */
export interface CheckoutScope {
  billId?:string
  tenantId: string
  userId: string
  kind: CheckoutIntentKind
}

/** A key minted for a checkout, before any request exists. */
export interface CheckoutIntent extends CheckoutScope {
  key: string
  /**
   * The stable id of the checkout this intent belongs to.
   *
   * The id is minted when the cart starts and lives as long as the cart is edited. It is
   * renewed only when the cart is reset. The recovery of an earlier attempt uses it to
   * know whether the stored attempt is the checkout that is on screen: the payment fields
   * of the dialog may change between the first send and the resend, so the body of the
   * request alone cannot answer that question (station 1.10, R1).
   */
  checkoutId: string
}

/** A persisted request: the key plus the exact endpoint and body that were sent with it. */
export interface CheckoutAttempt extends Omit<CheckoutIntent, 'checkoutId'> {
  /**
   * The id of the checkout the attempt belongs to.
   *
   * It is absent in an attempt that was stored by an older client: such an attempt is
   * matched with the body of the request instead (see {@link attemptMatchesCheckout}).
   */
  checkoutId?: string
  method?: 'POST' | 'PUT' | 'DELETE'
  endpoint: string
  body: unknown
  startedAt: number
  /** The state of the attempt; see {@link CheckoutAttemptState}. */
  state: CheckoutAttemptState
}

/**
 * How the caller must react to a response:
 * - `done`: the write is committed (original or replay), the intent can be cleared;
 * - `retry-same`: the outcome is unknown, the very same request must be sent again;
 * - `conflict`: the key was used with a different request, only the cashier can discard it;
 * - `rejected`: the request was refused, the cashier fixes the cart and sends again.
 */
export type CheckoutOutcome = 'done' | 'retry-same' | 'conflict' | 'rejected'

/** The subset of `Storage` this module uses. */
export interface CheckoutStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/** The clock, injectable so the expiry can be tested. */
export interface CheckoutClock {
  now(): number
}

export interface CheckoutOptions {
  /** Storage to use. Pass `null` to run without storage. Defaults to `window.sessionStorage`. */
  storage?: CheckoutStorage | null
  /** Clock to use. Defaults to `Date.now`. */
  clock?: CheckoutClock
}

export const CHECKOUT_STORAGE_PREFIX = 'pospay:checkout-intent'
export const CHECKOUT_SETTLED_PREFIX = 'pospay:checkout-settled'
export const CHECKOUT_ATTEMPT_TTL_MS = 24 * 60 * 60 * 1000
export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key'
export const IDEMPOTENT_REPLAY_HEADER = 'Idempotent-Replay'

/** How many settled keys of a scope are remembered. */
const SETTLED_KEYS_LIMIT = 10

/** The storage key of an intent. */
export function checkoutStorageKey(scope: CheckoutScope): string {
  return `${CHECKOUT_STORAGE_PREFIX}:${scope.tenantId}:${scope.userId}:${scope.kind}` + (scope.billId ? ":bill:"+encodeURIComponent(scope.billId) : "")
}

/** The storage key of the settled keys of a scope. */
export function checkoutSettledStorageKey(scope: CheckoutScope): string {
  return `${CHECKOUT_SETTLED_PREFIX}:${scope.tenantId}:${scope.userId}:${scope.kind}` + (scope.billId ? ":bill:"+encodeURIComponent(scope.billId) : "")
}

/**
 * A fresh idempotency key. `crypto.randomUUID` when the runtime has it, a v4 UUID built from
 * `crypto.getRandomValues` otherwise.
 */
export function createIdempotencyKey(): string {
  const cryptoRef: Crypto | undefined = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined

  if (cryptoRef && typeof cryptoRef.randomUUID === 'function') {
    return cryptoRef.randomUUID()
  }

  const bytes = new Uint8Array(16)
  if (cryptoRef && typeof cryptoRef.getRandomValues === 'function') {
    cryptoRef.getRandomValues(bytes)
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256)
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80

  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-')
}

/**
 * The intent of a checkout that is starting.
 *
 * The key of a pending attempt of the same scope is kept, so a retry of the same checkout
 * reuses it; otherwise a new key is minted. The id of the checkout is always new: a checkout
 * that starts now is a checkout of its own, even when an earlier attempt of the same cashier
 * is still pending (station 1.10, R1).
 */
export function beginIntent(scope: CheckoutScope, options?: CheckoutOptions): CheckoutIntent {
  const pending = getPendingAttempt(scope, options)
  return {
    key: pending ? pending.key : createIdempotencyKey(),
    checkoutId: createIdempotencyKey(),
    tenantId: scope.tenantId,
    userId: scope.userId,
    kind: scope.kind,
    ...(scope.billId && {billId:scope.billId}),
  }
}

/**
 * Persists the intent with the exact endpoint and body of the request, before the first send.
 * The attempt starts in the state `sending`: the request is on its way, no outcome is known.
 * Returns `false` when the storage is missing or refuses the write: the caller must not send the
 * request in that case.
 */
export function persistAttempt(
  intent: CheckoutIntent,
  { endpoint, body, method }: { endpoint: string; body: unknown; method?: CheckoutAttempt['method'] },
  options?: CheckoutOptions
): boolean {
  const storage = resolveStorage(options)
  if (!storage) return false

  const record: CheckoutAttempt = {
    key: intent.key,
    checkoutId: intent.checkoutId,
    tenantId: intent.tenantId,
    userId: intent.userId,
    kind: intent.kind,
    ...(intent.billId && {billId:intent.billId}),
    ...(method && {method}),
    endpoint,
    body,
    startedAt: resolveClock(options).now(),
    state: 'sending',
  }

  return writeAttempt(storage, record)
}

/**
 * The stored attempt of a scope, or `null` when there is none. An expired non-restaurant attempt (older than 24 h)
 * and an attempt of another tenant or user are removed and ignored.
 */
export function getPendingAttempt(scope: CheckoutScope, options?: CheckoutOptions): CheckoutAttempt | null {
  const storage = resolveStorage(options)
  if (!storage) return null

  const record = readAttempt(storage, checkoutStorageKey(scope))
  if (!record) return null

  const expired = resolveClock(options).now() - record.startedAt > CHECKOUT_ATTEMPT_TTL_MS
  const otherScope =
    record.tenantId !== scope.tenantId ||
    record.userId !== scope.userId ||
    record.kind !== scope.kind || record.billId !== scope.billId

  // Never erase the only evidence of a potentially committed restaurant payment.
  if ((expired && !restaurantPayment(record) && !isSplitAttempt(record) && !protectedTerminalCheckout(record)) || otherScope) {
    removeAttempt(storage, checkoutStorageKey(scope))
    return null
  }

  return record
}

/**
 * The stored attempt of a scope, marked as `unknown`.
 *
 * The outcome of a request that is still marked `sending` is not known (the page was reloaded
 * while the request was in flight), so the attempt is treated as unknown from now on.
 */
export function markAttemptUnknown(scope: CheckoutScope, options?: CheckoutOptions): CheckoutAttempt | null {
  const storage = resolveStorage(options)
  if (!storage) return null

  const record = readAttempt(storage, checkoutStorageKey(scope))
  if (!record) return null

  if (
    record.tenantId !== scope.tenantId ||
    record.userId !== scope.userId ||
    record.kind !== scope.kind || record.billId !== scope.billId
  ) {
    removeAttempt(storage, checkoutStorageKey(scope))
    return null
  }

  const updated: CheckoutAttempt = { ...record, state: 'unknown' }
  writeAttempt(storage, updated)
  return updated
}

/**
 * Records the outcome of a request on the stored attempt:
 * - `done` and `rejected` clear the attempt (the write is settled: it committed or it never
 *   happened, so the next checkout may mint a new key);
 * - `retry-same` marks the attempt as `unknown` (the same request must be sent again);
 * - `conflict` marks the attempt as `conflict` (only the cashier may clear it).
 */
export function recordOutcome(
  scope: CheckoutScope,
  outcome: CheckoutOutcome,
  options?: CheckoutOptions
): void {
  if (outcome === 'done' || outcome === 'rejected') {
    settleIntent(scope, options)
    return
  }

  setAttemptState(scope, outcome === 'conflict' ? 'conflict' : 'unknown', options)
}

/** Writes a new state on the stored attempt of a scope. */
export function setAttemptState(
  scope: CheckoutScope,
  state: CheckoutAttemptState,
  options?: CheckoutOptions
): void {
  const storage = resolveStorage(options)
  if (!storage) return

  const record = readAttempt(storage, checkoutStorageKey(scope))
  if (!record) return

  if (
    record.tenantId !== scope.tenantId ||
    record.userId !== scope.userId ||
    record.kind !== scope.kind || record.billId !== scope.billId
  ) {
    removeAttempt(storage, checkoutStorageKey(scope))
    return
  }

  writeAttempt(storage, { ...record, state })
}

/**
 * Removes the stored attempt of a scope. Called after a success, an explicit cancel or a cleared cart.
 *
 * The key of the dropped attempt is remembered as settled: it must not be used again with
 * another body, the server would answer 422 (station 1.10, F1).
 *
 * An attempt that may not be released is kept: the evidence of a split part and the
 * evidence of a restaurant payment that was sent are never dropped here (see
 * {@link releasableAttempt}).
 */
export function clearIntent(scope: CheckoutScope, options?: CheckoutOptions): void {
  const pending = getPendingAttempt(scope, options)
  if (pending && !releasableAttempt(pending)) return
  settleIntent(scope, options)
}

/**
 * True when the cashier may release the stored attempt: the checkout is dropped and
 * the next one may start with a new key.
 *
 * - A split part is released through its own flow (the split panel of the bill), so it
 *   is never released here.
 * - The evidence of a restaurant payment that was sent is never dropped: the sale may
 *   have committed without the cashier knowing it.
 * - An ordinary (non-split) terminal attempt is released: the server holds the state of
 *   the attempt, so the cashier may drop the client evidence when the terminal refused
 *   the charge (the attempt is declined or compensated) or when the attempt is not
 *   there at all.
 */
export function releasableAttempt(attempt: CheckoutAttempt): boolean {
  if (isSplitAttempt(attempt)) return false
  if (restaurantPayment(attempt)) return protectedTerminalCheckout(attempt)
  return true
}

function settleIntent(scope: CheckoutScope, options?: CheckoutOptions): void {
  const storage = resolveStorage(options)
  if (!storage) return
  markSettledKey(storage, scope)
  removeAttempt(storage, checkoutStorageKey(scope))
}

/**
 * The codes of a 422 that the screen treats as the conflict of the key.
 *
 * In this client a conflict keeps the earlier attempt and blocks the next
 * payment until the cashier reviews it: it is the answer to a key that was
 * used with a different request, and nothing else. Every other coded 422 is a
 * refusal of the request: the server wrote nothing, the attempt is cleared and
 * the code's own sentence is shown, as a 409 already is (Carbon round 5, #3).
 * IDEMPOTENCY_CONFLICT and a 422 without a code are handled before this list.
 */
export const CONFLICT_422_CODES: ReadonlySet<string> = new Set([
  // The split terminal answers a key reused with other terms with this code.
  'SPLIT_TERMS',
])

/**
 * How the caller must react to a response status.
 * - 2xx with a readable body that carries the id of the sale: `done`;
 * - 2xx whose body could not be read, or that carries no sale id: `retry-same` (the write
 *   may have committed, so the attempt stays pending);
 * - no response at all (network error), 5xx, 503, 401 and 403: `retry-same`
 *   (a 403 that certainly refused the price of an ordinary sale is recognised
 *   by {@link isDefinitivePriceRefusal} at the call site, never here);
 * - 422: `conflict` when the key was used with a different request (no code,
 *   IDEMPOTENCY_CONFLICT or a code of CONFLICT_422_CODES); `rejected` for every
 *   other code (the server wrote nothing; the code's own sentence is shown);
 * - any other 4xx: `rejected` (the server certainly did not execute the request).
 *
 * `options.body` is the parsed body of the response. When it is given, a 2xx is only a
 * finished write when the answer of the sale can be read (station 1.10, F3).
 */
export function classifyResponse(
  status: number | undefined | null,
  options?: { body?: unknown },
): CheckoutOutcome {
  if (status === undefined || status === null) return 'retry-same'
  if (status >= 200 && status < 300) {
    // A successful status is not enough: the answer of the sale must be readable and
    // must carry the id of the sale, otherwise the write may have committed without
    // the cashier knowing it (station 1.10, F3).
    if (options && !hasSaleId(options.body)) return 'retry-same'
    return 'done'
  }
  // A 422 is the conflict of the key when the key was used with another request,
  // and the conflict of the cart when the world moved under it. Every other
  // 422 is a refusal of the request: the server certainly wrote nothing, and
  // the cashier has to fix the request (station 4.11: the excess of the
  // deposit has to be chosen).
  if (status === 422) return classifyUnprocessable(options?.body)
  // The session expired (401) or the request was refused (403): the server answers
  // before it looks at the idempotency key, so the outcome of the write is unknown.
  // The attempt stays pending and is resumed with the same key after the cashier
  // signs in again (station 1.10, F4).
  if (status === 401 || status === 403) return 'retry-same'
  if (status === 503 || status >= 500) return 'retry-same'
  if (status >= 400) return 'rejected'
  return 'rejected'
}

/**
 * The outcome of a 422 for the caller.
 *
 * - a 422 without a code is the conflict of the key of the write (the write of
 *   the key answers with a sentence of the server and not with a code);
 * - the coded form of the conflict of the key is a conflict as well;
 * - a code of CONFLICT_422_CODES means the world moved under the cart, so the
 *   cart has to be read again before the sale is written;
 * - every other code is a refusal of the request: the cashier has to fix it.
 *
 * @param body - The parsed body of the answer of the server
 */
function classifyUnprocessable(body: unknown): CheckoutOutcome {
  if (!body || typeof body !== 'object') return 'conflict'
  const code = (body as { code?: unknown }).code
  if (typeof code !== 'string' || !code) return 'conflict'
  if (code === 'IDEMPOTENCY_CONFLICT') return 'conflict'
  if (CONFLICT_422_CODES.has(code)) return 'conflict'
  return 'rejected'
}

/** True when the body of a response is the answer of a sale: it carries the id of the sale. */
function hasSaleId(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false
  const id = (body as Record<string, unknown>).id
  return typeof id === 'string' && id.length > 0
}

/**
 * True when the server certainly refused the price of a line of an ordinary
 * sale, so the attempt is settled as `rejected` (T12, OP07).
 *
 * The rule of the register runs inside the idempotent write of the sale: the
 * key is reserved first, a completed key is answered with its stored response
 * before anything runs, and only a 2xx is stored. A `403
 * RATE_CHANGE_NOT_ALLOWED` is therefore the answer of the handler to this very
 * request, never a replay, and the whole write was rolled back with it: no
 * sale, no payment and no stock movement exists. The cart stays as it is and
 * the cashier starts a new checkout with a new key; an attempt that was
 * `unknown` until this answer is cleared by it.
 *
 * Only an ordinary sale to `/api/sales` is settled here. Every other 403 keeps
 * the outcome of {@link classifyResponse}, because a refusal that carries no
 * code may be an expired session.
 *
 * @param attempt - The attempt the answer belongs to
 * @param reply - The answer of the server to that very request
 */
export function isDefinitivePriceRefusal(attempt: CheckoutAttempt, reply: SubmitCheckoutResult): boolean {
  if (reply.networkError || reply.replay || reply.status !== 403) return false
  if (readRefusalCode(reply.json) !== 'RATE_CHANGE_NOT_ALLOWED') return false
  return isOrdinarySaleAttempt(attempt)
}

/**
 * True when the attempt is an ordinary sale of the register to `/api/sales`.
 *
 * A restaurant payment, a split part, a protected terminal charge and a sale
 * that applies the deposit of an appointment (station 4.11) are not ordinary:
 * each of them recovers its own way and keeps the general classification.
 */
function isOrdinarySaleAttempt(attempt: CheckoutAttempt): boolean {
  if (attempt.kind !== 'sale' || attempt.endpoint !== '/api/sales') return false
  if (restaurantPayment(attempt) || isSplitAttempt(attempt) || protectedTerminalCheckout(attempt)) return false
  const appointment = (attempt.body as { appointment?: unknown } | null | undefined)?.appointment
  const appliesAppointmentDeposit = typeof appointment === 'object' && appointment !== null
  return !appliesAppointmentDeposit
}

/**
 * The checkout that is on screen: the request the cart would send now.
 *
 * The body is the very body the page sends to the server, built by the same function
 * that builds the request of the payment. It is compared with the body of a stored
 * attempt to know whether a recovered attempt is the checkout the cashier is looking
 * at, or another one (station 1.10, F1, F9).
 */
export interface CurrentCheckout {
  kind: CheckoutIntentKind
  /** The request body the cart would send now. */
  body: unknown
  /**
   * The id of the checkout that is on screen.
   *
   * It is absent when the page was reloaded with an empty cart: no checkout is on screen
   * then, so the attempt is matched with its body instead.
   */
  checkoutId?: string
}

/**
 * True when the stored attempt is the checkout that is on screen.
 *
 * The identity of a checkout is its id: the id is minted when the cart starts and lives as
 * long as the cart is edited, so a payment dialog that was closed and opened again still
 * belongs to the same checkout (station 1.10, R1). Two checkouts with different ids never
 * empty the cart of each other, even when the body of the request happens to be equal.
 *
 * An attempt that was stored without an id (an older client) is matched with the body of
 * the request: the body carries everything that makes the sale, the lines with their price,
 * their serial numbers and their modifiers, the batch, the customer, the vehicle, the hold
 * and the restaurant order (station 1.10, F1, F9).
 */
export function attemptMatchesCheckout(
  attempt: CheckoutAttempt,
  current: CurrentCheckout,
): boolean {
  if (attempt.kind !== current.kind) return false

  if (attempt.checkoutId && current.checkoutId) {
    return attempt.checkoutId === current.checkoutId
  }

  return sameRequestBody(attempt.body, current.body)
}

/** The attempt a caller is about to send. */
export interface ResolvedSubmitAttempt {
  /** The attempt that must be sent: the stored one, or a fresh one. */
  attempt: CheckoutAttempt
  /** True when the stored attempt is reused (the same key and the same body). */
  reusedKey: boolean
  /** False when the attempt could not be persisted: the caller must not send it. */
  stored: boolean
  /**
   * True when the stored attempt is not the request the caller wanted to send. The caller must not
   * build a new body or a new key: the cashier has to resend the stored request or discard it.
   */
  cartChanged: boolean
  /** True when the stored attempt is in conflict: only the cashier may clear it. */
  conflict: boolean
}

/**
 * Builds the attempt of a request that is about to be sent.
 *
 * A stored attempt of the same scope is never replaced by a new one: its key is kept and its body
 * goes out again, so a lost answer can never become a second sale. The caller is told when the
 * stored request differs from the request it wanted to send (`cartChanged`) and when the stored
 * attempt is in conflict (`conflict`); in both cases no new key is minted.
 *
 * Without a stored attempt the key of the running intent is used, or a new one is minted.
 *
 * The attempt is persisted before it is returned, so the caller can send it right away. `stored` is
 * `false` when the write failed: the caller must not send the request then.
 */
export function resolveSubmitAttempt(
  input: {
    billId?:string
    tenantId: string
    userId: string
    kind: CheckoutIntentKind
    endpoint: string
    body: unknown
    intentKey?: string | null
    /** The id of the checkout that is on screen; it is stored with the attempt. */
    checkoutId?: string | null
  },
  options?: CheckoutOptions
): ResolvedSubmitAttempt {
  const scope: CheckoutScope = { tenantId: input.tenantId, userId: input.userId, kind: input.kind, billId:input.billId }
  const pending = getPendingAttempt(scope, options)

  if (pending) {
    const sameRequest = pending.endpoint === input.endpoint && sameRequestBody(pending.body, input.body)

    // An attempt whose outcome was never recorded (the page was reloaded while the request was in
    // flight) is unknown from now on: it is never replaced by a new key.
    if (pending.state === 'sending') {
      markAttemptUnknown(scope, options)
      pending.state = 'unknown'
    }

    return {
      attempt: pending,
      reusedKey: true,
      stored: true,
      cartChanged: !sameRequest,
      conflict: pending.state === 'conflict',
    }
  }

  const storage = resolveStorage(options)
  // The key of the running intent is only used when it was not settled before: a settled key
  // would be answered with 422 as soon as the body changes.
  const settled = storage ? readSettledKeys(storage, scope) : []
  const intentKey = input.intentKey && !settled.includes(input.intentKey) ? input.intentKey : null
  const key = intentKey || createIdempotencyKey()

  const attempt: CheckoutAttempt = {
    key,
    checkoutId: input.checkoutId ?? undefined,
    tenantId: scope.tenantId,
    userId: scope.userId,
    kind: scope.kind,
    ...(scope.billId && {billId:scope.billId}),
    endpoint: input.endpoint,
    body: input.body,
    startedAt: resolveClock(options).now(),
    state: 'sending',
  }

  const stored = storage ? writeAttempt(storage, attempt) : false

  return { attempt, reusedKey: false, stored, cartChanged: false, conflict: false }
}

/** The response shape `submitCheckout` needs; a real `Response` satisfies it. */
export interface CheckoutFetchResponse {
  status: number
  headers?: { get(name: string): string | null } | null
  json(): Promise<unknown>
}

export type CheckoutFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string }
) => Promise<CheckoutFetchResponse>

export type SubmitCheckoutResult =
  | { networkError: true; status: undefined; json: undefined; replay: false }
  | { networkError: false; status: number; json: unknown; replay: boolean }

/**
 * Sends a stored attempt: the body that was persisted, with the key that was persisted.
 * A network failure is reported as `networkError`, everything else as a status. A body
 * that cannot be read is reported as `json: null`: the caller must then treat the 2xx
 * as an unknown outcome and keep the attempt (station 1.10, F3).
 */
export async function submitCheckout({
  fetchImpl,
  attempt,
}: {
  fetchImpl: CheckoutFetch
  attempt: CheckoutAttempt
}): Promise<SubmitCheckoutResult> {
  try {
    const response = await fetchImpl(attempt.endpoint, {
      method: attempt.method ?? 'POST',
      headers: {
        'Content-Type': 'application/json',
        [IDEMPOTENCY_KEY_HEADER]: attempt.key,
      },
      body: JSON.stringify(attempt.body ?? {}),
    })

    let json: unknown = null
    try {
      json = await response.json()
    } catch {
      json = null
    }

    return {
      networkError: false,
      status: response.status,
      json,
      replay: isReplayResponse(response),
    }
  } catch {
    return { networkError: true, status: undefined, json: undefined, replay: false }
  }
}

/** True when the server answered with the stored response of an earlier request. */
export function isReplayResponse(response: { headers?: { get(name: string): string | null } | null }): boolean {
  try {
    return response.headers?.get(IDEMPOTENT_REPLAY_HEADER) === 'true'
  } catch {
    return false
  }
}

/** True when two request bodies are the same request (object keys ignored, `undefined` dropped). */
export function sameRequestBody(a: unknown, b: unknown): boolean {
  return stableStringify(a) === stableStringify(b)
}

function stableStringify(value: unknown): string {
  if (value === undefined) return 'undefined'
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'

  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableStringify(entry)).join(',')}]`
  }

  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entryValue]) => entryValue !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))

  return `{${entries
    .map(([key, entryValue]) => `${JSON.stringify(key)}:${stableStringify(entryValue)}`)
    .join(',')}}`
}

function resolveStorage(options?: CheckoutOptions): CheckoutStorage | null {
  if (options && options.storage !== undefined) return options.storage
  return defaultStorage()
}

function resolveClock(options?: CheckoutOptions): CheckoutClock {
  if (options && options.clock) return options.clock
  return { now: () => Date.now() }
}

function defaultStorage(): CheckoutStorage | null {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null
    const storage = window.sessionStorage
    return {
      getItem: (key: string) => storage.getItem(key),
      setItem: (key: string, value: string) => storage.setItem(key, value),
      removeItem: (key: string) => storage.removeItem(key),
    }
  } catch {
    return null
  }
}

function readAttempt(storage: CheckoutStorage, key: string): CheckoutAttempt | null {
  let raw: string | null
  try {
    raw = storage.getItem(key)
  } catch {
    return null
  }
  if (!raw) return null

  try {
    const parsed = JSON.parse(raw) as Partial<CheckoutAttempt>
    if (!parsed || typeof parsed !== 'object') return null
    if (typeof parsed.key !== 'string' || !parsed.key) return null
    if (typeof parsed.endpoint !== 'string') return null
    if (typeof parsed.startedAt !== 'number') return null
    if (typeof parsed.tenantId !== 'string' || typeof parsed.userId !== 'string') return null
    if (parsed.kind !== 'sale' && parsed.kind !== 'return') return null

    return {
      key: parsed.key,
      checkoutId: typeof parsed.checkoutId === 'string' && parsed.checkoutId ? parsed.checkoutId : undefined,
      tenantId: parsed.tenantId,
      userId: parsed.userId,
      kind: parsed.kind,
      ...(typeof parsed.billId==="string" && {billId:parsed.billId}),
      ...(parsed.method && {method:parsed.method}),
      endpoint: parsed.endpoint,
      body: parsed.body,
      startedAt: parsed.startedAt,
      state: readState(parsed.state),
    }
  } catch {
    return null
  }
}

/**
 * The state of a stored record. A record without a state comes from an older version of the client
 * and is treated as `sending`; an unreadable state is treated as `unknown`, the safe answer:
 * such an attempt is never replaced by a new key.
 */
function readState(value: unknown): CheckoutAttemptState {
  if (value === 'sending' || value === 'unknown' || value === 'conflict') return value
  if (value === undefined || value === null) return 'sending'
  return 'unknown'
}

/** The keys of the attempts of a scope that are settled and must not be used again. */
function readSettledKeys(storage: CheckoutStorage, scope: CheckoutScope): string[] {
  try {
    const raw = storage.getItem(checkoutSettledStorageKey(scope))
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((entry): entry is string => typeof entry === 'string')
  } catch {
    return []
  }
}

/** Remembers a key of a scope as settled. */
function writeSettledKeys(storage: CheckoutStorage, scope: CheckoutScope, keys: string[]): void {
  try {
    storage.setItem(checkoutSettledStorageKey(scope), JSON.stringify(keys.slice(-SETTLED_KEYS_LIMIT)))
  } catch {
    // A storage that refuses the write keeps the key usable; the server refuses it then.
  }
}

/** Remembers the key of the stored attempt of a scope as settled. */
function markSettledKey(storage: CheckoutStorage, scope: CheckoutScope): void {
  const record = readAttempt(storage, checkoutStorageKey(scope))
  if (!record) return
  const settled = readSettledKeys(storage, scope)
  if (settled.includes(record.key)) return
  writeSettledKeys(storage, scope, [...settled, record.key])
}

function writeAttempt(storage: CheckoutStorage, attempt: CheckoutAttempt): boolean {
  try {
    storage.setItem(checkoutStorageKey(attempt), JSON.stringify(attempt))
    return true
  } catch {
    return false
  }
}

function removeAttempt(storage: CheckoutStorage, key: string): void {
  try {
    storage.removeItem(key)
  } catch {
    // A storage that refuses to delete keeps the record; the expiry check removes it later.
  }
}

export function restaurantCommandSucceeded(command:'send'|'complete'|'cancel'|'close'|'bump'|'acknowledge'|'confirm-delivery', data:unknown):boolean {
  if (!data || typeof data!=='object') return false
  const value=data as Record<string,unknown>
  if(command==='send'){
    const order=value.order as {id?:string;updatedAt:string;items:unknown[]}|undefined
    const sent=value.sentQuantity
    return !!order?.id && Number.isFinite(Date.parse(order.updatedAt)) && Array.isArray(order.items)
      && typeof sent==='number' && Number.isSafeInteger(sent) && sent>=0 &&
      (sent===0 ? value.batch===null : !!(value.batch as {id?:string})?.id)
  }
  if(typeof value.id!=='string'||!value.id) return false
  if(command==='confirm-delivery'){
    const state=value.deliveryPolicyState
    return typeof value.updatedAt==='string' && Number.isFinite(Date.parse(value.updatedAt))
      && Array.isArray(value.items)
      && (state==='accepted'||state==='manual')
      && typeof value.deliveryAcceptedAt==='string' && Number.isFinite(Date.parse(value.deliveryAcceptedAt))
      && typeof value.deliveryDecisionRevision==='number'
      && Number.isSafeInteger(value.deliveryDecisionRevision) && value.deliveryDecisionRevision>0
      && typeof value.deliveryFee==='string' && value.deliveryFee.length>0
  }
  if(command==='complete') return value.status==='completed' && typeof value.saleId==='string' && !!value.saleId
  if(command==='acknowledge') return value.acknowledged===true && typeof value.acknowledgedAt==='string' && Number.isFinite(Date.parse(value.acknowledgedAt))
  if(command==='bump') return value.active===false && typeof value.leftScreenAt==='string' && Number.isFinite(Date.parse(value.leftScreenAt))
  return value.status===(command==='close'?'closed':'cancelled')
}

type KitchenAction='all_ready'|'mark_served'
export function kitchenOutcome(data:unknown,id:string,action:KitchenAction) {
  type Line={id:string;quantity:number;status:string}
  type Result=Line & {itemId:string;outcome:string;code?:string}
  const response=data as {id:string;items:Line[];results:Result[];outcome:string}
  if(response?.id!==id || !Array.isArray(response.items)||!Array.isArray(response.results))return 'unknown'
  if(new Set(response.items.map(item=>item?.id)).size!==response.items.length)return 'unknown'
  if(response.items.some(item=>!item?.id || !['pending','preparing','ready','served'].includes(item.status)))return 'unknown'
  const seen=new Set<string>()
  let updated=0,failed=0
  for(const result of response.results){
    if(!result?.itemId || seen.has(result.itemId)|| !Number.isSafeInteger(result.quantity)||result.quantity<0)return 'unknown'
    seen.add(result.itemId)
    const item=response.items.find(row=>row?.id===result.itemId)
    if(!item && result.outcome==='skipped' && (!result.quantity||result.status==='cancelled'))continue
    if(!item || item.status!==result.status || item.quantity!==result.quantity || !item.quantity)return 'unknown'
    const eligible=action==='all_ready'?['pending','preparing'].includes(item.status):item.status==='ready'
    if(result.outcome==='updated' && item.status===(action==='all_ready'?'ready':'served')) updated++
    else if(result.outcome==='failed' && result.code && eligible)failed++
    else if(result.outcome!=='skipped'||eligible)return 'unknown'
  }
  if(!response.items.length||response.items.some(item=>!seen.has(item?.id)))return 'unknown'
  const expected=updated?(failed?'partial':'complete'):(failed?'failed':'skipped')
  return response.outcome===expected?expected:'unknown'
}

export function isSplitAttempt(attempt: CheckoutAttempt) {
  if(attempt.kind!=='sale'||!attempt.billId?.startsWith('split:'))return false
  const orderId=attempt.billId.slice(6)
  const endpoint=attempt.endpoint
  if(attempt.method==='PUT')return endpoint==='/api/restaurant-orders/'+orderId
  return attempt.method==='POST' && (endpoint==='/api/sales'||endpoint==='/api/restaurant-orders/'+orderId+'/split'||
    /^\/api\/sales\/[0-9a-f-]{36}\/payments$/i.test(endpoint))
}

export function restaurantPayment(attempt: CheckoutAttempt) {
  const id = (attempt.body as {restaurantOrderId?:unknown}|null)?.restaurantOrderId
  return attempt.kind==='sale' && attempt.endpoint==='/api/sales' && (attempt.method??'POST')==='POST'
    && typeof id==='string' && id.length>0 && (!attempt.billId || attempt.billId===id)
}

export function restaurantAttempts(scope: CheckoutScope,storage:CheckoutStorage,ids:string[]){
  const attempts:CheckoutAttempt[]=[]
  for(const billId of new Set([undefined,...ids])){
    const record=readAttempt(storage,checkoutStorageKey({...scope,billId}))
    if(record&&record.tenantId===scope.tenantId&&record.userId===scope.userId&&record.billId===billId&&restaurantPayment(record)){
      attempts.push({...record,method:record.method??'POST'})
    }
  }
  return attempts
}

export function protectedTerminalCheckout(attempt: CheckoutAttempt) {
  return attempt.kind === 'sale' && attempt.endpoint === '/api/sales' &&
    (attempt.body as { terminalProtection?: boolean } | null)?.terminalProtection === true
}

/**
 * The accepted order and service terms carried by a stored checkout attempt (spec 019, T027).
 *
 * A protected payment attempt is bound to the restaurant order it collects and to the accepted
 * service terms (amount, base, rate, policy revision and removal identity). Recovery must resend
 * the stored body (and therefore the same terms) or, when the terms changed, refuse to reuse the
 * attempt without the cashier reviewing it. The binding is read from the persisted body only: the
 * browser never re-derives it.
 */
export interface RestaurantServiceBinding {
  restaurantOrderId: string
  serviceAmount: string
  serviceBase: string
  serviceRateBps: number | null
  servicePolicyRevision: string | null
  serviceRemovalId: string | null
}

export function restaurantServiceBinding(attempt: CheckoutAttempt): RestaurantServiceBinding | null {
  const body = (attempt.body ?? null) as Record<string, unknown> | null
  if (!body || typeof body !== 'object') return null
  const orderId = body.restaurantOrderId
  if (typeof orderId !== 'string' || !orderId) return null
  const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null)
  const rate = typeof body.serviceRateBps === 'number' && Number.isInteger(body.serviceRateBps)
    ? body.serviceRateBps
    : null
  return {
    restaurantOrderId: orderId,
    serviceAmount: text(body.serviceAmount) ?? '0',
    serviceBase: text(body.serviceBase) ?? '0',
    serviceRateBps: rate,
    servicePolicyRevision: text(body.servicePolicyRevision),
    serviceRemovalId: text(body.serviceRemovalId),
  }
}

/** True when two attempts are bound to the same order and the same service terms. */
export function sameRestaurantServiceBinding(left: CheckoutAttempt, right: CheckoutAttempt): boolean {
  const a = restaurantServiceBinding(left)
  const b = restaurantServiceBinding(right)
  if (!a || !b) return a === b
  return a.restaurantOrderId === b.restaurantOrderId &&
    a.serviceAmount === b.serviceAmount &&
    a.serviceBase === b.serviceBase &&
    a.serviceRateBps === b.serviceRateBps &&
    a.servicePolicyRevision === b.servicePolicyRevision &&
    a.serviceRemovalId === b.serviceRemovalId
}

// ==================== Unit-aware checkout identity (station 6.1, 018 T091) ====================

/**
 * One line of a checkout as far as its units go: the complete commercial identity of the
 * line (station 6.1, section 5.2).
 *
 * A line that is sold in a carton and a line that is sold in pieces are two checkouts even
 * when their amounts are the same. The unit of the line, the assertions it carries and the
 * reading of the scale are therefore part of the identity, together with everything the
 * customer is charged for.
 *
 * The values are normalised, so the same line always gives the same identity whatever way
 * the caller spelled it: identifiers are trimmed and lower case, amounts are their shortest
 * exact decimal ('7.800' and '7.8'), the conversion factor is written at nine decimals
 * ('24' and '24.000000000'), and the modifiers, the performers and the serial numbers are
 * sorted, so their order in the line changes nothing.
 */
export interface UnitCheckoutLineBinding {
  itemId: string | null
  itemUnitId: string | null
  unitVersion: number | null
  conversionFactor: string | null
  baseQuantity: string | null
  measuredQuantity: string | null
  measurementUnitCode: string | null
  quantity: string | null
  unitPrice: string | null
  total: string | null
  discount: string | null
  discountType: string | null
  taxTemplateId: string | null
  taxRate: string | null
  taxInclusive: boolean
  serialNumberIds: string[]
  modifiers: string[]
  performers: string[]
  originalSaleItemId: string | null
}

/**
 * The identity of a checkout that carries units: the marker of the contract, the direction
 * of the checkout, the location, the hold it consumes, and its lines in the order of the
 * cart.
 *
 * A request without the marker of the contract and without the metadata of a unit has no
 * binding (`null`): two such requests are the same checkout as far as their units go. The
 * body of the request still tells them apart (see {@link sameRequestBody}).
 */
export interface UnitCheckoutBinding {
  uomContractVersion: 1 | null
  isReturn: boolean
  warehouseId: string | null
  heldSaleId: string | null
  heldSaleRevision: string | null
  lines: UnitCheckoutLineBinding[]
}

/** True when the value is an object that is not an array. */
function unitRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

/** True when the object carries the key with a defined value: an explicit null is carried, an omitted key is not. */
function hasDefinedUnitKey(record: Record<string, unknown>, key: string): boolean {
  return hasOwnKey(record, key) && record[key] !== undefined
}

/** An identifier or a code of a binding: trimmed and lower case; null when it is absent or says nothing. */
function unitIdentityText(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length === 0 ? null : trimmed.toLowerCase()
}

/**
 * An amount or a quantity of a binding: its shortest exact text, so '7.800' and '7.8' are
 * one value. A value that is not an exact decimal keeps its own text: it is never read as
 * another value.
 */
function unitIdentityDecimal(value: unknown, fallback: string): string {
  if (typeof value !== 'string' && typeof value !== 'number') return fallback
  const text = typeof value === 'string' ? value.trim() : String(value)
  if (text.length === 0) return fallback
  try {
    return exactDecimalToString(
      parseExactDecimal(text, { allowNegative: true, allowZero: true, maxIntegerDigits: 18, maxScale: 12 }),
    )
  } catch {
    return text
  }
}

/** An amount or a quantity of a line: null when the line carries none. */
function unitNullableDecimal(value: unknown): string | null {
  return value === undefined || value === null ? null : unitIdentityDecimal(value, '')
}

/**
 * A conversion factor of a binding: its exact text at nine decimals, so '24' and
 * '24.000000000' are one factor. A factor that cannot be read exactly keeps its own text: it
 * never equals a readable one.
 */
function unitIdentityFactor(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const text = typeof value === 'string' ? value.trim() : String(value)
  if (text.length === 0) return text
  try {
    return formatConversionFactor(parseConversionFactor(text))
  } catch {
    return text
  }
}

/**
 * The identity of a modifier of a line: its option, its name, the price of the server when
 * the line knows it (the price of the line otherwise) and how many one commercial unit
 * carries. One text per modifier, so the modifiers of a line can be sorted.
 */
function unitModifierIdentity(value: unknown): string {
  if (!unitRecord(value)) return `||${String(value ?? '')}|0|1`
  return [
    unitIdentityText(value.id) ?? '',
    unitIdentityText(value.optionId) ?? '',
    typeof value.name === 'string' ? value.name.trim() : '',
    unitIdentityDecimal(value.serverPrice ?? value.price, '0'),
    unitIdentityDecimal(value.quantity, '1'),
  ].join('|')
}

/** The identity of a performer of a line: who served, and the share of the line in basis points. */
function unitPerformerIdentity(value: unknown): string {
  if (!unitRecord(value)) return `:${String(value ?? '')}`
  return `${typeof value.userId === 'string' ? value.userId.trim().toLowerCase() : ''}:${String(value.shareBps ?? '')}`
}

/** The unit identity of one cart line. Nothing here throws: a value that cannot be read keeps its own text. */
function unitLineBinding(line: Record<string, unknown>): UnitCheckoutLineBinding {
  const serialNumberIds = Array.from(new Set(
    (Array.isArray(line.serialNumberIds) ? line.serialNumberIds : [])
      .filter((id): id is string => typeof id === 'string')
      .map((id) => id.trim().toLowerCase())
      .filter((id) => id.length > 0),
  )).sort(compareText)
  const modifiers = (Array.isArray(line.modifiers) ? line.modifiers : []).map(unitModifierIdentity).sort(compareText)
  const performers = (Array.isArray(line.performers) ? line.performers : []).map(unitPerformerIdentity).sort(compareText)
  return {
    itemId: unitIdentityText(line.itemId),
    itemUnitId: unitIdentityText(line.itemUnitId),
    unitVersion: typeof line.unitVersion === 'number' ? line.unitVersion : null,
    conversionFactor: unitIdentityFactor(line.conversionFactor),
    baseQuantity: unitNullableDecimal(line.baseQuantity),
    measuredQuantity: unitNullableDecimal(line.measuredQuantity),
    measurementUnitCode: unitIdentityText(line.measurementUnitCode),
    quantity: unitNullableDecimal(line.quantity),
    unitPrice: unitNullableDecimal(line.unitPrice),
    total: unitNullableDecimal(line.total),
    discount: unitNullableDecimal(line.discount),
    discountType: unitIdentityText(line.discountType),
    taxTemplateId: unitIdentityText(line.taxTemplateId),
    taxRate: unitNullableDecimal(line.taxRate),
    taxInclusive: line.taxInclusive === true,
    serialNumberIds,
    modifiers,
    performers,
    originalSaleItemId: unitIdentityText(line.originalSaleItemId),
  }
}

/**
 * True when the request carries units: the marker of the contract at its root, or the
 * metadata of a unit on a cart line.
 */
function carriesUnitIdentity(body: Record<string, unknown>): boolean {
  if (hasDefinedUnitKey(body, 'uomContractVersion')) return true
  if (UOM_METADATA_KEYS.some((key) => hasDefinedUnitKey(body, key))) return true
  return Array.isArray(body.cartItems) && body.cartItems.some(
    (line) => unitRecord(line) && UOM_METADATA_KEYS.some((key) => hasDefinedUnitKey(line, key)),
  )
}

/** The request of a stored attempt, or the value itself when it is not an attempt. */
function checkoutBodyOf(attemptOrBody: unknown): unknown {
  if (!unitRecord(attemptOrBody)) return attemptOrBody
  const candidate = attemptOrBody as { key?: unknown; endpoint?: unknown; state?: unknown; body?: unknown }
  const isAttempt = typeof candidate.key === 'string' && typeof candidate.endpoint === 'string' &&
    typeof candidate.state === 'string' && 'body' in candidate
  return isAttempt ? candidate.body : attemptOrBody
}

/** True when the value is a binding that was already read, and not the request of a sale. */
function isUnitCheckoutBinding(value: unknown): value is UnitCheckoutBinding {
  return unitRecord(value) && Array.isArray(value.lines) && 'uomContractVersion' in value &&
    'isReturn' in value && !('cartItems' in value)
}

/**
 * True when the checkout carries units: the marker of the unit contract
 * (`uomContractVersion`) at its root, or the metadata of a unit on a cart line. A legacy
 * request carries none.
 *
 * `attemptOrBody` is the request of the sale, or the stored attempt that carries it.
 */
export function hasUnitCheckoutIdentity(attemptOrBody: CheckoutAttempt | unknown): boolean {
  return unitCheckoutBinding(attemptOrBody) !== null
}

/**
 * The unit identity of a checkout, or `null` when the checkout carries no units.
 *
 * The identity is read from the request as it was sent: the browser never recomputes it and
 * the server never re-derives it. `attemptOrBody` is the request of the sale, the stored
 * attempt that carries it, or a binding that was already read. The order of the lines is
 * kept: it is part of the identity.
 */
export function unitCheckoutBinding(attemptOrBody: CheckoutAttempt | unknown): UnitCheckoutBinding | null {
  const body = checkoutBodyOf(attemptOrBody)
  if (isUnitCheckoutBinding(body)) return body
  if (!unitRecord(body) || !carriesUnitIdentity(body)) return null
  const rawLines: unknown[] = Array.isArray(body.cartItems) ? body.cartItems : []
  return {
    // Only the integer 1 is the marker of the contract; a request that carries it and a
    // request that does not are two checkouts.
    uomContractVersion: hasDefinedUnitKey(body, 'uomContractVersion') && body.uomContractVersion === 1 ? 1 : null,
    isReturn: body.isReturn === true,
    warehouseId: unitIdentityText(body.warehouseId),
    heldSaleId: unitIdentityText(body.heldSaleId),
    heldSaleRevision: unitIdentityText(body.heldSaleRevision),
    lines: rawLines.filter(unitRecord).map((line) => unitLineBinding(line)),
  }
}

/** The identity of a checkout as one deterministic text: the keys of the objects are sorted, the order of the lines is kept. */
export function unitCheckoutBindingKey(binding: UnitCheckoutBinding): string {
  return stableStringify(binding)
}

/** The binding of one side of a comparison: the attempt is unwrapped, a binding that was already read is used as it is. */
function unitBindingOf(value: CheckoutAttempt | UnitCheckoutBinding | unknown): UnitCheckoutBinding | null {
  const body = checkoutBodyOf(value)
  return isUnitCheckoutBinding(body) ? body : unitCheckoutBinding(body)
}

/**
 * True when two checkouts are the same checkout as far as their units go.
 *
 * Each side is the request of the sale, the stored attempt that carries it, or a binding
 * that was already read. Two checkouts without units are the same; one with units and one
 * without are not; otherwise their identities must be equal.
 */
export function sameUnitCheckoutBinding(
  left: CheckoutAttempt | UnitCheckoutBinding | unknown,
  right: CheckoutAttempt | UnitCheckoutBinding | unknown,
): boolean {
  const a = unitBindingOf(left)
  const b = unitBindingOf(right)
  if (a === null || b === null) return a === b
  return unitCheckoutBindingKey(a) === unitCheckoutBindingKey(b)
}

/**
 * True when the units of the checkout that is on screen are not the units of the stored
 * attempt: a unit was swapped, a version was bumped, a reading or an amount changed, or the
 * marker of the contract was dropped. The stored attempt is never replaced then: the very
 * same request goes out again, or the cashier reviews it (station 1.10).
 */
export function attemptUnitIdentityChanged(attempt: CheckoutAttempt, currentBody: unknown): boolean {
  return !sameUnitCheckoutBinding(attempt, currentBody)
}
