/** @jest-environment node */

/**
 * The branch scope of the member of a company, with the production context
 * (review round 3).
 *
 * The other tests of the link of a payment replace the context of a
 * transaction of the company. This one does not: the scope of the person is
 * loaded from the database by the production loader, inside the transaction,
 * and the role of the company is set, so the row level security of the
 * product applies to the very statements of the route.
 *
 * The member of the company is a cashier of one branch: the sale of another
 * branch is a sale that does not exist for them, and the sale of their branch
 * is theirs.
 */

import crypto from 'node:crypto'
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

type PgQueryConfig = { text: string; values?: unknown[]; rowMode?: 'array' }

interface FakeClient {
  query(queryOrText: string | PgQueryConfig, values?: unknown[]): Promise<{
    rows: unknown[]
    rowCount: number
    fields: unknown
    command: string
  }>
  release(): void
}

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

/** The client of the test, once it is built. */
function getTestDb() {
  if (!testDb) throw new Error('PGlite testDb is not initialized yet')
  return testDb
}

/**
 * The client the production pool hands out.
 *
 * The production context of a transaction asks the pool for a connection, and
 * the connection is the one of the test: only the pool is replaced, the
 * context of the transaction is the one of the product.
 */
function getFakeClient(): FakeClient {
  const holder = globalThis as unknown as { __pospayBranchClient?: FakeClient }
  if (!holder.__pospayBranchClient) {
    holder.__pospayBranchClient = {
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
          rowCount: res.affectedRows ?? res.rows.length,
          fields: res.fields,
          command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
        }
      },
      release() {},
    }
  }
  return holder.__pospayBranchClient
}

jest.mock('@/lib/db/pool', () => {
  const pool = {
    connect: async () => getFakeClient(),
    query: (text: string, params?: unknown[]) => getFakeClient().query(text, params),
    end: async () => {},
  }
  return {
    getTenantPool: () => pool,
    getSharedPool: () => pool,
    closeSharedPool: async () => {},
  }
})

/**
 * The privileged read of a connection runs on the privileged login, which is
 * a connection of its own in the product. PGlite has a single connection, so
 * the read runs on the very same one, with the role of the login put back
 * for the length of the read: the table of the connections is under forced
 * row level security, and the role of the company may not read it.
 *
 * The context of the transaction of the company is not replaced: it is the
 * one of the product, with the scope of the person loaded from the database.
 */
jest.mock('@/lib/db', () => {
  const actual = jest.requireActual<typeof import('@/lib/db')>('@/lib/db')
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
    ...actual,
    db: dbProxy,
    withoutTenant: jest.fn(async (cb: (db: unknown) => Promise<unknown>) => {
      await getTestDb().execute('RESET ROLE')
      try {
        return await cb(getTestDb())
      } finally {
        await getTestDb().execute('SET LOCAL ROLE pospay_tenant')
      }
    }),
  }
})

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
  logInfo: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

import { encryptSecret, paymentConnectionAad } from '@/lib/crypto/secret-box'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { resetGatewayFetchImpl, setGatewayFetchImpl } from '@/lib/payments/gateways/config'
import type { GatewayFetch } from '@/lib/payments/gateways/types'
import {
  POST as createPaymentLink,
  GET as readPaymentLink,
} from '@/app/api/sales/[id]/payment-link/route'

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const ACTIVITY_A = 'b0000000-0000-4000-8000-00000000000a'
const BRANCH_A = 'c0000000-0000-4000-8000-00000000000a'
const BRANCH_B = 'c0000000-0000-4000-8000-00000000000b'
const USER_CASHIER = '33333333-3333-4333-8333-333333333333'
const CONN_A = '44444444-4444-4444-8444-444444444444'
const SALE_OTHER_BRANCH = '66666666-6666-4666-8666-666666666666'
const SALE_OWN_BRANCH = '77777777-7777-4777-8777-777777777777'

const API_KEY = 'myfatoorah_fake_api_key_1234'
const WEBHOOK_SECRET = 'myfatoorah_fake_webhook_secret'
const CHECKOUT_URL = 'https://pay.example.com/invoice/5001'

