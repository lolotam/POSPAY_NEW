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
 * - a pending attempt is scoped by tenant, user and kind and expires after 24 h;
 * - the response is classified so the caller knows whether to keep the intent, drop it, or ask the
 *   cashier to discard it.
 *
 * The module is pure logic: no React, no globals except `window.sessionStorage` (injectable) and
 * the clock (injectable), so it can be unit tested.
 */

export type CheckoutIntentKind = 'sale' | 'return'

/** The scope of an intent: one tenant, one user, one kind of checkout. */
export interface CheckoutScope {
  tenantId: string
  userId: string
  kind: CheckoutIntentKind
}

/** A key minted for a checkout, before any request exists. */
export interface CheckoutIntent extends CheckoutScope {
  key: string
}

/** A persisted request: the key plus the exact endpoint and body that were sent with it. */
export interface CheckoutAttempt extends CheckoutIntent {
  endpoint: string
  body: unknown
  startedAt: number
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
export const CHECKOUT_ATTEMPT_TTL_MS = 24 * 60 * 60 * 1000
export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key'
export const IDEMPOTENT_REPLAY_HEADER = 'Idempotent-Replay'

/** The storage key of an intent. */
export function checkoutStorageKey(scope: CheckoutScope): string {
  return `${CHECKOUT_STORAGE_PREFIX}:${scope.tenantId}:${scope.userId}:${scope.kind}`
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
 * The key of a checkout that is starting. A pending attempt of the same scope keeps its key, so a
 * retry of the same checkout reuses it; otherwise a new key is minted.
 */
export function beginIntent(scope: CheckoutScope, options?: CheckoutOptions): string {
  const pending = getPendingAttempt(scope, options)
  if (pending) return pending.key
  return createIdempotencyKey()
}

/**
 * Persists the intent with the exact endpoint and body of the request, before the first send.
 * Returns `false` when the storage is missing or refuses the write: the caller must not send the
 * request in that case.
 */
export function persistAttempt(
  intent: CheckoutIntent,
  { endpoint, body }: { endpoint: string; body: unknown },
  options?: CheckoutOptions
): boolean {
  const storage = resolveStorage(options)
  if (!storage) return false

  const record: CheckoutAttempt = {
    key: intent.key,
    tenantId: intent.tenantId,
    userId: intent.userId,
    kind: intent.kind,
    endpoint,
    body,
    startedAt: resolveClock(options).now(),
  }

  return writeAttempt(storage, record)
}

/**
 * The stored attempt of a scope, or `null` when there is none. An expired attempt (older than 24 h)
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
    record.kind !== scope.kind

  if (expired || otherScope) {
    removeAttempt(storage, checkoutStorageKey(scope))
    return null
  }

  return record
}

/** Removes the stored attempt of a scope. Called after a success, an explicit cancel or a cleared cart. */
export function clearIntent(scope: CheckoutScope, options?: CheckoutOptions): void {
  const storage = resolveStorage(options)
  if (!storage) return
  removeAttempt(storage, checkoutStorageKey(scope))
}

/**
 * How the caller must react to a response status.
 * - 2xx: `done`;
 * - no response at all (network error), 5xx and 503: `retry-same`;
 * - 422: `conflict` (the key was used with a different request);
 * - any other 4xx: `rejected`.
 */
export function classifyResponse(status: number | undefined | null): CheckoutOutcome {
  if (status === undefined || status === null) return 'retry-same'
  if (status >= 200 && status < 300) return 'done'
  if (status === 422) return 'conflict'
  if (status === 503 || status >= 500) return 'retry-same'
  if (status >= 400) return 'rejected'
  return 'rejected'
}

/**
 * Builds the attempt of a request that is about to be sent.
 *
 * - A pending attempt with the same endpoint and the same body is reused as is: the same key and the
 *   same body go out again, which is what an unknown outcome needs.
 * - A pending attempt with a different body is replaced by a new attempt with a NEW key, so a
 *   changed cart never reuses a key with different content (that would be a 422 on the server).
 * - Without a pending attempt the key of the running intent is used, or a new one is minted.
 *
 * The attempt is persisted before it is returned, so the caller can send it right away. `stored` is
 * `false` when the write failed: the caller must not send the request then.
 */
export function resolveSubmitAttempt(
  input: {
    tenantId: string
    userId: string
    kind: CheckoutIntentKind
    endpoint: string
    body: unknown
    intentKey?: string | null
  },
  options?: CheckoutOptions
): { attempt: CheckoutAttempt; reusedKey: boolean; stored: boolean } {
  const scope: CheckoutScope = { tenantId: input.tenantId, userId: input.userId, kind: input.kind }
  const pending = getPendingAttempt(scope, options)

  if (pending && pending.endpoint === input.endpoint && sameRequestBody(pending.body, input.body)) {
    return { attempt: pending, reusedKey: true, stored: true }
  }

  const key = pending
    ? createIdempotencyKey()
    : input.intentKey || createIdempotencyKey()

  const attempt: CheckoutAttempt = {
    key,
    tenantId: scope.tenantId,
    userId: scope.userId,
    kind: scope.kind,
    endpoint: input.endpoint,
    body: input.body,
    startedAt: resolveClock(options).now(),
  }

  const storage = resolveStorage(options)
  const stored = storage ? writeAttempt(storage, attempt) : false

  return { attempt, reusedKey: false, stored }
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
 * A network failure is reported as `networkError`, everything else as a status.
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
      method: 'POST',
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
      tenantId: parsed.tenantId,
      userId: parsed.userId,
      kind: parsed.kind,
      endpoint: parsed.endpoint,
      body: parsed.body,
      startedAt: parsed.startedAt,
    }
  } catch {
    return null
  }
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
