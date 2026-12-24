/** @jest-environment node */
/**
 * Cross-tenant and cross-branch isolation for delivery zones, fees and hours
 * (spec 020, task T087; AC-074, AC-093, AC-094, AC-095).
 *
 * Covers actual route boundaries not already asserted by migration RLS
 * (restaurant-delivery-policy-rls.pglite.test.ts) or dispatch role matrices
 * (restaurant-delivery-dispatch.pglite.test.ts):
 * - ordering areas, quotations and foreign reference rejection
 * - accepted order reads, confirmation identity, replay and resume concealment
 * - ordinary list counts/projections, settled receipt evidence and report routes
 * - real post-commit broadcast scoping without private field leakage
 * - offline register snapshot/partition isolation and shared draft-key replay
 * - company-restricted activity-log access and diagnostic privacy
 */
import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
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
import { logError, logWarning } from '@/lib/ai/error-logger'
import { signed } from '@/lib/pos/offline/signing'
import { capturePrintContext, createPrintFormatting } from '@/lib/print/print-context'
import { receiptDocument } from '@/lib/print/saved-receipt'
import type { BroadcastMessage } from '@/lib/websocket/broadcast'

let pg: PGlite

jest.mock('@/lib/db/pool', () => {
  function pool() {
    const clients = pgliteAsPool(pg)
    return {
      ...clients,
      query: async (q: string, v?: unknown[]) => (await clients.connect()).query(q, v),
    }
  }
  return { getSharedPool: pool, getTenantPool: pool, closeSharedPool: jest.fn() }
})
jest.mock('@/lib/auth', () => ({
  get resolveUserIdRequired() {
    return jest.requireActual('@/lib/auth/resolve-user').resolveUserIdRequired
  },
  get resolveUserId() {
    return jest.requireActual('@/lib/auth/resolve-user').resolveUserId
  },
  authWithCompany: jest.fn(),
}))
jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  invalidateStorageCache: jest.fn(),
}))
jest.mock('@/lib/utils/activity-log', () => ({
  ...jest.requireActual('@/lib/utils/activity-log'),
  logActivity: jest.fn(),
}))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn() }))
jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))
jest.mock('@/lib/notifications/auto-trigger', () => ({ triggerNotification: jest.fn(async () => undefined) }))

import { GET as getPolicy, PUT as putPolicy } from '@/app/api/branches/[id]/delivery-policy/route'
import { GET as getDeliveryAreas } from '@/app/api/restaurant-orders/delivery-areas/route'
import { POST as quoteDelivery } from '@/app/api/restaurant-orders/delivery-quote/route'
import { GET as listOrders, POST as createOrder } from '@/app/api/restaurant-orders/route'
import { GET as getOrder, PUT as updateOrder } from '@/app/api/restaurant-orders/[id]/route'
import { POST as confirmDelivery } from '@/app/api/restaurant-orders/[id]/confirm-delivery/route'
import { POST as resumeOrder } from '@/app/api/restaurant-orders/[id]/resume/route'
import { POST as sendOrder } from '@/app/api/restaurant-orders/[id]/send/route'
import { GET as getSale } from '@/app/api/sales/[id]/route'
import { GET as getPosDailySummary } from '@/app/api/pos-daily-summary/route'
import { GET as getDailySalesReport } from '@/app/api/reports/daily-sales/route'
import { GET as getSalesSummaryReport } from '@/app/api/reports/sales-summary/route'
import { GET as getActivityLogs } from '@/app/api/activity-logs/route'
import { POST as issueChallenge } from '@/app/api/pos/offline/challenges/route'
import { POST as downloadSnapshot } from '@/app/api/pos/offline/snapshot/route'
import { POST as confirmOfflineDraft } from '@/app/api/pos/offline/delivery-drafts/confirm/route'

const REAL_NOW_MS = Date.now()
function chooseOpenIso(): string {
  const candidate = new Date(REAL_NOW_MS)
  candidate.setUTCHours(12, 0, 0, 0)
  // Keep fake Date.now() strictly ahead of real PostgreSQL now() so the
  // AFTER INSERT challenge-expiry trigger (0171) does not delete fresh rows.
  if (candidate.getTime() <= REAL_NOW_MS + 3_600_000) {
    candidate.setUTCDate(candidate.getUTCDate() + 1)
  }
  // Avoid the fixture's dated closure on 2026-12-31.
  if (candidate.toISOString().slice(0, 10) === '2026-12-31') {
    candidate.setUTCDate(candidate.getUTCDate() + 1)
  }
  return candidate.toISOString()
}
const OPEN_ISO = chooseOpenIso() // 15:00 Asia/Kuwait (cutoff 22:30, close 23:00)
const OPEN_MS = Date.parse(OPEN_ISO)
const REPORT_DATE = '2026-12-20'
const OFFLINE_ACTIONS = ['order.create', 'kitchen.send'] as const
const BASE_DOMAIN = 'test'

const PRIVATE_SECRETS = {
  reasonA1: 'Private manager exception A1-7712',
  reasonB1: 'Private manager exception B1-8834',
  reasonOfflineA1: 'Private offline exception A1-9945',
  addrA1: 'Salmiya Private Villa 14',
  phoneA1: '99110014',
  addrB1: 'Salmiya Foreign Villa 28',
  phoneB1: '99220028',
  custAddrA: 'Customer A Secret Block 7',
  custPhoneA: '99330007',
  custAddrB: 'Customer B Secret Block 9',
  custPhoneB: '99440009',
} as const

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

type Fixture = Awaited<ReturnType<typeof seedRestaurantDeliveryFixture>>

interface RegisteredGrant {
  branch: FixtureBranch
  company: FixtureTenant
  user: FixtureRole
  installationId: string
  grantId: string
  token: string
  privateKey: KeyObject
  origin: string
  host: string
}

interface SeededCustomer {
  id: string
  address: string
  phone: string
}

interface OnlineOrderRef {
  id: string
  orderNo: string
  updatedAt: string
  deliveryFee: string | null
  saleId?: string
}

let savedEnv: Record<string, string | undefined>
let previousBroadcastProcessor: typeof globalThis.__broadcastProcessor
let f: Fixture
let scopedManagerA: FixtureRole
let scopedManagerB: FixtureRole
let cashierA2: FixtureRole
let customerA: SeededCustomer
let customerB: SeededCustomer
let regA1Cashier: RegisteredGrant
let regA1Cashier2: RegisteredGrant
let regA2Cashier: RegisteredGrant
let regB1Cashier: RegisteredGrant
let regB2Cashier: RegisteredGrant

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function generateDeviceKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const exported = publicKey.export({ format: 'jwk' })
  const jwk = { kty: exported.kty, crv: exported.crv, x: exported.x, y: exported.y }
  return {
    privateKey,
    jwk,
    keyThumbprint: sha256Hex(JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y })),
  }
}

function sessionFor(
  user: FixtureRole,
  company: FixtureTenant,
  overrides: { role?: string; businessType?: string } = {},
) {
  const role = overrides.role ?? user.role
  return {
    user: {
      id: user.id,
      role,
      customRoleId: null,
      accountId: null,
      businessType: overrides.businessType ?? 'restaurant',
      mode: 'company' as const,
      isOwner: role === 'owner',
      tenantId: company.tenantId,
      tenantSlug: company.slug,
      name: user.name,
      email: user.email,
      sessionToken: `session-${user.id}`,
      sessionVersion: 0,
    },
  }
}

function signIn(session: ReturnType<typeof sessionFor> | null) {
  ;(authWithCompany as jest.Mock).mockResolvedValue(session)
}

function jsonRequest(
  path: string,
  method: string,
  body?: unknown,
  options: { key?: string; host?: string; origin?: string } = {},
) {
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['content-type'] = 'application/json'
  if (options.key) headers['Idempotency-Key'] = options.key
  if (options.host) headers.host = options.host
  if (options.origin) headers.origin = options.origin
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
}

async function readJson<T = Record<string, unknown>>(response: Response): Promise<{ status: number; body: T }> {
  const parsed = await response.json().catch(() => null)
  return { status: response.status, body: (parsed ?? {}) as T }
}

async function withBroadcast(fn: (messages: BroadcastMessage[]) => Promise<void>) {
  const messages: BroadcastMessage[] = []
  globalThis.__broadcastProcessor = (message) => {
    messages.push(message)
  }
  try {
    await fn(messages)
  } finally {
    globalThis.__broadcastProcessor = () => {}
  }
}

function expectNoLeak(payload: unknown, forbidden: readonly string[]) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload)
  for (const secret of forbidden) {
    expect(text).not.toContain(secret)
  }
}

async function readOrderUtc(tenantId: string, orderId: string) {
  const { rows } = await pg.query<{
    id: string
    branch_id: string
    status: string
    delivery_policy_state: string | null
    delivery_fee: string | null
    delivery_decision_revision: number
    delivery_address: string | null
    delivery_phone: string | null
    updated_at: Date
  }>(
    `select id, branch_id, status, delivery_policy_state, delivery_fee,
            delivery_decision_revision, delivery_address, delivery_phone,
            updated_at AT TIME ZONE 'UTC' AS updated_at
       from restaurant_orders
      where tenant_id = $1 and id = $2`,
    [tenantId, orderId],
  )
  expect(rows).toHaveLength(1)
  return { ...rows[0], updatedAtIso: rows[0].updated_at.toISOString() }
}

