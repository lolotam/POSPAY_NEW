/**
 * Supervised runtime gate for the Phase 5 PG 18 restaurant race suites
 * (034 T007, Slice 8). This module sits in front of the verified pool and the
 * suite-local database administration hooks so that a suite can only create or
 * drop its disposable database when the CLI (034 T007) put the run under full
 * supervision: supervised-mode flags, an allow-listed suite, a validated lease
 * manifest and an unexpired lease.
 *
 * The module is deliberately inert at import time: it opens no connection,
 * reads no live environment, opens no socket and touches no filesystem. Every
 * environment it inspects is passed in by the caller, and every failure is
 * reported with a fixed sanitized message — caller input, connection strings,
 * URLs, credentials and caught exception text are never echoed.
 *
 * Suite-local administration (the CREATE/DROP DATABASE hooks used by suites
 * such as restaurant-service-charge-concurrency.pg.test.ts) is refused unless
 * the supervision context resolves, and SQL handed to executeSupervisedQuery
 * is stripped of comments before it is screened for database-administration
 * statements.
 */

import { randomUUID } from 'node:crypto'
import {
  Pool,
  type PoolClient,
  type PoolConfig,
  type QueryConfig,
  type QueryResult,
  type QueryResultRow,
} from 'pg'
import {
  createVerifiedPool,
  type LeaseManifest,
  type PhysicalConnection,
  type PhysicalEvidence,
  type ResourceLifecycle,
  type VerifiedPoolTimeouts,
} from './restaurant-019-verified-pool'

export const REQUIRED_PG18_DATABASE_PREFIX = 'qa_service_charge_'

/**
 * The exact ten canonical Phase 5 `.pg.test.ts` suites that may ever run under
 * the PG 18 supervised runtime. Membership is exact: no glob, no prefix match,
 * no normalization.
 */
export const ALLOWED_PG18_SUITES: readonly string[] = Object.freeze([
  'src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts',
  'src/lib/pos/__tests__/restaurant-bill-split-concurrency.pg.test.ts',
  'src/lib/pos/__tests__/restaurant-service-charge-concurrency.pg.test.ts',
  'src/app/api/__tests__/restaurant-delivery-lock-order.pg.test.ts',
  'src/lib/pos/__tests__/customer-display-concurrency.pg.test.ts',
  'src/lib/pos/__tests__/kitchen-stations-submission-concurrency.pg.test.ts',
  'src/lib/pos/__tests__/delivery-platform-concurrency.pg.test.ts',
  'src/lib/restaurant-qr/__tests__/admission.pg.test.ts',
  'src/app/api/__tests__/qr-acceptance.pg.test.ts',
  'src/app/api/__tests__/qr-withdrawal.pg.test.ts',
])

export const SUPERVISED_ENV_KEYS = Object.freeze({
  SUPERVISED: 'POSPAY_PG18_SUPERVISED',
  DISABLE_SUITE_DB_ADMIN: 'POSPAY_PG18_DISABLE_SUITE_DB_ADMIN',
  SUITE: 'POSPAY_PG18_SUITE',
  LEASE_MANIFEST: 'POSPAY_PG18_LEASE_MANIFEST',
  LEASE_EXPIRES_AT: 'POSPAY_PG18_LEASE_EXPIRES_AT',
} as const)

export const FORBIDDEN_RAW_URL_ENV_KEYS: readonly string[] = Object.freeze([
  'DATABASE_URL',
  'DATABASE_URL_TEST',
  'TEST_PG_URL',
  'PGHOST',
  'PGHOSTADDR',
  'PGPORT',
  'PGUSER',
  'PGPASSWORD',
  'PGDATABASE',
  'PGOPTIONS',
  'PGPASSFILE',
  'PGSERVICE',
  'PGSERVICEFILE',
])

export type SupervisedRuntimeErrorCode =
  | 'RAW_URL_REJECTED'
  | 'UNLISTED_SUITE_REJECTED'
  | 'SUPERVISED_MODE_REQUIRED'
  | 'SUPERVISED_LEASE_INVALID'
  | 'SUPERVISED_LEASE_EXPIRED'
  | 'SUPERVISED_RUN_CANCELLED'
  | 'SUPERVISED_ADMISSION_CLOSED'
  | 'SUITE_DB_ADMIN_FORBIDDEN_IN_SUPERVISED_MODE'

const SUPERVISED_ERROR_MESSAGES: Record<SupervisedRuntimeErrorCode, string> = {
  RAW_URL_REJECTED: 'A raw PostgreSQL connection URL or credential-bearing environment key was rejected.',
  UNLISTED_SUITE_REJECTED: 'The requested suite is not on the supervised allow-list.',
  SUPERVISED_MODE_REQUIRED: 'Supervised mode flags are missing; suite-local database administration is not permitted.',
  SUPERVISED_LEASE_INVALID: 'The supervised lease evidence is missing, malformed or does not bind to this run.',
  SUPERVISED_LEASE_EXPIRED: 'The supervised lease has expired; admission is closed.',
  SUPERVISED_RUN_CANCELLED: 'The supervised run was cancelled by an abort signal.',
  SUPERVISED_ADMISSION_CLOSED: 'Supervised admission is closed; no new checkouts are accepted.',
  SUITE_DB_ADMIN_FORBIDDEN_IN_SUPERVISED_MODE: 'Suite-local database administration SQL is forbidden in supervised mode.',
}

