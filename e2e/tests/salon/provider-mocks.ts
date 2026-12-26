import { execFile } from 'node:child_process'
import crypto from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import type { APIRequestContext, APIResponse } from '@playwright/test'
import { isolatedApiRequest, type EgressAuditLog } from './fixtures'

/**
 * Standalone loopback mock-provider helpers for Salon Phase 4 PR 8b (T032 / OQ-12).
 *
 * Strictly zero imports from `@/` or `src/`. Crypto, canonical strings, and
 * webhook signature algorithms mirror:
 * - `src/lib/crypto/secret-box.ts`
 * - `src/lib/payments/gateways/myfatoorah.ts`
 * - `src/lib/payments/gateways/tap.ts`
 * - `src/lib/payments/gateways/upayments.ts`
 * - `src/lib/payments/gateways/tenant-connections.ts`
 */

export const CLOSURE_PROVIDER_NAMES = ['myfatoorah', 'tap', 'upayments'] as const
export type ClosureProviderName = (typeof CLOSURE_PROVIDER_NAMES)[number]

export type ClosureProviderEndpoints = Readonly<Record<ClosureProviderName, string | null>>

export interface ClosureProviderMockTrafficEntry {
  readonly method: string
  readonly path: string
  readonly status: number
  readonly at: string
  readonly queryKeys: readonly string[]
  readonly authorizationRedacted: boolean
}

export interface ClosureProviderMockTraffic {
  readonly provider: ClosureProviderName
  readonly count: number
  readonly entries: readonly ClosureProviderMockTrafficEntry[]
}

export interface ProviderMockConfigureEntry {
  readonly key: string
  readonly kind?: 'status' | 'refund' | 'checkout' | 'sms'
  readonly statusCode?: number
  readonly body?: unknown
  readonly sequence?: ReadonlyArray<{ readonly statusCode?: number; readonly body: unknown }>
}

export type ProviderMockConfigurePayload =
  | ProviderMockConfigureEntry
  | { readonly entries: readonly ProviderMockConfigureEntry[] }

export interface SignedWebhookEnvelope {
  readonly rawBody: string
  readonly headers: Readonly<Record<string, string>>
  readonly payload: Readonly<Record<string, unknown>>
}

const KEY_BYTES = 32
const IV_BYTES = 12
const EXPECTED_MOCK_HARNESS = 'salon-closure-provider-mocks'
const execFileAsync = promisify(execFile)
const TAP_THREE_DECIMAL_CURRENCIES = ['KWD', 'BHD', 'OMR', 'JOD', 'TND', 'IQD', 'LYD']
const TAP_ZERO_DECIMAL_CURRENCIES = ['JPY', 'KRW']
const WORKER_MINIMAL_OS_ENV_KEYS = [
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
] as const

export const MYFATOORAH_SIGNATURE_FIELDS: Readonly<Record<string, readonly string[]>> = {
  PAYMENT_STATUS_CHANGED: [
    'Invoice.Id',
    'Invoice.Status',
    'Transaction.Status',
    'Transaction.PaymentId',
    'Invoice.ExternalIdentifier',
  ],
  REFUND_STATUS_CHANGED: [
    'Refund.Id',
    'Refund.Status',
    'Amount.ValueInBaseCurrency',
    'ReferencedInvoice.Id',
  ],
  DISPUTE_STATUS_CHANGED: [
    'Dispute.DisputeTransactionId',
    'Dispute.Status',
    'Invoice.Id',
    'Invoice.Status',
    'Transaction.Status',
    'Transaction.PaymentId',
    'Invoice.ExternalIdentifier',
  ],
}

export function buildPaymentConnectionAad(params: {
  readonly tenantId: string
  readonly connectionId: string
  readonly provider: ClosureProviderName | string
  readonly mode: 'sandbox' | 'live' | string
}): string {
  return (
    'payment_connection:' +
    params.tenantId +
    ':' +
    params.connectionId +
    ':' +
    params.provider +
    ':' +
    params.mode
  )
}

