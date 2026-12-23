import { randomBytes } from 'node:crypto'
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { defineConfig, devices } from '@playwright/test'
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

export type SalonClosureMockMode = 'in-process' | 'loopback'
export type SalonClosureAppMode = 'start' | 'dev'

export interface SalonClosureMockBindings {
  readonly mode: SalonClosureMockMode
  readonly endpoints: Readonly<Record<SalonClosureProvider, 'in-process' | string>>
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
  options?: { forbidDefaultDevPort?: boolean; ipv4LoopbackOnly?: boolean },
): URL {
  const trimmed = rawUrl.trim()
  if (trimmed === '') {
    throw new Error(`${label} must be a non-empty loopback http:// origin.`)
  }
  if (trimmed.includes('?') || trimmed.includes('#')) {
    throw new Error(`${label} must not contain a query string or fragment.`)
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

/**
 * Validates mock provider bindings for MyFatoorah, Tap, and UPayments.
 * Fails closed if live credentials are present, if the mock mode is invalid,
 * or if any configured mock endpoint is not `'in-process'` or a loopback HTTP origin.
 */
export function assertLocalMockBindings(
  env: Readonly<Record<string, string | undefined>> = process.env,
): SalonClosureMockBindings {
  assertNoLiveCredentials(env)

  const rawMode = (env.SALON_CLOSURE_PROVIDER_MOCK_MODE ?? 'in-process').trim()
  if (rawMode !== 'in-process' && rawMode !== 'loopback') {
    throw new Error(
      `SALON_CLOSURE_PROVIDER_MOCK_MODE must be "in-process" or "loopback"; received "${rawMode}".`,
    )
  }

  const endpoints = {} as Record<SalonClosureProvider, 'in-process' | string>
  for (const provider of SALON_CLOSURE_PROVIDERS) {
    const envName = `SALON_CLOSURE_${provider.toUpperCase()}_MOCK_URL`
    const rawEndpoint = (env[envName] ?? '').trim()

    if (rawEndpoint === '') {
      if (rawMode === 'loopback') {
        throw new Error(
          `${envName} is required when SALON_CLOSURE_PROVIDER_MOCK_MODE is "loopback".`,
        )
      }
      endpoints[provider] = 'in-process'
      continue
    }

    if (rawEndpoint === 'in-process') {
      if (rawMode === 'loopback') {
        throw new Error(
          `${envName} must be a loopback http:// origin when SALON_CLOSURE_PROVIDER_MOCK_MODE is "loopback".`,
        )
      }
      endpoints[provider] = 'in-process'
      continue
    }

    const parsed = assertLoopbackHttpOrigin(rawEndpoint, envName)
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

  const rawTestBaseUrl = (env.TEST_BASE_URL ?? '').trim()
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

  const rawTenantSlug = (env.E2E_TENANT_SLUG ?? '').trim()
  if (rawTenantSlug !== '' && !rawTenantSlug.includes('e2e')) {
    throw new Error(
      'E2E_TENANT_SLUG must include the lowercase isolated synthetic marker "e2e".',
    )
  }

  const mocks = assertLocalMockBindings(env)
  const appMode = parseClosureAppMode(env)

  const rawR2Mock = (env.SALON_CLOSURE_R2_MOCK_ENDPOINT ?? '').trim()
  const r2MockEndpoint =
    rawR2Mock !== ''
      ? assertLoopbackHttpOrigin(rawR2Mock, 'SALON_CLOSURE_R2_MOCK_ENDPOINT').origin
      : null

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

  const originSet = new Set<string>([baseURL])
  for (const provider of SALON_CLOSURE_PROVIDERS) {
    const endpoint = mocks.endpoints[provider]
    if (endpoint !== 'in-process') {
      originSet.add(endpoint)
    }
  }
  if (r2MockEndpoint !== null) {
    originSet.add(r2MockEndpoint)
  }

  const rawSubdomainUrl = (env.E2E_SALON_SUBDOMAIN_URL ?? '').trim()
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
    if (key === 'E2E_SALON_SUBDOMAIN_URL' || !/^E2E_.*_URL$/.test(key)) continue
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
 * and loaded into the Next.js server via `NODE_OPTIONS='--require <relPath>'`.
 * Intercepts `globalThis.fetch` and `http`/`https` `.request`/`.get`.
 */
export function buildTransportGuardSource(mocks: SalonClosureMockBindings): string {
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
  const modeJson = JSON.stringify(mocks.mode)

  return [
    "'use strict';",
    'if (globalThis.__SALON_CLOSURE_TRANSPORT_GUARD__) return;',
    'globalThis.__SALON_CLOSURE_TRANSPORT_GUARD__ = true;',
    "const http = require('node:http');",
    "const https = require('node:https');",
    `const MOCK_MODE = ${modeJson};`,
    `const MOCK_ENDPOINTS = ${endpointsJson};`,
    `const GATEWAYS = ${gatewaysJson};`,
    'const origFetch = globalThis.fetch;',
    'const origHttpRequest = http.request;',
    'const origHttpGet = http.get;',
    'const origHttpsRequest = https.request;',
    'const origHttpsGet = https.get;',
    'function normalizeHost(host) {',
    "  const trimmed = String(host || '').trim().toLowerCase();",
    "  if (trimmed.startsWith('[') && trimmed.endsWith(']')) return trimmed.slice(1, -1);",
    '  return trimmed;',
    '}',
    'function isLoopbackHost(host) {',
    '  const h = normalizeHost(host);',
    "  return h === '127.0.0.1' || h === 'localhost' || h === '::1';",
    '}',
    'function matchGateway(parsed) {',
    '  for (const gw of GATEWAYS) {',
    "    if (parsed.origin === gw.origin && (parsed.pathname === gw.pathname || parsed.pathname.startsWith(gw.pathname + '/'))) {",
    '      return gw;',
    '    }',
    '  }',
    '  return null;',
    '}',
    'function classifyUrl(parsed) {',
    '  if (isLoopbackHost(parsed.hostname)) {',
    "    return { action: 'allow', url: parsed };",
    '  }',
    '  const gw = matchGateway(parsed);',
    '  if (gw) {',
    "    if (MOCK_MODE === 'loopback') {",
    '      const mockOrigin = MOCK_ENDPOINTS[gw.provider];',
    "      if (mockOrigin && mockOrigin !== 'in-process') {",
    '        const target = new URL(mockOrigin);',
    '        target.pathname = parsed.pathname;',
    '        target.search = parsed.search;',
    '        target.hash = parsed.hash;',
    "        return { action: 'rewrite', url: target, provider: gw.provider };",
    '      }',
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
    "if (typeof origFetch === 'function') {",
    '  globalThis.fetch = function guardedFetch(input, init) {',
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
    '    const decision = classifyUrl(parsed);',
    "    if (decision.action === 'allow') {",
    '      return origFetch.call(this, input, init);',
    '    }',
    "    if (decision.action === 'rewrite') {",
    "      if (isRequestLike && typeof Request === 'function') {",
    '        return origFetch.call(this, new Request(decision.url.toString(), input), init);',
    '      }',
    '      return origFetch.call(this, decision.url.toString(), init);',
    '    }',
    '    return Promise.reject(decisionError(decision));',
    '  };',
    '}',
    'function parseNodeTarget(args, defaultProtocol) {',
    '  const first = args[0];',
    "  if (typeof first === 'string' || first instanceof URL) {",
    '    const parsed = new URL(String(first));',
    "    const second = args[1] && typeof args[1] === 'object' ? args[1] : null;",
    "    const cb = typeof args[1] === 'function' ? args[1] : (typeof args[2] === 'function' ? args[2] : undefined);",
    '    return { parsed, urlArg: true, options: second, cb };',
    '  }',
    "  if (first && typeof first === 'object') {",
    '    if (first.socketPath) {',
    "      throw new Error('CLOSURE_EGRESS_BLOCKED: socketPath');",
    '    }',
    '    const proto = first.protocol || defaultProtocol;',
    "    let rawHost = String(first.hostname || first.host || 'localhost');",
    '    let port = first.port;',
    "    if (!first.hostname && first.host && !rawHost.startsWith('[')) {",
    "      const colon = rawHost.lastIndexOf(':');",
    '      if (colon !== -1) {',
    '        if (port === undefined) port = rawHost.slice(colon + 1);',
    '        rawHost = rawHost.slice(0, colon);',
    '      }',
    '    }',
    "    const hostForUrl = rawHost.includes(':') && !rawHost.startsWith('[') ? '[' + rawHost + ']' : rawHost;",
    "    const portPart = port !== undefined && port !== null && String(port) !== '' ? ':' + String(port) : '';",
    "    const pathPart = first.path ? (String(first.path).startsWith('/') ? String(first.path) : '/' + String(first.path)) : '/';",
    "    const parsed = new URL(proto + '//' + hostForUrl + portPart + pathPart);",
    "    const cb = typeof args[1] === 'function' ? args[1] : undefined;",
    '    return { parsed, urlArg: false, options: first, cb };',
    '  }',
    "  throw new Error('CLOSURE_EGRESS_BLOCKED: invalid request target');",
    '}',
    'function stripTlsOptions(options) {',
    '  if (!options) return {};',
    '  const cleaned = Object.assign({}, options);',
    '  delete cleaned.protocol;',
    '  delete cleaned.host;',
    '  delete cleaned.hostname;',
    '  delete cleaned.port;',
    '  delete cleaned.servername;',
    '  delete cleaned.agent;',
    '  delete cleaned.ca;',
    '  delete cleaned.cert;',
    '  delete cleaned.key;',
    '  delete cleaned.pfx;',
    '  delete cleaned.rejectUnauthorized;',
    '  delete cleaned.ciphers;',
    '  delete cleaned.secureProtocol;',
    '  return cleaned;',
    '}',
    'function wrapNodeMethod(origSelfMethod, origHttpMethod, defaultProtocol) {',
    '  return function guardedNodeRequest() {',
    '    const args = Array.prototype.slice.call(arguments);',
    '    const target = parseNodeTarget(args, defaultProtocol);',
    '    const decision = classifyUrl(target.parsed);',
    "    if (decision.action === 'allow') {",
    '      return origSelfMethod.apply(this, args);',
    '    }',
    "    if (decision.action === 'rewrite') {",
    '      const cleaned = stripTlsOptions(target.options);',
    '      if (target.cb) {',
    '        return origHttpMethod.call(http, decision.url, cleaned, target.cb);',
    '      }',
    '      return origHttpMethod.call(http, decision.url, cleaned);',
    '    }',
    '    throw decisionError(decision);',
    '  };',
    '}',
    "http.request = wrapNodeMethod(origHttpRequest, origHttpRequest, 'http:');",
    "http.get = wrapNodeMethod(origHttpGet, origHttpGet, 'http:');",
    "https.request = wrapNodeMethod(origHttpsRequest, origHttpRequest, 'https:');",
    "https.get = wrapNodeMethod(origHttpsGet, origHttpGet, 'https:');",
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
  ]
  const bootStatements = [
    "const fs=require('node:fs'),os=require('node:os'),path=require('node:path');",
    "const {spawn}=require('node:child_process');",
    "const {Client}=require('pg');",
    'const env=process.env,q=String.fromCharCode(39),bs=String.fromCharCode(92);',
    "const fail=(m)=>{console.error(m);process.exit(1);};",
    "const isS=(k)=>typeof env[k]==='string';",
    "const ne=(k)=>isS(k)&&env[k].trim().length>0;",
    "const okOr=(c,m)=>{if(c){}else fail(m);};",
    "okOr(env.SALON_CLOSURE_ISOLATED==='1','SALON_CLOSURE_ISOLATED=1 required');",
    "const dotEnv=fs.readdirSync(process.cwd()).filter((f)=>{const l=f.toLowerCase();return l==='.env'||(l==='.env.example'?false:l.startsWith('.env.'));});",
    "okOr(dotEnv.length===0,'dotEnv present: '+dotEnv.join(','));",
    "okOr(ne('SALON_CLOSURE_EGRESS_DENY_PROOF'),'SALON_CLOSURE_EGRESS_DENY_PROOF required');",
    `const r2v=${toSingleQuotedJsList(R2_ENV_VARS)};`,
    `const amb=${toSingleQuotedJsList(FORBIDDEN_AMBIENT_PG_ENV_VARS)};`,
    'const lr=/(MYFATOORAH|TAP|UPAYMENTS)_(SANDBOX_|LIVE_)?(API_KEY|API_TOKEN|SECRET_KEY|WEBHOOK_SECRET|PUBLIC_KEY)|PAYMENT_WEBHOOK_SECRET|RESEND_API_KEY|SMTP_(HOST|USER|PASS|PASSWORD|URL)|TWILIO_(ACCOUNT_SID|AUTH_TOKEN|API_KEY|API_SECRET|FROM_NUMBER)|(NEXT_PUBLIC_)?SENTRY_(DSN|AUTH_TOKEN)|(MYFATOORAH|TAP|UPAYMENTS).*_LIVE_/i;',
    'const live=Object.keys(env).filter((k)=>lr.test(k)&&ne(k));',
    "okOr(live.length===0,'Live creds: '+live.join(','));",
    "const ms=['MYFATOORAH_MODE','TAP_MODE','UPAYMENTS_MODE'].filter((k)=>ne(k)&&env[k].trim().toLowerCase()==='live');",
    "okOr(ms.length===0,'Live mode: '+ms.join(','));",
    "const r2Mock=(env.SALON_CLOSURE_R2_MOCK_ENDPOINT||'').trim();",
    'const r2Set=r2v.filter(ne);',
    "okOr(r2Mock.length>0||r2Set.length===0,'R2 vars without mock: '+r2Set.join(','));",
    'if(r2Mock.length>0){',
    'let p=null;try{p=new URL(r2Mock);}catch{p=null;}',
    "okOr(p&&p.protocol==='http:'&&(p.hostname==='127.0.0.1'||p.hostname==='localhost'||p.hostname==='[::1]'),'Invalid R2 mock URL');",
    `okOr(env.R2_ENDPOINT===p.origin&&env.R2_PUBLIC_URL===p.origin&&env.R2_BUCKET_NAME==='${R2_MOCK_CONFIG.publicBucket}'&&env.R2_PRIVATE_BUCKET_NAME==='${R2_MOCK_CONFIG.privateBucket}'&&env.R2_ACCESS_KEY_ID==='${R2_MOCK_CONFIG.accessKeyId}'&&env.R2_SECRET_ACCESS_KEY==='${R2_MOCK_CONFIG.secretAccessKey}'&&env.R2_PRIVATE_ACCESS_KEY_ID==='${R2_MOCK_CONFIG.privateAccessKeyId}'&&env.R2_PRIVATE_SECRET_ACCESS_KEY==='${R2_MOCK_CONFIG.privateSecretAccessKey}','R2 env mismatch');`,
    '}',
    'const ambSet=amb.filter(ne);',
    "okOr(ambSet.length===0,'Ambient PG: '+ambSet.join(','));",
    "const dbUrl=(env.SALON_CLOSURE_DATABASE_URL||'').trim();",
    "okOr(dbUrl.length>0,'SALON_CLOSURE_DATABASE_URL required');",
    "const privUrl=(env.SALON_CLOSURE_PRIVILEGED_DATABASE_URL||'').trim();",
    `okOr('${appMode}'==='dev'||(privUrl.length>0&&privUrl===dbUrl?false:privUrl.length>0),'Distinct priv DB URL required');`,
    "const guardCode=env.SALON_CLOSURE_GUARD_CODE||'';",
    "okOr(guardCode.length>0,'SALON_CLOSURE_GUARD_CODE required');",
    "const storageDir=(env.SALON_CLOSURE_STORAGE_DIR||'').trim()||path.resolve(process.cwd(),'test-results/salon-closure/storage');",
    "const guardFile=path.resolve(storageDir,'closure-transport-guard.cjs');",
    "const relRaw=path.relative(process.cwd(),guardFile).split(bs).join('/');",
    'okOr([32,9,10,13].some((c)=>relRaw.includes(String.fromCharCode(c)))===false,\'Guard path whitespace: \'+relRaw);',
    "const reqPath=relRaw.startsWith('.')||path.isAbsolute(relRaw)?relRaw:'./'+relRaw;",
    'const expectedDb=decodeURIComponent(new URL(dbUrl).pathname.slice(1));',
    '(async()=>{',
    'const tc=new Client({connectionString:dbUrl});',
    'try{',
    'await tc.connect();',
    "const dr=await tc.query('SELECT current_database() AS db');",
    "if(dr.rows[0]&&dr.rows[0].db===expectedDb){}else throw new Error('Tenant DB mismatch');",
    "await tc.query('BEGIN');",
    "try{await tc.query('SET LOCAL ROLE app_user');const rr=await tc.query('SELECT current_user AS r');if(rr.rows[0]&&rr.rows[0].r==='app_user'){}else throw new Error('SET LOCAL ROLE app_user failed');}finally{await tc.query('ROLLBACK').catch(()=>{});}",
    `if('${appMode}'==='start'){const pr=await tc.query('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user');const row=pr.rows[0];if(row&&row.rolsuper===false&&row.rolbypassrls===false){}else throw new Error('Tenant role privileged');}`,
    '}finally{await tc.end().catch(()=>{});}',
    'if(privUrl.length>0){',
    'const pc=new Client({connectionString:privUrl});',
    'try{',
    'await pc.connect();',
    "const dr=await pc.query('SELECT current_database() AS db');",
    "if(dr.rows[0]&&dr.rows[0].db===expectedDb){}else throw new Error('Priv DB mismatch');",
    "const pr=await pc.query('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user');",
    'const row=pr.rows[0];',
    "if(row&&(row.rolsuper===true||row.rolbypassrls===true)){}else throw new Error('Priv role unprivileged');",
    "const tr=await pc.query('SELECT to_regclass('+q+'public.salon_commission_activations'+q+') AS t');",
    "if(tr.rows[0]&&tr.rows[0].t){}else throw new Error('Missing salon_commission_activations');",
    '}finally{await pc.end().catch(()=>{});}',
    '}',
    'fs.mkdirSync(path.dirname(guardFile),{recursive:true});',
    "fs.writeFileSync(guardFile,guardCode,'utf8');",
    `const allow=[...${toSingleQuotedJsList(osBasicEnvVars)},...${toSingleQuotedJsList(allowlistedAppEnvVars)}];`,
    'const cleanEnv={};',
    'for(const k of allow){if(isS(k))cleanEnv[k]=env[k];}',
    'if(r2Mock.length>0){for(const k of r2v){if(isS(k))cleanEnv[k]=env[k];}}',
    "cleanEnv.E2E_SALON_SUBDOMAIN_URL='';",
    "cleanEnv.NODE_OPTIONS='--require '+reqPath;",
    "const nextBin=path.resolve(process.cwd(),'node_modules/next/dist/bin/next');",
    `const child=spawn(process.execPath,[nextBin,'${appMode}','-H','127.0.0.1','-p','${port}'],{stdio:'inherit',env:cleanEnv});`,
    'const onSig=(s)=>{if(child.killed===false)child.kill(s);};',
    "const off=()=>{process.removeListener('SIGINT',onSig);process.removeListener('SIGTERM',onSig);};",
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
    NEXT_PUBLIC_APP_URL: boundary.baseURL,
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
    SALON_CLOSURE_GUARD_CODE: buildTransportGuardSource(boundary.mocks),
    SALON_CLOSURE_STORAGE_DIR: boundary.storageDir,
    SALON_CLOSURE_PROVIDER_MOCK_MODE: boundary.mocks.mode,
    SALON_CLOSURE_MYFATOORAH_MOCK_URL: boundary.mocks.endpoints.myfatoorah,
    SALON_CLOSURE_TAP_MOCK_URL: boundary.mocks.endpoints.tap,
    SALON_CLOSURE_UPAYMENTS_MOCK_URL: boundary.mocks.endpoints.upayments,
    MYFATOORAH_MODE: 'sandbox',
    TAP_MODE: 'sandbox',
    UPAYMENTS_MODE: 'sandbox',
    SALON_CLOSURE_R2_MOCK_ENDPOINT: boundary.r2MockEndpoint ?? '',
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

const boundary = resolveSalonClosureBoundary(process.env)
process.env.TEST_BASE_URL = boundary.baseURL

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
    navigationTimeout: 30_000,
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
      testMatch: [/(?:^|[\\/])e2e[\\/]tests[\\/]salon[\\/]phase4-closure\.spec\.ts$/],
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
  webServer: {
    cwd: REPO_ROOT,
    command: buildWebServerCommand(boundary.port, boundary.appMode),
    url: `${boundary.baseURL}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: buildWebServerEnv(boundary, process.env),
  },
})
