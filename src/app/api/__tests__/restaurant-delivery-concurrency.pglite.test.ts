/** @jest-environment node */
/**
 * Competing-action, version-contention and replay integrity suite for station
 * 5.10 (T086; mapped AC-024, AC-056, AC-059, AC-061, AC-071, AC-090, AC-091,
 * AC-104, AC-105, AC-109).
 *
 * PGlite runs on a single in-process connection, so independent multi-session
 * PostgreSQL row-lock races are NOT claimed here (slot 2b parallel lock races
 * belong to `restaurant-delivery-lock-order.pg.test.ts`, and any remaining
 * parallel draft/order races require a throwaway local `*.pg.test.ts`).
 *
 * Every test drives real route handlers against isolated migrated PGlite,
 * reads `restaurant_orders.updated_at` in UTC via `AT TIME ZONE 'UTC'`, uses
 * no sleeps, and asserts persisted rows plus deferred broadcast effects.
 */
import type { PGlite } from '@electric-sql/pglite'
import { createHash, generateKeyPairSync, randomUUID, sign, type KeyObject } from 'node:crypto'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  seedRestaurantDeliveryFixture,
  type FixtureBranch,
  type FixtureRole,
  type FixtureTenant,
} from '@/lib/db/test-support/restaurant-delivery-fixture'
import { authWithCompany } from '@/lib/auth'
import { invalidatePermissionCache, loadPermissionsForRequest } from '@/lib/auth/permission-cache'
import { mulMoney } from '@/lib/money'
import { DELIVERY_WEEKDAYS, type WeeklyHours } from '@/lib/pos/delivery/types'
import { signed } from '@/lib/pos/offline/signing'

let pg: PGlite
const mockBroadcast = jest.fn()

jest.mock('@/lib/db/pool', () => {
  const makePool = () => {
    const clients = pgliteAsPool(pg)
    return {
      ...clients,
      query: async (
        q: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        v?: unknown[],
      ) => (await clients.connect()).query(q, v),
    }
  }
  return { getSharedPool: makePool, getTenantPool: makePool, closeSharedPool: jest.fn() }
})
jest.mock('@/lib/auth', () => ({
  get resolveUserIdRequired() {
    return jest.requireActual<typeof import('@/lib/auth/resolve-user')>('@/lib/auth/resolve-user').resolveUserIdRequired
  },
  get resolveUserId() {
    return jest.requireActual<typeof import('@/lib/auth/resolve-user')>('@/lib/auth/resolve-user').resolveUserId
  },
  authWithCompany: jest.fn(),
}))
jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  invalidateStorageCache: jest.fn(),
}))
jest.mock('@/lib/websocket/broadcast', () => {
  const { deferIfCollecting } = jest.requireActual<typeof import('@/lib/effects/scope')>('@/lib/effects/scope')
  function emit(...args: unknown[]) {
    const fn = () => mockBroadcast(...args)
    if (!deferIfCollecting(fn)) fn()
  }
  return { logAndBroadcast: emit, broadcastChange: emit }
})
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn() }))
jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))
jest.mock('@/lib/notifications/auto-trigger', () => ({ triggerNotification: jest.fn(async () => undefined) }))

import { PUT as putDeliveryPolicy } from '@/app/api/branches/[id]/delivery-policy/route'
import { POST as createRestaurantOrder } from '@/app/api/restaurant-orders/route'
import { POST as quoteDelivery } from '@/app/api/restaurant-orders/delivery-quote/route'
import { PUT as updateRestaurantOrder } from '@/app/api/restaurant-orders/[id]/route'
import { POST as confirmDelivery } from '@/app/api/restaurant-orders/[id]/confirm-delivery/route'
import { POST as sendOrder } from '@/app/api/restaurant-orders/[id]/send/route'
import { POST as splitOrder } from '@/app/api/restaurant-orders/[id]/split/route'
import { POST as resumeOrder } from '@/app/api/restaurant-orders/[id]/resume/route'
import { POST as addOrderItem } from '@/app/api/restaurant-orders/[id]/items/route'
import { PUT as updateOrderItem } from '@/app/api/restaurant-orders/[id]/items/[itemId]/route'
import { POST as createSale } from '@/app/api/sales/route'
import { POST as createOfflineChallenge } from '@/app/api/pos/offline/challenges/route'
import { POST as confirmOfflineDraft } from '@/app/api/pos/offline/delivery-drafts/confirm/route'

// Anchor the fake clock at least one UTC day ahead of the real wall clock (never
// on the fixture's closed 2026-12-31 exception) so PostgreSQL now() inside the
// AFTER INSERT offline_challenge_expiry_cleanup trigger (0171_offline_pos_devices.sql)
// never deletes freshly issued pos_offline_challenges rows before consume().
const DAY_MS = 24 * 60 * 60 * 1000
const MIN_CLOCK_DAY_MS = Date.parse('2026-12-20T00:00:00.000Z')
const REAL_TOMORROW_DAY_MS = Math.floor(Date.now() / DAY_MS) * DAY_MS + DAY_MS
let clockDayMs = Math.max(REAL_TOMORROW_DAY_MS, MIN_CLOCK_DAY_MS)
if (new Date(clockDayMs).toISOString().slice(0, 10) === '2026-12-31') clockDayMs += DAY_MS
const GRANT_ISSUED_AT = new Date(clockDayMs).toISOString()
const GRANT_EXPIRES_AT = new Date(clockDayMs + DAY_MS).toISOString()
const OPEN_NOW = new Date(clockDayMs + 12 * 60 * 60 * 1000) // 15:00 Asia/Kuwait
const CUTOFF_NOW = new Date(clockDayMs + 19 * 60 * 60 * 1000 + 30 * 60 * 1000) // 22:30 Asia/Kuwait
const CLOSED_NOW = new Date(clockDayMs + 20 * 60 * 60 * 1000 + 10 * 60 * 1000) // 23:10 Asia/Kuwait
const STANDARD_WEEKLY: WeeklyHours = Object.fromEntries(
  DELIVERY_WEEKDAYS.map((day) => [day, { mode: 'periods', periods: [{ open: '10:00', close: '23:00' }] }]),
) as WeeklyHours
const PRIVATE_REASON = 'Verified VIP exception for concurrency check'
const A1_ADDRESS = 'Block 2, Street 4'
const A1_PHONE = '00123456'
const BASE_DOMAIN = 'test'
const GRANT_PERMISSIONS = ['order.create', 'kitchen.send'] as const

const SAVED_ENV_KEYS = [
  'DATABASE_APP_ROLE',
  'NEXT_PUBLIC_BASE_DOMAIN',
  'POS_OFFLINE_SIGNING_ID',
  'POS_OFFLINE_SIGNING_KEY',
  'POS_OFFLINE_PUBLIC_KEYS',
  'POS_OFFLINE_RECOVERY_ID',
  'POS_OFFLINE_RECOVERY_PUBLIC',
  'POS_OFFLINE_RECOVERY_KEY',
] as const

type Json = Record<string, unknown>

interface EcKeyPair {
  privateKey: KeyObject
  jwk: { kty: string; crv: string; x: string; y: string }
  keyThumbprint: string
}

interface EnrolledRegister {
  tenant: FixtureTenant
  branch: FixtureBranch
  deviceId: string
  installationId: string
  key: EcKeyPair
  receiptPrefix: string
}

interface GrantHandle {
  grantId: string
  token: string
  user: FixtureRole
}

interface RouteResult {
  status: number
  body: Json
}

interface OrderStateRow {
  order_type: string
  status: string
  delivery_policy_state: string | null
  delivery_fee: string | null
  delivery_status: string | null
  delivery_decision_revision: number
  delivery_policy_revision: number | null
  delivery_address: string | null
  delivery_area_id: string | null
  driver_name: string | null
  tip_amount: string
  subtotal: string
  total: string
  sale_id: string | null
  updated_at: Date
}

interface OfflineDraftPayload {
  clientOrderId: string
  localRevision: number
  deviceId: string
  posProfileId: string
  branchId: string
  posOpeningEntryId: string
  warehouseId: string
  destination: { areaId?: string | null; areaName?: string | null; address?: string | null; phone?: string | null; notes?: string | null }
  policyMode: 'governed' | 'manual' | null
  policyRevision: number | null
  feeProvenance: 'governed' | 'manual' | 'unknown'
  provisionalFee: string | null
  provisionalTotal: string | null
  manualFee?: string | null
  tipAmount?: string
  discountType?: 'fixed' | 'percentage'
  discountValue?: string
  discountReason?: string
  items: Array<{ itemId: string; quantity: number; unitPrice: string }>
  exception?: { types: string[]; reason: string; newFee?: string }
}

const savedEnv = new Map<string, string | undefined>()
let f: Awaited<ReturnType<typeof seedRestaurantDeliveryFixture>>
let regA1: EnrolledRegister
let regA1Second: EnrolledRegister
let regB1: EnrolledRegister
let grantCashierA1: GrantHandle
let grantManagerA1: GrantHandle
let grantCashierA1Second: GrantHandle
let grantCashierB1: GrantHandle
let ipSeq = 0

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function makeEcPair(): EcKeyPair {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const exported = publicKey.export({ format: 'jwk' })
  const kty = exported.kty ?? ''
  const crv = exported.crv ?? ''
  const x = exported.x ?? ''
  const y = exported.y ?? ''
  const jwk = { kty, crv, x, y }
  return { privateKey, jwk, keyThumbprint: sha256(JSON.stringify({ crv, kty, x, y })) }
}