export function encryptClosurePaymentSecret(
  plaintext: string,
  aad: string,
  base64Key: string,
  keyVersion = 1,
): string {
  const trimmedKey = base64Key.trim()
  if (trimmedKey === '') {
    throw new Error('Closure PAYMENT_SECRETS_KEY must be non-empty base64 of 32 bytes.')
  }
  const key = Buffer.from(trimmedKey, 'base64')
  if (key.length !== KEY_BYTES) {
    throw new Error(`Closure PAYMENT_SECRETS_KEY must decode to ${KEY_BYTES} bytes (got ${key.length}).`)
  }
  if (!Number.isInteger(keyVersion) || keyVersion < 1) {
    throw new Error('Closure payment secret key version must be a positive integer.')
  }

  const iv = crypto.randomBytes(IV_BYTES)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  if (aad) cipher.setAAD(Buffer.from(aad, 'utf8'))

  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()

  return (
    'v' +
    String(keyVersion) +
    '.' +
    iv.toString('base64') +
    '.' +
    tag.toString('base64') +
    '.' +
    ciphertext.toString('base64')
  )
}

function valueAtPath(root: unknown, dottedPath: string): unknown {
  let current: unknown = root
  for (const segment of dottedPath.split('.')) {
    if (current === null || typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[segment]
  }
  return current
}

function canonicalFieldValue(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
}

export function myfatoorahCanonicalString(data: unknown, fields: readonly string[]): string {
  return fields.map((field) => field + '=' + canonicalFieldValue(valueAtPath(data, field))).join(',')
}

export function myfatoorahSignature(canonical: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(canonical, 'utf8').digest('base64')
}

export function buildMyfatoorahSignedWebhook(params: {
  readonly webhookSecret: string
  readonly eventId: string
  readonly invoiceId: string
  readonly invoiceStatus: string
  readonly transactionStatus: string
  readonly paymentId: string
  readonly orderRef: string
  readonly forged?: boolean
}): SignedWebhookEnvelope {
  const data: Record<string, unknown> = {
    Invoice: {
      Id: params.invoiceId,
      Status: params.invoiceStatus,
      ExternalIdentifier: params.orderRef,
    },
    Transaction: {
      Status: params.transactionStatus,
      PaymentId: params.paymentId,
    },
  }
  const canonical = myfatoorahCanonicalString(data, MYFATOORAH_SIGNATURE_FIELDS.PAYMENT_STATUS_CHANGED)
  const signature = params.forged ? 'forged-signature' : myfatoorahSignature(canonical, params.webhookSecret)
  const payload: Record<string, unknown> = {
    Event: {
      Code: 1,
      Name: 'PAYMENT_STATUS_CHANGED',
      Id: params.eventId,
    },
    Data: data,
  }
  return {
    rawBody: JSON.stringify(payload),
    headers: { 'myfatoorah-signature': signature },
    payload,
  }
}

export function buildMyfatoorahDisputeWebhook(params: {
  readonly webhookSecret: string
  readonly eventId: string
  readonly disputeId: string
  readonly disputeStatus: string
  readonly invoiceId: string
  readonly invoiceStatus: string
  readonly transactionStatus: string
  readonly paymentId: string
  readonly orderRef: string
  readonly forged?: boolean
}): SignedWebhookEnvelope {
  const data: Record<string, unknown> = {
    Dispute: {
      DisputeTransactionId: params.disputeId,
      Status: params.disputeStatus,
    },
    Invoice: {
      Id: params.invoiceId,
      Status: params.invoiceStatus,
      ExternalIdentifier: params.orderRef,
    },
    Transaction: {
      Status: params.transactionStatus,
      PaymentId: params.paymentId,
    },
  }
  const canonical = myfatoorahCanonicalString(data, MYFATOORAH_SIGNATURE_FIELDS.DISPUTE_STATUS_CHANGED)
  const signature = params.forged ? 'forged-signature' : myfatoorahSignature(canonical, params.webhookSecret)
  const payload: Record<string, unknown> = {
    Event: {
      Code: 6,
      Name: 'DISPUTE_STATUS_CHANGED',
      Id: params.eventId,
    },
    Data: data,
  }
  return {
    rawBody: JSON.stringify(payload),
    headers: { 'myfatoorah-signature': signature },
    payload,
  }
}

export interface TapCanonicalFields {
  readonly id: string
  readonly amount: string
  readonly currency: string
  readonly gatewayReference: string
  readonly paymentReference: string
  readonly status: string
  readonly created: string
}

export function tapAmountDecimals(currency: string | null | undefined): number {
  const code = (currency ?? '').trim().toUpperCase()
  if (TAP_THREE_DECIMAL_CURRENCIES.includes(code)) return 3
  if (TAP_ZERO_DECIMAL_CURRENCIES.includes(code)) return 0
  return 2
}

export function formatTapSignedAmount(amountText: string, currency: string): string {
  const trimmed = (amountText ?? '').trim()
  const decimals = tapAmountDecimals(currency)

  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(trimmed)
  if (!match) {
    return trimmed
  }

  const sign = match[1]
  const whole = match[2]
  const fraction = (match[3] ?? '').replace(/0+$/, '')

  if (fraction.length > decimals) return trimmed

  if (decimals === 0) return sign + whole

  return sign + whole + '.' + fraction.padEnd(decimals, '0')
}

export function tapCanonicalString(fields: TapCanonicalFields): string {
  return (
    'x_id' +
    fields.id +
    'x_amount' +
    fields.amount +
    'x_currency' +
    fields.currency +
    'x_gateway_reference' +
    fields.gatewayReference +
    'x_payment_reference' +
    fields.paymentReference +
    'x_status' +
    fields.status +
    'x_created' +
    fields.created
  )
}

export function tapSignature(canonical: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(canonical, 'utf8').digest('hex')
}

export function buildTapSignedChargeWebhook(params: {
  readonly webhookSecret: string
  readonly eventId: string
  readonly chargeId: string
  readonly orderRef: string
  readonly status: string
  readonly amount: string
  readonly currency: string
  readonly created?: string
  readonly gatewayReference?: string
  readonly paymentReference?: string
  readonly forged?: boolean
}): SignedWebhookEnvelope {
  const created = params.created ?? ''
  const gatewayReference = params.gatewayReference ?? ''
  const paymentReference = params.paymentReference ?? ''
  const normalizedCurrency = params.currency.trim().toUpperCase()
  const payload: Record<string, unknown> = {
    id: params.chargeId,
    object: 'charge',
    status: params.status,
    amount: params.amount,
    currency: normalizedCurrency,
    reference: {
      order: params.orderRef,
      ...(gatewayReference !== '' ? { gateway: gatewayReference } : {}),
      ...(paymentReference !== '' ? { payment: paymentReference } : {}),
    },
    ...(created !== '' ? { created } : {}),
    eventId: params.eventId,
  }
  const canonical = tapCanonicalString({
    id: params.chargeId,
    amount: formatTapSignedAmount(params.amount, normalizedCurrency),
    currency: normalizedCurrency,
    gatewayReference,
    paymentReference,
    status: params.status,
    created,
  })
  const hashstring = params.forged ? 'forged' : tapSignature(canonical, params.webhookSecret)
  return {
    rawBody: JSON.stringify(payload),
    headers: { hashstring },
    payload,
  }
}

export function buildTapSignedRefundWebhook(params: {
  readonly webhookSecret: string
  readonly eventId: string
  readonly refundId: string
  readonly chargeId?: string
  readonly status: string
  readonly amount: string
  readonly currency: string
  readonly created?: string
  readonly gatewayReference?: string
  readonly paymentReference?: string
  readonly forged?: boolean
}): SignedWebhookEnvelope {
  const created = params.created ?? ''
  const gatewayReference = params.gatewayReference ?? ''
  const paymentReference = params.paymentReference ?? ''
  const normalizedCurrency = params.currency.trim().toUpperCase()
  const payload: Record<string, unknown> = {
    id: params.refundId,
    object: 'refund',
    status: params.status,
    amount: params.amount,
    currency: normalizedCurrency,
    ...(params.chargeId ? { charge_id: params.chargeId } : {}),
    ...(gatewayReference !== '' || paymentReference !== ''
      ? {
          reference: {
            ...(gatewayReference !== '' ? { gateway: gatewayReference } : {}),
            ...(paymentReference !== '' ? { payment: paymentReference } : {}),
          },
        }
      : {}),
    ...(created !== '' ? { created } : {}),
    eventId: params.eventId,
  }
  const canonical = tapCanonicalString({
    id: params.refundId,
    amount: formatTapSignedAmount(params.amount, normalizedCurrency),
    currency: normalizedCurrency,
    gatewayReference,
    paymentReference,
    status: params.status,
    created,
  })
  const hashstring = params.forged ? 'forged' : tapSignature(canonical, params.webhookSecret)
  return {
    rawBody: JSON.stringify(payload),
    headers: { hashstring },
    payload,
  }
}

export function upaymentsSignature(
  timestamp: string,
  method: string,
  pathOrUrl: string,
  rawBody: string,
  secret: string,
): string {
  return crypto
    .createHmac('sha256', secret)
    .update(timestamp + method + pathOrUrl + rawBody, 'utf8')
    .digest('base64')
}

export function buildUpaymentsSignedWebhook(params: {
  readonly webhookSecret: string
  readonly gatewayAppOrigin: string
  readonly connectionId: string
  readonly eventId: string
  readonly trackId: string
  readonly orderRef: string
  readonly result: string
  readonly amount: string
  readonly currency: string
  readonly timestamp?: string
  readonly forged?: boolean
}): SignedWebhookEnvelope {
  const signedWebhookUrl = `${params.gatewayAppOrigin.replace(/\/+$/, '')}/api/payments/webhook/upayments/${params.connectionId}`
  const timestamp = params.timestamp ?? String(Math.floor(Date.now() / 1000))
  const payload: Record<string, unknown> = {
    track_id: params.trackId,
    requested_order_id: params.orderRef,
    merchant_requested_order_id: params.orderRef,
    result: params.result,
    total_price: params.amount,
    currency_type: params.currency,
    eventId: params.eventId,
  }
  const rawBody = JSON.stringify(payload)
  const signature = params.forged
    ? 'forged-signature'
    : upaymentsSignature(timestamp, 'POST', signedWebhookUrl, rawBody, params.webhookSecret)
  return {
    rawBody,
    headers: {
      'x-signature': signature,
      'x-timestamp': timestamp,
    },
    payload,
  }
}

function asObject(value: unknown, label: string): Record<string, unknown> {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  throw new Error(`Expected JSON object for ${label}.`)
}

function assertAllowedMockOrigin(
  rawEndpoint: string | null,
  provider: ClosureProviderName,
  allowedOrigins: readonly string[],
): string {
  if (typeof rawEndpoint !== 'string' || rawEndpoint.trim() === '') {
    throw new Error(
      `Missing loopback mock endpoint for "${provider}". Start it with: node e2e/scripts/salon-provider-mocks.mjs`,
    )
  }
  let parsed: URL
  try {
    parsed = new URL(rawEndpoint)
  } catch {
    throw new Error(`Invalid loopback mock endpoint URL for "${provider}".`)
  }
  if (parsed.protocol !== 'http:') {
    throw new Error(`Loopback mock endpoint for "${provider}" must use http:.`)
  }
  if (!allowedOrigins.includes(parsed.origin)) {
    throw new Error(
      `Loopback mock endpoint origin "${parsed.origin}" for "${provider}" is not present in closureBoundary.allowedOrigins.`,
    )
  }
  return parsed.origin
}

async function fetchMockJson(
  origin: string,
  pathname: string,
  allowedOrigins: readonly string[],
  init?: RequestInit,
): Promise<{ readonly status: number; readonly json: Record<string, unknown> }> {
  const parsed = new URL(pathname, origin)
  if (!allowedOrigins.includes(parsed.origin)) {
    throw new Error(`Refusing provider mock control request to disallowed origin "${parsed.origin}".`)
  }
  const response = await fetch(parsed.toString(), {
    ...init,
    redirect: 'manual',
    headers: {
      Accept: 'application/json',
      ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  })
  const text = await response.text()
  let parsedJson: Record<string, unknown> = {}
  if (text.trim() !== '') {
    try {
      parsedJson = asObject(JSON.parse(text), `${parsed.origin}${pathname}`)
    } catch {
      parsedJson = {}
    }
  }
  return { status: response.status, json: parsedJson }
}

export async function assertProviderMocksReady(
  endpoints: ClosureProviderEndpoints,
  allowedOrigins: readonly string[],
): Promise<void> {
  for (const provider of CLOSURE_PROVIDER_NAMES) {
    const origin = assertAllowedMockOrigin(endpoints[provider], provider, allowedOrigins)
    let res: { readonly status: number; readonly json: Record<string, unknown> }
    try {
      res = await fetchMockJson(origin, '/__mock/health', allowedOrigins, { method: 'GET' })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      throw new Error(
        `Loopback provider mock for "${provider}" at ${origin} is unreachable (${reason}). Launch it first: node e2e/scripts/salon-provider-mocks.mjs`,
      )
    }
    if (
      res.status !== 200 ||
      res.json.ok !== true ||
      res.json.harness !== EXPECTED_MOCK_HARNESS ||
      res.json.provider !== provider
    ) {
      throw new Error(
        `Loopback provider mock for "${provider}" at ${origin} returned an invalid /__mock/health response (status=${res.status}, harness=${String(res.json.harness)}, provider=${String(res.json.provider)}). Launch the real harness mock server with: node e2e/scripts/salon-provider-mocks.mjs`,
      )
    }
  }
}

export async function resetProviderMocks(
  endpoints: ClosureProviderEndpoints,
  allowedOrigins: readonly string[],
): Promise<void> {
  for (const provider of CLOSURE_PROVIDER_NAMES) {
    const origin = assertAllowedMockOrigin(endpoints[provider], provider, allowedOrigins)
    const res = await fetchMockJson(origin, '/__mock/reset', allowedOrigins, { method: 'POST' })
    if (res.status !== 200 || res.json.ok !== true || res.json.provider !== provider) {
      throw new Error(`Failed to reset loopback mock for "${provider}" at ${origin} (status=${res.status}).`)
    }
  }
}

export async function configureProviderMock(
  endpoint: string | null,
  provider: ClosureProviderName,
  allowedOrigins: readonly string[],
  payload: ProviderMockConfigurePayload,
): Promise<number> {
  const origin = assertAllowedMockOrigin(endpoint, provider, allowedOrigins)
  const res = await fetchMockJson(origin, '/__mock/configure', allowedOrigins, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  if (res.status !== 200 || res.json.ok !== true || res.json.provider !== provider) {
    throw new Error(`Failed to configure loopback mock for "${provider}" at ${origin} (status=${res.status}).`)
  }
  const count = res.json.count
  return typeof count === 'number' && Number.isFinite(count) ? count : 0
}

export async function readProviderMockTraffic(
  endpoints: ClosureProviderEndpoints,
  allowedOrigins: readonly string[],
): Promise<Record<ClosureProviderName, ClosureProviderMockTraffic>> {
  const traffic = {} as Record<ClosureProviderName, ClosureProviderMockTraffic>
  for (const provider of CLOSURE_PROVIDER_NAMES) {
    const origin = assertAllowedMockOrigin(endpoints[provider], provider, allowedOrigins)
    const res = await fetchMockJson(origin, '/__mock/traffic', allowedOrigins, { method: 'GET' })
    if (res.status !== 200 || res.json.provider !== provider || !Array.isArray(res.json.entries)) {
      throw new Error(`Failed to read loopback mock traffic for "${provider}" at ${origin} (status=${res.status}).`)
    }
    const entries: ClosureProviderMockTrafficEntry[] = res.json.entries.map((item, idx) => {
      const record = asObject(item, `${provider}.traffic.entries[${idx}]`)
      const queryKeys = Array.isArray(record.queryKeys)
        ? record.queryKeys.filter((q): q is string => typeof q === 'string')
        : []
      return {
        method: typeof record.method === 'string' ? record.method : '',
        path: typeof record.path === 'string' ? record.path : '',
        status: typeof record.status === 'number' ? record.status : 0,
        at: typeof record.at === 'string' ? record.at : '',
        queryKeys,
        authorizationRedacted: record.authorizationRedacted === true,
      }
    })
    traffic[provider] = {
      provider,
      count: typeof res.json.count === 'number' ? res.json.count : entries.length,
      entries,
    }
  }
  return traffic
}

export async function postSignedProviderWebhook(params: {
  readonly request: APIRequestContext
  readonly baseURL: string
  readonly allowedOrigins: readonly string[]
  readonly audit: EgressAuditLog
  readonly provider: ClosureProviderName
  readonly connectionId: string
  readonly envelope: SignedWebhookEnvelope
}): Promise<{ readonly response: APIResponse; readonly status: number; readonly json: Record<string, unknown> }> {
  const url = `${params.baseURL.replace(/\/+$/, '')}/api/payments/webhook/${params.provider}/${params.connectionId}`
  const response = await isolatedApiRequest(
    params.request,
    'POST',
    url,
    params.allowedOrigins,
    params.audit,
    {
      headers: {
        'content-type': 'application/json',
        ...params.envelope.headers,
      },
      data: Buffer.from(params.envelope.rawBody, 'utf8'),
    },
  )
  const status = response.status()
  let json: Record<string, unknown> = {}
  try {
    json = asObject(await response.json(), `webhook ${params.provider}`)
  } catch {
    json = {}
  }
  return { response, status, json }
}

export interface RunClosureDepositWorkOnceParams {
  readonly tenantId: string
  readonly storageDir: string
  readonly databaseUrl: string
  readonly privilegedDatabaseUrl: string | null
  readonly appMode: 'start' | 'dev'
  readonly gatewayAppOrigin: string
  readonly paymentSecretsKey: string
  readonly endpoints: ClosureProviderEndpoints
  readonly r2MockEndpoint?: string | null
  readonly repoRoot?: string
}

function redactWorkerSecrets(text: string, secrets: readonly string[]): string {
  let out = text
  for (const secret of secrets) {
    if (secret !== '') {
      out = out.split(secret).join('[REDACTED]')
    }
  }
  return out
}

export async function runClosureDepositWorkOnce(params: RunClosureDepositWorkOnceParams): Promise<void> {
  const repoRoot = params.repoRoot ?? path.resolve(__dirname, '../../..')
  const guardFile = path.resolve(params.storageDir, 'closure-transport-guard.cjs')
  if (!existsSync(guardFile)) {
    throw new Error(`Missing closure transport guard file at "${guardFile}".`)
  }
  const tsxCli = path.resolve(repoRoot, 'node_modules/tsx/dist/cli.mjs')
  if (!existsSync(tsxCli)) {
    throw new Error(`Missing tsx CLI at "${tsxCli}".`)
  }

  const guardFilePosix = guardFile.replace(/\\/g, '/')
  if (/["\n\r\0]/.test(guardFilePosix)) {
    throw new Error('Closure transport guard path contains disallowed quote, newline, or NUL characters.')
  }

  mkdirSync(params.storageDir, { recursive: true })
  const runnerPath = path.resolve(params.storageDir, 'run-deposit-work-once.ts')
  const runnerSource = [
    "import { runDepositWork } from '@/lib/appointments/deposits/work'",
    "import { closeAllPools } from '@/lib/db'",
    '',
    'async function main(): Promise<void> {',
    "  const tenantId = (process.argv[2] ?? '').trim()",
    "  if (tenantId === '') {",
    "    throw new Error('Missing tenantId argument for run-deposit-work-once.')",
    '  }',
    '  try {',
    '    await runDepositWork(tenantId)',
    '  } finally {',
    '    await closeAllPools()',
    '  }',
    '}',
    '',
    'main().catch((error: unknown) => {',
    '  const message = error instanceof Error ? (error.stack ?? error.message) : String(error)',
    "  process.stderr.write(message + '\\n')",
    '  process.exit(1)',
    '})',
    '',
  ].join('\n')
  writeFileSync(runnerPath, runnerSource, 'utf8')

  const cleanWorkerEnv: NodeJS.ProcessEnv = {
    NODE_ENV: params.appMode === 'start' ? 'production' : 'development',
  }
  for (const key of WORKER_MINIMAL_OS_ENV_KEYS) {
    const value = process.env[key]
    if (value !== undefined) {
      cleanWorkerEnv[key] = value
    }
  }
  cleanWorkerEnv.DATABASE_URL = params.databaseUrl
  if (params.privilegedDatabaseUrl) {
    cleanWorkerEnv.DATABASE_PRIVILEGED_URL = params.privilegedDatabaseUrl
  }
  cleanWorkerEnv.DATABASE_APP_ROLE = 'app_user'
  cleanWorkerEnv.NEXT_PUBLIC_APP_URL = params.gatewayAppOrigin
  cleanWorkerEnv.PAYMENT_SECRETS_KEY = params.paymentSecretsKey
  cleanWorkerEnv.PAYMENT_SECRETS_KEY_VERSION = '1'
  cleanWorkerEnv.NODE_OPTIONS = '--require "' + guardFilePosix + '"'
  cleanWorkerEnv.SALON_CLOSURE_ISOLATED = '1'
  cleanWorkerEnv.SALON_CLOSURE_PROVIDER_MOCK_MODE = 'loopback'
  cleanWorkerEnv.SALON_CLOSURE_MYFATOORAH_MOCK_URL = params.endpoints.myfatoorah ?? ''
  cleanWorkerEnv.SALON_CLOSURE_TAP_MOCK_URL = params.endpoints.tap ?? ''
  cleanWorkerEnv.SALON_CLOSURE_UPAYMENTS_MOCK_URL = params.endpoints.upayments ?? ''
  cleanWorkerEnv.MYFATOORAH_MODE = 'sandbox'
  cleanWorkerEnv.TAP_MODE = 'sandbox'
  cleanWorkerEnv.UPAYMENTS_MODE = 'sandbox'

  const secretsToRedact = [
    params.paymentSecretsKey,
    params.databaseUrl,
    ...(params.privilegedDatabaseUrl ? [params.privilegedDatabaseUrl] : []),
  ]

  try {
    await execFileAsync(
      process.execPath,
      [tsxCli, '--tsconfig', path.resolve(repoRoot, 'tsconfig.json'), runnerPath, params.tenantId],
      {
        cwd: repoRoot,
        env: cleanWorkerEnv,
        timeout: 45_000,
      },
    )
  } catch (error) {
    const details = error as {
      readonly code?: string | number | null
      readonly signal?: NodeJS.Signals | null
      readonly stderr?: string | Buffer
      readonly message?: string
    }
    const rawStderr =
      typeof details.stderr === 'string'
        ? details.stderr
        : Buffer.isBuffer(details.stderr)
          ? details.stderr.toString('utf8')
          : ''
    const redactedStderr = redactWorkerSecrets(rawStderr.trim(), secretsToRedact)
    const redactedMessage = redactWorkerSecrets(
      error instanceof Error ? error.message : String(error),
      secretsToRedact,
    )
    const exitInfo = `code=${String(details.code ?? 'unknown')} signal=${String(details.signal ?? 'none')}`
    throw new Error(
      `runClosureDepositWorkOnce failed (${exitInfo}): ${redactedStderr || redactedMessage}`,
    )
  }
}

interface ProviderSmsMockTrafficEntry {
  readonly method: 'POST'
  readonly path: '/__mock/sms'
  readonly status: number
  readonly at: string
  readonly hasRecipient: boolean
  readonly hasPaymentUrl: boolean
}

export async function readProviderSmsMockTraffic(origin: string, allowedOrigins: readonly string[]): Promise<{
  readonly provider: ClosureProviderName
  readonly count: number
  readonly entries: readonly ProviderSmsMockTrafficEntry[]
}> {
  const { status, json } = await fetchMockJson(origin, '/__mock/sms-traffic', allowedOrigins, { method: 'GET' })
  const provider = CLOSURE_PROVIDER_NAMES.find(name => name === json.provider)
  if (status !== 200 || !provider || !Array.isArray(json.entries) || json.count !== json.entries.length) {
    throw new Error(`Invalid loopback SMS mock traffic response (status=${status}).`)
  }
  const entries = json.entries.map((item, idx): ProviderSmsMockTrafficEntry => {
    const entry = asObject(item, `sms.traffic.entries[${idx}]`)
    const { method, path, status, at, hasRecipient, hasPaymentUrl } = entry
    if (Object.keys(entry).length !== 6 || method !== 'POST' || path !== '/__mock/sms' || typeof status !== 'number'
      || typeof at !== 'string' || typeof hasRecipient !== 'boolean' || typeof hasPaymentUrl !== 'boolean') {
      throw new Error(`Invalid or unredacted loopback SMS mock traffic entry at index ${idx}.`)
    }
    return { method, path, status, at, hasRecipient, hasPaymentUrl }
  })
  return { provider, count: entries.length, entries }
}