async function policySnapshot(tenantId: string, branchId: string) {
  const { rows } = await pg.query<{
    revision: number
    is_active: boolean
    updated_at: Date
  }>(
    `select revision, is_active, updated_at AT TIME ZONE 'UTC' AS updated_at
       from restaurant_delivery_policies
      where tenant_id = $1 and branch_id = $2`,
    [tenantId, branchId],
  )
  const areas = await pg.query<{ id: string; fee: string; is_active: boolean }>(
    `select id, fee, is_active
       from restaurant_delivery_areas
      where tenant_id = $1 and branch_id = $2
      order by id`,
    [tenantId, branchId],
  )
  return {
    policy: rows[0] ? { ...rows[0], updatedAtIso: rows[0].updated_at.toISOString() } : null,
    areas: areas.rows,
  }
}

async function countRows(sqlText: string, values: unknown[]): Promise<number> {
  const { rows } = await pg.query<{ n: number }>(sqlText, values)
  return rows[0].n
}

async function createOnlineOrder(options: {
  branch: FixtureBranch
  company: FixtureTenant
  actor: FixtureRole
  address?: string
  phone?: string
  deliveryFee?: string
  customerId?: string
}) {
  signIn(sessionFor(options.actor, options.company))
  const response = await createOrder(jsonRequest('/api/restaurant-orders', 'POST', {
    orderType: 'delivery',
    posOpeningEntryId: options.branch.openingEntryId,
    ...(options.customerId ? { customerId: options.customerId } : {}),
    deliveryAddress: options.address ?? 'Block 2',
    deliveryPhone: options.phone ?? '00123456',
    ...(options.deliveryFee !== undefined ? { deliveryFee: options.deliveryFee } : {}),
    items: [
      { itemId: options.branch.items.hummus.id, quantity: 4, unitPrice: '1.250', modifiers: [] },
      { itemId: options.branch.items.fattoush.id, quantity: 1, unitPrice: '1.000', modifiers: [] },
    ],
  }, { key: crypto.randomUUID() }))
  return readJson<OnlineOrderRef>(response)
}

async function createAndConfirmOnlineOrder(options: {
  branch: FixtureBranch
  company: FixtureTenant
  areaId: string
  address: string
  phone: string
  ordinaryFee: string
  exceptionFee?: string
  exceptionReason?: string
  orderNo?: string
  confirmKey?: string
  confirmActor?: FixtureRole
}): Promise<OnlineOrderRef & { confirmKey: string; confirmBody: Record<string, unknown> }> {
  const created = await createOnlineOrder({
    branch: options.branch,
    company: options.company,
    actor: options.company.roles.cashier,
    address: options.address,
    phone: options.phone,
  })
  expect(created.status).toBe(200)
  const orderId = created.body.id

  const destination = { areaId: options.areaId, address: options.address, phone: options.phone }
  const quoteRes = await readJson<{ quoteFingerprint: string; deliveryFee: string }>(
    await quoteDelivery(jsonRequest('/api/restaurant-orders/delivery-quote', 'POST', {
      orderId,
      destination,
    })),
  )
  expect(quoteRes.status).toBe(200)
  expect(quoteRes.body.deliveryFee).toBe(options.ordinaryFee)

  const confirmKey = options.confirmKey ?? crypto.randomUUID()
  const reviewedDeliveryFee = options.exceptionFee ?? quoteRes.body.deliveryFee
  const confirmBody: Record<string, unknown> = {
    expectedUpdatedAt: created.body.updatedAt,
    destination,
    quotationFingerprint: quoteRes.body.quoteFingerprint,
    reviewedDeliveryFee,
    ...(options.exceptionFee !== undefined
      ? { exception: { types: ['FEE_CHANGE'], reason: options.exceptionReason, newFee: options.exceptionFee } }
      : {}),
  }

  signIn(sessionFor(options.confirmActor ?? options.company.roles.manager, options.company))
  const confirmed = await readJson<OnlineOrderRef>(
    await confirmDelivery(
      jsonRequest(`/api/restaurant-orders/${orderId}/confirm-delivery`, 'POST', confirmBody, { key: confirmKey }),
      { params: Promise.resolve({ id: orderId }) },
    ),
  )
  expect(confirmed.status).toBe(200)
  expect(confirmed.body.deliveryFee).toBe(reviewedDeliveryFee)

  let orderNo = confirmed.body.orderNo
  if (options.orderNo) {
    await pg.query(
      'update restaurant_orders set order_no = $1 where tenant_id = $2 and id = $3',
      [options.orderNo, options.company.tenantId, orderId],
    )
    orderNo = options.orderNo
  }

  const stored = await readOrderUtc(options.company.tenantId, orderId)
  return {
    id: orderId,
    orderNo,
    updatedAt: stored.updatedAtIso,
    deliveryFee: reviewedDeliveryFee,
    confirmKey,
    confirmBody,
  }
}

async function settleOrderCash(options: {
  orderId: string
  expectedUpdatedAt: string
  amount: string
  company: FixtureTenant
}): Promise<{ saleId: string; updatedAt: string }> {
  signIn(sessionFor(options.company.roles.cashier, options.company))
  const closed = await readJson<{ updatedAt: string }>(
    await updateOrder(
      jsonRequest(`/api/restaurant-orders/${options.orderId}`, 'PUT', {
        status: 'closed',
        expectedUpdatedAt: options.expectedUpdatedAt,
      }, { key: crypto.randomUUID() }),
      { params: Promise.resolve({ id: options.orderId }) },
    ),
  )
  expect(closed.status).toBe(200)

  const completed = await readJson<{ updatedAt: string; saleId: string }>(
    await updateOrder(
      jsonRequest(`/api/restaurant-orders/${options.orderId}`, 'PUT', {
        status: 'completed',
        expectedUpdatedAt: closed.body.updatedAt,
        payments: [{ method: 'cash', amount: options.amount }],
      }, { key: crypto.randomUUID() }),
      { params: Promise.resolve({ id: options.orderId }) },
    ),
  )
  expect(completed.status).toBe(200)
  expect(completed.body.saleId).toEqual(expect.any(String))
  return { saleId: completed.body.saleId, updatedAt: completed.body.updatedAt }
}

async function bindDeviceKey(branch: FixtureBranch) {
  const keyPair = generateDeviceKeyPair()
  const { rows } = await pg.query<{ installation_id: string }>(
    `update pos_offline_devices
        set public_key = $1::jsonb, key_thumbprint = $2
      where tenant_id = $3 and id = $4
      returning installation_id`,
    [JSON.stringify(keyPair.jwk), keyPair.keyThumbprint, branch.tenantId, branch.deviceId],
  )
  return { ...keyPair, installationId: rows[0].installation_id }
}

async function enrollUserGrant(
  branch: FixtureBranch,
  company: FixtureTenant,
  user: FixtureRole,
  device: { privateKey: KeyObject; keyThumbprint: string; installationId: string },
): Promise<RegisteredGrant> {
  const host = `${company.slug}.${BASE_DOMAIN}`
  const origin = `https://${host}`
  const grantId = crypto.randomUUID()
  const iat = Math.floor(OPEN_MS / 1000)
  const exp = iat + 23 * 3600
  const { token } = signed(origin, 'offline-pos', {
    tenantId: branch.tenantId,
    branchId: branch.branchId,
    deviceId: branch.deviceId,
    posProfileId: branch.posProfileId,
    openingId: branch.openingEntryId,
    userId: user.id,
    membershipId: null,
    warehouseId: branch.warehouseId,
    activityId: branch.activityId,
    jti: grantId,
    installationId: device.installationId,
    grantVersion: 1,
    deviceKeyThumbprint: device.keyThumbprint,
    iat,
    exp,
    allowedActions: [...OFFLINE_ACTIONS],
  })
  const issuedAt = new Date(OPEN_MS).toISOString()
  const expiresAt = new Date(OPEN_MS + 23 * 3600_000).toISOString()
  const credentialKey = `cred-${branch.deviceId}-${user.id}`
  await pg.query(
    `with cred as (
       insert into pos_offline_credentials
         (tenant_id, branch_id, device_id, user_id, credential_id, public_key, algorithm, user_handle, rp_id, origin, version)
       values ($1, $2, $3, $4, $5, 'x', -7, $6, $7, $8, 1)
       returning id
     )
     insert into pos_offline_grants
       (id, tenant_id, branch_id, device_id, user_id, credential_id, credential_version,
        grant_version, signing_key_id, grant_digest, permissions, idle_minutes, issued_at, expires_at)
     select $9, $1, $2, $3, $4, id, 1, 1, 'current', $10, $11::jsonb, 5, $12, $13 from cred`,
    [
      branch.tenantId,
      branch.branchId,
      branch.deviceId,
      user.id,
      credentialKey,
      `handle-${user.id}`,
      host,
      origin,
      grantId,
      sha256Hex(token),
      JSON.stringify([...OFFLINE_ACTIONS]),
      issuedAt,
      expiresAt,
    ],
  )
  return {
    branch,
    company,
    user,
    installationId: device.installationId,
    grantId,
    token,
    privateKey: device.privateKey,
    origin,
    host,
  }
}