const KNOWN_ERROR_CODES = new Set([
  'BRANCH_ACCESS_DENIED',
  'CHALLENGE_INVALID',
  'COMMAND_CHANGED',
  'COMPANY_SCOPE_REQUIRED',
  'CONFLICT',
  'CURRENCY_MISMATCH',
  'DELIVERY_ADDRESS_REQUIRED',
  'DELIVERY_AREA_REQUIRED',
  'DELIVERY_BRANCH_CLOSED',
  'DELIVERY_CONFIG_INCOMPLETE',
  'DELIVERY_FEE_MISMATCH',
  'DELIVERY_HOURS_INVALID',
  'DELIVERY_OUT_OF_ZONE',
  'DELIVERY_OVERRIDE_FORBIDDEN',
  'DELIVERY_OVERRIDE_INVALID',
  'DELIVERY_OVERRIDE_REASON_REQUIRED',
  'DELIVERY_PHONE_REQUIRED',
  'DELIVERY_PREP_CUTOFF',
  'DELIVERY_QUOTE_CHANGED',
  'DELIVERY_SETTINGS_FORBIDDEN',
  'DELIVERY_ZONE_OVERLAP',
  'DEVICE_PROOF_INVALID',
  'DEVICE_REVOKED',
  'DEVICE_SCOPE_CHANGED',
  'FEE_CHANGED',
  'INVALID_DRAFT',
  'INVALID_OPENING',
  'INVALID_QUANTITY',
  'KEYS_UNAVAILABLE',
  'MEMBERSHIP_INACTIVE',
  'OPEN_SHIFT_REQUIRED',
  'PAYMENT_VERIFICATION_PENDING',
  'RECONCILIATION_REQUIRED',
  'REGISTER_MISMATCH',
  'REGISTER_UNAVAILABLE',
  'UNAUTHORIZED',
  'USER_INACTIVE',
])

const KNOWN_ERROR_MESSAGES = new Map<string, string>([
  ['Permissions are temporarily unavailable', 'PERMISSIONS_UNAVAILABLE'],
  ['Order is not a delivery order', 'ORDER_NOT_DELIVERY'],
  ['Restaurant order not found', 'ORDER_NOT_FOUND'],
  ['Item not found', 'ITEM_NOT_FOUND'],
  ['Invalid customer', 'INVALID_CUSTOMER'],
  ['Unauthorized', 'UNAUTHORIZED'],
  ['Forbidden', 'FORBIDDEN'],
])

function safeErrorCode(body: Json): string | null {
  if (typeof body.code === 'string' && KNOWN_ERROR_CODES.has(body.code)) return body.code
  if (typeof body.error === 'string') {
    if (KNOWN_ERROR_CODES.has(body.error)) return body.error
    return KNOWN_ERROR_MESSAGES.get(body.error) ?? null
  }
  return null
}

function expectStatus(result: RouteResult, expected: number, label: string): void {
  expect({
    label,
    status: result.status,
    errorCode: result.status === expected ? null : safeErrorCode(result.body),
  }).toEqual({
    label,
    status: expected,
    errorCode: null,
  })
}

async function loadTenantPermissions(tenantId: string): Promise<void> {
  const loaded = await loadPermissionsForRequest(tenantId)
  if (!loaded) throw new Error('Permission cache failed to load for tenant: ' + tenantId)
}

async function setFixtureClock(now: Date): Promise<void> {
  jest.setSystemTime(now)
  if (f) {
    await loadTenantPermissions(f.a.tenantId)
    await loadTenantPermissions(f.b.tenantId)
  }
}

function fakeClock(now: Date): void {
  jest.useFakeTimers({
    now: now.getTime(),
    advanceTimers: true,
    doNotFake: [
      'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate',
      'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
    ],
  })
}

function signIn(
  user: FixtureRole,
  tenant: FixtureTenant = f.a,
  overrides: { role?: string; mode?: 'company' | 'scoped' } = {},
): void {
  const role = overrides.role ?? user.role
  ;(authWithCompany as jest.Mock).mockImplementation(async () => {
    // Match real authWithCompany() (src/lib/auth/index.ts:812): refresh tenant
    // permission overrides through the TTL-gated cache under current fixture time.
    await loadPermissionsForRequest(tenant.tenantId)
    return {
      user: {
        id: user.id,
        accountId: null,
        role,
        customRoleId: null,
        businessType: 'restaurant',
        mode: overrides.mode ?? 'company',
        isOwner: role === 'owner',
        tenantId: tenant.tenantId,
        tenantSlug: tenant.slug,
        name: user.name,
        email: user.email,
        sessionToken: 'concurrency-session-' + user.id,
        sessionVersion: 0,
      },
    }
  })
}

async function readJson(response: Response): Promise<Json> {
  const value: unknown = await response.json().catch(() => null)
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {}
}

function apiRequest(path: string, method: string, body: unknown, key: string | null = crypto.randomUUID()): NextRequest {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (key !== null) headers['Idempotency-Key'] = key
  return new NextRequest('http://localhost/api/' + path, {
    method,
    headers,
    body: JSON.stringify(body),
  })
}

function originOf(tenant: FixtureTenant): string {
  return 'https://' + tenant.slug + '.' + BASE_DOMAIN
}

async function offlinePost(
  handler: (req: Request) => Promise<Response>,
  tenant: FixtureTenant,
  body: unknown,
  key: string = crypto.randomUUID(),
): Promise<RouteResult> {
  ipSeq = (ipSeq % 250) + 1
  const origin = originOf(tenant)
  const response = await handler(new Request(origin + '/api/pos/offline', {
    method: 'POST',
    headers: {
      host: new URL(origin).host,
      origin,
      'content-type': 'application/json',
      'Idempotency-Key': key,
      'x-forwarded-for': '10.0.0.' + ipSeq,
    },
    body: JSON.stringify(body),
  }))
  return { status: response.status, body: await readJson(response) }
}

async function enrollDevice(tenant: FixtureTenant, branch: FixtureBranch, receiptPrefix: string): Promise<EnrolledRegister> {
  const key = makeEcPair()
  const installationId = randomUUID()
  const { rows: [device] } = await pg.query<{ id: string }>(
    `insert into pos_offline_devices
       (tenant_id, activity_id, branch_id, pos_profile_id, installation_id, label,
        receipt_prefix, public_key, key_thumbprint, enrolled_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10) returning id`,
    [
      tenant.tenantId, branch.activityId, branch.branchId, branch.posProfileId, installationId,
      'REG-' + receiptPrefix, receiptPrefix, JSON.stringify(key.jwk), key.keyThumbprint, tenant.roles.owner.id,
    ],
  )
  return { tenant, branch, deviceId: device.id, installationId, key, receiptPrefix }
}

async function issueGrant(reg: EnrolledRegister, user: FixtureRole): Promise<GrantHandle> {
  const origin = originOf(reg.tenant)
  const rpId = new URL(origin).hostname
  const grantId = randomUUID()
  const credentialPk = randomUUID()
  await pg.query(
    `insert into pos_profile_users (tenant_id, pos_profile_id, user_id)
     values ($1, $2, $3) on conflict do nothing`,
    [reg.tenant.tenantId, reg.branch.posProfileId, user.id],
  )
  await pg.query(
    `insert into pos_offline_credentials
       (id, tenant_id, branch_id, device_id, user_id, credential_id, public_key, algorithm, user_handle, rp_id, origin)
     values ($1, $2, $3, $4, $5, $6, 'x', -7, 'h', $7, $8)`,
    [credentialPk, reg.tenant.tenantId, reg.branch.branchId, reg.deviceId, user.id, credentialPk, rpId, origin],
  )
  const iat = Math.floor(Date.parse(GRANT_ISSUED_AT) / 1000)
  const exp = Math.floor(Date.parse(GRANT_EXPIRES_AT) / 1000)
  const { token } = signed(origin, 'offline-pos', {
    tenantId: reg.tenant.tenantId,
    branchId: reg.branch.branchId,
    deviceId: reg.deviceId,
    posProfileId: reg.branch.posProfileId,
    openingId: reg.branch.openingEntryId,
    userId: user.id,
    membershipId: null,
    warehouseId: reg.branch.warehouseId,
    activityId: reg.branch.activityId,
    jti: grantId,
    installationId: reg.installationId,
    grantVersion: 1,
    deviceKeyThumbprint: reg.key.keyThumbprint,
    iat,
    exp,
    allowedActions: [...GRANT_PERMISSIONS],
  })
  await pg.query(
    `insert into pos_offline_grants
       (id, tenant_id, branch_id, device_id, user_id, membership_id, credential_id,
        credential_version, grant_version, signing_key_id, grant_digest, permissions,
        idle_minutes, issued_at, expires_at)
     values ($1, $2, $3, $4, $5, null, $6, 1, 1, 'current', $7, $8::jsonb, 5, $9::timestamptz, $10::timestamptz)`,
    [
      grantId, reg.tenant.tenantId, reg.branch.branchId, reg.deviceId, user.id, credentialPk,
      sha256(token), JSON.stringify([...GRANT_PERMISSIONS]), GRANT_ISSUED_AT, GRANT_EXPIRES_AT,
    ],
  )
  return { grantId, token, user }
}