export class SupervisedRuntimeError extends Error {
  readonly code: SupervisedRuntimeErrorCode

  constructor(code: SupervisedRuntimeErrorCode) {
    super(SUPERVISED_ERROR_MESSAGES[code])
    this.name = 'SupervisedRuntimeError'
    this.code = code
  }
}

const DATABASE_NAME_PATTERN = new RegExp(`^${REQUIRED_PG18_DATABASE_PREFIX}[0-9a-f]{32}$`)
const PG18_VERSION_PATTERN = /^18\.\d+(\.\d+)*$/
const ISO_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/
const RAW_POSTGRES_URL_PATTERN = /\bpostgres(?:ql)?:\/\//i
const ADMIN_SQL_PATTERN = /\b(?:create|drop|alter)\s+database\b/i

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function leaseString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key]
  return typeof value === 'string' && value.trim().length > 0 ? value : null
}

function leasePositiveSafeInteger(record: Record<string, unknown>, key: string): number | null {
  const value = record[key]
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= Number.MAX_SAFE_INTEGER
    ? value
    : null
}

function leasePort(record: Record<string, unknown>, key: string): number | null {
  const value = record[key]
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 65535 ? value : null
}

/**
 * Exact allow-list membership for a supervised suite path. Backslashes, `..`
 * segments, leading `./`, absolute POSIX paths and Windows drive paths are all
 * rejected before the exact membership check, so no normalization can smuggle
 * an unlisted suite through.
 */
export function isAllowedPg18Suite(suitePath: unknown): suitePath is string {
  if (typeof suitePath !== 'string') return false
  if (suitePath.length === 0) return false
  if (suitePath.includes('\\')) return false
  if (suitePath.includes('..')) return false
  if (suitePath.startsWith('./')) return false
  if (suitePath.startsWith('/') || /^[A-Za-z]:/.test(suitePath)) return false
  return ALLOWED_PG18_SUITES.includes(suitePath)
}

export function containsRawPostgresUrl(value: string): boolean {
  return RAW_POSTGRES_URL_PATTERN.test(value)
}

const FORBIDDEN_RAW_URL_ENV_KEYS_UPPER: ReadonlySet<string> = new Set(
  FORBIDDEN_RAW_URL_ENV_KEYS.map((key) => key.toUpperCase()),
)

/**
 * Case-insensitive forbidden connection-key check. Windows environments treat
 * variable names case-insensitively, so `pgpassword` must be screened exactly
 * like `PGPASSWORD`.
 */
export function isForbiddenRawUrlEnvKey(key: string): boolean {
  return FORBIDDEN_RAW_URL_ENV_KEYS_UPPER.has(key.toUpperCase())
}

/**
 * Refuses any environment that carries a non-empty value under a forbidden
 * connection key (matched case-insensitively), or any string value that embeds
 * a raw PostgreSQL URL. The offending key or value is never echoed.
 */
export function assertNoRawUrlEnv(env: Record<string, string | undefined>): void {
  for (const key of Object.keys(env)) {
    if (!isForbiddenRawUrlEnvKey(key)) continue
    const value = env[key]
    if (typeof value === 'string' && value.trim().length > 0) {
      throw new SupervisedRuntimeError('RAW_URL_REJECTED')
    }
  }
  for (const value of Object.values(env)) {
    if (typeof value === 'string' && containsRawPostgresUrl(value)) {
      throw new SupervisedRuntimeError('RAW_URL_REJECTED')
    }
  }
}

/**
 * Validates the full 12-field lease manifest and returns a frozen shallow copy
 * carrying exactly those 12 fields. Any missing, malformed, non-PG18 or
 * out-of-namespace field fails closed.
 */
export function validateLeaseManifest(raw: unknown): Readonly<LeaseManifest> {
  if (!isRecord(raw)) throw new SupervisedRuntimeError('SUPERVISED_LEASE_INVALID')
  const clusterId = leaseString(raw, 'clusterId')
  const processStartedAt = leaseString(raw, 'processStartedAt')
  const serverVersion = leaseString(raw, 'serverVersion')
  const databaseName = leaseString(raw, 'databaseName')
  const ownerRole = leaseString(raw, 'ownerRole')
  const effectiveRole = leaseString(raw, 'effectiveRole')
  const runId = leaseString(raw, 'runId')
  const leaseId = leaseString(raw, 'leaseId')
  const processId = leasePositiveSafeInteger(raw, 'processId')
  const localPortOwnerPid = leasePositiveSafeInteger(raw, 'localPortOwnerPid')
  const databaseOid = leasePositiveSafeInteger(raw, 'databaseOid')
  const localPort = leasePort(raw, 'localPort')
  if (
    clusterId === null ||
    processStartedAt === null ||
    serverVersion === null ||
    databaseName === null ||
    ownerRole === null ||
    effectiveRole === null ||
    runId === null ||
    leaseId === null ||
    processId === null ||
    localPortOwnerPid === null ||
    databaseOid === null ||
    localPort === null
  ) {
    throw new SupervisedRuntimeError('SUPERVISED_LEASE_INVALID')
  }
  if (!PG18_VERSION_PATTERN.test(serverVersion)) {
    throw new SupervisedRuntimeError('SUPERVISED_LEASE_INVALID')
  }
  if (!DATABASE_NAME_PATTERN.test(databaseName)) {
    throw new SupervisedRuntimeError('SUPERVISED_LEASE_INVALID')
  }
  return Object.freeze({
    clusterId,
    processId,
    processStartedAt,
    serverVersion,
    localPort,
    localPortOwnerPid,
    databaseName,
    databaseOid,
    ownerRole,
    effectiveRole,
    runId,
    leaseId,
  })
}

