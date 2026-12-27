/** @jest-environment node */
/**
 * Station 6.8 — 031 T015 / 035 T060 API contract suite.
 *
 * Binding plan: specs/031-customer-credit-tags-block/customer-policy-integration.md v2
 * at 6bf995fca9317bad34cb55818300c77b91e1ec51 (PM-adjudicated 2026-12-27).
 *
 * Deferred coverage, documented here and deliberately not authored:
 * - AC-09c concurrent confirmed-order vs delete race (order-writer customer lock; T013/T019)
 * - AC-14b online source progression / automatic resume across every online kind (T019/T025/T088)
 * - real-contention same-key collision without 25P02 (T008/T063 family)
 * - AC-12/AC-13/AC-16–AC-26 and E2E/UI (owned by T016/T017/T019–T033).
 *
 * The post-release 5.000 cash/capacity check in the AC-14a case is a capacity-only regression:
 * POS block enforcement lands in T019/T092. Its passing is NOT D2-resume proof (P2-4).
 *
 * PGlite only; no shared/live database, no *.pg.test.ts provisioning. Every PATCH in this
 * suite is wrapped by assertDormant(): zero customer_source_reviews, policy_cursor untouched
 * on all nine sources, no CUSTOMER_BLOCK_REVIEW emitted, no online review endpoint, 0188 hash
 * unchanged, and no offline Q7 review/alert row written.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { NextRequest } from 'next/server'
import { sql } from 'drizzle-orm'
import { login, origin } from '@/lib/db/test-support/offline-fixture'
import { authWithCompany } from '@/lib/auth'
import { registerPermissionOverrides, resetPermissionOverrides } from '@/lib/auth/roles'
import { scopeOf } from '@/lib/branches/scope'
import { asActor, policyFixture } from '@/lib/db/test-support/customer-credit'
import { errorContractHeaders } from '@/lib/errors/contract'
import { companyExposure, creditCapacity, guardReservedInvoice } from '@/lib/customers/credit-limit'
import { logAndBroadcast, broadcastChange } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { PATCH as patchPolicy } from '@/app/api/customers/[id]/credit-policy/route'
import { GET as getHistory } from '@/app/api/customers/[id]/credit-policy/history/route'
import { GET as getSummary } from '@/app/api/customers/[id]/credit-summary/route'
import { DELETE as deleteCustomer, PUT as updateCustomer } from '@/app/api/customers/[id]/route'
import { POST as createCustomer } from '@/app/api/customers/route'
import { POST as importPreview } from '@/app/api/import/preview/route'
import { POST as importExecute } from '@/app/api/import/execute/route'

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.setTimeout(180000)

type Fixture = Awaited<ReturnType<typeof policyFixture>>
type JsonObject = Record<string, unknown>
type RouteResult = {
  res: Response
  status: number
  text: string
  body: JsonObject | null
}

const MIGRATION_PATH = path.join(process.cwd(), 'drizzle', '0188_customer_credit_tags_block.sql')
const MIGRATION_0188_SHA256 = 'f27ec57ab932b224b05b7a5fbc566a4cd519d4ce740158ae172088dc1477372d'
const NINE_SOURCES = [
  'sales_orders', 'work_orders', 'held_sales', 'restaurant_orders',
  'appointments', 'service_appointments', 'service_waitlist_entries', 'layaways', 'reservations',
] as const

function resetObservers() {
  jest.mocked(logError).mockClear()
  jest.mocked(logAndBroadcast).mockClear()
  jest.mocked(broadcastChange).mockClear()
}

function expectNoSecret(secret: string) {
  for (const fn of [logError, logAndBroadcast, broadcastChange]) {
    expect(JSON.stringify(jest.mocked(fn).mock.calls)).not.toContain(secret)
  }
}

function normalizedMigrationDigest() {
  const text = fs.readFileSync(MIGRATION_PATH, 'utf8').replace(/\r\n/g, '\n')
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

async function assertDormant(f: Fixture) {
  // D2 Option 2: online review objects from 0188 stay inert; no online review endpoint exists.
  expect(fs.existsSync(path.join(process.cwd(), 'src', 'app', 'api', 'customer-credit-reviews'))).toBe(false)
  expect(normalizedMigrationDigest()).toBe(MIGRATION_0188_SHA256)

  const reviews = await f.pg.query<{ count: number }>(
    `select count(*)::int as count from customer_source_reviews where tenant_id in ($1,$2)`,
    [f.tenantId, f.tenantBId],
  )
  expect(reviews.rows[0].count).toBe(0)

  const cursors = await Promise.all(NINE_SOURCES.map(async table => ({
    table,
    nonZero: (await f.pg.query<{ count: number }>(
      `select count(*)::int as count from ${table}
       where tenant_id in ($1,$2) and policy_cursor <> 0`,
      [f.tenantId, f.tenantBId],
    )).rows[0].count,
  })))
  expect(cursors.filter(row => row.nonZero !== 0)).toEqual([])

  const q7 = await f.pg.query<{ count: number }>(
    `select count(*)::int as count from pos_offline_reviews where tenant_id in ($1,$2)`,
    [f.tenantId, f.tenantBId],
  )
  expect(q7.rows[0].count).toBe(0)

  const alerts = await f.pg.query<{ count: number }>(
    `select count(*)::int as count from pos_offline_action_events
     where tenant_id in ($1,$2) and event_type = 'customer_block_sale_honored'`,
    [f.tenantId, f.tenantBId],
  )
  expect(alerts.rows[0].count).toBe(0)

  for (const fn of [logError, logAndBroadcast, broadcastChange]) {
    expect(JSON.stringify(jest.mocked(fn).mock.calls)).not.toContain('CUSTOMER_BLOCK_REVIEW')
  }
}

async function rawPatch(id: string, body: unknown, key: string | null) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...errorContractHeaders() }
  if (key !== null) headers['Idempotency-Key'] = key
  const res = await patchPolicy(
    new NextRequest(`${origin}/api/customers/${id}/credit-policy`, {
      method: 'PATCH', headers, body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  )
  const text = await res.clone().text()
  let parsed: JsonObject | null = null
  try { parsed = JSON.parse(text) as JsonObject } catch { parsed = null }
  return { res, status: res.status, text, body: parsed } satisfies RouteResult
}

async function rawPatchText(
  id: string,
  bodyText: string,
  key: string | null,
  contentType: string | null,
): Promise<RouteResult> {
  const headers: Record<string, string> = { ...errorContractHeaders() }
  if (contentType !== null) headers['Content-Type'] = contentType
  if (key !== null) headers['Idempotency-Key'] = key
  const res = await patchPolicy(
    new NextRequest(`${origin}/api/customers/${id}/credit-policy`, {
      method: 'PATCH',
      headers,
      body: contentType === null ? new Blob([bodyText]) : bodyText,
    }),
    { params: Promise.resolve({ id }) },
  )
  const text = await res.clone().text()
  let parsed: JsonObject | null = null
  try { parsed = JSON.parse(text) as JsonObject } catch { parsed = null }
  return { res, status: res.status, text, body: parsed } satisfies RouteResult
}

async function runRawPatch(
  f: Fixture,
  id: string,
  bodyText: string,
  options: { key?: string | null; contentType?: string | null } = {},
): Promise<RouteResult> {
  const key = options.key === undefined ? crypto.randomUUID() : options.key
  const contentType = options.contentType === undefined ? 'application/json' : options.contentType
  const result = await rawPatchText(id, bodyText, key, contentType)
  expect(result.res.headers.get('Cache-Control')).toBe('private, no-store')
  expect(result.text).not.toContain('CUSTOMER_BLOCK_REVIEW')
  await assertDormant(f)
  return result
}

async function runPatch(
  f: Fixture,
  id: string,
  body: unknown,
  key: string | null = crypto.randomUUID(),
): Promise<RouteResult> {
  const result = await rawPatch(id, body, key)
  expect(result.res.headers.get('Cache-Control')).toBe('private, no-store')
  expect(result.text).not.toContain('CUSTOMER_BLOCK_REVIEW')
  await assertDormant(f)
  return result
}

async function historyOf(f: Fixture, id: string, query = ''): Promise<RouteResult> {
  const res = await getHistory(
    new NextRequest(`${origin}/api/customers/${id}/credit-policy/history${query}`, {
      headers: errorContractHeaders(),
    }),
    { params: Promise.resolve({ id }) },
  )
  const text = await res.clone().text()
  let parsed: JsonObject | null = null
  try { parsed = JSON.parse(text) as JsonObject } catch { parsed = null }
  expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  return { res, status: res.status, text, body: parsed }
}

async function summaryOf(f: Fixture, id: string, query = ''): Promise<RouteResult> {
  const res = await getSummary(
    new NextRequest(`${origin}/api/customers/${id}/credit-summary${query}`, {
      headers: errorContractHeaders(),
    }),
    { params: Promise.resolve({ id }) },
  )
  const text = await res.clone().text()
  let parsed: JsonObject | null = null
  try { parsed = JSON.parse(text) as JsonObject } catch { parsed = null }
  expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  return { res, status: res.status, text, body: parsed }
}

function expectRefusal(result: RouteResult, status: number, code: string) {
  expect(result.status).toBe(status)
  expect(result.body).toMatchObject({ code, issue: { code } })
}

type CustomerRow = {
  credit_limit: string | null
  block_status: string
  display_reason: string | null
  policy_version: string
  archived_at: Date | string | null
  archived_by: string | null
}

async function customerRow(f: Fixture, id: string) {
  const result = await f.pg.query<CustomerRow>(
    `select credit_limit::text as credit_limit, block_status, display_reason,
       policy_version::text as policy_version, archived_at, archived_by
     from customers where tenant_id=$1 and id=$2`,
    [f.tenantId, id],
  )
  return result.rows[0]
}

type PolicyEventRow = {
  version: string
  actor_id: string
  request_key: string
  reason: string
  before: JsonObject
  after: JsonObject
  response: JsonObject
  occurred_at: Date | string
}

async function policyEvents(f: Fixture, id: string) {
  const result = await f.pg.query<PolicyEventRow>(
    `select version::text as version, actor_id, request_key, reason,
       "before" as before, "after" as after, response, occurred_at
     from customer_policy_events
     where tenant_id=$1 and customer_id=$2 order by version desc`,
    [f.tenantId, id],
  )
  return result.rows
}

async function tagLinkCount(f: Fixture, customerId: string) {
  return (await f.pg.query<{ count: number }>(
    `select count(*)::int as count from customer_tag_links where tenant_id=$1 and customer_id=$2`,
    [f.tenantId, customerId],
  )).rows[0].count
}

function expectHistoryEnvelope(
  body: JsonObject | null,
  expected: { page: number; pageSize: number; total: number; totalPages: number },
): Array<JsonObject> {
  if (!body) throw new Error('history response has no JSON body')
  expect(Object.keys(body).sort()).toEqual(['data', 'pagination'])
  expect(Array.isArray(body.data)).toBe(true)
  const pagination = body.pagination as JsonObject
  expect(Object.keys(pagination).sort()).toEqual(['page', 'pageSize', 'total', 'totalPages'])
  expect(pagination).toEqual(expected)
  return body.data as Array<JsonObject>
}

function expectHistoryEvent(event: JsonObject) {
  expect(Object.keys(event).sort()).toEqual([
    'actorId', 'after', 'before', 'occurredAt', 'reason', 'version',
  ])
  expect(typeof event.version).toBe('string')
  expect(typeof event.actorId).toBe('string')
  expect(typeof event.reason).toBe('string')
  expect(typeof event.occurredAt).toBe('string')
  expect(Number.isNaN(Date.parse(String(event.occurredAt)))).toBe(false)
  for (const snapshot of [event.before, event.after]) {
    expect(Object.keys(snapshot as JsonObject).sort()).toEqual([
      'blockStatus', 'creditLimit', 'displayReason', 'policyVersion',
    ])
    expect(typeof (snapshot as JsonObject).policyVersion).toBe('string')
  }
}

function expectSummaryFailClosed(result: RouteResult) {
  expectRefusal(result, 409, 'CREDIT_LIMIT_EXCEEDED')
  expect(Object.keys(result.body ?? {}).sort()).toEqual(['code', 'error', 'issue'])
  for (const privateFact of [
    'Policy Buyer', 'POL-80', 'HIDDEN-A2-ONLY', '80.000', '5.000', 'SAR', 'KWD',
  ]) {
    expect(result.text).not.toContain(privateFact)
  }
}

it('AC-09a: enforces auth, company screen, fresh manageCustomerCredit, revocation before replay and tenant isolation', async () => {
  const f = await policyFixture()
  try {
    resetObservers()
    const validBody = { expectedVersion: '0', reason: 'Private auth reason-alpha', creditLimit: '90.000' }
    const before = await f.effects()

    // Unauthenticated request is refused before body/key processing.
    ;(authWithCompany as jest.Mock).mockResolvedValueOnce(null)
    const unauth = await rawPatch(f.policyCustomerId, validBody, crypto.randomUUID())
    expect(unauth.status).toBe(401)
    expect(unauth.res.headers.get('Cache-Control')).toBe('private, no-store')
    ;(authWithCompany as jest.Mock).mockResolvedValueOnce(null)
    const unauthHistory = await historyOf(f, f.policyCustomerId)
    expect(unauthHistory.status).toBe(401)
    ;(authWithCompany as jest.Mock).mockResolvedValueOnce(null)
    const unauthSummary = await summaryOf(f, f.policyCustomerId)
    expect(unauthSummary.status).toBe(401)
    await assertDormant(f)

    // Cashier (manageCustomers, no fresh manageCustomerCredit) gets 403 before lookup/validation/replay.
    login(f.policyCashier, f.tenantId, 'cashier')
    const cashierPatch = await runPatch(f, f.policyCustomerId, validBody, crypto.randomUUID())
    expectRefusal(cashierPatch, 403, 'CUSTOMER_CREDIT_FORBIDDEN')
    const cashierMissingKeyGarbageBody = await runPatch(
      f, crypto.randomUUID(), { expectedVersion: 'bad', reason: '' }, null,
    )
    expectRefusal(cashierMissingKeyGarbageBody, 403, 'CUSTOMER_CREDIT_FORBIDDEN')
    expectRefusal(await runPatch(f, crypto.randomUUID(), validBody, 'not-a-uuid'), 403, 'CUSTOMER_CREDIT_FORBIDDEN')
    expectRefusal(await runPatch(f, 'not-a-uuid', validBody, crypto.randomUUID()), 403, 'CUSTOMER_CREDIT_FORBIDDEN')
    expectRefusal(await historyOf(f, f.policyCustomerId), 403, 'CUSTOMER_CREDIT_FORBIDDEN')
    expectRefusal(await historyOf(f, 'not-a-uuid'), 403, 'CUSTOMER_CREDIT_FORBIDDEN')
    expect(await f.effects()).toEqual(before)

    // Grant a policy event, then have the cashier attempt to replay its key: still 403 before retry lookup.
    login(f.policyManager, f.tenantId, 'manager')
    const grantKey = crypto.randomUUID()
    const grant = await runPatch(f, f.policyCustomerId, validBody, grantKey)
    expect(grant.status).toBe(200)
    const afterGrant = await f.effects()
    login(f.policyCashier, f.tenantId, 'cashier')
    const cashierReplay = await runPatch(f, f.policyCustomerId, validBody, grantKey)
    expectRefusal(cashierReplay, 403, 'CUSTOMER_CREDIT_FORBIDDEN')
    expect(await f.effects()).toEqual(afterGrant)

    // Revoked manager (company-side custom-role deny) is refused for every policy operation.
    login(f.revokedManager, f.tenantId, 'manager')
    for (const payload of [
      { expectedVersion: '1', reason: 'revoked set', creditLimit: '12.000' },
      { expectedVersion: '1', reason: 'revoked clear', creditLimit: null },
      { expectedVersion: '1', reason: 'revoked block', blockStatus: 'full', displayReason: 'payment_review' },
      { expectedVersion: '1', reason: 'revoked unblock', blockStatus: 'active', displayReason: null },
    ]) {
      expectRefusal(await runPatch(f, f.policyCustomerId, payload, crypto.randomUUID()), 403, 'CUSTOMER_CREDIT_FORBIDDEN')
    }
    expectRefusal(await runPatch(f, f.policyCustomerId, validBody, grantKey), 403, 'CUSTOMER_CREDIT_FORBIDDEN')
    expectRefusal(await historyOf(f, f.policyCustomerId), 403, 'CUSTOMER_CREDIT_FORBIDDEN')
    expect(await f.effects()).toEqual(afterGrant)

    // Fresh-read fail-closed: revoke manager permission between grant and replay -> 403 before replay lookup.
    login(f.policyManager, f.tenantId, 'manager')
    const revokeKey = crypto.randomUUID()
    const revokeBody = { expectedVersion: '1', reason: 'Private grant before revoke', creditLimit: '85.000' }
    const granted = await runPatch(f, f.policyCustomerId, revokeBody, revokeKey)
    expect(granted.status).toBe(200)
    const afterSecondGrant = await f.effects()
    await f.pg.query(
      `insert into role_permission_overrides(tenant_id,role,permission_key,is_granted,updated_by)
       values($1,'manager','manageCustomerCredit',false,$2)`,
      [f.tenantId, f.policyManager],
    )
    const revokedReplay = await runPatch(f, f.policyCustomerId, revokeBody, revokeKey)
    expectRefusal(revokedReplay, 403, 'CUSTOMER_CREDIT_FORBIDDEN')
    expect(await f.effects()).toEqual(afterSecondGrant)
    await f.pg.query(
      `delete from role_permission_overrides
       where tenant_id=$1 and role='manager' and permission_key='manageCustomerCredit'`,
      [f.tenantId],
    )

    // Scoped manager (has manageCustomerCredit by role) is refused by the company screen on PATCH/history.
    login(f.waiter, f.tenantId, 'manager')
    const scopedPatch = await runPatch(f, f.policyCustomerId, validBody, crypto.randomUUID())
    expect(scopedPatch.status).toBe(403)
    expect(scopedPatch.body).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })
    const scopedMalformedPatch = await runPatch(f, 'not-a-uuid', validBody, crypto.randomUUID())
    expect(scopedMalformedPatch.status).toBe(403)
    expect(scopedMalformedPatch.body).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })
    const scopedHistory = await historyOf(f, f.policyCustomerId)
    expect(scopedHistory.status).toBe(403)
    expect(scopedHistory.body).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })
    const scopedMalformedHistory = await historyOf(f, 'not-a-uuid')
    expect(scopedMalformedHistory.status).toBe(403)
    expect(scopedMalformedHistory.body).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })
    expect(await f.effects()).toEqual(afterSecondGrant)

    // With permission and scope, a malformed id is refused as invalid path parameters (still no-store).
    login(f.policyManager, f.tenantId, 'manager')
    const malformedPatch = await runPatch(f, 'not-a-uuid', validBody, crypto.randomUUID())
    expect(malformedPatch.status).toBe(400)
    expect(malformedPatch.body?.issue).toMatchObject({ code: 'INVALID_PATH_PARAMETERS' })
    const malformedHistory = await historyOf(f, 'not-a-uuid')
    expect(malformedHistory.status).toBe(400)
    expect(malformedHistory.body?.issue).toMatchObject({ code: 'INVALID_PATH_PARAMETERS' })
    expect(await f.effects()).toEqual(afterSecondGrant)

    // Foreign tenant actor cannot see or mutate tenant A's customer on PATCH/history/summary.
    login(f.foreignActor, f.tenantBId, 'manager')
    expectRefusal(await runPatch(f, f.policyCustomerId, validBody, crypto.randomUUID()), 404, 'CUSTOMER_REFERENCE_NOT_FOUND')
    expectRefusal(await historyOf(f, f.policyCustomerId), 404, 'CUSTOMER_REFERENCE_NOT_FOUND')
    expectRefusal(await summaryOf(f, f.policyCustomerId), 404, 'CUSTOMER_REFERENCE_NOT_FOUND')
    expect(await f.effects()).toEqual(afterSecondGrant)
  } finally {
    await f.pg.close()
  }
})

it('AC-09a/§6: enforces mandatory Idempotency-Key, strict PATCH body validation and outcome codes', async () => {
  const f = await policyFixture()
  try {
    login(f.policyManager, f.tenantId, 'manager')
    resetObservers()
    const before = await f.effects()

    for (const key of [null, '', 'not-a-uuid', '00000000-0000-0000-0000-00000000000g', `${crypto.randomUUID()},other`]) {
      const result = await runPatch(
        f, f.policyCustomerId, { expectedVersion: '0', reason: 'ok', creditLimit: '90.000' }, key,
      )
      expectRefusal(result, 400, 'INVALID_CUSTOMER_OPERATION')
    }
    // Key is checked before body validation.
    expectRefusal(
      await runPatch(f, f.policyCustomerId, { expectedVersion: 'bad', reason: '' }, null),
      400, 'INVALID_CUSTOMER_OPERATION',
    )

    // Missing/blank/non-string reason -> CREDIT_REASON_REQUIRED.
    for (const payload of [
      { expectedVersion: '0', creditLimit: '90.000' },
      { expectedVersion: '0', reason: '', creditLimit: '90.000' },
      { expectedVersion: '0', reason: '   ', creditLimit: '90.000' },
      { expectedVersion: '0', reason: 123, creditLimit: '90.000' },
    ]) {
      expectRefusal(await runPatch(f, f.policyCustomerId, payload), 400, 'CREDIT_REASON_REQUIRED')
    }

    const invalidPolicies: unknown[] = [
      { expectedVersion: '0', reason: '😀'.repeat(501), creditLimit: '90.000' },
      { expectedVersion: '0', reason: 'ok', blockStatus: 'full', displayReason: 'invalid_code' },
      { expectedVersion: '0', reason: 'ok', blockStatus: 'paused', displayReason: 'payment_review' },
      { expectedVersion: '0', reason: 'ok', blockStatus: 'active', displayReason: 'payment_review' },
      { expectedVersion: '0', reason: 'ok', blockStatus: 'full', displayReason: null },
      { expectedVersion: '0', reason: 'ok', blockStatus: 'credit_only', displayReason: null },
      { expectedVersion: '0', reason: 'ok', blockStatus: 'full' },
      { expectedVersion: '0', reason: 'ok', displayReason: 'payment_review' },
      { expectedVersion: '0', reason: 'ok', creditLimit: '90.000', blockStatus: 'full', displayReason: 'payment_review' },
      { expectedVersion: '0', reason: 'ok' },
      { expectedVersion: '-1', reason: 'ok', creditLimit: '90.000' },
      { expectedVersion: '01', reason: 'ok', creditLimit: '90.000' },
      { expectedVersion: '9223372036854775807', reason: 'ok', creditLimit: '90.000' },
      { expectedVersion: 0, reason: 'ok', creditLimit: '90.000' },
      { expectedVersion: '0', reason: 'ok', creditLimit: '-1.000' },
      { expectedVersion: '0', reason: 'ok', creditLimit: '100000000000.000' },
      { expectedVersion: '0', reason: 'ok', creditLimit: '1.2345' },
      { expectedVersion: '0', reason: 'ok', creditLimit: '' },
      { expectedVersion: '0', reason: 'ok', blockStatus: 'full', displayReason: '' },
      { expectedVersion: '0', reason: 'ok', creditLimit: '90.000', extra: true },
      // strictBody: an unknown key carrying null must not be stripped before schema parsing.
      { expectedVersion: '0', reason: 'ok', creditLimit: '90.000', extra: null },
      // No-op fresh key (current limit 100.000 / active null).
      { expectedVersion: '0', reason: 'same limit', creditLimit: '100.000' },
      { expectedVersion: '0', reason: 'same status', blockStatus: 'active', displayReason: null },
    ]
    for (const payload of invalidPolicies) {
      expectRefusal(await runPatch(f, f.policyCustomerId, payload), 400, 'INVALID_CUSTOMER_POLICY')
    }
    // Non-object JSON is refused with the stable invalid-policy code, not as a missing reason.
    const nonObject = await runPatch(f, f.policyCustomerId, [], crypto.randomUUID())
    expectRefusal(nonObject, 400, 'INVALID_CUSTOMER_POLICY')
    const nullBody = await runRawPatch(f, f.policyCustomerId, 'null')
    expectRefusal(nullBody, 400, 'INVALID_CUSTOMER_POLICY')

    // Gate order: permission and mandatory key precede JSON media-type and parse checks.
    login(f.policyCashier, f.tenantId, 'cashier')
    expectRefusal(
      await runRawPatch(
        f, f.policyCustomerId,
        JSON.stringify({ expectedVersion: '0', reason: 'ok', creditLimit: '90.000' }),
        { contentType: 'text/plain' },
      ),
      403, 'CUSTOMER_CREDIT_FORBIDDEN',
    )
    expectRefusal(
      await runRawPatch(f, f.policyCustomerId, '{', { contentType: 'application/json' }),
      403, 'CUSTOMER_CREDIT_FORBIDDEN',
    )
    login(f.policyManager, f.tenantId, 'manager')
    expectRefusal(
      await runRawPatch(
        f, f.policyCustomerId,
        JSON.stringify({ expectedVersion: '0', reason: 'ok', creditLimit: '90.000' }),
        { key: null, contentType: 'text/plain' },
      ),
      400, 'INVALID_CUSTOMER_OPERATION',
    )
    // Non-JSON Content-Type (or missing type) is 415 after authorization and key validation.
    for (const contentType of ['text/plain', 'application/x-www-form-urlencoded', 'application/jsonx', null] as const) {
      const typed = await runRawPatch(
        f, f.policyCustomerId,
        JSON.stringify({ expectedVersion: '0', reason: 'ok', creditLimit: '90.000' }),
        { contentType },
      )
      expect(typed.status).toBe(415)
      expect(typed.text).not.toContain('Private')
    }
    // Malformed JSON is 400 INVALID_CUSTOMER_POLICY.
    for (const malformed of ['{', 'not json', '{"expectedVersion":"0","reason":"ok","creditLimit":']) {
      const parsed = await runRawPatch(f, f.policyCustomerId, malformed, { contentType: 'application/json' })
      expectRefusal(parsed, 400, 'INVALID_CUSTOMER_POLICY')
    }

    expect(await f.effects()).toEqual(before)
    expect(await policyEvents(f, f.policyCustomerId)).toEqual([])
  } finally {
    await f.pg.close()
  }
})

it('AC-09b: generic POST, PUT and import reject protected policy fields pre-strip and omission preserves defaults', async () => {
  const f = await policyFixture()
  try {
    login(f.policyManager, f.tenantId, 'manager')
    resetObservers()
    const before = await f.effects()
    const fields = ['creditLimit', 'blockStatus', 'displayReason', 'policyVersion'] as const
    const values: Array<[string, unknown]> = [
      ['null', null], ['zero', 0], ['empty', ''], ['12.000', '12.000'],
    ]
    const assertForbidden = async (res: Response) => {
      expect(res.status).toBe(403)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      expect(await res.json()).toMatchObject({
        code: 'CUSTOMER_CREDIT_FORBIDDEN',
        issue: { code: 'CUSTOMER_CREDIT_FORBIDDEN' },
      })
    }
    const importForm = (csv: string, mapping?: Record<string, string>) => {
      const fd = new FormData()
      fd.set('entity', 'customers')
      fd.set('mode', 'insert')
      fd.set('file', new File([csv], 'customers.csv', { type: 'text/csv' }))
      if (mapping) fd.set('columnMapping', JSON.stringify(mapping))
      return fd
    }
    const sendImport = (fn: typeof importPreview | typeof importExecute, csv: string, mapping?: Record<string, string>) =>
      fn(new NextRequest(`${origin}/api/import/${fn === importPreview ? 'preview' : 'execute'}`, {
        method: 'POST', headers: errorContractHeaders(), body: importForm(csv, mapping),
      }))

    for (const field of fields) {
      for (const [, value] of values) {
        const createRes = await createCustomer(new NextRequest(`${origin}/api/customers`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
          body: JSON.stringify({ name: 'Probe Create', [field]: value }),
        }))
        await assertForbidden(createRes)
        const updateRes = await updateCustomer(
          new NextRequest(`${origin}/api/customers/${f.policyCustomerId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
            body: JSON.stringify({ name: 'Policy Buyer', [field]: value }),
          }),
          { params: Promise.resolve({ id: f.policyCustomerId }) },
        )
        await assertForbidden(updateRes)
      }
      // Snake-case storage equivalents are also refused by presence.
      const snake = field.replace(/([A-Z])/g, '_$1').toLowerCase()
      await assertForbidden(await createCustomer(new NextRequest(`${origin}/api/customers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
        body: JSON.stringify({ name: 'Probe Snake', [snake]: null }),
      })))
      // Direct import headers, including blank cells, refuse the whole import before writing.
      for (const cell of ['', '0.000', '12.000']) {
        const csv = `name,${field}\nAlice,${cell}\n`
        await assertForbidden(await sendImport(importPreview, csv))
        await assertForbidden(await sendImport(importExecute, csv))
      }
      // Mapped import columns refuse too, including a blank cell under a mapped label.
      const labels: Record<string, string> = {
        creditLimit: 'Credit Limit', blockStatus: 'Block Status',
        displayReason: 'Display Reason', policyVersion: 'Policy Version',
      }
      const mappedCsv = `name,blank\nAlice,\n`
      const mapping = { name: 'name', blank: labels[field] }
      await assertForbidden(await sendImport(importPreview, mappedCsv, mapping))
      await assertForbidden(await sendImport(importExecute, mappedCsv, mapping))
    }
    // Combined headers and values are refused as a whole import.
    const combined = 'name,creditLimit,blockStatus,displayReason,policyVersion\nAlice,12.000,full,payment_review,1\n'
    await assertForbidden(await sendImport(importPreview, combined))
    await assertForbidden(await sendImport(importExecute, combined))
    expect(await f.effects()).toEqual(before)
    expect((await f.pg.query<{ count: number }>(
      `select count(*)::int as count from customers where tenant_id=$1 and name='Alice'`,
      [f.tenantId],
    )).rows[0].count).toBe(0)

    // Omission on generic create: active, null limit, version 0.
    const createdRes = await createCustomer(new NextRequest(`${origin}/api/customers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
      body: JSON.stringify({ name: 'Plain Omitted', phone: '99900011' }),
    }))
    expect(createdRes.status).toBe(200)
    const created = await createdRes.json() as JsonObject
    expect(created).toMatchObject({
      creditLimit: null, blockStatus: 'active', displayReason: null, policyVersion: '0',
    })
    const createdRow = await customerRow(f, String(created.id))
    expect(createdRow).toMatchObject({
      credit_limit: null, block_status: 'active', display_reason: null, policy_version: '0',
    })

    // Omission on generic update preserves existing 5.000 limit and non-default policy fields.
    const preserveId = crypto.randomUUID()
    await f.pg.query(
      `insert into customers(tenant_id,id,name,phone,credit_limit,block_status,display_reason,policy_version)
       values($1,$2,'Preserve Five','99900033',5,'credit_only','contact_management',2)`,
      [f.tenantId, preserveId],
    )
    const preserveRes = await updateCustomer(
      new NextRequest(`${origin}/api/customers/${preserveId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
        body: JSON.stringify({ name: 'Preserve Five Renamed', phone: '99900033' }),
      }),
      { params: Promise.resolve({ id: preserveId }) },
    )
    expect(preserveRes.status).toBe(200)
    expect(await customerRow(f, preserveId)).toMatchObject({
      credit_limit: '5.000', block_status: 'credit_only',
      display_reason: 'contact_management', policy_version: '2',
    })
    expect(await policyEvents(f, preserveId)).toEqual([])
  } finally {
    await f.pg.close()
  }
})

it('AC-10a: records immutable versioned transitions, preserves zero on profile edits, refuses no-op and clears explicitly', async () => {
  const f = await policyFixture()
  try {
    await f.pg.query(
      `update customers set credit_limit=5 where tenant_id=$1 and id=$2`,
      [f.tenantId, f.policyCustomerId],
    )
    login(f.policyManager, f.tenantId, 'manager')
    resetObservers()

    const reason1 = 'Private credit review reason-1a'
    const key1 = crypto.randomUUID()
    const first = await runPatch(
      f, f.policyCustomerId,
      { expectedVersion: '0', reason: `  ${reason1}  `, creditLimit: '12.000' },
      key1,
    )
    expect(first.status).toBe(200)
    expect(first.body).toEqual({
      creditLimit: '12.000', blockStatus: 'active', displayReason: null, policyVersion: '1',
    })
    expect(first.text).not.toContain(reason1)
    expectNoSecret(reason1)
    expect(await customerRow(f, f.policyCustomerId)).toMatchObject({
      credit_limit: '12.000', block_status: 'active', display_reason: null, policy_version: '1',
    })
    let events = await policyEvents(f, f.policyCustomerId)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      version: '1',
      actor_id: f.policyManager,
      request_key: key1,
      reason: reason1,
      before: { creditLimit: '5.000', blockStatus: 'active', displayReason: null, policyVersion: '0' },
      after: { creditLimit: '12.000', blockStatus: 'active', displayReason: null, policyVersion: '1' },
      response: { creditLimit: '12.000', blockStatus: 'active', displayReason: null, policyVersion: '1' },
    })
    expect(Date.parse(String(events[0].occurred_at))).not.toBeNaN()

    // Set 0.000: material reduction below exposure 80.000 warns.
    const reason2 = 'Private zero-limit reason-2b'
    const key2 = crypto.randomUUID()
    const second = await runPatch(
      f, f.policyCustomerId,
      { expectedVersion: '1', reason: reason2, creditLimit: '0.000' },
      key2,
    )
    expect(second.status).toBe(200)
    expect(second.body).toEqual({
      creditLimit: '0.000', blockStatus: 'active', displayReason: null, policyVersion: '2',
      warning: 'CREDIT_EXPOSURE_ABOVE_LIMIT',
    })
    expect(second.text).not.toContain(reason2)
    expectNoSecret(reason2)

    // Profile edit omits policy fields and preserves zero, block and version with no new event.
    const profileRes = await updateCustomer(
      new NextRequest(`${origin}/api/customers/${f.policyCustomerId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
        body: JSON.stringify({ name: 'Policy Buyer Renamed' }),
      }),
      { params: Promise.resolve({ id: f.policyCustomerId }) },
    )
    expect(profileRes.status).toBe(200)
    expect(await customerRow(f, f.policyCustomerId)).toMatchObject({
      credit_limit: '0.000', block_status: 'active', display_reason: null, policy_version: '2',
    })
    expect(await policyEvents(f, f.policyCustomerId)).toHaveLength(2)

    // Dedicated PATCH no-op with fresh keys after the profile edit -> 400 INVALID_CUSTOMER_POLICY.
    expectRefusal(
      await runPatch(f, f.policyCustomerId, {
        expectedVersion: '2', reason: 'Private no-op limit', creditLimit: '0.000',
      }, crypto.randomUUID()),
      400, 'INVALID_CUSTOMER_POLICY',
    )
    expectRefusal(
      await runPatch(f, f.policyCustomerId, {
        expectedVersion: '2', reason: 'Private no-op block', blockStatus: 'active', displayReason: null,
      }, crypto.randomUUID()),
      400, 'INVALID_CUSTOMER_POLICY',
    )
    expect(await policyEvents(f, f.policyCustomerId)).toHaveLength(2)

    // Explicit clear preserves null distinction and accepts a 500-code-point reason.
    const reason3 = '😀'.repeat(500)
    const key3 = crypto.randomUUID()
    const third = await runPatch(
      f, f.policyCustomerId,
      { expectedVersion: '2', reason: reason3, creditLimit: null },
      key3,
    )
    expect(third.status).toBe(200)
    expect(third.body).toEqual({
      creditLimit: null, blockStatus: 'active', displayReason: null, policyVersion: '3',
    })
    expect(third.text).not.toContain('😀')
    expect(await customerRow(f, f.policyCustomerId)).toMatchObject({
      credit_limit: null, block_status: 'active', display_reason: null, policy_version: '3',
    })
    events = await policyEvents(f, f.policyCustomerId)
    expect(events.map(event => event.version)).toEqual(['3', '2', '1'])
    expect(events[2]).toMatchObject({
      version: '1',
      before: { creditLimit: '5.000', blockStatus: 'active', displayReason: null, policyVersion: '0' },
      after: { creditLimit: '12.000', blockStatus: 'active', displayReason: null, policyVersion: '1' },
    })
    expect(events[1]).toMatchObject({
      version: '2',
      before: { creditLimit: '12.000', blockStatus: 'active', displayReason: null, policyVersion: '1' },
      after: { creditLimit: '0.000', blockStatus: 'active', displayReason: null, policyVersion: '2' },
      response: {
        creditLimit: '0.000', blockStatus: 'active', displayReason: null, policyVersion: '2',
        warning: 'CREDIT_EXPOSURE_ABOVE_LIMIT',
      },
    })
    expect(events[0]).toMatchObject({
      version: '3',
      actor_id: f.policyManager,
      request_key: key3,
      reason: reason3,
      before: { creditLimit: '0.000', blockStatus: 'active', displayReason: null, policyVersion: '2' },
      after: { creditLimit: null, blockStatus: 'active', displayReason: null, policyVersion: '3' },
      response: { creditLimit: null, blockStatus: 'active', displayReason: null, policyVersion: '3' },
    })
    expect(events.every(event => event.actor_id === f.policyManager)).toBe(true)
    expect(events.every(event => !Number.isNaN(Date.parse(String(event.occurred_at))))).toBe(true)
  } finally {
    await f.pg.close()
  }
})

it('AC-10b: warning is reduction-only, normalized/exact replay keeps original warning after later changes, and conflicts/stale stay bound', async () => {
  const f = await policyFixture()
  try {
    login(f.policyManager, f.tenantId, 'manager')
    resetObservers()

    const cutReason = 'Private cut reason-10b'
    const cutKey = crypto.randomUUID()
    const cut = await runPatch(
      f, f.policyCustomerId,
      { expectedVersion: '0', reason: cutReason, creditLimit: '50.000' },
      cutKey,
    )
    expect(cut.status).toBe(200)
    expect(cut.body).toEqual({
      creditLimit: '50.000', blockStatus: 'active', displayReason: null, policyVersion: '1',
      warning: 'CREDIT_EXPOSURE_ABOVE_LIMIT',
    })
    expect(cut.text).not.toContain(cutReason)

    // Increase while still below exposure 80.000 (50 -> 70): a raise below exposure never warns.
    const belowExposureRaise = await runPatch(
      f, f.policyCustomerId,
      { expectedVersion: '1', reason: 'Private raise reason-10b-1', creditLimit: '70.000' },
      crypto.randomUUID(),
    )
    expect(belowExposureRaise.status).toBe(200)
    expect(belowExposureRaise.body).toEqual({
      creditLimit: '70.000', blockStatus: 'active', displayReason: null, policyVersion: '2',
    })

    // Collect 30.000 against the policy invoice: D 80.000 -> 50.000.
    await f.pg.query(
      `insert into payments(tenant_id,id,branch_id,sale_id,amount,applied_amount,method,reference,received_by)
       values($1,$2,$3,$4,30,30,'cash','POL-COLLECT-30',$5)`,
      [f.tenantId, crypto.randomUUID(), f.branchA1, f.policyInvoiceId, f.policyManager],
    )

    // Raise 70.000 -> 90.000 after collection (no warning; policy changed after original cut).
    const raiseAfterCollection = await runPatch(
      f, f.policyCustomerId,
      { expectedVersion: '2', reason: 'Private raise reason-10b-2', creditLimit: '90.000' },
      crypto.randomUUID(),
    )
    expect(raiseAfterCollection.status).toBe(200)
    expect(raiseAfterCollection.body).toEqual({
      creditLimit: '90.000', blockStatus: 'active', displayReason: null, policyVersion: '3',
    })

    const beforeReplay = await f.effects()

    // Normalization precedes replay comparison: untrimmed reason and un-normalized limit still match event 1.
    const normalizedReplay = await runPatch(
      f, f.policyCustomerId,
      { expectedVersion: '0', reason: `  ${cutReason}  `, creditLimit: '50' },
      cutKey,
    )
    expect(normalizedReplay.status).toBe(200)
    expect(normalizedReplay.body).toEqual(cut.body)
    expect(await f.effects()).toEqual(beforeReplay)

    const exactReplay = await runPatch(
      f, f.policyCustomerId,
      { expectedVersion: '0', reason: cutReason, creditLimit: '50.000' },
      cutKey,
    )
    expect(exactReplay.status).toBe(200)
    expect(exactReplay.body).toEqual(cut.body)
    expect(await f.effects()).toEqual(beforeReplay)

    // A limit-only event cannot be replayed as its unchanged block-only shape under the same key.
    const limitAsBlock = await runPatch(
      f, f.policyCustomerId,
      { expectedVersion: '0', reason: cutReason, blockStatus: 'active', displayReason: null },
      cutKey,
    )
    expectRefusal(limitAsBlock, 409, 'CUSTOMER_REQUEST_CONFLICT')
    expect(limitAsBlock.text).not.toContain(cutReason)
    expect(await f.effects()).toEqual(beforeReplay)

    // Altered payload under the same key conflicts without changing state.
    const altered = await runPatch(
      f, f.policyCustomerId,
      { expectedVersion: '0', reason: cutReason, creditLimit: '51.000' },
      cutKey,
    )
    expectRefusal(altered, 409, 'CUSTOMER_REQUEST_CONFLICT')
    expect(altered.text).not.toContain(cutReason)
    expect(await f.effects()).toEqual(beforeReplay)
    expect(await customerRow(f, f.policyCustomerId)).toMatchObject({
      credit_limit: '90.000', policy_version: '3',
    })

    // Target binding: same actor + same key on a different customer conflicts and never leaks the first result.
    const otherCustomer = await runPatch(
      f, f.archiveCustomerId,
      { expectedVersion: '0', reason: cutReason, creditLimit: '50.000' },
      cutKey,
    )
    expectRefusal(otherCustomer, 409, 'CUSTOMER_REQUEST_CONFLICT')
    expect(otherCustomer.text).not.toContain(cutReason)
    expect(await customerRow(f, f.archiveCustomerId)).toMatchObject({
      credit_limit: null, policy_version: '0',
    })
    expect(await policyEvents(f, f.archiveCustomerId)).toEqual([])
    expect(await f.effects()).toEqual(beforeReplay)

    // Fresh key with stale expectedVersion and a material change -> 409 CUSTOMER_POLICY_STALE.
    const stale = await runPatch(
      f, f.policyCustomerId,
      { expectedVersion: '0', reason: 'Private stale reason-10b', creditLimit: '95.000' },
      crypto.randomUUID(),
    )
    expectRefusal(stale, 409, 'CUSTOMER_POLICY_STALE')
    expect(await customerRow(f, f.policyCustomerId)).toMatchObject({
      credit_limit: '90.000', policy_version: '3',
    })

    // No material change is checked before stale-version: fresh key with old version still returns no-op 400.
    const noopBeforeStale = await runPatch(
      f, f.policyCustomerId,
      { expectedVersion: '0', reason: 'Private no-op reason-10b', creditLimit: '90.000' },
      crypto.randomUUID(),
    )
    expectRefusal(noopBeforeStale, 400, 'INVALID_CUSTOMER_POLICY')
    expect(await f.effects()).toEqual(beforeReplay)
    expectNoSecret(cutReason)
    const events = await policyEvents(f, f.policyCustomerId)
    expect(events.map(event => event.version)).toEqual(['3', '2', '1'])

    // Inverse: a block-only event retried as a limit matching its unchanged value is also a conflict.
    const blockKey = crypto.randomUUID()
    const blockReason = 'Private block reason-10b'
    const blockOnly = await runPatch(
      f, f.archiveCustomerId,
      { expectedVersion: '0', reason: blockReason, blockStatus: 'full', displayReason: 'payment_review' },
      blockKey,
    )
    expect(blockOnly.status).toBe(200)
    expect(blockOnly.body).toEqual({
      creditLimit: null, blockStatus: 'full', displayReason: 'payment_review', policyVersion: '1',
    })
    expect(blockOnly.text).not.toContain(blockReason)
    const afterBlock = await f.effects()
    const blockAsLimit = await runPatch(
      f, f.archiveCustomerId,
      { expectedVersion: '0', reason: blockReason, creditLimit: null },
      blockKey,
    )
    expectRefusal(blockAsLimit, 409, 'CUSTOMER_REQUEST_CONFLICT')
    expect(blockAsLimit.text).not.toContain(blockReason)
    expect(await f.effects()).toEqual(afterBlock)
    expectNoSecret(blockReason)
  } finally {
    await f.pg.close()
  }
})

// The deferred generation check requires the device and its allocations to commit together.
// A currency change or a fresh balance requires a new generation, never a rewrite of history.
async function allocateOffline(f: Fixture, customerId: string, currency: 'KWD' | 'SAR', previousId?: string) {
  const id = crypto.randomUUID()
  const generationId = crypto.randomUUID()
  await f.pg.transaction(async tx => {
    if (previousId) {
      await tx.query(
        `update pos_offline_credit_allocations
         set state='released', released_amount=assigned_amount-consumed_amount,
             reconciled_at=greatest(now(), assigned_at), archived_at=greatest(now(), assigned_at), archived_by=$3
         where tenant_id=$1 and id=$2 and device_id=$4 and customer_id=$5 and state='active'`,
        [f.tenantId, previousId, f.policyManager, f.deviceId, customerId],
      )
    }
    await tx.query(
      `update pos_offline_devices set active_generation_id=$3, active_device_cap=10
       where tenant_id=$1 and id=$2`,
      [f.tenantId, f.deviceId, generationId],
    )
    await tx.query(
      `insert into pos_offline_credit_allocations(id,tenant_id,branch_id,device_id,generation_id,grant_id,
         customer_id,settings_revision,currency,customer_cap,device_cap,assigned_amount,assigned_by)
       values($1,$2,$3,$4,$5,$6,$7,0,$8,10,10,5,$9)`,
      [id, f.tenantId, f.scope.branchId, f.deviceId, generationId, f.grantId, customerId, currency, f.policyManager],
    )
  })
  return id
}

it('PATCH exposure gate: reductions fail closed on incompatible/consumed exposure, blocking/raising stay allowed and legacy limits compare exactly', async () => {
  const f = await policyFixture()
  try {
    login(f.policyManager, f.tenantId, 'manager')
    resetObservers()
    const exposure = () => asActor(db => companyExposure(db, {
      tenantId: f.tenantId, customerId: f.policyCustomerId, currency: 'KWD',
    }))
    const incompatibleId = await allocateOffline(f, f.policyCustomerId, 'SAR')
    expect(await exposure()).toEqual({
      debt: '80.000', offline: '5.000', holds: '0.000', offlineConsumed: false, incompatible: true,
    })

    // Blocking and raising do not query exposure for a reduction and stay allowed under invalid exposure.
    const nonReduction: RouteResult[] = []
    let nonReductionQueries: string[] = []
    const querySpy = jest.spyOn(f.pg, 'query')
    try {
      nonReduction.push(await runPatch(f, f.policyCustomerId, {
        expectedVersion: '0', reason: 'Private block under bad exposure',
        blockStatus: 'full', displayReason: 'payment_review',
      }, crypto.randomUUID()))
      nonReduction.push(await runPatch(f, f.policyCustomerId, {
        expectedVersion: '1', reason: 'Private raise under bad exposure', creditLimit: '120.000',
      }, crypto.randomUUID()))
      nonReduction.push(await runPatch(f, f.policyCustomerId, {
        expectedVersion: '2', reason: 'Private unblock under bad exposure',
        blockStatus: 'active', displayReason: null,
      }, crypto.randomUUID()))
    } finally {
      nonReductionQueries = querySpy.mock.calls.map(call => {
        const first = call[0] as unknown
        return typeof first === 'string' ? first : String((first as { text?: string } | null)?.text ?? '')
      })
      querySpy.mockRestore()
    }
    expect(nonReduction[0].status).toBe(200)
    expect(nonReduction[0].body).toEqual({
      creditLimit: '100.000', blockStatus: 'full', displayReason: 'payment_review', policyVersion: '1',
    })
    expect(nonReduction[1].status).toBe(200)
    expect(nonReduction[1].body).toEqual({
      creditLimit: '120.000', blockStatus: 'full', displayReason: 'payment_review', policyVersion: '2',
    })
    expect(nonReduction[2].status).toBe(200)
    expect(nonReduction[2].body).toEqual({
      creditLimit: '120.000', blockStatus: 'active', displayReason: null, policyVersion: '3',
    })
    expect(nonReductionQueries.filter(text => /pos_offline_credit_allocations/i.test(text))).toEqual([])

    const beforeFiniteReduction = await f.effects()
    const refusedFinite = await runPatch(f, f.policyCustomerId, {
      expectedVersion: '3', reason: 'Private cut under incompatible exposure', creditLimit: '50.000',
    }, crypto.randomUUID())
    expectRefusal(refusedFinite, 409, 'CREDIT_LIMIT_EXCEEDED')
    expect(refusedFinite.text).not.toContain('Private cut under incompatible exposure')
    expect(await f.effects()).toEqual(beforeFiniteReduction)

    // Clearing a finite limit to unlimited is not a reduction: allowed under incompatible exposure.
    let clearQueries: string[] = []
    let cleared: RouteResult | undefined
    const clearSpy = jest.spyOn(f.pg, 'query')
    try {
      cleared = await runPatch(f, f.policyCustomerId, {
        expectedVersion: '3', reason: 'Private clear under bad exposure', creditLimit: null,
      }, crypto.randomUUID())
    } finally {
      clearQueries = clearSpy.mock.calls.map(call => {
        const first = call[0] as unknown
        return typeof first === 'string' ? first : String((first as { text?: string } | null)?.text ?? '')
      })
      clearSpy.mockRestore()
    }
    expect(cleared?.status).toBe(200)
    expect(cleared?.body).toEqual({
      creditLimit: null, blockStatus: 'active', displayReason: null, policyVersion: '4',
    })
    expect(clearQueries.filter(text => /pos_offline_credit_allocations/i.test(text))).toEqual([])
    const afterClear = await f.effects()

    // Unlimited -> finite is a reduction: fails closed under incompatible exposure.
    const refusedFromUnlimited = await runPatch(f, f.policyCustomerId, {
      expectedVersion: '4', reason: 'Private finite from unlimited incompatible', creditLimit: '50.000',
    }, crypto.randomUUID())
    expectRefusal(refusedFromUnlimited, 409, 'CREDIT_LIMIT_EXCEEDED')
    expect(await f.effects()).toEqual(afterClear)

    // Consumed unreconciled offline credit is invalid exposure for reductions too.
    const consumedId = await allocateOffline(f, f.policyCustomerId, 'KWD', incompatibleId)
    await f.pg.query(
      `update pos_offline_credit_allocations set consumed_amount=1 where tenant_id=$1 and id=$2`,
      [f.tenantId, consumedId],
    )
    const beforeConsumed = await f.effects()
    expect(await exposure()).toEqual({
      debt: '80.000', offline: '4.000', holds: '0.000', offlineConsumed: true, incompatible: false,
    })
    const refusedConsumed = await runPatch(f, f.policyCustomerId, {
      expectedVersion: '4', reason: 'Private finite from unlimited consumed', creditLimit: '50.000',
    }, crypto.randomUUID())
    expectRefusal(refusedConsumed, 409, 'CREDIT_LIMIT_EXCEEDED')
    expect(await f.effects()).toEqual(beforeConsumed)

    await allocateOffline(f, f.policyCustomerId, 'KWD', consumedId)
    const validReduction = await runPatch(f, f.policyCustomerId, {
      expectedVersion: '4', reason: 'Private finite from unlimited valid', creditLimit: '50.000',
    }, crypto.randomUUID())
    expect(validReduction.status).toBe(200)
    expect(validReduction.body).toEqual({
      creditLimit: '50.000', blockStatus: 'active', displayReason: null, policyVersion: '5',
      warning: 'CREDIT_EXPOSURE_ABOVE_LIMIT',
    })

    // Legacy limit with a third decimal under SAR (2-decimal currency): exact comparison treats
    // 50.001 -> 50.000 as a real reduction and warns above exposure 80.000 instead of rounding.
    const legacyCustomer = crypto.randomUUID()
    await f.pg.query(
      `insert into customers(tenant_id,id,name,credit_limit) values($1,$2,'Legacy SAR Buyer',50.001)`,
      [f.tenantId, legacyCustomer],
    )
    await f.pg.query(
      `insert into sales(tenant_id,id,branch_id,invoice_no,customer_id,subtotal,total,paid_amount,status)
       values($1,$2,$3,'LEGACY-SAR-80',$4,80,80,0,'pending')`,
      [f.tenantId, crypto.randomUUID(), f.branchA1, legacyCustomer],
    )
    await f.pg.query(`update tenants set currency='SAR' where id=$1`, [f.tenantId])
    try {
      const exactLegacy = await runPatch(f, legacyCustomer, {
        expectedVersion: '0', reason: 'Private legacy exact reduction', creditLimit: '50.000',
      }, crypto.randomUUID())
      expect(exactLegacy.status).toBe(200)
      expect(exactLegacy.body).toEqual({
        creditLimit: '50.000', blockStatus: 'active', displayReason: null, policyVersion: '1',
        warning: 'CREDIT_EXPOSURE_ABOVE_LIMIT',
      })
    } finally {
      await f.pg.query(`update tenants set currency='KWD' where id=$1`, [f.tenantId])
    }
  } finally {
    await f.pg.close()
  }
})

it('AC-10c: audit insert failure rolls back and returns safe 500 CUSTOMER_COMMIT_FAILED, then retries once', async () => {
  const f = await policyFixture()
  try {
    await f.pg.query(
      `update customers set credit_limit=5 where tenant_id=$1 and id=$2`,
      [f.tenantId, f.policyCustomerId],
    )
    login(f.policyManager, f.tenantId, 'manager')
    resetObservers()
    const before = await f.effects()
    await f.pg.exec(`
      create function fail_policy_event() returns trigger language plpgsql as $$
      begin
        raise exception 'injected audit insert failure';
      end $$;
      create trigger fail_policy_event before insert on customer_policy_events
        for each row execute function fail_policy_event();
    `)
    const secret = 'Private reason-10c-must-not-leak'
    const key = crypto.randomUUID()
    const body = { expectedVersion: '0', reason: secret, creditLimit: '12.000' }
    const failed = await runPatch(f, f.policyCustomerId, body, key)
    expect(failed.status).toBe(500)
    expectRefusal(failed, 500, 'CUSTOMER_COMMIT_FAILED')
    expect(failed.text).not.toContain(secret)
    expectNoSecret(secret)
    expect(await f.effects()).toEqual(before)
    expect(await customerRow(f, f.policyCustomerId)).toMatchObject({
      credit_limit: '5.000', policy_version: '0',
    })
    expect(await policyEvents(f, f.policyCustomerId)).toEqual([])

    await f.pg.exec(`
      drop trigger fail_policy_event on customer_policy_events;
      drop function fail_policy_event();
    `)
    const retried = await runPatch(f, f.policyCustomerId, body, key)
    expect(retried.status).toBe(200)
    expect(retried.body).toEqual({
      creditLimit: '12.000', blockStatus: 'active', displayReason: null, policyVersion: '1',
    })
    expect(retried.text).not.toContain(secret)
    expect(await policyEvents(f, f.policyCustomerId)).toHaveLength(1)
    const afterRetry = await f.effects()
    const replay = await runPatch(f, f.policyCustomerId, body, key)
    expect(replay.status).toBe(200)
    expect(replay.body).toEqual(retried.body)
    expect(await f.effects()).toEqual(afterRetry)
    expect(await policyEvents(f, f.policyCustomerId)).toHaveLength(1)
    expect((await policyEvents(f, f.policyCustomerId))[0]).toMatchObject({
      version: '1', actor_id: f.policyManager, reason: secret,
    })
    expectNoSecret(secret)
  } finally {
    await f.pg.close()
  }
})

it('AC-11a: exposure moves 80 -> 50 -> 80 -> 0 through allocation/reversal/settlement, ignores advance/journal rows and enforces the adapter', async () => {
  const f = await policyFixture()
  try {
    login(f.policyManager, f.tenantId, 'manager')
    resetObservers()
    const exposure = () => asActor(db => companyExposure(db, {
      tenantId: f.tenantId, customerId: f.policyCustomerId, currency: 'KWD',
    }))
    expect(await exposure()).toEqual({
      debt: '80.000', offline: '0.000', holds: '0.000', offlineConsumed: false, incompatible: false,
    })
    expect(await asActor(db => creditCapacity(db, {
      tenantId: f.tenantId, customerId: f.policyCustomerId, currency: 'KWD',
      limit: '100.000', increase: '0', mode: 'sale',
    }))).toMatchObject({ posted: '80.000', held: '0.000', reserved: '0.000', remaining: '20.000' })

    const cutReason = 'Private 11a cut reason'
    const cut = await runPatch(
      f, f.policyCustomerId,
      { expectedVersion: '0', reason: cutReason, creditLimit: '50.000' },
      crypto.randomUUID(),
    )
    expect(cut.status).toBe(200)
    expect(cut.body).toEqual({
      creditLimit: '50.000', blockStatus: 'active', displayReason: null, policyVersion: '1',
      warning: 'CREDIT_EXPOSURE_ABOVE_LIMIT',
    })
    expect(cut.text).not.toContain(cutReason)
    expect(await exposure()).toMatchObject({ debt: '80.000' })

    // Allocate 30.000 by voiding the reversal sibling: only the +30.000 payment stays active -> D 50.000.
    await f.pg.query(
      `update payments set voided_at=now(), voided_by=$3, void_reason='allocation'
       where tenant_id=$1 and id=$2`,
      [f.tenantId, f.policyPaymentReversalId, f.policyManager],
    )
    expect(await exposure()).toEqual({
      debt: '50.000', offline: '0.000', holds: '0.000', offlineConsumed: false, incompatible: false,
    })

    // 0.001 new debt above the cut limit through the existing invoice adapter.
    await asActor(async db => {
      await db.execute(sql`select id from customers
        where tenant_id=${f.tenantId} and id=${f.policyCustomerId} for update`)
      await expect(guardReservedInvoice(db, {
        tenantId: f.tenantId, customerId: f.policyCustomerId, currency: 'KWD',
        total: '0.001', paid: '0',
      })).rejects.toThrow('CREDIT_LIMIT_EXCEEDED')
    })
    expect(await exposure()).toMatchObject({ debt: '50.000' })

    // Reverse payment: void the +30.000 row too -> D returns to 80.000.
    await f.pg.query(
      `update payments set voided_at=now(), voided_by=$3, void_reason='reversal'
       where tenant_id=$1 and id=$2`,
      [f.tenantId, f.policyPaymentId, f.policyManager],
    )
    expect(await exposure()).toEqual({
      debt: '80.000', offline: '0.000', holds: '0.000', offlineConsumed: false, incompatible: false,
    })

    // Settle the full 80.000 invoice -> D 0.000 and available 50.000 at the cut limit.
    await f.pg.query(
      `insert into payments(tenant_id,id,branch_id,sale_id,amount,applied_amount,method,reference,received_by)
       values($1,$2,$3,$4,80,80,'cash','POL-SETTLE-80',$5)`,
      [f.tenantId, crypto.randomUUID(), f.branchA1, f.policyInvoiceId, f.policyManager],
    )
    expect(await exposure()).toEqual({
      debt: '0.000', offline: '0.000', holds: '0.000', offlineConsumed: false, incompatible: false,
    })
    expect(await asActor(db => creditCapacity(db, {
      tenantId: f.tenantId, customerId: f.policyCustomerId, currency: 'KWD',
      limit: '50.000', increase: '0', mode: 'sale',
    }))).toMatchObject({ posted: '0.000', held: '0.000', reserved: '0.000', remaining: '50.000' })

    // Full-effects ledger: the unrelated 7.000 advance and standalone AR journal 4.000 stayed out of D.
    expect((await f.pg.query(
      `select paid_amount::text as paid_amount, unallocated_amount::text as unallocated_amount,
         status, party_id from payment_entries where tenant_id=$1 and id=$2`,
      [f.tenantId, f.policyAdvanceId],
    )).rows).toEqual([{
      paid_amount: '7.000', unallocated_amount: '7.000', status: 'submitted', party_id: f.policyCustomerId,
    }])
    expect((await f.pg.query(
      `select total_debit::text as total_debit, total_credit::text as total_credit, status
       from journal_entries where tenant_id=$1 and id=$2`,
      [f.tenantId, f.standaloneJournalId],
    )).rows).toEqual([{ total_debit: '4.000', total_credit: '4.000', status: 'submitted' }])
    expect((await f.pg.query<{ count: number }>(
      `select count(*)::int as count from journal_entry_items
       where tenant_id=$1 and journal_entry_id=$2 and party_id=$3`,
      [f.tenantId, f.standaloneJournalId, f.policyCustomerId],
    )).rows[0].count).toBe(1)
    expect(await exposure()).toEqual({
      debt: '0.000', offline: '0.000', holds: '0.000', offlineConsumed: false, incompatible: false,
    })
    // No hidden side effect on the unrelated accounting ledger from policy operations.
    expect((await f.pg.query<{ count: number }>(
      `select count(*)::int as count from gl_entries where tenant_id=$1`, [f.tenantId],
    )).rows[0].count).toBe(0)
  } finally {
    await f.pg.close()
  }
})

it('AC-14a: full -> credit_only is audited, repeats/stale are refused, release clears reason, and D2/Q7 stay dormant', async () => {
  const f = await policyFixture()
  try {
    login(f.policyManager, f.tenantId, 'manager')
    resetObservers()

    const fullReason = 'Private full block reason-14a'
    const full = await runPatch(
      f, f.policyCustomerId,
      { expectedVersion: '0', reason: fullReason, blockStatus: 'full', displayReason: 'payment_review' },
      crypto.randomUUID(),
    )
    expect(full.status).toBe(200)
    expect(full.body).toEqual({
      creditLimit: '100.000', blockStatus: 'full', displayReason: 'payment_review', policyVersion: '1',
    })
    expect(full.text).not.toContain(fullReason)

    const coReason = 'Private credit-only reason-14a'
    const creditOnly = await runPatch(
      f, f.policyCustomerId,
      { expectedVersion: '1', reason: coReason, blockStatus: 'credit_only', displayReason: 'contact_management' },
      crypto.randomUUID(),
    )
    expect(creditOnly.status).toBe(200)
    expect(creditOnly.body).toEqual({
      creditLimit: '100.000', blockStatus: 'credit_only',
      displayReason: 'contact_management', policyVersion: '2',
    })

    // Identical repeat with a new key is a fresh no-op -> 400 INVALID_CUSTOMER_POLICY.
    const repeat = await runPatch(
      f, f.policyCustomerId,
      {
        expectedVersion: '2', reason: 'Private repeat reason-14a',
        blockStatus: 'credit_only', displayReason: 'contact_management',
      },
      crypto.randomUUID(),
    )
    expectRefusal(repeat, 400, 'INVALID_CUSTOMER_POLICY')

    // Fresh key with a material change but stale expectedVersion -> 409 CUSTOMER_POLICY_STALE.
    const stale = await runPatch(
      f, f.policyCustomerId,
      { expectedVersion: '0', reason: 'Private stale reason-14a', blockStatus: 'active', displayReason: null },
      crypto.randomUUID(),
    )
    expectRefusal(stale, 409, 'CUSTOMER_POLICY_STALE')

    const releaseReason = 'Private release reason-14a'
    const release = await runPatch(
      f, f.policyCustomerId,
      { expectedVersion: '2', reason: releaseReason, blockStatus: 'active', displayReason: null },
      crypto.randomUUID(),
    )
    expect(release.status).toBe(200)
    expect(release.body).toEqual({
      creditLimit: '100.000', blockStatus: 'active', displayReason: null, policyVersion: '3',
    })
    expect(release.text).not.toContain(releaseReason)
    expect(await customerRow(f, f.policyCustomerId)).toMatchObject({
      block_status: 'active', display_reason: null, policy_version: '3',
    })
    const events = await policyEvents(f, f.policyCustomerId)
    expect(events.map(event => event.version)).toEqual(['3', '2', '1'])
    expect(events.map(event => event.reason)).toEqual([releaseReason, coReason, fullReason])
    expect(events[2].before).toMatchObject({
      creditLimit: '100.000', blockStatus: 'active', displayReason: null, policyVersion: '0',
    })
    expect(events[2].after).toMatchObject({
      creditLimit: '100.000', blockStatus: 'full', displayReason: 'payment_review', policyVersion: '1',
    })
    expect(events[1].before).toMatchObject({
      creditLimit: '100.000', blockStatus: 'full', displayReason: 'payment_review', policyVersion: '1',
    })
    expect(events[1].after).toMatchObject({
      creditLimit: '100.000', blockStatus: 'credit_only',
      displayReason: 'contact_management', policyVersion: '2',
    })
    expect(events[0].before).toMatchObject({
      creditLimit: '100.000', blockStatus: 'credit_only',
      displayReason: 'contact_management', policyVersion: '2',
    })
    expect(events[0].after).toMatchObject({
      creditLimit: '100.000', blockStatus: 'active', displayReason: null, policyVersion: '3',
    })
    for (const text of [full.text, creditOnly.text, release.text]) {
      expect(text).not.toContain('CUSTOMER_BLOCK_REVIEW')
    }
    // runPatch/assertDormant covered every PATCH: zero customer_source_reviews, unchanged policy_cursor,
    // no CUSTOMER_BLOCK_REVIEW, no online review endpoint, 0188 hash unchanged, no Q7 review/alert rows.
    expectNoSecret(fullReason)
    expectNoSecret(coReason)
    expectNoSecret(releaseReason)

    // Capacity-only regression after release. Header note (P2-4): POS block enforcement lands in
    // T019/T092; this passing check is NOT proof that D2 automatic online resume works.
    await asActor(async db => {
      await expect(guardReservedInvoice(db, {
        tenantId: f.tenantId, customerId: f.policyCustomerId, currency: 'KWD',
        total: '5.000', paid: '5.000',
      })).resolves.toBeUndefined()
      expect(await creditCapacity(db, {
        tenantId: f.tenantId, customerId: f.policyCustomerId, currency: 'KWD',
        limit: '100.000', increase: '0', mode: 'sale',
      })).toMatchObject({ posted: '80.000', held: '0.000', reserved: '0.000', remaining: '20.000' })
    })
  } finally {
    await f.pg.close()
  }
})

it('History: company manager reads strict allowlisted events newest-first with pagination; cashiers and foreign actors are refused', async () => {
  const f = await policyFixture()
  try {
    login(f.policyManager, f.tenantId, 'manager')
    resetObservers()
    const reasonA = 'Private history reason-A'
    const reasonB = 'Private history reason-B'
    const reasonC = 'Private history reason-C'
    expect((await runPatch(f, f.policyCustomerId, {
      expectedVersion: '0', reason: reasonA, creditLimit: '90.000',
    }, crypto.randomUUID())).status).toBe(200)
    expect((await runPatch(f, f.policyCustomerId, {
      expectedVersion: '1', reason: reasonB, creditLimit: '85.000',
    }, crypto.randomUUID())).status).toBe(200)
    expect((await runPatch(f, f.policyCustomerId, {
      expectedVersion: '2', reason: reasonC, blockStatus: 'full', displayReason: 'payment_review',
    }, crypto.randomUUID())).status).toBe(200)

    login(f.policyManager, f.tenantId, 'manager')
    // Existing GET /api/customers response shape (src/app/api/customers/route.ts:64-72):
    // exactly { data, pagination: { page, pageSize, total, totalPages } } and no alternate envelope.
    const firstPage = await historyOf(f, f.policyCustomerId, '?page=1&pageSize=1')
    expect(firstPage.status).toBe(200)
    expect(firstPage.text).not.toContain('CUSTOMER_BLOCK_REVIEW')
    const firstEvents = expectHistoryEnvelope(firstPage.body, {
      page: 1, pageSize: 1, total: 3, totalPages: 3,
    })
    expect(firstEvents).toHaveLength(1)
    expectHistoryEvent(firstEvents[0])
    expect(firstEvents[0]).toMatchObject({
      version: '3',
      actorId: f.policyManager,
      reason: reasonC,
      before: { creditLimit: '85.000', blockStatus: 'active', displayReason: null, policyVersion: '2' },
      after: { creditLimit: '85.000', blockStatus: 'full', displayReason: 'payment_review', policyVersion: '3' },
    })
    for (const forbidden of [
      'POL-80', f.policyInvoiceId, f.branchA1, f.branchA2, 'Policy Buyer', 'archiveCandidate', 'Private credit',
    ]) {
      expect(firstPage.text).not.toContain(forbidden)
    }

    const widePage = await historyOf(f, f.policyCustomerId, '?page=1&pageSize=2')
    expect(widePage.status).toBe(200)
    const wideEvents = expectHistoryEnvelope(widePage.body, {
      page: 1, pageSize: 2, total: 3, totalPages: 2,
    })
    expect(wideEvents.map(event => event.version)).toEqual(['3', '2'])
    for (const event of wideEvents) expectHistoryEvent(event)

    const secondPage = await historyOf(f, f.policyCustomerId, '?page=2&pageSize=1')
    expect(secondPage.status).toBe(200)
    const secondEvents = expectHistoryEnvelope(secondPage.body, {
      page: 2, pageSize: 1, total: 3, totalPages: 3,
    })
    expect(secondEvents).toHaveLength(1)
    expectHistoryEvent(secondEvents[0])
    expect(secondEvents[0]).toMatchObject({ version: '2', actorId: f.policyManager, reason: reasonB })
    const thirdPage = await historyOf(f, f.policyCustomerId, '?page=3&pageSize=1')
    expect(thirdPage.status).toBe(200)
    const thirdEvents = expectHistoryEnvelope(thirdPage.body, {
      page: 3, pageSize: 1, total: 3, totalPages: 3,
    })
    expect(thirdEvents).toHaveLength(1)
    expectHistoryEvent(thirdEvents[0])
    expect(thirdEvents[0]).toMatchObject({ version: '1', actorId: f.policyManager, reason: reasonA })

    // paginationSchema requires page >= 1 and pageSize between 1 and 200.
    for (const query of ['?page=0', '?pageSize=0', '?pageSize=201']) {
      const invalid = await historyOf(f, f.policyCustomerId, query)
      expect(invalid.status).toBe(400)
      expect(invalid.text).not.toContain(reasonA)
    }

    // Scope and fresh permission are checked before query pagination or path-id validation.
    login(f.policyCashier, f.tenantId, 'cashier')
    expectRefusal(await historyOf(f, f.policyCustomerId, '?pageSize=201'), 403, 'CUSTOMER_CREDIT_FORBIDDEN')
    expectRefusal(await historyOf(f, 'not-a-uuid'), 403, 'CUSTOMER_CREDIT_FORBIDDEN')
    login(f.revokedManager, f.tenantId, 'manager')
    expectRefusal(await historyOf(f, f.policyCustomerId, '?page=0'), 403, 'CUSTOMER_CREDIT_FORBIDDEN')
    login(f.waiter, f.tenantId, 'manager')
    const scopedBadQuery = await historyOf(f, f.policyCustomerId, '?pageSize=201')
    expect(scopedBadQuery.status).toBe(403)
    expect(scopedBadQuery.body).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })
    const scopedMalformedId = await historyOf(f, 'not-a-uuid')
    expect(scopedMalformedId.status).toBe(403)
    expect(scopedMalformedId.body).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })
    login(f.policyManager, f.tenantId, 'manager')
    const malformedId = await historyOf(f, 'not-a-uuid')
    expect(malformedId.status).toBe(400)
    expect(malformedId.body?.issue).toMatchObject({ code: 'INVALID_PATH_PARAMETERS' })

    // Cashier and revoked manager never see private reasons; scoped manager is refused by company screen.
    login(f.policyCashier, f.tenantId, 'cashier')
    expectRefusal(await historyOf(f, f.policyCustomerId), 403, 'CUSTOMER_CREDIT_FORBIDDEN')
    login(f.revokedManager, f.tenantId, 'manager')
    expectRefusal(await historyOf(f, f.policyCustomerId), 403, 'CUSTOMER_CREDIT_FORBIDDEN')
    login(f.waiter, f.tenantId, 'manager')
    const scoped = await historyOf(f, f.policyCustomerId)
    expect(scoped.status).toBe(403)
    expect(scoped.body).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })
    login(f.foreignActor, f.tenantBId, 'manager')
    expectRefusal(await historyOf(f, f.policyCustomerId), 404, 'CUSTOMER_REFERENCE_NOT_FOUND')
  } finally {
    await f.pg.close()
  }
})

it('Summary: returns exact Q5 projection, scoped cashier access without company screen, unlimited/blocked states and privacy', async () => {
  const f = await policyFixture()
  try {
    login(f.policyManager, f.tenantId, 'manager')
    resetObservers()
    const initial = await summaryOf(f, f.policyCustomerId)
    expect(initial.status).toBe(200)
    expect(initial.body).toEqual({
      status: 'active', creditLimit: '100.000', totalOutstanding: '80.000',
      availableAmount: '20.000', displayReason: null, currency: 'KWD',
    })
    expect(Object.keys(initial.body ?? {}).sort()).toEqual([
      'availableAmount', 'creditLimit', 'currency', 'displayReason', 'status', 'totalOutstanding',
    ])
    expect(initial.text).not.toContain('POL-80')
    expect(initial.text).not.toContain('Policy Buyer')
    expect(initial.text).not.toContain(f.policyInvoiceId)

    // Two-decimal company currencies still serialize summary amounts at scale three.
    for (const currency of ['SAR', 'AED', 'QAR']) {
      await f.pg.query(`update tenants set currency=$2 where id=$1`, [f.tenantId, currency])
      try {
        const twoDecimal = await summaryOf(f, f.policyCustomerId)
        expect(twoDecimal.status).toBe(200)
        expect(twoDecimal.body).toEqual({
          status: 'active', creditLimit: '100.000', totalOutstanding: '80.000',
          availableAmount: '20.000', displayReason: null, currency,
        })
      } finally {
        await f.pg.query(`update tenants set currency='KWD' where id=$1`, [f.tenantId])
      }
    }

    // Other-branch invoice and hold affect only the company aggregate; no branch/invoice detail leaks.
    await f.pg.query(
      `insert into sales(tenant_id,id,branch_id,invoice_no,customer_id,subtotal,total,paid_amount,status)
       values($1,$2,$3,'HIDDEN-A2-ONLY',$4,10,10,0,'pending')`,
      [f.tenantId, crypto.randomUUID(), f.branchA2, f.policyCustomerId],
    )
    await f.pg.query(
      `insert into sales_orders(tenant_id,id,order_no,warehouse_id,customer_id,status,total,credit_held,credit_currency)
       values($1,$2,'SO-HIDDEN',$3,$4,'confirmed',5,5,'KWD')`,
      [f.tenantId, crypto.randomUUID(), f.a2.warehouseId, f.policyCustomerId],
    )
    login(f.scopedCashier, f.tenantId, 'cashier')
    const scopedSummary = await summaryOf(f, f.policyCustomerId)
    expect(scopedSummary.status).toBe(200)
    expect(scopedSummary.body).toEqual({
      status: 'active', creditLimit: '100.000', totalOutstanding: '90.000',
      availableAmount: '5.000', displayReason: null, currency: 'KWD',
    })
    for (const forbidden of [
      'HIDDEN-A2-ONLY', 'SO-HIDDEN', f.branchA2, f.policyInvoiceId, 'Policy Buyer',
      'POL-ADV-7', 'POL-AR-4',
    ]) {
      expect(scopedSummary.text).not.toContain(forbidden)
    }

    // Unlimited active: creditLimit and availableAmount both null.
    const unlimited = await summaryOf(f, f.archiveCustomerId)
    expect(unlimited.status).toBe(200)
    expect(unlimited.body).toEqual({
      status: 'active', creditLimit: null, totalOutstanding: '0.000',
      availableAmount: null, displayReason: null, currency: 'KWD',
    })

    // Actor with neither customer-read nor POS selling authorization: existing-convention 403.
    const noAccess = crypto.randomUUID()
    await f.pg.query(
      `insert into users(tenant_id,id,full_name,email,password_hash,role,access_mode)
       values($1,$2,'No Access',$3,'fixture','technician','company')`,
      [f.tenantId, noAccess, `noaccess-${noAccess.slice(0, 8)}@policy.test`],
    )
    login(noAccess, f.tenantId, 'technician')
    const denied = await summaryOf(f, f.policyCustomerId)
    expect(denied.status).toBe(403)
    expect(denied.body?.error ?? denied.body?.code).toBeTruthy()
    expect(denied.text).not.toContain('Policy Buyer')
    expect(denied.text).not.toContain('HIDDEN-A2-ONLY')

    // credit_only block: zero available even with a finite limit; blocked null limit is also 0.000.
    login(f.policyManager, f.tenantId, 'manager')
    const blockReason = 'Private summary block reason'
    const creditOnly = await runPatch(
      f, f.policyCustomerId,
      { expectedVersion: '0', reason: blockReason, blockStatus: 'credit_only', displayReason: 'contact_management' },
      crypto.randomUUID(),
    )
    expect(creditOnly.status).toBe(200)
    login(f.scopedCashier, f.tenantId, 'cashier')
    const blockedFinite = await summaryOf(f, f.policyCustomerId)
    expect(blockedFinite.status).toBe(200)
    expect(blockedFinite.body).toEqual({
      status: 'credit_only', creditLimit: '100.000', totalOutstanding: '90.000',
      availableAmount: '0.000', displayReason: 'contact_management', currency: 'KWD',
    })
    expect(blockedFinite.text).not.toContain(blockReason)

    login(f.policyManager, f.tenantId, 'manager')
    const fullBlock = await runPatch(
      f, f.archiveCustomerId,
      { expectedVersion: '0', reason: 'Private summary full-null', blockStatus: 'full', displayReason: 'payment_review' },
      crypto.randomUUID(),
    )
    expect(fullBlock.status).toBe(200)
    login(f.scopedCashier, f.tenantId, 'cashier')
    const blockedUnlimited = await summaryOf(f, f.archiveCustomerId)
    expect(blockedUnlimited.status).toBe(200)
    expect(blockedUnlimited.body).toEqual({
      status: 'full', creditLimit: null, totalOutstanding: '0.000',
      availableAmount: '0.000', displayReason: 'payment_review', currency: 'KWD',
    })
  } finally {
    await f.pg.close()
  }
})

it('Summary: pins the tenant customer row FOR SHARE before exposure reads in one transaction', async () => {
  const f = await policyFixture()
  try {
    login(f.policyManager, f.tenantId, 'manager')
    resetObservers()
    const before = await f.effects()
    const querySpy = jest.spyOn(f.pg, 'query')
    let result: RouteResult | undefined
    let queries: Array<{ text: string; values: unknown[] }> = []
    try {
      result = await summaryOf(f, f.policyCustomerId)
    } finally {
      queries = querySpy.mock.calls.map(call => {
        const first = call[0] as unknown
        const text = typeof first === 'string'
          ? first
          : String((first as { text?: string } | null)?.text ?? '')
        const values = Array.isArray(call[1]) ? call[1] as unknown[] : []
        return { text, values }
      })
      querySpy.mockRestore()
    }

    expect(result?.status).toBe(200)
    expect(result?.body).toEqual({
      status: 'active', creditLimit: '100.000', totalOutstanding: '80.000',
      availableAmount: '20.000', displayReason: null, currency: 'KWD',
    })
    expect(await f.effects()).toEqual(before)
    expect(queries.filter(query => /^\s*(?:insert|update|delete)\b/i.test(query.text))).toEqual([])

    const indexed = queries.map((query, index) => ({ ...query, index }))
    const customerLocks = indexed.filter(query =>
      /from\s+"customers"/i.test(query.text) && /\bfor\s+share\b/i.test(query.text),
    )
    expect(customerLocks).toHaveLength(1)
    const [customerLock] = customerLocks
    expect(customerLock.text).toMatch(/"tenant_id"\s*=\s*\$\d+/i)
    expect(customerLock.text).toMatch(/"id"\s*=\s*\$\d+/i)
    expect(customerLock.text).toMatch(/"archived_at"\s+is\s+null/i)
    expect(customerLock.values).toEqual(expect.arrayContaining([f.tenantId, f.policyCustomerId]))

    const offline = indexed.filter(query => /from\s+"pos_offline_credit_allocations"/i.test(query.text))
    const heldOrders = indexed.filter(query => /from\s+"sales_orders"/i.test(query.text))
    const heldWork = indexed.filter(query => /from\s+"work_orders"/i.test(query.text))
    const postedSales = indexed.filter(query => /from\s+"sales"/i.test(query.text))
    expect(offline.length).toBeGreaterThan(0)
    expect(heldOrders.length).toBeGreaterThan(0)
    expect(heldWork.length).toBeGreaterThan(0)
    expect(postedSales.length).toBeGreaterThan(0)
    const exposureQueries = [...offline, ...heldOrders, ...heldWork, ...postedSales]
    expect(exposureQueries.every(query => query.index > customerLock.index)).toBe(true)

    // The PGlite adapter forwards Drizzle's transaction statements to the spy.
    const boundaries = indexed.filter(query =>
      /^\s*(?:begin|start\s+transaction|commit|rollback|end)\b/i.test(query.text),
    )
    const lastExposure = Math.max(...exposureQueries.map(query => query.index))
    const begin = boundaries.filter(query => query.index < customerLock.index).at(-1)
    const finish = boundaries.find(query => query.index > customerLock.index)
    expect(begin?.text).toMatch(/^\s*(?:begin|start\s+transaction)\b/i)
    expect(finish?.text).toMatch(/^\s*commit\b/i)
    expect(finish?.index).toBeGreaterThan(lastExposure)
  } finally {
    await f.pg.close()
  }
})

it('Summary access: fresh actor, membership, live grant, nonempty scope, malformed ids and 503 fail closed', async () => {
  const f = await policyFixture()
  try {
    login(f.policyManager, f.tenantId, 'manager')
    resetObservers()
    const expectSummaryDenied = (result: RouteResult | undefined) => {
      expect(result?.status).toBe(403)
      expect(result?.body?.error ?? result?.body?.code).toBeTruthy()
      expect(result?.text).not.toContain('Policy Buyer')
      expect(result?.text).not.toContain('80.000')
      expect(result?.text).not.toContain('100.000')
    }

    // Valid scoped cashier with a branch grant remains allowed without a company screen.
    login(f.scopedCashier, f.tenantId, 'cashier')
    expect((await summaryOf(f, f.policyCustomerId)).status).toBe(200)

    // Scoped actor with no branch grant is denied before any exposure elevation.
    const scopeless = crypto.randomUUID()
    await f.pg.query(
      `insert into users(tenant_id,id,full_name,email,password_hash,role,access_mode)
       values($1,$2,'Scopeless Cashier',$3,'fixture','cashier','scoped')`,
      [f.tenantId, scopeless, `scopeless-${scopeless.slice(0, 8)}@policy.test`],
    )
    login(scopeless, f.tenantId, 'cashier')
    let noScope: RouteResult | undefined
    let noScopeQueries: string[] = []
    const noScopeSpy = jest.spyOn(f.pg, 'query')
    try {
      noScope = await summaryOf(f, f.policyCustomerId)
    } finally {
      noScopeQueries = noScopeSpy.mock.calls.map(call => {
        const first = call[0] as unknown
        return typeof first === 'string' ? first : String((first as { text?: string } | null)?.text ?? '')
      })
      noScopeSpy.mockRestore()
    }
    expectSummaryDenied(noScope)
    expect(noScopeQueries.filter(text => /pos_offline_credit_allocations/i.test(text))).toEqual([])
    // Malformed id is denied at the access gate, not exposed as a validation 400.
    expectSummaryDenied(await summaryOf(f, 'not-a-uuid'))

    // Session says cashier while the current actor row is a technician with neither permission.
    const staleRole = crypto.randomUUID()
    await f.pg.query(
      `insert into users(tenant_id,id,full_name,email,password_hash,role,access_mode)
       values($1,$2,'Stale Cashier',$3,'fixture','technician','company')`,
      [f.tenantId, staleRole, `stale-${staleRole.slice(0, 8)}@policy.test`],
    )
    login(staleRole, f.tenantId, 'cashier')
    expectSummaryDenied(await summaryOf(f, f.policyCustomerId))

    // Deactivated current actor is denied even with a cashier session role.
    const inactive = crypto.randomUUID()
    await f.pg.query(
      `insert into users(tenant_id,id,full_name,email,password_hash,role,access_mode,is_active)
       values($1,$2,'Inactive Cashier',$3,'fixture','cashier','company',false)`,
      [f.tenantId, inactive, `inactive-${inactive.slice(0, 8)}@policy.test`],
    )
    login(inactive, f.tenantId, 'cashier')
    expectSummaryDenied(await summaryOf(f, f.policyCustomerId))

    // Current membership: active passes; inactive or missing membership fails closed.
    const accountId = crypto.randomUUID()
    await f.pg.query(
      `insert into accounts(id,email,password_hash,full_name)
       values($1,$2,'fixture','Membership Cashier')`,
      [accountId, `member-${accountId.slice(0, 8)}@policy.test`],
    )
    const member = crypto.randomUUID()
    await f.pg.query(
      `insert into users(tenant_id,id,full_name,email,password_hash,role,access_mode,account_id)
       values($1,$2,'Membership Cashier',$3,'fixture','cashier','scoped',$4)`,
      [f.tenantId, member, `member-user-${member.slice(0, 8)}@policy.test`, accountId],
    )
    await f.pg.query(`insert into user_scopes(tenant_id,user_id,branch_id) values($1,$2,$3)`,
      [f.tenantId, member, f.branchA1])
    await f.pg.query(
      `insert into account_tenants(account_id,tenant_id,role,is_active) values($1,$2,'cashier',true)`,
      [accountId, f.tenantId],
    )
    login(member, f.tenantId, 'cashier', { accountId })
    expect((await summaryOf(f, f.policyCustomerId)).status).toBe(200)
    await f.pg.query(
      `update account_tenants set is_active=false where tenant_id=$1 and account_id=$2`,
      [f.tenantId, accountId],
    )
    expectSummaryDenied(await summaryOf(f, f.policyCustomerId))
    login(member, f.tenantId, 'cashier', { accountId: crypto.randomUUID() })
    expectSummaryDenied(await summaryOf(f, f.policyCustomerId))

    // Live grant: fresh custom-role deny of both permissions is refused despite a cashier session.
    const deniedRoleId = crypto.randomUUID()
    await f.pg.query(
      `insert into custom_roles(id,tenant_id,name,slug,base_role,is_active)
       values($1,$2,'No Summary Access',$3,'cashier',true)`,
      [deniedRoleId, f.tenantId, `nosummary-${deniedRoleId.slice(0, 8)}`],
    )
    await f.pg.query(
      `insert into role_permission_overrides(tenant_id,custom_role_id,permission_key,is_granted,updated_by)
       values($1,$2,'manageCustomers',false,$3),($1,$2,'createSales',false,$3)`,
      [f.tenantId, deniedRoleId, f.policyManager],
    )
    const deniedActor = crypto.randomUUID()
    await f.pg.query(
      `insert into users(tenant_id,id,full_name,email,password_hash,role,access_mode,custom_role_id)
       values($1,$2,'Denied Cashier',$3,'fixture','cashier','scoped',$4)`,
      [f.tenantId, deniedActor, `denied-${deniedActor.slice(0, 8)}@policy.test`, deniedRoleId],
    )
    await f.pg.query(`insert into user_scopes(tenant_id,user_id,branch_id) values($1,$2,$3)`,
      [f.tenantId, deniedActor, f.branchA1])
    login(deniedActor, f.tenantId, 'cashier')
    expectSummaryDenied(await summaryOf(f, f.policyCustomerId))

    // OR paths: createSales alone (pos_user) and manageCustomers alone (custom role) are allowed.
    const posUser = crypto.randomUUID()
    await f.pg.query(
      `insert into users(tenant_id,id,full_name,email,password_hash,role,access_mode)
       values($1,$2,'POS Sales User',$3,'fixture','pos_user','company')`,
      [f.tenantId, posUser, `posuser-${posUser.slice(0, 8)}@policy.test`],
    )
    login(posUser, f.tenantId, 'pos_user')
    expect((await summaryOf(f, f.policyCustomerId)).status).toBe(200)

    const managerOnlyRoleId = crypto.randomUUID()
    await f.pg.query(
      `insert into custom_roles(id,tenant_id,name,slug,base_role,is_active)
       values($1,$2,'Customers Only',$3,'technician',true)`,
      [managerOnlyRoleId, f.tenantId, `customers-only-${managerOnlyRoleId.slice(0, 8)}`],
    )
    await f.pg.query(
      `insert into role_permission_overrides(tenant_id,custom_role_id,permission_key,is_granted,updated_by)
       values($1,$2,'manageCustomers',true,$3)`,
      [f.tenantId, managerOnlyRoleId, f.policyManager],
    )
    const managerOnly = crypto.randomUUID()
    await f.pg.query(
      `insert into users(tenant_id,id,full_name,email,password_hash,role,access_mode,custom_role_id)
       values($1,$2,'Customers Only User',$3,'fixture','technician','company',$4)`,
      [f.tenantId, managerOnly, `customersonly-${managerOnly.slice(0, 8)}@policy.test`, managerOnlyRoleId],
    )
    registerPermissionOverrides({
      getPermissionOverride: () => undefined,
      getCustomRolePermission: (_tenantId, customRoleId, permission) =>
        customRoleId === managerOnlyRoleId && permission === 'manageCustomers' ? true : undefined,
      getCustomRoleBaseRole: (_tenantId, customRoleId) =>
        customRoleId === managerOnlyRoleId ? 'technician' : undefined,
      arePermissionOverridesUnknown: () => false,
    })
    try {
      login(managerOnly, f.tenantId, 'technician', { customRoleId: managerOnlyRoleId })
      expect((await summaryOf(f, f.policyCustomerId)).status).toBe(200)
    } finally {
      resetPermissionOverrides()
    }

    // Permissions temporarily unavailable stays 503 fail-closed (never rewritten to 403).
    registerPermissionOverrides({
      getPermissionOverride: () => undefined,
      getCustomRolePermission: () => undefined,
      getCustomRoleBaseRole: () => undefined,
      arePermissionOverridesUnknown: () => true,
    })
    try {
      login(f.scopedCashier, f.tenantId, 'cashier')
      const unavailable = await summaryOf(f, f.policyCustomerId)
      expect(unavailable.status).toBe(503)
      expect(unavailable.body).toMatchObject({ error: 'Permissions are temporarily unavailable' })
      expect(unavailable.text).not.toContain('Policy Buyer')
      expect(unavailable.text).not.toContain('80.000')
    } finally {
      resetPermissionOverrides()
    }

    // With valid access, malformed id still refuses 400 INVALID_PATH_PARAMETERS (private, no-store).
    login(f.policyManager, f.tenantId, 'manager')
    const malformedId = await summaryOf(f, 'not-a-uuid')
    expect(malformedId.status).toBe(400)
    expect(malformedId.body?.issue).toMatchObject({ code: 'INVALID_PATH_PARAMETERS' })
  } finally {
    await f.pg.close()
  }
})

it('Legacy account-id session resolves the single active local actor for PATCH, history, summary and archive', async () => {
  const f = await policyFixture()
  try {
    resetObservers()
    const accountId = crypto.randomUUID()
    const localUser = crypto.randomUUID()
    await f.pg.query(
      `insert into accounts(id,email,password_hash,full_name)
       values($1,$2,'fixture','Legacy Account Manager')`,
      [accountId, `legacy-${accountId.slice(0, 8)}@policy.test`],
    )
    await f.pg.query(
      `insert into users(tenant_id,id,full_name,email,password_hash,role,access_mode,account_id)
       values($1,$2,'Legacy Local Manager',$3,'fixture','manager','company',$4)`,
      [f.tenantId, localUser, `legacy-local-${localUser.slice(0, 8)}@policy.test`, accountId],
    )
    await f.pg.query(
      `insert into account_tenants(account_id,tenant_id,role,is_active)
       values($1,$2,'manager',true)`,
      [accountId, f.tenantId],
    )

    // Legacy JWT carries the account id in both user.id and accountId.
    login(accountId, f.tenantId, 'manager', { accountId })
    const reason = 'Private legacy account reason'
    const patched = await runPatch(f, f.policyCustomerId, {
      expectedVersion: '0', reason, creditLimit: '90.000',
    }, crypto.randomUUID())
    expect(patched.status).toBe(200)
    expect(patched.body).toEqual({
      creditLimit: '90.000', blockStatus: 'active', displayReason: null, policyVersion: '1',
    })
    expect(patched.text).not.toContain(reason)
    const events = await policyEvents(f, f.policyCustomerId)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ version: '1', actor_id: localUser, reason })

    const history = await historyOf(f, f.policyCustomerId)
    expect(history.status).toBe(200)
    const historyData = expectHistoryEnvelope(history.body, {
      page: 1, pageSize: 50, total: 1, totalPages: 1,
    })
    expect(historyData).toHaveLength(1)
    expectHistoryEvent(historyData[0])
    expect(historyData[0]).toMatchObject({ version: '1', actorId: localUser, reason })

    const summary = await summaryOf(f, f.policyCustomerId)
    expect(summary.status).toBe(200)
    expect(summary.body).toEqual({
      status: 'active', creditLimit: '90.000', totalOutstanding: '80.000',
      availableAmount: '10.000', displayReason: null, currency: 'KWD',
    })

    // Archive of a customer with retained policy history records the local user FK.
    const legacyArchive = crypto.randomUUID()
    await f.pg.query(
      `insert into customers(tenant_id,id,name) values($1,$2,'Legacy Archive Customer')`,
      [f.tenantId, legacyArchive],
    )
    const archiveReason = 'Private legacy archive reason'
    const archiveEvent = await runPatch(f, legacyArchive, {
      expectedVersion: '0', reason: archiveReason, creditLimit: '15.000',
    }, crypto.randomUUID())
    expect(archiveEvent.status).toBe(200)
    expect(archiveEvent.text).not.toContain(archiveReason)
    expect((await policyEvents(f, legacyArchive))[0]).toMatchObject({
      version: '1', actor_id: localUser, reason: archiveReason,
    })
    const archived = await deleteCustomer(
      new NextRequest(`${origin}/api/customers/${legacyArchive}`, {
        method: 'DELETE', headers: errorContractHeaders(),
      }),
      { params: Promise.resolve({ id: legacyArchive }) },
    )
    expect(archived.status).toBe(200)
    expect(archived.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await archived.json()).toMatchObject({ success: true, archived: true })
    const archivedRow = await customerRow(f, legacyArchive)
    expect(archivedRow.archived_at).not.toBeNull()
    expect(archivedRow.archived_by).toBe(localUser)
    expect((await f.pg.query<{ id: string }>(
      `select id from users where tenant_id=$1 and id=$2`, [f.tenantId, localUser],
    )).rows).toEqual([{ id: localUser }])
    expect(await policyEvents(f, legacyArchive)).toHaveLength(1)

    // Fresh local-id sessions also keep working when the account membership is present.
    login(localUser, f.tenantId, 'manager', { accountId })
    expect((await summaryOf(f, f.policyCustomerId)).status).toBe(200)
  } finally {
    await f.pg.close()
  }
})

it('Legacy account-id sessions fail closed for ambiguous, missing and disabled identities without writes or provisioning', async () => {
  const f = await policyFixture()
  try {
    resetObservers()
    const userCount = async () => (await f.pg.query<{ count: number }>(
      `select count(*)::int as count from users where tenant_id=$1`, [f.tenantId],
    )).rows[0].count
    const expectDeniedWithoutWrites = async (
      result: RouteResult,
      effectsBefore: unknown,
      usersBefore: number,
    ) => {
      expect(result.status).toBe(403)
      expect(result.body?.error ?? result.body?.reason ?? result.body?.code).toBeTruthy()
      expect(result.text).not.toContain('Policy Buyer')
      expect(result.text).not.toContain('80.000')
      expect(await f.effects()).toEqual(effectsBefore)
      expect(await userCount()).toBe(usersBefore)
    }
    const del = (id: string) => deleteCustomer(
      new NextRequest(`${origin}/api/customers/${id}`, {
        method: 'DELETE', headers: errorContractHeaders(),
      }),
      { params: Promise.resolve({ id }) },
    )
    const permissionRefusal = { error: 'Insufficient permissions' }
    const companyScopeRefusal = {
      error: 'This screen is only available to company-wide users.',
      reason: 'COMPANY_SCOPE_REQUIRED',
    }
    const expectDeleteDeniedWithoutWrites = async (
      result: Response,
      effectsBefore: unknown,
      usersBefore: number,
      expectedBody: Record<string, string>,
    ) => {
      expect(result.status).toBe(403)
      expect(result.headers.get('Cache-Control')).toBe('private, no-store')
      expect(await result.json()).toEqual(expectedBody)
      expect(await f.effects()).toEqual(effectsBefore)
      expect(await userCount()).toBe(usersBefore)
    }

    // Ambiguous legacy account: two linked local users (one inactive, one active).
    const ambiguousAccount = crypto.randomUUID()
    await f.pg.query(
      `insert into accounts(id,email,password_hash,full_name)
       values($1,$2,'fixture','Ambiguous Account')`,
      [ambiguousAccount, `ambiguous-${ambiguousAccount.slice(0, 8)}@policy.test`],
    )
    const activeMember = crypto.randomUUID()
    const inactiveMember = crypto.randomUUID()
    await f.pg.query(
      `insert into users(tenant_id,id,full_name,email,password_hash,role,access_mode,is_active,account_id)
       values($1,$2,'Ambiguous Active',$5,'fixture','manager','company',true,$3),
              ($1,$4,'Ambiguous Inactive',$6,'fixture','manager','company',false,$3)`,
      [
        f.tenantId, activeMember, ambiguousAccount, inactiveMember,
        `active-${activeMember.slice(0, 8)}@policy.test`,
        `inactive-${inactiveMember.slice(0, 8)}@policy.test`,
      ],
    )
    await f.pg.query(
      `insert into account_tenants(account_id,tenant_id,role,is_active)
       values($1,$2,'manager',true)`,
      [ambiguousAccount, f.tenantId],
    )
    login(ambiguousAccount, f.tenantId, 'manager', { accountId: ambiguousAccount })
    const ambiguousEffects = await f.effects()
    const ambiguousUsers = await userCount()
    await expectDeniedWithoutWrites(await runPatch(f, f.policyCustomerId, {
      expectedVersion: '0', reason: 'Private ambiguous attempt', creditLimit: '90.000',
    }, crypto.randomUUID()), ambiguousEffects, ambiguousUsers)
    await expectDeniedWithoutWrites(await historyOf(f, f.policyCustomerId), ambiguousEffects, ambiguousUsers)
    await expectDeniedWithoutWrites(await summaryOf(f, f.policyCustomerId), ambiguousEffects, ambiguousUsers)
    // The scope loader picks one linked row without an ORDER BY, so the
    // company-screen refusal or the actor refusal follows that loaded scope.
    const ambiguousSession = await (authWithCompany as jest.Mock)()
    ;(authWithCompany as jest.Mock).mockResolvedValueOnce(ambiguousSession)
    const ambiguousDelete = await del(f.archiveCustomerId)
    const ambiguousScope = scopeOf(ambiguousSession)
    await expectDeleteDeniedWithoutWrites(
      ambiguousDelete,
      ambiguousEffects,
      ambiguousUsers,
      ambiguousScope.mode === 'company' ? permissionRefusal : companyScopeRefusal,
    )
    // With both linked local users active and company-scoped, scope resolution is
    // deterministic and policyActorId must refuse the ambiguous actor.
    await f.pg.query(
      `update users set is_active=true where tenant_id=$1 and id=$2`,
      [f.tenantId, inactiveMember],
    )
    const bothActiveEffects = await f.effects()
    const bothActiveUsers = await userCount()
    await expectDeleteDeniedWithoutWrites(
      await del(f.archiveCustomerId),
      bothActiveEffects,
      bothActiveUsers,
      permissionRefusal,
    )

    // No matching local actor, with an active company-scoped membership.
    const missingAccount = crypto.randomUUID()
    await f.pg.query(
      `insert into accounts(id,email,password_hash,full_name)
       values($1,$2,'fixture','Missing Actor Account')`,
      [missingAccount, `missing-${missingAccount.slice(0, 8)}@policy.test`],
    )
    await f.pg.query(
      `insert into account_tenants(account_id,tenant_id,role,is_owner,is_active)
       values($1,$2,'owner',true,true)`,
      [missingAccount, f.tenantId],
    )
    login(missingAccount, f.tenantId, 'manager', { accountId: missingAccount })
    const missingEffects = await f.effects()
    const missingUsers = await userCount()
    await expectDeniedWithoutWrites(await runPatch(f, f.policyCustomerId, {
      expectedVersion: '0', reason: 'Private missing attempt', creditLimit: '90.000',
    }, crypto.randomUUID()), missingEffects, missingUsers)
    await expectDeniedWithoutWrites(await historyOf(f, f.policyCustomerId), missingEffects, missingUsers)
    await expectDeniedWithoutWrites(await summaryOf(f, f.policyCustomerId), missingEffects, missingUsers)
    await expectDeleteDeniedWithoutWrites(
      await del(f.archiveCustomerId),
      missingEffects,
      missingUsers,
      permissionRefusal,
    )

    // Disabled local-id session must not switch to another active user under the same account.
    const disabledAccount = crypto.randomUUID()
    await f.pg.query(
      `insert into accounts(id,email,password_hash,full_name)
       values($1,$2,'fixture','Disabled Identity Account')`,
      [disabledAccount, `disabled-acc-${disabledAccount.slice(0, 8)}@policy.test`],
    )
    const disabledLocal = crypto.randomUUID()
    const otherActive = crypto.randomUUID()
    await f.pg.query(
      `insert into users(tenant_id,id,full_name,email,password_hash,role,access_mode,is_active,account_id)
       values($1,$2,'Disabled Local',$5,'fixture','manager','company',false,$3),
              ($1,$4,'Other Active',$6,'fixture','manager','company',true,$3)`,
      [
        f.tenantId, disabledLocal, disabledAccount, otherActive,
        `disabled-local-${disabledLocal.slice(0, 8)}@policy.test`,
        `other-active-${otherActive.slice(0, 8)}@policy.test`,
      ],
    )
    await f.pg.query(
      `insert into account_tenants(account_id,tenant_id,role,is_active)
       values($1,$2,'manager',true)`,
      [disabledAccount, f.tenantId],
    )
    login(disabledLocal, f.tenantId, 'manager', { accountId: disabledAccount })
    const disabledEffects = await f.effects()
    const disabledUsers = await userCount()
    await expectDeniedWithoutWrites(await runPatch(f, f.policyCustomerId, {
      expectedVersion: '0', reason: 'Private disabled attempt', creditLimit: '90.000',
    }, crypto.randomUUID()), disabledEffects, disabledUsers)
    await expectDeniedWithoutWrites(await historyOf(f, f.policyCustomerId), disabledEffects, disabledUsers)
    await expectDeniedWithoutWrites(await summaryOf(f, f.policyCustomerId), disabledEffects, disabledUsers)
    await expectDeleteDeniedWithoutWrites(
      await del(f.archiveCustomerId),
      disabledEffects,
      disabledUsers,
      companyScopeRefusal,
    )
  } finally {
    await f.pg.close()
  }
})

it('AC-09c guards: DELETE rejects revoked manageCustomers for a local session without accountId even with a stale role', async () => {
  const f = await policyFixture()
  try {
    resetObservers()
    // Only the database sees the demotion. The cached manager role still allows DELETE.
    login(f.policyManager, f.tenantId, 'manager')
    await f.pg.query(
      `update users set role='technician' where tenant_id=$1 and id=$2`,
      [f.tenantId, f.policyManager],
    )
    const before = await f.effects()
    const res = await deleteCustomer(
      new NextRequest(`${origin}/api/customers/${f.archiveCustomerId}`, {
        method: 'DELETE', headers: errorContractHeaders(),
      }),
      { params: Promise.resolve({ id: f.archiveCustomerId }) },
    )
    expect(res.status).toBe(403)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await res.json()).toEqual({ error: 'Insufficient permissions' })
    expect(await f.effects()).toEqual(before)
    expect((await customerRow(f, f.archiveCustomerId)).archived_at).toBeNull()
  } finally {
    await f.pg.close()
  }
})

it('Diagnostics: companyExposure keeps consumed/incompatible flags and summary fails closed; creditCapacity behavior is unchanged', async () => {
  const f = await policyFixture()
  try {
    login(f.policyManager, f.tenantId, 'manager')
    resetObservers()
    const exposure = () => asActor(db => companyExposure(db, {
      tenantId: f.tenantId, customerId: f.policyCustomerId, currency: 'KWD',
    }))
    expect(await exposure()).toEqual({
      debt: '80.000', offline: '0.000', holds: '0.000', offlineConsumed: false, incompatible: false,
    })

    const allocationId = await allocateOffline(f, f.policyCustomerId, 'KWD')
    expect(await exposure()).toEqual({
      debt: '80.000', offline: '5.000', holds: '0.000', offlineConsumed: false, incompatible: false,
    })
    const validSummary = await summaryOf(f, f.policyCustomerId)
    expect(validSummary.status).toBe(200)
    expect(validSummary.body).toEqual({
      status: 'active', creditLimit: '100.000', totalOutstanding: '80.000',
      availableAmount: '15.000', displayReason: null, currency: 'KWD',
    })

    // Unreconciled allocation with consumed > 0 keeps the diagnostic and fails the summary closed.
    await f.pg.query(
      `update pos_offline_credit_allocations set consumed_amount=1 where tenant_id=$1 and id=$2`,
      [f.tenantId, allocationId],
    )
    expect(await exposure()).toEqual({
      debt: '80.000', offline: '4.000', holds: '0.000', offlineConsumed: true, incompatible: false,
    })
    expectSummaryFailClosed(await summaryOf(f, f.policyCustomerId))
    expect(await asActor(db => creditCapacity(db, {
      tenantId: f.tenantId, customerId: f.policyCustomerId, currency: 'KWD',
      limit: '100.000', increase: '1.000', mode: 'allocation',
    }))).toBeNull()

    // Incompatible currency on the allocation keeps the diagnostic and fails the summary closed.
    await allocateOffline(f, f.policyCustomerId, 'SAR', allocationId)
    expect(await exposure()).toEqual({
      debt: '80.000', offline: '5.000', holds: '0.000', offlineConsumed: false, incompatible: true,
    })
    expectSummaryFailClosed(await summaryOf(f, f.policyCustomerId))
    expect(await asActor(db => creditCapacity(db, {
      tenantId: f.tenantId, customerId: f.policyCustomerId, currency: 'KWD',
      limit: '100.000', increase: '0', mode: 'sale',
    }))).toBeNull()
  } finally {
    await f.pg.close()
  }
})

it('AC-09c guards: DELETE refuses blocked customers at zero debt and open/held commitments with correct precedence', async () => {
  const f = await policyFixture()
  try {
    login(f.policyManager, f.tenantId, 'manager')
    resetObservers()
    const del = (id: string) => deleteCustomer(
      new NextRequest(`${origin}/api/customers/${id}`, {
        method: 'DELETE', headers: errorContractHeaders(),
      }),
      { params: Promise.resolve({ id }) },
    )
    const expectDeleteRefusal = async (id: string, code: string) => {
      const before = await f.effects()
      const res = await del(id)
      expect(res.status).toBe(409)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      expect(await res.json()).toMatchObject({ code, issue: { code } })
      expect(await f.effects()).toEqual(before)
    }

    // DELETE validation and permission refusals are private no-store too.
    const malformedDelete = await deleteCustomer(
      new NextRequest(`${origin}/api/customers/not-a-uuid`, {
        method: 'DELETE', headers: errorContractHeaders(),
      }),
      { params: Promise.resolve({ id: 'not-a-uuid' }) },
    )
    expect(malformedDelete.status).toBe(400)
    expect(malformedDelete.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await malformedDelete.json()).toMatchObject({ issue: { code: 'INVALID_PATH_PARAMETERS' } })

    // A scoped manager reaches the company-screen refusal before malformed-id validation.
    login(f.waiter, f.tenantId, 'manager')
    const scopedMalformedDelete = await deleteCustomer(
      new NextRequest(`${origin}/api/customers/not-a-uuid`, {
        method: 'DELETE', headers: errorContractHeaders(),
      }),
      { params: Promise.resolve({ id: 'not-a-uuid' }) },
    )
    expect(scopedMalformedDelete.status).toBe(403)
    expect(scopedMalformedDelete.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await scopedMalformedDelete.json()).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })
    login(f.policyManager, f.tenantId, 'manager')

    const noManageUser = crypto.randomUUID()
    await f.pg.query(
      `insert into users(tenant_id,id,full_name,email,password_hash,role,access_mode)
       values($1,$2,'No Manage Customers',$3,'fixture','technician','company')`,
      [f.tenantId, noManageUser, `nomanage-${noManageUser.slice(0, 8)}@policy.test`],
    )
    login(noManageUser, f.tenantId, 'technician')
    const forbiddenDelete = await del(f.archiveCustomerId)
    expect(forbiddenDelete.status).toBe(403)
    expect(forbiddenDelete.headers.get('Cache-Control')).toBe('private, no-store')
    login(f.policyManager, f.tenantId, 'manager')

    // Physical delete of a dependency-free, history-free customer is private no-store too.
    const cleanCustomer = crypto.randomUUID()
    await f.pg.query(`insert into customers(tenant_id,id,name) values($1,$2,'Clean Delete Customer')`,
      [f.tenantId, cleanCustomer])
    const cleanDelete = await del(cleanCustomer)
    expect(cleanDelete.status).toBe(200)
    expect(cleanDelete.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await cleanDelete.json()).toMatchObject({ success: true })

    // A closed order can retain an operation without any tag, policy event or offline credit.
    const pastBuyer = crypto.randomUUID()
    const pastOrder = crypto.randomUUID()
    await f.pg.query(`insert into customers(tenant_id,id,name) values($1,$2,'Past Buyer')`,
      [f.tenantId, pastBuyer])
    await f.pg.query(
      `insert into sales_orders(tenant_id,id,order_no,warehouse_id,customer_id,status)
       values($1,$2,'CLOSED-OP',$3,$4,'cancelled')`,
      [f.tenantId, pastOrder, f.a1.warehouseId, pastBuyer],
    )
    await f.pg.query(
      `insert into customer_order_operations
       (tenant_id,branch_id,actor_id,request_key,kind,source_id,customer_id,revision,binding,result)
       values($1,$2,$3,gen_random_uuid(),'sales-orders',$4,$5,1,
         '{"operation":"cancel","expectedRevision":"0","fingerprint":"one"}',
         '{"revision":"1","status":200,"body":{},"intervals":[],"before":"0.000","after":"0.000","currency":"KWD","deferred":"0.000","stock":[]}')`,
      [f.tenantId, f.a1.branchId, f.policyManager, pastOrder, pastBuyer],
    )
    const archivedBuyer = await del(pastBuyer)
    expect(archivedBuyer.status).toBe(200)
    expect(await archivedBuyer.json()).toMatchObject({ success: true, archived: true })
    expect((await customerRow(f, pastBuyer)).archived_at).not.toBeNull()
    expect((await f.pg.query(
      'select source_id from customer_order_operations where tenant_id=$1 and customer_id=$2',
      [f.tenantId, pastBuyer],
    )).rows).toEqual([{ source_id: pastOrder }])

    // Blocked at zero debt: denied before dependency/tag changes.
    const blockReason = 'Private delete block reason'
    expect((await runPatch(f, f.archiveCustomerId, {
      expectedVersion: '0', reason: blockReason, blockStatus: 'full', displayReason: 'payment_review',
    }, crypto.randomUUID())).status).toBe(200)
    await expectDeleteRefusal(f.archiveCustomerId, 'CUSTOMER_POLICY_ACTIVE')
    expect(await tagLinkCount(f, f.archiveCustomerId)).toBe(1)
    expect((await customerRow(f, f.archiveCustomerId)).archived_at).toBeNull()

    // credit_only block is also CUSTOMER_POLICY_ACTIVE at zero debt; blocked wins over an open order.
    expect((await runPatch(f, f.archiveCustomerId, {
      expectedVersion: '1', reason: 'Private delete credit-only',
      blockStatus: 'credit_only', displayReason: 'contact_management',
    }, crypto.randomUUID())).status).toBe(200)
    await f.pg.query(
      `insert into sales_orders(tenant_id,id,order_no,warehouse_id,customer_id,status,total,credit_held,credit_currency)
       values($1,$2,'BLOCKED-OPEN',$3,$4,'confirmed',5,5,'KWD')`,
      [f.tenantId, crypto.randomUUID(), f.a2.warehouseId, f.archiveCustomerId],
    )
    await expectDeleteRefusal(f.archiveCustomerId, 'CUSTOMER_POLICY_ACTIVE')

    // Open-state commitment with zero held amount on an active customer -> CUSTOMER_OPEN_ORDER.
    const openCustomer = crypto.randomUUID()
    const openOrderId = crypto.randomUUID()
    await f.pg.query(`insert into customers(tenant_id,id,name) values($1,$2,'Open State Customer')`,
      [f.tenantId, openCustomer])
    await f.pg.query(
      `insert into sales_orders(tenant_id,id,order_no,warehouse_id,customer_id,status)
       values($1,$2,'OPEN-STATE',$3,$4,'confirmed')`,
      [f.tenantId, openOrderId, f.a1.warehouseId, openCustomer],
    )
    await expectDeleteRefusal(openCustomer, 'CUSTOMER_OPEN_ORDER')
    expect((await customerRow(f, openCustomer)).archived_at).toBeNull()

    // Held commitment on an in-progress work order -> CUSTOMER_OPEN_ORDER.
    const heldCustomer = crypto.randomUUID()
    const workOrderId = crypto.randomUUID()
    await f.pg.query(`insert into customers(tenant_id,id,name) values($1,$2,'Held Commitment Customer')`,
      [f.tenantId, heldCustomer])
    await f.pg.query(
      `insert into work_orders(tenant_id,id,order_no,branch_id,warehouse_id,customer_id,status,total,credit_held,credit_currency)
       values($1,$2,'HELD-WO',$3,$4,$5,'in_progress',5,5,'KWD')`,
      [f.tenantId, workOrderId, f.branchA1, f.a1.warehouseId, heldCustomer],
    )
    await expectDeleteRefusal(heldCustomer, 'CUSTOMER_OPEN_ORDER')
    expect((await customerRow(f, heldCustomer)).archived_at).toBeNull()

    // Generic dependency 400 is private no-store.
    const dependencyCustomer = crypto.randomUUID()
    await f.pg.query(`insert into customers(tenant_id,id,name) values($1,$2,'Vehicle Dependency Customer')`,
      [f.tenantId, dependencyCustomer])
    await f.pg.query(`insert into vehicles(tenant_id,customer_id,make,model) values($1,$2,'Test','Buyer')`,
      [f.tenantId, dependencyCustomer])
    const dependencyRes = await del(dependencyCustomer)
    expect(dependencyRes.status).toBe(400)
    expect(dependencyRes.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await dependencyRes.json()).toMatchObject({
      issue: { code: 'CUSTOMER_HAS_DEPENDENCIES' },
    })

    // Existing POS-default and restaurant refusals keep precedence and are private no-store.
    const retainedCustomer = crypto.randomUUID()
    await f.pg.query(`insert into customers(tenant_id,id,name) values($1,$2,'Retained Conflict Customer')`,
      [f.tenantId, retainedCustomer])
    await f.pg.query(`insert into customer_tag_links(tenant_id,customer_id,tag_id) values($1,$2,$3)`,
      [f.tenantId, retainedCustomer, f.policyTagId])
    const profileSql = 'update pos_profiles set default_customer_id=$3 where tenant_id=$1 and id=$2'
    await f.pg.query(profileSql, [f.tenantId, f.openings[2].posProfileId, retainedCustomer])
    const posDefaultRes = await del(retainedCustomer)
    expect(posDefaultRes.status).toBe(409)
    expect(posDefaultRes.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await posDefaultRes.json()).toMatchObject({
      code: 'CUSTOMER_POS_DEFAULT', issue: { code: 'CUSTOMER_POS_DEFAULT' },
    })
    const posDefaultOpenId = crypto.randomUUID()
    await f.pg.query(
      `insert into sales_orders(tenant_id,id,order_no,warehouse_id,customer_id,status)
       values($1,$2,'POS-DEFAULT-OPEN',$3,$4,'confirmed')`,
      [f.tenantId, posDefaultOpenId, f.a1.warehouseId, retainedCustomer],
    )
    await expectDeleteRefusal(retainedCustomer, 'CUSTOMER_POS_DEFAULT')
    await f.pg.query(profileSql, [f.tenantId, f.openings[2].posProfileId, null])
    // Remove the open sales order so it cannot mask the restaurant-order refusal.
    await f.pg.query('delete from sales_orders where tenant_id=$1 and id=$2',
      [f.tenantId, posDefaultOpenId])
    await f.pg.query(
      'update restaurant_orders set customer_id=$3,status=$4 where tenant_id=$1 and id=$2',
      [f.tenantId, f.a2.order.id, retainedCustomer, 'open'],
    )
    const restaurantRes = await del(retainedCustomer)
    expect(restaurantRes.status).toBe(409)
    expect(restaurantRes.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await restaurantRes.json()).toMatchObject({
      code: 'CUSTOMER_OPEN_ORDER', issue: { code: 'CUSTOMER_OPEN_ORDER' },
    })
    await f.pg.query('update restaurant_orders set customer_id=null where tenant_id=$1 and id=$2',
      [f.tenantId, f.a2.order.id])

    // Active offline allocation exposure also blocks DELETE with CUSTOMER_OPEN_ORDER.
    const allocatedCustomer = crypto.randomUUID()
    await f.pg.query(`insert into customers(tenant_id,id,name) values($1,$2,'Offline Exposure Customer')`,
      [f.tenantId, allocatedCustomer])
    await allocateOffline(f, allocatedCustomer, 'KWD')
    await expectDeleteRefusal(allocatedCustomer, 'CUSTOMER_OPEN_ORDER')
    expect((await customerRow(f, allocatedCustomer)).archived_at).toBeNull()
  } finally {
    await f.pg.close()
  }
})

it('AC-09c guards: fresh customers without retained evidence refuse POS defaults and restaurant orders with structured 409s', async () => {
  const f = await policyFixture()
  try {
    login(f.policyManager, f.tenantId, 'manager')
    resetObservers()
    const del = (id: string) => deleteCustomer(
      new NextRequest(`${origin}/api/customers/${id}`, {
        method: 'DELETE', headers: errorContractHeaders(),
      }),
      { params: Promise.resolve({ id }) },
    )
    const retainedEvidence = async (id: string) => (await f.pg.query<{
      allocations: number; operations: number; events: number; links: number
    }>(
      `select
         (select count(*)::int from pos_offline_credit_allocations
          where tenant_id=$1 and customer_id=$2) as allocations,
         (select count(*)::int from customer_order_operations
          where tenant_id=$1 and customer_id=$2) as operations,
         (select count(*)::int from customer_policy_events
          where tenant_id=$1 and customer_id=$2) as events,
         (select count(*)::int from customer_tag_links
          where tenant_id=$1 and customer_id=$2) as links`,
      [f.tenantId, id],
    )).rows[0]
    const expectPreservedCustomer = async (id: string) => {
      expect((await f.pg.query<{ id: string }>(
        'select id from customers where tenant_id=$1 and id=$2',
        [f.tenantId, id],
      )).rows).toEqual([{ id }])
      expect((await customerRow(f, id)).archived_at).toBeNull()
    }
    const noRetained = { allocations: 0, operations: 0, events: 0, links: 0 }
    const profileId = f.openings[2].posProfileId
    const profileSql = 'update pos_profiles set default_customer_id=$3 where tenant_id=$1 and id=$2'

    // A fresh customer with only a POS default has no retained evidence.
    const posDefaultOnly = crypto.randomUUID()
    await f.pg.query(
      `insert into customers(tenant_id,id,name) values($1,$2,'Fresh POS Default Customer')`,
      [f.tenantId, posDefaultOnly],
    )
    expect(await retainedEvidence(posDefaultOnly)).toEqual(noRetained)
    await f.pg.query(profileSql, [f.tenantId, profileId, posDefaultOnly])
    try {
      const res = await del(posDefaultOnly)
      expect(res.status).toBe(409)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      expect(await res.json()).toMatchObject({
        code: 'CUSTOMER_POS_DEFAULT', issue: { code: 'CUSTOMER_POS_DEFAULT' },
      })
      await expectPreservedCustomer(posDefaultOnly)
    } finally {
      await f.pg.query(profileSql, [f.tenantId, profileId, null])
    }

    // A distinct fresh customer with only an open restaurant order is not masked by a POS default
    // or by the open sales order used by the retained-evidence conflict case above.
    const restaurantOnly = crypto.randomUUID()
    await f.pg.query(
      `insert into customers(tenant_id,id,name) values($1,$2,'Fresh Restaurant Order Customer')`,
      [f.tenantId, restaurantOnly],
    )
    expect(await retainedEvidence(restaurantOnly)).toEqual(noRetained)
    expect((await f.pg.query<{ count: number }>(
      'select count(*)::int as count from pos_profiles where tenant_id=$1 and default_customer_id=$2',
      [f.tenantId, restaurantOnly],
    )).rows[0].count).toBe(0)
    expect((await f.pg.query<{ count: number }>(
      `select count(*)::int as count from sales_orders
       where tenant_id=$1 and customer_id=$2 and status in ('confirmed','partially_fulfilled')`,
      [f.tenantId, restaurantOnly],
    )).rows[0].count).toBe(0)
    await f.pg.query(
      'update restaurant_orders set customer_id=$3,status=$4 where tenant_id=$1 and id=$2',
      [f.tenantId, f.a2.order.id, restaurantOnly, 'open'],
    )
    try {
      const res = await del(restaurantOnly)
      expect(res.status).toBe(409)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      expect(await res.json()).toMatchObject({
        code: 'CUSTOMER_OPEN_ORDER', issue: { code: 'CUSTOMER_OPEN_ORDER' },
      })
      await expectPreservedCustomer(restaurantOnly)
    } finally {
      await f.pg.query(
        'update restaurant_orders set customer_id=null where tenant_id=$1 and id=$2',
        [f.tenantId, f.a2.order.id],
      )
    }
  } finally {
    await f.pg.close()
  }
})

it('AC-09c archive: retains policy events, removes tag links atomically, preserves archived 404s and DELETE retry behavior', async () => {
  const f = await policyFixture()
  try {
    login(f.policyManager, f.tenantId, 'manager')
    resetObservers()
    const del = (id: string) => deleteCustomer(
      new NextRequest(`${origin}/api/customers/${id}`, {
        method: 'DELETE', headers: errorContractHeaders(),
      }),
      { params: Promise.resolve({ id }) },
    )

    // Isolate archival based on retained policy events alone: remove the fixture tag link first.
    await f.pg.query(`delete from customer_tag_links where tenant_id=$1 and customer_id=$2`,
      [f.tenantId, f.archiveCustomerId])
    expect(await tagLinkCount(f, f.archiveCustomerId)).toBe(0)

    const archiveReason = 'Private archive reason-iota'
    const created = await runPatch(f, f.archiveCustomerId, {
      expectedVersion: '0', reason: archiveReason, creditLimit: '12.000',
    }, crypto.randomUUID())
    expect(created.status).toBe(200)
    expect(created.body).toEqual({
      creditLimit: '12.000', blockStatus: 'active', displayReason: null, policyVersion: '1',
    })
    expect(await tagLinkCount(f, f.archiveCustomerId)).toBe(0)
    expect(await policyEvents(f, f.archiveCustomerId)).toHaveLength(1)
    expect((await f.pg.query<{ count: number }>(
      `select count(*)::int as count from pos_offline_credit_allocations
       where tenant_id=$1 and customer_id=$2`,
      [f.tenantId, f.archiveCustomerId],
    )).rows[0].count).toBe(0)

    const archiveRes = await del(f.archiveCustomerId)
    expect(archiveRes.status).toBe(200)
    expect(archiveRes.headers.get('Cache-Control')).toBe('private, no-store')
    const archiveBody = await archiveRes.json() as JsonObject
    expect(archiveBody).toMatchObject({ success: true, archived: true })
    expect(JSON.stringify(archiveBody)).not.toContain('CUSTOMER_BLOCK_REVIEW')

    const archivedRow = await customerRow(f, f.archiveCustomerId)
    expect(archivedRow.archived_at).not.toBeNull()
    expect(archivedRow.archived_by).toBe(f.policyManager)
    expect(archivedRow).toMatchObject({
      credit_limit: '12.000', block_status: 'active', display_reason: null, policy_version: '1',
    })
    // Events retained verbatim; archival is isolated to policy events (no tag link or offline allocation).
    const retainedEvents = await policyEvents(f, f.archiveCustomerId)
    expect(retainedEvents).toHaveLength(1)
    expect(retainedEvents[0]).toMatchObject({
      version: '1', actor_id: f.policyManager, reason: archiveReason,
      response: { creditLimit: '12.000', blockStatus: 'active', displayReason: null, policyVersion: '1' },
    })
    expect(await tagLinkCount(f, f.archiveCustomerId)).toBe(0)
    expect((await f.pg.query<{ count: number }>(
      `select count(*)::int as count from customer_tags where tenant_id=$1 and id=$2`,
      [f.tenantId, f.policyTagId],
    )).rows[0].count).toBe(1)
    await assertDormant(f)

    // DELETE retry after archive keeps the existing 404 CUSTOMER_NOT_FOUND and no-store.
    const retryDelete = await del(f.archiveCustomerId)
    expect(retryDelete.status).toBe(404)
    expect(retryDelete.headers.get('Cache-Control')).toBe('private, no-store')
    const retryBody = await retryDelete.json() as JsonObject
    expect((retryBody.issue as JsonObject | undefined)?.code ?? retryBody.code).toBe('CUSTOMER_NOT_FOUND')

    // Missing customer 404 is private no-store too.
    const missingDelete = await del(crypto.randomUUID())
    expect(missingDelete.status).toBe(404)
    expect(missingDelete.headers.get('Cache-Control')).toBe('private, no-store')
    expect((await missingDelete.json() as JsonObject).issue).toMatchObject({ code: 'CUSTOMER_NOT_FOUND' })

    // Archived customer is hidden on PATCH/history/summary with CUSTOMER_REFERENCE_NOT_FOUND and no-store.
    const archivedPatchReason = 'Private archived reason-kappa'
    const archivedPatch = await runPatch(f, f.archiveCustomerId, {
      expectedVersion: '1', reason: archivedPatchReason, creditLimit: '15.000',
    }, crypto.randomUUID())
    expectRefusal(archivedPatch, 404, 'CUSTOMER_REFERENCE_NOT_FOUND')
    expect(archivedPatch.text).not.toContain(archivedPatchReason)
    expectRefusal(await historyOf(f, f.archiveCustomerId), 404, 'CUSTOMER_REFERENCE_NOT_FOUND')
    expectRefusal(await summaryOf(f, f.archiveCustomerId), 404, 'CUSTOMER_REFERENCE_NOT_FOUND')
    expect(await policyEvents(f, f.archiveCustomerId)).toEqual(retainedEvents)

    // Retained tag-link evidence alone also archives (never physical delete) and removes the link atomically.
    const tagOnly = crypto.randomUUID()
    await f.pg.query(`insert into customers(tenant_id,id,name) values($1,$2,'Tag Only Customer')`,
      [f.tenantId, tagOnly])
    await f.pg.query(`insert into customer_tag_links(tenant_id,customer_id,tag_id) values($1,$2,$3)`,
      [f.tenantId, tagOnly, f.policyTagId])
    expect(await tagLinkCount(f, tagOnly)).toBe(1)
    const tagOnlyRes = await del(tagOnly)
    expect(tagOnlyRes.status).toBe(200)
    expect(tagOnlyRes.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await tagOnlyRes.json()).toMatchObject({ success: true, archived: true })
    expect((await customerRow(f, tagOnly)).archived_at).not.toBeNull()
    expect(await tagLinkCount(f, tagOnly)).toBe(0)
  } finally {
    await f.pg.close()
  }
})
