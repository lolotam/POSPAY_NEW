/** @jest-environment node */

/**
 * D6 PR 3c-ii: the webhook of the provider of a company.
 *
 * The provider of a company calls the route of its own connection. The
 * signature of the notification is verified with the secrets of that company,
 * and a party that guesses an id learns nothing about the companies of the
 * platform: an unknown connection, a connection of another provider and a
 * connection without a secret all get the same answer.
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

  // The work of a company runs as the role of the company: the rows of
  // another company are hidden, the way they are hidden in the product.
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

import { withTenant } from '@/lib/db'
import { encryptSecret, paymentConnectionAad } from '@/lib/crypto/secret-box'
import {
  MYFATOORAH_SIGNATURE_FIELDS,
  myfatoorahCanonicalString,
  myfatoorahSignature,
} from '@/lib/payments/gateways/myfatoorah'
import {
  UPAYMENTS_SIGNATURE_HEADER,
  UPAYMENTS_TIMESTAMP_HEADER,
  upaymentsSignature,
} from '@/lib/payments/gateways/upayments'
import { resetGatewayFetchImpl, setGatewayFetchImpl } from '@/lib/payments/gateways/config'
import type { GatewayFetch } from '@/lib/payments/gateways/types'
import { POST as tenantWebhook } from '@/app/api/payments/webhook/[provider]/[connectionId]/route'

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const TENANT_B = '22222222-2222-4222-8222-222222222222'
const BRANCH_A = 'b0000000-0000-4000-8000-00000000000a'
const BRANCH_B = 'b0000000-0000-4000-8000-00000000000b'
const USER_A = '33333333-3333-4333-8333-333333333333'
const CONN_A = '44444444-4444-4444-8444-444444444444'
const CONN_NO_SECRET = '55555555-5555-4555-8555-555555555555'
const SALE_A = '66666666-6666-4666-8666-666666666666'
const SALE_B = '77777777-7777-4777-8777-777777777777'
const FISCAL_YEAR_A = '88888888-8888-4888-8888-888888888888'
const SETTINGS_A = '99999999-9999-4999-8999-999999999999'
const ACC_RECEIVABLE = 'a0000000-0000-4000-8000-000000000001'
const ACC_CASH = 'a0000000-0000-4000-8000-000000000002'
const ACC_PAYABLE = 'a0000000-0000-4000-8000-000000000003'
const ACC_BANK = 'a0000000-0000-4000-8000-000000000004'

const JE_SUBMITTED = 'c0000000-0000-4000-8000-000000000001'
const JE_ITEM = 'd0000000-0000-4000-8000-000000000001'
const PE_PAID = 'e0000000-0000-4000-8000-000000000001'
const PE_CANCELLED = 'e0000000-0000-4000-8000-000000000002'

const API_KEY = 'myfatoorah_fake_api_key_1234'
const WEBHOOK_SECRET = 'myfatoorah_fake_webhook_secret'
const ORDER_REF = 'S-11111111-aaaaaaaaaaaa'

const CONN_UPAY = '4a4a4a4a-4a4a-4a4a-8a4a-4a4a4a4a4a4a'
const SALE_U1 = '8a8a8a8a-8a8a-4a8a-8a8a-8a8a8a8a8a8a'
const SALE_U2 = '9b9b9b9b-9b9b-4b9b-8b9b-9b9b9b9b9b9b'
const UPAY_API_KEY = 'upayments_fake_api_key'
const UPAY_SECRET = 'upayments_fake_secret'

/** The order references of the two links of UPayments. */
const ORDER_REF_U1 = 'S-11111111-upayorder001'
const ORDER_REF_U2 = 'S-11111111-upayorder002'

/** The address the provider signs its notification of UPayments with. */
const UPAY_WEBHOOK_URL =
  'https://app.example.com/api/payments/webhook/upayments/' + CONN_UPAY

const FAKE_SECRETS_KEY = crypto.randomBytes(32).toString('base64')

/** The amount the provider names on the invoice it answers about. */
let invoiceValue = '100.000'

// What UPayments answers about an attempt, per track id.
let upaymentsStatusAnswers: Record<string, { trackId: string; orderRef: string; result: string; amount: string; terminal?: boolean }> = {}

/**
 * The answer of the provider about the status of the invoice.
 *
 * The provider is asked about the reference it gave, and it answers about
 * the row that carries that reference: the reference of the order and the
 * amount of the invoice come from the row of the link.
 */
