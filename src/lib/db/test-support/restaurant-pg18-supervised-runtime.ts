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

import {
  createVerifiedPool,
  type LeaseManifest,
  type PhysicalConnection,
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