const FAKE_SECRETS_KEY = crypto.randomBytes(32).toString('base64')

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

/** The url the provider answered with, and the calls it was asked for. */
let providerCalls: string[] = []

const fakeCheckoutFetch: GatewayFetch = (async (url: string) => {
  providerCalls.push(url)

  if (url.includes('/SendPayment')) {
    return {
      ok: true,
      status: 200,
      json: async () => ({
        Data: { InvoiceId: 5001, InvoiceURL: CHECKOUT_URL },
      }),
      text: async () => '{}',
    } as never
  }

  return { ok: true, status: 200, json: async () => ({}), text: async () => '{}' } as never
}) as GatewayFetch

/** The session of a cashier of the branch B. */
function buildScopedSession() {
  return {
    user: {
      id: USER_CASHIER,
      accountId: null,
      email: 'cashier@example.com',
      name: 'Cashier',
      role: 'cashier',
      tenantId: TENANT_A,
      tenantSlug: 'alpha-store',
      tenantName: 'Alpha Store',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: false,
      mode: 'company' as const,
    },
  }
}

function linkRequest(saleId: string, body: Record<string, unknown>) {
  return new NextRequest(`http://localhost/api/sales/${saleId}/payment-link`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

beforeAll(async () => {
  process.env.PAYMENT_SECRETS_KEY = FAKE_SECRETS_KEY
  process.env.PAYMENT_SECRETS_KEY_VERSION = '1'
  process.env.NEXT_PUBLIC_APP_URL = 'https://app.example.com'
  // The role of the company is set inside the transaction of the product, so
  // the row level security of the product applies to the route.
  process.env.DATABASE_APP_ROLE = 'pospay_tenant'

  pglite = new PGlite()

  const drizzleDir = path.join(process.cwd(), 'drizzle')
  const journal = JSON.parse(
    fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8'),
  ) as { entries: Array<{ tag: string }> }

  for (const entry of journal.entries) {
    const rawSql = fs.readFileSync(path.join(drizzleDir, entry.tag + '.sql'), 'utf8')
    for (const piece of rawSql
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter((s) => s.length > 0)) {
      await pglite.exec(piece)
    }
  }

  testDb = drizzle(getFakeClient() as never, { schema })

  await testDb.insert(schema.tenants).values({
    id: TENANT_A,
    name: 'Alpha Store',
    slug: 'alpha-store',
    email: 'alpha@example.com',
    currency: 'KWD',
    timezone: 'Asia/Kuwait',
  })

  await testDb.insert(schema.activities).values({
    id: ACTIVITY_A,
    tenantId: TENANT_A,
    name: 'retail',
    businessType: 'retail',
    isDefault: true,
    isActive: true,
  })

  await testDb.insert(schema.branches).values([
    {
      id: BRANCH_A,
      tenantId: TENANT_A,
      activityId: ACTIVITY_A,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    },
    {
      id: BRANCH_B,
      tenantId: TENANT_A,
      activityId: ACTIVITY_A,
      name: 'Second',
      code: 'SECOND',
      isDefault: false,
      isActive: true,
    },
  ])

  await testDb.insert(schema.users).values({
    id: USER_CASHIER,
    tenantId: TENANT_A,
    email: 'cashier@example.com',
    passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
    fullName: 'Cashier of the second branch',
    role: 'cashier',
    accessMode: 'scoped',
    isActive: true,
  })

  // The grant of the person: the second branch, and nothing else.
  await testDb.insert(schema.userScopes).values({
    tenantId: TENANT_A,
    userId: USER_CASHIER,
    branchId: BRANCH_B,
  })

  await testDb.insert(schema.paymentConnections).values({
    id: CONN_A,
    tenantId: TENANT_A,
    provider: 'myfatoorah',
    mode: 'sandbox',
    baseCurrency: 'KWD',
    sandboxSecretEnc: encryptSecret(
      JSON.stringify({ apiKey: API_KEY, webhookSecret: WEBHOOK_SECRET }),
      paymentConnectionAad({
        tenantId: TENANT_A,
        connectionId: CONN_A,
        provider: 'myfatoorah',
        mode: 'sandbox',
      }),
    ),
    sandboxSecretLast4: '1234',
  })

  await testDb.insert(schema.sales).values([
    {
      id: SALE_OTHER_BRANCH,
      tenantId: TENANT_A,
      branchId: BRANCH_A,
      invoiceNo: 'INV-A-1',
      subtotal: '100.000',
      total: '100.000',
      paidAmount: '0.000',
      status: 'pending',
    },
    {
      id: SALE_OWN_BRANCH,
      tenantId: TENANT_A,
      branchId: BRANCH_B,
      invoiceNo: 'INV-A-2',
      subtotal: '100.000',
      total: '100.000',
      paidAmount: '0.000',
      status: 'pending',
    },
  ])
}, 240_000)

afterAll(async () => {
  resetGatewayFetchImpl()
  if (pglite) await pglite.close()
})

beforeEach(async () => {
  jest.clearAllMocks()
  providerCalls = []
  setGatewayFetchImpl(fakeCheckoutFetch)
  mockAuthWithCompany.mockResolvedValue(buildScopedSession())
  mockResolveUserIdRequired.mockResolvedValue(USER_CASHIER)

  await testDb.delete(schema.gatewayTransactions)
  await testDb
    .update(schema.sales)
    .set({ paidAmount: '0.000', status: 'pending' })
    .where(eq(schema.sales.tenantId, TENANT_A))
})

describe('the branch scope of the member of a company, with the production context (review round 3)', () => {
  it('answers like a sale that does not exist for a sale of another branch', async () => {
    // The scope of the person is loaded by the production loader, inside the
    // transaction of the company: the cashier of the second branch never sees
    // the sale of the first branch.
    const response = await createPaymentLink(
      linkRequest(SALE_OTHER_BRANCH, { provider: 'myfatoorah' }),
      { params: Promise.resolve({ id: SALE_OTHER_BRANCH }) },
    )

    expect(response.status).toBe(404)
    expect((await response.json()).error).toBe('Sale not found')

    // The provider was never asked, and nothing was written.
    expect(providerCalls).toHaveLength(0)
    expect(await testDb.select().from(schema.gatewayTransactions)).toHaveLength(0)
  })

  it('reads the links of a sale of another branch like a sale without links', async () => {
    const response = await readPaymentLink(
      new NextRequest(`http://localhost/api/sales/${SALE_OTHER_BRANCH}/payment-link`),
      { params: Promise.resolve({ id: SALE_OTHER_BRANCH }) },
    )

    expect(response.status).toBe(404)
    expect((await response.json()).error).toBe('Sale not found')
  })

  it('issues the link of a sale of the branch of the member', async () => {
    const response = await createPaymentLink(
      linkRequest(SALE_OWN_BRANCH, { provider: 'myfatoorah' }),
      { params: Promise.resolve({ id: SALE_OWN_BRANCH }) },
    )

    expect(response.status).toBe(200)
    expect(((await response.json()) as { url: string }).url).toBe(CHECKOUT_URL)

    const links = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.saleId, SALE_OWN_BRANCH))
    expect(links).toHaveLength(1)
    expect(links[0]?.status).toBe('pending')
  })

  it('refuses to change a customer for a member of one branch', async () => {
    // The customer is a record of the whole company, so changing it is a
    // company-wide action: the route refuses it for a member of one branch,
    // with the reason of the product.
    const response = await createPaymentLink(
      linkRequest(SALE_OWN_BRANCH, {
        provider: 'myfatoorah',
        customerEmail: 'typed@example.com',
        saveCustomerEmail: true,
      }),
      { params: Promise.resolve({ id: SALE_OWN_BRANCH }) },
    )

    expect(response.status).toBe(403)
    const body = (await response.json()) as { error?: string; reason?: string }
    expect(body.reason ?? body.error).toBeDefined()
    expect(providerCalls).toHaveLength(0)
  })
})