async function syncDraft(
  reg: EnrolledRegister,
  grant: GrantHandle,
  draft: OfflineDraftPayload,
  opts: { idempotencyKey?: string; currency?: string; role?: string } = {},
): Promise<RouteResult> {
  signIn(grant.user, reg.tenant, opts.role ? { role: opts.role } : {})
  const challenge = await offlinePost(createOfflineChallenge, reg.tenant, {
    deviceId: reg.deviceId,
    purpose: 'sync',
  })
  if (challenge.status !== 200) return challenge
  const challengeText = String(challenge.body.challenge)
  const challengeId = String(challenge.body.challengeId)
  const deviceProof = sign('sha256', Buffer.from(challengeText), {
    key: reg.key.privateKey,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url')
  return offlinePost(
    confirmOfflineDraft,
    reg.tenant,
    {
      challengeId,
      challenge: challengeText,
      deviceProof,
      grantId: grant.grantId,
      grant: grant.token,
      currency: opts.currency ?? 'KWD',
      draft,
    },
    opts.idempotencyKey ?? draft.clientOrderId,
  )
}

function makeOfflineDraft(
  reg: EnrolledRegister,
  areaId: string,
  overrides: Partial<OfflineDraftPayload> = {},
): OfflineDraftPayload {
  const isB = reg.tenant.tenantId === f.b.tenantId
  const fee = isB ? '0.900' : '0.750'
  const total = isB ? '6.900' : '6.750'
  const policyRevision = isB ? 2 : 3
  return {
    clientOrderId: randomUUID(),
    localRevision: 1,
    deviceId: reg.deviceId,
    posProfileId: reg.branch.posProfileId,
    branchId: reg.branch.branchId,
    posOpeningEntryId: reg.branch.openingEntryId,
    warehouseId: reg.branch.warehouseId,
    destination: { areaId, address: A1_ADDRESS, phone: A1_PHONE },
    policyMode: 'governed',
    policyRevision,
    feeProvenance: 'governed',
    provisionalFee: fee,
    provisionalTotal: total,
    items: [
      { itemId: reg.branch.items.hummus.id, quantity: 4, unitPrice: '1.250' },
      { itemId: reg.branch.items.fattoush.id, quantity: 1, unitPrice: '1.000' },
    ],
    ...overrides,
  }
}

async function readOrderUtc(orderId: string, tenantId = f.a.tenantId): Promise<OrderStateRow> {
  const { rows } = await pg.query<OrderStateRow>(
    `select order_type, status, delivery_policy_state, delivery_fee, delivery_status,
            delivery_decision_revision, delivery_policy_revision, delivery_address,
            delivery_area_id, driver_name, tip_amount, subtotal, total, sale_id,
            updated_at AT TIME ZONE 'UTC' AS updated_at
       from restaurant_orders where tenant_id = $1 and id = $2`,
    [tenantId, orderId],
  )
  if (!rows[0]) throw new Error('Order not found: ' + orderId)
  return rows[0]
}

async function orderCounts(orderId: string, tenantId = f.a.tenantId) {
  const { rows: [row] } = await pg.query<{
    accept_audits: number
    exception_audits: number
    kitchen_batches: number
    submitted_qty: number
    sales: number
    payments: number
    split_parts: number
  }>(
    `select
       (select count(*)::int from activity_logs where tenant_id = $1 and entity_type = 'restaurant_order'
          and entity_id = $2 and metadata->>'operation' = 'delivery.accept') as accept_audits,
       (select count(*)::int from activity_logs where tenant_id = $1 and entity_type = 'restaurant_order'
          and entity_id = $2 and metadata->>'operation' = 'delivery.exception') as exception_audits,
       (select count(*)::int from kitchen_orders where tenant_id = $1 and restaurant_order_id = $2) as kitchen_batches,
       (select coalesce(sum(i.submitted_quantity), 0)::int from kitchen_orders k
          join kitchen_order_items i on i.kitchen_order_id = k.id
          where k.tenant_id = $1 and k.restaurant_order_id = $2) as submitted_qty,
       (select count(*)::int from sales where tenant_id = $1 and restaurant_order_id = $2 and status <> 'void') as sales,
       (select count(*)::int from payments p join sales s on s.id = p.sale_id
          where p.tenant_id = $1 and s.restaurant_order_id = $2 and s.status <> 'void') as payments,
       (select count(*)::int from restaurant_bill_parts where tenant_id = $1 and order_id = $2) as split_parts`,
    [tenantId, orderId],
  )
  return row
}

function a1Destination(extra: Json = {}): Json {
  return {
    areaId: f.areas.a1Active!.id,
    areaName: null,
    address: A1_ADDRESS,
    phone: A1_PHONE,
    notes: null,
    ...extra,
  }
}

async function createOnlineDraft(opts: { belowMinimum?: boolean } = {}) {
  signIn(f.cashierA)
  const items = opts.belowMinimum
    ? [{ itemId: f.a1.items.hummus.id, quantity: 2, unitPrice: '1.250', modifiers: [] }]
    : [
        { itemId: f.a1.items.hummus.id, quantity: 4, unitPrice: '1.250', modifiers: [] },
        { itemId: f.a1.items.fattoush.id, quantity: 1, unitPrice: '1.000', modifiers: [] },
      ]
  const created = await createRestaurantOrder(apiRequest('restaurant-orders', 'POST', {
    orderType: 'delivery',
    posOpeningEntryId: f.a1.openingEntryId,
    deliveryAddress: A1_ADDRESS,
    deliveryPhone: A1_PHONE,
    items,
  }))
  const body = await readJson(created)
  expectStatus({ status: created.status, body }, 200, 'createOnlineDraft.create')
  const id = String(body.id)
  const updatedAt = String(body.updatedAt)
  const quoted = await quoteDelivery(apiRequest('restaurant-orders/delivery-quote', 'POST', {
    orderId: id,
    destination: a1Destination(),
  }))
  const quoteBody = await readJson(quoted)
  expectStatus({ status: quoted.status, body: quoteBody }, 200, 'createOnlineDraft.quote')
  return {
    id,
    updatedAt,
    items: body.items as Array<{ id: string; itemId: string; itemName: string; quantity: number; unitPrice: string }>,
    quote: quoteBody,
  }
}

async function callConfirm(
  id: string,
  body: Json,
  key: string = crypto.randomUUID(),
): Promise<RouteResult> {
  const response = await confirmDelivery(
    apiRequest('restaurant-orders/' + id + '/confirm-delivery', 'POST', body, key),
    { params: Promise.resolve({ id }) },
  )
  return { status: response.status, body: await readJson(response) }
}

async function callPutOrder(
  id: string,
  body: Json,
  key: string = crypto.randomUUID(),
): Promise<RouteResult> {
  const response = await updateRestaurantOrder(
    apiRequest('restaurant-orders/' + id, 'PUT', body, key),
    { params: Promise.resolve({ id }) },
  )
  return { status: response.status, body: await readJson(response) }
}

async function callPolicyPut(branchId: string, body: Json): Promise<RouteResult> {
  const response = await putDeliveryPolicy(
    apiRequest('branches/' + branchId + '/delivery-policy', 'PUT', body),
    { params: Promise.resolve({ id: branchId }) },
  )
  return { status: response.status, body: await readJson(response) }
}

function policyPayload(expectedRevision: number, fee: string, isActive = true): Json {
  return {
    expectedRevision,
    isActive,
    weeklyHours: STANDARD_WEEKLY,
    areas: [{
      id: f.areas.a1Active!.id,
      nameAr: 'السالمية',
      nameEn: 'Salmiya',
      fee,
      minimumOrder: '3.000',
      freeDeliveryFrom: '8.000',
      isActive: true,
    }],
    calendarExceptions: [{ localDate: '2026-12-31', hours: { mode: 'closed' } }],
  }
}

async function saleRequestBody(orderId: string, expectedUpdatedAt: string) {
  const { rows: lines } = await pg.query<{
    id: string
    item_id: string
    item_name: string
    quantity: number
    unit_price: string
  }>(
    `select id, item_id, item_name, quantity, unit_price
       from restaurant_order_items where tenant_id = $1 and order_id = $2 order by id asc`,
    [f.a.tenantId, orderId],
  )
  return {
    restaurantOrderId: orderId,
    orderType: 'delivery',
    expectedUpdatedAt,
    warehouseId: f.a1.warehouseId,
    posOpeningEntryId: f.a1.openingEntryId,
    cartItems: lines.map((line) => ({
      restaurantOrderItemId: line.id,
      itemId: line.item_id,
      name: line.item_name,
      quantity: line.quantity,
      unitPrice: line.unit_price,
      total: mulMoney(line.unit_price, String(line.quantity), 'KWD'),
      modifiers: [],
      discount: '0.000',
      taxAmount: '0.000',
    })),
    subtotal: '6.000',
    discount: '0.000',
    tax: '0.000',
    tipAmount: '0.000',
    total: '6.750',
    payments: [{ method: 'cash', amount: '6.750' }],
  }
}

beforeAll(async () => {
  for (const name of SAVED_ENV_KEYS) savedEnv.set(name, process.env[name])
  const server = makeEcPair()
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 })
  process.env.DATABASE_APP_ROLE = 'app_user'
  process.env.NEXT_PUBLIC_BASE_DOMAIN = BASE_DOMAIN
  process.env.POS_OFFLINE_SIGNING_ID = 'current'
  process.env.POS_OFFLINE_SIGNING_KEY = server.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()
  process.env.POS_OFFLINE_PUBLIC_KEYS = JSON.stringify({ current: server.jwk })
  process.env.POS_OFFLINE_RECOVERY_ID = 'archive'
  process.env.POS_OFFLINE_RECOVERY_PUBLIC = rsa.publicKey.export({ format: 'pem', type: 'spki' }).toString()
  process.env.POS_OFFLINE_RECOVERY_KEY = rsa.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()

  pg = await createMigratedPglite()
  f = await seedRestaurantDeliveryFixture(pg)
  await pg.query(
    'update items set track_stock = false where id = any($1::uuid[])',
    [[f.a1.items.hummus.id, f.a1.items.fattoush.id, f.a2.items.hummus.id, f.b1.items.hummus.id, f.b1.items.fattoush.id]],
  )
  regA1 = await enrollDevice(f.a, f.a1, 'AA000001')
  regA1Second = await enrollDevice(f.a, f.a1, 'AA000002')
  regB1 = await enrollDevice(f.b, f.b1, 'BB000001')
  grantCashierA1 = await issueGrant(regA1, f.cashierA)
  grantManagerA1 = await issueGrant(regA1, f.managerA)
  grantCashierA1Second = await issueGrant(regA1Second, f.cashierA)
  grantCashierB1 = await issueGrant(regB1, f.cashierB)
}, 120000)

