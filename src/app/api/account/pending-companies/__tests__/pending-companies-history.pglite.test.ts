/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { NextRequest } from 'next/server'
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
import * as schema from '@/lib/db/schema'

/**
 * 036 T014 (US5, P0-5, FR-020) — read-only pending company history.
 *
 * PM disposition A1–A4: literal `history=1` only; default GET unchanged;
 * newest-first `created_at DESC, id DESC` keyset cursor preserving database
 * timestamp precision; validation of limit/cursor; money-state priority;
 * ownership/account/platform filters on linked money rows.
 */

type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
  types?: unknown
}

type PendingStatus = NonNullable<typeof schema.pendingCompanies.$inferInsert['status']>
type GatewayStatus = NonNullable<typeof schema.gatewayTransactions.$inferInsert['status']>
type DepositStatus = NonNullable<typeof schema.paymentDeposits.$inferInsert['status']>

type HistoryRow = {
  id: string
  name: string
  slug: string
  businessType: string
  status: string
  displayStatus: string
  reconciliationState: string
  recheckOrderRef: string | null
  expiresAt: string
  createdAt: string
  rejectionReason: string | null
}

type HistoryResponse = {
  requests: HistoryRow[]
  nextCursor: string | null
}

const ACCOUNT_A = '11111111-1111-4111-8111-111111111111'
const ACCOUNT_B = '22222222-2222-4222-8222-222222222222'
const PLAN_ID = '44444444-4444-4444-8444-444444444444'

const DAY_MS = 86_400_000
const BASE_TIME = new Date('2026-12-01T08:00:00.000Z').getTime()

const SAFE_HISTORY_KEYS = [
  'businessType',
  'createdAt',
  'displayStatus',
  'expiresAt',
  'id',
  'name',
  'reconciliationState',
  'recheckOrderRef',
  'rejectionReason',
  'slug',
  'status',
].sort()

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) {
    throw new Error('PGlite testDb is not initialized yet')
  }
  return testDb
}

async function runPgliteQuery(queryOrText: string | PgQueryConfig, values?: unknown[]) {
  if (!pglite) {
    throw new Error('PGlite instance is not initialized yet')
  }
  const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
  const params =
    values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
  const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

  const res = await pglite.query(
    text,
    params,
    rowMode === 'array' ? { rowMode: 'array' } : undefined,
  )

  return {
    rows: res.rows,
    rowCount: res.rows.length > 0 ? res.rows.length : (res.affectedRows ?? 0),
    fields: res.fields,
    command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
  }
}