const fakeStatusFetch: GatewayFetch = (async (url: string, options?: unknown) => {
  if (url.includes('/get-payment-status')) {
    // UPayments knows a transaction by the track id of the attempt only, and
    // the answer carries the reference of our own order as the provider
    // confirmed it.
    const trackId = decodeURIComponent(url.slice(url.lastIndexOf('/') + 1))
    const answer = upaymentsStatusAnswers[trackId]
    if (!answer) {
      throw new Error('UPayments was asked about an attempt the test does not know')
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        status: true,
        message: 'Data received successfully',
        data: {
          transaction: {
            track_id: answer.trackId,
            merchant_requested_order_id: answer.orderRef,
            result: answer.result,
            total_price: answer.amount,
            currency_type: 'KWD',
            transaction_date: '2026-12-12 10:00:00',
            ...(answer.terminal ? { isTerminalStatus: true } : {}),
          },
        },
      }),
      text: async () => '{}',
    } as never
  }

  const body = JSON.parse(String((options as { body?: string }).body ?? '{}')) as { Key?: string }
  const [row] = await testDb
    .select()
    .from(schema.gatewayTransactions)
    .where(eq(schema.gatewayTransactions.providerRef, body.Key ?? ''))

  return {
    ok: true,
    status: 200,
    json: async () => ({
      Data: {
        InvoiceId: 9001,
        InvoiceStatus: 'Paid',
        InvoiceValue: invoiceValue,
        Currency: 'KWD',
        CustomerReference: row?.orderRef ?? ORDER_REF,
        InvoiceTransactions: [
          { TransactionStatus: 'Succss', TransactionDate: '2026-01-01T00:00:00Z' },
        ],
      },
    }),
    text: async () => '{}',
  }
}) as GatewayFetch

/** The payload of a payment of MyFatoorah. */
function paymentPayload(orderRef = ORDER_REF, invoiceId = 9001, amount = '100.000') {
  return {
    Event: { Code: 1, Name: 'PAYMENT_STATUS_CHANGED' },
    Data: {
      Invoice: { Id: invoiceId, Status: 'Paid', ExternalIdentifier: orderRef },
      Transaction: { Status: 'Paid', PaymentId: 'PAY-9001' },
      Amount: { ValueInBaseCurrency: amount, BaseCurrency: 'KWD' },
    },
  }
}

/** A request of a webhook, with the signature of the body. */
function webhookRequest(
  provider: string,
  connectionId: string,
  body: string,
  signature: string | null,
) {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (signature !== null) headers['myfatoorah-signature'] = signature
  return new NextRequest(
    `http://localhost/api/payments/webhook/${provider}/${connectionId}`,
    { method: 'POST', headers, body },
  )
}

/** The signature of a payload of MyFatoorah. */
function signatureOf(payload: unknown, secret = WEBHOOK_SECRET) {
  const canonical = myfatoorahCanonicalString(
    payload,
    MYFATOORAH_SIGNATURE_FIELDS.PAYMENT_STATUS_CHANGED,
  )
  return myfatoorahSignature(canonical, secret)
}