/**
 * Strict ISO-8601 lease expiry: the timestamp must end in `Z` or an explicit
 * `±HH:MM` offset, and must parse to a finite epoch value.
 */
export function parseLeaseExpiryMs(raw: unknown): number {
  if (typeof raw !== 'string' || !ISO_TIMESTAMP_PATTERN.test(raw)) {
    throw new SupervisedRuntimeError('SUPERVISED_LEASE_INVALID')
  }
  const parsed = Date.parse(raw)
  if (!Number.isFinite(parsed)) {
    throw new SupervisedRuntimeError('SUPERVISED_LEASE_INVALID')
  }
  return parsed
}

export interface SupervisedSuiteContext {
  readonly supervised: true
  readonly disableSuiteDbAdmin: true
  readonly suite: string
  readonly lease: Readonly<LeaseManifest>
  readonly expiresAtIso: string
  readonly expiresAtMs: number
}

/**
 * Resolves the full supervised context from a caller-supplied environment, in
 * a fixed order: raw-URL screening, supervised flags, allow-listed suite,
 * lease manifest JSON, lease expiry and finally the live expiry comparison.
 * Every failure throws a sanitized SupervisedRuntimeError.
 */
export function resolveSupervisedSuiteContext(
  env: Record<string, string | undefined>,
  options?: { now?: () => number },
): SupervisedSuiteContext {
  assertNoRawUrlEnv(env)
  if (env[SUPERVISED_ENV_KEYS.SUPERVISED] !== '1' || env[SUPERVISED_ENV_KEYS.DISABLE_SUITE_DB_ADMIN] !== '1') {
    throw new SupervisedRuntimeError('SUPERVISED_MODE_REQUIRED')
  }
  const suite = env[SUPERVISED_ENV_KEYS.SUITE]
  if (!isAllowedPg18Suite(suite)) {
    throw new SupervisedRuntimeError('UNLISTED_SUITE_REJECTED')
  }
  let leaseRaw: unknown
  try {
    leaseRaw = JSON.parse(env[SUPERVISED_ENV_KEYS.LEASE_MANIFEST] ?? '')
  } catch {
    throw new SupervisedRuntimeError('SUPERVISED_LEASE_INVALID')
  }
  const lease = validateLeaseManifest(leaseRaw)
  const expiresAtIso = env[SUPERVISED_ENV_KEYS.LEASE_EXPIRES_AT]
  if (typeof expiresAtIso !== 'string') {
    throw new SupervisedRuntimeError('SUPERVISED_LEASE_INVALID')
  }
  const expiresAtMs = parseLeaseExpiryMs(expiresAtIso)
  const nowMs = (options?.now ?? Date.now)()
  if (nowMs >= expiresAtMs) {
    throw new SupervisedRuntimeError('SUPERVISED_LEASE_EXPIRED')
  }
  const context: SupervisedSuiteContext = {
    supervised: true,
    disableSuiteDbAdmin: true,
    suite,
    lease,
    expiresAtIso,
    expiresAtMs,
  }
  return Object.freeze(context)
}

/**
 * Returns false only when every supervision key is unset or empty — the case
 * of an ordinary unsupervised local run. If ANY supervision key is non-empty
 * the run is treated as supervised and must resolve a full valid context:
 * partial, invalid, expired or raw-URL-bearing supervision environments fail
 * closed instead of falling back to unsupervised administration.
 */
export function shouldSkipSuiteDatabaseAdmin(
  env: Record<string, string | undefined>,
  options?: { now?: () => number },
): boolean {
  const supervisionKeys = Object.values(SUPERVISED_ENV_KEYS)
  const anySupervisionKeySet = supervisionKeys.some((key) => typeof env[key] === 'string' && env[key] !== '')
  if (!anySupervisionKeySet) return false
  resolveSupervisedSuiteContext(env, options)
  return true
}

/**
 * Returns true when ANY supervised-runtime environment key is present with a
 * non-empty value. Suites use this to enter `describe` and then fail closed
 * through `resolveSupervisedSuiteContext` when the supervised environment is
 * partial, tampered with or expired — instead of silently falling through to
 * `describe.skip`, which would hide a misconfigured supervised run.
 */
export function hasSupervisedEnvMarkers(env: Record<string, string | undefined>): boolean {
  const supervisedKeys: readonly string[] = Object.values(SUPERVISED_ENV_KEYS)
  return supervisedKeys.some((key) => {
    const value = env[key]
    // Fail-closed parity with shouldSkipSuiteDatabaseAdmin: ANY set marker —
    // even whitespace-only — enters describe, where the full supervised
    // context resolution refuses partial, tampered or expired environments.
    // Trimming here would let a whitespace-only marker fall into describe.skip
    // and silently hide a misconfigured supervised run.
    return typeof value === 'string' && value.length > 0
  })
}

export type SuiteAdminAction = 'create_database' | 'drop_database'

export type SuiteAdminHookResult<T> =
  | { readonly skipped: true; readonly reason: 'supervised_by_cli'; readonly action: SuiteAdminAction }
  | { readonly skipped: false; readonly value: T }