async function offlineProof(
  reg: RegisteredGrant,
  purpose: 'sync' | 'prepare',
  options: { host?: string; origin?: string } = {},
) {
  const host = options.host ?? reg.host
  const origin = options.origin ?? reg.origin
  const res = await issueChallenge(
    new Request(`${origin}/api/pos/offline/challenges`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', host, origin },
      body: JSON.stringify({ purpose, deviceId: reg.branch.deviceId }),
    }),
  )
  if (!res.ok) return { ok: false as const, response: res }
  const data = (await res.json()) as { challenge: string; challengeId: string }
  const deviceProof = sign('sha256', Buffer.from(data.challenge), {
    key: reg.privateKey,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url')
  return { ok: true as const, challenge: data.challenge, challengeId: data.challengeId, deviceProof }
}

function makeDraftPayload(
  reg: RegisteredGrant,
  areaId: string,
  fee: string,
  total: string,
  clientOrderId: string,
  overrides: Record<string, unknown> = {},
) {
  const policyRevision =
    reg.branch.branchId === f.a1.branchId
      ? 3
      : reg.branch.branchId === f.a2.branchId
        ? 1
        : reg.branch.branchId === f.b1.branchId
          ? 2
          : null
  return {
    clientOrderId,
    localRevision: 1,
    deviceId: reg.branch.deviceId,
    posProfileId: reg.branch.posProfileId,
    branchId: reg.branch.branchId,
    posOpeningEntryId: reg.branch.openingEntryId,
    warehouseId: reg.branch.warehouseId,
    destination: { areaId, address: 'Block 4', phone: '99554433' },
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

async function sendOfflineConfirm(
  authReg: RegisteredGrant,
  draft: Record<string, unknown>,
  key: string,
  options: { grantReg?: RegisteredGrant; host?: string; origin?: string } = {},
) {
  const grantReg = options.grantReg ?? authReg
  const host = options.host ?? authReg.host
  const origin = options.origin ?? authReg.origin
  const proof = await offlineProof(authReg, 'sync', { host, origin })
  if (!proof.ok) return proof.response
  return confirmOfflineDraft(
    new Request(`${origin}/api/pos/offline/delivery-drafts/confirm`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'Idempotency-Key': key,
        host,
        origin,
      },
      body: JSON.stringify({
        challenge: proof.challenge,
        challengeId: proof.challengeId,
        deviceProof: proof.deviceProof,
        grantId: grantReg.grantId,
        grant: grantReg.token,
        currency: 'KWD',
        draft,
      }),
    }),
  )
}

async function setScopedBranches(user: FixtureRole, tenantId: string, branchIds: string[]) {
  await pg.query('delete from user_scopes where tenant_id = $1 and user_id = $2', [tenantId, user.id])
  for (const branchId of branchIds) {
    await pg.query(
      'insert into user_scopes (tenant_id, user_id, branch_id) values ($1, $2, $3)',
      [tenantId, user.id, branchId],
    )
  }
}

function standardWeekly() {
  const day = { mode: 'periods' as const, periods: [{ open: '10:00', close: '23:00' }] }
  return { sunday: day, monday: day, tuesday: day, wednesday: day, thursday: day, friday: day, saturday: day }
}

beforeAll(async () => {
  savedEnv = Object.fromEntries(SAVED_ENV_KEYS.map((key) => [key, process.env[key]]))
  previousBroadcastProcessor = globalThis.__broadcastProcessor

  pg = await createMigratedPglite()
  f = await seedRestaurantDeliveryFixture(pg)

  process.env.DATABASE_APP_ROLE = 'app_user'
  process.env.NEXT_PUBLIC_BASE_DOMAIN = BASE_DOMAIN

  const serverKey = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const serverJwk = serverKey.publicKey.export({ format: 'jwk' })
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 })
  process.env.POS_OFFLINE_SIGNING_ID = 'current'
  process.env.POS_OFFLINE_SIGNING_KEY = serverKey.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()
  process.env.POS_OFFLINE_PUBLIC_KEYS = JSON.stringify({
    current: { kty: serverJwk.kty, crv: serverJwk.crv, x: serverJwk.x, y: serverJwk.y },
  })
  process.env.POS_OFFLINE_RECOVERY_ID = 'archive'
  process.env.POS_OFFLINE_RECOVERY_PUBLIC = rsa.publicKey.export({ format: 'pem', type: 'spki' }).toString()
  process.env.POS_OFFLINE_RECOVERY_KEY = rsa.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()

  await pg.query('update items set track_stock = false where tenant_id = any($1::uuid[])', [
    [f.a.tenantId, f.b.tenantId],
  ])

  const insertScopedManager = async (company: FixtureTenant, branchId: string, email: string): Promise<FixtureRole> => {
    const { rows } = await pg.query<{ id: string }>(
      `insert into users (tenant_id, full_name, email, password_hash, role, access_mode)
       values ($1, 'Scoped Manager', $2, 'fixture', 'manager', 'scoped') returning id`,
      [company.tenantId, email],
    )
    await pg.query(
      'insert into user_scopes (tenant_id, user_id, branch_id) values ($1, $2, $3)',
      [company.tenantId, rows[0].id, branchId],
    )
    return { id: rows[0].id, role: 'manager', name: 'Scoped Manager', email }
  }
  scopedManagerA = await insertScopedManager(f.a, f.a1.branchId, `scoped@${f.a.slug}.test`)
  scopedManagerB = await insertScopedManager(f.b, f.b1.branchId, `scoped@${f.b.slug}.test`)

  const cashierA2Email = `cashier2@${f.a.slug}.test`
  const { rows: [c2] } = await pg.query<{ id: string }>(
    `insert into users (tenant_id, full_name, email, password_hash, role, access_mode)
     values ($1, 'Cashier Two', $2, 'fixture', 'cashier', 'company') returning id`,
    [f.a.tenantId, cashierA2Email],
  )
  cashierA2 = { id: c2.id, role: 'cashier', name: 'Cashier Two', email: cashierA2Email }
  await pg.query(
    'insert into pos_profile_users (tenant_id, pos_profile_id, user_id) values ($1, $2, $3)',
    [f.a.tenantId, f.a1.posProfileId, cashierA2.id],
  )

  const insertCustomer = async (company: FixtureTenant, name: string, address: string, phone: string): Promise<SeededCustomer> => {
    const { rows: [row] } = await pg.query<{ id: string }>(
      `insert into customers (tenant_id, name, address, phone)
       values ($1, $2, $3, $4) returning id`,
      [company.tenantId, name, address, phone],
    )
    return { id: row.id, address, phone }
  }
  customerA = await insertCustomer(f.a, 'Customer A', PRIVATE_SECRETS.custAddrA, PRIVATE_SECRETS.custPhoneA)
  customerB = await insertCustomer(f.b, 'Customer B', PRIVATE_SECRETS.custAddrB, PRIVATE_SECRETS.custPhoneB)

  const devA1 = await bindDeviceKey(f.a1)
  const devA2 = await bindDeviceKey(f.a2)
  const devB1 = await bindDeviceKey(f.b1)
  const devB2 = await bindDeviceKey(f.b2)
  regA1Cashier = await enrollUserGrant(f.a1, f.a, f.cashierA, devA1)
  regA1Cashier2 = await enrollUserGrant(f.a1, f.a, cashierA2, devA1)
  regA2Cashier = await enrollUserGrant(f.a2, f.a, f.cashierA, devA2)
  regB1Cashier = await enrollUserGrant(f.b1, f.b, f.cashierB, devB1)
  regB2Cashier = await enrollUserGrant(f.b2, f.b, f.cashierB, devB2)

  invalidatePermissionCache(f.a.tenantId)
  invalidatePermissionCache(f.b.tenantId)
  expect(await loadPermissionsForRequest(f.a.tenantId)).toBe(true)
  expect(await loadPermissionsForRequest(f.b.tenantId)).toBe(true)
}, 120_000)

beforeEach(async () => {
  jest.clearAllMocks()
  // No-op sink prevents broadcast.ts from falling back to loopback HTTP when not asserting messages.
  globalThis.__broadcastProcessor = () => {}
  jest.useFakeTimers({
    now: OPEN_MS,
    doNotFake: [
      'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate',
      'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
    ],
  })
  // Refresh permission cache under the faked clock so loadedAt stays within STALE_MAX_MS.
  invalidatePermissionCache(f.a.tenantId)
  invalidatePermissionCache(f.b.tenantId)
  expect(await loadPermissionsForRequest(f.a.tenantId)).toBe(true)
  expect(await loadPermissionsForRequest(f.b.tenantId)).toBe(true)
})

afterEach(async () => {
  jest.useRealTimers()
  globalThis.__broadcastProcessor = () => {}
  await setScopedBranches(scopedManagerA, f.a.tenantId, [f.a1.branchId])
  await setScopedBranches(scopedManagerB, f.b.tenantId, [f.b1.branchId])
})

afterAll(async () => {
  globalThis.__broadcastProcessor = previousBroadcastProcessor
  for (const key of SAVED_ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key]
    else process.env[key] = savedEnv[key]
  }
  await pg?.close()
})

