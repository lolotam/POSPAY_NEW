import { randomBytes } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { defineConfig, devices } from '@playwright/test'
import pg from 'pg'
import {
  assertLocalDatabaseUrl,
  isLocalHost,
  normalizeHost,
} from './fixtures/kitchen-seed-guard'

export { isLocalHost, normalizeHost }

/**
 * Dedicated port for the isolated Salon Phase 4 closure server.
 * Port 3000 is explicitly forbidden so the harness can never reuse or collide
 * with an ordinary developer server.
 */
export const SALON_CLOSURE_DEFAULT_PORT = 3197

export const SALON_CLOSURE_PROVIDERS = ['myfatoorah', 'tap', 'upayments'] as const
export type SalonClosureProvider = (typeof SALON_CLOSURE_PROVIDERS)[number]

/**
 * Live external credential environment variables that must be absent when
 * running the isolated closure harness. Only variable names are ever included
 * in error messages; values are never logged or thrown.
 */
export const FORBIDDEN_LIVE_CREDENTIAL_ENV_VARS = [
  // MyFatoorah
  'MYFATOORAH_API_KEY',
  'MYFATOORAH_API_TOKEN',
  'MYFATOORAH_SECRET_KEY',
  'MYFATOORAH_WEBHOOK_SECRET',
  'MYFATOORAH_SANDBOX_API_KEY',
  'MYFATOORAH_SANDBOX_WEBHOOK_SECRET',
  'MYFATOORAH_LIVE_API_KEY',
  'MYFATOORAH_LIVE_WEBHOOK_SECRET',
  // Tap
  'TAP_API_KEY',
  'TAP_SECRET_KEY',
  'TAP_PUBLIC_KEY',
  'TAP_WEBHOOK_SECRET',
  'TAP_SANDBOX_SECRET_KEY',
  'TAP_LIVE_SECRET_KEY',
  // UPayments
  'UPAYMENTS_API_KEY',
  'UPAYMENTS_API_TOKEN',
  'UPAYMENTS_SECRET_KEY',
  'UPAYMENTS_WEBHOOK_SECRET',
  'UPAYMENTS_SANDBOX_API_KEY',
  'UPAYMENTS_SANDBOX_SECRET_KEY',
  'UPAYMENTS_LIVE_API_KEY',
  'UPAYMENTS_LIVE_SECRET_KEY',
  // Payment generic
  'PAYMENT_WEBHOOK_SECRET',
  'PAYMENT_SECRETS_KEY',
  'PAYMENT_SECRETS_KEY_VERSION',
  'PAYMENT_SECRETS_KEY_PREVIOUS',
  // Attendance QR signing
  'ATTENDANCE_QR_HMAC_KEYS',
  'ATTENDANCE_QR_ACTIVE_KID',
  // Cron / internal
  'CRON_SECRET',
  // R2 / S3 (public + private)
  'R2_ENDPOINT',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET_NAME',
  'R2_PUBLIC_URL',
  'R2_PRIVATE_BUCKET_NAME',
  'R2_PRIVATE_ACCESS_KEY_ID',
  'R2_PRIVATE_SECRET_ACCESS_KEY',
  // Email / SMS / Observability
  'RESEND_API_KEY',
  'SMTP_HOST',
  'SMTP_USER',
  'SMTP_PASS',
  'SMTP_PASSWORD',
  'SMTP_URL',
  'TWILIO_ACCOUNT_SID',
  'TWILIO_AUTH_TOKEN',
  'TWILIO_API_KEY',
  'TWILIO_API_SECRET',
  'TWILIO_FROM_NUMBER',
  'SENTRY_DSN',
  'NEXT_PUBLIC_SENTRY_DSN',
  'SENTRY_AUTH_TOKEN',
] as const

const R2_ENV_VARS = [
  'R2_ENDPOINT',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET_NAME',
  'R2_PUBLIC_URL',
  'R2_PRIVATE_BUCKET_NAME',
  'R2_PRIVATE_ACCESS_KEY_ID',
  'R2_PRIVATE_SECRET_ACCESS_KEY',
] as const

const EPHEMERAL_PAYMENT_SECRETS_ENV = 'SALON_CLOSURE_EPHEMERAL_PAYMENT_SECRETS_KEY'
const PAYMENT_SECRETS_KEY_BYTES = 32
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/

/**
 * Reads and validates the ephemeral payment-secrets key used by the isolated
 * closure server. The key must be non-empty base64 that decodes to exactly 32
 * bytes. Never includes the value in a thrown error.
 */
export function getClosurePaymentSecretsKey(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const trimmed = (env[EPHEMERAL_PAYMENT_SECRETS_ENV] ?? '').trim()
  if (trimmed === '') {
    throw new Error(
      `${EPHEMERAL_PAYMENT_SECRETS_ENV} is required and must be base64 that decodes to exactly ${PAYMENT_SECRETS_KEY_BYTES} bytes.`,
    )
  }
  if (!BASE64_PATTERN.test(trimmed)) {
    throw new Error(
      `${EPHEMERAL_PAYMENT_SECRETS_ENV} must be valid base64 that decodes to exactly ${PAYMENT_SECRETS_KEY_BYTES} bytes.`,
    )
  }
  const decoded = Buffer.from(trimmed, 'base64')
  if (decoded.length !== PAYMENT_SECRETS_KEY_BYTES) {
    throw new Error(
      `${EPHEMERAL_PAYMENT_SECRETS_ENV} must decode to exactly ${PAYMENT_SECRETS_KEY_BYTES} bytes.`,
    )
  }
  return trimmed
}

const EPHEMERAL_CRON_SECRET_ENV = 'SALON_CLOSURE_EPHEMERAL_CRON_SECRET'
export const CLOSURE_CRON_SECRET_HEX_RE = /^[a-f0-9]{64}$/

/**
 * Reads and validates the ephemeral cron secret used by the isolated closure
 * server. The secret must be exactly 64 hexadecimal characters. Never includes
 * the value in a thrown error.
 */
export function getClosureCronSecret(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const trimmed = (env[EPHEMERAL_CRON_SECRET_ENV] ?? '').trim()
  if (trimmed === '') {
    throw new Error(
      `${EPHEMERAL_CRON_SECRET_ENV} is required and must be 64 hexadecimal characters.`,
    )
  }
  if (!CLOSURE_CRON_SECRET_HEX_RE.test(trimmed)) {
    throw new Error(`${EPHEMERAL_CRON_SECRET_ENV} must be exactly 64 hexadecimal characters.`)
  }
  return trimmed
}

export function ensureClosureCronSecret(): string {
  if ((process.env[EPHEMERAL_CRON_SECRET_ENV] ?? '').trim() === '') {
    process.env[EPHEMERAL_CRON_SECRET_ENV] = randomBytes(32).toString('hex')
  }
  return getClosureCronSecret(process.env)
}

const EPHEMERAL_ATTENDANCE_QR_KEY_ENV = 'SALON_CLOSURE_EPHEMERAL_ATTENDANCE_QR_KEY'
const EPHEMERAL_ATTENDANCE_QR_KID = 'closure-1'
const ATTENDANCE_QR_KEY_BYTES = 32

/**
 * Reads and validates the ephemeral attendance QR signing key used by the
 * isolated closure server. The key must be canonical base64 that decodes to
 * exactly 32 bytes. Never includes the value in a thrown error.
 */
export function getClosureAttendanceQrKey(
  sourceEnv: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const trimmed = (sourceEnv[EPHEMERAL_ATTENDANCE_QR_KEY_ENV] ?? '').trim()
  if (trimmed === '') {
    throw new Error(
      `${EPHEMERAL_ATTENDANCE_QR_KEY_ENV} is required and must be base64 that decodes to exactly ${ATTENDANCE_QR_KEY_BYTES} bytes.`,
    )
  }
  if (!BASE64_PATTERN.test(trimmed)) {
    throw new Error(
      `${EPHEMERAL_ATTENDANCE_QR_KEY_ENV} must be valid base64 that decodes to exactly ${ATTENDANCE_QR_KEY_BYTES} bytes.`,
    )
  }
  const decoded = Buffer.from(trimmed, 'base64')
  if (decoded.length !== ATTENDANCE_QR_KEY_BYTES) {
    throw new Error(
      `${EPHEMERAL_ATTENDANCE_QR_KEY_ENV} must decode to exactly ${ATTENDANCE_QR_KEY_BYTES} bytes.`,
    )
  }
  if (decoded.toString('base64') !== trimmed) {
    throw new Error(`${EPHEMERAL_ATTENDANCE_QR_KEY_ENV} must be canonical base64.`)
  }
  return trimmed
}

function ensureClosureAttendanceQrKey(): string {
  if ((process.env[EPHEMERAL_ATTENDANCE_QR_KEY_ENV] ?? '').trim() === '') {
    process.env[EPHEMERAL_ATTENDANCE_QR_KEY_ENV] = randomBytes(ATTENDANCE_QR_KEY_BYTES).toString(
      'base64',
    )
  }
  return getClosureAttendanceQrKey(process.env)
}

const UNPRIVILEGED_PORT_MIN = 1024
const UNPRIVILEGED_PORT_SPAN = 65535 - UNPRIVILEGED_PORT_MIN + 1
const DEFAULT_R2_MOCK_PORT_OFFSET = 18104 - SALON_CLOSURE_DEFAULT_PORT
const R2_MOCK_LITERAL_RE = /^http:\/\/127\.0\.0\.1:(\d{1,5})\/?$/i
const R2_MOCK_OS_ENV_KEYS = [
  'PATH',
  'Path',
  'PATHEXT',
  'SystemRoot',
  'COMSPEC',
  'WINDIR',
  'TEMP',
  'TMP',
  'TMPDIR',
  'HOME',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'NODE_ENV',
] as const

/**
 * Starts the loopback R2 mock endpoint automatically only when neither an
 * explicit mock endpoint nor any ambient `R2_*` configuration is present.
 * Ambient `R2_*` variables are left untouched so `resolveSalonClosureBoundary`
 * still fails closed on live storage configuration.
 */
export function ensureClosureR2MockEndpoint(): void {
  if (
    (process.env.SALON_CLOSURE_R2_MOCK_ENDPOINT ?? '').trim() === '' &&
    R2_ENV_VARS.every((key) => (process.env[key] ?? '').trim() === '')
  ) {
    const rawAppPort = (process.env.SALON_CLOSURE_PORT ?? '').trim()
    const parsedAppPort = /^\d+$/.test(rawAppPort) ? Number(rawAppPort) : SALON_CLOSURE_DEFAULT_PORT
    const appPort =
      Number.isInteger(parsedAppPort) && parsedAppPort >= UNPRIVILEGED_PORT_MIN && parsedAppPort <= 65535
        ? parsedAppPort
        : SALON_CLOSURE_DEFAULT_PORT
    const mockPort =
      UNPRIVILEGED_PORT_MIN +
      ((((appPort - UNPRIVILEGED_PORT_MIN + DEFAULT_R2_MOCK_PORT_OFFSET) % UNPRIVILEGED_PORT_SPAN) +
        UNPRIVILEGED_PORT_SPAN) %
        UNPRIVILEGED_PORT_SPAN)
    process.env.SALON_CLOSURE_R2_MOCK_ENDPOINT = `http://127.0.0.1:${mockPort}`
  }
}

/**
 * Minimal environment for the standalone R2 mock process: OS runtime keys only,
 * plus the loopback endpoint. Never forwards ambient secrets, PG, or R2 values.
 */
export function buildR2MockWebServerEnv(
  endpoint: string,
  sourceEnv: Readonly<Record<string, string | undefined>> = process.env,
): Record<string, string> {
  const env: Record<string, string> = {}
  for (const key of R2_MOCK_OS_ENV_KEYS) {
    const value = sourceEnv[key]
    if (typeof value === 'string') env[key] = value
  }
  env.SALON_CLOSURE_R2_MOCK_ENDPOINT = endpoint
  return env
}