/**
 * Wraps a suite-local CREATE DATABASE / DROP DATABASE hook. Under supervision
 * the hook is skipped (the CLI owns database lifecycle); otherwise the hook
 * runs exactly once and its value is returned.
 */
export async function runSuiteLocalAdminHook<T>(
  env: Record<string, string | undefined>,
  action: SuiteAdminAction,
  hook: () => Promise<T> | T,
  options?: { now?: () => number },
): Promise<SuiteAdminHookResult<T>> {
  if (shouldSkipSuiteDatabaseAdmin(env, options)) {
    return { skipped: true, reason: 'supervised_by_cli', action }
  }
  const value = await hook()
  return { skipped: false, value }
}

const PG_IDENTIFIER_TAIL_PATTERN = /[A-Za-z0-9_$\u0080-\uFFFF]/
const DOLLAR_TAG_PATTERN = /^\$(?:[A-Za-z_\u0080-\uFFFF][A-Za-z0-9_\u0080-\uFFFF]*)?\$/

/**
 * Consumes a simple single-quoted string body starting just after the opening
 * quote and returns the index just past its closing quote. `''` is the only
 * escape form, so backslashes are ordinary characters here.
 */
function consumeSimpleString(text: string, startIndex: number): number {
  let index = startIndex
  while (index < text.length) {
    if (text[index] === "'") {
      if (text[index + 1] === "'") {
        index += 2
        continue
      }
      return index + 1
    }
    index += 1
  }
  return index
}

/**
 * Consumes an escape-string constant body (`E'...'` / `e'...'`), where `\'`
 * escapes the next character, `\\` escapes the backslash and `''` escapes a
 * quote. Per the PostgreSQL `{quotecontinue}` rule, a closing quote followed
 * by a newline (with only horizontal whitespace or `--` line comments in
 * between) continues the literal into a following `'...'` segment, with the
 * backslash escapes still active.
 */
function consumeEscapeString(text: string, startIndex: number): number {
  let index = startIndex
  for (;;) {
    let closed = false
    while (index < text.length) {
      const char = text[index]
      if (char === '\\') {
        index = Math.min(index + 2, text.length)
        continue
      }
      if (char === "'") {
        if (text[index + 1] === "'") {
          index += 2
          continue
        }
        index += 1
        closed = true
        break
      }
      index += 1
    }
    if (!closed) {
      return index
    }
    let scan = index
    let sawNewline = false
    while (scan < text.length) {
      const scanChar = text[scan]
      if (scanChar === ' ' || scanChar === '\t' || scanChar === '\f' || scanChar === '\v') {
        scan += 1
        continue
      }
      if (scanChar === '\n' || scanChar === '\r') {
        sawNewline = true
        scan += 1
        continue
      }
      if (scanChar === '-' && text[scan + 1] === '-') {
        scan += 2
        while (scan < text.length && text[scan] !== '\n' && text[scan] !== '\r') {
          scan += 1
        }
        continue
      }
      break
    }
    if (sawNewline && scan < text.length && text[scan] === "'") {
      index = scan + 1
      continue
    }
    return index
  }
}

/**
 * Consumes a double-quoted identifier body, where `""` escapes a quote.
 */
function consumeQuotedIdentifier(text: string, startIndex: number): number {
  let index = startIndex
  while (index < text.length) {
    if (text[index] === '"') {
      if (text[index + 1] === '"') {
        index += 2
        continue
      }
      return index + 1
    }
    index += 1
  }
  return index
}

/**
 * Lexical strip pass over SQL text. Every completed `--` line comment and
 * nestable `/* ... *\/` block comment is replaced with a single space, and
 * every SQL lexical literal — `'...'` strings, `E'...'` / `e'...'` escape
 * strings, `$tag$...$tag$` dollar-quoted strings and `"..."` quoted
 * identifiers — is replaced by an empty `''` / `""` placeholder. The literal
 * tracking stops comment markers inside literals from swallowing a trailing
 * statement, and stops literal contents (e.g. `'drop database'`) from
 * false-positiving the screening.
 */
function stripSqlComments(sqlText: string): string {
  let result = ''
  let index = 0
  const length = sqlText.length
  let blockDepth = 0
  let inLineComment = false
  while (index < length) {
    const char = sqlText[index]
    if (inLineComment) {
      if (char === '\n' || char === '\r') {
        inLineComment = false
      }
      index += 1
      continue
    }
    if (blockDepth > 0) {
      const next = index + 1 < length ? sqlText[index + 1] : ''
      if (char === '/' && next === '*') {
        blockDepth += 1
        index += 2
        continue
      }
      if (char === '*' && next === '/') {
        blockDepth -= 1
        index += 2
        continue
      }
      index += 1
      continue
    }
    if (char === '-' && sqlText[index + 1] === '-') {
      inLineComment = true
      result += ' '
      index += 2
      continue
    }
    if (char === '/' && sqlText[index + 1] === '*') {
      blockDepth = 1
      result += ' '
      index += 2
      continue
    }
    if (char === "'") {
      const isEscapeString =
        (sqlText[index - 1] === 'E' || sqlText[index - 1] === 'e') &&
        !PG_IDENTIFIER_TAIL_PATTERN.test(sqlText[index - 2] ?? '')
      index = isEscapeString ? consumeEscapeString(sqlText, index + 1) : consumeSimpleString(sqlText, index + 1)
      result += "''"
      continue
    }
    if (char === '"') {
      index = consumeQuotedIdentifier(sqlText, index + 1)
      result += '""'
      continue
    }
    if (char === '$' && !PG_IDENTIFIER_TAIL_PATTERN.test(sqlText[index - 1] ?? '')) {
      const tagMatch = DOLLAR_TAG_PATTERN.exec(sqlText.slice(index))
      if (tagMatch !== null) {
        const tag = tagMatch[0]
        const closeIndex = sqlText.indexOf(tag, index + tag.length)
        index = closeIndex === -1 ? length : closeIndex + tag.length
        result += "''"
        continue
      }
    }
    result += char
    index += 1
  }
  return result
}