describe('delivery quotation, ordering-area and foreign reference isolation (AC-093, AC-094)', () => {
  it('conceals foreign-tenant and out-of-scope branches, orders and openings on areas and quote routes', async () => {
    const a1Draft = await createOnlineOrder({ branch: f.a1, company: f.a, actor: f.cashierA, customerId: customerA.id })
    const a2Order = await createOnlineOrder({ branch: f.a2, company: f.a, actor: f.cashierA, deliveryFee: '1.250' })
    expect(a1Draft.status).toBe(200)
    expect(a2Order.status).toBe(200)

    const cases = [
      { label: 'ownerB reads a1 by branchId', actor: f.ownerB, company: f.b, query: `branchId=${f.a1.branchId}`, body: { branchId: f.a1.branchId }, status: 404, leaks: ['Salmiya', '0.750', 'Asia/Kuwait', PRIVATE_SECRETS.custAddrA, PRIVATE_SECRETS.custPhoneA] },
      { label: 'ownerB reads a1 by orderId', actor: f.ownerB, company: f.b, query: `orderId=${a1Draft.body.id}`, body: { orderId: a1Draft.body.id }, status: 404, leaks: ['Salmiya', '0.750', 'Asia/Kuwait', PRIVATE_SECRETS.custAddrA, PRIVATE_SECRETS.custPhoneA] },
      { label: 'ownerB reads a1 by opening', actor: f.ownerB, company: f.b, query: `posOpeningEntryId=${f.a1.openingEntryId}`, body: { posOpeningEntryId: f.a1.openingEntryId }, status: 404, leaks: ['Salmiya', '0.750', 'Asia/Kuwait'] },
      { label: 'scopedManagerA reads a2 by branchId', actor: scopedManagerA, company: f.a, query: `branchId=${f.a2.branchId}`, body: { branchId: f.a2.branchId }, status: 403, leaks: ['Hawally', '1.250', 'Asia/Kuwait'] },
      { label: 'scopedManagerA reads a2 by orderId', actor: scopedManagerA, company: f.a, query: `orderId=${a2Order.body.id}`, body: { orderId: a2Order.body.id }, status: 404, leaks: ['Hawally', '1.250', 'Asia/Kuwait'] },
      // branch_scope_policy RLS (0148) conceals a2 openings before resolveBranch runs.
      { label: 'scopedManagerA reads a2 by opening', actor: scopedManagerA, company: f.a, query: `posOpeningEntryId=${f.a2.openingEntryId}`, body: { posOpeningEntryId: f.a2.openingEntryId }, status: 404, leaks: ['Hawally', '1.250', 'Asia/Kuwait'] },
      // resolveDeliveryOrderBranch enforces requireBranchAccess before any DB read for explicit branchId.
      { label: 'scopedManagerA reads b1 by branchId', actor: scopedManagerA, company: f.a, query: `branchId=${f.b1.branchId}`, body: { branchId: f.b1.branchId }, status: 403, leaks: ['Salmiya', '0.900', 'Asia/Kuwait'] },
    ] as const

    for (const row of cases) {
      signIn(sessionFor(row.actor, row.company))
      const areasRes = await readJson(await getDeliveryAreas(jsonRequest(`/api/restaurant-orders/delivery-areas?${row.query}`, 'GET')))
      expect({ label: row.label, route: 'areas', status: areasRes.status }).toEqual({ label: row.label, route: 'areas', status: row.status })
      expectNoLeak(areasRes.body, row.leaks)

      const quotePayload = 'orderId' in row.body
        ? row.body
        : { ...row.body, items: [{ itemId: row.company.branches.first.items.hummus.id, quantity: 4, unitPrice: '1.250' }] }
      const quoteRes = await readJson(await quoteDelivery(jsonRequest('/api/restaurant-orders/delivery-quote', 'POST', quotePayload)))
      expect({ label: row.label, route: 'quote', status: quoteRes.status }).toEqual({ label: row.label, route: 'quote', status: row.status })
      expectNoLeak(quoteRes.body, row.leaks)
    }
  })

  it('refuses foreign customer, item, area and policy-area references before use with zero side effects', async () => {
    // Cross-tenant customer rejected before creating an order.
    const ordersBefore = await countRows('select count(*)::int as n from restaurant_orders where tenant_id = $1', [f.a.tenantId])
    const badCust = await createOnlineOrder({ branch: f.a1, company: f.a, actor: f.cashierA, customerId: customerB.id })
    expect(badCust.status).toBe(404)
    expectNoLeak(badCust.body, [PRIVATE_SECRETS.custAddrB, PRIVATE_SECRETS.custPhoneB])
    expect(await countRows('select count(*)::int as n from restaurant_orders where tenant_id = $1', [f.a.tenantId])).toBe(ordersBefore)

    // Cross-tenant item on quotation rejected.
    signIn(sessionFor(f.cashierA, f.a))
    const badItemQuote = await readJson(await quoteDelivery(jsonRequest('/api/restaurant-orders/delivery-quote', 'POST', {
      branchId: f.a1.branchId,
      items: [{ itemId: f.b1.items.hummus.id, quantity: 4, unitPrice: '1.250' }],
    })))
    expect(badItemQuote.status).toBe(404)

    // Foreign-tenant and other-branch area IDs (including identical Salmiya label) refused cleanly.
    const a1Draft = await createOnlineOrder({ branch: f.a1, company: f.a, actor: f.cashierA, address: 'Block 5', phone: '99001122' })
    expect(a1Draft.status).toBe(200)
    const draftBefore = await readOrderUtc(f.a.tenantId, a1Draft.body.id)

    for (const [label, areaId, leaks] of [
      ['tenant B Salmiya area', f.areas.b1Active!.id, ['0.900', '2.000', '10.000']],
      ['branch A2 Hawally area', f.areas.a2Active!.id, ['Hawally', '1.250', '4.000']],
    ] as const) {
      const destination = { areaId, address: 'Block 5', phone: '99001122' }
      const quoted = await readJson(await quoteDelivery(jsonRequest('/api/restaurant-orders/delivery-quote', 'POST', {
        orderId: a1Draft.body.id,
        destination,
      })))
      expect({ label, status: quoted.status, outcome: quoted.body.outcome, code: quoted.body.code, fee: quoted.body.deliveryFee })
        .toEqual({ label, status: 200, outcome: 'REJECTED', code: 'DELIVERY_OUT_OF_ZONE', fee: null })
      expectNoLeak(quoted.body, leaks)

      await withBroadcast(async (messages) => {
        const confirmed = await readJson(await confirmDelivery(
          jsonRequest(`/api/restaurant-orders/${a1Draft.body.id}/confirm-delivery`, 'POST', {
            expectedUpdatedAt: draftBefore.updatedAtIso,
            destination,
            quotationFingerprint: quoted.body.quoteFingerprint,
            reviewedDeliveryFee: '0.750',
          }, { key: crypto.randomUUID() }),
          { params: Promise.resolve({ id: a1Draft.body.id }) },
        ))
        expect({ label, status: confirmed.status, code: confirmed.body.code })
          .toEqual({ label, status: 409, code: 'DELIVERY_OUT_OF_ZONE' })
        expectNoLeak(confirmed.body, leaks)
        expect(messages).toEqual([])
      })
    }

    const draftAfter = await readOrderUtc(f.a.tenantId, a1Draft.body.id)
    expect(draftAfter.delivery_policy_state).toBe('draft')
    expect(draftAfter.delivery_fee).toBeNull()
    expect(draftAfter.updatedAtIso).toBe(draftBefore.updatedAtIso)
    expect(await countRows(
      "select count(*)::int as n from activity_logs where tenant_id = $1 and entity_id = $2 and metadata->>'operation' = 'delivery.accept'",
      [f.a.tenantId, a1Draft.body.id],
    )).toBe(0)

    // Policy PUT rejects foreign-tenant and cross-branch area IDs without modifying any policy.
    const a1PolicyBefore = await policySnapshot(f.a.tenantId, f.a1.branchId)
    const b1PolicyBefore = await policySnapshot(f.b.tenantId, f.b1.branchId)
    signIn(sessionFor(f.managerA, f.a))
    for (const foreignAreaId of [f.areas.b1Active!.id, f.areas.a2Active!.id]) {
      const putRes = await readJson(await putPolicy(
        jsonRequest(`/api/branches/${f.a1.branchId}/delivery-policy`, 'PUT', {
          expectedRevision: 3,
          isActive: true,
          weeklyHours: standardWeekly(),
          areas: [{
            id: foreignAreaId,
            nameAr: 'السالمية',
            nameEn: 'Salmiya',
            fee: '0.500',
            minimumOrder: '1.000',
            freeDeliveryFrom: null,
            isActive: true,
          }],
        }),
        { params: Promise.resolve({ id: f.a1.branchId }) },
      ))
      expect(putRes.status).toBe(400)
      expect(putRes.body.code).toBe('DELIVERY_ZONE_INVALID')
    }
    expect(await policySnapshot(f.a.tenantId, f.a1.branchId)).toEqual(a1PolicyBefore)
    expect(await policySnapshot(f.b.tenantId, f.b1.branchId)).toEqual(b1PolicyBefore)
  })
})