afterAll(async () => {
  for (const name of SAVED_ENV_KEYS) {
    const previous = savedEnv.get(name)
    if (previous === undefined) delete process.env[name]
    else process.env[name] = previous
  }
  await pg?.close()
})

beforeEach(async () => {
  jest.clearAllMocks()
  fakeClock(OPEN_NOW)
  if (f) {
    await loadTenantPermissions(f.a.tenantId)
    await loadTenantPermissions(f.b.tenantId)
  }
})

afterEach(async () => {
  try {
    if (!f) return
    await pg.query(
      `update restaurant_delivery_policies
          set is_active = true, revision = 3, weekly_hours = $3::jsonb, activated_at = $4::timestamptz
        where tenant_id = $1 and branch_id = $2`,
      [f.a.tenantId, f.a1.branchId, JSON.stringify(STANDARD_WEEKLY), f.fixedAt],
    )
    await pg.query(
      `update restaurant_delivery_areas
          set fee = '0.750', minimum_order = '3.000', free_delivery_from = '8.000', is_active = true
        where tenant_id = $1 and branch_id = $2 and id = $3`,
      [f.a.tenantId, f.a1.branchId, f.areas.a1Active!.id],
    )
    await pg.query(
      `insert into restaurant_delivery_calendar_exceptions (tenant_id, branch_id, local_date, hours, updated_at)
       values ($1, $2, '2026-12-31', '{"mode":"closed"}'::jsonb, $3::timestamptz)
       on conflict (tenant_id, branch_id, local_date) do update set hours = excluded.hours`,
      [f.a.tenantId, f.a1.branchId, f.fixedAt],
    )
    await pg.query('delete from role_permission_overrides where tenant_id = $1', [f.a.tenantId])
    invalidatePermissionCache(f.a.tenantId)
    invalidatePermissionCache(f.b.tenantId)
  } finally {
    jest.useRealTimers()
  }
})

describe('T086 online confirmation contention, replay identity and authorization', () => {
  it('lets one online confirmation win when two actors submit distinct keys for the same version', async () => {
    const draft = await createOnlineDraft()
    const payload: Json = {
      expectedUpdatedAt: draft.updatedAt,
      destination: a1Destination(),
      quotationFingerprint: draft.quote.quoteFingerprint,
      reviewedDeliveryFee: '0.750',
    }
    mockBroadcast.mockClear()

    signIn(f.cashierA)
    const winner = await callConfirm(draft.id, payload)
    expectStatus(winner, 200, 'online.winner')
    expect(winner.body).toMatchObject({ deliveryPolicyState: 'accepted', deliveryFee: '0.750', deliveryDecisionRevision: 1 })
    expect(mockBroadcast).toHaveBeenCalledTimes(1)

    signIn(f.ownerA)
    const loser = await callConfirm(draft.id, payload)
    expectStatus(loser, 409, 'online.loser')
    expect(loser.body).toMatchObject({ code: 'CONFLICT' })
    expect(mockBroadcast).toHaveBeenCalledTimes(1)

    expect(await readOrderUtc(draft.id)).toMatchObject({
      delivery_policy_state: 'accepted',
      delivery_fee: '0.750',
      delivery_decision_revision: 1,
    })
    expect(await orderCounts(draft.id)).toMatchObject({ accept_audits: 1, exception_audits: 0, kitchen_batches: 0 })
  })

  it('keeps one minimum-waiver grant and one private audit when two exception requests compete', async () => {
    const draft = await createOnlineDraft({ belowMinimum: true })
    const waiverKey = crypto.randomUUID()
    const waiverBody: Json = {
      expectedUpdatedAt: draft.updatedAt,
      destination: a1Destination(),
      quotationFingerprint: draft.quote.quoteFingerprint,
      reviewedDeliveryFee: '0.750',
      exception: { types: ['MINIMUM_NOT_MET'], reason: PRIVATE_REASON },
    }
    mockBroadcast.mockClear()

    signIn(f.managerA)
    const first = await callConfirm(draft.id, waiverBody, waiverKey)
    expectStatus(first, 200, 'waiver.first')
    expect(JSON.stringify(first.body)).not.toContain(PRIVATE_REASON)
    expect(first.body.deliveryTerms).toMatchObject({
      deliveryFee: '0.750',
      amountDue: '3.250',
      shortfall: '0.500',
      exceptions: [{
        types: ['MINIMUM_NOT_MET'],
        previousFee: '0.750',
        newFee: null,
        minimumWaiver: { eligibleAmount: '2.500', minimum: '3.000', shortfall: '0.500' },
      }],
    })

    // Competing owner request with a distinct key against the stale draft version.
    signIn(f.ownerA)
    const competing = await callConfirm(draft.id, {
      ...waiverBody,
      reviewedDeliveryFee: '0.250',
      exception: { types: ['MINIMUM_NOT_MET', 'FEE_CHANGE'], reason: 'Competing override', newFee: '0.250' },
    })
    expectStatus(competing, 409, 'waiver.competing')
    expect(competing.body).toMatchObject({ code: 'CONFLICT' })

    // Replaying the winning key after closing returns the exact original answer without a second audit.
    await setFixtureClock(CLOSED_NOW)
    signIn(f.managerA)
    const replay = await callConfirm(draft.id, waiverBody, waiverKey)
    expectStatus(replay, 200, 'waiver.replay')
    expect(replay.body).toEqual(first.body)
    expect(mockBroadcast).toHaveBeenCalledTimes(1)

    expect(await readOrderUtc(draft.id)).toMatchObject({
      delivery_policy_state: 'accepted',
      delivery_fee: '0.750',
      delivery_decision_revision: 1,
    })
    expect(await orderCounts(draft.id)).toMatchObject({ accept_audits: 1, exception_audits: 1 })
    const { rows: [audit] } = await pg.query<{ user_id: string; metadata: Json }>(
      `select user_id, metadata from activity_logs
        where tenant_id = $1 and entity_id = $2 and metadata->>'operation' = 'delivery.exception'`,
      [f.a.tenantId, draft.id],
    )
    expect(audit.user_id).toBe(f.managerA.id)
    expect(audit.metadata).toMatchObject({
      exceptionTypes: ['MINIMUM_NOT_MET'],
      previousFee: '0.750',
      finalFee: '0.750',
      reason: PRIVATE_REASON,
      minimumWaiver: { eligibleAmount: '2.500', minimum: '3.000', shortfall: '0.500' },
    })
  })

  it('rejects another tenant actor reusing an online confirmation idempotency key', async () => {
    const draft = await createOnlineDraft()
    const key = crypto.randomUUID()
    const body: Json = {
      expectedUpdatedAt: draft.updatedAt,
      destination: a1Destination(),
      quotationFingerprint: draft.quote.quoteFingerprint,
      reviewedDeliveryFee: '0.750',
    }
    mockBroadcast.mockClear()

    signIn(f.cashierA)
    expectStatus(await callConfirm(draft.id, body, key), 200, 'online.crossActor.first')

    signIn(f.managerA)
    const reused = await callConfirm(draft.id, body, key)
    expectStatus(reused, 403, 'online.crossActor.reused')
    expect(reused.body).not.toHaveProperty('deliveryTerms')
    expect(mockBroadcast).toHaveBeenCalledTimes(1)
    expect(await orderCounts(draft.id)).toMatchObject({ accept_audits: 1 })
  })

  it('rejects reusing a committed confirmation key against a second order', async () => {
    const firstDraft = await createOnlineDraft()
    const secondDraft = await createOnlineDraft()
    const key = crypto.randomUUID()
    const body: Json = {
      expectedUpdatedAt: firstDraft.updatedAt,
      destination: a1Destination(),
      quotationFingerprint: firstDraft.quote.quoteFingerprint,
      reviewedDeliveryFee: '0.750',
    }
    signIn(f.cashierA)
    expectStatus(await callConfirm(firstDraft.id, body, key), 200, 'online.crossOrder.first')

    const crossOrder = await callConfirm(secondDraft.id, {
      ...body,
      expectedUpdatedAt: secondDraft.updatedAt,
      quotationFingerprint: secondDraft.quote.quoteFingerprint,
    }, key)
    expectStatus(crossOrder, 422, 'online.crossOrder.reused')
    expect(await readOrderUtc(secondDraft.id)).toMatchObject({
      delivery_policy_state: 'draft',
      delivery_fee: null,
      delivery_decision_revision: 0,
    })
    expect(await orderCounts(secondDraft.id)).toMatchObject({ accept_audits: 0 })
    expect(await orderCounts(firstDraft.id)).toMatchObject({ accept_audits: 1 })
  })

  it.each([
    ['reviewedDeliveryFee', (body: Json) => ({ ...body, reviewedDeliveryFee: '1.000' })],
    ['destination notes', (body: Json) => ({ ...body, destination: a1Destination({ notes: 'Leave at lobby' }) })],
    ['exception reason', (body: Json) => ({ ...body, exception: { types: ['MINIMUM_NOT_MET'], reason: 'Different reason' } })],
  ])('rejects reusing a committed confirmation key with a differing %s', async (label, mutate) => {
    const belowMinimum = label === 'exception reason'
    const draft = await createOnlineDraft({ belowMinimum })
    const key = crypto.randomUUID()
    const baseBody: Json = {
      expectedUpdatedAt: draft.updatedAt,
      destination: a1Destination(),
      quotationFingerprint: draft.quote.quoteFingerprint,
      reviewedDeliveryFee: '0.750',
      ...(belowMinimum ? { exception: { types: ['MINIMUM_NOT_MET'], reason: PRIVATE_REASON } } : {}),
    }
    signIn(belowMinimum ? f.managerA : f.cashierA)
    expectStatus(await callConfirm(draft.id, baseBody, key), 200, 'online.changedKey.first:' + label)

    const changed = await callConfirm(draft.id, mutate(baseBody), key)
    expectStatus(changed, 422, 'online.changedKey.reused:' + label)
    expect(JSON.stringify(changed.body)).not.toContain(PRIVATE_REASON)
    expect(await orderCounts(draft.id)).toMatchObject({
      accept_audits: 1,
      exception_audits: belowMinimum ? 1 : 0,
    })
  })

  it('conceals a committed confirmation replay once the actor scope is narrowed away from the branch', async () => {
    const draft = await createOnlineDraft()
    const key = crypto.randomUUID()
    const body: Json = {
      expectedUpdatedAt: draft.updatedAt,
      destination: a1Destination(),
      quotationFingerprint: draft.quote.quoteFingerprint,
      reviewedDeliveryFee: '0.750',
    }
    signIn(f.managerA, f.a, { mode: 'company' })
    const accepted = await callConfirm(draft.id, body, key)
    expectStatus(accepted, 200, 'online.scope.accepted')

    await pg.query(
      "update users set access_mode = 'scoped' where tenant_id = $1 and id = $2",
      [f.a.tenantId, f.managerA.id],
    )
    await pg.query(
      'insert into user_scopes (tenant_id, user_id, branch_id) values ($1, $2, $3)',
      [f.a.tenantId, f.managerA.id, f.a2.branchId],
    )
    try {
      signIn(f.managerA, f.a, { mode: 'scoped' })
      const concealed = await callConfirm(draft.id, body, key)
      expectStatus(concealed, 404, 'online.scope.concealed')
      expect(concealed.body).not.toHaveProperty('deliveryTerms')
    } finally {
      await pg.query('delete from user_scopes where tenant_id = $1 and user_id = $2', [f.a.tenantId, f.managerA.id])
      await pg.query(
        "update users set access_mode = 'company' where tenant_id = $1 and id = $2",
        [f.a.tenantId, f.managerA.id],
      )
    }

    signIn(f.managerA, f.a, { mode: 'company' })
    const replay = await callConfirm(draft.id, body, key)
    expectStatus(replay, 200, 'online.scope.replay')
    expect(replay.body).toEqual(accepted.body)
    expect(await orderCounts(draft.id)).toMatchObject({ accept_audits: 1 })
  })

  it.each(['permission', 'inactive_user'] as const)(
    'refuses an online confirmation replay after %s revocation',
    async (kind) => {
      const draft = await createOnlineDraft()
      const key = crypto.randomUUID()
      const body: Json = {
        expectedUpdatedAt: draft.updatedAt,
        destination: a1Destination(),
        quotationFingerprint: draft.quote.quoteFingerprint,
        reviewedDeliveryFee: '0.750',
      }
      signIn(f.cashierA)
      expectStatus(await callConfirm(draft.id, body, key), 200, 'online.revocation.first:' + kind)

      try {
        if (kind === 'permission') {
          await pg.query(
            "insert into role_permission_overrides (tenant_id, role, permission_key, is_granted) values ($1, 'cashier', 'takeRestaurantOrders', false)",
            [f.a.tenantId],
          )
          invalidatePermissionCache(f.a.tenantId)
          await loadPermissionsForRequest(f.a.tenantId)
        } else {
          await pg.query('update users set is_active = false where tenant_id = $1 and id = $2', [f.a.tenantId, f.cashierA.id])
        }
        const denied = await callConfirm(draft.id, body, key)
        expectStatus(denied, 403, 'online.revocation.denied:' + kind)
        expect(denied.body).not.toHaveProperty('deliveryTerms')
      } finally {
        if (kind === 'inactive_user') {
          await pg.query('update users set is_active = true where tenant_id = $1 and id = $2', [f.a.tenantId, f.cashierA.id])
        }
      }
      expect(await orderCounts(draft.id)).toMatchObject({ accept_audits: 1 })
    },
  )
})