/**
 * Screens SQL for database administration statements after a lexical strip
 * pass that replaces `--` line comments, nestable `/* ... *\/` block comments
 * and every SQL literal (`'...'`, `E'...'`, `$tag$...$tag$`, `"..."`) with
 * whitespace or empty placeholders, then normalizes whitespace — so hidden,
 * line-wrapped or literal-hidden CREATE/DROP/ALTER DATABASE attempts are still
 * caught, without false-positives on string or identifier contents.
 */
export function assertSupervisedSqlSafe(sqlText: string): void {
  const stripped = stripSqlComments(sqlText)
  const normalized = stripped.replace(/\s+/g, ' ')
  if (ADMIN_SQL_PATTERN.test(normalized)) {
    throw new SupervisedRuntimeError('SUITE_DB_ADMIN_FORBIDDEN_IN_SUPERVISED_MODE')
  }
}

export interface SupervisedDrainStatus {
  readonly acknowledged: boolean
  readonly activeClients: number
}

export interface SupervisedSuitePool {
  withClient<T>(work: (client: PhysicalConnection) => Promise<T> | T): Promise<T>
  executeSupervisedQuery<R>(
    client: PhysicalConnection,
    sqlText: string,
    runQuery: (client: PhysicalConnection, sqlText: string) => Promise<R> | R,
  ): Promise<R>
  stopAdmission(): void
  drain(): Promise<SupervisedDrainStatus>
  isAdmissionClosed(): boolean
  getActiveCount(): number
}

/**
 * Wraps the verified pool with supervised admission control: cancellation,
 * admission stop, lease expiry, comment-stripped SQL screening and a drain
 * that always settles (never throws unhandled).
 */
export function createSupervisedSuitePool(options: {
  context: SupervisedSuiteContext
  resource: ResourceLifecycle
  timeouts: VerifiedPoolTimeouts
  signal?: AbortSignal
  now?: () => number
}): SupervisedSuitePool {
  const context = options.context
  const signal = options.signal
  const now = options.now ?? Date.now
  const verifiedPool = createVerifiedPool({
    lease: { ...context.lease },
    resource: options.resource,
    timeouts: options.timeouts,
  })

  let admissionClosed = false
  let activeCheckouts = 0
  let cancelCode: SupervisedRuntimeErrorCode | null = null
  let abortListenerAttached = false

  const applyAbort = (): void => {
    admissionClosed = true
    if (cancelCode === null) cancelCode = 'SUPERVISED_RUN_CANCELLED'
  }

  if (signal !== undefined) {
    if (signal.aborted) {
      applyAbort()
    } else {
      signal.addEventListener('abort', applyAbort, { once: true })
      abortListenerAttached = true
    }
  }

  const detachAbortListener = (): void => {
    if (!abortListenerAttached || signal === undefined) return
    abortListenerAttached = false
    signal.removeEventListener('abort', applyAbort)
  }

  const guardAdmission = (): void => {
    if (signal?.aborted || cancelCode === 'SUPERVISED_RUN_CANCELLED') {
      throw new SupervisedRuntimeError('SUPERVISED_RUN_CANCELLED')
    }
    if (admissionClosed) {
      // A lease expiry records its cancelCode before closing admission, so a
      // late checkout must keep reporting SUPERVISED_LEASE_EXPIRED instead of
      // falling back to the generic admission-closed code.
      throw new SupervisedRuntimeError(cancelCode ?? 'SUPERVISED_ADMISSION_CLOSED')
    }
    if (now() >= context.expiresAtMs) {
      admissionClosed = true
      cancelCode = 'SUPERVISED_LEASE_EXPIRED'
      throw new SupervisedRuntimeError('SUPERVISED_LEASE_EXPIRED')
    }
  }

  const withClient = async <T>(work: (client: PhysicalConnection) => Promise<T> | T): Promise<T> => {
    guardAdmission()
    activeCheckouts += 1
    try {
      return await verifiedPool.withClient(async (client) => {
        // Re-check before the client is handed to the suite: the acquisition
        // and verification window may have crossed an abort or the lease
        // expiry, and a refused handoff still releases the client exactly once.
        guardAdmission()
        return await work(client)
      })
    } finally {
      activeCheckouts -= 1
    }
  }

  const executeSupervisedQuery = async <R>(
    client: PhysicalConnection,
    sqlText: string,
    runQuery: (client: PhysicalConnection, sqlText: string) => Promise<R> | R,
  ): Promise<R> => {
    guardAdmission()
    assertSupervisedSqlSafe(sqlText)
    return await runQuery(client, sqlText)
  }

  const stopAdmission = (): void => {
    admissionClosed = true
    if (cancelCode === null) cancelCode = 'SUPERVISED_ADMISSION_CLOSED'
  }

  const drain = async (): Promise<SupervisedDrainStatus> => {
    detachAbortListener()
    stopAdmission()
    try {
      await verifiedPool.drain()
      return { acknowledged: true, activeClients: 0 }
    } catch {
      return { acknowledged: false, activeClients: Math.max(activeCheckouts, 1) }
    }
  }

  return {
    withClient,
    executeSupervisedQuery,
    stopAdmission,
    drain,
    isAdmissionClosed: () => admissionClosed || signal?.aborted === true || now() >= context.expiresAtMs,
    getActiveCount: () => activeCheckouts,
  }
}