describe('accepted order, confirmation identity, replay and realtime isolation (AC-093, AC-094, AC-095)', () => {
  it('conceals accepted orders and replays across tenants, branches and users with zero effects or broadcasts', async () => {
    let a1Order!: OnlineOrderRef & { confirmKey: string; confirmBody: Record<string, unknown> }
    await withBroadcast(async (messages) => {
      a1Order = await createAndConfirmOnlineOrder({
        branch: f.a1,
        company: f.a,
        areaId: f.areas.a1Active!.id,
        address: PRIVATE_SECRETS.addrA1,
        phone: PRIVATE_SECRETS.phoneA1,
        ordinaryFee: '0.750',
        exceptionFee: '0.250',
        exceptionReason: PRIVATE_SECRETS.reasonA1,
      })
      const updateEvents = messages.filter((m) => m.action === 'updated')
      expect(updateEvents).toStrictEqual([{
        tenantId: f.a.tenantId,
        entityType: 'restaurant-order',
        action: 'updated',
        id: a1Order.id,
        branchIds: [f.a1.branchId],
        data: undefined,
      }])
      expectNoLeak(messages, [PRIVATE_SECRETS.reasonA1, PRIVATE_SECRETS.addrA1, PRIVATE_SECRETS.phoneA1])
    })

    const before = await readOrderUtc(f.a.tenantId, a1Order.id)
    const kitchenBefore = await countRows(
      'select count(*)::int as n from kitchen_orders where tenant_id = $1 and restaurant_order_id = $2',
      [f.a.tenantId, a1Order.id],
    )
    const auditsBefore = await countRows(
      "select count(*)::int as n from activity_logs where tenant_id = $1 and entity_id = $2 and metadata->>'operation' in ('delivery.accept', 'delivery.exception')",
      [f.a.tenantId, a1Order.id],
    )

    // Confirm an A1 order as scopedManagerA while scoped to A1, to verify same-user replay concealment after scope narrowing.
    const scopedA1Order = await createAndConfirmOnlineOrder({
      branch: f.a1,
      company: f.a,
      areaId: f.areas.a1Active!.id,
      address: PRIVATE_SECRETS.addrA1,
      phone: PRIVATE_SECRETS.phoneA1,
      ordinaryFee: '0.750',
      confirmActor: scopedManagerA,
    })

    // Re-scope scopedManagerA to A2 only so A1 is an inaccessible sibling branch.
    await setScopedBranches(scopedManagerA, f.a.tenantId, [f.a2.branchId])
    const forbiddenSecrets = [
      a1Order.orderNo,
      PRIVATE_SECRETS.addrA1,
      PRIVATE_SECRETS.phoneA1,
      PRIVATE_SECRETS.reasonA1,
      '0.250',
    ]

    await withBroadcast(async (messages) => {
      for (const actor of [
        { label: 'ownerB', user: f.ownerB, company: f.b, replayStatus: 404, resumeBranch: f.a1.branchId, resumeStatus: 404 },
        // idempotency_keys uses tenant-only RLS (0140); reserveOrReplay rejects a different user before authorizeReplay.
        { label: 'scopedManagerA (A2 only)', user: scopedManagerA, company: f.a, replayStatus: 403, resumeBranch: f.a2.branchId, resumeStatus: 404 },
      ] as const) {
        signIn(sessionFor(actor.user, actor.company))

        const getRes = await readJson(await getOrder(
          jsonRequest(`/api/restaurant-orders/${a1Order.id}`, 'GET'),
          { params: Promise.resolve({ id: a1Order.id }) },
        ))
        expect({ label: actor.label, op: 'get', status: getRes.status }).toEqual({ label: actor.label, op: 'get', status: 404 })
        expectNoLeak(getRes.body, forbiddenSecrets)

        const replayConfirm = await readJson(await confirmDelivery(
          jsonRequest(`/api/restaurant-orders/${a1Order.id}/confirm-delivery`, 'POST', a1Order.confirmBody, { key: a1Order.confirmKey }),
          { params: Promise.resolve({ id: a1Order.id }) },
        ))
        expect({ label: actor.label, op: 'confirm-replay', status: replayConfirm.status })
          .toEqual({ label: actor.label, op: 'confirm-replay', status: actor.replayStatus })
        expectNoLeak(replayConfirm.body, forbiddenSecrets)

        const resumeRes = await readJson(await resumeOrder(
          jsonRequest(`/api/restaurant-orders/${a1Order.id}/resume`, 'POST', {
            branchId: actor.resumeBranch,
            expectedUpdatedAt: before.updatedAtIso,
          }, { key: crypto.randomUUID() }),
          { params: Promise.resolve({ id: a1Order.id }) },
        ))
        expect({ label: actor.label, op: 'resume', status: resumeRes.status })
          .toEqual({ label: actor.label, op: 'resume', status: actor.resumeStatus })
        expectNoLeak(resumeRes.body, forbiddenSecrets)

        const sendRes = await readJson(await sendOrder(
          jsonRequest(`/api/restaurant-orders/${a1Order.id}/send`, 'POST', {
            expectedUpdatedAt: before.updatedAtIso,
          }, { key: crypto.randomUUID() }),
          { params: Promise.resolve({ id: a1Order.id }) },
        ))
        expect({ label: actor.label, op: 'send', status: sendRes.status })
          .toEqual({ label: actor.label, op: 'send', status: 404 })
        expectNoLeak(sendRes.body, forbiddenSecrets)
      }

      // Same-user replay after losing A1 scope is concealed as 404 by billCommand's authorizeReplay.
      signIn(sessionFor(scopedManagerA, f.a))
      const sameUserOutOfScopeReplay = await readJson(await confirmDelivery(
        jsonRequest(`/api/restaurant-orders/${scopedA1Order.id}/confirm-delivery`, 'POST', scopedA1Order.confirmBody, { key: scopedA1Order.confirmKey }),
        { params: Promise.resolve({ id: scopedA1Order.id }) },
      ))
      expect(sameUserOutOfScopeReplay.status).toBe(404)
      expectNoLeak(sameUserOutOfScopeReplay.body, [scopedA1Order.orderNo, PRIVATE_SECRETS.addrA1, PRIVATE_SECRETS.phoneA1, '0.750'])

      // Same-branch, different-user replay of confirm-delivery idempotency key is forbidden without disclosure.
      signIn(sessionFor(cashierA2, f.a))
      const wrongUserReplay = await readJson(await confirmDelivery(
        jsonRequest(`/api/restaurant-orders/${a1Order.id}/confirm-delivery`, 'POST', a1Order.confirmBody, { key: a1Order.confirmKey }),
        { params: Promise.resolve({ id: a1Order.id }) },
      ))
      expect(wrongUserReplay.status).toBe(403)
      expectNoLeak(wrongUserReplay.body, forbiddenSecrets)

      // Owner A resuming A1 order under sibling branch A2 is concealed.
      signIn(sessionFor(f.ownerA, f.a))
      const wrongBranchResume = await readJson(await resumeOrder(
        jsonRequest(`/api/restaurant-orders/${a1Order.id}/resume`, 'POST', {
          branchId: f.a2.branchId,
          expectedUpdatedAt: before.updatedAtIso,
        }, { key: crypto.randomUUID() }),
        { params: Promise.resolve({ id: a1Order.id }) },
      ))
      expect(wrongBranchResume.status).toBe(404)
      expectNoLeak(wrongBranchResume.body, forbiddenSecrets)

      expect(messages).toEqual([])
    })

    // Cross-tenant and out-of-scope policy reads/writes on A1 are concealed (scopedManagerA holds A2 only).
    const a1PolicyBefore = await policySnapshot(f.a.tenantId, f.a1.branchId)
    for (const [label, user, company] of [
      ['ownerB', f.ownerB, f.b],
      ['scopedManagerA (A2 only)', scopedManagerA, f.a],
    ] as const) {
      signIn(sessionFor(user, company))
      expect({
        label,
        op: 'getPolicy',
        status: (await getPolicy(jsonRequest(`/api/branches/${f.a1.branchId}/delivery-policy`, 'GET'), {
          params: Promise.resolve({ id: f.a1.branchId }),
        })).status,
      }).toEqual({ label, op: 'getPolicy', status: 404 })
      expect({
        label,
        op: 'putPolicy',
        status: (await putPolicy(jsonRequest(`/api/branches/${f.a1.branchId}/delivery-policy`, 'PUT', {
          expectedRevision: 3,
          isActive: false,
          weeklyHours: null,
          areas: [],
        }), {
          params: Promise.resolve({ id: f.a1.branchId }),
        })).status,
      }).toEqual({ label, op: 'putPolicy', status: 404 })
    }
    expect(await policySnapshot(f.a.tenantId, f.a1.branchId)).toEqual(a1PolicyBefore)

    expect(await readOrderUtc(f.a.tenantId, a1Order.id)).toEqual(before)
    expect(await countRows(
      'select count(*)::int as n from kitchen_orders where tenant_id = $1 and restaurant_order_id = $2',
      [f.a.tenantId, a1Order.id],
    )).toBe(kitchenBefore)
    expect(await countRows(
      "select count(*)::int as n from activity_logs where tenant_id = $1 and entity_id = $2 and metadata->>'operation' in ('delivery.accept', 'delivery.exception')",
      [f.a.tenantId, a1Order.id],
    )).toBe(auditsBefore)
  })
})

