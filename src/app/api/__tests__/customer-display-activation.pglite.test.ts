/** @jest-environment node */
/**
 * Station 021 (US3, T029, AC-082) — guest pairing activation API route tests.
 *
 * Proposed contract for forthcoming `POST /api/customer-display/activate`:
 *   File: src/app/api/customer-display/activate/route.ts
 *   Signature: export async function POST(request: NextRequest)
 *   Request:
 *     - No staff session required (`authWithCompany` is never called).
 *     - No query string (`jsonBody` from `@/lib/attendance/http` rejects any query
 *       string or non-`application/json` content type).
 *     - Strict JSON body validated by `activateDisplay` in
 *       `src/lib/validation/schemas/customer-display.ts`: `{ pairing: string }`
 *       only. Unknown or user-supplied tenant, branch, display, actor, or expiry
 *       fields are refused without consuming the pairing opportunity.
 *   Service:
 *     - Calls real `activateDisplayPairing(parsed.data.pairing)` from
 *       `src/lib/restaurant/customer-display/pairing.ts`.
 *   Success response (204):
 *     - HTTP 204 with empty body (`''`, Content-Length absent or `'0'`).
 *     - Header: `Cache-Control: private, no-store`.
 *     - Exactly one `Set-Cookie` header (never an employee session cookie):
 *       - Name: `pospay_customer_display`
 *       - Value: the sealed browser credential returned by `activateDisplayPairing`
 *       - Host-only (no `Domain` attribute)
 *       - `Secure` (always set, independent of `NODE_ENV` or `authCookieScope()`)
 *       - `HttpOnly`
 *       - `SameSite=Strict`
 *       - `Path=/api/customer-display`
 *       - Bounded to the issued `expiresAt` via `Expires` and/or `Max-Age`
 *       - Note for implementation: build via `new NextResponse(null, { status: 204, headers })`
 *         and `response.cookies.set(...)` so Jest route calls work without mocking `next/headers`.
 *   Refusal responses (strict `guestRefusal` from `src/lib/restaurant/customer-display/contracts.ts`):
 *     - Always `Cache-Control: private, no-store` and zero `Set-Cookie` headers.
 *     - 401 `{ status: 401, code: 'CUSTOMER_DISPLAY_UNAUTHORIZED', error: 'CUSTOMER_DISPLAY_UNAUTHORIZED' }`
 *       for malformed/non-JSON body, query strings, unknown/override fields, invalid
 *       pairing shape, unknown/tampered/wrong-purpose token, consumed pairing, revoked
 *       display, or disabled policy (never disclosing staff refusal codes or existence).
 *     - 503 `{ status: 503, code: 'CUSTOMER_DISPLAY_UNAVAILABLE', error: 'CUSTOMER_DISPLAY_UNAVAILABLE' }`
 *       when server configuration (`CUSTOMER_DISPLAY_KEY` or `DATABASE_APP_ROLE`) is
 *       missing or unusable, without consuming the pairing or logging credentials/keys.
 *   Logging / audit:
 *     - Guest activation inserts no staff `activity_logs` rows.
 *     - No pairing token, credential, digest, or key appears in responses, non-`Set-Cookie`
 *       headers, `activity_logs`, `console.*`, or `logError`.
 *
 * Scope boundary (avoiding duplication):
 *   - Raw `authorization.ts` crypto/scope APIs, pairing and credential expiry clock checks,
 *     reissue/reassign/revoke lifecycles, full branch/activity/kitchen-output degradation
 *     matrices, and staff audit rollback triggers live in
 *     `src/lib/restaurant/customer-display/__tests__/authorization.pglite.test.ts`.
 *   - True multi-connection concurrent redemption races live in T056
 *     (`src/lib/pos/__tests__/customer-display-concurrency.pg.test.ts`).
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { restaurantCustomerDisplays, restaurantOrders } from '@/lib/db/schema'
import { withCustomerDisplay, withTenant } from '@/lib/db/tenant-context'
import { seedDisplayFixture } from '@/lib/db/test-support/customer-display-fixture'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import type { RestaurantOrderType } from '@/lib/pos/restaurant-order-type-policy'
import { openDisplayCredential } from '@/lib/restaurant/customer-display/authorization'
import { guestRefusal } from '@/lib/restaurant/customer-display/contracts'
import {
  DISPLAY_CREDENTIAL_TTL_MS,
  registerCustomerDisplay,
  revokeCustomerDisplay,
  type PairingIssued,
} from '@/lib/restaurant/customer-display/pairing'
import { saveDisplayPolicy } from '@/lib/restaurant/customer-display/policy'
import { updateDisplayPolicy } from '@/lib/validation/schemas/customer-display'

let pg: PGlite
let transformActivationExpiresAt: ((raw: unknown) => unknown) | null = null

jest.mock('@/lib/db/pool', () => {
  function maybeTransformExpiry<T extends { rows: unknown[] }>(
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    result: T,
  ) {
    const sqlText = typeof queryOrText === 'string'
      ? queryOrText
      : typeof queryOrText?.text === 'string'
        ? queryOrText.text
        : ''
    const rows = result?.rows
    const first = Array.isArray(rows) ? rows[0] : undefined
    if (
      transformActivationExpiresAt !== null &&
      sqlText.includes('expires_at as "expiresAt"') &&
      Array.isArray(rows) &&
      rows.length > 0 &&
      typeof first === 'object' &&
      first !== null &&
      'expiresAt' in first
    ) {
      const record = first as Record<string, unknown>
      return {
        ...result,
        rows: [
          { ...record, expiresAt: transformActivationExpiresAt(record.expiresAt) },
          ...rows.slice(1),
        ],
      }
    }
    return result
  }
  function pool() {
    const clients = pgliteAsPool(pg)
    const connect = async () => {
      const client = await clients.connect()
      return {
        ...client,
        query: async (
          queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
          values?: unknown[],
        ) => maybeTransformExpiry(queryOrText, await client.query(queryOrText, values)),
      }
    }
    return {
      ...clients,
      connect,
      query: async (
        queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        values?: unknown[],
      ) => (await connect()).query(queryOrText, values),
    }
  }
  return { getSharedPool: pool, getTenantPool: pool, closeSharedPool: jest.fn() }
})
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

import { authWithCompany } from '@/lib/auth'
import { logError } from '@/lib/ai/error-logger'
import { POST as activateDisplayRoute } from '@/app/api/customer-display/activate/route'

jest.setTimeout(120000)

const ACTIVATE_PATH = '/api/customer-display/activate'
const DISPLAY_COOKIE_NAME = 'pospay_customer_display'
const DISPLAY_COOKIE_PATH = '/api/customer-display'
const EMPLOYEE_COOKIE_NAMES = [
  'company-session',
  'account-session',
  'company-auth.callback-url',
  'company-auth.csrf-token',
  'company-auth.pkce.code_verifier',
  'account-auth.callback-url',
  'account-auth.csrf-token',
  'account-auth.pkce.code_verifier',
] as const
// Allow modest jitter between the DB UPDATE and Set-Cookie serialization while still
// rejecting wrong TTLs (e.g. 5m, 1d, 31d) and strictly forbidding values past expires_at.
const EXPIRY_BOUND_SLACK_MS = 60_000

const previousEnv = {
  DATABASE_APP_ROLE: process.env.DATABASE_APP_ROLE,
  CUSTOMER_DISPLAY_KEY: process.env.CUSTOMER_DISPLAY_KEY,
}

type Fixture = Awaited<ReturnType<typeof seedDisplayFixture>>
type DisplayRow = {
  tenant_id: string
  branch_id: string
  id: string
  authorization_generation: string
  device_revision: string
  credential_digest: string | null
  pairing_digest: string | null
  pairing_expires_at: string | null
  paired_at: string | null
  expires_at: string | null
  paired_at_ms: string | null
  expires_at_ms: string | null
  revoked_at: string | null
  revoked_by: string | null
}
type ParsedSetCookie = {
  name: string
  value: string
  httpOnly: boolean
  secure: boolean
  sameSite: string | null
  path: string | null
  domain: string | null
  expires: string | null
  maxAge: string | null
  otherAttributes: string[]
}

let fixture: Fixture
let branchSequence = 0
let sharedOrderNoSequence = 0

const sha256Hex = (value: string) => createHash('sha256').update(value).digest('hex')
const syntheticKey = () => randomBytes(32).toString('base64')
const asUser = (tenantId: string, id: string) => ({ user: { tenantId, id } })

function tamperBase64UrlToken(token: string): string {
  const index = Math.floor(token.length / 2)
  const replacement = token[index] === 'A' ? 'B' : 'A'
  return token.slice(0, index) + replacement + token.slice(index + 1)
}

function activateRequest(
  rawBody: string,
  options: { contentType?: string; query?: string; extraHeaders?: Record<string, string> } = {},
): NextRequest {
  const { contentType = 'application/json', query = '', extraHeaders = {} } = options
  const headers = new Headers(extraHeaders)
  headers.set('content-type', contentType)
  return new NextRequest('http://localhost' + ACTIVATE_PATH + query, {
    method: 'POST',
    headers,
    body: rawBody,
  })
}

function activateJson(
  body: Record<string, unknown>,
  options: { query?: string; extraHeaders?: Record<string, string> } = {},
): Promise<Response> {
  return activateDisplayRoute(activateRequest(JSON.stringify(body), options))
}

function captureConsole() {
  const spies = [
    jest.spyOn(console, 'log').mockImplementation(() => undefined),
    jest.spyOn(console, 'info').mockImplementation(() => undefined),
    jest.spyOn(console, 'warn').mockImplementation(() => undefined),
    jest.spyOn(console, 'error').mockImplementation(() => undefined),
  ]
  return {
    output: () => JSON.stringify(spies.flatMap(spy => spy.mock.calls)),
    restore: () => {
      for (const spy of spies) spy.mockRestore()
    },
  }
}

function assertNoSecrets(serialized: string, secrets: readonly string[]): void {
  for (const secret of secrets) {
    if (secret.length > 0) expect(serialized).not.toContain(secret)
  }
}

function assertPrivateNoStore(response: Response): void {
  expect(response.headers.get('cache-control')).toBe('private, no-store')
}

function nonSetCookieHeaders(response: Response): string {
  return JSON.stringify(
    [...response.headers.entries()].filter(([name]) => name.toLowerCase() !== 'set-cookie'),
  )
}

function parseSetCookie(header: string): ParsedSetCookie {
  const [pair = '', ...attributes] = header.split(';')
  const eqIdx = pair.indexOf('=')
  const name = eqIdx === -1 ? pair.trim() : pair.slice(0, eqIdx).trim()
  const value = eqIdx === -1 ? '' : pair.slice(eqIdx + 1).trim()

  const parsed: ParsedSetCookie = {
    name,
    value,
    httpOnly: false,
    secure: false,
    sameSite: null,
    path: null,
    domain: null,
    expires: null,
    maxAge: null,
    otherAttributes: [],
  }
  const seen = new Set<string>()

  for (const rawAttr of attributes) {
    const trimmed = rawAttr.trim()
    if (!trimmed) continue
    const attrEq = trimmed.indexOf('=')
    const attrName = (attrEq === -1 ? trimmed : trimmed.slice(0, attrEq)).trim().toLowerCase()
    const attrValue = attrEq === -1 ? undefined : trimmed.slice(attrEq + 1).trim()

    if (seen.has(attrName)) {
      parsed.otherAttributes.push(trimmed)
      continue
    }
    seen.add(attrName)

    switch (attrName) {
      case 'httponly':
        if (attrValue === undefined) parsed.httpOnly = true
        else parsed.otherAttributes.push(trimmed)
        break
      case 'secure':
        if (attrValue === undefined) parsed.secure = true
        else parsed.otherAttributes.push(trimmed)
        break
      case 'samesite':
        if (attrValue) parsed.sameSite = attrValue.toLowerCase()
        else parsed.otherAttributes.push(trimmed)
        break
      case 'path':
        if (attrValue) parsed.path = attrValue
        else parsed.otherAttributes.push(trimmed)
        break
      case 'domain':
        parsed.domain = attrValue ?? ''
        break
      case 'expires':
        if (attrValue) parsed.expires = attrValue
        else parsed.otherAttributes.push(trimmed)
        break
      case 'max-age':
        if (attrValue) parsed.maxAge = attrValue
        else parsed.otherAttributes.push(trimmed)
        break
      default:
        parsed.otherAttributes.push(trimmed)
    }
  }
  return parsed
}

function assertSingleDisplayCookie(response: Response, row: DisplayRow): string {
  const setCookies = response.headers.getSetCookie()
  expect(setCookies).toHaveLength(1)

  const cookie = parseSetCookie(setCookies[0])
  expect(cookie.name).toBe(DISPLAY_COOKIE_NAME)
  expect(EMPLOYEE_COOKIE_NAMES).not.toContain(cookie.name)
  expect(cookie.value).toMatch(/^[A-Za-z0-9_-]{100,512}$/)
  expect(cookie.domain).toBeNull()
  expect(cookie.secure).toBe(true)
  expect(cookie.httpOnly).toBe(true)
  expect(cookie.sameSite).toBe('strict')
  expect(cookie.path).toBe(DISPLAY_COOKIE_PATH)
  expect(cookie.otherAttributes).toEqual([])
  expect(cookie.expires !== null || cookie.maxAge !== null).toBe(true)

  expect(row.paired_at_ms).not.toBeNull()
  expect(row.expires_at_ms).not.toBeNull()
  const pairedAtMs = Number(row.paired_at_ms)
  const expiresAtMs = Number(row.expires_at_ms)
  const issuedTtlSec = Math.floor((expiresAtMs - pairedAtMs) / 1000)
  const defaultTtlSec = Math.floor(DISPLAY_CREDENTIAL_TTL_MS / 1000)

  if (cookie.expires !== null) {
    const expiresMs = Date.parse(cookie.expires)
    expect(Number.isFinite(expiresMs)).toBe(true)
    expect(expiresMs).toBeGreaterThan(pairedAtMs)
    expect(expiresMs).toBeLessThanOrEqual(expiresAtMs)
    expect(expiresAtMs - expiresMs).toBeLessThanOrEqual(EXPIRY_BOUND_SLACK_MS)
  }
  if (cookie.maxAge !== null) {
    expect(cookie.maxAge).toMatch(/^[1-9][0-9]*$/)
    const maxAgeSec = Number(cookie.maxAge)
    expect(maxAgeSec).toBeLessThanOrEqual(Math.min(issuedTtlSec, defaultTtlSec))
    expect(issuedTtlSec - maxAgeSec).toBeLessThanOrEqual(EXPIRY_BOUND_SLACK_MS / 1000)
  }

  return cookie.value
}

async function expectGuestRefusal(
  response: Response,
  expectedStatus: 401 | 503,
  expectedCode: 'CUSTOMER_DISPLAY_UNAUTHORIZED' | 'CUSTOMER_DISPLAY_UNAVAILABLE',
  secrets: readonly string[],
): Promise<void> {
  expect(response.status).toBe(expectedStatus)
  assertPrivateNoStore(response)
  expect(response.headers.getSetCookie()).toEqual([])
  const raw = (await response.json()) as unknown
  expect(guestRefusal.parse(raw)).toEqual({
    status: expectedStatus,
    code: expectedCode,
    error: expectedCode,
  })
  assertNoSecrets(JSON.stringify(raw), secrets)
  assertNoSecrets(JSON.stringify([...response.headers.entries()]), secrets)
}

async function createEnabledBranch(
  tenantId: string,
  ownerId: string,
  orderTypes: readonly RestaurantOrderType[] = ['takeaway'],
): Promise<string> {
  const code = 'CDAC' + String(++branchSequence).padStart(4, '0')
  const existing = await pg.query<{ id: string }>(
    `select id::text
       from activities
      where tenant_id = $1 and business_type = 'restaurant' and is_default = true
      limit 1`,
    [tenantId],
  )
  expect(existing.rows).toHaveLength(1)

  const branchId = randomUUID()
  await pg.query(
    `insert into branches (id, tenant_id, activity_id, code, name, is_default, is_active, kitchen_output)
     values ($1, $2, $3, $4, $5, false, true, 'kds')`,
    [branchId, tenantId, existing.rows[0].id, code, code],
  )
  await withTenant(asUser(tenantId, ownerId), db =>
    saveDisplayPolicy(
      db,
      tenantId,
      ownerId,
      updateDisplayPolicy.parse({
        branchId,
        enabled: true,
        orderTypes: [...orderTypes],
        expectedRevision: 0,
      }),
    ),
  )
  return branchId
}

async function insertOrder(tenantId: string, branchId: string, orderNo: string): Promise<string> {
  const id = randomUUID()
  await pg.query(
    `insert into restaurant_orders (id, tenant_id, branch_id, order_no, order_type)
     values ($1, $2, $3, $4, 'takeaway')`,
    [id, tenantId, branchId, orderNo],
  )
  return id
}

async function issuePairing(
  tenantId: string,
  ownerId: string,
  branchId: string,
  label: string,
): Promise<PairingIssued> {
  return withTenant(asUser(tenantId, ownerId), db =>
    registerCustomerDisplay(db, tenantId, ownerId, {
      branchId,
      label,
      expectedPolicyRevision: 1,
    }),
  )
}

async function readDisplayRow(displayId: string): Promise<DisplayRow> {
  const result = await pg.query<DisplayRow>(
    `select tenant_id::text,
            branch_id::text,
            id::text,
            authorization_generation::text,
            device_revision::text,
            credential_digest,
            pairing_digest,
            pairing_expires_at::text,
            paired_at::text,
            expires_at::text,
            trunc(extract(epoch from paired_at) * 1000)::bigint::text as paired_at_ms,
            trunc(extract(epoch from expires_at) * 1000)::bigint::text as expires_at_ms,
            revoked_at::text,
            revoked_by::text
       from restaurant_customer_displays
      where id = $1`,
    [displayId],
  )
  expect(result.rows).toHaveLength(1)
  return result.rows[0]
}

async function tenantState(tenantId: string) {
  const [policies, displays, orders, audits] = await Promise.all([
    pg.query(
      `select branch_id::text, enabled, order_types, revision::text, authorization_generation::text, updated_by::text
         from restaurant_customer_display_policies
        where tenant_id = $1
        order by branch_id`,
      [tenantId],
    ),
    pg.query(
      `select id::text, branch_id::text, authorization_generation::text, device_revision::text,
              credential_digest, pairing_digest, pairing_expires_at::text, paired_at::text,
              expires_at::text, revoked_at::text, revoked_by::text
         from restaurant_customer_displays
        where tenant_id = $1
        order by branch_id, id`,
      [tenantId],
    ),
    pg.query(
      `select id::text, branch_id::text, order_no
         from restaurant_orders
        where tenant_id = $1
        order by id`,
      [tenantId],
    ),
    pg.query(
      `select id::text, tenant_id::text, user_id::text, action::text, entity_type, entity_id::text, metadata
         from activity_logs
        where tenant_id = $1
        order by id`,
      [tenantId],
    ),
  ])
  return {
    policies: policies.rows,
    displays: displays.rows,
    orders: orders.rows,
    audits: audits.rows,
  }
}

async function dbSnapshot() {
  return {
    a: await tenantState(fixture.a.tenantId),
    b: await tenantState(fixture.b.tenantId),
  }
}

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  process.env.CUSTOMER_DISPLAY_KEY = syntheticKey()
  pg = await createMigratedPglite()
  fixture = await seedDisplayFixture(pg)
})

beforeEach(() => {
  jest.clearAllMocks()
  ;(authWithCompany as jest.Mock).mockReset()
  ;(authWithCompany as jest.Mock).mockResolvedValue(null)
})

afterAll(async () => {
  for (const [key, value] of Object.entries(previousEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  await pg?.close()
})

it('activates a valid pairing once with 204 empty body, private no-store, a single scoped cookie, no staff session, and branch-isolated RLS', async () => {
  const tenantA = fixture.a.tenantId
  const tenantB = fixture.b.tenantId
  const ownerA = fixture.roles[0].owner
  const ownerB = fixture.roles[1].owner
  const sharedOrderNo = 'RO-' + String(950000 + ++sharedOrderNoSequence)

  const branchA1 = await createEnabledBranch(tenantA, ownerA, ['takeaway', 'delivery'])
  const branchA2 = await createEnabledBranch(tenantA, ownerA, ['dine_in'])
  const branchB1 = await createEnabledBranch(tenantB, ownerB, ['takeaway'])
  const orderA1 = await insertOrder(tenantA, branchA1, sharedOrderNo)
  await insertOrder(tenantA, branchA2, sharedOrderNo)
  await insertOrder(tenantB, branchB1, sharedOrderNo)

  const issued = await issuePairing(tenantA, ownerA, branchA1, 'Front Counter')
  const issuedDigest = sha256Hex(issued.pairing)
  const secrets = [issued.pairing, issuedDigest, process.env.CUSTOMER_DISPLAY_KEY ?? '']
  const before = await dbSnapshot()
  const consoleCapture = captureConsole()

  try {
    // Decoy employee session cookies must be ignored; activation never reads or issues staff auth.
    const res = await activateJson(
      { pairing: issued.pairing },
      {
        extraHeaders: {
          cookie: 'company-session=decoy-staff-session; account-session=decoy-account-session',
        },
      },
    )

    expect(res.status).toBe(204)
    assertPrivateNoStore(res)
    expect(await res.text()).toBe('')
    const contentLength = res.headers.get('content-length')
    expect(contentLength === null || contentLength === '0').toBe(true)
    expect(authWithCompany).not.toHaveBeenCalled()

    const row = await readDisplayRow(issued.display.id)
    const credential = assertSingleDisplayCookie(res, row)
    const credentialDigest = sha256Hex(credential)
    secrets.push(credential, credentialDigest)

    expect(credential).not.toBe(issued.pairing)
    expect(row).toMatchObject({
      tenant_id: tenantA,
      branch_id: branchA1,
      id: issued.display.id,
      authorization_generation: '1',
      device_revision: '2',
      credential_digest: credentialDigest,
      pairing_digest: null,
      pairing_expires_at: null,
      revoked_at: null,
      revoked_by: null,
    })

    // The cookie opens as a credential bound strictly to the intended tenant, branch, and display.
    expect(openDisplayCredential(credential)).toEqual({
      tenantId: tenantA,
      branchId: branchA1,
      displayId: issued.display.id,
      digest: credentialDigest,
    })
    const scoped = await withCustomerDisplay(credential, async (db, scope) => ({
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      displayId: scope.displayId,
      orderTypes: scope.orderTypes,
      orderIds: (await db.select({ id: restaurantOrders.id }).from(restaurantOrders)).map(r => r.id),
      displayIds: (await db.select({ id: restaurantCustomerDisplays.id }).from(restaurantCustomerDisplays)).map(r => r.id),
    }))
    expect(scoped).toEqual({
      tenantId: tenantA,
      branchId: branchA1,
      displayId: issued.display.id,
      orderTypes: ['takeaway', 'delivery'],
      orderIds: [orderA1],
      displayIds: [issued.display.id],
    })

    // Guest activation creates no staff activity rows and leaves orders and tenant B untouched.
    const afterFirst = await dbSnapshot()
    expect(afterFirst.a.audits).toEqual(before.a.audits)
    expect(afterFirst.a.orders).toEqual(before.a.orders)
    expect(afterFirst.b).toEqual(before.b)

    assertNoSecrets(nonSetCookieHeaders(res), secrets)
    assertNoSecrets(res.headers.getSetCookie()[0] ?? '', [
      issued.pairing,
      issuedDigest,
      credentialDigest,
      process.env.CUSTOMER_DISPLAY_KEY ?? '',
    ])

    // A second browser attempting to redeem the consumed pairing is refused neutrally with zero changes.
    const reuseRes = await activateJson({ pairing: issued.pairing })
    await expectGuestRefusal(reuseRes, 401, 'CUSTOMER_DISPLAY_UNAUTHORIZED', secrets)
    expect(authWithCompany).not.toHaveBeenCalled()
    expect(await dbSnapshot()).toEqual(afterFirst)
    expect(await withCustomerDisplay(credential, async (_db, scope) => scope.displayId)).toBe(
      issued.display.id,
    )

    assertNoSecrets(JSON.stringify(afterFirst.a.audits), secrets)
    assertNoSecrets(JSON.stringify(afterFirst.b.audits), secrets)
    expect(logError).not.toHaveBeenCalled()
    assertNoSecrets(JSON.stringify((logError as jest.Mock).mock.calls), secrets)
    assertNoSecrets(consoleCapture.output(), secrets)
  } finally {
    consoleCapture.restore()
  }
})

it('returns neutral 401 CUSTOMER_DISPLAY_UNAUTHORIZED for invalid shapes and user-supplied scope fields without consuming the pairing', async () => {
  const tenantA = fixture.a.tenantId
  const tenantB = fixture.b.tenantId
  const ownerA = fixture.roles[0].owner

  const branchA1 = await createEnabledBranch(tenantA, ownerA)
  const branchA2 = await createEnabledBranch(tenantA, ownerA)
  const issued = await issuePairing(tenantA, ownerA, branchA1, 'Shape Guard')
  const secrets = [issued.pairing, sha256Hex(issued.pairing), process.env.CUSTOMER_DISPLAY_KEY ?? '']
  const before = await dbSnapshot()
  const consoleCapture = captureConsole()

  try {
    const attempts: ReadonlyArray<() => Promise<Response>> = [
      () => activateDisplayRoute(activateRequest('{not-json')),
      () => activateDisplayRoute(activateRequest('[]')),
      () => activateDisplayRoute(activateRequest('null')),
      () => activateDisplayRoute(activateRequest(JSON.stringify({ pairing: issued.pairing }), { contentType: 'text/plain' })),
      () => activateJson({}),
      () => activateJson({ pairing: 'A'.repeat(31) }),
      () => activateJson({ pairing: 'A'.repeat(513) }),
      () => activateJson({ pairing: 'A'.repeat(31) + '!' }),
      () => activateJson({ pairing: issued.pairing }, { query: '?tenantId=' + tenantB }),
      () => activateJson({ pairing: issued.pairing }, { query: '?branchId=' + branchA2 }),
      () => activateJson({ pairing: issued.pairing }, { query: '?displayId=' + issued.display.id }),
      () => activateJson({ pairing: issued.pairing, tenantId: tenantB }),
      () => activateJson({ pairing: issued.pairing, branchId: branchA2 }),
      () => activateJson({ pairing: issued.pairing, displayId: issued.display.id }),
      () => activateJson({ pairing: issued.pairing, actorId: ownerA }),
      () => activateJson({ pairing: issued.pairing, expiresAt: '2099-01-01T00:00:00.000Z' }),
    ]

    for (const run of attempts) {
      await expectGuestRefusal(await run(), 401, 'CUSTOMER_DISPLAY_UNAUTHORIZED', secrets)
    }

    expect(authWithCompany).not.toHaveBeenCalled()
    expect(logError).not.toHaveBeenCalled()
    assertNoSecrets(consoleCapture.output(), secrets)
    expect(await dbSnapshot()).toEqual(before)

    // The legitimate pairing opportunity remains unconsumed and activates cleanly.
    const accepted = await activateJson({ pairing: issued.pairing })
    expect(accepted.status).toBe(204)
    assertPrivateNoStore(accepted)
    expect(await accepted.text()).toBe('')
    const row = await readDisplayRow(issued.display.id)
    const credential = assertSingleDisplayCookie(accepted, row)
    expect(await withCustomerDisplay(credential, async (_db, scope) => scope.branchId)).toBe(branchA1)
  } finally {
    consoleCapture.restore()
  }
})

it('returns identical neutral 401 CUSTOMER_DISPLAY_UNAUTHORIZED for unknown, tampered, wrong-purpose, revoked, and disabled pairings without logging secrets', async () => {
  const tenantA = fixture.a.tenantId
  const ownerA = fixture.roles[0].owner
  const branchA1 = await createEnabledBranch(tenantA, ownerA)
  const disabledBranch = await createEnabledBranch(tenantA, ownerA)

  const liveIssued = await issuePairing(tenantA, ownerA, branchA1, 'Live Peer')
  const liveRes = await activateJson({ pairing: liveIssued.pairing })
  expect(liveRes.status).toBe(204)
  const liveCredential = assertSingleDisplayCookie(liveRes, await readDisplayRow(liveIssued.display.id))

  const validUnconsumed = await issuePairing(tenantA, ownerA, branchA1, 'Intact Pending')
  const revokedIssued = await issuePairing(tenantA, ownerA, branchA1, 'Revoked Pending')
  await withTenant(asUser(tenantA, ownerA), db =>
    revokeCustomerDisplay(db, tenantA, ownerA, revokedIssued.display.id, {
      branchId: branchA1,
      expectedDeviceRevision: 1,
    }),
  )

  const disabledIssued = await issuePairing(tenantA, ownerA, disabledBranch, 'Disabled Branch Pending')
  await withTenant(asUser(tenantA, ownerA), db =>
    saveDisplayPolicy(
      db,
      tenantA,
      ownerA,
      updateDisplayPolicy.parse({
        branchId: disabledBranch,
        enabled: false,
        orderTypes: ['takeaway'],
        expectedRevision: 1,
      }),
    ),
  )

  const unknownToken = randomBytes(96).toString('base64url')
  const tamperedToken = tamperBase64UrlToken(validUnconsumed.pairing)
  const secrets = [
    liveIssued.pairing,
    sha256Hex(liveIssued.pairing),
    liveCredential,
    sha256Hex(liveCredential),
    validUnconsumed.pairing,
    sha256Hex(validUnconsumed.pairing),
    revokedIssued.pairing,
    sha256Hex(revokedIssued.pairing),
    disabledIssued.pairing,
    sha256Hex(disabledIssued.pairing),
    unknownToken,
    tamperedToken,
    process.env.CUSTOMER_DISPLAY_KEY ?? '',
  ]
  const before = await dbSnapshot()
  const consoleCapture = captureConsole()

  try {
    for (const token of [
      unknownToken,
      tamperedToken,
      liveCredential,
      revokedIssued.pairing,
      disabledIssued.pairing,
    ]) {
      await expectGuestRefusal(
        await activateJson({ pairing: token }),
        401,
        'CUSTOMER_DISPLAY_UNAUTHORIZED',
        secrets,
      )
    }

    expect(authWithCompany).not.toHaveBeenCalled()
    expect(logError).not.toHaveBeenCalled()
    assertNoSecrets(consoleCapture.output(), secrets)
    expect(await dbSnapshot()).toEqual(before)
    expect(await withCustomerDisplay(liveCredential, async (_db, scope) => scope.displayId)).toBe(
      liveIssued.display.id,
    )
  } finally {
    consoleCapture.restore()
  }
})

it('ignores spoofed tenant and branch headers and isolates tenant B activation from tenant A', async () => {
  const tenantA = fixture.a.tenantId
  const tenantB = fixture.b.tenantId
  const ownerA = fixture.roles[0].owner
  const ownerB = fixture.roles[1].owner
  const sharedOrderNo = 'RO-' + String(950000 + ++sharedOrderNoSequence)

  const branchA1 = await createEnabledBranch(tenantA, ownerA, ['dine_in'])
  const branchB1 = await createEnabledBranch(tenantB, ownerB, ['delivery', 'drive_through'])
  await insertOrder(tenantA, branchA1, sharedOrderNo)
  const orderB1 = await insertOrder(tenantB, branchB1, sharedOrderNo)

  const issuedA = await issuePairing(tenantA, ownerA, branchA1, 'Tenant A Screen')
  const resA = await activateJson({ pairing: issuedA.pairing })
  expect(resA.status).toBe(204)
  const credentialA = assertSingleDisplayCookie(resA, await readDisplayRow(issuedA.display.id))

  const issuedB = await issuePairing(tenantB, ownerB, branchB1, 'Tenant B Screen')
  const tenantABefore = await tenantState(tenantA)
  const secrets = [
    issuedB.pairing,
    sha256Hex(issuedB.pairing),
    credentialA,
    sha256Hex(credentialA),
    process.env.CUSTOMER_DISPLAY_KEY ?? '',
  ]
  const consoleCapture = captureConsole()

  try {
    const resB = await activateJson(
      { pairing: issuedB.pairing },
      {
        extraHeaders: {
          'x-tenant-id': tenantA,
          'x-branch-id': branchA1,
          'x-display-id': issuedA.display.id,
          authorization: 'Bearer ' + credentialA,
          cookie: DISPLAY_COOKIE_NAME + '=' + credentialA,
        },
      },
    )
    expect(resB.status).toBe(204)
    assertPrivateNoStore(resB)
    expect(await resB.text()).toBe('')

    const rowB = await readDisplayRow(issuedB.display.id)
    const credentialB = assertSingleDisplayCookie(resB, rowB)
    secrets.push(credentialB, sha256Hex(credentialB))
    expect(credentialB).not.toBe(credentialA)
    expect(await tenantState(tenantA)).toEqual(tenantABefore)

    const scopedB = await withCustomerDisplay(credentialB, async (db, scope) => ({
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      displayId: scope.displayId,
      orderTypes: scope.orderTypes,
      orderIds: (await db.select({ id: restaurantOrders.id }).from(restaurantOrders)).map(r => r.id),
      displayIds: (await db.select({ id: restaurantCustomerDisplays.id }).from(restaurantCustomerDisplays)).map(r => r.id),
    }))
    expect(scopedB).toEqual({
      tenantId: tenantB,
      branchId: branchB1,
      displayId: issuedB.display.id,
      orderTypes: ['delivery', 'drive_through'],
      orderIds: [orderB1],
      displayIds: [issuedB.display.id],
    })

    // Reusing tenant B's pairing fails neutrally and preserves the first browser's grant.
    const rowBBeforeReuse = await readDisplayRow(issuedB.display.id)
    await expectGuestRefusal(
      await activateJson({ pairing: issuedB.pairing }),
      401,
      'CUSTOMER_DISPLAY_UNAUTHORIZED',
      secrets,
    )
    expect(await readDisplayRow(issuedB.display.id)).toEqual(rowBBeforeReuse)
    expect(await withCustomerDisplay(credentialB, async (_db, scope) => scope.displayId)).toBe(
      issuedB.display.id,
    )
    expect(await withCustomerDisplay(credentialA, async (_db, scope) => scope.displayId)).toBe(
      issuedA.display.id,
    )
    expect(await tenantState(tenantA)).toEqual(tenantABefore)
    assertNoSecrets(nonSetCookieHeaders(resB), secrets)
    assertNoSecrets(consoleCapture.output(), secrets)
    assertNoSecrets(JSON.stringify((logError as jest.Mock).mock.calls), secrets)
  } finally {
    consoleCapture.restore()
  }
})

it('returns neutral 503 CUSTOMER_DISPLAY_UNAVAILABLE when server configuration is unavailable without consuming the pairing or logging secrets', async () => {
  const tenantA = fixture.a.tenantId
  const ownerA = fixture.roles[0].owner
  const branchA1 = await createEnabledBranch(tenantA, ownerA)
  const issued = await issuePairing(tenantA, ownerA, branchA1, 'Config Guard')

  const validKey = process.env.CUSTOMER_DISPLAY_KEY
  const validRole = process.env.DATABASE_APP_ROLE
  const invalidKey = 'synthetic-invalid-key-do-not-log'
  const secrets = [issued.pairing, sha256Hex(issued.pairing), validKey ?? '', invalidKey]
  const before = await dbSnapshot()
  const consoleCapture = captureConsole()

  const cases: ReadonlyArray<{ mutate: () => void }> = [
    {
      mutate: () => {
        delete process.env.CUSTOMER_DISPLAY_KEY
      },
    },
    {
      mutate: () => {
        process.env.CUSTOMER_DISPLAY_KEY = invalidKey
      },
    },
    {
      mutate: () => {
        delete process.env.DATABASE_APP_ROLE
      },
    },
  ]

  try {
    for (const testCase of cases) {
      if (validKey === undefined) delete process.env.CUSTOMER_DISPLAY_KEY
      else process.env.CUSTOMER_DISPLAY_KEY = validKey
      if (validRole === undefined) delete process.env.DATABASE_APP_ROLE
      else process.env.DATABASE_APP_ROLE = validRole

      testCase.mutate()
      await expectGuestRefusal(
        await activateJson({ pairing: issued.pairing }),
        503,
        'CUSTOMER_DISPLAY_UNAVAILABLE',
        secrets,
      )
      expect(await dbSnapshot()).toEqual(before)
    }

    assertNoSecrets(JSON.stringify((logError as jest.Mock).mock.calls), secrets)
    assertNoSecrets(consoleCapture.output(), secrets)
  } finally {
    if (validKey === undefined) delete process.env.CUSTOMER_DISPLAY_KEY
    else process.env.CUSTOMER_DISPLAY_KEY = validKey
    if (validRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = validRole
    consoleCapture.restore()
  }

  // Once server configuration is restored, the unconsumed pairing still activates cleanly.
  const recovered = await activateJson({ pairing: issued.pairing })
  expect(recovered.status).toBe(204)
  assertPrivateNoStore(recovered)
  expect(await recovered.text()).toBe('')
  const credential = assertSingleDisplayCookie(recovered, await readDisplayRow(issued.display.id))
  expect(await withCustomerDisplay(credential, async (_db, scope) => scope.branchId)).toBe(branchA1)
})

it('rolls back the activation transaction on malformed expiry values and accepts a pg timestamptz string expiry', async () => {
  const tenantA = fixture.a.tenantId
  const ownerA = fixture.roles[0].owner
  const branchA1 = await createEnabledBranch(tenantA, ownerA)
  const issued = await issuePairing(tenantA, ownerA, branchA1, 'Expiry Guard')
  const before = await dbSnapshot()
  const consoleCapture = captureConsole()
  const secrets: string[] = [issued.pairing, sha256Hex(issued.pairing), process.env.CUSTOMER_DISPLAY_KEY ?? '']

  try {
    for (const bad of ['0', 'not-a-date', '2026-02-30 04:05:06.123+00', 1e16, null, { getTime: () => 1e16 }]) {
      transformActivationExpiresAt = () => bad
      await expectGuestRefusal(
        await activateJson({ pairing: issued.pairing }),
        503,
        'CUSTOMER_DISPLAY_UNAVAILABLE',
        secrets,
      )
      expect(await dbSnapshot()).toEqual(before)
    }

    transformActivationExpiresAt = (raw) => {
      const d = raw instanceof Date ? raw : new Date(String(raw))
      return d.toISOString().replace('T', ' ').replace(/\.(\d{3})Z$/, '.$1456+00')
    }
    const accepted = await activateJson({ pairing: issued.pairing })
    expect(accepted.status).toBe(204)
    assertPrivateNoStore(accepted)
    expect(await accepted.text()).toBe('')
    const credential = assertSingleDisplayCookie(accepted, await readDisplayRow(issued.display.id))
    expect(await withCustomerDisplay(credential, async (_db, scope) => scope.branchId)).toBe(branchA1)

    const issuedNumeric = await issuePairing(tenantA, ownerA, branchA1, 'Numeric Expiry')
    secrets.push(issuedNumeric.pairing, sha256Hex(issuedNumeric.pairing))
    transformActivationExpiresAt = (raw) => (raw instanceof Date ? raw.getTime() : typeof (raw as { getTime?: unknown })?.getTime === 'function' ? (raw as { getTime: () => number }).getTime() : Date.parse(String(raw)))
    const numericAccepted = await activateJson({ pairing: issuedNumeric.pairing })
    expect(numericAccepted.status).toBe(204)
    assertPrivateNoStore(numericAccepted)
    expect(await numericAccepted.text()).toBe('')
    const numericCredential = assertSingleDisplayCookie(numericAccepted, await readDisplayRow(issuedNumeric.display.id))
    expect(await withCustomerDisplay(numericCredential, async (_db, scope) => scope.branchId)).toBe(branchA1)

    expect(authWithCompany).not.toHaveBeenCalled()
    assertNoSecrets(JSON.stringify((logError as jest.Mock).mock.calls), secrets)
    assertNoSecrets(consoleCapture.output(), secrets)
  } finally {
    transformActivationExpiresAt = null
    consoleCapture.restore()
  }
})