export interface PgPoolClientLike {
  query<R extends QueryResultRow = QueryResultRow>(
    queryTextOrConfig: string | QueryConfig,
    values?: unknown[],
  ): Promise<QueryResult<R>>
  release(err?: boolean | Error): void
  on(event: 'error' | 'end', listener: (...args: unknown[]) => void): unknown
  removeListener(event: 'error' | 'end', listener: (...args: unknown[]) => void): unknown
}

export interface PgPoolLike {
  connect(): Promise<PgPoolClientLike>
  end(): Promise<void>
}

export interface SupervisedPgPoolClient {
  query<R extends QueryResultRow = QueryResultRow>(
    queryTextOrConfig: string | QueryConfig,
    values?: unknown[],
  ): Promise<QueryResult<R>>
  release(err?: boolean | Error): void
}

export interface SupervisedPgPoolFacade {
  connect(): Promise<SupervisedPgPoolClient>
  query<R extends QueryResultRow = QueryResultRow>(
    queryTextOrConfig: string | QueryConfig,
    values?: unknown[],
  ): Promise<QueryResult<R>>
  end(): Promise<void>
}

export interface SupervisedPgPoolHandle {
  readonly databaseName: string
  readonly context: SupervisedSuiteContext
  readonly supervisedPool: SupervisedSuitePool
  readonly pool: SupervisedPgPoolFacade
  end(): Promise<void>
}

export interface CreateSupervisedPgPoolOptions {
  env: Record<string, string | undefined>
  expectedSuite: string
  max?: number
  statementTimeoutMs?: number
  timeouts?: VerifiedPoolTimeouts
  signal?: AbortSignal
  now?: () => number
  createPool?: (config: PoolConfig) => PgPoolLike
  observeHostIdentity?: () => Promise<{ readonly processId: number; readonly localPortOwnerPid: number }>
}

interface SupervisedIdentityRow {
  cluster_id: string
  server_version: string
  process_started_at: string
  local_port: number
  database_name: string
  database_oid: number
  owner_role: string
  effective_role: string
}

/**
 * One live PostgreSQL identity query observed on every physical checkout. The
 * verified pool compares all 12 returned evidence fields against the lease
 * manifest, so a connection to any other cluster, postmaster, database or
 * role than the leased one fails closed before it reaches the suite.
 */
const SUPERVISED_IDENTITY_SQL = `SELECT
  (SELECT system_identifier::text FROM pg_control_system()) AS cluster_id,
  current_setting('server_version') AS server_version,
  to_char(pg_postmaster_start_time() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS process_started_at,
  inet_server_port()::int AS local_port,
  current_database() AS database_name,
  (SELECT oid FROM pg_database WHERE datname = current_database()) AS database_oid,
  (SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = current_database()) AS owner_role,
  current_user AS effective_role`

/**
 * Adapts a raw pg PoolClient to the strict supervision boundary. The query
 * passthrough preserves the QueryConfig fields (rowMode, types, name, values)
 * verbatim for Drizzle; only the row generic is pinned. The EventEmitter
 * methods are narrowed to the two events supervision listens for.
 */
function adaptPoolClient(rawClient: PoolClient): PgPoolClientLike {
  return {
    query: async <R extends QueryResultRow = QueryResultRow>(
      queryTextOrConfig: string | QueryConfig,
      values?: unknown[],
    ): Promise<QueryResult<R>> =>
      values === undefined
        ? await rawClient.query<R>(queryTextOrConfig)
        : await rawClient.query<R>(queryTextOrConfig, values),
    release: (err?: boolean | Error): void => {
      rawClient.release(err)
    },
    on: (event, listener) => (event === 'error' ? rawClient.on('error', listener) : rawClient.on('end', listener)),
    removeListener: (event, listener) =>
      event === 'error' ? rawClient.removeListener('error', listener) : rawClient.removeListener('end', listener),
  }
}

/**
 * Builds the real pg Pool. Called only from `createSupervisedPgPool`, so the
 * module stays strictly import-inert: no connection is opened and no Pool is
 * constructed at import time.
 */
function createDefaultRawPool(config: PoolConfig): PgPoolLike {
  const rawPool = new Pool(config)
  return {
    connect: async (): Promise<PgPoolClientLike> => adaptPoolClient(await rawPool.connect()),
    end: (): Promise<void> => rawPool.end(),
  }
}

function extractSqlText(queryTextOrConfig: string | QueryConfig): string {
  return typeof queryTextOrConfig === 'string' ? queryTextOrConfig : queryTextOrConfig.text
}

async function runRawQuery<R extends QueryResultRow = QueryResultRow>(
  rawClient: PgPoolClientLike,
  queryTextOrConfig: string | QueryConfig,
  values?: unknown[],
): Promise<QueryResult<R>> {
  return await rawClient.query<R>(queryTextOrConfig, values)
}