describe('list counts, projections, receipt evidence and report routes (AC-093, AC-095)', () => {
  it('isolates ordinary counts, open-register list, receipts, daily summary and report routes', async () => {
    const prefix = `ISO-${crypto.randomUUID().slice(0, 8)}`
    const a1Order = await createAndConfirmOnlineOrder({
      branch: f.a1,
      company: f.a,
      areaId: f.areas.a1Active!.id,
      address: PRIVATE_SECRETS.addrA1,
      phone: PRIVATE_SECRETS.phoneA1,
      ordinaryFee: '0.750',
      exceptionFee: '0.250',
      exceptionReason: PRIVATE_SECRETS.reasonA1,
      orderNo: `${prefix}-A1`,
    })
    const a1Draft = await createOnlineOrder({ branch: f.a1, company: f.a, actor: f.cashierA })
    expect(a1Draft.status).toBe(200)
    await pg.query('update restaurant_orders set order_no = $1 where tenant_id = $2 and id = $3', [
      `${prefix}-A1D`, f.a.tenantId, a1Draft.body.id,
    ])
    const a2Manual = await createOnlineOrder({ branch: f.a2, company: f.a, actor: f.cashierA, deliveryFee: '1.100' })
    expect(a2Manual.status).toBe(200)
    await pg.query('update restaurant_orders set order_no = $1 where tenant_id = $2 and id = $3', [
      `${prefix}-A2`, f.a.tenantId, a2Manual.body.id,
    ])
    const b1Order = await createAndConfirmOnlineOrder({
      branch: f.b1,
      company: f.b,
      areaId: f.areas.b1Active!.id,
      address: PRIVATE_SECRETS.addrB1,
      phone: PRIVATE_SECRETS.phoneB1,
      ordinaryFee: '0.900',
      exceptionReason: PRIVATE_SECRETS.reasonB1,
      orderNo: `${prefix}-B1`,
    })

    // Ordinary delivery list counts and projections stay scoped and private.
    for (const row of [
      { label: 'ownerA', user: f.ownerA, company: f.a, total: 3, ids: [a1Order.id, a1Draft.body.id, a2Manual.body.id] },
      { label: 'scopedManagerA', user: scopedManagerA, company: f.a, total: 2, ids: [a1Order.id, a1Draft.body.id] },
      { label: 'ownerB', user: f.ownerB, company: f.b, total: 1, ids: [b1Order.id] },
    ]) {
      signIn(sessionFor(row.user, row.company))
      const listed = await readJson<{ data: Array<{ id: string }>; pagination: { total: number } }>(
        await listOrders(jsonRequest(`/api/restaurant-orders?search=${prefix}&orderType=delivery`, 'GET')),
      )
      expect(listed.status).toBe(200)
      expect({ label: row.label, total: listed.body.pagination.total }).toEqual({ label: row.label, total: row.total })
      expect(listed.body.data.map((item) => item.id).sort()).toEqual([...row.ids].sort())
      expectNoLeak(listed.body, [PRIVATE_SECRETS.reasonA1, PRIVATE_SECRETS.reasonB1])
    }

    // Open-register branch lookup enforces scope and tenant separation.
    signIn(sessionFor(scopedManagerA, f.a))
    expect((await listOrders(jsonRequest(`/api/restaurant-orders?openRegisterBranchId=${f.a2.branchId}`, 'GET'))).status).toBe(403)
    signIn(sessionFor(f.ownerB, f.b))
    const foreignOpen = await readJson<{ data: unknown[]; hasNext: boolean }>(
      await listOrders(jsonRequest(`/api/restaurant-orders?openRegisterBranchId=${f.a1.branchId}`, 'GET')),
    )
    expect(foreignOpen).toEqual({ status: 200, body: { data: [], hasNext: false } })

    // Settle A1 (0.250 fee -> 6.250), A2 (1.100 -> 7.100) and B1 (0.900 -> 6.900).
    const a2Stored = await readOrderUtc(f.a.tenantId, a2Manual.body.id)
    const saleA1 = await settleOrderCash({ orderId: a1Order.id, expectedUpdatedAt: a1Order.updatedAt, amount: '6.250', company: f.a })
    const saleA2 = await settleOrderCash({ orderId: a2Manual.body.id, expectedUpdatedAt: a2Stored.updatedAtIso, amount: '7.100', company: f.a })
    const saleB1 = await settleOrderCash({ orderId: b1Order.id, expectedUpdatedAt: b1Order.updatedAt, amount: '6.900', company: f.b })

    // Pin sales and submitted shift closings to REPORT_DATE for deterministic HTTP report checks.
    const salesPinned = [saleA1.saleId, saleA2.saleId, saleB1.saleId]
    await pg.query("update sales set created_at = '2026-12-20 12:00:00' where id = any($1::uuid[])", [salesPinned])
    for (const [branch, total] of [
      [f.a1, '6.250'],
      [f.a2, '7.100'],
      [f.b1, '6.900'],
    ] as const) {
      await pg.query(
        `insert into pos_closing_entries
           (tenant_id, entry_number, opening_entry_id, pos_profile_id, user_id, branch_id,
            opening_time, closing_time, total_sales, total_returns, net_sales, total_transactions, status)
         values ($1, $2, $3, $4, $5, $6,
                 '2026-12-20 07:00:00', '2026-12-20 18:00:00', $7, '0.000', $7, 1, 'submitted')`,
        [branch.tenantId, `CLS-${branch.code}-${prefix.slice(-4)}`, branch.openingEntryId, branch.posProfileId,
          branch.register.userId, branch.branchId, total],
      )
    }

    // Receipt evidence via GET /api/sales/[id] and receiptDocument.
    signIn(sessionFor(f.ownerA, f.a))
    const saleDetailA1 = await readJson<Parameters<typeof receiptDocument>[0] & {
      deliveryFeeCharged: string
      restaurantDeliveryFee: string
      restaurantDelivery: { area: string; address: string; acceptedAt: string }
    }>(await getSale(jsonRequest(`/api/sales/${saleA1.saleId}`, 'GET'), { params: Promise.resolve({ id: saleA1.saleId }) }))
    expect(saleDetailA1.status).toBe(200)
    expect(saleDetailA1.body).toMatchObject({
      deliveryFeeCharged: '0.250',
      restaurantDeliveryFee: '0.250',
      restaurantDelivery: { area: 'Salmiya', address: PRIVATE_SECRETS.addrA1 },
    })
    expectNoLeak(saleDetailA1.body, [PRIVATE_SECRETS.reasonA1, PRIVATE_SECRETS.reasonB1, PRIVATE_SECRETS.addrB1, PRIVATE_SECRETS.phoneB1])

    const renderedReceipt = receiptDocument(saleDetailA1.body, {
      locale: 'en',
      copy: false,
      fallbackCurrency: 'KWD',
      t: (key) => key,
      formatting: createPrintFormatting(capturePrintContext({ locale: 'en', currency: 'KWD' })),
    }, new Map())
    expect(renderedReceipt.html).toContain('0.250')
    expect(renderedReceipt.html).toContain('Salmiya')
    expectNoLeak(renderedReceipt.html, [PRIVATE_SECRETS.reasonA1, PRIVATE_SECRETS.reasonB1, PRIVATE_SECRETS.addrB1])

    for (const [label, user, company, saleId] of [
      ['scopedManagerA reading A2 sale', scopedManagerA, f.a, saleA2.saleId],
      ['ownerB reading A1 sale', f.ownerB, f.b, saleA1.saleId],
      ['scopedManagerB reading A1 sale', scopedManagerB, f.b, saleA1.saleId],
    ] as const) {
      signIn(sessionFor(user, company))
      const denied = await readJson(await getSale(
        jsonRequest(`/api/sales/${saleId}`, 'GET'),
        { params: Promise.resolve({ id: saleId }) },
      ))
      expect({ label, status: denied.status }).toEqual({ label, status: 404 })
      expectNoLeak(denied.body, [PRIVATE_SECRETS.addrA1, PRIVATE_SECRETS.phoneA1, PRIVATE_SECRETS.reasonA1])
    }

    // Actual HTTP daily summary and sales report routes isolate fees by tenant and branch.
    for (const row of [
      { label: 'ownerA', user: f.ownerA, company: f.a, expectedFee: '1.350', expectedShifts: 2 },
      { label: 'scopedManagerA', user: scopedManagerA, company: f.a, expectedFee: '0.250', expectedShifts: 1 },
      { label: 'ownerB', user: f.ownerB, company: f.b, expectedFee: '0.900', expectedShifts: 1 },
    ]) {
      signIn(sessionFor(row.user, row.company))
      const posSummary = await readJson<{ totalShifts: number; summary: { deliveryFees: string } }>(
        await getPosDailySummary(jsonRequest(`/api/pos-daily-summary?date=${REPORT_DATE}`, 'GET')),
      )
      expect(posSummary.status).toBe(200)
      expect({ label: row.label, shifts: posSummary.body.totalShifts, fee: posSummary.body.summary.deliveryFees })
        .toEqual({ label: row.label, shifts: row.expectedShifts, fee: row.expectedFee })
      expectNoLeak(posSummary.body, [PRIVATE_SECRETS.reasonA1, PRIVATE_SECRETS.reasonB1])

      const daily = await readJson<Array<{ deliveryFees: string }>>(
        await getDailySalesReport(jsonRequest(`/api/reports/daily-sales?fromDate=${REPORT_DATE}&toDate=${REPORT_DATE}`, 'GET')),
      )
      expect(daily.status).toBe(200)
      expect(daily.body).toMatchObject([{ deliveryFees: row.expectedFee }])

      const summary = await readJson<{ summary: { deliveryFees: string } }>(
        await getSalesSummaryReport(jsonRequest(`/api/reports/sales-summary?fromDate=${REPORT_DATE}&toDate=${REPORT_DATE}`, 'GET')),
      )
      expect(summary.status).toBe(200)
      expect(summary.body.summary.deliveryFees).toBe(row.expectedFee)
    }

    // Explicit branch filters refuse out-of-scope (403) and cross-tenant (404) queries.
    for (const [label, user, company, branchId, expectedStatus] of [
      ['scopedManagerA -> A2', scopedManagerA, f.a, f.a2.branchId, 403],
      ['scopedManagerA -> B1', scopedManagerA, f.a, f.b1.branchId, 404],
      ['ownerB -> A1', f.ownerB, f.b, f.a1.branchId, 404],
    ] as const) {
      signIn(sessionFor(user, company))
      const posRes = await getPosDailySummary(jsonRequest(`/api/pos-daily-summary?date=${REPORT_DATE}&branchId=${branchId}`, 'GET'))
      expect({ label, route: 'pos-daily-summary', status: posRes.status }).toEqual({ label, route: 'pos-daily-summary', status: expectedStatus })
      expect(posRes.headers.get('X-PosPay-Branch-Timezone')).toBeNull()
      expect((await getDailySalesReport(jsonRequest(`/api/reports/daily-sales?fromDate=${REPORT_DATE}&toDate=${REPORT_DATE}&branchId=${branchId}`, 'GET'))).status).toBe(expectedStatus)
      expect((await getSalesSummaryReport(jsonRequest(`/api/reports/sales-summary?fromDate=${REPORT_DATE}&toDate=${REPORT_DATE}&branchId=${branchId}`, 'GET'))).status).toBe(expectedStatus)
    }
  })
})