jest.mock('@/lib/db', () => {
  const dbProxy = new Proxy(
    {},
    {
      get(_target, prop) {
        const instance = getTestDb() as unknown as Record<string | symbol, unknown>
        const value = instance[prop]
        return typeof value === 'function' ? value.bind(instance) : value
      },
    },
  )

  return {
    db: dbProxy,
    withTenant: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      cb(getTestDb()),
    ),
    withTenantTransaction: jest.fn(
      async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
        getTestDb().transaction((tx) => cb(tx) as never),
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

jest.mock('@/lib/auth/account-auth', () => ({
  accountAuth: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { GET } from '@/app/api/account/pending-companies/route'
import { accountAuth } from '@/lib/auth/account-auth'

function signInAs(accountId: string | null) {
  ;(accountAuth as unknown as jest.Mock).mockResolvedValue(
    accountId ? { user: { accountId } } : null,
  )
}

async function seedAccount(input: {
  id: string
  email: string
  trialUsedAt?: Date | null
}) {
  await testDb.insert(schema.accounts).values({
    id: input.id,
    email: input.email,
    passwordHash: 'hash',
    fullName: 'Owner',
    phone: null,
    trialUsedAt: input.trialUsedAt ?? null,
  })
}

async function seedPending(input: {
  id?: string
  accountId?: string
  name?: string
  slug?: string
  status?: PendingStatus
  expiresAt: Date
  createdAt?: Date
  rejectionReason?: string | null
  adminNotes?: string | null
  paymentDepositId?: string | null
}) {
  const id = input.id ?? randomUUID()
  const [row] = await testDb
    .insert(schema.pendingCompanies)
    .values({
      id,
      accountId: input.accountId ?? ACCOUNT_A,
      name: input.name ?? `Pending ${id.slice(0, 8)}`,
      slug: input.slug ?? `hist-${id.slice(0, 8)}`,
      email: 'private-owner@example.com',
      phone: '+96550000001',
      address: 'PRIVATE ADDRESS SENTINEL',
      businessType: 'retail',
      country: 'KW',
      dateFormat: 'YYYY-MM-DD',
      timeFormat: '12h',
      billingCycle: 'yearly',
      status: input.status ?? 'pending_payment',
      paymentDepositId: input.paymentDepositId ?? null,
      expiresAt: input.expiresAt,
      createdAt: input.createdAt ?? new Date(BASE_TIME),
      adminNotes: input.adminNotes ?? 'INTERNAL ADMIN NOTE SENTINEL',
      rejectionReason: input.rejectionReason ?? null,
      adminEmail: 'admin-secret@example.com',
      adminFullName: 'Admin Secret',
      adminPasswordHash: 'ADMIN HASH SENTINEL',
    })
    .returning()
  return row
}

async function seedPendingAtPreciseTime(input: {
  id: string
  accountId?: string
  name: string
  slug: string
  status?: PendingStatus
  expiresAt: Date
  createdAtSql: string
  rejectionReason?: string | null
}) {
  const expiresAtSql = input.expiresAt.toISOString().replace('T', ' ').replace('Z', '')
  await pglite.query(
    `INSERT INTO pending_companies
      (id, account_id, name, slug, email, business_type, country, date_format, time_format,
       billing_cycle, status, expires_at, created_at, admin_notes, rejection_reason)
     VALUES ($1, $2, $3, $4, $5, 'retail', 'KW', 'YYYY-MM-DD', '12h', 'yearly',
       $6::pending_company_status, $7::timestamp, $8::timestamp, 'INTERNAL ADMIN NOTE SENTINEL', $9)`,
    [
      input.id,
      input.accountId ?? ACCOUNT_A,
      input.name,
      input.slug,
      'private-owner@example.com',
      input.status ?? 'pending_payment',
      expiresAtSql,
      input.createdAtSql,
      input.rejectionReason ?? null,
    ],
  )
}

async function seedGateway(input: {
  accountId?: string
  pendingCompanyId: string
  orderRef: string
  status: GatewayStatus
  ownerScope?: 'platform' | 'tenant'
  reviewRequired?: boolean
  reviewReason?: string | null
  createdAt?: Date | string
}) {
  const createdAt = typeof input.createdAt === 'string' ? new Date(input.createdAt) : (input.createdAt ?? new Date(BASE_TIME))
  const ownerScope = input.ownerScope ?? 'platform'
  const [row] = await testDb
    .insert(schema.gatewayTransactions)
    .values({
      provider: 'myfatoorah',
      ownerScope,
      tenantId: null,
      connectionId: 'platform:myfatoorah:sandbox',
      accountId: input.accountId ?? ACCOUNT_A,
      subscriptionId: null,
      pendingCompanyId: input.pendingCompanyId,
      orderRef: input.orderRef,
      amount: '50.000',
      currency: 'KWD',
      periodMonths: 12,
      status: input.status,
      reviewRequired: input.reviewRequired ?? false,
      reviewReason: input.reviewReason ?? null,
      createdAt,
      updatedAt: createdAt,
    })
    .returning()
  return row
}

async function seedDeposit(input: {
  accountId?: string
  pendingCompanyId: string
  status?: DepositStatus
  createdAt?: Date
}) {
  const id = randomUUID()
  const [row] = await testDb
    .insert(schema.paymentDeposits)
    .values({
      id,
      accountId: input.accountId ?? ACCOUNT_A,
      pendingCompanyId: input.pendingCompanyId,
      amount: '50.000',
      currency: 'KWD',
      depositDate: '2026-12-01',
      status: input.status ?? 'pending',
      periodMonths: 12,
      isWalletDeposit: false,
      createdAt: input.createdAt ?? new Date(BASE_TIME),
      updatedAt: input.createdAt ?? new Date(BASE_TIME),
    })
    .returning()
  return row
}

async function seedOwnedTrialCompany(accountId: string, tenantId: string, slug: string) {
  const now = new Date()
  await testDb.insert(schema.tenants).values({
    id: tenantId,
    name: 'Trial Company',
    slug,
    email: 'trial-company@example.com',
    primaryOwnerId: accountId,
    status: 'active',
    plan: 'trial',
  })
  await testDb.insert(schema.accountTenants).values({
    accountId,
    tenantId,
    role: 'owner',
    isOwner: true,
    isActive: true,
    acceptedAt: now,
  })
  await testDb.insert(schema.subscriptions).values({
    tenantId,
    billingAccountId: accountId,
    planId: PLAN_ID,
    status: 'trial',
    isPaid: false,
    billingCycle: 'yearly',
    currentPeriodStart: now,
    currentPeriodEnd: new Date(now.getTime() + 30 * DAY_MS),
    trialEndsAt: new Date(now.getTime() + 30 * DAY_MS),
    subscribedPriceYearly: null,
  })
}

async function snapshotWritableState() {
  if (!pglite) throw new Error('PGlite instance is not initialized yet')
  const readAll = async (table: string, orderBy = 'id') =>
    (await pglite.query(`SELECT * FROM ${table} ORDER BY ${orderBy}`)).rows
  return {
    accounts: await readAll('accounts'),
    subscriptionPlans: await readAll('subscription_plans'),
    tenants: await readAll('tenants'),
    accountTenants: await readAll('account_tenants'),
    subscriptions: await readAll('subscriptions'),
    pendingCompanies: await readAll('pending_companies'),
    accountSubscriptionCredits: await readAll('account_subscription_credits'),
    gatewayTransactions: await readAll('gateway_transactions'),
    paymentDeposits: await readAll('payment_deposits'),
    branches: await readAll('branches'),
    activities: await readAll('activities'),
    users: await readAll('users'),
    tenantUsage: await readAll('tenant_usage', 'tenant_id'),
  }
}

async function requestHistoryRaw(query: string) {
  const before = await snapshotWritableState()
  const response = await GET(
    new NextRequest(`http://localhost/api/account/pending-companies${query}`),
  )
  const body = (await response.json()) as unknown
  const after = await snapshotWritableState()
  return { response, body, before, after }
}

async function readHistory(query: string) {
  const result = await requestHistoryRaw(query)
  return { ...result, body: result.body as HistoryResponse }
}

function findRequest(body: HistoryResponse, id: string): HistoryRow {
  const row = body.requests.find((request) => request.id === id)
  if (!row) throw new Error(`History response did not contain request ${id}`)
  return row
}

describe('GET /api/account/pending-companies?history=1 (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const drizzleClient = {
      query: (queryOrText: string | PgQueryConfig, values?: unknown[]) =>
        runPgliteQuery(queryOrText, values),
      release: () => {},
    }
    testDb = drizzle(drizzleClient as never, { schema })
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    signInAs(ACCOUNT_A)

    await pglite.exec('TRUNCATE TABLE accounts, tenants, subscription_plans CASCADE')
    await testDb.insert(schema.subscriptionPlans).values({
      id: PLAN_ID,
      code: 'standard',
      priceYearly: '50.000',
      currency: 'KWD',
      fileStorageCapBytes: 5368709120,
      version: 1,
    })
  })

  it('refuses an unauthenticated history read, including with a cursor, without touching any row', async () => {
    await seedAccount({ id: ACCOUNT_A, email: 'owner@example.com' })
    await seedPending({
      expiresAt: new Date(Date.now() + DAY_MS),
    })
    signInAs(null)

    const plain = await requestHistoryRaw('?history=1')
    expect(plain.response.status).toBe(401)
    expect(plain.body).toEqual({ error: 'Unauthorized' })
    expect(plain.after).toEqual(plain.before)

    const withCursor = await requestHistoryRaw('?history=1&cursor=opaque-cursor-value')
    expect(withCursor.response.status).toBe(401)
    expect(withCursor.body).toEqual({ error: 'Unauthorized' })
    expect(withCursor.after).toEqual(withCursor.before)
  })

  it('returns bounded private no-store history with only customer-safe fields and no approved rows', async () => {
    await seedAccount({ id: ACCOUNT_A, email: 'owner@example.com' })
    await seedAccount({ id: ACCOUNT_B, email: 'other@example.com' })

    const payable = await seedPending({
      name: 'Payable Company',
      slug: 'payable-company',
      expiresAt: new Date(Date.now() + DAY_MS),
      createdAt: new Date(BASE_TIME),
    })
    const rejected = await seedPending({
      name: 'Rejected Company',
      slug: 'rejected-company',
      status: 'rejected',
      expiresAt: new Date(Date.now() + DAY_MS),
      createdAt: new Date(BASE_TIME + 1000),
      rejectionReason: 'Documents did not match.',
      adminNotes: 'SECRET ADMIN NOTE MUST NEVER LEAK',
    })
    const approved = await seedPending({
      name: 'Approved Company',
      slug: 'approved-company',
      status: 'approved',
      expiresAt: new Date(Date.now() + DAY_MS),
      createdAt: new Date(BASE_TIME + 2000),
    })
    const foreign = await seedPending({
      accountId: ACCOUNT_B,
      name: 'Foreign Company',
      slug: 'foreign-company',
      expiresAt: new Date(Date.now() + DAY_MS),
      createdAt: new Date(BASE_TIME + 3000),
    })

    const { response, body, before, after } = await readHistory('?history=1&limit=50')

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(Object.keys(body).sort()).toEqual(['nextCursor', 'requests'])
    expect(body.nextCursor).toBeNull()
    expect(body.requests.map((row) => row.id).sort()).toEqual(
      [payable.id, rejected.id].sort(),
    )
    for (const row of body.requests) {
      expect(Object.keys(row).sort()).toEqual(SAFE_HISTORY_KEYS)
      expect(Number.isNaN(Date.parse(row.expiresAt))).toBe(false)
      expect(Number.isNaN(Date.parse(row.createdAt))).toBe(false)
    }

    const payableRow = findRequest(body, payable.id)
    expect(payableRow).toMatchObject({
      id: payable.id,
      name: 'Payable Company',
      slug: 'payable-company',
      businessType: 'retail',
      status: 'pending_payment',
      displayStatus: 'payable',
      reconciliationState: 'none',
      recheckOrderRef: null,
      rejectionReason: null,
    })

    const rejectedRow = findRequest(body, rejected.id)
    expect(rejectedRow).toMatchObject({
      id: rejected.id,
      status: 'rejected',
      displayStatus: 'rejected',
      reconciliationState: 'none',
      recheckOrderRef: null,
      rejectionReason: 'Documents did not match.',
    })

    const serialized = JSON.stringify(body)
    expect(serialized).not.toContain(approved.id)
    expect(serialized).not.toContain(foreign.id)
    expect(serialized).not.toContain('SECRET ADMIN NOTE MUST NEVER LEAK')
    expect(serialized).not.toContain('INTERNAL ADMIN NOTE SENTINEL')
    expect(serialized).not.toContain('admin-secret@example.com')
    expect(serialized).not.toContain('Admin Secret')
    expect(serialized).not.toContain('ADMIN HASH SENTINEL')
    expect(serialized).not.toContain('PRIVATE ADDRESS SENTINEL')
    expect(serialized).not.toContain('private-owner@example.com')
    expect(after).toEqual(before)
  })

  it('pages newest-first by createdAt DESC, id DESC with same microsecond timestamps and opaque cursor without duplicates', async () => {
    await seedAccount({ id: ACCOUNT_A, email: 'owner@example.com' })
    const newestId = '10000000-0000-4000-8000-000000000001'
    const tieIds = [
      '20000000-0000-4000-8000-000000000001',
      '30000000-0000-4000-8000-000000000001',
      '40000000-0000-4000-8000-000000000001',
      '50000000-0000-4000-8000-000000000001',
    ]
    const createdAtSql = '2026-12-01 08:00:00.123456'
    await seedPendingAtPreciseTime({
      id: newestId,
      name: 'Newest Company',
      slug: 'newest-company',
      expiresAt: new Date(Date.now() + DAY_MS),
      createdAtSql: '2026-12-02 09:00:00.654321',
    })
    for (const [index, id] of tieIds.entries()) {
      await seedPendingAtPreciseTime({
        id,
        name: `Tie Company ${index}`,
        slug: `tie-company-${index}`,
        expiresAt: new Date(Date.now() + DAY_MS),
        createdAtSql,
      })
    }

    const expectedOrder = [newestId, ...[...tieIds].sort().reverse()]
    const collected: string[] = []
    let cursor: string | null = null
    for (let page = 0; page < 5; page += 1) {
      const query =
        '?history=1&limit=2' +
        (cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`)
      const { response, body, before, after } = await readHistory(query)
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toBe('private, no-store')
      expect(body.requests.length).toBeLessThanOrEqual(2)
      collected.push(...body.requests.map((row) => row.id))
      expect(after).toEqual(before)
      cursor = body.nextCursor
      if (cursor === null) break
    }

    expect(new Set(collected).size).toBe(collected.length)
    expect(collected).toEqual(expectedOrder)
  })

  it.each([
    '?history=1&limit=0',
    '?history=1&limit=-1',
    '?history=1&limit=1.5',
    '?history=1&limit=abc',
    '?history=1&cursor=not-a-valid-cursor',
    '?history=1&limit=1&cursor=not-a-valid-cursor',
  ])('rejects an invalid history limit or cursor with 400 and no writes (%s)', async (query) => {
    await seedAccount({ id: ACCOUNT_A, email: 'owner@example.com' })
    await seedPending({ expiresAt: new Date(Date.now() + DAY_MS) })

    const { response, body, before, after } = await requestHistoryRaw(query)

    expect(response.status).toBe(400)
    expect(body).toMatchObject({ error: expect.any(String) })
    expect(after).toEqual(before)
  })

  it('defaults history to 50 rows and caps a larger positive integral limit at 50', async () => {
    await seedAccount({ id: ACCOUNT_A, email: 'owner@example.com' })
    for (let index = 0; index < 55; index += 1) {
      const id = randomUUID()
      await seedPending({
        id,
        name: `Bound Company ${index}`,
        slug: `bound-${index}-${id.slice(0, 6)}`,
        expiresAt: new Date(Date.now() + DAY_MS),
        createdAt: new Date(BASE_TIME + index * 1000),
      })
    }

    const defaultPage = await readHistory('?history=1')
    expect(defaultPage.response.status).toBe(200)
    expect(defaultPage.body.requests).toHaveLength(50)
    expect(typeof defaultPage.body.nextCursor).toBe('string')
    expect(defaultPage.after).toEqual(defaultPage.before)

    const cappedPage = await readHistory('?history=1&limit=100')
    expect(cappedPage.response.status).toBe(200)
    expect(cappedPage.body.requests).toHaveLength(50)
    expect(typeof cappedPage.body.nextCursor).toBe('string')
    expect(cappedPage.after).toEqual(cappedPage.before)
  })

  it('keeps the cursor scoped to the authenticated account and never returns another account rows', async () => {
    await seedAccount({ id: ACCOUNT_A, email: 'owner-a@example.com' })
    await seedAccount({ id: ACCOUNT_B, email: 'owner-b@example.com' })
    for (let index = 0; index < 3; index += 1) {
      await seedPending({
        accountId: ACCOUNT_A,
        name: `Account A ${index}`,
        slug: `account-a-${index}`,
        expiresAt: new Date(Date.now() + DAY_MS),
        createdAt: new Date(BASE_TIME + 10_000 + index * 1000),
      })
    }
    const bIds: string[] = []
    for (let index = 0; index < 2; index += 1) {
      const row = await seedPending({
        accountId: ACCOUNT_B,
        name: `Account B ${index}`,
        slug: `account-b-${index}`,
        expiresAt: new Date(Date.now() + DAY_MS),
        createdAt: new Date(BASE_TIME + index * 1000),
      })
      bIds.push(row.id)
    }

    const pageA = await readHistory('?history=1&limit=1')
    expect(pageA.response.status).toBe(200)
    const cursor = pageA.body.nextCursor
    expect(typeof cursor).toBe('string')
    expect(cursor).not.toBeNull()

    signInAs(ACCOUNT_B)
    const pageB = await requestHistoryRaw(
      `?history=1&limit=2&cursor=${encodeURIComponent(cursor!)}`,
    )
    expect([200, 400]).toContain(pageB.response.status)
    expect(pageB.after).toEqual(pageB.before)
    const serialized = JSON.stringify(pageB.body)
    expect(serialized).not.toContain('Account A')
    expect(serialized).not.toContain('account-a-')
    if (pageB.response.status === 200) {
      const body = pageB.body as HistoryResponse
      expect(body.requests.length).toBeLessThanOrEqual(2)
      for (const row of body.requests) {
        expect(bIds).toContain(row.id)
      }
    }
  })

  it('keeps the default GET response unchanged and accepts only literal history=1', async () => {
    await seedAccount({ id: ACCOUNT_A, email: 'owner@example.com' })
    const active = await seedPending({
      name: 'Active Pending',
      slug: 'active-pending',
      expiresAt: new Date(Date.now() + DAY_MS),
      createdAt: new Date(BASE_TIME),
    })
    await seedPending({
      name: 'Expired Pending',
      slug: 'expired-pending',
      expiresAt: new Date(Date.now() - DAY_MS),
      createdAt: new Date(BASE_TIME + 1000),
    })
    await seedPending({
      name: 'Approved Pending',
      slug: 'approved-pending',
      status: 'approved',
      expiresAt: new Date(Date.now() + DAY_MS),
      createdAt: new Date(BASE_TIME + 2000),
    })
    await seedPending({
      name: 'Rejected Pending',
      slug: 'rejected-pending',
      status: 'rejected',
      expiresAt: new Date(Date.now() + DAY_MS),
      createdAt: new Date(BASE_TIME + 3000),
    })

    const before = await snapshotWritableState()
    for (const query of ['', '?history=true', '?history=0']) {
      const response = await GET(
        new NextRequest(`http://localhost/api/account/pending-companies${query}`),
      )
      const body = (await response.json()) as Array<Record<string, unknown>>
      expect(response.status).toBe(200)
      expect(Array.isArray(body)).toBe(true)
      expect(body).toHaveLength(1)
      expect(Object.keys(body[0]).sort()).toEqual(
        [
          'billingCycle',
          'businessType',
          'createdAt',
          'expiresAt',
          'id',
          'name',
          'slug',
          'status',
        ].sort(),
      )
      expect(body[0]).toMatchObject({
        id: active.id,
        name: 'Active Pending',
        slug: 'active-pending',
        businessType: 'retail',
        status: 'pending_payment',
        billingCycle: 'yearly',
      })
      expect(Number.isNaN(Date.parse(String(body[0].expiresAt)))).toBe(false)
      expect(Number.isNaN(Date.parse(String(body[0].createdAt)))).toBe(false)
    }
    expect(await snapshotWritableState()).toEqual(before)
  })

  it('classifies an expired unfunded request as expired without extending or mutating it and hides stray rejectionReason', async () => {
    await seedAccount({ id: ACCOUNT_A, email: 'owner@example.com' })
    const expired = await seedPending({
      name: 'Expired Unfunded',
      slug: 'expired-unfunded',
      status: 'pending_payment',
      expiresAt: new Date(Date.now() - DAY_MS),
      createdAt: new Date(BASE_TIME),
      rejectionReason: 'STRAY REASON MUST NOT BE SHOWN',
    })

    const { response, body, before, after } = await readHistory('?history=1')

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    const row = findRequest(body, expired.id)
    expect(row.displayStatus).toBe('expired')
    expect(row.reconciliationState).toBe('none')
    expect(row.recheckOrderRef).toBeNull()
    expect(row.rejectionReason).toBeNull()
    expect(JSON.stringify(body)).not.toContain('STRAY REASON MUST NOT BE SHOWN')
    expect(after).toEqual(before)

    const stored = await pglite.query<{ status: string; expires_at: Date }>(
      'SELECT status, expires_at FROM pending_companies WHERE id = $1',
      [expired.id],
    )
    expect(stored.rows[0]?.status).toBe('pending_payment')
    expect(new Date(stored.rows[0]!.expires_at).getTime()).toBe(expired.expiresAt.getTime())
  })

  it('keeps an expired pending_approval visible as awaiting review with pending_deposit', async () => {
    await seedAccount({ id: ACCOUNT_A, email: 'owner@example.com' })
    const pending = await seedPending({
      name: 'Deposit Review Company',
      slug: 'deposit-review',
      status: 'pending_approval',
      expiresAt: new Date(Date.now() - DAY_MS),
      createdAt: new Date(BASE_TIME),
    })
    const deposit = await seedDeposit({
      pendingCompanyId: pending.id,
      status: 'pending',
      createdAt: new Date(BASE_TIME + 5000),
    })
    await testDb
      .update(schema.pendingCompanies)
      .set({ paymentDepositId: deposit.id })
      .where(eq(schema.pendingCompanies.id, pending.id))

    const { response, body, before, after } = await readHistory('?history=1')

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    const row = findRequest(body, pending.id)
    expect(row.status).toBe('pending_approval')
    expect(row.displayStatus).toBe('awaiting_review')
    expect(row.reconciliationState).toBe('pending_deposit')
    expect(row.recheckOrderRef).toBeNull()
    expect(after).toEqual(before)
  })

  it('shows awaiting_review for a current pending deposit and expired for an expired request with a pending deposit', async () => {
    await seedAccount({ id: ACCOUNT_A, email: 'owner@example.com' })
    const current = await seedPending({
      name: 'Current Deposit Company',
      slug: 'current-deposit',
      status: 'pending_payment',
      expiresAt: new Date(Date.now() + DAY_MS),
      createdAt: new Date(BASE_TIME),
    })
    const currentDeposit = await seedDeposit({
      pendingCompanyId: current.id,
      status: 'pending',
      createdAt: new Date(BASE_TIME + 1000),
    })
    await testDb
      .update(schema.pendingCompanies)
      .set({ paymentDepositId: currentDeposit.id })
      .where(eq(schema.pendingCompanies.id, current.id))

    const expired = await seedPending({
      name: 'Expired Deposit Company',
      slug: 'expired-deposit',
      status: 'pending_payment',
      expiresAt: new Date(Date.now() - DAY_MS),
      createdAt: new Date(BASE_TIME + 2000),
    })
    const expiredDeposit = await seedDeposit({
      pendingCompanyId: expired.id,
      status: 'pending',
      createdAt: new Date(BASE_TIME + 3000),
    })
    await testDb
      .update(schema.pendingCompanies)
      .set({ paymentDepositId: expiredDeposit.id })
      .where(eq(schema.pendingCompanies.id, expired.id))

    const { response, body, before, after } = await readHistory('?history=1')

    expect(response.status).toBe(200)
    const currentRow = findRequest(body, current.id)
    expect(currentRow.displayStatus).toBe('awaiting_review')
    expect(currentRow.reconciliationState).toBe('pending_deposit')
    expect(currentRow.recheckOrderRef).toBeNull()

    const expiredRow = findRequest(body, expired.id)
    expect(expiredRow.displayStatus).toBe('expired')
    expect(expiredRow.displayStatus).not.toBe('payable')
    expect(expiredRow.reconciliationState).toBe('pending_deposit')
    expect(expiredRow.recheckOrderRef).toBeNull()
    expect(after).toEqual(before)
  })

  it.each(['cancelled', 'failed'] as GatewayStatus[])(
    'does not treat a closed %s gateway attempt as recheckable in-flight money',
    async (status) => {
      await seedAccount({ id: ACCOUNT_A, email: 'owner@example.com' })
      const pending = await seedPending({
        name: 'Closed Attempt Company',
        slug: `closed-${status}`,
        status: 'pending_payment',
        expiresAt: new Date(Date.now() - DAY_MS),
        createdAt: new Date(BASE_TIME),
      })
      await seedGateway({
        pendingCompanyId: pending.id,
        orderRef: `PP-CLOSED-${status.toUpperCase()}`,
        status,
        reviewRequired: false,
        createdAt: new Date(BASE_TIME + 5000),
      })

      const { response, body, before, after } = await readHistory('?history=1')

      expect(response.status).toBe(200)
      const row = findRequest(body, pending.id)
      expect(row.displayStatus).toBe('expired')
      expect(row.reconciliationState).toBe('none')
      expect(row.recheckOrderRef).toBeNull()
      expect(after).toEqual(before)
    },
  )

  it('prefers in-flight pending money over newer review or closed attempts and returns the newest pending orderRef', async () => {
    await seedAccount({ id: ACCOUNT_A, email: 'owner@example.com' })
    const pending = await seedPending({
      name: 'In Flight Company',
      slug: 'in-flight-company',
      status: 'pending_payment',
      expiresAt: new Date(Date.now() - DAY_MS),
      createdAt: new Date(BASE_TIME),
    })
    await seedGateway({
      pendingCompanyId: pending.id,
      orderRef: 'PP-OLDER-PENDING',
      status: 'pending',
      createdAt: new Date(BASE_TIME + 1000),
    })
    await seedGateway({
      pendingCompanyId: pending.id,
      orderRef: 'PP-HISTORY-INFLIGHT',
      status: 'pending',
      createdAt: new Date(BASE_TIME + 5000),
    })
    await seedGateway({
      pendingCompanyId: pending.id,
      orderRef: 'PP-NEWER-REVIEW',
      status: 'needs_review',
      createdAt: new Date(BASE_TIME + 7000),
    })
    await seedGateway({
      pendingCompanyId: pending.id,
      orderRef: 'PP-NEWEST-CANCELLED',
      status: 'cancelled',
      createdAt: new Date(BASE_TIME + 9000),
    })

    const { response, body, before, after } = await readHistory('?history=1')

    expect(response.status).toBe(200)
    const row = findRequest(body, pending.id)
    expect(row.displayStatus).toBe('in_flight')
    expect(row.reconciliationState).toBe('in_flight')
    expect(row.recheckOrderRef).toBe('PP-HISTORY-INFLIGHT')
    expect(after).toEqual(before)
  })

  it('prefers needs_review money over pending_deposit and closed attempts with no recheckOrderRef', async () => {
    await seedAccount({ id: ACCOUNT_A, email: 'owner@example.com' })
    const pending = await seedPending({
      name: 'Needs Review Company',
      slug: 'needs-review-co',
      status: 'pending_payment',
      expiresAt: new Date(Date.now() - DAY_MS),
      createdAt: new Date(BASE_TIME),
    })
    await seedGateway({
      pendingCompanyId: pending.id,
      orderRef: 'PP-HISTORY-REVIEW',
      status: 'needs_review',
      reviewReason: 'Payment could not be applied automatically',
      createdAt: new Date(BASE_TIME + 1000),
    })
    const deposit = await seedDeposit({
      pendingCompanyId: pending.id,
      status: 'pending',
      createdAt: new Date(BASE_TIME + 3000),
    })
    await testDb
      .update(schema.pendingCompanies)
      .set({ paymentDepositId: deposit.id })
      .where(eq(schema.pendingCompanies.id, pending.id))
    await seedGateway({
      pendingCompanyId: pending.id,
      orderRef: 'PP-NEWER-CANCELLED',
      status: 'cancelled',
      createdAt: new Date(BASE_TIME + 9000),
    })

    const { response, body, before, after } = await readHistory('?history=1')

    expect(response.status).toBe(200)
    const row = findRequest(body, pending.id)
    expect(row.displayStatus).toBe('needs_review')
    expect(row.reconciliationState).toBe('needs_review')
    expect(row.recheckOrderRef).toBeNull()
    expect(after).toEqual(before)
  })

  it.each([
    {
      label: 'duplicate payment',
      status: 'duplicate' as GatewayStatus,
      reviewRequired: false,
    },
    {
      label: 'failed payment with reviewRequired',
      status: 'failed' as GatewayStatus,
      reviewRequired: true,
    },
  ])(
    'treats unapplied funds ($label) as needs_review instead of expired or payable',
    async ({ status, reviewRequired }) => {
      await seedAccount({ id: ACCOUNT_A, email: 'owner@example.com' })
      const pending = await seedPending({
        name: 'Unapplied Funds Company',
        slug: `unapplied-${status}`,
        status: 'pending_payment',
        expiresAt: new Date(Date.now() - DAY_MS),
        createdAt: new Date(BASE_TIME),
      })
      await seedGateway({
        pendingCompanyId: pending.id,
        orderRef: `PP-UNAPPLIED-${status.toUpperCase()}`,
        status,
        reviewRequired,
        reviewReason: 'Money was received but not applied',
        createdAt: new Date(BASE_TIME + 5000),
      })

      const { response, body, before, after } = await readHistory('?history=1')

      expect(response.status).toBe(200)
      const row = findRequest(body, pending.id)
      expect(row.displayStatus).toBe('needs_review')
      expect(row.reconciliationState).toBe('needs_review')
      expect(row.recheckOrderRef).toBeNull()
      expect(after).toEqual(before)
    },
  )

  it('treats a success gateway row on an unapproved pending request as needs_review, never payable', async () => {
    await seedAccount({ id: ACCOUNT_A, email: 'owner@example.com' })
    const pending = await seedPending({
      name: 'Unapproved Success Company',
      slug: 'unapproved-success',
      status: 'pending_payment',
      expiresAt: new Date(Date.now() + DAY_MS),
      createdAt: new Date(BASE_TIME),
    })
    await seedGateway({
      pendingCompanyId: pending.id,
      orderRef: 'PP-SUCCESS-UNAPPROVED',
      status: 'success',
      createdAt: new Date(BASE_TIME + 5000),
    })

    const { response, body, before, after } = await readHistory('?history=1')

    expect(response.status).toBe(200)
    const row = findRequest(body, pending.id)
    expect(row.displayStatus).toBe('needs_review')
    expect(row.reconciliationState).toBe('needs_review')
    expect(row.status).not.toBe('approved')
    expect(row.recheckOrderRef).toBeNull()
    expect(after).toEqual(before)
  })

  it('ignores gateway and deposit rows linked by pending id but owned by another account', async () => {
    await seedAccount({ id: ACCOUNT_A, email: 'owner-a@example.com' })
    await seedAccount({ id: ACCOUNT_B, email: 'owner-b@example.com' })
    const own = await seedPending({
      accountId: ACCOUNT_A,
      name: 'Own Pending',
      slug: 'own-foreign-linked',
      status: 'pending_payment',
      expiresAt: new Date(Date.now() + DAY_MS),
      createdAt: new Date(BASE_TIME),
    })
    await seedGateway({
      accountId: ACCOUNT_B,
      pendingCompanyId: own.id,
      orderRef: 'PP-FOREIGN-ACCOUNT-GATEWAY',
      status: 'pending',
      createdAt: new Date(BASE_TIME + 5000),
    })
    await seedDeposit({
      accountId: ACCOUNT_B,
      pendingCompanyId: own.id,
      status: 'pending',
      createdAt: new Date(BASE_TIME + 6000),
    })

    const { response, body, before, after } = await readHistory('?history=1')

    expect(response.status).toBe(200)
    const row = findRequest(body, own.id)
    expect(row.displayStatus).toBe('payable')
    expect(row.reconciliationState).toBe('none')
    expect(row.recheckOrderRef).toBeNull()
    expect(after).toEqual(before)
  })

  it('marks a payable historical request as blocked_upgrade when the account owns an unpaid trial company', async () => {
    await seedAccount({
      id: ACCOUNT_A,
      email: 'owner@example.com',
      trialUsedAt: new Date(BASE_TIME),
    })
    await seedOwnedTrialCompany(
      ACCOUNT_A,
      '10000000-0000-4000-8000-000000000001',
      'owned-trial-co',
    )
    const pending = await seedPending({
      name: 'Blocked Pending Company',
      slug: 'blocked-pending',
      status: 'pending_payment',
      expiresAt: new Date(Date.now() + DAY_MS),
      createdAt: new Date(BASE_TIME),
    })

    const { response, body, before, after } = await readHistory('?history=1')

    expect(response.status).toBe(200)
    const row = findRequest(body, pending.id)
    expect(row.displayStatus).toBe('blocked_upgrade')
    expect(row.reconciliationState).toBe('none')
    expect(row.recheckOrderRef).toBeNull()
    expect(after).toEqual(before)
  })

  it('isolates history by account and never returns another account request or its linked money', async () => {
    await seedAccount({ id: ACCOUNT_A, email: 'owner-a@example.com' })
    await seedAccount({ id: ACCOUNT_B, email: 'owner-b@example.com' })
    const own = await seedPending({
      accountId: ACCOUNT_A,
      name: 'Own Pending',
      slug: 'own-pending',
      status: 'pending_payment',
      expiresAt: new Date(Date.now() + DAY_MS),
      createdAt: new Date(BASE_TIME),
    })
    const foreignPending = await seedPending({
      accountId: ACCOUNT_B,
      name: 'Foreign Pending',
      slug: 'foreign-pending',
      status: 'pending_payment',
      expiresAt: new Date(Date.now() - DAY_MS),
      createdAt: new Date(BASE_TIME + 1000),
    })
    await seedGateway({
      accountId: ACCOUNT_B,
      pendingCompanyId: foreignPending.id,
      orderRef: 'PP-FOREIGN-INFLIGHT',
      status: 'pending',
      createdAt: new Date(BASE_TIME + 5000),
    })
    await seedDeposit({
      accountId: ACCOUNT_B,
      pendingCompanyId: foreignPending.id,
      status: 'pending',
      createdAt: new Date(BASE_TIME + 6000),
    })

    const { response, body, before, after } = await readHistory('?history=1')

    expect(response.status).toBe(200)
    expect(body.requests.map((row) => row.id)).toEqual([own.id])
    expect(JSON.stringify(body)).not.toContain(foreignPending.id)
    expect(JSON.stringify(body)).not.toContain('Foreign Pending')
    const row = findRequest(body, own.id)
    expect(row.displayStatus).toBe('payable')
    expect(row.reconciliationState).toBe('none')
    expect(row.recheckOrderRef).toBeNull()
    expect(after).toEqual(before)
  })
})
