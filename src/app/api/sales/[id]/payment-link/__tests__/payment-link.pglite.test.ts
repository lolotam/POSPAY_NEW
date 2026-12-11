/** @jest-environment node */

/**
 * D6 PR 3c-ii: the link a company hands to its customer.
 *
 * The customer pays on the hosted page of the provider of the company, so the
 * link is the money of the sale: the amount is what is still due, or a part
 * of it, and one sale has one open link at a time. The link that is open is
 * handed out again instead of a second checkout being started for the same
 * sale, and the money of the sale is never more than what is due.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { and, eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type PgQueryConfig = { text: string; values?: unknown[]; rowMode?: 'array' }

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) throw new Error('PGlite testDb is not initialized yet')
  return testDb
}

/**
 * The tenant of the context of a transaction of the company.
 *
 * The context is the session of a person of the company or the system: the
 * tenant of the transaction is the tenant of the session, or the tenant the
 * system acts for.
 */
function tenantIdOfContext(ctx: unknown): string {
  if (ctx && typeof ctx === 'object') {
    const record = ctx as { kind?: string; tenantId?: string; user?: { tenantId?: string } }
    if (typeof record.user?.tenantId === 'string') return record.user.tenantId
    if (typeof record.tenantId === 'string') return record.tenantId
  }
  throw new Error('the context of the transaction names no tenant')
}

/** True when the context is the session of a person of the company. */
function isSessionContext(ctx: unknown): boolean {
  return (
    typeof ctx === 'object' &&
    ctx !== null &&
    'user' in ctx &&
    typeof (ctx as { user?: unknown }).user === 'object'
  )
}

jest.mock('@/lib/db', () => {
  const { setRequestScope, COMPANY_SCOPE, branchScopeSetting } = jest.requireActual<
    typeof import('@/lib/branches/scope')
  >('@/lib/branches/scope')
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

  const tenantTransaction = async (
    ctx: unknown,
    cb: (tx: unknown) => Promise<unknown>,
  ) => {
    const tenantId = tenantIdOfContext(ctx)

    // The person of the company has the scope of the company, so the money
    // tables are visible to it, exactly as they are in the product.
    if (isSessionContext(ctx)) {
      setRequestScope(ctx as object, COMPANY_SCOPE)
    }

    return getTestDb().transaction(async (tx) => {
      const safeTenantId = tenantId.replace(/[^0-9a-fA-F-]/g, '')
      await tx.execute(`SELECT set_config('app.tenant_id', '${safeTenantId}', true)`)
      await tx.execute(
        `SELECT set_config('app.branch_ids', '${branchScopeSetting(COMPANY_SCOPE)}', true)`,
      )
      await tx.execute('SET LOCAL ROLE pospay_tenant')
      return cb(tx)
    })
  }

  return {
    db: dbProxy,
    withTenant: jest.fn(tenantTransaction),
    withTenantTransaction: jest.fn(tenantTransaction),
    // The privileged read of the connections of a company runs on another
    // connection in the product. Here it is the same one, so the role of the
    // company is put back for the length of the read and restored after it.
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => {
      await getTestDb().execute('RESET ROLE')
      try {
        return await cb(getTestDb())
      } finally {
        await getTestDb().execute('SET LOCAL ROLE pospay_tenant')
      }
    }),
  }
})