describe('T086 existing-order version contention across competing commitment paths', () => {
  it('blocks a stale send after confirm-delivery accepted the draft', async () => {
    const draft = await createOnlineDraft()
    signIn(f.cashierA)
    const accepted = await callConfirm(draft.id, {
      expectedUpdatedAt: draft.updatedAt,
      destination: a1Destination(),
      quotationFingerprint: draft.quote.quoteFingerprint,
      reviewedDeliveryFee: '0.750',
    })
    expectStatus(accepted, 200, 'contention.confirmBeforeSend.confirm')

    const staleSend = await sendOrder(
      apiRequest('restaurant-orders/' + draft.id + '/send', 'POST', { expectedUpdatedAt: draft.updatedAt }),
      { params: Promise.resolve({ id: draft.id }) },
    )
    const staleSendBody = await readJson(staleSend)
    expectStatus({ status: staleSend.status, body: staleSendBody }, 409, 'contention.confirmBeforeSend.staleSend')
    expect(staleSendBody).toMatchObject({ code: 'CONFLICT' })
    expect(await orderCounts(draft.id)).toMatchObject({ accept_audits: 1, kitchen_batches: 0, submitted_qty: 0 })
  })

  it('blocks a stale confirm-delivery after send committed acceptance and one kitchen batch', async () => {
    const draft = await createOnlineDraft()
    await pg.query(
      'update restaurant_orders set delivery_area_id = $1 where tenant_id = $2 and id = $3',
      [f.areas.a1Active!.id, f.a.tenantId, draft.id],
    )
    const { updated_at: freshVersion } = await readOrderUtc(draft.id)

    signIn(f.cashierA)
    const sent = await sendOrder(
      apiRequest('restaurant-orders/' + draft.id + '/send', 'POST', { expectedUpdatedAt: freshVersion.toISOString() }),
      { params: Promise.resolve({ id: draft.id }) },
    )
    const sentBody = await readJson(sent)
    expectStatus({ status: sent.status, body: sentBody }, 200, 'contention.sendBeforeConfirm.send')
    expect(sentBody).toMatchObject({ sentQuantity: 5 })

    const staleConfirm = await callConfirm(draft.id, {
      expectedUpdatedAt: freshVersion.toISOString(),
      destination: a1Destination(),
      quotationFingerprint: draft.quote.quoteFingerprint,
      reviewedDeliveryFee: '0.750',
    })
    expectStatus(staleConfirm, 409, 'contention.sendBeforeConfirm.staleConfirm')
    expect(staleConfirm.body).toMatchObject({ code: 'CONFLICT' })
    expect(await readOrderUtc(draft.id)).toMatchObject({
      delivery_policy_state: 'accepted',
      delivery_fee: '0.750',
      delivery_decision_revision: 1,
    })
    expect(await orderCounts(draft.id)).toMatchObject({ accept_audits: 1, kitchen_batches: 1, submitted_qty: 5 })
  })

  it('blocks a stale confirm-delivery after split confirmation accepted and allocated the draft', async () => {
    const draft = await createOnlineDraft()
    await pg.query(
      'update restaurant_orders set delivery_area_id = $1 where tenant_id = $2 and id = $3',
      [f.areas.a1Active!.id, f.a.tenantId, draft.id],
    )
    const { updated_at: freshVersion } = await readOrderUtc(draft.id)
    signIn(f.cashierA)

    const preview = await readJson(await splitOrder(
      apiRequest('restaurant-orders/' + draft.id + '/split', 'POST', {
        action: 'preview',
        expectedUpdatedAt: freshVersion.toISOString(),
        mode: 'equal',
        partCount: 2,
      }),
      { params: Promise.resolve({ id: draft.id }) },
    ))
    expect(preview.combinedTotal).toBe('6.750')

    const splitConfirmed = await splitOrder(
      apiRequest('restaurant-orders/' + draft.id + '/split', 'POST', {
        action: 'confirm',
        expectedUpdatedAt: freshVersion.toISOString(),
        mode: 'equal',
        partCount: 2,
        previewDigest: preview.previewDigest,
      }),
      { params: Promise.resolve({ id: draft.id }) },
    )
    expectStatus({ status: splitConfirmed.status, body: await readJson(splitConfirmed) }, 200, 'contention.splitBeforeConfirm.split')

    const staleConfirm = await callConfirm(draft.id, {
      expectedUpdatedAt: freshVersion.toISOString(),
      destination: a1Destination(),
      quotationFingerprint: draft.quote.quoteFingerprint,
      reviewedDeliveryFee: '0.750',
    })
    expectStatus(staleConfirm, 409, 'contention.splitBeforeConfirm.staleConfirm')
    expect(staleConfirm.body).toMatchObject({ code: 'CONFLICT' })
    expect(await orderCounts(draft.id)).toMatchObject({ accept_audits: 1, split_parts: 2 })
  })

  it.each(['confirm_first', 'takeaway_first'] as const)(
    'serializes confirm-delivery against takeaway conversion (%s)',
    async (order) => {
      const draft = await createOnlineDraft()
      const confirmBody: Json = {
        expectedUpdatedAt: draft.updatedAt,
        destination: a1Destination(),
        quotationFingerprint: draft.quote.quoteFingerprint,
        reviewedDeliveryFee: '0.750',
      }
      signIn(f.cashierA)

      if (order === 'confirm_first') {
        expectStatus(await callConfirm(draft.id, confirmBody), 200, 'contention.takeaway.confirmFirst.confirm')
        const staleConvert = await callPutOrder(draft.id, {
          expectedUpdatedAt: draft.updatedAt,
          orderType: 'takeaway',
        })
        expectStatus(staleConvert, 409, 'contention.takeaway.confirmFirst.staleConvert')
        expect(staleConvert.body).toMatchObject({ code: 'CONFLICT' })
        expect(await readOrderUtc(draft.id)).toMatchObject({
          order_type: 'delivery',
          delivery_policy_state: 'accepted',
          delivery_fee: '0.750',
        })
        expect(await orderCounts(draft.id)).toMatchObject({ accept_audits: 1 })
      } else {
        expectStatus(await callPutOrder(draft.id, {
          expectedUpdatedAt: draft.updatedAt,
          orderType: 'takeaway',
        }), 200, 'contention.takeaway.takeawayFirst.convert')
        const staleConfirm = await callConfirm(draft.id, confirmBody)
        expectStatus(staleConfirm, 409, 'contention.takeaway.takeawayFirst.staleConfirm')
        expect(staleConfirm.body).toMatchObject({ error: 'Order is not a delivery order' })
        expect(await readOrderUtc(draft.id)).toMatchObject({
          order_type: 'takeaway',
          delivery_policy_state: 'unclassified',
          delivery_fee: '0.000',
        })
        expect(await orderCounts(draft.id)).toMatchObject({ accept_audits: 0 })
      }
    },
  )

  it('rejects confirm-delivery holding a version superseded by resume, then succeeds on the resumed version', async () => {
    const draft = await createOnlineDraft()
    signIn(f.cashierA)
    const resumed = await readJson(await resumeOrder(
      apiRequest('restaurant-orders/' + draft.id + '/resume', 'POST', {
        branchId: f.a1.branchId,
        expectedUpdatedAt: draft.updatedAt,
      }),
      { params: Promise.resolve({ id: draft.id }) },
    ))
    const resumedVersion = String(resumed.updatedAt)
    const baseConfirm: Json = {
      destination: a1Destination(),
      quotationFingerprint: draft.quote.quoteFingerprint,
      reviewedDeliveryFee: '0.750',
    }
    const stale = await callConfirm(draft.id, { ...baseConfirm, expectedUpdatedAt: draft.updatedAt })
    expectStatus(stale, 409, 'contention.resume.stale')
    expect(stale.body).toMatchObject({ code: 'CONFLICT' })
    expect(await orderCounts(draft.id)).toMatchObject({ accept_audits: 0 })

    const accepted = await callConfirm(draft.id, { ...baseConfirm, expectedUpdatedAt: resumedVersion })
    expectStatus(accepted, 200, 'contention.resume.accepted')
    expect(await orderCounts(draft.id)).toMatchObject({ accept_audits: 1 })
  })

  it('preserves dispatch state against a stale header tip update on an accepted order', async () => {
    const draft = await createOnlineDraft()
    signIn(f.cashierA)
    const accepted = await callConfirm(draft.id, {
      expectedUpdatedAt: draft.updatedAt,
      destination: a1Destination(),
      quotationFingerprint: draft.quote.quoteFingerprint,
      reviewedDeliveryFee: '0.750',
    })
    const version = String(accepted.body.updatedAt)

    signIn(f.managerA)
    const dispatched = await callPutOrder(draft.id, {
      expectedUpdatedAt: version,
      deliveryStatus: 'dispatched',
      driverName: 'Ali',
    })
    expectStatus(dispatched, 200, 'contention.dispatchTip.dispatched')

    signIn(f.cashierA)
    const staleTip = await callPutOrder(draft.id, {
      expectedUpdatedAt: version,
      tipAmount: '0.500',
    })
    expectStatus(staleTip, 409, 'contention.dispatchTip.staleTip')
    expect(staleTip.body).toMatchObject({ code: 'CONFLICT' })
    expect(await readOrderUtc(draft.id)).toMatchObject({
      delivery_status: 'dispatched',
      driver_name: 'Ali',
      tip_amount: '0.000',
      delivery_fee: '0.750',
    })
  })

  it('preserves an added line against a stale dispatch command on an accepted order', async () => {
    const draft = await createOnlineDraft()
    signIn(f.cashierA)
    const accepted = await callConfirm(draft.id, {
      expectedUpdatedAt: draft.updatedAt,
      destination: a1Destination(),
      quotationFingerprint: draft.quote.quoteFingerprint,
      reviewedDeliveryFee: '0.750',
    })
    const version = String(accepted.body.updatedAt)

    const added = await addOrderItem(
      apiRequest('restaurant-orders/' + draft.id + '/items', 'POST', {
        expectedUpdatedAt: version,
        itemId: f.a1.items.fattoush.id,
        quantity: 1,
        unitPrice: '1.000',
        modifiers: [],
      }),
      { params: Promise.resolve({ id: draft.id }) },
    )
    expectStatus({ status: added.status, body: await readJson(added) }, 200, 'contention.lineDispatch.added')

    signIn(f.managerA)
    const staleDispatch = await callPutOrder(draft.id, {
      expectedUpdatedAt: version,
      deliveryStatus: 'dispatched',
      driverName: 'Late',
    })
    expectStatus(staleDispatch, 409, 'contention.lineDispatch.staleDispatch')
    expect(staleDispatch.body).toMatchObject({ code: 'CONFLICT' })
    expect(await readOrderUtc(draft.id)).toMatchObject({
      delivery_status: 'pending',
      driver_name: null,
      subtotal: '7.000',
      total: '7.000',
      delivery_fee: '0.750',
    })
  })

  it('rejects a stale line withdrawal after a competing quantity edit advanced the version', async () => {
    const draft = await createOnlineDraft()
    signIn(f.cashierA)
    const accepted = await callConfirm(draft.id, {
      expectedUpdatedAt: draft.updatedAt,
      destination: a1Destination(),
      quotationFingerprint: draft.quote.quoteFingerprint,
      reviewedDeliveryFee: '0.750',
    })
    const version = String(accepted.body.updatedAt)
    const fattoushLine = draft.items.find((item) => item.itemId === f.a1.items.fattoush.id)!

    const bumped = await updateOrderItem(
      apiRequest('restaurant-orders/' + draft.id + '/items/' + fattoushLine.id, 'PUT', {
        expectedUpdatedAt: version,
        quantity: 2,
      }),
      { params: Promise.resolve({ id: draft.id, itemId: fattoushLine.id }) },
    )
    expectStatus({ status: bumped.status, body: await readJson(bumped) }, 200, 'contention.lineEdit.bumped')

    const staleReduction = await updateOrderItem(
      apiRequest('restaurant-orders/' + draft.id + '/items/' + fattoushLine.id, 'PUT', {
        expectedUpdatedAt: version,
        quantity: 0,
      }),
      { params: Promise.resolve({ id: draft.id, itemId: fattoushLine.id }) },
    )
    const staleReductionBody = await readJson(staleReduction)
    expectStatus({ status: staleReduction.status, body: staleReductionBody }, 409, 'contention.lineEdit.staleReduction')
    expect(staleReductionBody).toMatchObject({ code: 'CONFLICT' })
    const { rows: [line] } = await pg.query<{ quantity: number }>(
      'select quantity from restaurant_order_items where tenant_id = $1 and id = $2',
      [f.a.tenantId, fattoushLine.id],
    )
    expect(line.quantity).toBe(2)
  })

  it('settles an accepted delivery once across stale version, refreshed version and competing keys', async () => {
    const draft = await createOnlineDraft()
    signIn(f.cashierA)
    const accepted = await callConfirm(draft.id, {
      expectedUpdatedAt: draft.updatedAt,
      destination: a1Destination(),
      quotationFingerprint: draft.quote.quoteFingerprint,
      reviewedDeliveryFee: '0.750',
    })
    const acceptedVersion = String(accepted.body.updatedAt)

    const sent = await readJson(await sendOrder(
      apiRequest('restaurant-orders/' + draft.id + '/send', 'POST', { expectedUpdatedAt: acceptedVersion }),
      { params: Promise.resolve({ id: draft.id }) },
    ))
    const sentVersion = String((sent.order as Json).updatedAt)

    const stalePay = await createSale(
      apiRequest('sales', 'POST', await saleRequestBody(draft.id, acceptedVersion)),
    )
    const stalePayBody = await readJson(stalePay)
    expectStatus({ status: stalePay.status, body: stalePayBody }, 409, 'contention.sale.stalePay')
    expect(stalePayBody).toMatchObject({ code: 'CONFLICT' })

    const saleBody = await saleRequestBody(draft.id, sentVersion)
    const winKey = crypto.randomUUID()
    const firstSale = await createSale(apiRequest('sales', 'POST', saleBody, winKey))
    const saleJson = await readJson(firstSale)
    expectStatus({ status: firstSale.status, body: saleJson }, 200, 'contention.sale.firstSale')

    const competingPay = await createSale(apiRequest('sales', 'POST', saleBody, crypto.randomUUID()))
    expectStatus({ status: competingPay.status, body: await readJson(competingPay) }, 409, 'contention.sale.competingPay')

    const replaySale = await createSale(apiRequest('sales', 'POST', saleBody, winKey))
    const replaySaleBody = await readJson(replaySale)
    expectStatus({ status: replaySale.status, body: replaySaleBody }, 200, 'contention.sale.replaySale')
    expect(replaySaleBody.id).toBe(saleJson.id)

    expect(await orderCounts(draft.id)).toMatchObject({
      accept_audits: 1,
      kitchen_batches: 1,
      submitted_qty: 5,
      sales: 1,
      payments: 1,
    })
    const { rows: [sale] } = await pg.query<{ delivery_fee_charged: string; total: string }>(
      'select delivery_fee_charged, total from sales where tenant_id = $1 and id = $2',
      [f.a.tenantId, saleJson.id],
    )
    expect(sale).toEqual({ delivery_fee_charged: '0.750', total: '6.750' })
  })
})