describe('offline register partitions, snapshot isolation and draft confirmation replay (AC-074, AC-093, AC-094)', () => {
  it('isolates offline snapshots across branches, tenants, hosts and absent-policy modes', async () => {
    // A1 snapshot contains only A1 active Salmiya (0.750) and strips decision/confirmation internals.
    signIn(sessionFor(f.cashierA, f.a))
    const a1Proof = await offlineProof(regA1Cashier, 'prepare')
    expect(a1Proof.ok).toBe(true)
    if (!a1Proof.ok) return
    const a1Snap = await readJson<{ content: { delivery: { mode: string; revision: number | null; areas: Array<{ id: string; fee: string }> }; bills: unknown[] } }>(
      await downloadSnapshot(new Request(`${regA1Cashier.origin}/api/pos/offline/snapshot`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', host: regA1Cashier.host, origin: regA1Cashier.origin },
        body: JSON.stringify({
          deviceId: f.a1.deviceId,
          grantId: regA1Cashier.grantId,
          grant: regA1Cashier.token,
          openingId: f.a1.openingEntryId,
          challenge: a1Proof.challenge,
          challengeId: a1Proof.challengeId,
          deviceProof: a1Proof.deviceProof,
        }),
      })),
    )
    expect(a1Snap.status).toBe(200)
    expect(a1Snap.body.content.delivery.mode).toBe('governed')
    expect(a1Snap.body.content.delivery.areas.map((a) => ({ id: a.id, fee: a.fee }))).toEqual([
      { id: f.areas.a1Active!.id, fee: '0.750' },
    ])
    expectNoLeak(a1Snap.body.content.delivery, ['0.900', '1.250'])
    expectNoLeak(a1Snap.body, [
      'Old Salmiya',
      'Hawally',
      f.areas.a1Inactive!.id,
      f.areas.a2Active!.id,
      f.areas.b1Active!.id,
      '0.900',
      '"deliveryDecision":',
      '"deliveryDraftConfirmation":',
      PRIVATE_SECRETS.reasonA1,
    ])

    // B2 has no policy row: snapshot declares manual mode with no areas (never assumes governed or zero fee).
    signIn(sessionFor(f.cashierB, f.b))
    const b2Proof = await offlineProof(regB2Cashier, 'prepare')
    expect(b2Proof.ok).toBe(true)
    if (!b2Proof.ok) return
    const b2Snap = await readJson<{ content: { delivery: { mode: string; revision: number | null; areas: unknown[] } } }>(
      await downloadSnapshot(new Request(`${regB2Cashier.origin}/api/pos/offline/snapshot`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', host: regB2Cashier.host, origin: regB2Cashier.origin },
        body: JSON.stringify({
          deviceId: f.b2.deviceId,
          grantId: regB2Cashier.grantId,
          grant: regB2Cashier.token,
          openingId: f.b2.openingEntryId,
          challenge: b2Proof.challenge,
          challengeId: b2Proof.challengeId,
          deviceProof: b2Proof.deviceProof,
        }),
      })),
    )
    expect(b2Snap.status).toBe(200)
    expect(b2Snap.body.content.delivery).toMatchObject({ mode: 'manual', revision: null, areas: [] })

    // Cross-branch opening, cross-tenant opening, wrong grant user and mismatched host all fail closed.
    signIn(sessionFor(f.cashierA, f.a))
    for (const [label, openingId, expectedStatus, options] of [
      ['sibling opening A2 on A1 device', f.a2.openingEntryId, 409, {}],
      ['tenant B opening B1 on A1 device', f.b1.openingEntryId, 409, {}],
      ['mismatched tenant host header', f.a1.openingEntryId, 403, { host: regB1Cashier.host, origin: regB1Cashier.origin }],
    ] as const) {
      const proof = await offlineProof(regA1Cashier, 'prepare', options)
      if (!proof.ok) {
        expect({ label, status: proof.response.status }).toEqual({ label, status: expectedStatus })
        continue
      }
      const res = await downloadSnapshot(new Request(`${options.origin ?? regA1Cashier.origin}/api/pos/offline/snapshot`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          host: options.host ?? regA1Cashier.host,
          origin: options.origin ?? regA1Cashier.origin,
        },
        body: JSON.stringify({
          deviceId: f.a1.deviceId,
          grantId: regA1Cashier.grantId,
          grant: regA1Cashier.token,
          openingId,
          challenge: proof.challenge,
          challengeId: proof.challengeId,
          deviceProof: proof.deviceProof,
        }),
      }))
      expect({ label, status: res.status }).toEqual({ label, status: expectedStatus })
    }
  })

  it('isolates shared draft keys across tenants, sibling branches, users and foreign references with scoped broadcasts', async () => {
    const sharedKey = crypto.randomUUID()
    const a1Draft = makeDraftPayload(regA1Cashier, f.areas.a1Active!.id, '0.750', '6.750', sharedKey)
    const b1Draft = makeDraftPayload(regB1Cashier, f.areas.b1Active!.id, '0.900', '6.900', sharedKey)

    let confirmedA1!: Record<string, unknown>
    let confirmedB1!: Record<string, unknown>
    await withBroadcast(async (messages) => {
      signIn(sessionFor(f.cashierA, f.a))
      const resA1 = await readJson(await sendOfflineConfirm(regA1Cashier, a1Draft, sharedKey))
      expect(resA1.status).toBe(200)
      expect(resA1.body).toMatchObject({ outcome: 'CONFIRMED', clientOrderId: sharedKey, deliveryFee: '0.750', amountDue: '6.750' })
      confirmedA1 = resA1.body
      expect(messages).toHaveLength(2)
      for (const message of messages) {
        expect(message.tenantId).toBe(f.a.tenantId)
        expect(message.branchIds).toEqual([f.a1.branchId])
      }
      expectNoLeak(messages, ['Block 4', '99554433'])

      // Replaying the committed draft emits no duplicate broadcast and returns identical proof.
      messages.length = 0
      const replayA1 = await readJson(await sendOfflineConfirm(regA1Cashier, a1Draft, sharedKey))
      expect(replayA1).toEqual({ status: 200, body: confirmedA1 })
      expect(messages).toEqual([])

      // Tenant B confirms the exact same draft UUID independently under B1's tariff.
      signIn(sessionFor(f.cashierB, f.b))
      const resB1 = await readJson(await sendOfflineConfirm(regB1Cashier, b1Draft, sharedKey))
      expect(resB1.status).toBe(200)
      expect(resB1.body).toMatchObject({ outcome: 'CONFIRMED', clientOrderId: sharedKey, deliveryFee: '0.900', amountDue: '6.900' })
      confirmedB1 = resB1.body
      expect(confirmedB1.orderId).not.toBe(confirmedA1.orderId)
      expect(confirmedB1.orderNo).not.toBe(confirmedA1.orderNo)
      expect((confirmedB1.kitchen as { batchId: string }).batchId).not.toBe((confirmedA1.kitchen as { batchId: string }).batchId)
      expect(messages).toHaveLength(2)
      for (const message of messages) {
        expect(message.tenantId).toBe(f.b.tenantId)
        expect(message.branchIds).toEqual([f.b1.branchId])
      }
    })

    // Sibling branch A2 replaying A1's key is refused without disclosure.
    signIn(sessionFor(f.cashierA, f.a))
    const a2ReplayDraft = makeDraftPayload(regA2Cashier, f.areas.a2Active!.id, '1.250', '7.250', sharedKey)
    const a2Replay = await readJson(await sendOfflineConfirm(regA2Cashier, a2ReplayDraft, sharedKey))
    expect(a2Replay.status).toBe(409)
    expectNoLeak(a2Replay.body, [String(confirmedA1.orderId), String(confirmedA1.orderNo), '0.750'])

    // Different cashier on the exact same tenant/branch/device/profile cannot replay or hijack the key or grant.
    signIn(sessionFor(cashierA2, f.a))
    const wrongUserConfirm = await readJson(await sendOfflineConfirm(regA1Cashier2, a1Draft, sharedKey))
    expect(wrongUserConfirm.status).toBe(409)
    expectNoLeak(wrongUserConfirm.body, [String(confirmedA1.orderId), String(confirmedA1.orderNo), '0.750'])

    const aOrdersBeforeStolen = await countRows('select count(*)::int as n from restaurant_orders where tenant_id = $1', [f.a.tenantId])
    const a1OrderBeforeStolen = await readOrderUtc(f.a.tenantId, String(confirmedA1.orderId))
    await withBroadcast(async (messages) => {
      const stolenGrant = await readJson(
        await sendOfflineConfirm(regA1Cashier2, a1Draft, sharedKey, { grantReg: regA1Cashier }),
      )
      expect(stolenGrant.status).toBe(403)
      expectNoLeak(stolenGrant.body, [String(confirmedA1.orderId), String(confirmedA1.orderNo), '0.750', 'Block 4', '99554433'])
      expect(messages).toEqual([])
    })
    expect(await countRows('select count(*)::int as n from restaurant_orders where tenant_id = $1', [f.a.tenantId])).toBe(aOrdersBeforeStolen)
    expect(await readOrderUtc(f.a.tenantId, String(confirmedA1.orderId))).toEqual(a1OrderBeforeStolen)

    // Unauthenticated confirmation requires reauthentication (401) at the confirm route itself.
    signIn(sessionFor(f.cashierA, f.a))
    const preMintedProof = await offlineProof(regA1Cashier, 'sync')
    expect(preMintedProof.ok).toBe(true)
    if (!preMintedProof.ok) return
    signIn(null)
    const unauthConfirm = await confirmOfflineDraft(
      new Request(`${regA1Cashier.origin}/api/pos/offline/delivery-drafts/confirm`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'Idempotency-Key': sharedKey,
          host: regA1Cashier.host,
          origin: regA1Cashier.origin,
        },
        body: JSON.stringify({
          challenge: preMintedProof.challenge,
          challengeId: preMintedProof.challengeId,
          deviceProof: preMintedProof.deviceProof,
          grantId: regA1Cashier.grantId,
          grant: regA1Cashier.token,
          currency: 'KWD',
          draft: a1Draft,
        }),
      }),
    )
    expect(unauthConfirm.status).toBe(401)

    // Foreign references in fresh offline drafts are rejected without creating orders or leaking data.
    // Domain refusals from confirm-draft return HTTP 200 with outcome: 'REJECTED'; device scope mismatches return 403.
    signIn(sessionFor(f.cashierA, f.a))
    const ordersBefore = await countRows('select count(*)::int as n from restaurant_orders where tenant_id = $1', [f.a.tenantId])
    for (const [label, patch, expectedStatus, expectedCode, leaks] of [
      ['foreign customer B', { customerId: customerB.id }, 200, 'Invalid customer', [PRIVATE_SECRETS.custAddrB, PRIVATE_SECRETS.custPhoneB]],
      ['foreign area B1', { destination: { areaId: f.areas.b1Active!.id, address: 'Block 4', phone: '99554433' } }, 200, 'DELIVERY_OUT_OF_ZONE', ['0.900']],
      ['sibling area A2', { destination: { areaId: f.areas.a2Active!.id, address: 'Block 4', phone: '99554433' } }, 200, 'DELIVERY_OUT_OF_ZONE', ['Hawally', '1.250']],
      ['sibling branch A2', { branchId: f.a2.branchId }, 403, undefined, []],
      ['sibling profile A2', { posProfileId: f.a2.posProfileId }, 403, undefined, []],
      ['foreign warehouse B1', { warehouseId: f.b1.warehouseId }, 200, 'INVALID_OPENING', []],
    ] as const) {
      const freshKey = crypto.randomUUID()
      const draft = makeDraftPayload(regA1Cashier, f.areas.a1Active!.id, '0.750', '6.750', freshKey, patch)
      const res = await readJson(await sendOfflineConfirm(regA1Cashier, draft, freshKey))
      expect({ label, status: res.status }).toEqual({ label, status: expectedStatus })
      if (expectedCode) {
        expect({ label, outcome: res.body.outcome, code: res.body.code })
          .toEqual({ label, outcome: 'REJECTED', code: expectedCode })
      }
      expectNoLeak(res.body, leaks)
    }
    expect(await countRows('select count(*)::int as n from restaurant_orders where tenant_id = $1', [f.a.tenantId])).toBe(ordersBefore)

    // Tenant A and Tenant B each retain exactly one confirmed order and kitchen batch for sharedKey.
    expect(await countRows('select count(*)::int as n from restaurant_orders where tenant_id = $1 and client_order_id = $2', [f.a.tenantId, sharedKey])).toBe(1)
    expect(await countRows('select count(*)::int as n from restaurant_orders where tenant_id = $1 and client_order_id = $2', [f.b.tenantId, sharedKey])).toBe(1)
    expect(await countRows('select count(*)::int as n from kitchen_orders where tenant_id = $1 and restaurant_order_id = $2', [f.a.tenantId, confirmedA1.orderId])).toBe(1)
    expect(await countRows('select count(*)::int as n from kitchen_orders where tenant_id = $1 and restaurant_order_id = $2', [f.b.tenantId, confirmedB1.orderId])).toBe(1)
  })
})