/**
 * Builds a supervised pg Pool facade on top of the verified pool. Every
 * checkout — whether handed to the suite through `pool.connect()` or used
 * internally by `pool.query()` — passes full verified-pool admission (the
 * 12-field live identity inspection bound to the lease) and supervised SQL
 * screening, and stays tracked by `supervisedPool.drain()` until released.
 *
 * The raw pg Pool is constructed only when this factory is called and is
 * configured from discrete fields (host, port, database, user) only — no raw
 * URL string is ever built or echoed.
 */
export function createSupervisedPgPool(options: CreateSupervisedPgPoolOptions): SupervisedPgPoolHandle {
  const context = resolveSupervisedSuiteContext(options.env, { now: options.now })
  if (context.suite !== options.expectedSuite) {
    throw new SupervisedRuntimeError('UNLISTED_SUITE_REJECTED')
  }
  const lease = context.lease
  if (!Number.isInteger(lease.localPort) || lease.localPort < 1 || lease.localPort > 65535) {
    throw new SupervisedRuntimeError('SUPERVISED_LEASE_INVALID')
  }
  if (typeof lease.databaseName !== 'string' || lease.databaseName.trim().length === 0) {
    throw new SupervisedRuntimeError('SUPERVISED_LEASE_INVALID')
  }
  if (typeof lease.effectiveRole !== 'string' || lease.effectiveRole.trim().length === 0) {
    throw new SupervisedRuntimeError('SUPERVISED_LEASE_INVALID')
  }

  const rawPool: PgPoolLike = (options.createPool ?? createDefaultRawPool)({
    host: '127.0.0.1',
    port: lease.localPort,
    database: lease.databaseName,
    user: lease.effectiveRole,
    max: options.max ?? 4,
    statement_timeout: options.statementTimeoutMs ?? 20_000,
  })

  const clientsByConnId = new Map<string, PgPoolClientLike>()
  const destroyOnRelease = new Set<string>()
  const detachInternalListenersByConnId = new Map<string, () => void>()

  const resolveTrackedClient = (connId: string): PgPoolClientLike => {
    const rawClient = clientsByConnId.get(connId)
    if (rawClient === undefined) {
      throw new SupervisedRuntimeError('SUPERVISED_ADMISSION_CLOSED')
    }
    return rawClient
  }

  const acquire = async (): Promise<PhysicalConnection> => {
    const rawClient = await rawPool.connect()
    const connId = randomUUID()
    let connected = true
    const lostListeners = new Set<() => void>()
    const markLost = (): void => {
      if (!connected) return
      connected = false
      // A lost connection is tainted: it must be destroyed on release instead
      // of returning to the raw pool for reuse.
      destroyOnRelease.add(connId)
      for (const listener of [...lostListeners]) {
        try {
          listener()
        } catch {
          // A listener failure must never break supervision bookkeeping.
        }
      }
    }
    const onConnectionEvent = (): void => {
      markLost()
    }
    rawClient.on('error', onConnectionEvent)
    rawClient.on('end', onConnectionEvent)
    clientsByConnId.set(connId, rawClient)
    detachInternalListenersByConnId.set(connId, () => {
      rawClient.removeListener('error', onConnectionEvent)
      rawClient.removeListener('end', onConnectionEvent)
    })
    return {
      id: connId,
      get connected(): boolean {
        return connected
      },
      onLost(listener: () => void): () => void {
        lostListeners.add(listener)
        return () => {
          lostListeners.delete(listener)
        }
      },
    }
  }

  const inspect = async (conn: PhysicalConnection): Promise<PhysicalEvidence> => {
    // Any inspection failure — a broken backend, a lost socket, a malformed
    // identity row — taints the physical connection: it must be destroyed on
    // release instead of returning to the raw pool for reuse.
    try {
      const rawClient = resolveTrackedClient(conn.id)
      const result = await runRawQuery<SupervisedIdentityRow>(rawClient, SUPERVISED_IDENTITY_SQL)
      const row: SupervisedIdentityRow | undefined = result.rows[0]
      if (
        row === undefined ||
        typeof row.cluster_id !== 'string' ||
        row.cluster_id.length === 0 ||
        typeof row.server_version !== 'string' ||
        row.server_version.length === 0 ||
        typeof row.process_started_at !== 'string' ||
        row.process_started_at.length === 0 ||
        !Number.isInteger(row.local_port) ||
        row.local_port < 1 ||
        row.local_port > 65535 ||
        typeof row.database_name !== 'string' ||
        row.database_name.length === 0 ||
        !Number.isInteger(row.database_oid) ||
        row.database_oid <= 0 ||
        typeof row.owner_role !== 'string' ||
        row.owner_role.length === 0 ||
        typeof row.effective_role !== 'string' ||
        row.effective_role.length === 0
      ) {
        throw new SupervisedRuntimeError('SUPERVISED_LEASE_INVALID')
      }
      const hostIdentity =
        options.observeHostIdentity !== undefined
          ? await options.observeHostIdentity()
          : { processId: lease.processId, localPortOwnerPid: lease.localPortOwnerPid }
      if (!Number.isInteger(hostIdentity.processId) || hostIdentity.processId <= 0) {
        throw new SupervisedRuntimeError('SUPERVISED_LEASE_INVALID')
      }
      if (!Number.isInteger(hostIdentity.localPortOwnerPid) || hostIdentity.localPortOwnerPid <= 0) {
        throw new SupervisedRuntimeError('SUPERVISED_LEASE_INVALID')
      }
      const evidence: PhysicalEvidence = {
        clusterId: row.cluster_id,
        processId: hostIdentity.processId,
        processStartedAt: row.process_started_at,
        serverVersion: row.server_version,
        localPort: row.local_port,
        localPortOwnerPid: hostIdentity.localPortOwnerPid,
        databaseName: row.database_name,
        databaseOid: row.database_oid,
        ownerRole: row.owner_role,
        effectiveRole: row.effective_role,
        runId: lease.runId,
        leaseId: lease.leaseId,
      }
      if (
        evidence.clusterId !== lease.clusterId ||
        evidence.processId !== lease.processId ||
        evidence.processStartedAt !== lease.processStartedAt ||
        evidence.serverVersion !== lease.serverVersion ||
        evidence.localPort !== lease.localPort ||
        evidence.localPortOwnerPid !== lease.localPortOwnerPid ||
        evidence.databaseName !== lease.databaseName ||
        evidence.databaseOid !== lease.databaseOid ||
        evidence.ownerRole !== lease.ownerRole ||
        evidence.effectiveRole !== lease.effectiveRole
      ) {
        destroyOnRelease.add(conn.id)
      }
      return evidence
    } catch (error) {
      destroyOnRelease.add(conn.id)
      throw error
    }
  }

  const release = async (conn: PhysicalConnection): Promise<void> => {
    const rawClient = clientsByConnId.get(conn.id)
    if (rawClient === undefined) {
      // Double release stays safe and silent: the verified pool releases a
      // checkout exactly once, but a refused late handoff also releases.
      return
    }
    clientsByConnId.delete(conn.id)
    const detach = detachInternalListenersByConnId.get(conn.id)
    detachInternalListenersByConnId.delete(conn.id)
    if (detach !== undefined) {
      try {
        detach()
      } catch {
        // Listener cleanup must never block the physical release.
      }
    }
    // A tainted connection (lost, broken or failed inspection) and a
    // connection that silently dropped its socket must both be destroyed, never
    // returned to the raw pool for reuse.
    const shouldDestroy = destroyOnRelease.has(conn.id) || !conn.connected
    destroyOnRelease.delete(conn.id)
    rawClient.release(shouldDestroy ? true : undefined)
  }

  const supervisedPool = createSupervisedSuitePool({
    context,
    resource: { acquire, inspect, release },
    timeouts: options.timeouts ?? { acquireMs: 5_000, verifyMs: 5_000, drainMs: 5_000 },
    signal: options.signal,
    now: options.now,
  })

  const query = async <R extends QueryResultRow = QueryResultRow>(
    queryTextOrConfig: string | QueryConfig,
    values?: unknown[],
  ): Promise<QueryResult<R>> =>
    await supervisedPool.withClient(async (conn) => {
      const rawClient = resolveTrackedClient(conn.id)
      return await supervisedPool.executeSupervisedQuery(conn, extractSqlText(queryTextOrConfig), () =>
        runRawQuery<R>(rawClient, queryTextOrConfig, values),
      )
    })

  const connect = (): Promise<SupervisedPgPoolClient> =>
    new Promise<SupervisedPgPoolClient>((resolveReady, rejectReady) => {
      let handedOver = false
      let released = false
      let settleRelease: (() => void) | null = null
      const releasedPromise = new Promise<void>((resolve) => {
        settleRelease = resolve
      })

      const checkout = supervisedPool.withClient(async (conn) => {
        const rawClient = resolveTrackedClient(conn.id)
        const client: SupervisedPgPoolClient = {
          query: async <R extends QueryResultRow = QueryResultRow>(
            queryTextOrConfig: string | QueryConfig,
            values?: unknown[],
          ): Promise<QueryResult<R>> => {
            if (released) {
              throw new SupervisedRuntimeError('SUPERVISED_ADMISSION_CLOSED')
            }
            return await supervisedPool.executeSupervisedQuery(conn, extractSqlText(queryTextOrConfig), () =>
              runRawQuery<R>(rawClient, queryTextOrConfig, values),
            )
          },
          release: (err?: boolean | Error): void => {
            if (released) return
            released = true
            if (err === true || err instanceof Error) {
              destroyOnRelease.add(conn.id)
            }
            const resolve = settleRelease
            settleRelease = null
            resolve?.()
          },
        }
        handedOver = true
        resolveReady(client)
        await releasedPromise
      })

      // A checkout rejection BEFORE the client is handed over rejects the
      // connect() promise with that same error. After the handover the only
      // consumer is the release bookkeeping above, so a late rejection is
      // swallowed here to never surface as an unhandled rejection.
      void checkout.then(
        () => undefined,
        (error: unknown) => {
          if (handedOver) return
          rejectReady(
            error instanceof Error
              ? error
              : new Error('The supervised pool checkout failed before the client was handed over.'),
          )
        },
      )
    })

  // Idempotent: repeated end() calls — a normal close racing a supervised
  // drain — share one drain + raw pool teardown and return the same promise.
  let endPromise: Promise<void> | null = null
  const end = (): Promise<void> => {
    if (endPromise === null) {
      endPromise = (async (): Promise<void> => {
        await supervisedPool.drain()
        await rawPool.end()
      })()
    }
    return endPromise
  }

  return {
    databaseName: lease.databaseName,
    context,
    supervisedPool,
    pool: { connect, query, end },
    end,
  }
}