jest.mock('@/lib/db/tenant-context', () => {
  const { setRequestScope, COMPANY_SCOPE, branchScopeSetting } = jest.requireActual<
    typeof import('@/lib/branches/scope')
  >('@/lib/branches/scope')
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

  const tenantTransaction = async (
    ctx: unknown,
    cb: (tx: unknown) => Promise<unknown>,
  ) => {
    const tenantId = tenantIdOfContext(ctx)

    // The person of the company has the scope of the company, so the money
    // tables are visible to it, exactly as they are in the product.
    if (isSessionContext(ctx)) {
      setRequestScope(ctx as object, COMPANY_SCOPE)
    }

    return getTestDb().transaction(async (tx) => {
      const safeTenantId = tenantId.replace(/[^0-9a-fA-F-]/g, '')
      await tx.execute(`SELECT set_config('app.tenant_id', '${safeTenantId}', true)`)
      await tx.execute(
        `SELECT set_config('app.branch_ids', '${branchScopeSetting(COMPANY_SCOPE)}', true)`,
      )
      await tx.execute('SET LOCAL ROLE pospay_tenant')
      return cb(tx)
    })
  }

  return {
    db: dbProxy,
    withTenant: jest.fn(tenantTransaction),
    withTenantTransaction: jest.fn(tenantTransaction),
    // The privileged read of the connections of a company runs on another
    // connection in the product. Here it is the same one, so the role of the
    // company is put back for the length of the read and restored after it.
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => {
      await getTestDb().execute('RESET ROLE')
      try {
        return await cb(getTestDb())
      } finally {
        await getTestDb().execute('SET LOCAL ROLE pospay_tenant')
      }
    }),
    withAuthTenant: jest.fn(async () => null),
    withAuthTenantTransaction: jest.fn(async () => null),
    isUnauthorized: jest.fn(() => true),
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

/**
 * The connections of the company are read with the privileged client. The
 * real reader is kept, and one test makes it fail on purpose: a connection
 * that cannot be read is a loud failure, never a connection that is not
 * configured.
 */
jest.mock('@/lib/payments/gateways/db-connection-source', () => {
  const actual = jest.requireActual('@/lib/payments/gateways/db-connection-source') as {
    loadTenantConnection: (connectionId: string, mode: 'sandbox' | 'live') => Promise<unknown>
  }
  return {
    ...actual,
    loadTenantConnection: jest.fn((connectionId: string, mode: 'sandbox' | 'live') =>
      actual.loadTenantConnection(connectionId, mode),
    ),
  }
})

/**
 * The deadline of the provider is short in the test, so a test of a provider
 * that never answers does not wait a minute for it.
 *
 * The deadline of the product is the real one: the test only makes it
 * shorter, it does not make it another one.
 */
jest.mock('@/lib/payments/gateways/checkout-timeout', () => {
  const actual = jest.requireActual('@/lib/payments/gateways/checkout-timeout') as {
    LINK_CREATION_TIMEOUT_MS: number
  }
  return {
    ...actual,
    linkCheckoutTimeoutSignal: () => AbortSignal.timeout(50),
  }
})

import { encryptSecret, paymentConnectionAad } from '@/lib/crypto/secret-box'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { resetGatewayFetchImpl, setGatewayFetchImpl } from '@/lib/payments/gateways/config'
import { LINK_CREATION_TIMEOUT_MS } from '@/lib/payments/gateways/checkout-timeout'
import { tenantConnectionId } from '@/lib/payments/gateways/tenant-connections'
import { loadTenantConnection } from '@/lib/payments/gateways/db-connection-source'
import type { GatewayFetch } from '@/lib/payments/gateways/types'
import {
  POST as createPaymentLink,
  GET as readPaymentLink,
} from '@/app/api/sales/[id]/payment-link/route'
import { POST as checkPaymentLink } from '@/app/api/sales/[id]/payment-link/check/route'
import { applySalon45Draft } from '@/lib/db/test-support/replay-migrations'

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const TENANT_B = '22222222-2222-4222-8222-222222222222'
const BRANCH_A = 'b0000000-0000-4000-8000-00000000000a'
const BRANCH_B = 'b0000000-0000-4000-8000-00000000000b'
const USER_A = '33333333-3333-4333-8333-333333333333'
const CONN_A = '44444444-4444-4444-8444-444444444444'
const CONN_UPAY = '4d4d4d4d-4444-4444-8444-444444444444'
const SALE_A = '66666666-6666-4666-8666-666666666666'
const SALE_B = '77777777-7777-4777-8777-777777777777'
const SALE_C = '66666666-6666-4666-8666-66666666666c'
const FISCAL_YEAR_A = '88888888-8888-4888-8888-888888888888'
const SETTINGS_A = '99999999-9999-4999-8999-999999999999'
const ACC_RECEIVABLE = 'a0000000-0000-4000-8000-000000000001'
const ACC_CASH = 'a0000000-0000-4000-8000-000000000002'
const ACC_PAYABLE = 'a0000000-0000-4000-8000-000000000003'
const ACC_BANK = 'a0000000-0000-4000-8000-000000000004'

const API_KEY = 'myfatoorah_fake_api_key_1234'
const WEBHOOK_SECRET = 'myfatoorah_fake_webhook_secret'
const CHECKOUT_URL = 'https://pay.example.com/invoice/5001'

const FAKE_SECRETS_KEY = crypto.randomBytes(32).toString('base64')

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock
const mockLoadTenantConnection = loadTenantConnection as jest.Mock

function buildSession(tenantId: string) {
  return {
    user: {
      id: USER_A,
      accountId: null,
      email: 'owner@example.com',
      name: 'Owner',
      role: 'owner',
      tenantId,
      tenantSlug: 'alpha-store',
      tenantName: 'Alpha Store',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

/** The answer of the provider when a checkout is started. */
/** What the provider answers about the invoice of a link. */
let invoiceStatus = 'Paid'
/** The currency the provider names on the invoice of a checkout, when it names one. */
let checkoutCurrency: string | null = null
/**
 * The write that gives the row its address of the customer fails on purpose.
 *
 * The client of the database is a seam, and the test breaks it once: the
 * third step of the creation of a link is cut in the middle.
 */
let failTheAddressWrite = false

/**
 * The provider never answers, and only the deadline of the call stops it.
 *
 * A provider of the product may hang: the call that starts a payment is
 * given a deadline, and a provider that did not answer in time is a
 * provider that could not be reached.
 */
let hangTheProvider = false

/**
 * The link of the sale is closed while the provider is answering.
 *
 * A retry of the member of the company closes the link that is being
 * created and starts another one: the answer of the provider then belongs
 * to a link that is closed.
 */
let saleClosedWhileTheProviderAnswers: string | null = null

/** The deadline of the last call that started a payment. */
let lastCheckoutSignal: AbortSignal | null = null

const fakeCheckoutFetch: GatewayFetch = (async (url: string, options?: unknown) => {
  if (url.includes('/SendPayment')) {
    lastCheckoutSignal = (options as { signal?: AbortSignal } | undefined)?.signal ?? null

    if (hangTheProvider) {
      // The provider never answers: only the deadline of the call stops it.
      await new Promise((_resolve, reject) => {
        const signal = (options as { signal?: AbortSignal } | undefined)?.signal
        if (!signal) {
          reject(new Error('the provider was asked without a deadline'))
          return
        }
        signal.addEventListener('abort', () => reject(signal.reason))
      })
    }

    if (saleClosedWhileTheProviderAnswers) {
      // A retry of the member of the company closed the link that is being
      // created, and the answer of the provider belongs to a closed link.
      await testDb
        .update(schema.gatewayTransactions)
        .set({ status: 'cancelled' })
        .where(
          and(
            eq(schema.gatewayTransactions.saleId, saleClosedWhileTheProviderAnswers),
            eq(schema.gatewayTransactions.status, 'pending'),
          ),
        )
      saleClosedWhileTheProviderAnswers = null
    }

    return {
      ok: true,
      status: 200,
      json: async () => ({
        Data: {
          InvoiceId: 5001,
          InvoiceURL: CHECKOUT_URL,
          ...(checkoutCurrency ? { Currency: checkoutCurrency } : {}),
        },
      }),
      text: async () => '{}',
    } as never
  }
  if (url.includes('/GetPaymentStatus')) {
    // The provider answers about the invoice it is asked for: the reference
    // of the order and the amount of the link come from the row of the link.
    const body = JSON.parse(String((options as { body?: string }).body ?? '{}')) as {
      Key?: string
    }
    const [row] = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.providerRef, body.Key ?? ''))
    return {
      ok: true,
      status: 200,
      json: async () => ({
        Data: {
          InvoiceId: Number(body.Key ?? 0),
          InvoiceStatus: invoiceStatus,
          InvoiceValue: row?.amount ?? '100.000',
          Currency: 'KWD',
          CustomerReference: row?.orderRef ?? '',
          InvoiceTransactions: [
            { TransactionStatus: 'Succss', TransactionDate: '2026-01-01T00:00:00Z' },
          ],
        },
      }),
      text: async () => '{}',
    } as never
  }
  return { ok: true, status: 200, json: async () => ({}), text: async () => '{}' } as never
}) as GatewayFetch

function linkRequest(saleId: string, body: Record<string, unknown>) {
  return new NextRequest(`http://localhost/api/sales/${saleId}/payment-link`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function checkRequest(saleId: string, body: Record<string, unknown> = {}) {
  return new NextRequest(`http://localhost/api/sales/${saleId}/payment-link/check`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

beforeAll(async () => {
  process.env.PAYMENT_SECRETS_KEY = FAKE_SECRETS_KEY
  process.env.PAYMENT_SECRETS_KEY_VERSION = '1'
  process.env.NEXT_PUBLIC_APP_URL = 'https://app.example.com'

  pglite = new PGlite()

  const fakeClient = {
    async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
      const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text

      // The write that gives the row the address of the customer fails once,
      // the way a lost connection fails it in the product.
      if (
        failTheAddressWrite &&
        text.trimStart().startsWith('update') &&
        text.includes('"provider_ref"')
      ) {
        failTheAddressWrite = false
        throw new Error('the connection to the database was lost')
      }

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
  // Station 4.5: the unnumbered draft of the station
  // (docs/pospay/specs/salon-4-5-migration.draft.sql) is applied on top of the
  // journal, because schema.ts declares its columns and its tables.
  await applySalon45Draft(pglite)


  testDb = drizzle(fakeClient as never, { schema })

  await testDb.insert(schema.tenants).values([
    {
      id: TENANT_A,
      name: 'Alpha Store',
      slug: 'alpha-store',
      email: 'alpha@example.com',
      currency: 'KWD',
      timezone: 'Asia/Kuwait',
    },
    {
      id: TENANT_B,
      name: 'Beta Store',
      slug: 'beta-store',
      email: 'beta@example.com',
      currency: 'KWD',
      timezone: 'Asia/Kuwait',
    },
  ])

  await testDb.insert(schema.activities).values([
    { id: BRANCH_A, tenantId: TENANT_A, name: 'retail', businessType: 'retail', isDefault: true, isActive: true },
    { id: BRANCH_B, tenantId: TENANT_B, name: 'retail', businessType: 'retail', isDefault: true, isActive: true },
  ])

  await testDb.insert(schema.branches).values([
    {
      id: BRANCH_A,
      tenantId: TENANT_A,
      activityId: BRANCH_A,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    },
    {
      id: BRANCH_B,
      tenantId: TENANT_B,
      activityId: BRANCH_B,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    },
  ])

  await testDb.insert(schema.users).values({
    id: USER_A,
    tenantId: TENANT_A,
    email: 'owner@example.com',
    passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
    fullName: 'Alpha Owner',
    role: 'owner',
  })

  await testDb.insert(schema.paymentConnections).values([
    {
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
    },
    {
      // A second provider of the same company: UPayments knows a payment by
      // the track id of the attempt only, and it names the track id once the
      // customer chose a payment method.
      id: CONN_UPAY,
      tenantId: TENANT_A,
      provider: 'upayments',
      mode: 'sandbox',
      baseCurrency: 'KWD',
      sandboxSecretEnc: encryptSecret(
        JSON.stringify({ apiKey: 'upayments_fake_api_key', webhookSecret: 'upayments_fake_secret' }),
        paymentConnectionAad({
          tenantId: TENANT_A,
          connectionId: CONN_UPAY,
          provider: 'upayments',
          mode: 'sandbox',
        }),
      ),
      sandboxSecretLast4: '5678',
    },
  ])

  await testDb.insert(schema.fiscalYears).values({
    id: FISCAL_YEAR_A,
    tenantId: TENANT_A,
    name: '2020-2035',
    startDate: '2020-01-01',
    endDate: '2035-12-31',
    isClosed: false,
  })

  await testDb.insert(schema.chartOfAccounts).values([
    {
      id: ACC_RECEIVABLE,
      tenantId: TENANT_A,
      name: 'Accounts Receivable',
      accountNumber: '1100',
      rootType: 'asset',
      accountType: 'receivable',
      currency: 'KWD',
      isActive: true,
    },
    {
      id: ACC_CASH,
      tenantId: TENANT_A,
      name: 'Cash',
      accountNumber: '1200',
      rootType: 'asset',
      accountType: 'cash',
      currency: 'KWD',
      isActive: true,
    },
    {
      id: ACC_PAYABLE,
      tenantId: TENANT_A,
      name: 'Accounts Payable',
      accountNumber: '2100',
      rootType: 'liability',
      accountType: 'payable',
      currency: 'KWD',
      isActive: true,
    },
    {
      id: ACC_BANK,
      tenantId: TENANT_A,
      name: 'Bank',
      accountNumber: '1220',
      rootType: 'asset',
      accountType: 'cash',
      currency: 'KWD',
      isActive: true,
    },
  ])

  await testDb.insert(schema.accountingSettings).values({
    id: SETTINGS_A,
    tenantId: TENANT_A,
    defaultReceivableAccountId: ACC_RECEIVABLE,
    defaultCashAccountId: ACC_CASH,
    defaultPayableAccountId: ACC_PAYABLE,
    defaultBankAccountId: ACC_BANK,
    currentFiscalYearId: FISCAL_YEAR_A,
    autoPostSales: true,
  })

  await testDb.insert(schema.sales).values([
    {
      id: SALE_A,
      tenantId: TENANT_A,
      branchId: BRANCH_A,
      invoiceNo: 'INV-A-1',
      subtotal: '100.000',
      total: '100.000',
      paidAmount: '0.000',
      status: 'pending',
    },
    {
      id: SALE_B,
      tenantId: TENANT_B,
      branchId: BRANCH_B,
      invoiceNo: 'INV-B-1',
      subtotal: '100.000',
      total: '100.000',
      paidAmount: '0.000',
      status: 'pending',
    },
    {
      id: SALE_C,
      tenantId: TENANT_A,
      branchId: BRANCH_A,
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
  invoiceStatus = 'Paid'
  checkoutCurrency = null
  failTheAddressWrite = false
  hangTheProvider = false
  saleClosedWhileTheProviderAnswers = null
  lastCheckoutSignal = null
  setGatewayFetchImpl(fakeCheckoutFetch)
  mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_A))
  mockResolveUserIdRequired.mockResolvedValue(USER_A)

  await testDb.delete(schema.glEntries)
  await testDb.delete(schema.payments)
  await testDb.delete(schema.gatewayTransactions)
  await testDb.delete(schema.systemSettings)
  await testDb
    .update(schema.sales)
    .set({ paidAmount: '0.000', status: 'pending' })
    .where(eq(schema.sales.tenantId, TENANT_A))
})

/** The rows of the links of a sale. */
async function linksOf(saleId: string) {
  return testDb
    .select()
    .from(schema.gatewayTransactions)
    .where(eq(schema.gatewayTransactions.saleId, saleId))
}

/**
 * Two links of a sale: one that was closed and was never paid, and one that
 * is open and waits for the customer.
 */
async function insertClosedAndOpenLinks(saleId: string) {
  const inserted = await testDb
    .insert(schema.gatewayTransactions)
    .values([
      {
        provider: 'myfatoorah',
        ownerScope: 'tenant',
        tenantId: TENANT_A,
        connectionId: tenantConnectionId(CONN_A, 'sandbox'),
        saleId,
        createdBy: USER_A,
        orderRef: 'S-11111111-closedclo',
        providerRef: '5001',
        amount: '100.000',
        currency: 'KWD',
        status: 'cancelled',
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
      {
        provider: 'myfatoorah',
        ownerScope: 'tenant',
        tenantId: TENANT_A,
        connectionId: tenantConnectionId(CONN_A, 'sandbox'),
        saleId,
        createdBy: USER_A,
        orderRef: 'S-11111111-openope12',
        providerRef: '5002',
        amount: '100.000',
        currency: 'KWD',
        status: 'pending',
      },
    ])
    .returning()

  const closed = inserted.find((row) => row.status === 'cancelled')
  const open = inserted.find((row) => row.status === 'pending')
  if (!closed || !open) throw new Error('the two links of the sale were not written')
  return { closed, open }
}

describe('the link of the payment of a company (PGlite)', () => {
  it('takes the money that is still due, and keeps the url of the provider', async () => {
    const response = await createPaymentLink(linkRequest(SALE_A, { provider: 'myfatoorah' }), {
      params: Promise.resolve({ id: SALE_A }),
    })

    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      url: string
      orderRef: string
      amount: string
      expiresAt: string
    }

    expect(body.url).toBe(CHECKOUT_URL)
    expect(body.amount).toBe('100.000')
    expect(body.orderRef.startsWith('S-11111111-')).toBe(true)
    expect(body.expiresAt).toBeTruthy()

    const links = await linksOf(SALE_A)
    expect(links).toHaveLength(1)
    expect(links[0].status).toBe('pending')
    expect(links[0].ownerScope).toBe('tenant')
    expect(links[0].tenantId).toBe(TENANT_A)
    expect(links[0].saleId).toBe(SALE_A)
    expect(links[0].createdBy).toBe(USER_A)
    expect(links[0].connectionId).toBe(tenantConnectionId(CONN_A, 'sandbox'))
    expect(links[0].amount).toBe('100.000')
    expect(links[0].paymentUrl).toBe(CHECKOUT_URL)
    expect(links[0].providerRef).toBe('5001')
  })

  it('takes a part of the money that is due', async () => {
    const response = await createPaymentLink(
      linkRequest(SALE_A, { provider: 'myfatoorah', amount: '40.000' }),
      { params: Promise.resolve({ id: SALE_A }) },
    )

    expect(response.status).toBe(200)
    expect(((await response.json()) as { amount: string }).amount).toBe('40.000')

    const links = await linksOf(SALE_A)
    expect(links[0].amount).toBe('40.000')
  })

  it('refuses an amount that is more than what is still due', async () => {
    const response = await createPaymentLink(
      linkRequest(SALE_A, { provider: 'myfatoorah', amount: '100.001' }),
      { params: Promise.resolve({ id: SALE_A }) },
    )

    expect(response.status).toBe(400)
    expect((await response.json()).code).toBe('AMOUNT_OVER_OUTSTANDING')

    // Nothing was written: the customer has no link to pay.
    expect(await linksOf(SALE_A)).toHaveLength(0)
  })

  it('hands out the link that is open instead of starting a second checkout', async () => {
    const first = await createPaymentLink(linkRequest(SALE_A, { provider: 'myfatoorah' }), {
      params: Promise.resolve({ id: SALE_A }),
    })
    expect(first.status).toBe(200)
    const firstBody = (await first.json()) as { url: string; orderRef: string }

    const second = await createPaymentLink(linkRequest(SALE_A, { provider: 'myfatoorah' }), {
      params: Promise.resolve({ id: SALE_A }),
    })

    expect(second.status).toBe(409)
    const secondBody = (await second.json()) as { code: string; url: string; orderRef: string }
    expect(secondBody.code).toBe('PAYMENT_IN_PROGRESS')
    expect(secondBody.url).toBe(firstBody.url)
    expect(secondBody.orderRef).toBe(firstBody.orderRef)

    // One sale has one open link: the second request wrote nothing.
    expect(await linksOf(SALE_A)).toHaveLength(1)
  })

  it('refuses a provider the company is not connected to', async () => {
    const response = await createPaymentLink(linkRequest(SALE_A, { provider: 'tap' }), {
      params: Promise.resolve({ id: SALE_A }),
    })

    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('CONNECTOR_NOT_READY')
    expect(await linksOf(SALE_A)).toHaveLength(0)
  })

  it('keeps working for a provider the platform hides from the customers', async () => {
    // The platform hides a provider from the offering, but a connection that
    // is already working is never broken by that.
    await testDb.insert(schema.systemSettings).values({
      key: 'payment_connector_visibility',
      value: { myfatoorah: false },
    })

    const response = await createPaymentLink(linkRequest(SALE_A, { provider: 'myfatoorah' }), {
      params: Promise.resolve({ id: SALE_A }),
    })

    expect(response.status).toBe(200)
    expect(await linksOf(SALE_A)).toHaveLength(1)
  })

  it('answers 404 for the sale of another company', async () => {
    const response = await createPaymentLink(linkRequest(SALE_B, { provider: 'myfatoorah' }), {
      params: Promise.resolve({ id: SALE_B }),
    })

    expect(response.status).toBe(404)
    expect(await linksOf(SALE_B)).toHaveLength(0)
  })

  it('refuses a sale that is paid in full', async () => {
    // The money of the sale was paid: there is nothing left to ask for.
    await testDb.insert(schema.payments).values({
      tenantId: TENANT_A,
      saleId: SALE_A,
      branchId: BRANCH_A,
      amount: '100.000',
      method: 'cash',
    })
    await testDb
      .update(schema.sales)
      .set({ paidAmount: '100.000', status: 'completed' })
      .where(eq(schema.sales.id, SALE_A))

    const response = await createPaymentLink(linkRequest(SALE_A, { provider: 'myfatoorah' }), {
      params: Promise.resolve({ id: SALE_A }),
    })

    expect(response.status).toBe(400)
    expect((await response.json()).code).toBe('SALE_NOT_PAYABLE')
    expect(await linksOf(SALE_A)).toHaveLength(0)
  })
})

describe('the check of the status of a link (PGlite)', () => {
  it('asks the provider and applies the payment of the customer', async () => {
    const created = await createPaymentLink(linkRequest(SALE_A, { provider: 'myfatoorah' }), {
      params: Promise.resolve({ id: SALE_A }),
    })
    expect(created.status).toBe(200)

    const response = await checkPaymentLink(checkRequest(SALE_A), {
      params: Promise.resolve({ id: SALE_A }),
    })

    expect(response.status).toBe(200)
    expect((await response.json()).status).toBe('applied')

    // The money of the customer is a payment of the company now.
    const payments = await testDb
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, SALE_A))
    expect(payments).toHaveLength(1)
    expect(payments[0].method).toBe('online')
    expect(payments[0].amount).toBe('100.000')

    const links = await linksOf(SALE_A)
    expect(links[0].status).toBe('success')
    expect(links[0].paymentId).toBe(payments[0].id)
  })

  it('answers 404 when the sale has no link at all', async () => {
    const response = await checkPaymentLink(checkRequest(SALE_A), {
      params: Promise.resolve({ id: SALE_A }),
    })

    expect(response.status).toBe(404)
    expect((await response.json()).code).toBe('NO_PAYMENT_LINK')
  })

  it('asks the provider once every few seconds, not once per press', async () => {
    // The customer has not paid yet: the link stays open, so a second press
    // would ask the provider again.
    invoiceStatus = 'Pending'

    await createPaymentLink(linkRequest(SALE_A, { provider: 'myfatoorah' }), {
      params: Promise.resolve({ id: SALE_A }),
    })

    const first = await checkPaymentLink(checkRequest(SALE_A), {
      params: Promise.resolve({ id: SALE_A }),
    })
    expect(first.status).toBe(200)
    expect((await first.json()).status).toBe('pending')

    const second = await checkPaymentLink(checkRequest(SALE_A), {
      params: Promise.resolve({ id: SALE_A }),
    })
    expect(second.status).toBe(429)
    expect((await second.json()).code).toBe('CHECK_THROTTLED')
  })
})

describe('the money of the customer of a company (PGlite)', () => {
  it('refuses the read of the links of a sale without the permission', async () => {
    // A member of the company that may only read the reports sees no link of
    // a sale: the link of a sale is the money of that sale.
    const session = buildSession(TENANT_A)
    mockAuthWithCompany.mockResolvedValue({
      ...session,
      user: { ...session.user, role: 'report_user' },
    })

    const response = await readPaymentLink(
      new NextRequest(`http://localhost/api/sales/${SALE_A}/payment-link`),
      { params: Promise.resolve({ id: SALE_A }) },
    )

    expect(response.status).toBe(403)
  })

  it('answers 503 when the connections of the company cannot be read', async () => {
    // A connection that cannot be read is not a connection that is not
    // configured: the screen cannot be built and it says so.
    mockLoadTenantConnection.mockImplementationOnce(async () => {
      throw new Error('the payment connections cannot be read right now')
    })

    const response = await readPaymentLink(
      new NextRequest(`http://localhost/api/sales/${SALE_A}/payment-link`),
      { params: Promise.resolve({ id: SALE_A }) },
    )

    expect(response.status).toBe(503)
  })

  it('refuses a checkout that the provider made in another currency', async () => {
    // The invoice of the provider is in another currency: the money of the
    // customer is not the money of this sale, and the link is closed.
    checkoutCurrency = 'USD'

    const response = await createPaymentLink(linkRequest(SALE_A, { provider: 'myfatoorah' }), {
      params: Promise.resolve({ id: SALE_A }),
    })

    expect(response.status).toBe(502)
    expect((await response.json()).code).toBe('CURRENCY_MISMATCH')

    const links = await linksOf(SALE_A)
    expect(links).toHaveLength(1)
    expect(links[0].status).toBe('cancelled')
    expect(links[0].paymentUrl).toBeNull()

    // The reference of the provider is kept: the invoice of the provider
    // exists, and the money of the customer may arrive under it.
    expect(links[0].providerRef).toBe('5001')
  })

  it('closes the link and keeps the reference of the provider when the address cannot be saved', async () => {
    // The provider answered, and the write of the address of the customer
    // fails: the customer has nothing to pay, so the row is closed instead
    // of waiting for a day with nothing in it.
    failTheAddressWrite = true

    const response = await createPaymentLink(linkRequest(SALE_A, { provider: 'myfatoorah' }), {
      params: Promise.resolve({ id: SALE_A }),
    })

    expect(response.status).toBe(502)

    const links = await linksOf(SALE_A)
    expect(links).toHaveLength(1)
    expect(links[0].status).toBe('cancelled')
    expect(links[0].paymentUrl).toBeNull()

    // The reference of the provider is kept: the money of the customer may
    // arrive under it, and a person has to see it.
    expect(links[0].providerRef).toBe('5001')
  })

  it('gives the provider of a checkout a deadline', async () => {
    // The provider is asked outside of any transaction of the company: a
    // provider that hangs must not hold the request of a member of the
    // company for ever.
    const response = await createPaymentLink(linkRequest(SALE_A, { provider: 'myfatoorah' }), {
      params: Promise.resolve({ id: SALE_A }),
    })

    expect(response.status).toBe(200)

    // The deadline travels with the call of the provider.
    expect(lastCheckoutSignal).toBeInstanceOf(AbortSignal)

    // The deadline of the product is well under the grace of a link that
    // carries no address of the customer (two minutes).
    expect(LINK_CREATION_TIMEOUT_MS).toBeLessThan(2 * 60 * 1000)
  })

  it('closes the link and answers 502 when the provider does not answer in time', async () => {
    // The provider never answers: the deadline of the call stops it, and a
    // provider that did not answer in time is a provider that could not be
    // reached.
    hangTheProvider = true

    const response = await createPaymentLink(linkRequest(SALE_A, { provider: 'myfatoorah' }), {
      params: Promise.resolve({ id: SALE_A }),
    })

    expect(response.status).toBe(502)

    const links = await linksOf(SALE_A)
    expect(links).toHaveLength(1)
    expect(links[0].status).toBe('cancelled')
    expect(links[0].paymentUrl).toBeNull()
  })

  it('answers 409 and keeps the reference of the provider when the link was closed while it was created', async () => {
    // A retry of the member of the company closed the link that was being
    // created and started another one. The answer of the provider belongs to
    // a closed link: the customer is already waiting for another one, so no
    // address is written on the closed link, and the route says so.
    saleClosedWhileTheProviderAnswers = SALE_A

    const response = await createPaymentLink(linkRequest(SALE_A, { provider: 'myfatoorah' }), {
      params: Promise.resolve({ id: SALE_A }),
    })

    expect(response.status).toBe(409)
    const body = (await response.json()) as { code?: string }
    expect(body.code).toBe('PAYMENT_LINK_CLOSED')

    const links = await linksOf(SALE_A)
    expect(links).toHaveLength(1)
    expect(links[0].status).toBe('cancelled')

    // No address of the customer is written on a link that is closed.
    expect(links[0].paymentUrl).toBeNull()

    // The reference of the provider is kept by id: the money of the customer
    // may arrive under it, and a person has to see it.
    expect(links[0].providerRef).toBe('5001')
  })

  it('closes a link that was never given to the customer', async () => {
    // The creation of a link was cut in the middle: the row is open and it
    // carries no address. It must not hold the sale hostage for a day.
    await testDb.insert(schema.gatewayTransactions).values({
      provider: 'myfatoorah',
      ownerScope: 'tenant',
      tenantId: TENANT_A,
      connectionId: tenantConnectionId(CONN_A, 'sandbox'),
      saleId: SALE_A,
      createdBy: USER_A,
      orderRef: 'S-11111111-orphanorph',
      providerRef: null,
      amount: '100.000',
      currency: 'KWD',
      status: 'pending',
      createdAt: new Date(Date.now() - 3 * 60 * 1000),
    })

    const response = await createPaymentLink(linkRequest(SALE_A, { provider: 'myfatoorah' }), {
      params: Promise.resolve({ id: SALE_A }),
    })

    expect(response.status).toBe(200)

    const links = await linksOf(SALE_A)
    expect(links).toHaveLength(2)

    // The link that carries no address is closed, and the new one is open.
    const orphan = links.find((link) => link.orderRef === 'S-11111111-orphanorph')
    expect(orphan?.status).toBe('cancelled')
    expect(orphan?.paymentUrl).toBeNull()

    const open = links.find((link) => link.status === 'pending')
    expect(open?.paymentUrl).toBe(CHECKOUT_URL)
  })

  it('keeps a link that the customer has', async () => {
    // The customer got the link three minutes ago: it is open, and a new
    // checkout is not started under it.
    await testDb.insert(schema.gatewayTransactions).values({
      provider: 'myfatoorah',
      ownerScope: 'tenant',
      tenantId: TENANT_A,
      connectionId: tenantConnectionId(CONN_A, 'sandbox'),
      saleId: SALE_C,
      createdBy: USER_A,
      orderRef: 'S-11111111-openope13',
      providerRef: '5003',
      paymentUrl: CHECKOUT_URL,
      amount: '100.000',
      currency: 'KWD',
      status: 'pending',
      createdAt: new Date(Date.now() - 3 * 60 * 1000),
    })

    const response = await createPaymentLink(linkRequest(SALE_C, { provider: 'myfatoorah' }), {
      params: Promise.resolve({ id: SALE_C }),
    })

    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('PAYMENT_IN_PROGRESS')

    const links = await linksOf(SALE_C)
    expect(links).toHaveLength(1)
    expect(links[0].status).toBe('pending')
    expect(links[0].paymentUrl).toBe(CHECKOUT_URL)
  })

  it('answers the state of a row the provider cannot look up, without asking anybody', async () => {
    // UPayments knows a payment by the track id of the attempt only, and the
    // row carries none yet: the provider is not asked at all, and the
    // reservation of the next ask is not spent.
    await testDb.insert(schema.gatewayTransactions).values({
      provider: 'upayments',
      ownerScope: 'tenant',
      tenantId: TENANT_A,
      connectionId: tenantConnectionId(CONN_UPAY, 'sandbox'),
      saleId: SALE_A,
      createdBy: USER_A,
      orderRef: 'S-11111111-upayupayupay',
      providerRef: null,
      amount: '100.000',
      currency: 'KWD',
      status: 'pending',
    })

    const first = await checkPaymentLink(checkRequest(SALE_A), {
      params: Promise.resolve({ id: SALE_A }),
    })

    expect(first.status).toBe(200)
    expect((await first.json()).status).toBe('pending')

    // The throttle of the provider was not spent.
    const second = await checkPaymentLink(checkRequest(SALE_A), {
      params: Promise.resolve({ id: SALE_A }),
    })
    expect(second.status).toBe(200)
  })

  it('asks about the row the member of the company names', async () => {
    // The customer paid the first link after it was closed: the money of the
    // customer is taken. The second link is open. The member of the company
    // names the row they want to hear about, so the provider is asked about
    // that row and not about the other one.
    const { closed, open } = await insertClosedAndOpenLinks(SALE_A)

    const response = await checkPaymentLink(checkRequest(SALE_A, { linkId: closed.id }), {
      params: Promise.resolve({ id: SALE_A }),
    })

    expect(response.status).toBe(200)
    const body = (await response.json()) as { status: string; reason?: string }
    expect(body.status).toBe('needs_review')
    expect(body.reason).toBe('The customer paid a link that was closed')

    // The link that is open is not touched, and no money of the customer is
    // applied.
    const links = await linksOf(SALE_A)
    expect(links.find((link) => link.id === open.id)?.status).toBe('pending')
    expect(await testDb.select().from(schema.payments)).toHaveLength(0)
  })

  it('asks about the open link and not about the link that was closed', async () => {
    // The link that was closed was never paid, and the customer is waiting
    // for the open one. The button of the screen asks about the open link,
    // so the closed link never hides it.
    const { closed, open } = await insertClosedAndOpenLinks(SALE_A)

    const response = await checkPaymentLink(checkRequest(SALE_A), {
      params: Promise.resolve({ id: SALE_A }),
    })

    expect(response.status).toBe(200)
    expect((await response.json()).status).toBe('applied')

    // The money of the customer is a payment of the sale, and it is the
    // money of the link that is open.
    const payments = await testDb
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, SALE_A))
    expect(payments).toHaveLength(1)
    expect(payments[0].amount).toBe('100.000')

    const links = await linksOf(SALE_A)
    expect(links.find((link) => link.id === open.id)?.status).toBe('success')
    expect(links.find((link) => link.id === closed.id)?.status).toBe('cancelled')
  })

  it('applies a row that waits for a person and closes its review', async () => {
    const created = await createPaymentLink(linkRequest(SALE_A, { provider: 'myfatoorah' }), {
      params: Promise.resolve({ id: SALE_A }),
    })
    expect(created.status).toBe(200)

    // The money of the customer was taken, but the payment of the sale could
    // not be written: the row waits for a person.
    const [link] = await linksOf(SALE_A)
    await testDb
      .update(schema.gatewayTransactions)
      .set({
        status: 'needs_review',
        reviewRequired: true,
        reviewReason: 'The payment is more than what was due on the sale',
        reviewFlaggedAt: new Date('2026-01-01T00:00:00Z'),
      })
      .where(eq(schema.gatewayTransactions.id, link.id))

    const response = await checkPaymentLink(checkRequest(SALE_A), {
      params: Promise.resolve({ id: SALE_A }),
    })

    expect(response.status).toBe(200)
    expect((await response.json()).status).toBe('applied')

    // The money of the customer is a payment of the sale, and the row waits
    // for nobody.
    const payments = await testDb
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, SALE_A))
    expect(payments).toHaveLength(1)

    const [after] = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.id, link.id))
    expect(after.status).toBe('success')
    expect(after.paymentId).toBe(payments[0].id)
    expect(after.reviewRequired).toBe(false)
    expect(after.reviewReason).toBeNull()
    expect(after.reviewFlaggedAt).toBeNull()
  })

  it('shows a payment that was refunded in the list of the rows that wait for a person', async () => {
    // The payment of the sale is a success, and the provider reported a
    // refund afterwards: the row waits for a person, whatever its status is.
    const created = await createPaymentLink(linkRequest(SALE_A, { provider: 'myfatoorah' }), {
      params: Promise.resolve({ id: SALE_A }),
    })
    expect(created.status).toBe(200)

    const [link] = await linksOf(SALE_A)
    await testDb
      .update(schema.gatewayTransactions)
      .set({
        status: 'success',
        reviewRequired: true,
        reviewReason: 'refund',
        activationBlocked: true,
      })
      .where(eq(schema.gatewayTransactions.id, link.id))

    const response = await readPaymentLink(
      new NextRequest(`http://localhost/api/sales/${SALE_A}/payment-link`),
      { params: Promise.resolve({ id: SALE_A }) },
    )

    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      review: Array<{ id: string; status: string; reason: string | null }>
    }
    expect(body.review).toHaveLength(1)
    expect(body.review[0].id).toBe(link.id)
    expect(body.review[0].status).toBe('success')
    expect(body.review[0].reason).toBe('refund')
  })
})

