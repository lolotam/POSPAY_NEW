/** @jest-environment node */
import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
  types?: unknown
}

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) {
    throw new Error('PGlite testDb is not initialized yet')
  }
  return testDb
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
      cb(getTestDb())
    ),
    withTenantTransaction: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      getTestDb().transaction(cb as Parameters<ReturnType<typeof drizzle>['transaction']>[0])
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

jest.mock('@/lib/admin/session', () => ({
  ...jest.requireActual('@/lib/admin/session'),
  validateAdminSession: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { validateAdminSession } from '@/lib/admin/session'
import { GET as getGatewayTransactions } from '@/app/api/sys-control/gateway-transactions/route'
import { applySalon45Draft } from '@/lib/db/test-support/replay-migrations'

const mockValidateAdminSession = validateAdminSession as jest.Mock

const SUPER_ADMIN_ID = '55555555-5555-4555-8555-555555555555'
const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const TENANT_ID = '22222222-2222-4222-8222-222222222222'
const SUBSCRIPTION_ID = '44444444-4444-4444-8444-444444444444'
const ACTIVITY_ID = 'b0000000-0000-4000-8000-00000000000a'
const BRANCH_ID = 'b0000000-0000-4000-8000-00000000000b'
const SALE_ID = '66666666-6666-4666-8666-666666666666'

/** The answer of the route, as the screen reads it. */
interface GatewayAnswer {
  rows: Array<Record<string, unknown>>
  page: number
  pageSize: number
  total: number
}

function buildRequest(query = ''): NextRequest {
  return new NextRequest(
    'http://localhost/api/sys-control/gateway-transactions' + query,
  )
}

describe('the card payments of the super admin (PGlite)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

    const drizzleClient = {
      async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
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
      },
      release: () => {},
    }

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journalPath = path.join(drizzleDir, 'meta', '_journal.json')
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')) as {
      entries: Array<{ tag: string }>
    }

    for (const entry of journal.entries) {
      const sqlPath = path.join(drizzleDir, `${entry.tag}.sql`)
      const rawSql = fs.readFileSync(sqlPath, 'utf8')
      const statements = rawSql
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)

      for (const piece of statements) {
        await pglite.exec(piece)
      }
    }
    // Station 4.5: the unnumbered draft of the station
    // (docs/pospay/specs/salon-4-5-migration.draft.sql) is applied on top of the
    // journal, because schema.ts declares its columns and its tables.
    await applySalon45Draft(pglite)


    testDb = drizzle(drizzleClient as never, { schema })

    await testDb.insert(schema.accounts).values({
      id: ACCOUNT_ID,
      email: 'owner@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Plan Owner',
      phone: '+96550000002',
    })

    await testDb.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'A Company Of Its Own',
      slug: 'a-company-of-its-own',
      email: 'company@example.com',
      primaryOwnerId: ACCOUNT_ID,
      status: 'active',
      currency: 'KWD',
      timezone: 'Asia/Kuwait',
    })

    const standardPlan = await testDb.query.subscriptionPlans.findFirst({
      where: eq(schema.subscriptionPlans.code, 'standard'),
    })

    await testDb.insert(schema.subscriptions).values({
      id: SUBSCRIPTION_ID,
      tenantId: TENANT_ID,
      billingAccountId: ACCOUNT_ID,
      planId: standardPlan!.id,
      status: 'active',
      billingCycle: 'yearly',
    })

    // The sale of the company: a row of a company always names one.
    await testDb.insert(schema.activities).values({
      id: ACTIVITY_ID,
      tenantId: TENANT_ID,
      name: 'retail',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })
    await testDb.insert(schema.branches).values({
      id: BRANCH_ID,
      tenantId: TENANT_ID,
      activityId: ACTIVITY_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })
    await testDb.insert(schema.sales).values({
      id: SALE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      invoiceNo: 'INV-GATEWAY-1',
      subtotal: '10.000',
      total: '10.000',
      paidAmount: '0.000',
      status: 'pending',
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockValidateAdminSession.mockResolvedValue({
      superAdminId: SUPER_ADMIN_ID,
      email: 'super@example.com',
    })

    await testDb.delete(schema.gatewayTransactions)

    await testDb.insert(schema.gatewayTransactions).values([
      {
        provider: 'myfatoorah',
        ownerScope: 'platform',
        tenantId: null,
        connectionId: 'platform:myfatoorah:sandbox',
        accountId: ACCOUNT_ID,
        subscriptionId: SUBSCRIPTION_ID,
        orderRef: 'PP-PLATFORM-SUCCESS',
        providerRef: 'inv-success',
        amount: '50.000',
        currency: 'KWD',
        periodMonths: 12,
        status: 'success',
        createdAt: new Date(Date.now() - 3 * 60 * 60 * 1000),
      },
      {
        provider: 'tap',
        ownerScope: 'platform',
        tenantId: null,
        connectionId: 'platform:tap:sandbox',
        accountId: ACCOUNT_ID,
        subscriptionId: SUBSCRIPTION_ID,
        orderRef: 'PP-PLATFORM-PENDING',
        providerRef: 'ch_pending',
        amount: '75.500',
        currency: 'KWD',
        periodMonths: 12,
        status: 'pending',
        createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
      },
      {
        provider: 'upayments',
        ownerScope: 'platform',
        tenantId: null,
        connectionId: 'platform:upayments:sandbox',
        accountId: ACCOUNT_ID,
        subscriptionId: null,
        orderRef: 'PP-PLATFORM-REVIEW',
        providerRef: 'track_review',
        amount: '25.000',
        currency: 'KWD',
        periodMonths: 12,
        status: 'needs_review',
        reviewRequired: true,
        reviewReason: 'refund',
        activationBlocked: true,
        activationBlockedReason: 'refund',
        createdAt: new Date(Date.now() - 1 * 60 * 60 * 1000),
      },
      {
        // The money of a company: it is never shown in the payments of the
        // platform.
        provider: 'myfatoorah',
        ownerScope: 'tenant',
        tenantId: TENANT_ID,
        connectionId: 'tenant:acme:myfatoorah:sandbox',
        accountId: null,
        subscriptionId: null,
        pendingCompanyId: null,
        saleId: SALE_ID,
        orderRef: 'PP-TENANT-ROW',
        providerRef: 'inv-tenant',
        amount: '10.000',
        currency: 'KWD',
        periodMonths: null,
        status: 'success',
        createdAt: new Date(),
      },
    ])
  })

  it('refuses the request when there is no admin session', async () => {
    mockValidateAdminSession.mockResolvedValue(null)

    const res = await getGatewayTransactions(buildRequest())
    expect(res.status).toBe(401)

    const body = (await res.json()) as { error?: string }
    expect(body.error).toBe('Unauthorized')
  })

  it('shows the rows of the platform only', async () => {
    const res = await getGatewayTransactions(buildRequest())
    expect(res.status).toBe(200)

    const body = (await res.json()) as GatewayAnswer
    const orderRefs = body.rows.map((row) => row.orderRef)
    expect(orderRefs).toContain('PP-PLATFORM-SUCCESS')
    expect(orderRefs).toContain('PP-PLATFORM-PENDING')
    expect(orderRefs).toContain('PP-PLATFORM-REVIEW')
    expect(orderRefs).not.toContain('PP-TENANT-ROW')
    expect(body.total).toBe(3)
  })

  it('names the account and the company of every row', async () => {
    const res = await getGatewayTransactions(buildRequest())
    const body = (await res.json()) as GatewayAnswer

    const row = body.rows.find((entry) => entry.orderRef === 'PP-PLATFORM-SUCCESS')
    expect(row?.accountName).toBe('Plan Owner')
    expect(row?.accountEmail).toBe('owner@example.com')
    expect(row?.tenantName).toBe('A Company Of Its Own')
  })

  it('never carries the trail of the provider or the connection of the row', async () => {
    const res = await getGatewayTransactions(buildRequest())
    const body = (await res.json()) as GatewayAnswer

    const row = body.rows[0] as Record<string, unknown>
    expect(row.events).toBeUndefined()
    expect(row.lastEvent).toBeUndefined()
    expect(row.connectionId).toBeUndefined()
  })

  it('filters the rows by their status', async () => {
    const res = await getGatewayTransactions(buildRequest('?status=pending'))
    const body = (await res.json()) as GatewayAnswer

    expect(body.rows.map((row) => row.orderRef)).toEqual(['PP-PLATFORM-PENDING'])
    expect(body.total).toBe(1)
  })

  it('filters the rows by their provider', async () => {
    const res = await getGatewayTransactions(buildRequest('?provider=tap'))
    const body = (await res.json()) as GatewayAnswer

    expect(body.rows.map((row) => row.orderRef)).toEqual(['PP-PLATFORM-PENDING'])
  })

  it('filters the rows that wait for a person', async () => {
    const res = await getGatewayTransactions(buildRequest('?review=true'))
    const body = (await res.json()) as GatewayAnswer

    expect(body.rows.map((row) => row.orderRef)).toEqual(['PP-PLATFORM-REVIEW'])
    expect(body.rows[0].reviewReason).toBe('refund')
    expect(body.rows[0].activationBlocked).toBe(true)
  })

  it('pages the rows and tells how many there are', async () => {
    const first = await getGatewayTransactions(buildRequest('?pageSize=2&page=1'))
    const firstBody = (await first.json()) as GatewayAnswer
    expect(firstBody.rows).toHaveLength(2)
    expect(firstBody.total).toBe(3)
    expect(firstBody.page).toBe(1)

    const second = await getGatewayTransactions(buildRequest('?pageSize=2&page=2'))
    const secondBody = (await second.json()) as GatewayAnswer
    expect(secondBody.rows).toHaveLength(1)
    expect(secondBody.page).toBe(2)

    // The pages do not show the same row twice.
    const firstRefs = firstBody.rows.map((row) => row.orderRef)
    const secondRefs = secondBody.rows.map((row) => row.orderRef)
    expect(firstRefs.some((ref) => secondRefs.includes(ref))).toBe(false)
  })
})