beforeAll(async () => {
  process.env.PAYMENT_SECRETS_KEY = FAKE_SECRETS_KEY
  process.env.PAYMENT_SECRETS_KEY_VERSION = '1'
  process.env.NEXT_PUBLIC_APP_URL = 'https://app.example.com'

  pglite = new PGlite()

  const fakeClient = {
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

  await testDb.insert(schema.activities).values({
    id: BRANCH_A,
    tenantId: TENANT_A,
    name: 'retail',
    businessType: 'retail',
    isDefault: true,
    isActive: true,
  })

  await testDb.insert(schema.branches).values({
    id: BRANCH_A,
    tenantId: TENANT_A,
    activityId: BRANCH_A,
    name: 'Main',
    code: 'MAIN',
    isDefault: true,
    isActive: true,
  })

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
      // A connection that was never set up: it carries no secret.
      id: CONN_NO_SECRET,
      tenantId: TENANT_B,
      provider: 'myfatoorah',
      mode: 'sandbox',
      baseCurrency: 'KWD',
    },
    {
      // A second provider of the same company: UPayments names every attempt
      // of a payment with a reference of its own.
      id: CONN_UPAY,
      tenantId: TENANT_A,
      provider: 'upayments',
      mode: 'sandbox',
      baseCurrency: 'KWD',
      sandboxSecretEnc: encryptSecret(
        JSON.stringify({ apiKey: UPAY_API_KEY, webhookSecret: UPAY_SECRET }),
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
      id: SALE_U1,
      tenantId: TENANT_A,
      branchId: BRANCH_A,
      invoiceNo: 'INV-A-2',
      subtotal: '50.000',
      total: '50.000',
      paidAmount: '0.000',
      status: 'pending',
    },
    {
      id: SALE_U2,
      tenantId: TENANT_A,
      branchId: BRANCH_A,
      invoiceNo: 'INV-A-3',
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
  // The provider is never reached over the network: the client of the
  // gateways is a seam, and the test replaces it.
  setGatewayFetchImpl(fakeStatusFetch)
  invoiceValue = '100.000'
  upaymentsStatusAnswers = {}

  await testDb.delete(schema.glEntries)
  await testDb.delete(schema.payments)
  await testDb.delete(schema.gatewayTransactions)
  await testDb.delete(schema.paymentEntryReferences)
  await testDb.delete(schema.paymentEntries)
  await testDb.delete(schema.journalEntryItems)
  await testDb.delete(schema.journalEntries)
  await testDb.delete(schema.sales).where(eq(schema.sales.id, SALE_B))
  await testDb.delete(schema.branches).where(eq(schema.branches.id, BRANCH_B))
  await testDb.delete(schema.activities).where(eq(schema.activities.id, BRANCH_B))
  await testDb
    .update(schema.sales)
    .set({ paidAmount: '0.000', status: 'pending' })
    .where(eq(schema.sales.tenantId, TENANT_A))
})

/** The row of the link of a payment of a company. */
async function insertLink(
  amount = '100.000',
  orderRef = ORDER_REF,
  providerRef = '9001',
  saleId = SALE_A,
) {
  const [row] = await testDb
    .insert(schema.gatewayTransactions)
    .values({
      provider: 'myfatoorah',
      ownerScope: 'tenant',
      tenantId: TENANT_A,
      connectionId: 'tenant:' + CONN_A + ':sandbox',
      saleId,
      createdBy: USER_A,
      orderRef,
      providerRef,
      amount,
      currency: 'KWD',
      status: 'pending',
    })
    .returning()
  return row
}

describe('the webhook of the provider of a company (PGlite)', () => {
  it('answers the same 404 for an unknown connection, another provider and a connection without a secret', async () => {
    const payload = paymentPayload()
    const signature = signatureOf(payload.Data)

    const unknown = await tenantWebhook(
      webhookRequest(
        'myfatoorah',
        '99999999-9999-4999-8999-999999999999',
        JSON.stringify(payload),
        signature,
      ),
      { params: Promise.resolve({ provider: 'myfatoorah', connectionId: '99999999-9999-4999-8999-999999999999' }) },
    )

    const otherProvider = await tenantWebhook(
      webhookRequest('tap', CONN_A, JSON.stringify(payload), signature),
      { params: Promise.resolve({ provider: 'tap', connectionId: CONN_A }) },
    )

    const noSecret = await tenantWebhook(
      webhookRequest('myfatoorah', CONN_NO_SECRET, JSON.stringify(payload), signature),
      { params: Promise.resolve({ provider: 'myfatoorah', connectionId: CONN_NO_SECRET }) },
    )

    expect(unknown.status).toBe(404)
    expect(otherProvider.status).toBe(404)
    expect(noSecret.status).toBe(404)

    // The three answers are the same answer: a party that guesses an id
    // learns nothing about the companies of the platform.
    const bodies = await Promise.all([unknown.json(), otherProvider.json(), noSecret.json()])
    expect(bodies[0]).toEqual(bodies[1])
    expect(bodies[1]).toEqual(bodies[2])
  })

  it('refuses an id that names no row at all', async () => {
    const response = await tenantWebhook(
      webhookRequest('myfatoorah', 'not-a-uuid', '{}', null),
      { params: Promise.resolve({ provider: 'myfatoorah', connectionId: 'not-a-uuid' }) },
    )

    expect(response.status).toBe(404)
  })

  it('refuses a forged signature with a 401', async () => {
    const row = await insertLink()
    const payload = paymentPayload()

    const response = await tenantWebhook(
      webhookRequest('myfatoorah', CONN_A, JSON.stringify(payload), 'a-forged-signature'),
      { params: Promise.resolve({ provider: 'myfatoorah', connectionId: CONN_A }) },
    )

    expect(response.status).toBe(401)
    expect((await response.json()).error).toBe('Invalid signature')

    const [after] = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.id, row.id))
    expect(after.status).toBe('pending')
    expect(after.paymentId).toBeNull()
  })

  it('refuses a body that is too large', async () => {
    const response = await tenantWebhook(
      webhookRequest('myfatoorah', CONN_A, 'x'.repeat(70 * 1024), null),
      { params: Promise.resolve({ provider: 'myfatoorah', connectionId: CONN_A }) },
    )

    expect(response.status).toBe(413)
  })

  it('applies the payment of the customer and answers 200', async () => {
    const row = await insertLink()
    const payload = paymentPayload()

    const response = await tenantWebhook(
      webhookRequest('myfatoorah', CONN_A, JSON.stringify(payload), signatureOf(payload.Data)),
      { params: Promise.resolve({ provider: 'myfatoorah', connectionId: CONN_A }) },
    )

    expect(response.status).toBe(200)
    expect((await response.json()).status).toBe('applied')

    const payments = await testDb
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, SALE_A))
    expect(payments).toHaveLength(1)
    expect(payments[0].method).toBe('online')
    expect(payments[0].amount).toBe('100.000')

    const [after] = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.id, row.id))
    expect(after.status).toBe('success')
    expect(after.paymentId).toBe(payments[0].id)
  })

  it('hides the rows of another company from the work of a company', async () => {
    // The work of a company runs as the role of the company: the rows of
    // another company are hidden, the way they are hidden in the product.
    await testDb.insert(schema.activities).values({
      id: BRANCH_B,
      tenantId: TENANT_B,
      name: 'retail',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })

    await testDb.insert(schema.branches).values({
      id: BRANCH_B,
      tenantId: TENANT_B,
      activityId: BRANCH_B,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })

    await testDb.insert(schema.sales).values({
      id: SALE_B,
      tenantId: TENANT_B,
      branchId: BRANCH_B,
      invoiceNo: 'INV-B-1',
      subtotal: '100.000',
      total: '100.000',
      paidAmount: '0.000',
      status: 'pending',
    })

    await testDb.insert(schema.gatewayTransactions).values({
      provider: 'myfatoorah',
      ownerScope: 'tenant',
      tenantId: TENANT_B,
      connectionId: 'tenant:' + CONN_A + ':sandbox',
      saleId: SALE_B,
      createdBy: USER_A,
      orderRef: 'S-22222222-otheroth',
      providerRef: '9999',
      amount: '100.000',
      currency: 'KWD',
      status: 'pending',
    })

    const rows = await withTenant({ user: { id: USER_A, tenantId: TENANT_A } }, (db) =>
      db.select().from(schema.gatewayTransactions),
    )

    expect(rows).toHaveLength(0)
  })

  it('applies the money of the customer on what is still due', async () => {
    // The money of the counter is already in the books of the company: 20.000
    // was allocated to the sale directly, and 10.000 came through a journal
    // entry that was submitted. The payment entry that carried it was
    // cancelled, so that money counts as the money of the journal entry only.
    // What is left to pay is 70.000, and that is the money of the customer.
    await testDb.insert(schema.journalEntries).values({
      id: JE_SUBMITTED,
      tenantId: TENANT_A,
      entryNumber: 'JE-1',
      postingDate: '2026-01-01',
      totalDebit: '10.000',
      totalCredit: '10.000',
      status: 'submitted',
      createdBy: USER_A,
    })

    await testDb.insert(schema.journalEntryItems).values({
      id: JE_ITEM,
      tenantId: TENANT_A,
      journalEntryId: JE_SUBMITTED,
      accountId: ACC_RECEIVABLE,
      debit: '10.000',
      credit: '0.000',
    })

    await testDb.insert(schema.paymentEntries).values([
      {
        id: PE_PAID,
        tenantId: TENANT_A,
        entryNumber: 'PE-1',
        paymentType: 'receive',
        postingDate: '2026-01-04',
        paidAmount: '20.000',
        receivedAmount: '20.000',
        totalAllocatedAmount: '20.000',
        unallocatedAmount: '0.000',
        status: 'submitted',
        createdBy: USER_A,
      },
      {
        id: PE_CANCELLED,
        tenantId: TENANT_A,
        entryNumber: 'PE-2',
        paymentType: 'receive',
        postingDate: '2026-01-05',
        paidAmount: '10.000',
        receivedAmount: '10.000',
        totalAllocatedAmount: '10.000',
        unallocatedAmount: '0.000',
        status: 'cancelled',
        cancelledAt: new Date('2026-01-06T00:00:00Z'),
        cancellationReason: 'The entry was wrong',
        createdBy: USER_A,
      },
    ])

    await testDb.insert(schema.paymentEntryReferences).values([
      {
        tenantId: TENANT_A,
        paymentEntryId: PE_PAID,
        referenceType: 'sale',
        referenceId: SALE_A,
        totalAmount: '20.000',
        outstandingAmount: '0.000',
        allocatedAmount: '20.000',
      },
      {
        tenantId: TENANT_A,
        paymentEntryId: PE_CANCELLED,
        sourceJeItemId: JE_ITEM,
        referenceType: 'sale',
        referenceId: SALE_A,
        totalAmount: '10.000',
        outstandingAmount: '0.000',
        allocatedAmount: '10.000',
      },
    ])

    // The customer paid 85.000: the money of the counter took 30.000 of the
    // sale already, so only 70.000 was due, and the payment is more than
    // that. The money is taken, so the row waits for a person.
    invoiceValue = '85.000'
    await insertLink('85.000', 'S-11111111-bbbbbbbbbbbb', '9002')
    const tooMuchPayload = paymentPayload('S-11111111-bbbbbbbbbbbb', 9002, '85.000')

    const tooMuch = await tenantWebhook(
      webhookRequest(
        'myfatoorah',
        CONN_A,
        JSON.stringify(tooMuchPayload),
        signatureOf(tooMuchPayload.Data),
      ),
      { params: Promise.resolve({ provider: 'myfatoorah', connectionId: CONN_A }) },
    )

    expect(tooMuch.status).toBe(200)
    expect((await tooMuch.json()).status).toBe('needs_review')

    // The row carries the reason, and no money of the customer is applied.
    const [waiting] = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.providerRef, '9002'))
    expect(waiting.status).toBe('needs_review')
    expect(waiting.reviewRequired).toBe(true)
    expect(waiting.reviewReason).toBe('The payment is more than what was due on the sale')
    expect(await testDb.select().from(schema.payments)).toHaveLength(0)

    // The customer paid what was left to pay: the payment is 70.000 of the
    // 100.000 of the sale, and the 30.000 of the counter is not paid twice.
    invoiceValue = '70.000'
    const row = await insertLink('70.000', 'S-11111111-cccccccccccc', '9003')
    const payload = paymentPayload('S-11111111-cccccccccccc', 9003, '70.000')

    const response = await tenantWebhook(
      webhookRequest('myfatoorah', CONN_A, JSON.stringify(payload), signatureOf(payload.Data)),
      { params: Promise.resolve({ provider: 'myfatoorah', connectionId: CONN_A }) },
    )

    expect(response.status).toBe(200)
    expect((await response.json()).status).toBe('applied')

    // Only what was still due is applied: the money of the counter is never
    // paid twice.
    const payments = await testDb
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, SALE_A))
    expect(payments).toHaveLength(1)
    expect(payments[0].amount).toBe('70.000')

    const [after] = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.id, row.id))
    expect(after.status).toBe('success')
    expect(after.paymentId).toBe(payments[0].id)
  })
})