function toSingleQuotedShellJsLiteral(value: string): string {
  if (/[\r\n"`$%]/.test(value)) {
    throw new Error('R2 mock command arguments must not contain quotes, shell metacharacters, or line breaks.')
  }
  const normalized = value.replace(/\\/g, '/').replace(/'/g, "\\'")
  return `'${normalized}'`
}

/**
 * Builds a `node -e` launcher that spawns `salon-r2-mock.mjs` with a clean
 * environment composed only of basic OS runtime variables plus the loopback
 * mock endpoint. Needed because Playwright merges `webServer.env` on top of
 * ambient `process.env`, so the child would otherwise inherit PG/secrets.
 */
export function buildR2MockCommand(r2MockScriptPath: string, r2MockEndpoint: string): string {
  const scriptLiteral = toSingleQuotedShellJsLiteral(r2MockScriptPath)
  const endpointLiteral = toSingleQuotedShellJsLiteral(r2MockEndpoint)
  const statements = [
    "const cp=require('node:child_process'),os=require('node:os');",
    `const keys=${toSingleQuotedJsList(R2_MOCK_OS_ENV_KEYS)};`,
    'const cleanEnv={};',
    "for(const k of keys){if(typeof process.env[k]==='string')cleanEnv[k]=process.env[k];}",
    `cleanEnv.SALON_CLOSURE_R2_MOCK_ENDPOINT=${endpointLiteral};`,
    `const child=cp.spawn(process.execPath,[${scriptLiteral}],{stdio:'inherit',env:cleanEnv});`,
    "const stop=(s)=>{if(child.killed===false)child.kill(s);};",
    "process.on('SIGINT',()=>stop('SIGINT'));",
    "process.on('SIGTERM',()=>stop('SIGTERM'));",
    "child.on('error',(e)=>{console.error(e);process.exit(1);});",
    "child.on('exit',(code,signal)=>{if(signal){const n=128+((os.constants.signals[signal])||15);try{process.kill(process.pid,signal);}catch{}process.exit(n);}process.exit(code===null?1:code);});",
  ]
  return `node -e "${statements.join(' ')}"`
}

const R2_MOCK_CONFIG = {
  publicBucket: 'salon-closure-public',
  privateBucket: 'salon-closure-private',
  accessKeyId: 'closure-mock-access-key',
  secretAccessKey: 'closure-mock-secret-key',
  privateAccessKeyId: 'closure-mock-private-access-key',
  privateSecretAccessKey: 'closure-mock-private-secret-key',
} as const

const GATEWAY_MODE_ENV_VARS = ['MYFATOORAH_MODE', 'TAP_MODE', 'UPAYMENTS_MODE'] as const

const REAL_GATEWAY_BASES: ReadonlyArray<{
  readonly provider: SalonClosureProvider
  readonly base: string
}> = [
  { provider: 'myfatoorah', base: 'https://apitest.myfatoorah.com/v2' },
  { provider: 'myfatoorah', base: 'https://api.myfatoorah.com/v2' },
  { provider: 'tap', base: 'https://api.tap.company/v2' },
  { provider: 'upayments', base: 'https://sandboxapi.upayments.com/api/v1' },
  { provider: 'upayments', base: 'https://uapi.upayments.com/api/v1' },
]

const LOOPBACK_URL_ENV_VARS = [
  'AUTH_URL',
  'NEXTAUTH_URL',
  'NEXTAUTH_URL_INTERNAL',
  'NEXT_PUBLIC_APP_URL',
] as const

const LIVE_PROVIDER_KEY_PATTERN = /(?:MYFATOORAH|TAP|UPAYMENTS).*_LIVE_/i

/**
 * Ambient PostgreSQL connection overrides that can redirect `pg` away from the
 * explicitly isolated database URL.
 */
export const FORBIDDEN_AMBIENT_PG_ENV_VARS = [
  'PGHOST',
  'PGHOSTADDR',
  'PGPORT',
  'PGSERVICE',
  'PGSERVICEFILE',
  'PGPASSFILE',
  'PGDATABASE',
] as const

export type SalonClosureMockMode = 'loopback'
export type SalonClosureAppMode = 'start' | 'dev'

export interface SalonClosureMockBindings {
  readonly mode: SalonClosureMockMode
  readonly endpoints: Readonly<Record<SalonClosureProvider, string | null>>
}

export interface PreflightQueryRow {
  readonly db?: string
  readonly r?: string
  readonly rolsuper?: boolean
  readonly rolbypassrls?: boolean
  readonly exists?: string | null
}

export interface PreflightQueryResult {
  readonly rows: readonly PreflightQueryRow[]
}

export interface PreflightClientLike {
  connect?: () => Promise<unknown>
  query: (sql: string) => Promise<PreflightQueryResult>
  end?: () => Promise<unknown>
}

export interface PreflightDirentLike {
  readonly name: string
  isDirectory: () => boolean
  isFile: () => boolean
}

export interface PreflightFsLike {
  existsSync: (targetPath: string) => boolean
  readFileSync: (targetPath: string, encoding: 'utf8') => string
  statSync: (targetPath: string) => { isDirectory: () => boolean }
  readdirSync: (targetPath: string, options: { withFileTypes: true }) => readonly PreflightDirentLike[]
}

export interface PreflightPathLike {
  join: (...parts: string[]) => string
}

export type QueryableClient = {
  query: pg.Client['query']
}

interface ClosureDatabasePreflightCoreOptions {
  readonly Client?: new (config: { connectionString: string; options: string }) => PreflightClientLike
  readonly databaseUrl: string
  readonly privilegedDatabaseUrl: string | null
  readonly appMode: SalonClosureAppMode
  readonly expectedDatabaseName: string
  readonly tenantClient?: PreflightClientLike
  readonly privilegedClient?: PreflightClientLike
  readonly gatewayAppOrigin?: string
  readonly repoRoot?: string
  readonly fs?: PreflightFsLike
  readonly path?: PreflightPathLike
}

export interface VerifyClosureDatabasePreflightOptions {
  readonly databaseUrl: string
  readonly privilegedDatabaseUrl: string | null
  readonly appMode: SalonClosureAppMode
  readonly expectedDatabaseName: string
  readonly tenantClient?: QueryableClient
  readonly privilegedClient?: QueryableClient
}

export interface SalonClosureDatabaseTarget {
  readonly url: URL
  readonly databaseName: string
}

export interface SalonClosureDatabasePair {
  readonly tenant: SalonClosureDatabaseTarget
  readonly privileged: SalonClosureDatabaseTarget | null
}

export interface SalonClosureIsolationBoundary {
  readonly port: number
  readonly baseURL: string
  readonly gatewayAppOrigin: string
  readonly databaseUrl: string | null
  readonly privilegedDatabaseUrl: string | null
  readonly databaseName: string | null
  readonly appMode: SalonClosureAppMode
  readonly mocks: SalonClosureMockBindings
  readonly r2MockEndpoint: string | null
  readonly storageDir: string
  readonly outputDir: string
  readonly reportDir: string
  readonly resultsJsonFile: string
  readonly allowedOrigins: readonly string[]
}

export type SalonClosureRuntimeBoundary = SalonClosureIsolationBoundary & {
  readonly databaseUrl: string
  readonly databaseName: string
  readonly privilegedDatabaseUrl: string | null
}

const ISOLATED_DB_NAME_PATTERN = /^(?:test_|salon_closure_)[a-z0-9_]+$/i

const CONFIG_DIR = __dirname
const REPO_ROOT = path.resolve(CONFIG_DIR, '..')

function isIpv4OrLocalhost(host: string): boolean {
  const normalized = normalizeHost(host).toLowerCase()
  return normalized === '127.0.0.1' || normalized === 'localhost'
}

/**
 * Verifies that the workspace root contains no `.env*` files other than
 * `.env.example`, preventing Next.js from loading ambient credentials.
 */
export function assertNoDotEnvFiles(dir: string = REPO_ROOT): void {
  const offending = readdirSync(dir).filter(
    (name) => /^\.env(\.|$)/i.test(name) && name.toLowerCase() !== '.env.example',
  )
  if (offending.length > 0) {
    throw new Error(
      `Refusing to run Salon closure harness with .env file(s) present in workspace root: ${offending.join(', ')}.`,
    )
  }
}

/**
 * Parses and enforces that `rawUrl` is a clean `http:` loopback origin with no
 * credentials, path, query string, or fragment. Optionally rejects port 3000
 * or IPv6 loopback literals.
 */
export function assertLoopbackHttpOrigin(
  rawUrl: string,
  label: string,
  options?: {
    forbidDefaultDevPort?: boolean
    ipv4LoopbackOnly?: boolean
    requireExplicitPort?: boolean
  },
): URL {
  const trimmed = rawUrl.trim()
  if (trimmed === '') {
    throw new Error(`${label} must be a non-empty loopback http:// origin.`)
  }
  if (trimmed.includes('?') || trimmed.includes('#')) {
    throw new Error(`${label} must not contain a query string or fragment.`)
  }

  const rawExplicitPortMatch = /^http:\/\/(?:\[[^\]]+\]|[^/:?#]+):(\d{1,5})(?:\/)?$/i.exec(
    trimmed,
  )
  let rawExplicitPort: number | null = null
  if (rawExplicitPortMatch !== null) {
    const candidatePort = Number(rawExplicitPortMatch[1])
    if (Number.isInteger(candidatePort) && candidatePort >= 1 && candidatePort <= 65535) {
      rawExplicitPort = candidatePort
    }
  }
  if (options?.requireExplicitPort && rawExplicitPort === null) {
    throw new Error(`${label} must include an explicit port between 1 and 65535.`)
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error(`${label} is not a valid URL.`)
  }

  if (parsed.protocol !== 'http:') {
    throw new Error(`${label} must use the http: protocol (received ${parsed.protocol}).`)
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error(`${label} must not embed credentials in the URL.`)
  }
  if (options?.ipv4LoopbackOnly) {
    if (!isIpv4OrLocalhost(parsed.hostname)) {
      throw new Error(
        `${label} must target an IPv4 loopback host (localhost or 127.0.0.1); received "${normalizeHost(parsed.hostname)}".`,
      )
    }
  } else if (!isLocalHost(parsed.hostname)) {
    throw new Error(
      `${label} must target a loopback host (localhost, 127.0.0.1, or ::1); received "${normalizeHost(parsed.hostname)}".`,
    )
  }
  if (parsed.pathname !== '' && parsed.pathname !== '/') {
    throw new Error(`${label} must not contain a pathname (received "${parsed.pathname}").`)
  }
  if (parsed.search !== '' || parsed.hash !== '') {
    throw new Error(`${label} must not contain a query string or fragment.`)
  }

  const effectivePort = parsed.port === '' ? 80 : Number(parsed.port)
  if (!Number.isInteger(effectivePort) || effectivePort < 1 || effectivePort > 65535) {
    throw new Error(`${label} specifies an invalid port.`)
  }
  if (options?.forbidDefaultDevPort && effectivePort === 3000) {
    throw new Error(`${label} must not use port 3000 (reserved for the ordinary dev server).`)
  }

  return parsed
}

/**
 * Verifies that `env` contains none of the forbidden live external credentials,
 * no dynamic `*_LIVE_*` gateway variables, no `'live'` gateway modes, and no
 * non-loopback app/auth origin overrides. Never includes environment values in
 * the thrown error.
 */
export function assertNoLiveCredentials(
  env: Readonly<Record<string, string | undefined>> = process.env,
): void {
  const offending = new Set<string>()
  for (const name of FORBIDDEN_LIVE_CREDENTIAL_ENV_VARS) {
    const value = env[name]
    if (typeof value === 'string' && value.trim() !== '') {
      offending.add(name)
    }
  }
  for (const [key, value] of Object.entries(env)) {
    if (
      LIVE_PROVIDER_KEY_PATTERN.test(key) &&
      typeof value === 'string' &&
      value.trim() !== ''
    ) {
      offending.add(key)
    }
  }
  if (offending.size > 0) {
    throw new Error(
      `Refusing to run Salon closure harness with live credential environment variables set: ${Array.from(offending).join(', ')}.`,
    )
  }

  const liveModes: string[] = []
  for (const modeVar of GATEWAY_MODE_ENV_VARS) {
    const value = env[modeVar]
    if (typeof value === 'string' && value.trim().toLowerCase() === 'live') {
      liveModes.push(modeVar)
    }
  }
  if (liveModes.length > 0) {
    throw new Error(
      `Refusing to run Salon closure harness with live gateway mode set: ${liveModes.join(', ')}.`,
    )
  }

  const nonLoopbackUrls: string[] = []
  for (const urlVar of LOOPBACK_URL_ENV_VARS) {
    const value = env[urlVar]
    if (typeof value !== 'string' || value.trim() === '') continue
    try {
      assertLoopbackHttpOrigin(value, urlVar)
    } catch {
      nonLoopbackUrls.push(urlVar)
    }
  }
  if (nonLoopbackUrls.length > 0) {
    throw new Error(
      `Refusing to run Salon closure harness with non-loopback app/auth origin variable(s): ${nonLoopbackUrls.join(', ')}.`,
    )
  }
}

/**
 * Verifies that a closure database URL is strictly local, has no ambient PG
 * override variables set, carries no query parameters other than
 * `sslmode=disable`, and targets an isolated `test_*` or `salon_closure_*` DB.
 */
export function assertIsolatedDatabaseTarget(
  databaseUrl: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
  label = 'SALON_CLOSURE_DATABASE_URL',
): SalonClosureDatabaseTarget {
  const trimmed = databaseUrl.trim()
  if (trimmed === '') {
    throw new Error(`${label} must be set to an isolated local PostgreSQL database.`)
  }

  assertLocalDatabaseUrl(trimmed)

  const ambientSet: string[] = []
  for (const name of FORBIDDEN_AMBIENT_PG_ENV_VARS) {
    const value = env[name]
    if (typeof value === 'string' && value.trim() !== '') {
      ambientSet.push(name)
    }
  }
  if (ambientSet.length > 0) {
    throw new Error(
      `Refusing to connect to the closure database while ambient PostgreSQL variables are set: ${ambientSet.join(', ')}.`,
    )
  }

  const parsed = new URL(trimmed)
  for (const [key, value] of parsed.searchParams.entries()) {
    if (key !== 'sslmode' || value !== 'disable') {
      throw new Error(
        `Refusing ${label} query parameter "${key}": only sslmode=disable is allowed.`,
      )
    }
  }

  const rawPath = parsed.pathname.replace(/^\/+/, '')
  if (rawPath === '' || rawPath.includes('/')) {
    throw new Error(`${label} must specify a single database name in the pathname.`)
  }
  const databaseName = decodeURIComponent(rawPath)
  if (!ISOLATED_DB_NAME_PATTERN.test(databaseName)) {
    throw new Error(
      `Refusing closure database "${databaseName}" from ${label}: database name must match ${ISOLATED_DB_NAME_PATTERN.source}.`,
    )
  }

  return { url: parsed, databaseName }
}

/**
 * Validates the tenant (`DATABASE_URL`) and privileged (`DATABASE_PRIVILEGED_URL`)
 * database URL pair for the isolated closure server, matching `src/lib/db/pool.ts`.
 *
 * - Both URLs must target the exact same loopback host, port, and isolated DB.
 * - In `'start'` mode, the privileged URL is mandatory and must use a distinct
 *   login (`username`) and URL from the tenant URL.
 * - In `'dev'` mode, the privileged URL may be omitted; if provided, it must
 *   still target the same DB with a distinct login.
 */
export function assertIsolatedDatabasePair(
  tenantUrl: string,
  privilegedUrl: string | undefined,
  appMode: SalonClosureAppMode,
  env: Readonly<Record<string, string | undefined>> = process.env,
): SalonClosureDatabasePair {
  const tenant = assertIsolatedDatabaseTarget(tenantUrl, env, 'SALON_CLOSURE_DATABASE_URL')
  const trimmedPrivileged = (privilegedUrl ?? '').trim()

  if (trimmedPrivileged === '') {
    if (appMode === 'start') {
      throw new Error(
        'SALON_CLOSURE_PRIVILEGED_DATABASE_URL is required when SALON_CLOSURE_APP_MODE is "start" (tenant and privileged logins must be separate in production).',
      )
    }
    return { tenant, privileged: null }
  }

  const privileged = assertIsolatedDatabaseTarget(
    trimmedPrivileged,
    env,
    'SALON_CLOSURE_PRIVILEGED_DATABASE_URL',
  )

  const tenantHost = normalizeHost(tenant.url.hostname).toLowerCase()
  const privilegedHost = normalizeHost(privileged.url.hostname).toLowerCase()
  const tenantPort = tenant.url.port === '' ? '5432' : tenant.url.port
  const privilegedPort = privileged.url.port === '' ? '5432' : privileged.url.port

  if (
    tenantHost !== privilegedHost ||
    tenantPort !== privilegedPort ||
    tenant.databaseName !== privileged.databaseName
  ) {
    throw new Error(
      'SALON_CLOSURE_DATABASE_URL and SALON_CLOSURE_PRIVILEGED_DATABASE_URL must target the exact same loopback host, port, and isolated database name.',
    )
  }

  const tenantUser = decodeURIComponent(tenant.url.username)
  const privilegedUser = decodeURIComponent(privileged.url.username)
  if (tenantUrl.trim() === trimmedPrivileged || tenantUser === privilegedUser) {
    throw new Error(
      'SALON_CLOSURE_DATABASE_URL (tenant login) and SALON_CLOSURE_PRIVILEGED_DATABASE_URL (owner login) must use distinct PostgreSQL logins and URLs.',
    )
  }

  return { tenant, privileged }
}

function getEnvCaseInsensitive(
  env: Readonly<Record<string, string | undefined>>,
  name: string,
): string | undefined {
  if (Object.prototype.hasOwnProperty.call(env, name)) {
    return env[name]
  }
  const target = name.toUpperCase()
  for (const [key, value] of Object.entries(env)) {
    if (key.toUpperCase() === target) {
      return value
    }
  }
  return undefined
}

/**
 * Self-contained plain-JS-body helper shared by `assertStartBuildGatewayOrigin`
 * and `runClosureDatabasePreflightCore` (which is serialized via `.toString()`
 * into `closure-db-preflight.cjs`). Must not reference any outer variables or
 * `require(...)` so `.toString()` works standalone.
 */
function assertStartBuildGatewayOriginCore(opts: {
  readonly fs: PreflightFsLike
  readonly path: PreflightPathLike
  readonly repoRoot: string
  readonly gatewayAppOrigin: string
}): void {
  const preflightFs = opts.fs
  const preflightPath = opts.path
  const repoRoot = opts.repoRoot
  const gatewayAppOrigin = opts.gatewayAppOrigin
  const nextDir = preflightPath.join(repoRoot, '.next')

  const buildIdPath = preflightPath.join(nextDir, 'BUILD_ID')
  if (!preflightFs.existsSync(buildIdPath)) {
    throw new Error(
      'SALON_CLOSURE_APP_MODE=start requires an existing Next.js production build (missing ' +
        buildIdPath +
        '). Build with NEXT_PUBLIC_APP_URL=' +
        gatewayAppOrigin +
        ' before running SALON_CLOSURE_APP_MODE=start.',
    )
  }

  const requiredServerFilesPath = preflightPath.join(nextDir, 'required-server-files.json')
  if (!preflightFs.existsSync(requiredServerFilesPath)) {
    throw new Error(
      'SALON_CLOSURE_APP_MODE=start requires ' +
        requiredServerFilesPath +
        ' (Next.js production build metadata is missing). Rebuild with NEXT_PUBLIC_APP_URL=' +
        gatewayAppOrigin +
        ' before running SALON_CLOSURE_APP_MODE=start.',
    )
  }
  let requiredServerFiles: unknown = undefined
  try {
    requiredServerFiles = JSON.parse(preflightFs.readFileSync(requiredServerFilesPath, 'utf8'))
  } catch {
    throw new Error(
      'Unable to parse ' +
        requiredServerFilesPath +
        '. Rebuild with NEXT_PUBLIC_APP_URL=' +
        gatewayAppOrigin +
        ' before running SALON_CLOSURE_APP_MODE=start.',
    )
  }
  const requiredServerFilesRecord = requiredServerFiles as
    | { version?: unknown; config?: unknown }
    | null
    | undefined
  if (
    requiredServerFilesRecord === null ||
    typeof requiredServerFilesRecord !== 'object' ||
    Array.isArray(requiredServerFilesRecord)
  ) {
    throw new Error(
      'Next.js production build metadata ' +
        requiredServerFilesPath +
        ' is not a JSON object. Rebuild with NEXT_PUBLIC_APP_URL=' +
        gatewayAppOrigin +
        ' before running SALON_CLOSURE_APP_MODE=start.',
    )
  }
  if (typeof requiredServerFilesRecord.version !== 'number') {
    throw new Error(
      'Next.js production build metadata ' +
        requiredServerFilesPath +
        ' is missing a numeric "version" field. Rebuild with NEXT_PUBLIC_APP_URL=' +
        gatewayAppOrigin +
        ' before running SALON_CLOSURE_APP_MODE=start.',
    )
  }
  const serverConfig = requiredServerFilesRecord.config
  if (serverConfig === null || typeof serverConfig !== 'object' || Array.isArray(serverConfig)) {
    throw new Error(
      'Next.js production build metadata ' +
        requiredServerFilesPath +
        ' is missing a "config" object. Rebuild with NEXT_PUBLIC_APP_URL=' +
        gatewayAppOrigin +
        ' before running SALON_CLOSURE_APP_MODE=start.',
    )
  }
  const bakedAppUrl = (serverConfig as { env?: { NEXT_PUBLIC_APP_URL?: unknown } }).env
    ?.NEXT_PUBLIC_APP_URL
  if (typeof bakedAppUrl === 'string' && bakedAppUrl.trim() !== '') {
    let bakedOrigin: string | null = null
    try {
      bakedOrigin = new URL(bakedAppUrl.trim()).origin
    } catch {
      bakedOrigin = null
    }
    if (bakedOrigin !== gatewayAppOrigin) {
      throw new Error(
        'Next.js production build baked NEXT_PUBLIC_APP_URL="' +
          bakedAppUrl +
          '" (origin ' +
          (bakedOrigin || 'invalid') +
          '), which disagrees with the closure gateway origin ' +
          gatewayAppOrigin +
          '. Rebuild with NEXT_PUBLIC_APP_URL=' +
          gatewayAppOrigin +
          ' before running SALON_CLOSURE_APP_MODE=start.',
      )
    }
  }
  const bakedBaseDomain = (serverConfig as { env?: { NEXT_PUBLIC_BASE_DOMAIN?: unknown } }).env
    ?.NEXT_PUBLIC_BASE_DOMAIN
  if (typeof bakedBaseDomain === 'string' && bakedBaseDomain.trim() !== '') {
    const normalizedBakedBase = bakedBaseDomain
      .trim()
      .replace(/^https?:\/\//i, '')
      .split('/')[0]
      .split(':')[0]
      .replace(/^\.+|\.+$/g, '')
      .toLowerCase()
    if (normalizedBakedBase !== 'localhost') {
      throw new Error(
        'Next.js production build baked NEXT_PUBLIC_BASE_DOMAIN="' +
          bakedBaseDomain +
          '" (normalized "' +
          (normalizedBakedBase || 'invalid') +
          '"), which must be "localhost" for SALON_CLOSURE_APP_MODE=start (otherwise NextAuth cookies fail with MissingCSRF on loopback). Rebuild with NEXT_PUBLIC_APP_URL=' +
          gatewayAppOrigin +
          ' NEXT_PUBLIC_BASE_DOMAIN=localhost before running SALON_CLOSURE_APP_MODE=start.',
      )
    }
  }

  const authRoutePath = preflightPath.join(
    nextDir,
    'server',
    'app',
    'api',
    'auth',
    '[...nextauth]',
    'route.js',
  )
  if (!preflightFs.existsSync(authRoutePath)) {
    throw new Error(
      'SALON_CLOSURE_APP_MODE=start requires the built NextAuth route ' +
        authRoutePath +
        ' (missing from the Next.js production build). Rebuild with NEXT_PUBLIC_APP_URL=' +
        gatewayAppOrigin +
        ' NEXT_PUBLIC_BASE_DOMAIN=localhost before running SALON_CLOSURE_APP_MODE=start.',
    )
  }

  const webhookRoutePath = preflightPath.join(
    nextDir,
    'server',
    'app',
    'api',
    'payments',
    'webhook',
    '[provider]',
    '[connectionId]',
    'route.js',
  )
  if (!preflightFs.existsSync(webhookRoutePath)) {
    throw new Error(
      'SALON_CLOSURE_APP_MODE=start requires the built webhook route ' +
        webhookRoutePath +
        ' (missing from the Next.js production build). Rebuild with NEXT_PUBLIC_APP_URL=' +
        gatewayAppOrigin +
        ' before running SALON_CLOSURE_APP_MODE=start.',
    )
  }

  const webhookNeedle = '/api/payments/webhook/'
  const webhookPattern = /https?:\/\/[^\s"'`\\]+\/api\/payments\/webhook\//g
  const localEnvPattern =
    /process\.env(?:\.NEXT_PUBLIC_APP_URL(?![A-Za-z0-9_$])|\[['"]NEXT_PUBLIC_APP_URL['"]\])/
  const escapedOrigin = gatewayAppOrigin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const exactQuotedOriginPattern = new RegExp('([\'"`])' + escapedOrigin + '\\/?\\1')
  const quotedUrlPattern = /(["'`])(https?:\/\/[^"'`\s\\]+)\1/g
  const pendingDirs = [
    preflightPath.join(nextDir, 'server', 'app', 'api', 'payments', 'webhook'),
    preflightPath.join(nextDir, 'server', 'chunks'),
  ].filter((dir) => preflightFs.existsSync(dir) && preflightFs.statSync(dir).isDirectory())
  let webhookFilesFound = 0
  let webhookBuilderHits = 0
  while (pendingDirs.length > 0) {
    const currentDir = pendingDirs.pop() as string
    for (const entry of preflightFs.readdirSync(currentDir, { withFileTypes: true })) {
      const fullPath = preflightPath.join(currentDir, entry.name)
      if (entry.isDirectory()) {
        pendingDirs.push(fullPath)
        continue
      }
      if (!entry.isFile() || !entry.name.endsWith('.js')) continue
      const content = preflightFs.readFileSync(fullPath, 'utf8')
      if (content.indexOf(webhookNeedle) === -1) continue
      webhookFilesFound += 1
      webhookPattern.lastIndex = 0
      let match = webhookPattern.exec(content)
      while (match !== null) {
        if (content[match.index + match[0].length] === '[') {
          match = webhookPattern.exec(content)
          continue
        }
        let matchedOrigin: string | null = null
        try {
          matchedOrigin = new URL(match[0]).origin
        } catch {
          matchedOrigin = null
        }
        if (matchedOrigin !== gatewayAppOrigin) {
          throw new Error(
            'Next.js production build inlined webhook origin ' +
              (matchedOrigin || match[0]) +
              ' in ' +
              fullPath +
              ', which disagrees with the closure gateway origin ' +
              gatewayAppOrigin +
              '. Rebuild with NEXT_PUBLIC_APP_URL=' +
              gatewayAppOrigin +
              ' before running SALON_CLOSURE_APP_MODE=start.',
          )
        }
        match = webhookPattern.exec(content)
      }
      let searchFrom = 0
      while (searchFrom < content.length) {
        const idx = content.indexOf(webhookNeedle, searchFrom)
        if (idx === -1) break
        if (content[idx + webhookNeedle.length] === '[') {
          searchFrom = idx + webhookNeedle.length
          continue
        }
        webhookBuilderHits += 1
        const localWindow = content.slice(Math.max(0, idx - 1500), Math.min(content.length, idx + 300))
        const hasLocalEnv = localEnvPattern.test(localWindow)
        const hasExactOrigin = exactQuotedOriginPattern.test(localWindow)
        if (!hasLocalEnv) {
          const builderWindow = content.slice(
            Math.max(0, idx - 500),
            Math.min(content.length, idx + 200),
          )
          quotedUrlPattern.lastIndex = 0
          let urlMatch = quotedUrlPattern.exec(builderWindow)
          while (urlMatch !== null) {
            let urlOrigin: string | null = null
            try {
              urlOrigin = new URL(urlMatch[2]).origin
            } catch {
              urlOrigin = null
            }
            if (urlOrigin !== gatewayAppOrigin) {
              throw new Error(
                'Next.js production build file ' +
                  fullPath +
                  ' builds /api/payments/webhook/ with a baked URL origin ' +
                  (urlOrigin || urlMatch[2]) +
                  ', which disagrees with the closure gateway origin ' +
                  gatewayAppOrigin +
                  '. Rebuild with NEXT_PUBLIC_APP_URL=' +
                  gatewayAppOrigin +
                  ' before running SALON_CLOSURE_APP_MODE=start.',
              )
            }
            urlMatch = quotedUrlPattern.exec(builderWindow)
          }
        }
        if (!hasLocalEnv && !hasExactOrigin) {
          throw new Error(
            'Next.js production build file ' +
              fullPath +
              ' references /api/payments/webhook/ without process.env.NEXT_PUBLIC_APP_URL or the exact origin ' +
              gatewayAppOrigin +
              ' within the local bundle window; the webhook origin was baked with a different/empty value. Rebuild with NEXT_PUBLIC_APP_URL=' +
              gatewayAppOrigin +
              ' before running SALON_CLOSURE_APP_MODE=start.',
          )
        }
        searchFrom = idx + webhookNeedle.length
      }
    }
  }
  if (webhookFilesFound === 0) {
    throw new Error(
      'SALON_CLOSURE_APP_MODE=start requires at least one built webhook bundle under ' +
        preflightPath.join(nextDir, 'server') +
        ' referencing /api/payments/webhook/ (none found). Rebuild with NEXT_PUBLIC_APP_URL=' +
        gatewayAppOrigin +
        ' before running SALON_CLOSURE_APP_MODE=start.',
    )
  }
  if (webhookBuilderHits === 0) {
    throw new Error(
      'SALON_CLOSURE_APP_MODE=start requires at least one actual webhook URL builder under ' +
        preflightPath.join(nextDir, 'server') +
        ' referencing /api/payments/webhook/ (only route metadata patterns were found). Rebuild with NEXT_PUBLIC_APP_URL=' +
        gatewayAppOrigin +
        ' before running SALON_CLOSURE_APP_MODE=start.',
    )
  }
}

/**
 * Plain-JS-body runtime helper validating loopback `Set-Cookie` headers from
 * `GET /api/auth/csrf` so a production build baked with a non-localhost
 * `NEXT_PUBLIC_BASE_DOMAIN` fails with a clear rebuild error instead of
 * surfacing as NextAuth MissingCSRF on `SALON_CLOSURE_APP_MODE=start`.
 * Must not reference any outer variables or `require(...)` so `.toString()`
 * works standalone when embedded in `closure-db-preflight.cjs`.
 */
function assertLoopbackAuthCookieHeadersCore(
  setCookieHeaders: readonly string[] | string | undefined | null,
  gatewayAppOrigin: string,
  options?: { readonly requireCsrfCookie?: boolean },
): void {
  const rawHeaders: readonly unknown[] = Array.isArray(setCookieHeaders)
    ? setCookieHeaders
    : typeof setCookieHeaders === 'string'
      ? [setCookieHeaders]
      : []
  let sawCsrfCookie = false
  for (const rawHeader of rawHeaders) {
    if (typeof rawHeader !== 'string') continue
    const parts = rawHeader.split(';')
    const first = parts[0] ?? ''
    const eqIdx = first.indexOf('=')
    if (eqIdx <= 0) continue
    const name = first.slice(0, eqIdx).trim()
    const lowerName = name.toLowerCase()
    const attrs = parts
      .slice(1)
      .map((attr) => attr.trim().toLowerCase())
      .filter((attr) => attr.length > 0)
    if (lowerName.startsWith('__host-') || lowerName.startsWith('__secure-')) {
      throw new Error(
        'Next.js server emitted a __Host-/__Secure- prefixed "' +
          name +
          '" cookie on loopback HTTP, which browsers reject (build baked a non-localhost NEXT_PUBLIC_BASE_DOMAIN, causing MissingCSRF on SALON_CLOSURE_APP_MODE=start). Rebuild with NEXT_PUBLIC_APP_URL=' +
          gatewayAppOrigin +
          ' NEXT_PUBLIC_BASE_DOMAIN=localhost.',
      )
    }
    if (attrs.some((attr) => attr === 'secure')) {
      throw new Error(
        'Next.js server emitted a Secure "' +
          name +
          '" cookie on loopback HTTP (build baked a non-localhost NEXT_PUBLIC_BASE_DOMAIN, causing MissingCSRF on SALON_CLOSURE_APP_MODE=start). Rebuild with NEXT_PUBLIC_APP_URL=' +
          gatewayAppOrigin +
          ' NEXT_PUBLIC_BASE_DOMAIN=localhost.',
      )
    }
    if (attrs.some((attr) => attr.startsWith('domain='))) {
      throw new Error(
        'Next.js server emitted a Domain-scoped "' +
          name +
          '" cookie on loopback HTTP (expected host-only cookie without Domain attribute; build baked a non-localhost NEXT_PUBLIC_BASE_DOMAIN, causing MissingCSRF on SALON_CLOSURE_APP_MODE=start). Rebuild with NEXT_PUBLIC_APP_URL=' +
          gatewayAppOrigin +
          ' NEXT_PUBLIC_BASE_DOMAIN=localhost.',
      )
    }
    if (lowerName === 'company-auth.csrf-token') {
      sawCsrfCookie = true
    }
  }
  const requireCsrfCookie = !options || options.requireCsrfCookie !== false
  if (requireCsrfCookie && !sawCsrfCookie) {
    throw new Error(
      'GET /api/auth/csrf did not emit the required host-only "company-auth.csrf-token" Set-Cookie header. Rebuild with NEXT_PUBLIC_APP_URL=' +
        gatewayAppOrigin +
        ' NEXT_PUBLIC_BASE_DOMAIN=localhost.',
    )
  }
}

/**
 * Verifies that loopback `Set-Cookie` headers emitted by the running server
 * carry the host-only `company-auth.csrf-token` cookie without `Secure` or
 * `Domain` attributes or `__Host-`/`__Secure-` prefixes.
 */
export function assertLoopbackAuthCookieHeaders(
  setCookieHeaders: readonly string[] | string | undefined | null,
  gatewayAppOrigin: string,
  options?: { readonly requireCsrfCookie?: boolean },
): void {
  assertLoopbackAuthCookieHeadersCore(setCookieHeaders, gatewayAppOrigin, options)
}

/**
 * Plain-JS-body runtime helper that probes `GET /api/auth/csrf` once the
 * `next start` child server is up and validates the emitted `Set-Cookie`
 * headers on loopback HTTP. Returns a cleanup callback used by signal and
 * child-exit handlers. Must stay free of outer closures and `require(...)` so
 * `.toString()` works when embedded in `closure-db-preflight.cjs`.
 */
function startLoopbackAuthCookieProbeCore(opts: {
  readonly http: {
    readonly request: (
      options: {
        readonly hostname: string
        readonly port: number
        readonly path: string
        readonly method: string
        readonly timeout: number
      },
      callback: (res: {
        readonly statusCode?: number
        readonly headers: Readonly<Record<string, string | string[] | undefined>>
        readonly resume: () => void
      }) => void,
    ) => {
      readonly on: (event: string, listener: (arg?: unknown) => void) => void
      readonly destroy: (err?: Error) => void
      readonly end: () => void
    }
  }
  readonly port: number
  readonly gatewayOrigin: string
  readonly child: {
    readonly killed: boolean
    readonly kill: (signal: string) => unknown
  }
}): () => void {
  let probeDone = false
  let probeTimer: ReturnType<typeof setTimeout> | null = null
  let probeReq: { readonly destroy: (err?: Error) => void } | null = null
  const deadline = Date.now() + 60_000
  const cleanup = (): void => {
    probeDone = true
    if (probeTimer) {
      clearTimeout(probeTimer)
      probeTimer = null
    }
    if (probeReq) {
      try {
        probeReq.destroy()
      } catch {}
      probeReq = null
    }
  }
  const failAndExit = (message: string): void => {
    if (probeDone) return
    cleanup()
    console.error(message)
    if (opts.child.killed === false) {
      opts.child.kill('SIGTERM')
    }
    process.exit(1)
  }
  const retryOrFail = (why: string): void => {
    if (probeDone) return
    if (Date.now() >= deadline) {
      failAndExit('Startup auth cookie probe timed out: ' + why)
      return
    }
    probeTimer = setTimeout(probe, 200)
    if (probeTimer && typeof probeTimer.unref === 'function') {
      probeTimer.unref()
    }
  }
  const probe = (): void => {
    if (probeDone) return
    probeTimer = null
    const req = opts.http.request(
      {
        hostname: '127.0.0.1',
        port: opts.port,
        path: '/api/auth/csrf',
        method: 'GET',
        timeout: 5000,
      },
      (res) => {
        res.resume()
        if (probeDone) return
        if (res.statusCode === 200) {
          probeDone = true
          try {
            assertLoopbackAuthCookieHeadersCore(res.headers['set-cookie'], opts.gatewayOrigin)
          } catch (err) {
            console.error(err instanceof Error ? err.message : String(err))
            if (opts.child.killed === false) {
              opts.child.kill('SIGTERM')
            }
            process.exit(1)
          }
          return
        }
        retryOrFail('GET /api/auth/csrf returned HTTP ' + String(res.statusCode))
      },
    )
    probeReq = req
    req.on('timeout', () => {
      req.destroy(new Error('timeout'))
    })
    req.on('error', (err) => {
      const code =
        err && typeof err === 'object' && 'code' in err && typeof err.code === 'string'
          ? err.code
          : 'request_error'
      retryOrFail(code)
    })
    req.on('close', () => {
      if (probeReq === req) {
        probeReq = null
      }
    })
    req.end()
  }
  probe()
  return cleanup
}

/**
 * Plain-JS-body core preflight shared between `verifyClosureDatabasePreflight`
 * and the `webServer.command` launcher (`closure-db-preflight.cjs`).
 * Keep the function body strictly free of TypeScript-only syntax so
 * `.toString()` emits valid plain Node.js code.
 */
async function runClosureDatabasePreflightCore(
  opts: ClosureDatabasePreflightCoreOptions,
): Promise<void> {
  const databaseUrl = opts.databaseUrl
  const privilegedDatabaseUrl = opts.privilegedDatabaseUrl
  const appMode = opts.appMode
  const expectedDatabaseName = opts.expectedDatabaseName
  const ClientCtor = opts.Client
  const providedTenantClient = opts.tenantClient
  const providedPrivilegedClient = opts.privilegedClient
  const gatewayAppOrigin =
    typeof opts.gatewayAppOrigin === 'string' ? opts.gatewayAppOrigin.trim() : ''
  const repoRoot = typeof opts.repoRoot === 'string' ? opts.repoRoot.trim() : ''

  if (appMode === 'start' && !privilegedDatabaseUrl) {
    throw new Error(
      'SALON_CLOSURE_PRIVILEGED_DATABASE_URL is required when SALON_CLOSURE_APP_MODE is "start".',
    )
  }

  if (appMode === 'start' && gatewayAppOrigin && repoRoot) {
    const preflightFs = opts.fs
    const preflightPath = opts.path
    if (!preflightFs || !preflightPath) {
      throw new Error('Preflight fs/path helpers are required when SALON_CLOSURE_APP_MODE is "start".')
    }
    assertStartBuildGatewayOriginCore({
      fs: preflightFs,
      path: preflightPath,
      repoRoot,
      gatewayAppOrigin,
    })
  }

  const mustBeNonPrivilegedTenant = appMode === 'start' || privilegedDatabaseUrl !== null
  const roleQuery =
    'SELECT current_database() AS db, current_user AS r, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user'

  let tenantClient = providedTenantClient
  const ownsTenantClient = !tenantClient
  if (!tenantClient) {
    if (!ClientCtor) {
      throw new Error('pg Client constructor is required when tenantClient is not provided.')
    }
    tenantClient = new ClientCtor({
      connectionString: databaseUrl,
      options: '-c timezone=UTC',
    })
  }

  try {
    if (ownsTenantClient && typeof tenantClient.connect === 'function') {
      await tenantClient.connect()
    }
    const tenantRes = await tenantClient.query(roleQuery)
    const tenantInfo = tenantRes.rows[0]
    if (!tenantInfo || tenantInfo.db !== expectedDatabaseName) {
      const gotDb = tenantInfo && tenantInfo.db ? tenantInfo.db : 'unknown'
      throw new Error(
        'Tenant connection target "' +
          gotDb +
          '" does not match expected database "' +
          expectedDatabaseName +
          '".',
      )
    }
    if (
      mustBeNonPrivilegedTenant &&
      (tenantInfo.rolsuper !== false || tenantInfo.rolbypassrls !== false)
    ) {
      throw new Error(
        'Tenant role "' +
          (tenantInfo.r || 'unknown') +
          '" must have rolsuper=false and rolbypassrls=false when running in "start" mode or with a separate privileged login.',
      )
    }

    await tenantClient.query('BEGIN')
    try {
      await tenantClient.query('SET LOCAL ROLE app_user')
      const appRoleRes = await tenantClient.query(
        'SELECT current_user AS r, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user',
      )
      const appRole = appRoleRes.rows[0]
      if (
        !appRole ||
        appRole.r !== 'app_user' ||
        appRole.rolsuper !== false ||
        appRole.rolbypassrls !== false
      ) {
        throw new Error(
          'SET LOCAL ROLE app_user check failed: got role="' +
            (appRole && appRole.r ? appRole.r : 'unknown') +
            '" rolsuper=' +
            String(appRole && appRole.rolsuper) +
            ' rolbypassrls=' +
            String(appRole && appRole.rolbypassrls) +
            '.',
        )
      }
    } finally {
      await tenantClient.query('ROLLBACK').catch(() => undefined)
    }

    let provClient = providedPrivilegedClient
    let ownsProvClient = false
    if (privilegedDatabaseUrl === null) {
      if (!provClient) {
        provClient = tenantClient
      }
    } else if (!provClient) {
      if (!ClientCtor) {
        throw new Error(
          'pg Client constructor is required when privilegedClient is not provided.',
        )
      }
      provClient = new ClientCtor({
        connectionString: privilegedDatabaseUrl,
        options: '-c timezone=UTC',
      })
      ownsProvClient = true
    }

    try {
      if (ownsProvClient && typeof provClient.connect === 'function') {
        await provClient.connect()
      }
      const provRes = await provClient.query(roleQuery)
      const provInfo = provRes.rows[0]
      if (!provInfo || provInfo.db !== expectedDatabaseName) {
        const gotProvDb = provInfo && provInfo.db ? provInfo.db : 'unknown'
        throw new Error(
          'Provisioning connection target "' +
            gotProvDb +
            '" does not match expected database "' +
            expectedDatabaseName +
            '".',
        )
      }
      if (provInfo.rolsuper !== true && provInfo.rolbypassrls !== true) {
        throw new Error(
          'Provisioning role "' +
            (provInfo.r || 'unknown') +
            '" must have rolsuper or rolbypassrls for closure setup and teardown.',
        )
      }
      const tableRes = await provClient.query(
        "SELECT to_regclass('public.salon_commission_activations') AS exists",
      )
      if (!tableRes.rows[0] || !tableRes.rows[0].exists) {
        throw new Error(
          'Required table "public.salon_commission_activations" is missing from the closure database.',
        )
      }
      if (privilegedDatabaseUrl !== null && provInfo.r === tenantInfo.r) {
        throw new Error(
          'Provisioning role "' +
            (provInfo.r || 'unknown') +
            '" must be distinct from tenant role "' +
            (tenantInfo.r || 'unknown') +
            '".',
        )
      }
    } finally {
      if (ownsProvClient && typeof provClient.end === 'function') {
        await provClient.end().catch(() => undefined)
      }
    }
  } finally {
    if (ownsTenantClient && typeof tenantClient.end === 'function') {
      await tenantClient.end().catch(() => undefined)
    }
  }
}

export function buildClosureDatabasePreflightSource(): string {
  return `'use strict';\n${assertStartBuildGatewayOriginCore.toString()}\n${assertLoopbackAuthCookieHeadersCore.toString()}\n${startLoopbackAuthCookieProbeCore.toString()}\nconst runPreflight = ${runClosureDatabasePreflightCore.toString()};\nrunPreflight.assertLoopbackAuthCookieHeaders = assertLoopbackAuthCookieHeadersCore;\nrunPreflight.startAuthCookieProbe = startLoopbackAuthCookieProbeCore;\nmodule.exports = runPreflight;\n`
}

/**
 * Verifies the PostgreSQL tenant and provisioning connections share the
 * expected isolated database, enforce `app_user` non-privileged execution,
 * and verify `public.salon_commission_activations` exists on the provisioning
 * connection in both `'start'` and `'dev'` modes.
 */
export async function verifyClosureDatabasePreflight(
  options: VerifyClosureDatabasePreflightOptions,
): Promise<void> {
  await runClosureDatabasePreflightCore({
    Client: pg.Client,
    databaseUrl: options.databaseUrl,
    privilegedDatabaseUrl: options.privilegedDatabaseUrl,
    appMode: options.appMode,
    expectedDatabaseName: options.expectedDatabaseName,
    tenantClient: options.tenantClient,
    privilegedClient: options.privilegedClient,
  })
}

/**
 * Validates mock provider bindings for MyFatoorah, Tap, and UPayments.
 * Fails closed if live credentials are present, if `'in-process'` mode is
 * requested, or if any configured mock endpoint is not a loopback HTTP origin.
 * Individual mock URLs may be `null` at config-load discovery time and are
 * enforced as required loopback HTTP origins at runtime.
 */
export function assertLocalMockBindings(
  env: Readonly<Record<string, string | undefined>> = process.env,
): SalonClosureMockBindings {
  assertNoLiveCredentials(env)

  const rawMode = (env.SALON_CLOSURE_PROVIDER_MOCK_MODE ?? 'loopback').trim()
  if (rawMode === 'in-process') {
    throw new Error(
      'SALON_CLOSURE_PROVIDER_MOCK_MODE="in-process" is not supported: the preload guard requires real loopback HTTP mock servers so provider calls receive mock responses.',
    )
  }
  if (rawMode !== 'loopback') {
    throw new Error(
      `SALON_CLOSURE_PROVIDER_MOCK_MODE must be "loopback"; received "${rawMode}".`,
    )
  }

  const endpoints = {} as Record<SalonClosureProvider, string | null>
  for (const provider of SALON_CLOSURE_PROVIDERS) {
    const envName = `SALON_CLOSURE_${provider.toUpperCase()}_MOCK_URL`
    const rawEndpoint = (env[envName] ?? '').trim()

    if (rawEndpoint === '') {
      endpoints[provider] = null
      continue
    }

    if (rawEndpoint === 'in-process') {
      throw new Error(
        `${envName}="in-process" is not supported: the preload guard requires real loopback HTTP mock servers so provider calls receive mock responses.`,
      )
    }

    const parsed = assertLoopbackHttpOrigin(rawEndpoint, envName, {
      requireExplicitPort: true,
    })
    endpoints[provider] = parsed.origin
  }

  return { mode: rawMode, endpoints }
}

function parseClosurePort(env: Readonly<Record<string, string | undefined>>): number {
  const rawPort = (env.SALON_CLOSURE_PORT ?? '').trim()
  if (rawPort === '') return SALON_CLOSURE_DEFAULT_PORT
  if (!/^\d+$/.test(rawPort)) {
    throw new Error(`SALON_CLOSURE_PORT must be an integer between 1024 and 65535; received "${rawPort}".`)
  }
  const port = Number(rawPort)
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error(`SALON_CLOSURE_PORT must be an integer between 1024 and 65535; received ${port}.`)
  }
  if (port === 3000) {
    throw new Error('SALON_CLOSURE_PORT must not be 3000 (reserved for the ordinary dev server).')
  }
  return port
}

function parseClosureAppMode(env: Readonly<Record<string, string | undefined>>): SalonClosureAppMode {
  const raw = (env.SALON_CLOSURE_APP_MODE ?? 'start').trim()
  if (raw === 'start' || raw === 'dev') return raw
  throw new Error(`SALON_CLOSURE_APP_MODE must be "start" or "dev"; received "${raw}".`)
}

/**
 * Resolves and validates the Salon Phase 4 closure isolation boundary.
 *
 * When `SALON_CLOSURE_DATABASE_URL` is absent at config-load time, discovery
 * (`playwright test --list`) stays allowed while `assertClosureRuntimeReady`
 * and `webServer.command` fail closed before starting the application.
 */
export function resolveSalonClosureBoundary(
  env: Readonly<Record<string, string | undefined>> = process.env,
): SalonClosureIsolationBoundary {
  assertNoLiveCredentials(env)

  const port = parseClosurePort(env)
  const expectedBase = `http://127.0.0.1:${port}`
  const rawBaseUrl = (env.SALON_CLOSURE_BASE_URL ?? expectedBase).trim()
  const parsedBaseUrl = assertLoopbackHttpOrigin(rawBaseUrl, 'SALON_CLOSURE_BASE_URL', {
    forbidDefaultDevPort: true,
    ipv4LoopbackOnly: true,
  })
  const basePort = parsedBaseUrl.port === '' ? 80 : Number(parsedBaseUrl.port)
  if (basePort !== port) {
    throw new Error(
      `SALON_CLOSURE_BASE_URL port (${basePort}) must match SALON_CLOSURE_PORT (${port}).`,
    )
  }
  const baseURL = parsedBaseUrl.origin
  const gatewayAppOrigin =
    parsedBaseUrl.hostname === '127.0.0.1' ? 'http://localhost:' + port : baseURL

  const rawTestBaseUrl = (getEnvCaseInsensitive(env, 'TEST_BASE_URL') ?? '').trim()
  if (rawTestBaseUrl !== '') {
    const parsedTestBaseUrl = assertLoopbackHttpOrigin(rawTestBaseUrl, 'TEST_BASE_URL', {
      ipv4LoopbackOnly: true,
    })
    if (parsedTestBaseUrl.origin !== baseURL) {
      throw new Error(
        `TEST_BASE_URL must match the isolated closure origin (${baseURL}); received "${parsedTestBaseUrl.origin}".`,
      )
    }
  }

  const effectiveTenantSlug = getEnvCaseInsensitive(env, 'E2E_TENANT_SLUG') ?? 'e2e-demo'
  if (!effectiveTenantSlug.includes('e2e')) {
    throw new Error(
      'E2E_TENANT_SLUG must include the lowercase isolated synthetic marker "e2e".',
    )
  }

  const mocks = assertLocalMockBindings(env)
  const appMode = parseClosureAppMode(env)

  const rawR2Mock = (env.SALON_CLOSURE_R2_MOCK_ENDPOINT ?? '').trim()
  let r2MockEndpoint: string | null = null
  if (rawR2Mock !== '') {
    const r2Match = R2_MOCK_LITERAL_RE.exec(rawR2Mock)
    const r2Port = r2Match !== null ? Number(r2Match[1]) : NaN
    if (r2Match === null || !Number.isInteger(r2Port) || r2Port < 1 || r2Port > 65535) {
      throw new Error(
        'SALON_CLOSURE_R2_MOCK_ENDPOINT must be a literal http://127.0.0.1:<port> origin.',
      )
    }
    const parsedR2Mock = assertLoopbackHttpOrigin(rawR2Mock, 'SALON_CLOSURE_R2_MOCK_ENDPOINT', {
      ipv4LoopbackOnly: true,
    })
    if (parsedR2Mock.hostname !== '127.0.0.1') {
      throw new Error(
        'SALON_CLOSURE_R2_MOCK_ENDPOINT must be a literal http://127.0.0.1:<port> origin.',
      )
    }
    r2MockEndpoint = `http://127.0.0.1:${r2Port}`
  }

  const rawDbUrl = (env.SALON_CLOSURE_DATABASE_URL ?? '').trim()
  const rawPrivilegedDbUrl = (env.SALON_CLOSURE_PRIVILEGED_DATABASE_URL ?? '').trim()
  let databaseUrl: string | null = null
  let privilegedDatabaseUrl: string | null = null
  let databaseName: string | null = null

  if (rawDbUrl === '' && rawPrivilegedDbUrl !== '') {
    throw new Error(
      'SALON_CLOSURE_DATABASE_URL is required when SALON_CLOSURE_PRIVILEGED_DATABASE_URL is set.',
    )
  }
  if (rawDbUrl !== '') {
    const pair = assertIsolatedDatabasePair(rawDbUrl, rawPrivilegedDbUrl, appMode, env)
    databaseUrl = rawDbUrl
    privilegedDatabaseUrl = pair.privileged ? rawPrivilegedDbUrl : null
    databaseName = pair.tenant.databaseName
  }

  const originSet = new Set<string>([baseURL, gatewayAppOrigin])
  for (const provider of SALON_CLOSURE_PROVIDERS) {
    const endpoint = mocks.endpoints[provider]
    if (endpoint !== null) {
      originSet.add(endpoint)
    }
  }
  if (r2MockEndpoint !== null) {
    const r2MockOrigin = new URL(r2MockEndpoint).origin
    originSet.add(r2MockOrigin)
    if (r2MockEndpoint !== r2MockOrigin) {
      originSet.add(r2MockEndpoint)
    }
  }

  const rawSubdomainUrl = (getEnvCaseInsensitive(env, 'E2E_SALON_SUBDOMAIN_URL') ?? '').trim()
  if (rawSubdomainUrl !== '') {
    const parsedSubdomainUrl = assertLoopbackHttpOrigin(
      rawSubdomainUrl,
      'E2E_SALON_SUBDOMAIN_URL',
      { ipv4LoopbackOnly: true },
    )
    if (parsedSubdomainUrl.origin !== baseURL) {
      throw new Error(
        `E2E_SALON_SUBDOMAIN_URL must match the isolated closure origin (${baseURL}); received "${parsedSubdomainUrl.origin}".`,
      )
    }
  }
  for (const [key, value] of Object.entries(env)) {
    const upperKey = key.toUpperCase()
    if (upperKey === 'E2E_SALON_SUBDOMAIN_URL' || !/^E2E_.*_URL$/.test(upperKey)) continue
    if (typeof value !== 'string' || value.trim() === '') continue
    const parsedE2eUrl = assertLoopbackHttpOrigin(value, key)
    if (!originSet.has(parsedE2eUrl.origin)) {
      throw new Error(
        `${key} origin "${parsedE2eUrl.origin}" is not in the isolated closure allowedOrigins.`,
      )
    }
  }

  const storageDir = path.resolve(
    REPO_ROOT,
    (env.SALON_CLOSURE_STORAGE_DIR ?? '').trim() || 'test-results/salon-closure/storage',
  )
  const outputDir = path.resolve(REPO_ROOT, 'test-results/salon-closure')
  const reportDir = path.resolve(REPO_ROOT, 'playwright-report/salon-closure')
  const resultsJsonFile = path.resolve(outputDir, 'results.json')

  return {
    port,
    baseURL,
    gatewayAppOrigin,
    databaseUrl,
    privilegedDatabaseUrl,
    databaseName,
    appMode,
    mocks,
    r2MockEndpoint,
    storageDir,
    outputDir,
    reportDir,
    resultsJsonFile,
    allowedOrigins: Array.from(originSet),
  }
}

/**
 * Verifies that the existing `.next` production build contains `BUILD_ID`,
 * a valid `required-server-files.json` whose baked `NEXT_PUBLIC_APP_URL`
 * origin matches `gatewayAppOrigin` and whose `NEXT_PUBLIC_BASE_DOMAIN`
 * normalizes to `localhost`, plus the built NextAuth and payment webhook
 * routes. Runtime `Set-Cookie` scope on loopback `GET /api/auth/csrf` is
 * verified by `assertLoopbackAuthCookieHeaders`, since baked cookie scope can
 * only be observed while serving. Prevents `SALON_CLOSURE_APP_MODE=start` from
 * booting a stale build whose inlined webhook origin disagrees with
 * `boundary.gatewayAppOrigin` or whose NextAuth cookies fail with MissingCSRF
 * on loopback.
 */
export function assertStartBuildGatewayOrigin(repoRoot: string, gatewayAppOrigin: string): void {
  assertStartBuildGatewayOriginCore({
    fs: { existsSync, readFileSync, statSync, readdirSync },
    path,
    repoRoot,
    gatewayAppOrigin,
  })
}

/**
 * Fail-closed runtime gate requiring a valid isolation boundary, explicit
 * isolated PostgreSQL database URL(s), and an OS/container egress-deny proof.
 */
export function assertClosureRuntimeReady(
  env: Readonly<Record<string, string | undefined>> = process.env,
): SalonClosureRuntimeBoundary {
  assertNoDotEnvFiles(REPO_ROOT)
  const boundary = resolveSalonClosureBoundary(env)
  if (!boundary.databaseUrl || !boundary.databaseName) {
    throw new Error(
      'SALON_CLOSURE_DATABASE_URL is required before running Salon closure tests or booting the isolated server.',
    )
  }
  if (boundary.appMode === 'start' && !boundary.privilegedDatabaseUrl) {
    throw new Error(
      'SALON_CLOSURE_PRIVILEGED_DATABASE_URL is required when SALON_CLOSURE_APP_MODE is "start".',
    )
  }
  if (boundary.appMode === 'start') {
    assertStartBuildGatewayOrigin(REPO_ROOT, boundary.gatewayAppOrigin)
  }
  for (const provider of SALON_CLOSURE_PROVIDERS) {
    const envName = `SALON_CLOSURE_${provider.toUpperCase()}_MOCK_URL`
    const endpoint = boundary.mocks.endpoints[provider]
    if (endpoint === null) {
      throw new Error(
        `${envName} is required at runtime and must be a loopback http:// origin.`,
      )
    }
    assertLoopbackHttpOrigin(endpoint, envName)
  }
  const egressDenyProof = (env.SALON_CLOSURE_EGRESS_DENY_PROOF ?? '').trim()
  if (egressDenyProof === '') {
    throw new Error(
      'SALON_CLOSURE_EGRESS_DENY_PROOF is required to attest OS/container egress denial for the isolated server and workers.',
    )
  }
  return {
    ...boundary,
    databaseUrl: boundary.databaseUrl,
    databaseName: boundary.databaseName,
    privilegedDatabaseUrl: boundary.privilegedDatabaseUrl,
  }
}

/**
 * Generates the CommonJS preload guard written to `<storageDir>/closure-transport-guard.cjs`
 * and loaded into the Next.js server via `NODE_OPTIONS='--require "<absPosix>"'`.
 * Intercepts `globalThis.fetch` and `http`/`https` `.request`/`.get`.
 */
export function buildTransportGuardSource(
  mocks: SalonClosureMockBindings,
  allowedOrigins: readonly string[],
  r2MockOrigin: string | null = null,
): string {
  const gatewaysJson = JSON.stringify(
    REAL_GATEWAY_BASES.map(({ provider, base }) => {
      const parsed = new URL(base)
      return {
        provider,
        origin: parsed.origin,
        pathname: parsed.pathname,
      }
    }),
  )
  const endpointsJson = JSON.stringify(mocks.endpoints)
  const allowedOriginsJson = JSON.stringify(Array.from(new Set(allowedOrigins)))

  return [
    "'use strict';",
    'if (globalThis.__SALON_CLOSURE_TRANSPORT_GUARD__) return;',
    'globalThis.__SALON_CLOSURE_TRANSPORT_GUARD__ = true;',
    "const http = require('node:http');",
    "const https = require('node:https');",
    "const { urlToHttpOptions } = require('node:url');",
    "const nodeModule = require('node:module');",
    `const MOCK_ENDPOINTS = ${endpointsJson};`,
    `const ALLOWED_ORIGINS = new Set(${allowedOriginsJson});`,
    `const GATEWAYS = ${gatewaysJson};`,
    `const R2_MOCK_ORIGIN = ${JSON.stringify(r2MockOrigin)};`,
    'const MAX_REDIRECTS = 10;',
    'const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);',
    "const SAFE_REWRITE_KEYS = ['method', 'headers', 'auth', 'timeout', 'signal', 'maxHeaderSize', 'joinDuplicateHeaders'];",
    'const OrigHttpAgent = http.Agent;',
    'const trustedR2Agent = R2_MOCK_ORIGIN ? new OrigHttpAgent({ keepAlive: false }) : null;',
    'const origFetch = globalThis.fetch;',
    'const origHttpRequest = http.request;',
    'const origHttpGet = http.get;',
    'const origHttpsRequest = https.request;',
    'const origHttpsGet = https.get;',
    'function matchGateway(parsed) {',
    '  for (const gw of GATEWAYS) {',
    "    if (parsed.origin === gw.origin && (parsed.pathname === gw.pathname || parsed.pathname.startsWith(gw.pathname + '/'))) {",
    '      return gw;',
    '    }',
    '  }',
    '  return null;',
    '}',
    'function classifyUrl(parsed) {',
    '  if (ALLOWED_ORIGINS.has(parsed.origin)) {',
    "    return { action: 'allow', url: parsed };",
    '  }',
    '  const gw = matchGateway(parsed);',
    '  if (gw) {',
    '    const mockOrigin = MOCK_ENDPOINTS[gw.provider];',
    "    if (typeof mockOrigin === 'string' && ALLOWED_ORIGINS.has(mockOrigin)) {",
    '      const target = new URL(mockOrigin);',
    '      target.pathname = parsed.pathname;',
    '      target.search = parsed.search;',
    '      target.hash = parsed.hash;',
    "      return { action: 'rewrite', url: target, provider: gw.provider };",
    '    }',
    "    return { action: 'block-provider', provider: gw.provider, origin: parsed.origin };",
    '  }',
    "  return { action: 'block-egress', origin: parsed.origin };",
    '}',
    'function decisionError(decision) {',
    "  if (decision.action === 'block-provider') {",
    "    return new Error('CLOSURE_PROVIDER_MOCK_BLOCKED: ' + decision.provider + ' ' + decision.origin);",
    '  }',
    "  return new Error('CLOSURE_EGRESS_BLOCKED: ' + decision.origin);",
    '}',
    'function cloneHeaders(input, init, isRequestLike) {',
    "  if (init && init.headers) return new Headers(init.headers);",
    "  if (isRequestLike && input.headers) return new Headers(input.headers);",
    '  return new Headers();',
    '}',
    "if (typeof origFetch === 'function') {",
    '  globalThis.fetch = function guardedFetch(input, init) {',
    '    const self = this;',
    '    let rawUrl = null;',
    "    const isRequestLike = input && typeof input === 'object' && !(input instanceof URL) && typeof input.url === 'string';",
    "    if (typeof input === 'string' || input instanceof URL) {",
    '      rawUrl = String(input);',
    '    } else if (isRequestLike) {',
    '      rawUrl = input.url;',
    '    }',
    '    if (rawUrl === null) {',
    "      return Promise.reject(new Error('CLOSURE_EGRESS_BLOCKED: invalid fetch input'));",
    '    }',
    '    let parsed;',
    '    try { parsed = new URL(rawUrl); } catch {',
    "      return Promise.reject(new Error('CLOSURE_EGRESS_BLOCKED: invalid fetch URL'));",
    '    }',
    '    const initialDecision = classifyUrl(parsed);',
    "    if (initialDecision.action !== 'allow' && initialDecision.action !== 'rewrite') {",
    '      return Promise.reject(decisionError(initialDecision));',
    '    }',
    "    const effectiveRedirect = (init && init.redirect) ? init.redirect : (isRequestLike && input.redirect ? input.redirect : 'follow');",
    "    let currentMethod = String((init && init.method) || (isRequestLike && input.method) || 'GET').toUpperCase();",
    '    let currentUrl = initialDecision.url.toString();',
    '    let currentOrigin = initialDecision.url.origin;',
    '    const firstInit = Object.assign({}, init || {}, { redirect: \'manual\' });',
    '    const baseFollowInit = Object.assign({}, init || {});',
    '    delete baseFollowInit.redirect;',
    '    let currentBody = init && Object.prototype.hasOwnProperty.call(init, \'body\') ? init.body : undefined;',
    '    let hasBody = Boolean(init && Object.prototype.hasOwnProperty.call(init, \'body\'));',
    '    let currentHeaders = typeof Headers === \'function\' ? cloneHeaders(input, init, isRequestLike) : null;',
    '    const startFetch = () => {',
    "      if (isRequestLike && typeof Request === 'function') {",
    "        const req = initialDecision.action === 'rewrite' ? new Request(currentUrl, input) : input;",
    '        return origFetch.call(self, req, firstInit);',
    '      }',
    '      return origFetch.call(self, currentUrl, firstInit);',
    '    };',
    '    return (async () => {',
    "      if (isRequestLike && !hasBody && currentMethod !== 'GET' && currentMethod !== 'HEAD' && input.body !== null && input.body !== undefined && typeof input.clone === 'function') {",
    '        currentBody = await input.clone().arrayBuffer();',
    '        hasBody = true;',
    '      }',
    '      let response = await startFetch();',
    '      for (let hop = 0; ; hop += 1) {',
    '        const status = response.status;',
    '        if (!REDIRECT_STATUSES.has(status)) return response;',
    "        const location = response.headers && typeof response.headers.get === 'function' ? response.headers.get('location') : null;",
    '        if (!location) return response;',
    '        let nextParsed;',
    '        try { nextParsed = new URL(location, currentUrl); } catch {',
    "          throw new Error('CLOSURE_EGRESS_BLOCKED: invalid redirect URL');",
    '        }',
    '        const nextDecision = classifyUrl(nextParsed);',
    "        if (nextDecision.action !== 'allow' && nextDecision.action !== 'rewrite') {",
    '          throw decisionError(nextDecision);',
    '        }',
    "        if (effectiveRedirect === 'manual') return response;",
    "        if (effectiveRedirect === 'error') {",
    "          throw new Error('CLOSURE_EGRESS_BLOCKED: unexpected redirect');",
    '        }',
    '        if (hop >= MAX_REDIRECTS) {',
    "          throw new Error('CLOSURE_EGRESS_BLOCKED: too many redirects');",
    '        }',
    "        if ((status === 303 && currentMethod !== 'HEAD') || ((status === 301 || status === 302) && currentMethod === 'POST')) {",
    "          currentMethod = 'GET';",
    '          currentBody = undefined;',
    '          hasBody = false;',
    '          if (currentHeaders) {',
    "            currentHeaders.delete('content-length');",
    "            currentHeaders.delete('content-type');",
    '          }',
    "        } else if (status === 303 && currentMethod === 'HEAD') {",
    '          currentBody = undefined;',
    '          hasBody = false;',
    '          if (currentHeaders) {',
    "            currentHeaders.delete('content-length');",
    "            currentHeaders.delete('content-type');",
    '          }',
    '        }',
    '        if (nextDecision.url.origin !== currentOrigin && currentHeaders) {',
    "          currentHeaders.delete('authorization');",
    "          currentHeaders.delete('cookie');",
    '        }',
    '        currentUrl = nextDecision.url.toString();',
    '        currentOrigin = nextDecision.url.origin;',
    "        const hopInit = Object.assign({}, baseFollowInit, { method: currentMethod, redirect: 'manual' });",
    '        if (currentHeaders) hopInit.headers = currentHeaders;',
    '        if (hasBody) hopInit.body = currentBody;',
    '        else delete hopInit.body;',
    '        response = await origFetch.call(self, currentUrl, hopInit);',
    '      }',
    '    })();',
    '  };',
    '}',
    'function assertNoConnectionOverrides(opts, allowAgentOverride) {',
    "  if (!opts || typeof opts !== 'object') return;",
    "  if (opts.socketPath) throw new Error('CLOSURE_EGRESS_BLOCKED: socketPath');",
    "  if (opts.lookup) throw new Error('CLOSURE_EGRESS_BLOCKED: lookup');",
    "  if (opts.createConnection) throw new Error('CLOSURE_EGRESS_BLOCKED: createConnection');",
    "  if (!allowAgentOverride && opts.agent !== undefined) throw new Error('CLOSURE_EGRESS_BLOCKED: agent');",
    "  if (opts.localAddress !== undefined) throw new Error('CLOSURE_EGRESS_BLOCKED: localAddress');",
    "  if (opts.localPort !== undefined) throw new Error('CLOSURE_EGRESS_BLOCKED: localPort');",
    "  if (opts.hints !== undefined) throw new Error('CLOSURE_EGRESS_BLOCKED: hints');",
    "  if (opts.family !== undefined) throw new Error('CLOSURE_EGRESS_BLOCKED: family');",
    "  if (opts.autoSelectFamily !== undefined) throw new Error('CLOSURE_EGRESS_BLOCKED: autoSelectFamily');",
    "  if (opts.autoSelectFamilyAttemptTimeout !== undefined) throw new Error('CLOSURE_EGRESS_BLOCKED: autoSelectFamilyAttemptTimeout');",
    '}',
    'function parseHostAndPort(opts, fallbackHostname, fallbackPort) {',
    '  let hostname = fallbackHostname;',
    '  let port = fallbackPort;',
    "  if (opts.hostname !== undefined && opts.hostname !== null && String(opts.hostname) !== '') {",
    '    hostname = String(opts.hostname);',
    "    if (opts.port !== undefined && opts.port !== null && String(opts.port) !== '') port = String(opts.port);",
    "  } else if (opts.host !== undefined && opts.host !== null && String(opts.host) !== '') {",
    '    const rawHost = String(opts.host);',
    "    if (rawHost.startsWith('[')) {",
    "      const closeIdx = rawHost.indexOf(']');",
    '      if (closeIdx !== -1) {',
    '        hostname = rawHost.slice(0, closeIdx + 1);',
    '        const rest = rawHost.slice(closeIdx + 1);',
    "        if (rest.startsWith(':')) port = rest.slice(1);",
    "        else if (opts.port !== undefined && opts.port !== null && String(opts.port) !== '') port = String(opts.port);",
    '        else port = fallbackPort;',
    '      } else {',
    '        hostname = rawHost;',
    '      }',
    '    } else {',
    "      const colon = rawHost.lastIndexOf(':');",
    '      if (colon !== -1) {',
    '        hostname = rawHost.slice(0, colon);',
    "        port = (opts.port !== undefined && opts.port !== null && String(opts.port) !== '') ? String(opts.port) : rawHost.slice(colon + 1);",
    '      } else {',
    '        hostname = rawHost;',
    "        port = (opts.port !== undefined && opts.port !== null && String(opts.port) !== '') ? String(opts.port) : fallbackPort;",
    '      }',
    '    }',
    "  } else if (opts.port !== undefined && opts.port !== null && String(opts.port) !== '') {",
    '    port = String(opts.port);',
    '  }',
    '  return { hostname, port };',
    '}',
    'function buildEffectiveUrl(proto, hostname, port, pathPart) {',
    "  const normProto = proto.endsWith(':') ? proto : proto + ':';",
    "  const hostForUrl = hostname.includes(':') && !hostname.startsWith('[') ? '[' + hostname + ']' : hostname;",
    "  const portPart = port !== undefined && port !== null && String(port) !== '' ? ':' + String(port) : '';",
    "  const normPath = pathPart ? (String(pathPart).startsWith('/') ? String(pathPart) : '/' + String(pathPart)) : '/';",
    "  return new URL(normProto + '//' + hostForUrl + portPart + normPath);",
    '}',
    'function parseNodeTarget(args, defaultProtocol) {',
    '  const first = args[0];',
    '  let merged;',
    '  let cb;',
    "  if (typeof first === 'string' || first instanceof URL) {",
    "    const second = args[1] && typeof args[1] === 'object' ? args[1] : null;",
    "    cb = typeof args[1] === 'function' ? args[1] : (typeof args[2] === 'function' ? args[2] : undefined);",
    '    merged = Object.assign({}, urlToHttpOptions(new URL(String(first))), second || {});',
    "  } else if (first && typeof first === 'object') {",
    "    cb = typeof args[1] === 'function' ? args[1] : undefined;",
    '    merged = Object.assign({}, first);',
    '  } else {',
    "    throw new Error('CLOSURE_EGRESS_BLOCKED: invalid request target');",
    '  }',
    '  assertNoConnectionOverrides(merged, true);',
    '  const proto = merged.protocol ? String(merged.protocol) : defaultProtocol;',
    "  const fallbackPort = (merged.defaultPort !== undefined && merged.defaultPort !== null && String(merged.defaultPort) !== '') ? String(merged.defaultPort) : '';",
    "  const hp = parseHostAndPort(merged, 'localhost', fallbackPort);",
    "  const pathPart = (merged.path !== undefined && merged.path !== null && String(merged.path) !== '') ? String(merged.path) : '/';",
    '  const parsed = buildEffectiveUrl(proto, hp.hostname, hp.port, pathPart);',
    '  return { parsed, merged, cb };',
    '}',
    'function buildRewriteOptions(merged, targetUrl) {',
    '  const rewrittenOpts = {};',
    "  if (merged && typeof merged === 'object') {",
    '    for (const key of SAFE_REWRITE_KEYS) {',
    '      if (Object.prototype.hasOwnProperty.call(merged, key) && merged[key] !== undefined) {',
    '        rewrittenOpts[key] = merged[key];',
    '      }',
    '    }',
    '  }',
    '  return Object.assign(rewrittenOpts, urlToHttpOptions(targetUrl));',
    '}',
    'function wrapNodeMethod(origSelfMethod, origHttpMethod, defaultProtocol) {',
    '  return function guardedNodeRequest() {',
    '    const args = Array.prototype.slice.call(arguments);',
    '    const target = parseNodeTarget(args, defaultProtocol);',
    '    const decision = classifyUrl(target.parsed);',
    '    const hasAgentOption = target.merged.agent !== undefined;',
    "    const isTrustedR2 = decision.action === 'allow' && R2_MOCK_ORIGIN !== null && defaultProtocol === 'http:' && decision.url.protocol === 'http:' && decision.url.origin === R2_MOCK_ORIGIN;",
    "    if (hasAgentOption && !isTrustedR2) throw new Error('CLOSURE_EGRESS_BLOCKED: agent');",
    "    if (decision.action === 'allow') {",
    '      const normalized = Object.assign({}, target.merged);',
    '      delete normalized.host;',
    '      delete normalized.defaultPort;',
    '      const dest = urlToHttpOptions(decision.url);',
    '      normalized.protocol = dest.protocol;',
    '      normalized.hostname = dest.hostname;',
    '      normalized.port = decision.url.port;',
    '      normalized.path = dest.path;',
    '      if (hasAgentOption && isTrustedR2) normalized.agent = trustedR2Agent;',
    '      if (target.cb) {',
    '        return origSelfMethod.call(this, normalized, target.cb);',
    '      }',
    '      return origSelfMethod.call(this, normalized);',
    '    }',
    "    if (decision.action === 'rewrite') {",
    '      const rewrittenOpts = buildRewriteOptions(target.merged, decision.url);',
    '      if (target.cb) {',
    '        return origHttpMethod.call(http, rewrittenOpts, target.cb);',
    '      }',
    '      return origHttpMethod.call(http, rewrittenOpts);',
    '    }',
    '    throw decisionError(decision);',
    '  };',
    '}',
    "http.request = wrapNodeMethod(origHttpRequest, origHttpRequest, 'http:');",
    "http.get = wrapNodeMethod(origHttpGet, origHttpGet, 'http:');",
    "https.request = wrapNodeMethod(origHttpsRequest, origHttpRequest, 'https:');",
    "https.get = wrapNodeMethod(origHttpsGet, origHttpGet, 'https:');",
    "if (typeof nodeModule.syncBuiltinESMExports === 'function') nodeModule.syncBuiltinESMExports();",
    '',
  ].join('\n')
}

function toSingleQuotedJsList(items: readonly string[]): string {
  return '[' + items.map((item) => `'${item}'`).join(',') + ']'
}

function buildWebServerCommand(port: number, appMode: SalonClosureAppMode): string {
  const osBasicEnvVars = [
    'PATH',
    'Path',
    'PATHEXT',
    'SystemRoot',
    'COMSPEC',
    'WINDIR',
    'TEMP',
    'TMP',
    'TMPDIR',
    'HOME',
    'USERPROFILE',
    'TZ',
    'NODE_ENV',
  ]
  const allowlistedAppEnvVars = [
    'HOSTNAME',
    'PORT',
    'DATABASE_URL',
    'DATABASE_PRIVILEGED_URL',
    'SALON_CLOSURE_DATABASE_URL',
    'SALON_CLOSURE_PRIVILEGED_DATABASE_URL',
    'DATABASE_APP_ROLE',
    'NEXT_PUBLIC_APP_URL',
    'NEXT_PUBLIC_BASE_DOMAIN',
    'AUTH_URL',
    'NEXTAUTH_URL',
    'NEXTAUTH_URL_INTERNAL',
    'AUTH_TRUST_HOST',
    'NEXTAUTH_SECRET',
    'AUTH_SECRET',
    'NEXT_PUBLIC_APP_DOMAIN',
    'NEXT_PUBLIC_LANDING_DOMAIN',
    'PLAYWRIGHT_E2E',
    'TEST_BASE_URL',
    'SALON_CLOSURE_ISOLATED',
    'SALON_CLOSURE_EGRESS_DENY_PROOF',
    'SALON_CLOSURE_STORAGE_DIR',
    'SALON_CLOSURE_PROVIDER_MOCK_MODE',
    'SALON_CLOSURE_MYFATOORAH_MOCK_URL',
    'SALON_CLOSURE_TAP_MOCK_URL',
    'SALON_CLOSURE_UPAYMENTS_MOCK_URL',
    'MYFATOORAH_MODE',
    'TAP_MODE',
    'UPAYMENTS_MODE',
    'SALON_CLOSURE_R2_MOCK_ENDPOINT',
    'SALON_CLOSURE_EPHEMERAL_CRON_SECRET',
    'NEXT_FONT_GOOGLE_MOCKED_RESPONSES',
  ]
  const bootStatements = [
    "const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');",
    "const {spawn}=require('node:child_process');",
    "const {Client}=require('pg');",
    'const env=process.env,dq=String.fromCharCode(34),bs=String.fromCharCode(92);',
    "const fail=(m)=>{console.error(m);process.exit(1);};",
    "const isS=(k)=>typeof env[k]==='string';",
    "const ne=(k)=>isS(k)&&env[k].trim().length>0;",
    "const okOr=(c,m)=>{if(c){}else fail(m);};",
    "const isLb=(u)=>{let p=null;try{p=new URL(u);}catch{return null;}if(p.protocol==='http:'&&(p.hostname==='127.0.0.1'||p.hostname==='localhost'||p.hostname==='[::1]')&&p.username===''&&p.password===''&&(p.pathname==='/'||p.pathname==='')&&p.search===''&&p.hash==='')return p;return null;};",
    "okOr(env.SALON_CLOSURE_ISOLATED==='1','SALON_CLOSURE_ISOLATED=1 required');",
    "const dotEnv=fs.readdirSync(process.cwd()).filter((f)=>{const l=f.toLowerCase();return l==='.env'||(l==='.env.example'?false:l.startsWith('.env.'));});",
    "okOr(dotEnv.length===0,'dotEnv present: '+dotEnv.join(','));",
    "okOr(ne('SALON_CLOSURE_EGRESS_DENY_PROOF'),'SALON_CLOSURE_EGRESS_DENY_PROOF required');",
    "okOr((env.SALON_CLOSURE_PROVIDER_MOCK_MODE||'').trim()==='loopback','SALON_CLOSURE_PROVIDER_MOCK_MODE=loopback required');",
    "['SALON_CLOSURE_MYFATOORAH_MOCK_URL','SALON_CLOSURE_TAP_MOCK_URL','SALON_CLOSURE_UPAYMENTS_MOCK_URL'].forEach((k)=>{okOr(ne(k)&&isLb(env[k].trim())!==null,'Invalid mock URL: '+k);});",
    `const r2v=${toSingleQuotedJsList(R2_ENV_VARS)},amb=${toSingleQuotedJsList(FORBIDDEN_AMBIENT_PG_ENV_VARS)};`,
    'const lr=/^CRON_SECRET$|^PAYMENT_SECRETS_KEY(_VERSION|_PREVIOUS)?$|^ATTENDANCE_QR_(HMAC_KEYS|ACTIVE_KID)$|(MYFATOORAH|TAP|UPAYMENTS)_(SANDBOX_|LIVE_)?(API_KEY|API_TOKEN|SECRET_KEY|WEBHOOK_SECRET|PUBLIC_KEY)|PAYMENT_WEBHOOK_SECRET|RESEND_API_KEY|SMTP_(HOST|USER|PASS|PASSWORD|URL)|TWILIO_(ACCOUNT_SID|AUTH_TOKEN|API_KEY|API_SECRET|FROM_NUMBER)|(NEXT_PUBLIC_)?SENTRY_(DSN|AUTH_TOKEN)|(MYFATOORAH|TAP|UPAYMENTS).*_LIVE_/i;',
    'const live=Object.keys(env).filter((k)=>lr.test(k)&&ne(k));',
    "okOr(live.length===0,'Live creds: '+live.join(','));",
    "const ms=['MYFATOORAH_MODE','TAP_MODE','UPAYMENTS_MODE'].filter((k)=>ne(k)&&env[k].trim().toLowerCase()==='live');",
    "okOr(ms.length===0,'Live mode: '+ms.join(','));",
    "const ek=(env.SALON_CLOSURE_EPHEMERAL_PAYMENT_SECRETS_KEY||'').trim(),eb=Buffer.from(ek,'base64');",
    "okOr(ek.length>0&&/^[A-Za-z0-9+/]+={0,2}$/.test(ek),'Bad ephemeral payment key');",
    "okOr(eb.length===32,'Ephemeral key not 32 bytes');",
    "const ec=(env.SALON_CLOSURE_EPHEMERAL_CRON_SECRET||'').trim();",
    "okOr(/^[a-f0-9]{64}$/.test(ec),'Bad ephemeral cron secret');",
    "const eqk=(env.SALON_CLOSURE_EPHEMERAL_ATTENDANCE_QR_KEY||'').trim(),eqb=Buffer.from(eqk,'base64');",
    "okOr(eqk.length>0&&/^[A-Za-z0-9+/]+={0,2}$/.test(eqk)&&eqb.length===32&&eqb.toString('base64')===eqk,'Bad ephemeral attendance QR key');",
    "const r2Mock=(env.SALON_CLOSURE_R2_MOCK_ENDPOINT||'').trim(),r2Set=r2v.filter(ne);",
    "okOr(r2Mock.length>0||r2Set.length===0,'R2 vars without mock: '+r2Set.join(','));",
    'if(r2Mock.length>0){',
    'const r2m=/^http:\\/\\/127\\.0\\.0\\.1:(\\d{1,5})\\/?$/i.exec(r2Mock),r2p=r2m?Number(r2m[1]):0;',
    "okOr(r2m!==null&&Number.isInteger(r2p)&&r2p>=1&&r2p<=65535,'Invalid R2 mock URL');",
    'const p=isLb(r2Mock);',
    "okOr(p!==null&&p.hostname==='127.0.0.1','Invalid R2 mock URL');",
    "const r2Exp='http://127.0.0.1:'+r2p;",
    `okOr(env.R2_ENDPOINT===r2Exp&&env.R2_PUBLIC_URL===r2Exp&&env.R2_BUCKET_NAME==='${R2_MOCK_CONFIG.publicBucket}'&&env.R2_PRIVATE_BUCKET_NAME==='${R2_MOCK_CONFIG.privateBucket}'&&env.R2_ACCESS_KEY_ID==='${R2_MOCK_CONFIG.accessKeyId}'&&env.R2_SECRET_ACCESS_KEY==='${R2_MOCK_CONFIG.secretAccessKey}'&&env.R2_PRIVATE_ACCESS_KEY_ID==='${R2_MOCK_CONFIG.privateAccessKeyId}'&&env.R2_PRIVATE_SECRET_ACCESS_KEY==='${R2_MOCK_CONFIG.privateSecretAccessKey}','R2 env mismatch');`,
    '}',
    'const ambSet=amb.filter(ne);',
    "okOr(ambSet.length===0,'Ambient PG: '+ambSet.join(','));",
    "const dbUrl=(env.SALON_CLOSURE_DATABASE_URL||'').trim(),privUrl=(env.SALON_CLOSURE_PRIVILEGED_DATABASE_URL||'').trim();",
    "okOr(dbUrl.length>0,'SALON_CLOSURE_DATABASE_URL required');",
    `okOr('${appMode}'==='dev'||(privUrl.length>0&&privUrl===dbUrl?false:privUrl.length>0),'Distinct priv DB URL required');`,
    "const guardCode=env.SALON_CLOSURE_GUARD_CODE||'',preflightCode=env.SALON_CLOSURE_PREFLIGHT_CODE||'';",
    "okOr(guardCode.length>0,'SALON_CLOSURE_GUARD_CODE required');",
    "okOr(preflightCode.length>0,'SALON_CLOSURE_PREFLIGHT_CODE required');",
    "const storageDir=(env.SALON_CLOSURE_STORAGE_DIR||'').trim()||path.resolve(process.cwd(),'test-results/salon-closure/storage'),guardFile=path.resolve(storageDir,'closure-transport-guard.cjs'),preflightFile=path.resolve(storageDir,'closure-db-preflight.cjs');",
    "const fontMock=path.resolve(process.cwd(),'e2e/scripts/closure-google-fonts-mock.cjs');",
    "okOr(fs.existsSync(fontMock),'Missing Google Fonts mock: '+fontMock);",
    "const absPosix=guardFile.split(bs).join('/');",
    "okOr([34,10,13,0].some((c)=>absPosix.includes(String.fromCharCode(c)))===false,'Guard path unsafe: '+absPosix);",
    'const expectedDb=decodeURIComponent(new URL(dbUrl).pathname.slice(1));',
    '(async()=>{',
    'fs.mkdirSync(path.dirname(guardFile),{recursive:true});',
    "fs.writeFileSync(guardFile,guardCode,'utf8');",
    "fs.writeFileSync(preflightFile,preflightCode,'utf8');",
    "const preflight=require(preflightFile);",
    "const gatewayOrigin=(env.NEXT_PUBLIC_APP_URL||'').trim();",
    `await preflight({Client,fs,path,databaseUrl:dbUrl,privilegedDatabaseUrl:privUrl.length>0?privUrl:null,appMode:'${appMode}',expectedDatabaseName:expectedDb,gatewayAppOrigin:gatewayOrigin,repoRoot:process.cwd()});`,
    `const allow=[...${toSingleQuotedJsList(osBasicEnvVars)},...${toSingleQuotedJsList(allowlistedAppEnvVars)}],cleanEnv={};`,
    'for(const k of allow){if(isS(k))cleanEnv[k]=env[k];}',
    'if(r2Mock.length>0){for(const k of r2v){if(isS(k))cleanEnv[k]=env[k];}}',
    "cleanEnv.E2E_SALON_SUBDOMAIN_URL='';",
    "cleanEnv.PAYMENT_SECRETS_KEY=ek;cleanEnv.PAYMENT_SECRETS_KEY_VERSION='1';cleanEnv.CRON_SECRET=ec;",
    `cleanEnv.ATTENDANCE_QR_ACTIVE_KID='${EPHEMERAL_ATTENDANCE_QR_KID}';cleanEnv.ATTENDANCE_QR_HMAC_KEYS=JSON.stringify({'${EPHEMERAL_ATTENDANCE_QR_KID}':eqk});`,
    "cleanEnv.NODE_OPTIONS='--require '+dq+absPosix+dq;",
    'cleanEnv.NEXT_FONT_GOOGLE_MOCKED_RESPONSES=fontMock;',
    `const nextBin=path.resolve(process.cwd(),'node_modules/next/dist/bin/next'),child=spawn(process.execPath,[nextBin,'${appMode}',${appMode === 'dev' ? "'--webpack'," : ''}'-H','127.0.0.1','-p','${port}'],{stdio:'inherit',env:cleanEnv});`,
    ...(appMode === 'start'
      ? [`const cleanupProbe=preflight.startAuthCookieProbe({http,port:${port},gatewayOrigin,child});`]
      : []),
    ...(appMode === 'start'
      ? [
          "const onSig=(s)=>{if(child.killed===false)child.kill(s);cleanupProbe();},off=()=>{process.removeListener('SIGINT',onSig);process.removeListener('SIGTERM',onSig);cleanupProbe();};",
        ]
      : [
          "const onSig=(s)=>{if(child.killed===false)child.kill(s);},off=()=>{process.removeListener('SIGINT',onSig);process.removeListener('SIGTERM',onSig);};",
        ]),
    "process.on('SIGINT',onSig);process.on('SIGTERM',onSig);",
    "child.on('error',(e)=>{off();console.error(e);process.exit(1);});",
    "child.on('exit',(code,signal)=>{off();if(signal){const n=128+((os.constants.signals[signal])||15);try{process.kill(process.pid,signal);}catch{}process.exit(n);}process.exit(code===null?1:code);});",
    '})().catch(fail);',
  ]
  return `node -e "${bootStatements.join(' ')}"`
}

function buildWebServerEnv(
  boundary: SalonClosureIsolationBoundary,
  sourceEnv: Readonly<Record<string, string | undefined>> = process.env,
): Record<string, string> {
  const ephemeralAuthSecret = randomBytes(32).toString('hex')
  const env: Record<string, string> = {}
  const googleFontsMockFile = path.resolve(REPO_ROOT, 'e2e/scripts/closure-google-fonts-mock.cjs')
  if (!existsSync(googleFontsMockFile)) {
    throw new Error(`Missing closure Google Fonts mock file: ${googleFontsMockFile}`)
  }

  for (const name of FORBIDDEN_LIVE_CREDENTIAL_ENV_VARS) {
    env[name] = ''
  }
  for (const name of FORBIDDEN_AMBIENT_PG_ENV_VARS) {
    env[name] = ''
  }

  Object.assign(env, {
    HOSTNAME: '127.0.0.1',
    PORT: String(boundary.port),
    DATABASE_URL: boundary.databaseUrl ?? '',
    DATABASE_PRIVILEGED_URL: boundary.privilegedDatabaseUrl ?? '',
    SALON_CLOSURE_DATABASE_URL: boundary.databaseUrl ?? '',
    SALON_CLOSURE_PRIVILEGED_DATABASE_URL: boundary.privilegedDatabaseUrl ?? '',
    DATABASE_APP_ROLE: 'app_user',
    NEXT_PUBLIC_APP_URL: boundary.gatewayAppOrigin,
    NEXT_PUBLIC_BASE_DOMAIN: 'localhost',
    AUTH_URL: boundary.baseURL,
    NEXTAUTH_URL: boundary.baseURL,
    NEXTAUTH_URL_INTERNAL: boundary.baseURL,
    AUTH_TRUST_HOST: 'true',
    NEXTAUTH_SECRET: ephemeralAuthSecret,
    AUTH_SECRET: ephemeralAuthSecret,
    NEXT_PUBLIC_APP_DOMAIN: '',
    NEXT_PUBLIC_LANDING_DOMAIN: '',
    E2E_SALON_SUBDOMAIN_URL: '',
    PLAYWRIGHT_E2E: '1',
    TEST_BASE_URL: boundary.baseURL,
    SALON_CLOSURE_ISOLATED: '1',
    SALON_CLOSURE_EGRESS_DENY_PROOF: (sourceEnv.SALON_CLOSURE_EGRESS_DENY_PROOF ?? '').trim(),
    SALON_CLOSURE_GUARD_CODE: buildTransportGuardSource(
      boundary.mocks,
      boundary.allowedOrigins,
      boundary.r2MockEndpoint !== null ? new URL(boundary.r2MockEndpoint).origin : null,
    ),
    SALON_CLOSURE_PREFLIGHT_CODE: buildClosureDatabasePreflightSource(),
    SALON_CLOSURE_STORAGE_DIR: boundary.storageDir,
    SALON_CLOSURE_PROVIDER_MOCK_MODE: boundary.mocks.mode,
    SALON_CLOSURE_MYFATOORAH_MOCK_URL: boundary.mocks.endpoints.myfatoorah ?? '',
    SALON_CLOSURE_TAP_MOCK_URL: boundary.mocks.endpoints.tap ?? '',
    SALON_CLOSURE_UPAYMENTS_MOCK_URL: boundary.mocks.endpoints.upayments ?? '',
    MYFATOORAH_MODE: 'sandbox',
    TAP_MODE: 'sandbox',
    UPAYMENTS_MODE: 'sandbox',
    SALON_CLOSURE_R2_MOCK_ENDPOINT: boundary.r2MockEndpoint ?? '',
    SALON_CLOSURE_EPHEMERAL_PAYMENT_SECRETS_KEY: getClosurePaymentSecretsKey(sourceEnv),
    SALON_CLOSURE_EPHEMERAL_CRON_SECRET: getClosureCronSecret(sourceEnv),
    SALON_CLOSURE_EPHEMERAL_ATTENDANCE_QR_KEY: getClosureAttendanceQrKey(sourceEnv),
    NEXT_FONT_GOOGLE_MOCKED_RESPONSES: googleFontsMockFile,
  })

  if (boundary.r2MockEndpoint !== null) {
    env.R2_ENDPOINT = boundary.r2MockEndpoint
    env.R2_PUBLIC_URL = boundary.r2MockEndpoint
    env.R2_BUCKET_NAME = R2_MOCK_CONFIG.publicBucket
    env.R2_PRIVATE_BUCKET_NAME = R2_MOCK_CONFIG.privateBucket
    env.R2_ACCESS_KEY_ID = R2_MOCK_CONFIG.accessKeyId
    env.R2_SECRET_ACCESS_KEY = R2_MOCK_CONFIG.secretAccessKey
    env.R2_PRIVATE_ACCESS_KEY_ID = R2_MOCK_CONFIG.privateAccessKeyId
    env.R2_PRIVATE_SECRET_ACCESS_KEY = R2_MOCK_CONFIG.privateSecretAccessKey
  }

  return env
}

function ensureClosurePaymentSecretsKey(): string {
  if ((process.env[EPHEMERAL_PAYMENT_SECRETS_ENV] ?? '').trim() === '') {
    process.env[EPHEMERAL_PAYMENT_SECRETS_ENV] = randomBytes(PAYMENT_SECRETS_KEY_BYTES).toString('base64')
  }
  return getClosurePaymentSecretsKey(process.env)
}

ensureClosurePaymentSecretsKey()
ensureClosureCronSecret()
ensureClosureAttendanceQrKey()
ensureClosureR2MockEndpoint()
const boundary = resolveSalonClosureBoundary(process.env)
process.env.TEST_BASE_URL = boundary.baseURL

const r2MockEndpoint = boundary.r2MockEndpoint
const nextWebServer = {
  cwd: REPO_ROOT,
  command: buildWebServerCommand(boundary.port, boundary.appMode),
  url: `${boundary.baseURL}/api/health`,
  reuseExistingServer: false,
  timeout: 120_000,
  env: buildWebServerEnv(boundary, process.env),
}

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  forbidOnly: true,
  retries: 0,
  outputDir: boundary.outputDir,
  reporter: [
    ['list'],
    ['json', { outputFile: boundary.resultsJsonFile }],
    ['html', { open: 'never', outputFolder: boundary.reportDir }],
  ],
  use: {
    baseURL: boundary.baseURL,
    serviceWorkers: 'block',
    ignoreHTTPSErrors: false,
    acceptDownloads: true,
    trace: 'off',
    screenshot: 'off',
    video: 'off',
    actionTimeout: 15_000,
    navigationTimeout: boundary.appMode === 'dev' ? 90_000 : 30_000,
    launchOptions: {
      args: [
        '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1 , EXCLUDE localhost , EXCLUDE ::1',
        '--disable-background-networking',
        '--disable-component-update',
        '--no-first-run',
      ],
    },
  },
  projects: [
    {
      name: 'salon-closure',
      testDir: './tests/salon',
      testMatch: [
        /(?:^|[\\/])e2e[\\/]tests[\\/]salon[\\/]phase4-closure\.spec\.ts$/,
        /(?:^|[\\/])e2e[\\/]tests[\\/]salon[\\/]phase05-supplier-access\.spec\.ts$/,
        /(?:^|[\\/])e2e[\\/]tests[\\/]salon[\\/]deposits\.spec\.ts$/,
        /(?:^|[\\/])e2e[\\/]tests[\\/]salon[\\/]stations-48-410-t089\.spec\.ts$/,
        /(?:^|[\\/])e2e[\\/]tests[\\/]salon[\\/]staff-file-t096\.spec\.ts$/,
        /(?:^|[\\/])e2e[\\/]tests[\\/]salon[\\/]leave-overtime-t097\.spec\.ts$/,
      ],
      use: { ...devices['Desktop Chrome'] },
      timeout: 300_000,
    },
    {
      name: 'salon-attendance',
      testDir: './tests/attendance',
      testMatch: [/(?:^|[\\/])e2e[\\/]tests[\\/]attendance[\\/]salon-qr-attendance\.spec\.ts$/],
      use: { ...devices['Desktop Chrome'] },
      timeout: 180_000,
    },
    {
      name: 'salon-stations',
      testDir: './tests',
      testMatch: [/(?:^|[\\/])e2e[\\/]tests[\\/](?:service-appointments|salon-commission-statements)\.spec\.ts$/],
      use: { ...devices['Desktop Chrome'] },
      timeout: 180_000,
    },
  ],
  webServer:
    r2MockEndpoint !== null
      ? [
          {
            cwd: REPO_ROOT,
            command: buildR2MockCommand(
              path.resolve(REPO_ROOT, 'e2e/scripts/salon-r2-mock.mjs'),
              r2MockEndpoint,
            ),
            url: `${r2MockEndpoint}/__mock/health`,
            reuseExistingServer: false,
            timeout: 30_000,
            env: buildR2MockWebServerEnv(r2MockEndpoint, process.env),
          },
          nextWebServer,
        ]
      : nextWebServer,
})