describe('T086 stale policy edits and policy-vs-acceptance races', () => {
  it('lets one policy publication win when two managers submit the same expectedRevision', async () => {
    signIn(f.managerA)
    const winner = await callPolicyPut(f.a1.branchId, policyPayload(3, '1.000'))
    expectStatus(winner, 200, 'policy.winner')
    expect(winner.body).toMatchObject({ revision: 4, isActive: true })

    signIn(f.ownerA)
    const loser = await callPolicyPut(f.a1.branchId, policyPayload(3, '1.500'))
    expectStatus(loser, 409, 'policy.loser')
    expect(loser.body).toMatchObject({ code: 'CONFLICT', currentRevision: 4 })

    const { rows: [policy] } = await pg.query<{ revision: number }>(
      'select revision from restaurant_delivery_policies where tenant_id = $1 and branch_id = $2',
      [f.a.tenantId, f.a1.branchId],
    )
    const { rows: [area] } = await pg.query<{ fee: string }>(
      'select fee from restaurant_delivery_areas where tenant_id = $1 and id = $2',
      [f.a.tenantId, f.areas.a1Active!.id],
    )
    expect(policy.revision).toBe(4)
    expect(area.fee).toBe('1.000')
  })

  it('requires re-confirmation after a real tariff route update supersedes the quoted fee', async () => {
    const draft = await createOnlineDraft()
    signIn(f.managerA)
    expectStatus(await callPolicyPut(f.a1.branchId, policyPayload(3, '1.000')), 200, 'policy.tariff.update')

    signIn(f.cashierA)
    const changed = await callConfirm(draft.id, {
      expectedUpdatedAt: draft.updatedAt,
      destination: a1Destination(),
      quotationFingerprint: draft.quote.quoteFingerprint,
      reviewedDeliveryFee: '0.750',
    })
    expectStatus(changed, 409, 'policy.tariff.staleConfirm')
    expect(changed.body).toMatchObject({
      code: 'DELIVERY_QUOTE_CHANGED',
      previousDeliveryFee: '0.750',
      deliveryFee: '1.000',
      policyRevision: 4,
    })
    expect(await readOrderUtc(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null })
    expect(await orderCounts(draft.id)).toMatchObject({ accept_audits: 0 })

    const freshQuote = await readJson(await quoteDelivery(apiRequest('restaurant-orders/delivery-quote', 'POST', {
      orderId: draft.id,
      destination: a1Destination(),
    })))
    const accepted = await callConfirm(draft.id, {
      expectedUpdatedAt: draft.updatedAt,
      destination: a1Destination(),
      quotationFingerprint: freshQuote.quoteFingerprint,
      reviewedDeliveryFee: '1.000',
    })
    expectStatus(accepted, 200, 'policy.tariff.accepted')
    expect(accepted.body).toMatchObject({ deliveryPolicyState: 'accepted', deliveryFee: '1.000', deliveryPolicyRevision: 4 })
    expect(await orderCounts(draft.id)).toMatchObject({ accept_audits: 1 })
  })

  it('refuses a governed quote after real policy deactivation and accepts an explicit manual re-quote', async () => {
    const draft = await createOnlineDraft()
    signIn(f.managerA)
    expectStatus(await callPolicyPut(f.a1.branchId, policyPayload(3, '0.750', false)), 200, 'policy.deactivate.update')

    signIn(f.cashierA)
    const staleGoverned = await callConfirm(draft.id, {
      expectedUpdatedAt: draft.updatedAt,
      destination: a1Destination(),
      quotationFingerprint: draft.quote.quoteFingerprint,
      reviewedDeliveryFee: '0.750',
    })
    expectStatus(staleGoverned, 409, 'policy.deactivate.staleGoverned')
    expect(staleGoverned.body).toMatchObject({ code: 'DELIVERY_QUOTE_CHANGED', policyMode: 'manual' })
    expect(await readOrderUtc(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null })

    const manualDestination = { address: A1_ADDRESS, phone: A1_PHONE, notes: null }
    const manualQuote = await readJson(await quoteDelivery(apiRequest('restaurant-orders/delivery-quote', 'POST', {
      orderId: draft.id,
      destination: manualDestination,
      manualFee: '0.600',
    })))
    expect(manualQuote).toMatchObject({ policyMode: 'manual', deliveryFee: '0.600' })
    const accepted = await callConfirm(draft.id, {
      expectedUpdatedAt: draft.updatedAt,
      destination: manualDestination,
      quotationFingerprint: manualQuote.quoteFingerprint,
      reviewedDeliveryFee: '0.600',
    })
    expectStatus(accepted, 200, 'policy.deactivate.manualAccepted')
    expect(accepted.body).toMatchObject({ deliveryPolicyState: 'manual', deliveryFee: '0.600', deliveryPolicyRevision: null })
    expect(await orderCounts(draft.id)).toMatchObject({ accept_audits: 1 })
  })
})