describe('audit log isolation and diagnostic privacy (AC-093, AC-095)', () => {
  it('restricts activity logs by tenant, company scope and viewActivityLogs and keeps diagnostics free of private values', async () => {
    const orderA = await createAndConfirmOnlineOrder({
      branch: f.a1,
      company: f.a,
      areaId: f.areas.a1Active!.id,
      address: PRIVATE_SECRETS.addrA1,
      phone: PRIVATE_SECRETS.phoneA1,
      ordinaryFee: '0.750',
      exceptionFee: '0.250',
      exceptionReason: PRIVATE_SECRETS.reasonA1,
    })
    const orderB = await createAndConfirmOnlineOrder({
      branch: f.b1,
      company: f.b,
      areaId: f.areas.b1Active!.id,
      address: PRIVATE_SECRETS.addrB1,
      phone: PRIVATE_SECRETS.phoneB1,
      ordinaryFee: '0.900',
      exceptionFee: '0.500',
      exceptionReason: PRIVATE_SECRETS.reasonB1,
    })

    // Tenant A company-scoped owner reads only A's exception audit (actor, branch, reason; no address/phone).
    signIn(sessionFor(f.ownerA, f.a))
    const logsA = await readJson<{ logs: Array<{ entityId: string; userId: string; metadata: Record<string, unknown> }> }>(
      await getActivityLogs(jsonRequest('/api/activity-logs?entityType=restaurant_order&limit=100', 'GET')),
    )
    expect(logsA.status).toBe(200)
    const exceptionA = logsA.body.logs.find((row) => row.entityId === orderA.id && row.metadata?.operation === 'delivery.exception')
    expect(exceptionA).toMatchObject({
      userId: f.managerA.id,
      metadata: {
        branchId: f.a1.branchId,
        previousFee: '0.750',
        finalFee: '0.250',
        reason: PRIVATE_SECRETS.reasonA1,
      },
    })
    expectNoLeak(exceptionA?.metadata, [PRIVATE_SECRETS.addrA1, PRIVATE_SECRETS.phoneA1])
    expectNoLeak(logsA.body, [orderB.id, PRIVATE_SECRETS.reasonB1, PRIVATE_SECRETS.addrB1, PRIVATE_SECRETS.phoneB1])

    // Tenant B company-scoped owner reads only B's exception audit.
    signIn(sessionFor(f.ownerB, f.b))
    const logsB = await readJson<{ logs: Array<{ entityId: string; userId: string; metadata: Record<string, unknown> }> }>(
      await getActivityLogs(jsonRequest('/api/activity-logs?entityType=restaurant_order&limit=100', 'GET')),
    )
    expect(logsB.status).toBe(200)
    expect(logsB.body.logs.find((row) => row.entityId === orderB.id && row.metadata?.operation === 'delivery.exception')).toMatchObject({
      userId: f.managerB.id,
      metadata: { branchId: f.b1.branchId, reason: PRIVATE_SECRETS.reasonB1 },
    })
    expectNoLeak(logsB.body, [orderA.id, PRIVATE_SECRETS.reasonA1, PRIVATE_SECRETS.addrA1, PRIVATE_SECRETS.phoneA1])

    // Branch-scoped manager cannot read company-wide activity logs.
    signIn(sessionFor(scopedManagerA, f.a))
    const scopedDenied = await readJson(await getActivityLogs(jsonRequest('/api/activity-logs?entityType=restaurant_order', 'GET')))
    expect(scopedDenied.status).toBe(403)
    expect(scopedDenied.body.reason).toBe('COMPANY_SCOPE_REQUIRED')

    // Cashier with explicit overrideDeliveryRules grant still cannot read activity logs.
    await pg.query(
      "insert into role_permission_overrides (tenant_id, role, permission_key, is_granted) values ($1, 'cashier', 'overrideDeliveryRules', true)",
      [f.a.tenantId],
    )
    try {
      invalidatePermissionCache(f.a.tenantId)
      expect(await loadPermissionsForRequest(f.a.tenantId)).toBe(true)
      signIn(sessionFor(f.cashierA, f.a))
      const cashierDenied = await readJson(await getActivityLogs(jsonRequest('/api/activity-logs?entityType=restaurant_order', 'GET')))
      expect(cashierDenied.status).toBe(403)
    } finally {
      await pg.query('delete from role_permission_overrides where tenant_id = $1', [f.a.tenantId])
      invalidatePermissionCache(f.a.tenantId)
      expect(await loadPermissionsForRequest(f.a.tenantId)).toBe(true)
    }

    // Trigger a refusal using private values and ensure general diagnostics do not capture them.
    signIn(sessionFor(f.cashierA, f.a))
    const badConfirm = await confirmDelivery(
      jsonRequest(`/api/restaurant-orders/${orderA.id}/confirm-delivery`, 'POST', {
        expectedUpdatedAt: orderA.updatedAt,
        destination: { areaId: f.areas.b1Active!.id, address: PRIVATE_SECRETS.addrA1, phone: PRIVATE_SECRETS.phoneA1 },
        quotationFingerprint: 'stale-fingerprint',
        reviewedDeliveryFee: '0.250',
        exception: { types: ['FEE_CHANGE'], reason: PRIVATE_SECRETS.reasonOfflineA1, newFee: '0.100' },
      }, { key: crypto.randomUUID() }),
      { params: Promise.resolve({ id: orderA.id }) },
    )
    expect(badConfirm.status).toBe(403)

    expectNoLeak(
      [...jest.mocked(logError).mock.calls, ...jest.mocked(logWarning).mock.calls],
      [
        PRIVATE_SECRETS.reasonA1,
        PRIVATE_SECRETS.reasonB1,
        PRIVATE_SECRETS.reasonOfflineA1,
        PRIVATE_SECRETS.addrA1,
        PRIVATE_SECRETS.phoneA1,
        PRIVATE_SECRETS.addrB1,
        PRIVATE_SECRETS.phoneB1,
        PRIVATE_SECRETS.custAddrA,
        PRIVATE_SECRETS.custPhoneA,
        PRIVATE_SECRETS.custAddrB,
        PRIVATE_SECRETS.custPhoneB,
      ],
    )
  })
})