/**
 * The webhook of UPayments when the provider answers about another order.
 *
 * UPayments names every attempt of a payment with a reference of its own, and
 * the pipeline asks the provider about the attempt the notification carries.
 * The answer of the provider may then be about another order: the reference of
 * our own order is read out of the answer, and it is the answer that decides
 * which row the status belongs to.
 *
 * Nothing of such an answer belongs to the row of the webhook, so nothing is
 * written on it: the reference of another order written there would take the
 * place of the reference of this order, and the unique index on
 * (connectionId, providerRef) would then refuse the settlement of the other
 * order, with its payment and its entries of the ledger.
 */
describe('the webhook of UPayments when the provider answers about another order (QA-058)', () => {
  // The track id of the attempt the notification of A carries.
  const TRACK_A = 'TRACK-OF-THE-ATTEMPT-A'
  // The track id of the attempt the notification of B carries.
  const TRACK_B = 'TRACK-OF-THE-ATTEMPT-B'
  // The track id the provider answers with: the answer of the attempt of A names
  // the transaction of B, and the answer of the attempt of B names the very same
  // transaction.
  const TRACK_T = 'TRACK-OF-THE-TRANSACTION-OF-B'

  // A link of UPayments of a company: a row of the sale, waiting for the money.
  async function insertUpaymentsLink(
    saleId: string,
    orderRef: string,
    amount: string,
  ) {
    const [row] = await testDb
      .insert(schema.gatewayTransactions)
      .values({
        provider: 'upayments',
        ownerScope: 'tenant',
        tenantId: TENANT_A,
        connectionId: 'tenant:' + CONN_UPAY + ':sandbox',
        saleId,
        createdBy: USER_A,
        orderRef,
        providerRef: null,
        amount,
        currency: 'KWD',
        status: 'pending',
      })
      .returning()
    return row
  }

  // The notification of UPayments about an attempt of the customer.
  function upaymentsNotification(trackId: string, orderRef: string, result: string) {
    return JSON.stringify({
      track_id: trackId,
      requested_order_id: orderRef,
      result,
      total_price: '100.000',
      currency_type: 'KWD',
      transaction_date: '2026-12-12 10:00:00',
    })
  }

  // A request of the webhook of UPayments, with the signature of the body.
  function upaymentsWebhookRequest(body: string) {
    const timestamp = String(Math.floor(Date.now() / 1000))
    const signature = upaymentsSignature(timestamp, 'POST', UPAY_WEBHOOK_URL, body, UPAY_SECRET)
    return new NextRequest(
      'http://localhost/api/payments/webhook/upayments/' + CONN_UPAY,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [UPAYMENTS_SIGNATURE_HEADER]: signature,
          [UPAYMENTS_TIMESTAMP_HEADER]: timestamp,
        },
        body,
      },
    )
  }

  // The row of a link, read again.
  async function rowOf(id: string) {
    const [row] = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.id, id))
    return row
  }

  // The money of the order of B is settled, and the unique index on
  // (connectionId, providerRef) does not refuse it.
  async function settleB(linkBId: string) {
    upaymentsStatusAnswers[TRACK_B] = {
      trackId: TRACK_T,
      orderRef: ORDER_REF_U2,
      result: 'CAPTURED',
      amount: '100.000',
    }
    const response = await tenantWebhook(
      upaymentsWebhookRequest(upaymentsNotification(TRACK_B, ORDER_REF_U2, 'CAPTURED')),
      { params: Promise.resolve({ provider: 'upayments', connectionId: CONN_UPAY }) },
    )
    expect(response.status).toBe(200)
    expect((await response.json()).status).toBe('applied')

    const afterB = await rowOf(linkBId)
    expect(afterB.status).toBe('success')
    expect(afterB.paymentId).not.toBeNull()

    const payments = await testDb
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, SALE_U2))
    expect(payments).toHaveLength(1)
    expect(payments[0].amount).toBe('100.000')

    const entries = await testDb
      .select()
      .from(schema.glEntries)
      .where(
        and(
          eq(schema.glEntries.voucherType, 'payment'),
          eq(schema.glEntries.voucherId, payments[0].id),
        ),
      )
    expect(entries.length).toBeGreaterThan(0)
  }

  it('writes nothing on the order of A when the provider answers that the attempt of B is pending', async () => {
    const linkA = await insertUpaymentsLink(SALE_U1, ORDER_REF_U1, '50.000')
    const linkB = await insertUpaymentsLink(SALE_U2, ORDER_REF_U2, '100.000')

    // The provider answers about the attempt of A with the transaction of B:
    // the reference of our own order in the answer is the one of B.
    upaymentsStatusAnswers[TRACK_A] = {
      trackId: TRACK_T,
      orderRef: ORDER_REF_U2,
      result: 'PENDING',
      amount: '100.000',
    }

    const response = await tenantWebhook(
      upaymentsWebhookRequest(upaymentsNotification(TRACK_A, ORDER_REF_U1, 'PENDING')),
      { params: Promise.resolve({ provider: 'upayments', connectionId: CONN_UPAY }) },
    )

    expect(response.status).toBe(200)
    expect((await response.json()).status).toBe('mismatch')

    // Nothing is written on the order of A: no reference of the provider, no
    // state, no trail, and no money.
    const afterA = await rowOf(linkA.id)
    expect(afterA.status).toBe('pending')
    expect(afterA.providerRef).toBeNull()
    expect(afterA.paymentId).toBeNull()
    expect(afterA.reviewRequired).toBe(false)
    expect(afterA.lastEvent).toBeNull()
    expect(afterA.lastCheckedStatus).toBeNull()
    expect(afterA.events).toEqual([])
    expect(await testDb.select().from(schema.payments)).toHaveLength(0)
    expect(await testDb.select().from(schema.glEntries)).toHaveLength(0)

    await settleB(linkB.id)
  })

  it('writes nothing on the order of A when the provider answers that the attempt of B failed', async () => {
    const linkA = await insertUpaymentsLink(SALE_U1, ORDER_REF_U1, '50.000')
    const linkB = await insertUpaymentsLink(SALE_U2, ORDER_REF_U2, '100.000')

    upaymentsStatusAnswers[TRACK_A] = {
      trackId: TRACK_T,
      orderRef: ORDER_REF_U2,
      result: 'NOT CAPTURED',
      amount: '100.000',
    }

    const response = await tenantWebhook(
      upaymentsWebhookRequest(upaymentsNotification(TRACK_A, ORDER_REF_U1, 'NOT CAPTURED')),
      { params: Promise.resolve({ provider: 'upayments', connectionId: CONN_UPAY }) },
    )

    expect(response.status).toBe(200)
    expect((await response.json()).status).toBe('mismatch')

    // The link of A stays open, and the trail of A says nothing about the
    // attempt of B.
    const afterA = await rowOf(linkA.id)
    expect(afterA.status).toBe('pending')
    expect(afterA.providerRef).toBeNull()
    expect(afterA.paymentId).toBeNull()
    expect(afterA.reviewRequired).toBe(false)
    expect(afterA.lastCheckedStatus).toBeNull()
    expect(afterA.events).toEqual([])
    expect(await testDb.select().from(schema.payments)).toHaveLength(0)
    expect(await testDb.select().from(schema.glEntries)).toHaveLength(0)

    await settleB(linkB.id)
  })

  it('does not close the link of A when the provider answers about the order of B and says nothing will change any more', async () => {
    const linkA = await insertUpaymentsLink(SALE_U1, ORDER_REF_U1, '50.000')
    const linkB = await insertUpaymentsLink(SALE_U2, ORDER_REF_U2, '100.000')

    upaymentsStatusAnswers[TRACK_A] = {
      trackId: TRACK_T,
      orderRef: ORDER_REF_U2,
      result: 'NOT CAPTURED',
      amount: '100.000',
      terminal: true,
    }

    const response = await tenantWebhook(
      upaymentsWebhookRequest(upaymentsNotification(TRACK_A, ORDER_REF_U1, 'NOT CAPTURED')),
      { params: Promise.resolve({ provider: 'upayments', connectionId: CONN_UPAY }) },
    )

    expect(response.status).toBe(200)
    expect((await response.json()).status).toBe('mismatch')

    // The link of A is not closed: the answer was about another order, and the
    // customer may still pay it.
    const afterA = await rowOf(linkA.id)
    expect(afterA.status).toBe('pending')
    expect(afterA.providerRef).toBeNull()
    expect(afterA.lastCheckedStatus).toBeNull()
    expect(afterA.events).toEqual([])

    await settleB(linkB.id)
  })
})
describe('a link of a company that waits for a person, and a refund (review round 4)', () => {
  const TRACK_WAITING = 'TRACK-OF-THE-WAITING-LINK'
  const ORDER_REF_WAITING = 'S-11111111-upaywaiting1'
  const TRACK_REFUNDED = 'TRACK-OF-THE-REFUNDED-LINK'
  const ORDER_REF_REFUNDED = 'S-11111111-upayrefund3'
  const ORDER_REF_OPEN = 'S-11111111-upayopen0003'

  /** A link of UPayments of a company. */
  async function insertLink(
    orderRef: string,
    providerRef: string | null,
    status: typeof schema.gatewayTransactions.$inferInsert['status'],
    reviewRequired = false,
  ) {
    const [row] = await testDb
      .insert(schema.gatewayTransactions)
      .values({
        provider: 'upayments',
        ownerScope: 'tenant',
        tenantId: TENANT_A,
        connectionId: 'tenant:' + CONN_UPAY + ':sandbox',
        saleId: SALE_U1,
        createdBy: USER_A,
        orderRef,
        providerRef,
        amount: '50.000',
        currency: 'KWD',
        status,
        reviewRequired,
        ...(reviewRequired
          ? { reviewReason: 'The customer paid a link that was closed' }
          : {}),
      })
      .returning()
    return row
  }

  /** The notification of UPayments about an attempt of the customer. */
  function notification(trackId: string, orderRef: string, result: string) {
    return JSON.stringify({
      track_id: trackId,
      requested_order_id: orderRef,
      result,
      total_price: '50.000',
      currency_type: 'KWD',
      transaction_date: '2026-12-12 10:00:00',
    })
  }

  /** A request of the webhook of UPayments, with the signature of the body. */
  function webhookRequest(body: string) {
    const timestamp = String(Math.floor(Date.now() / 1000))
    const signature = upaymentsSignature(timestamp, 'POST', UPAY_WEBHOOK_URL, body, UPAY_SECRET)
    return new NextRequest('http://localhost/api/payments/webhook/upayments/' + CONN_UPAY, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [UPAYMENTS_SIGNATURE_HEADER]: signature,
        [UPAYMENTS_TIMESTAMP_HEADER]: timestamp,
      },
      body,
    })
  }

  /** The row of a link, read again. */
  async function rowOf(id: string) {
    const [row] = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.id, id))
    return row
  }

  it('never closes a link that waits for a person', async () => {
    // The money of the customer was taken and a person has not settled it
    // yet: the link is not a link that nobody paid, and it is never closed.
    const link = await insertLink(ORDER_REF_WAITING, TRACK_WAITING, 'needs_review', true)

    // The provider says that nothing will change any more.
    upaymentsStatusAnswers[TRACK_WAITING] = {
      trackId: TRACK_WAITING,
      orderRef: ORDER_REF_WAITING,
      result: 'NOT CAPTURED',
      amount: '50.000',
      terminal: true,
    }

    const response = await tenantWebhook(
      webhookRequest(notification(TRACK_WAITING, ORDER_REF_WAITING, 'NOT CAPTURED')),
      { params: Promise.resolve({ provider: 'upayments', connectionId: CONN_UPAY }) },
    )

    expect(response.status).toBe(200)

    const after = await rowOf(link.id)
    expect(after.status).toBe('needs_review')
    expect(after.reviewRequired).toBe(true)
  })

  it('never closes a link that carries the flag of a review', async () => {
    // The row is still open, but the money of the customer is waiting for a
    // person: the flag is the authority, and the link is not closed.
    const link = await insertLink(ORDER_REF_WAITING, TRACK_WAITING, 'pending', true)

    upaymentsStatusAnswers[TRACK_WAITING] = {
      trackId: TRACK_WAITING,
      orderRef: ORDER_REF_WAITING,
      result: 'NOT CAPTURED',
      amount: '50.000',
      terminal: true,
    }

    const response = await tenantWebhook(
      webhookRequest(notification(TRACK_WAITING, ORDER_REF_WAITING, 'NOT CAPTURED')),
      { params: Promise.resolve({ provider: 'upayments', connectionId: CONN_UPAY }) },
    )

    expect(response.status).toBe(200)

    const after = await rowOf(link.id)
    expect(after.status).toBe('pending')
    expect(after.reviewRequired).toBe(true)
  })

  it('closes the other open links of the sale when the money came back', async () => {
    // The customer paid one link of the sale, and the money came back: the
    // sale may not be charged a second time, so the link that is still open
    // is closed in the very same transaction.
    const refunded = await insertLink(ORDER_REF_REFUNDED, TRACK_REFUNDED, 'success')
    const open = await insertLink(ORDER_REF_OPEN, null, 'pending')

    // The provider confirms that the money of the charge came back.
    upaymentsStatusAnswers[TRACK_REFUNDED] = {
      trackId: TRACK_REFUNDED,
      orderRef: ORDER_REF_REFUNDED,
      result: 'REFUND',
      amount: '50.000',
    }

    const response = await tenantWebhook(
      webhookRequest(notification(TRACK_REFUNDED, ORDER_REF_REFUNDED, 'REFUND')),
      { params: Promise.resolve({ provider: 'upayments', connectionId: CONN_UPAY }) },
    )

    expect(response.status).toBe(200)

    // The row that was refunded waits for a person.
    expect((await rowOf(refunded.id)).reviewRequired).toBe(true)
    // And the link that was still open is closed: a link that stayed open
    // would take the money of the customer a second time.
    expect((await rowOf(open.id)).status).toBe('cancelled')
  })
})