describe('T086 offline draft replay, differing committed payload, identity and authorization', () => {
  it('replays a confirmed draft identically after cutoff, closing and idempotency-cache expiry', async () => {
    const draft = makeOfflineDraft(regA1, f.areas.a1Active!.id)
    mockBroadcast.mockClear()

    const first = await syncDraft(regA1, grantCashierA1, draft)
    expectStatus(first, 200, 'offline.replay.first')
    expect(first.body).toMatchObject({
      outcome: 'CONFIRMED',
      clientOrderId: draft.clientOrderId,
      deliveryFee: '0.750',
      amountDue: '6.750',
      kitchen: { state: 'sent', sentQuantity: 5 },
    })
    expect(mockBroadcast).toHaveBeenCalledTimes(2)

    await pg.query('delete from idempotency_keys')
    await setFixtureClock(CUTOFF_NOW)
    const afterCutoff = await syncDraft(regA1, grantCashierA1, draft)
    expectStatus(afterCutoff, 200, 'offline.replay.afterCutoff')
    expect(afterCutoff.body).toEqual(first.body)

    await setFixtureClock(CLOSED_NOW)
    const afterClose = await syncDraft(regA1, grantCashierA1, draft)
    expectStatus(afterClose, 200, 'offline.replay.afterClose')
    expect(afterClose.body).toEqual(first.body)
    expect(mockBroadcast).toHaveBeenCalledTimes(2)

    expect(await orderCounts(String(first.body.orderId))).toMatchObject({
      accept_audits: 1,
      exception_audits: 0,
      kitchen_batches: 1,
      submitted_qty: 5,
    })
  })

  it('keeps the original offline confirmation replay immutable after subsequent dispatch mutations', async () => {
    const draft = makeOfflineDraft(regA1, f.areas.a1Active!.id)
    const first = await syncDraft(regA1, grantCashierA1, draft)
    expectStatus(first, 200, 'offline.dispatchReplay.first')
    const orderId = String(first.body.orderId)
    const originalVersion = String(first.body.updatedAt)

    signIn(f.managerA)
    const dispatched = await callPutOrder(orderId, {
      expectedUpdatedAt: originalVersion,
      deliveryStatus: 'dispatched',
      driverName: 'Tariq',
    })
    expectStatus(dispatched, 200, 'offline.dispatchReplay.dispatched')
    mockBroadcast.mockClear()

    const replay = await syncDraft(regA1, grantCashierA1, draft)
    expectStatus(replay, 200, 'offline.dispatchReplay.replay')
    expect(replay.body).toEqual(first.body)
    expect(replay.body.updatedAt).toBe(originalVersion)
    expect(mockBroadcast).not.toHaveBeenCalled()

    const persisted = await readOrderUtc(orderId)
    expect(persisted.delivery_status).toBe('dispatched')
    expect(persisted.driver_name).toBe('Tariq')
    expect(persisted.updated_at.toISOString()).not.toBe(originalVersion)
    expect(await orderCounts(orderId)).toMatchObject({ kitchen_batches: 1, submitted_qty: 5, accept_audits: 1 })
  })

  it.each([
    ['localRevision', (draft: OfflineDraftPayload) => ({ ...draft, localRevision: 2 })],
    ['item quantity', (draft: OfflineDraftPayload) => ({
      ...draft,
      items: [{ ...draft.items[0], quantity: 5 }, draft.items[1]],
    })],
    ['destination address', (draft: OfflineDraftPayload) => ({
      ...draft,
      destination: { ...draft.destination, address: 'Block 9, Street 9' },
    })],
    ['destination areaId', (draft: OfflineDraftPayload) => ({
      ...draft,
      destination: { ...draft.destination, areaId: f.areas.a1Inactive!.id },
    })],
    ['tipAmount', (draft: OfflineDraftPayload) => ({ ...draft, tipAmount: '0.500' })],
    ['provisionalTotal', (draft: OfflineDraftPayload) => ({ ...draft, provisionalTotal: '7.000' })],
    ['discount', (draft: OfflineDraftPayload) => ({
      ...draft,
      discountType: 'fixed' as const,
      discountValue: '0.500',
      discountReason: 'Competing promo',
    })],
  ])('rejects reusing a committed offline draft key with a differing %s', async (label, mutate) => {
    const draft = makeOfflineDraft(regA1, f.areas.a1Active!.id)
    const first = await syncDraft(regA1, grantCashierA1, draft)
    expectStatus(first, 200, 'offline.mutatedKey.first:' + label)
    const orderId = String(first.body.orderId)
    mockBroadcast.mockClear()

    const conflict = await syncDraft(regA1, grantCashierA1, mutate(draft))
    expectStatus(conflict, 409, 'offline.mutatedKey.conflict:' + label)
    expect(conflict.body).toEqual({ error: 'COMMAND_CHANGED' })
    expect(mockBroadcast).not.toHaveBeenCalled()

    expect(await orderCounts(orderId)).toMatchObject({ accept_audits: 1, kitchen_batches: 1, submitted_qty: 5 })
    expect(await readOrderUtc(orderId)).toMatchObject({ delivery_fee: '0.750', delivery_address: A1_ADDRESS })
  })

  it.each(['mismatch', 'uppercase'] as const)(
    'rejects offline confirmation when Idempotency-Key header has %s relative to clientOrderId',
    async (kind) => {
      const draft = makeOfflineDraft(regA1, f.areas.a1Active!.id)
      const headerKey = kind === 'mismatch' ? randomUUID() : draft.clientOrderId.toUpperCase()
      const refused = await syncDraft(regA1, grantCashierA1, draft, { idempotencyKey: headerKey })
      expectStatus(refused, 409, 'offline.headerKey:' + kind)
      expect(refused.body).toEqual({ error: 'COMMAND_CHANGED' })
      const { rows } = await pg.query(
        'select id from restaurant_orders where tenant_id = $1 and client_order_id = $2',
        [f.a.tenantId, draft.clientOrderId],
      )
      expect(rows).toEqual([])
    },
  )

  it('rejects another authorized actor on the same device replaying a committed draft key', async () => {
    const draft = makeOfflineDraft(regA1, f.areas.a1Active!.id)
    const first = await syncDraft(regA1, grantCashierA1, draft)
    expectStatus(first, 200, 'offline.otherActor.first')
    mockBroadcast.mockClear()

    const hijacked = await syncDraft(regA1, grantManagerA1, draft)
    expectStatus(hijacked, 409, 'offline.otherActor.hijacked')
    expect(hijacked.body).toEqual({ error: 'COMMAND_CHANGED' })
    expect(mockBroadcast).not.toHaveBeenCalled()
    expect(await orderCounts(String(first.body.orderId))).toMatchObject({ accept_audits: 1, kitchen_batches: 1, submitted_qty: 5 })
  })

  it('rejects the same actor on a second enrolled device replaying a committed draft key', async () => {
    const draft = makeOfflineDraft(regA1, f.areas.a1Active!.id)
    const first = await syncDraft(regA1, grantCashierA1, draft)
    expectStatus(first, 200, 'offline.otherDevice.first')
    mockBroadcast.mockClear()

    const otherDevice = await syncDraft(regA1Second, grantCashierA1Second, {
      ...draft,
      deviceId: regA1Second.deviceId,
    })
    expectStatus(otherDevice, 409, 'offline.otherDevice.conflict')
    expect(otherDevice.body).toEqual({ error: 'COMMAND_CHANGED' })
    expect(mockBroadcast).not.toHaveBeenCalled()
    expect(await orderCounts(String(first.body.orderId))).toMatchObject({ accept_audits: 1, kitchen_batches: 1, submitted_qty: 5 })
  })

  it.each(['revoked_grant', 'unassigned_profile', 'waiter_role'] as const)(
    'refuses offline confirmation replay under %s without disclosing the committed result',
    async (kind) => {
      const draft = makeOfflineDraft(regA1, f.areas.a1Active!.id)
      const first = await syncDraft(regA1, grantCashierA1, draft)
      expectStatus(first, 200, 'offline.refusal.first:' + kind)
      mockBroadcast.mockClear()

      try {
        if (kind === 'revoked_grant') {
          await pg.query(
            `update pos_offline_grants
                set revoked_at = $4::timestamptz,
                    revoked_by = $2,
                    revocation_reason = 'Lost device'
              where tenant_id = $1 and id = $3`,
            [f.a.tenantId, f.ownerA.id, grantCashierA1.grantId, OPEN_NOW.toISOString()],
          )
        } else if (kind === 'unassigned_profile') {
          await pg.query(
            'delete from pos_profile_users where tenant_id = $1 and pos_profile_id = $2 and user_id = $3',
            [f.a.tenantId, f.a1.posProfileId, f.cashierA.id],
          )
        } else {
          await pg.query(
            "update users set role = 'waiter' where tenant_id = $1 and id = $2",
            [f.a.tenantId, f.cashierA.id],
          )
        }

        const denied = await syncDraft(
          regA1,
          grantCashierA1,
          draft,
          kind === 'waiter_role' ? { role: 'waiter' } : {},
        )
        expectStatus(denied, 403, 'offline.refusal.denied:' + kind)
        expect(denied.body).not.toHaveProperty('orderId')
        expect(denied.body).not.toHaveProperty('orderNo')
        expect(mockBroadcast).not.toHaveBeenCalled()
      } finally {
        if (kind === 'revoked_grant') {
          await pg.query(
            'update pos_offline_grants set revoked_at = null, revoked_by = null, revocation_reason = null where tenant_id = $1 and id = $2',
            [f.a.tenantId, grantCashierA1.grantId],
          )
        } else if (kind === 'unassigned_profile') {
          await pg.query(
            'insert into pos_profile_users (tenant_id, pos_profile_id, user_id) values ($1, $2, $3) on conflict do nothing',
            [f.a.tenantId, f.a1.posProfileId, f.cashierA.id],
          )
        } else {
          await pg.query(
            "update users set role = 'cashier' where tenant_id = $1 and id = $2",
            [f.a.tenantId, f.cashierA.id],
          )
        }
      }
      expect(await orderCounts(String(first.body.orderId))).toMatchObject({ accept_audits: 1, kitchen_batches: 1, submitted_qty: 5 })
    },
  )

  it('isolates committed draft keys between tenants without disclosing tenant A results', async () => {
    const draftA = makeOfflineDraft(regA1, f.areas.a1Active!.id)
    const firstA = await syncDraft(regA1, grantCashierA1, draftA)
    expectStatus(firstA, 200, 'offline.tenantIsolation.firstA')
    const orderIdA = String(firstA.body.orderId)

    // Foreign tenant trying to reference tenant A's draft key, area and item is rejected without disclosure.
    const foreignRef = await syncDraft(regB1, grantCashierB1, makeOfflineDraft(regB1, f.areas.a1Active!.id, {
      clientOrderId: draftA.clientOrderId,
      items: draftA.items,
    }))
    expectStatus(foreignRef, 200, 'offline.tenantIsolation.foreignRef')
    expect(foreignRef.body.outcome).toBe('REJECTED')
    expect(foreignRef.body).not.toHaveProperty('orderId')

    // Foreign tenant with its own valid scope using the same UUID commits independently in tenant B.
    const foreignOwn = await syncDraft(regB1, grantCashierB1, makeOfflineDraft(regB1, f.areas.b1Active!.id, {
      clientOrderId: draftA.clientOrderId,
    }))
    expectStatus(foreignOwn, 200, 'offline.tenantIsolation.foreignOwn')
    expect(foreignOwn.body).toMatchObject({ outcome: 'CONFIRMED', deliveryFee: '0.900', amountDue: '6.900' })
    expect(foreignOwn.body.orderId).not.toBe(orderIdA)

    expect(await orderCounts(orderIdA, f.a.tenantId)).toMatchObject({ accept_audits: 1, kitchen_batches: 1, submitted_qty: 5 })
    expect(await orderCounts(String(foreignOwn.body.orderId), f.b.tenantId)).toMatchObject({
      accept_audits: 1,
      kitchen_batches: 1,
      submitted_qty: 5,
    })
  })

  it('rejects offline draft confirmation when an online order already occupies clientOrderId', async () => {
    const draft = makeOfflineDraft(regA1, f.areas.a1Active!.id)
    const existingId = randomUUID()
    await pg.query(
      `insert into restaurant_orders
         (id, tenant_id, branch_id, order_no, client_order_id, order_type, status,
          delivery_policy_state, delivery_fee, created_by)
       values ($1, $2, $3, $4, $5, 'delivery', 'open', 'draft', null, $6)`,
      [existingId, f.a.tenantId, f.a1.branchId, 'ONL-' + existingId.slice(0, 8), draft.clientOrderId, f.cashierA.id],
    )
    mockBroadcast.mockClear()

    const refused = await syncDraft(regA1, grantCashierA1, draft)
    expectStatus(refused, 409, 'offline.onlineOrderConflict')
    expect(refused.body).toEqual({ error: 'COMMAND_CHANGED' })
    expect(mockBroadcast).not.toHaveBeenCalled()
    expect(await readOrderUtc(existingId)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null })
    expect(await orderCounts(existingId)).toMatchObject({ accept_audits: 0, kitchen_batches: 0 })
  })

  it('blocks offline draft confirmation when an unresolved offline payment action shares the draft key', async () => {
    const draft = makeOfflineDraft(regA1, f.areas.a1Active!.id)
    await pg.query(
      `insert into pos_offline_actions
         (id, tenant_id, branch_id, device_id, grant_id, user_id, pos_profile_id,
          pos_opening_entry_id, warehouse_id, client_order_id, device_sequence,
          idempotency_key, operation, origin, command_digest, request_body, depends_on,
          snapshot_id, captured_at, state, currency, amount, cash_retained, offline_receipt_no)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1, $11, 'sale.create', 'offline',
               $12, '{}'::jsonb, '[]'::jsonb, $13, $14::timestamptz, 'prepared_uncertain',
               'KWD', '6.750', '6.750', $15)`,
      [
        randomUUID(), f.a.tenantId, f.a1.branchId, regA1.deviceId, grantCashierA1.grantId,
        f.cashierA.id, f.a1.posProfileId, f.a1.openingEntryId, f.a1.warehouseId, draft.clientOrderId,
        randomUUID(), sha256(draft.clientOrderId), randomUUID(), GRANT_ISSUED_AT,
        'OFF-' + regA1.receiptPrefix + '-00000001',
      ],
    )
    mockBroadcast.mockClear()

    const refused = await syncDraft(regA1, grantCashierA1, draft)
    expectStatus(refused, 200, 'offline.pendingPayment')
    expect(refused.body).toEqual({ outcome: 'REJECTED', code: 'PAYMENT_VERIFICATION_PENDING' })
    expect(mockBroadcast).not.toHaveBeenCalled()
    const { rows } = await pg.query(
      'select id from restaurant_orders where tenant_id = $1 and client_order_id = $2',
      [f.a.tenantId, draft.clientOrderId],
    )
    expect(rows).toEqual([])
  })
})
