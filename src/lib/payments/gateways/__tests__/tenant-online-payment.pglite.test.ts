/** @jest-environment node */

/**
 * D6 PR 3c-ii: the payment of a company, taken on the page of its own provider.
 *
 * The money of the customer arrives through the signed webhook of the
 * provider. The webhook applies it to the sale of the company: a payment row
 * is written, the sale is paid, the ledger is told about it, and the row of
 * the link becomes a success. Everything happens in one transaction of the
 * company, so the money of the customer and the money of the sale are never
 * apart.
 *
 * The cases below are the ones that decide whether the money is right:
 * the payment lands, a replay changes nothing, a payment of another amount
 * is refused, a voided sale waits for a person, a closed fiscal year leaves
 * nothing behind, a second payment of a paid sale is a duplicate, a refund
 * only flags the row, and the connection of one company never touches the
 * sale of another.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { and, eq } from 'drizzle-orm'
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

/**
 * The mock of the database of the application.
 *
 * The privileged read of the connections of a company and the lookup of the
 * row of a webhook run on the privileged client, and the apply of the money
 * runs inside the transaction of the company. Both are the PGlite database
 * here, because the point of these tests is the money and not the login.
 */
jest.mock('@/lib/db', () => {
  const { setRequestScope, COMPANY_SCOPE } = jest.requireActual<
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

  return {
    db: dbProxy,
    withTenant: jest.fn(async (ctx: unknown, cb: (tx: unknown) => Promise<unknown>) => {
      if (isSessionContext(ctx)) {
        setRequestScope(ctx as object, COMPANY_SCOPE)
      }
      return cb(getTestDb())
    }),
    withTenantTransaction: jest.fn(
      async (_ctx: unknown, cb: (tx: unknown) => Promise<unknown>) =>
        getTestDb().transaction((tx) => cb(tx) as never),
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

/**
 * The tenant context of the company.
 *
 * The apply of the money of a company runs inside `withTenantTransaction`, so
 * the transaction of the company is the PGlite transaction here, with the
 * company named in it and the role of the company reading and writing its
 * rows: a row of another company is invisible, exactly as it is in the
 * product.
 */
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
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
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
  broadcastAccountChange: jest.fn(),
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

import { encryptSecret, paymentConnectionAad } from '@/lib/crypto/secret-box'
import { dbConnectionSource } from '@/lib/payments/gateways/db-connection-source'
import { tenantConnectionId } from '@/lib/payments/gateways/tenant-connections'
import {
  MYFATOORAH_SIGNATURE_FIELDS,
  myfatoorahCanonicalString,
  myfatoorahSignature,
} from '@/lib/payments/gateways/myfatoorah'
import { handleGatewayWebhook } from '@/lib/payments/gateways/webhook'
import {
  CLOSED_LINK_REVIEW_REASON,
  OTHER_OPEN_LINK_REVIEW_REASON,
} from '@/lib/payments/gateways/tenant-sale-payment'
import type { GatewayFetch } from '@/lib/payments/gateways/types'
import { applySalon45Draft } from '@/lib/db/test-support/replay-migrations'

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const TENANT_B = '22222222-2222-4222-8222-222222222222'
const BRANCH_A = 'b0000000-0000-4000-8000-00000000000a'
const BRANCH_B = 'b0000000-0000-4000-8000-00000000000b'
const USER_A = '33333333-3333-4333-8333-333333333333'
const CONN_A = '44444444-4444-4444-8444-444444444444'
const CONN_B = '55555555-5555-4555-8555-555555555555'
const SALE_A = '66666666-6666-4666-8666-666666666666'
const SALE_B = '77777777-7777-4777-8777-777777777777'
const FISCAL_YEAR_A = '88888888-8888-4888-8888-888888888888'
const SETTINGS_A = '99999999-9999-4999-8999-999999999999'
const ACC_RECEIVABLE = 'a0000000-0000-4000-8000-000000000001'
const ACC_CASH = 'a0000000-0000-4000-8000-000000000002'
const ACC_PAYABLE = 'a0000000-0000-4000-8000-000000000003'
const ACC_BANK = 'a0000000-0000-4000-8000-000000000004'

const API_KEY = 'myfatoorah_fake_api_key_1234'
const WEBHOOK_SECRET = 'myfatoorah_fake_webhook_secret'

const FAKE_SECRETS_KEY = crypto.randomBytes(32).toString('base64')

/** The payload of a payment of MyFatoorah. */
function paymentPayload(orderRef: string, invoiceId: number, amount: string) {
  return {
    Event: { Code: 1, Name: 'PAYMENT_STATUS_CHANGED' },
    Data: {
      Invoice: {
        Id: invoiceId,
        Status: 'Paid',
        ExternalIdentifier: orderRef,
      },
      Transaction: { Status: 'Paid', PaymentId: 'PAY-' + String(invoiceId) },
      Amount: { ValueInBaseCurrency: amount, BaseCurrency: 'KWD' },
    },
  }
}

/** The payload of a refund of MyFatoorah. */
function refundPayload(invoiceId: number, amount: string) {
  return {
    Event: { Code: 2, Name: 'REFUND_STATUS_CHANGED' },
    Data: {
      Refund: { Id: invoiceId + 1000, Status: 'Refunded' },
      Amount: { ValueInBaseCurrency: amount, BaseCurrency: 'KWD' },
      ReferencedInvoice: { Id: invoiceId },
    },
  }
}

/** The answer of the provider about the status of the invoice. */
function fakeStatusFetch(
  orderRef: string,
  invoiceId: number,
  amount: string,
  invoiceStatus = 'Paid',
): GatewayFetch {
  return (async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      Data: {
        InvoiceId: invoiceId,
        InvoiceStatus: invoiceStatus,
        InvoiceValue: amount,
        Currency: 'KWD',
        CustomerReference: orderRef,
        InvoiceTransactions: [
          { TransactionStatus: 'Succss', TransactionDate: '2026-01-01T00:00:00Z' },
        ],
      },
    }),
    text: async () => '{}',
  })) as GatewayFetch
}

/** The headers of a webhook of MyFatoorah, with the signature of the body. */
function signedHeaders(payload: unknown, fields: readonly string[], secret = WEBHOOK_SECRET) {
  const canonical = myfatoorahCanonicalString(payload, fields)
  const signature = myfatoorahSignature(canonical, secret)
  return {
    get: (name: string) => (name.toLowerCase() === 'myfatoorah-signature' ? signature : null),
  }
}

/** The credentials of a mode of a row of a company, encrypted. */
function encryptCredentials(
  connectionId: string,
  provider: string,
  mode: string,
  credentials: Record<string, string>,
  tenantId: string,
): string {
  return encryptSecret(
    JSON.stringify(credentials),
    paymentConnectionAad({ tenantId, connectionId, provider, mode }),
  )
}

/** The row of the link of a payment of a company. */
async function insertLink(options: {
  orderRef: string
  saleId?: string
  tenantId?: string
  connectionId?: string
  providerRef?: string
  amount?: string
  status?: string
  activationBlocked?: boolean
  reviewRequired?: boolean
  reviewReason?: string
}) {
  const tenantId = options.tenantId ?? TENANT_A
  const connectionId = options.connectionId ?? CONN_A
  const [row] = await testDb
    .insert(schema.gatewayTransactions)
    .values({
      provider: 'myfatoorah',
      ownerScope: 'tenant',
      tenantId,
      connectionId: tenantConnectionId(connectionId, 'sandbox'),
      saleId: options.saleId ?? SALE_A,
      createdBy: USER_A,
      orderRef: options.orderRef,
      providerRef: options.providerRef ?? null,
      amount: options.amount ?? '100.000',
      currency: 'KWD',
      status: (options.status ?? 'pending') as never,
      activationBlocked: options.activationBlocked ?? false,
      reviewRequired: options.reviewRequired ?? false,
      reviewReason: options.reviewReason ?? null,
    })
    .returning()
  return row
}

/** The sale of a company. */
async function insertSale(options: {
  id: string
  tenantId: string
  branchId: string
  invoiceNo: string
  total?: string
  paidAmount?: string
  status?: string
}) {
  const [row] = await testDb
    .insert(schema.sales)
    .values({
      id: options.id,
      tenantId: options.tenantId,
      branchId: options.branchId,
      invoiceNo: options.invoiceNo,
      subtotal: options.total ?? '100.000',
      total: options.total ?? '100.000',
      paidAmount: options.paidAmount ?? '0.000',
      status: (options.status ?? 'pending') as never,
    })
    .returning()
  return row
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
      sandboxSecretEnc: encryptCredentials(CONN_A, 'myfatoorah', 'sandbox', {
        apiKey: API_KEY,
        webhookSecret: WEBHOOK_SECRET,
      }, TENANT_A),
      sandboxSecretLast4: '1234',
    },
    {
      id: CONN_B,
      tenantId: TENANT_B,
      provider: 'myfatoorah',
      mode: 'sandbox',
      baseCurrency: 'KWD',
      sandboxSecretEnc: encryptCredentials(CONN_B, 'myfatoorah', 'sandbox', {
        apiKey: API_KEY,
        webhookSecret: WEBHOOK_SECRET,
      }, TENANT_B),
      sandboxSecretLast4: '1234',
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

  await insertSale({ id: SALE_A, tenantId: TENANT_A, branchId: BRANCH_A, invoiceNo: 'INV-A-1' })
  await insertSale({ id: SALE_B, tenantId: TENANT_B, branchId: BRANCH_B, invoiceNo: 'INV-B-1' })
}, 240_000)

afterAll(async () => {
  if (pglite) await pglite.close()
})

/**
 * Every case starts from the same money.
 *
 * The sale is empty and unpaid, the ledger is empty, and no link is open: the
 * case decides what happens, not the case before it.
 */
beforeEach(async () => {
  await testDb.delete(schema.glEntries)
  await testDb.delete(schema.payments)
  await testDb.delete(schema.gatewayTransactions)
  await testDb.update(schema.chartOfAccounts).set({ balance: '0.000' })
  await testDb
    .update(schema.sales)
    .set({ paidAmount: '0.000', status: 'pending', voidReason: null })
    .where(eq(schema.sales.tenantId, TENANT_A))
  await testDb.update(schema.fiscalYears).set({ isClosed: false }).where(eq(schema.fiscalYears.id, FISCAL_YEAR_A))
})

/** The payments of a sale. */
async function paymentsOf(saleId: string) {
  return testDb.select().from(schema.payments).where(eq(schema.payments.saleId, saleId))
}

/** The rows of the ledger of a payment. */
async function ledgerOf(voucherId: string) {
  const rows = await testDb
    .select()
    .from(schema.glEntries)
    .where(
      and(
        eq(schema.glEntries.voucherType, 'payment'),
        eq(schema.glEntries.voucherId, voucherId),
      ),
    )
  return rows.map((row) => ({
    account: row.accountId,
    debit: row.debit,
    credit: row.credit,
  }))
}

describe('the paid payment of a company (PGlite)', () => {
  it('writes the payment, pays the sale, posts the ledger and makes the row a success', async () => {
    const orderRef = 'S-11111111-aaaaaaaaaaaa'
    const row = await insertLink({ orderRef, providerRef: '9001' })

    const payload = paymentPayload(orderRef, 9001, '100.000')

    const outcome = await handleGatewayWebhook(
      dbConnectionSource,
      JSON.stringify(payload),
      signedHeaders(payload.Data, MYFATOORAH_SIGNATURE_FIELDS.PAYMENT_STATUS_CHANGED),
      {
        provider: 'myfatoorah',
        ownerScope: 'tenant',
        connectionIds: [tenantConnectionId(CONN_A, 'sandbox')],
        fetchImpl: fakeStatusFetch(orderRef, 9001, '100.000'),
      },
    )

    expect(outcome).toEqual({ kind: 'applied', subscriptionId: null })

    // The payment of the customer is a payment of the company, of the method of
    // the provider, and it names the sale it pays.
    const payments = await paymentsOf(SALE_A)
    expect(payments).toHaveLength(1)
    expect(payments[0].amount).toBe('100.000')
    expect(payments[0].method).toBe('online')
    expect(payments[0].reference).toBe('myfatoorah:9001')
    expect(payments[0].branchId).toBe(BRANCH_A)
    expect(payments[0].receivedBy).toBe(USER_A)

    // The sale is paid in full.
    const [sale] = await testDb.select().from(schema.sales).where(eq(schema.sales.id, SALE_A))
    expect(sale.paidAmount).toBe('100.000')
    expect(sale.status).toBe('completed')

    // The ledger tells about the money: the bank account of the company is
    // debited and the receivable of the customer is credited.
    const entries = await ledgerOf(payments[0].id)
    expect(entries).toHaveLength(2)
    expect(entries.find((entry) => entry.account === ACC_BANK)?.debit).toBe('100.000')
    expect(entries.find((entry) => entry.account === ACC_RECEIVABLE)?.credit).toBe('100.000')

    // The row of the link is a success and names the payment it created.
    const [after] = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.id, row.id))
    expect(after.status).toBe('success')
    expect(after.paymentId).toBe(payments[0].id)
    expect(after.succeededAt).not.toBeNull()
  })

  it('changes nothing when the same webhook arrives a second time', async () => {
    const orderRef = 'S-11111111-bbbbbbbbbbbb'
    const invoiceId = 9002
    await insertLink({ orderRef, providerRef: String(invoiceId) })

    const payload = paymentPayload(orderRef, invoiceId, '100.000')
    const headers = signedHeaders(payload.Data, MYFATOORAH_SIGNATURE_FIELDS.PAYMENT_STATUS_CHANGED)
    const options = {
      provider: 'myfatoorah' as const,
      ownerScope: 'tenant' as const,
      connectionIds: [tenantConnectionId(CONN_A, 'sandbox')],
      fetchImpl: fakeStatusFetch(orderRef, invoiceId, '100.000'),
    }

    const first = await handleGatewayWebhook(
      dbConnectionSource,
      JSON.stringify(payload),
      headers,
      options,
    )
    expect(first).toEqual({ kind: 'applied', subscriptionId: null })

    const second = await handleGatewayWebhook(
      dbConnectionSource,
      JSON.stringify(payload),
      headers,
      options,
    )
    expect(second).toEqual({ kind: 'already_final', status: 'success' })

    // The money of the customer is counted once.
    expect(await paymentsOf(SALE_A)).toHaveLength(1)
    const ledger = await testDb
      .select()
      .from(schema.glEntries)
      .where(eq(schema.glEntries.voucherType, 'payment'))
    expect(ledger).toHaveLength(2)
  })

  it('refuses a payment of another amount and writes nothing', async () => {
    const orderRef = 'S-11111111-cccccccccccc'
    const row = await insertLink({ orderRef, providerRef: '9003' })

    const payload = paymentPayload(orderRef, 9003, '40.000')

    const outcome = await handleGatewayWebhook(
      dbConnectionSource,
      JSON.stringify(payload),
      signedHeaders(payload.Data, MYFATOORAH_SIGNATURE_FIELDS.PAYMENT_STATUS_CHANGED),
      {
        provider: 'myfatoorah',
        ownerScope: 'tenant',
        connectionIds: [tenantConnectionId(CONN_A, 'sandbox')],
        fetchImpl: fakeStatusFetch(orderRef, 9003, '40.000'),
      },
    )

    expect(outcome.kind).toBe('mismatch')

    const [after] = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.id, row.id))
    expect(after.status).toBe('failed')
    expect(after.paymentId).toBeNull()
  })

  it('waits for a person when the sale was voided, and writes no payment', async () => {
    const orderRef = 'S-11111111-dddddddddddd'
    const row = await insertLink({ orderRef, providerRef: '9004' })

    await testDb
      .update(schema.sales)
      .set({ status: 'void', voidReason: 'The customer changed their mind' })
      .where(eq(schema.sales.id, SALE_A))

    const payload = paymentPayload(orderRef, 9004, '100.000')

    const outcome = await handleGatewayWebhook(
      dbConnectionSource,
      JSON.stringify(payload),
      signedHeaders(payload.Data, MYFATOORAH_SIGNATURE_FIELDS.PAYMENT_STATUS_CHANGED),
      {
        provider: 'myfatoorah',
        ownerScope: 'tenant',
        connectionIds: [tenantConnectionId(CONN_A, 'sandbox')],
        fetchImpl: fakeStatusFetch(orderRef, 9004, '100.000'),
      },
    )

    expect(outcome.kind).toBe('needs_review')

    const [after] = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.id, row.id))
    expect(after.status).toBe('needs_review')
    expect(after.reviewRequired).toBe(true)
    expect(after.paymentId).toBeNull()

    // No money of the customer was applied to the voided sale.
    const payments = await paymentsOf(SALE_A)
    expect(payments.filter((payment) => payment.reference === 'myfatoorah:9004')).toHaveLength(0)

    await testDb
      .update(schema.sales)
      .set({ status: 'pending', voidReason: null })
      .where(eq(schema.sales.id, SALE_A))
  })

  it('waits for a person when the fiscal year is closed, and writes nothing at all', async () => {
    const orderRef = 'S-11111111-eeeeeeeeeeee'
    const row = await insertLink({ orderRef, providerRef: '9005' })

    await testDb
      .update(schema.fiscalYears)
      .set({ isClosed: true })
      .where(eq(schema.fiscalYears.id, FISCAL_YEAR_A))

    const paymentsBefore = (await paymentsOf(SALE_A)).length
    const ledgerBefore = await testDb.select().from(schema.glEntries)

    const payload = paymentPayload(orderRef, 9005, '100.000')

    const outcome = await handleGatewayWebhook(
      dbConnectionSource,
      JSON.stringify(payload),
      signedHeaders(payload.Data, MYFATOORAH_SIGNATURE_FIELDS.PAYMENT_STATUS_CHANGED),
      {
        provider: 'myfatoorah',
        ownerScope: 'tenant',
        connectionIds: [tenantConnectionId(CONN_A, 'sandbox')],
        fetchImpl: fakeStatusFetch(orderRef, 9005, '100.000'),
      },
    )

    expect(outcome.kind).toBe('needs_review')

    const [after] = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.id, row.id))
    expect(after.status).toBe('needs_review')
    expect(after.paymentId).toBeNull()

    // The payment and the ledger are rolled back with the savepoint.
    expect(await paymentsOf(SALE_A)).toHaveLength(paymentsBefore)
    expect(await testDb.select().from(schema.glEntries)).toHaveLength(ledgerBefore.length)

    await testDb
      .update(schema.fiscalYears)
      .set({ isClosed: false })
      .where(eq(schema.fiscalYears.id, FISCAL_YEAR_A))
  })

  it('records a second payment of a sale that is already paid as a duplicate', async () => {
    // The first link of the sale is paid: the sale is paid in full.
    const firstRef = 'S-11111111-ffffffffff1'
    await insertLink({ orderRef: firstRef, providerRef: '9006' })
    const firstPayload = paymentPayload(firstRef, 9006, '100.000')
    await handleGatewayWebhook(
      dbConnectionSource,
      JSON.stringify(firstPayload),
      signedHeaders(firstPayload.Data, MYFATOORAH_SIGNATURE_FIELDS.PAYMENT_STATUS_CHANGED),
      {
        provider: 'myfatoorah',
        ownerScope: 'tenant',
        connectionIds: [tenantConnectionId(CONN_A, 'sandbox')],
        fetchImpl: fakeStatusFetch(firstRef, 9006, '100.000'),
      },
    )
    expect(await paymentsOf(SALE_A)).toHaveLength(1)

    // A second link of the same sale is paid as well: the customer paid twice.
    const orderRef = 'S-11111111-ffffffffffff'
    const row = await insertLink({ orderRef, providerRef: '9016' })

    const payload = paymentPayload(orderRef, 9016, '100.000')

    const outcome = await handleGatewayWebhook(
      dbConnectionSource,
      JSON.stringify(payload),
      signedHeaders(payload.Data, MYFATOORAH_SIGNATURE_FIELDS.PAYMENT_STATUS_CHANGED),
      {
        provider: 'myfatoorah',
        ownerScope: 'tenant',
        connectionIds: [tenantConnectionId(CONN_A, 'sandbox')],
        fetchImpl: fakeStatusFetch(orderRef, 9016, '100.000'),
      },
    )

    expect(outcome).toEqual({ kind: 'duplicate' })

    // The money of the second payment is never applied: the sale is paid.
    expect(await paymentsOf(SALE_A)).toHaveLength(1)

    const [after] = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.id, row.id))
    expect(after.status).toBe('duplicate')
    expect(after.reviewRequired).toBe(true)
    expect(after.paymentId).toBeNull()
  })

  it('waits for a person when the payment is more than what is still due', async () => {
    // The sale is paid in part at the counter, so only 40.000 is still due.
    await testDb.insert(schema.payments).values({
      tenantId: TENANT_A,
      saleId: SALE_A,
      branchId: BRANCH_A,
      amount: '60.000',
      method: 'cash',
    })
    await testDb
      .update(schema.sales)
      .set({ paidAmount: '60.000', status: 'partial' })
      .where(eq(schema.sales.id, SALE_A))

    const orderRef = 'S-11111111-111111111111'
    const row = await insertLink({ orderRef, providerRef: '9007', amount: '50.000' })

    const payload = paymentPayload(orderRef, 9007, '50.000')

    const outcome = await handleGatewayWebhook(
      dbConnectionSource,
      JSON.stringify(payload),
      signedHeaders(payload.Data, MYFATOORAH_SIGNATURE_FIELDS.PAYMENT_STATUS_CHANGED),
      {
        provider: 'myfatoorah',
        ownerScope: 'tenant',
        connectionIds: [tenantConnectionId(CONN_A, 'sandbox')],
        fetchImpl: fakeStatusFetch(orderRef, 9007, '50.000'),
      },
    )

    expect(outcome.kind).toBe('needs_review')

    const [after] = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.id, row.id))
    expect(after.status).toBe('needs_review')
    expect(after.paymentId).toBeNull()
  })

  it('flags the row for a review when the provider reports a refund, and changes no money', async () => {
    const orderRef = 'S-11111111-222222222222'
    const row = await insertLink({ orderRef, providerRef: '9008' })

    const payload = refundPayload(9008, '100.000')

    const outcome = await handleGatewayWebhook(
      dbConnectionSource,
      JSON.stringify(payload),
      signedHeaders(payload.Data, MYFATOORAH_SIGNATURE_FIELDS.REFUND_STATUS_CHANGED),
      {
        provider: 'myfatoorah',
        ownerScope: 'tenant',
        connectionIds: [tenantConnectionId(CONN_A, 'sandbox')],
        fetchImpl: fakeStatusFetch(orderRef, 9008, '100.000'),
      },
    )

    expect(outcome.kind).toBe('recorded')

    const [after] = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.id, row.id))
    expect(after.reviewRequired).toBe(true)
    expect(after.reviewReason).toBe('refund')
    // The status of the row is never changed by a refund.
    expect(after.status).toBe('pending')
    expect(after.paymentId).toBeNull()
  })

  it('never lets the connection of one company apply to the sale of another', async () => {
    // The row of the sale of the second company, with its own connection.
    const orderRef = 'S-22222222-333333333333'
    await insertLink({
      orderRef,
      saleId: SALE_B,
      tenantId: TENANT_B,
      connectionId: CONN_B,
      providerRef: '9010',
      amount: '100.000',
    })

    const payload = paymentPayload(orderRef, 9010, '100.000')

    const outcome = await handleGatewayWebhook(
      dbConnectionSource,
      JSON.stringify(payload),
      signedHeaders(payload.Data, MYFATOORAH_SIGNATURE_FIELDS.PAYMENT_STATUS_CHANGED),
      {
        provider: 'myfatoorah',
        ownerScope: 'tenant',
        connectionIds: [tenantConnectionId(CONN_A, 'sandbox')],
        fetchImpl: fakeStatusFetch(orderRef, 9010, '100.000'),
      },
    )

    expect(outcome).toEqual({ kind: 'not_found' })

    // Nothing of the second company was touched.
    const [after] = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.orderRef, orderRef))
    expect(after.status).toBe('pending')
    expect(after.paymentId).toBeNull()
    expect(await paymentsOf(SALE_B)).toHaveLength(0)
  })

  it('never applies a payment of a link that was closed, not even on a replay', async () => {
    // The link was closed and the customer paid it anyway: the money of the
    // customer is taken, so the row waits for a person.
    const orderRef = 'S-11111111-444444444444'
    const row = await insertLink({ orderRef, providerRef: '9011', status: 'cancelled' })

    const payload = paymentPayload(orderRef, 9011, '100.000')
    const headers = signedHeaders(payload.Data, MYFATOORAH_SIGNATURE_FIELDS.PAYMENT_STATUS_CHANGED)
    const options = {
      provider: 'myfatoorah' as const,
      ownerScope: 'tenant' as const,
      connectionIds: [tenantConnectionId(CONN_A, 'sandbox')],
      fetchImpl: fakeStatusFetch(orderRef, 9011, '100.000'),
    }

    const first = await handleGatewayWebhook(
      dbConnectionSource,
      JSON.stringify(payload),
      headers,
      options,
    )
    expect(first.kind).toBe('needs_review')

    // The same delivery again: the row waits for a person, and it stays
    // waiting. The money of the customer is never applied twice.
    const second = await handleGatewayWebhook(
      dbConnectionSource,
      JSON.stringify(payload),
      headers,
      options,
    )
    expect(second.kind).toBe('needs_review')

    expect(await paymentsOf(SALE_A)).toHaveLength(0)

    const [after] = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.id, row.id))
    expect(after.status).toBe('needs_review')
    expect(after.paymentId).toBeNull()
  })

  it('parks the late payment of a link that a failed creation closed', async () => {
    // The provider made the invoice, and the creation of the link failed
    // after it: the link was closed and the reference of the provider was
    // kept. The customer paid it anyway: the money of the customer is taken,
    // so the row waits for a person and the sale is not paid.
    const orderRef = 'S-11111111-aaaabbbbcccc'
    const row = await insertLink({
      orderRef,
      providerRef: '9014',
      amount: '50.000',
      status: 'cancelled',
    })

    const payload = paymentPayload(orderRef, 9014, '50.000')

    const outcome = await handleGatewayWebhook(
      dbConnectionSource,
      JSON.stringify(payload),
      signedHeaders(payload.Data, MYFATOORAH_SIGNATURE_FIELDS.PAYMENT_STATUS_CHANGED),
      {
        provider: 'myfatoorah',
        ownerScope: 'tenant',
        connectionIds: [tenantConnectionId(CONN_A, 'sandbox')],
        fetchImpl: fakeStatusFetch(orderRef, 9014, '50.000'),
      },
    )

    expect(outcome.kind).toBe('needs_review')

    // No payment of the sale: the money of the customer is not the money of
    // this sale.
    expect(await paymentsOf(SALE_A)).toHaveLength(0)

    // The sale is not paid at all.
    const [sale] = await testDb.select().from(schema.sales).where(eq(schema.sales.id, SALE_A))
    expect(sale.paidAmount).toBe('0.000')
    expect(sale.status).toBe('pending')

    const [after] = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.id, row.id))
    expect(after.status).toBe('needs_review')
    expect(after.paymentId).toBeNull()
    expect(after.reviewRequired).toBe(true)
    expect(after.reviewReason).toBe(CLOSED_LINK_REVIEW_REASON)
  })

  it('never applies the payment of a link that is not open while another link of the sale is open', async () => {
    // The creation of the link failed and the row was never closed as a
    // closed link: it is a row that is not open. Another link of the same
    // sale is open, so the money of the customer may belong to the open
    // link: the row waits for a person and the sale is not paid.
    const orderRef = 'S-11111111-dddddeeeeffff'
    const row = await insertLink({
      orderRef,
      providerRef: '9015',
      amount: '50.000',
      status: 'failed',
    })
    const open = await insertLink({
      orderRef: 'S-11111111-gggghhhhjjjj',
      providerRef: '9016',
      amount: '50.000',
      status: 'pending',
    })

    const payload = paymentPayload(orderRef, 9015, '50.000')

    const outcome = await handleGatewayWebhook(
      dbConnectionSource,
      JSON.stringify(payload),
      signedHeaders(payload.Data, MYFATOORAH_SIGNATURE_FIELDS.PAYMENT_STATUS_CHANGED),
      {
        provider: 'myfatoorah',
        ownerScope: 'tenant',
        connectionIds: [tenantConnectionId(CONN_A, 'sandbox')],
        fetchImpl: fakeStatusFetch(orderRef, 9015, '50.000'),
      },
    )

    expect(outcome.kind).toBe('needs_review')

    // No payment of the sale: the company has to say which link the money of
    // the customer belongs to.
    expect(await paymentsOf(SALE_A)).toHaveLength(0)

    const [sale] = await testDb.select().from(schema.sales).where(eq(schema.sales.id, SALE_A))
    expect(sale.paidAmount).toBe('0.000')
    expect(sale.status).toBe('pending')

    const [after] = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.id, row.id))
    expect(after.status).toBe('needs_review')
    expect(after.paymentId).toBeNull()
    expect(after.reviewReason).toBe(OTHER_OPEN_LINK_REVIEW_REASON)

    // The link that is open waits for the customer, and it is not touched.
    const [openAfter] = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.id, open.id))
    expect(openAfter.status).toBe('pending')
    expect(openAfter.paymentId).toBeNull()
  })

  it('applies the instalment of the replacement link once, when the closed link is paid late', async () => {
    // The first link was closed by a failed creation, and the customer paid
    // it late. The replacement link of the same sale is the one the customer
    // pays now: the instalment is applied once, and the late payment of the
    // closed link waits for a person.
    const closedRef = 'S-11111111-kkkkllllmmmm'
    const openRef = 'S-11111111-nnnnoooopppp'
    const closed = await insertLink({
      orderRef: closedRef,
      providerRef: '9017',
      amount: '50.000',
      status: 'cancelled',
    })
    const open = await insertLink({
      orderRef: openRef,
      providerRef: '9018',
      amount: '50.000',
      status: 'pending',
    })

    // The replacement link is paid.
    const openPayload = paymentPayload(openRef, 9018, '50.000')
    const openOutcome = await handleGatewayWebhook(
      dbConnectionSource,
      JSON.stringify(openPayload),
      signedHeaders(openPayload.Data, MYFATOORAH_SIGNATURE_FIELDS.PAYMENT_STATUS_CHANGED),
      {
        provider: 'myfatoorah',
        ownerScope: 'tenant',
        connectionIds: [tenantConnectionId(CONN_A, 'sandbox')],
        fetchImpl: fakeStatusFetch(openRef, 9018, '50.000'),
      },
    )
    expect(openOutcome.kind).toBe('applied')

    // The closed link is paid late.
    const closedPayload = paymentPayload(closedRef, 9017, '50.000')
    const closedOutcome = await handleGatewayWebhook(
      dbConnectionSource,
      JSON.stringify(closedPayload),
      signedHeaders(closedPayload.Data, MYFATOORAH_SIGNATURE_FIELDS.PAYMENT_STATUS_CHANGED),
      {
        provider: 'myfatoorah',
        ownerScope: 'tenant',
        connectionIds: [tenantConnectionId(CONN_A, 'sandbox')],
        fetchImpl: fakeStatusFetch(closedRef, 9017, '50.000'),
      },
    )
    expect(closedOutcome.kind).toBe('needs_review')

    // The instalment is applied once: one payment of 50.000 and no more.
    const payments = await paymentsOf(SALE_A)
    expect(payments).toHaveLength(1)
    expect(payments[0].amount).toBe('50.000')

    const [sale] = await testDb.select().from(schema.sales).where(eq(schema.sales.id, SALE_A))
    expect(sale.paidAmount).toBe('50.000')

    const [openAfter] = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.id, open.id))
    expect(openAfter.status).toBe('success')

    const [closedAfter] = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.id, closed.id))
    expect(closedAfter.status).toBe('needs_review')
    expect(closedAfter.paymentId).toBeNull()
  })

  it('never applies a payment of a row that a refund or a dispute blocked', async () => {
    // The money of the customer came back: the row is blocked, and no money
    // is applied to the sale.
    const orderRef = 'S-11111111-555555555555'
    const row = await insertLink({
      orderRef,
      providerRef: '9012',
      activationBlocked: true,
      reviewRequired: true,
      reviewReason: 'refund',
    })

    const payload = paymentPayload(orderRef, 9012, '100.000')

    const outcome = await handleGatewayWebhook(
      dbConnectionSource,
      JSON.stringify(payload),
      signedHeaders(payload.Data, MYFATOORAH_SIGNATURE_FIELDS.PAYMENT_STATUS_CHANGED),
      {
        provider: 'myfatoorah',
        ownerScope: 'tenant',
        connectionIds: [tenantConnectionId(CONN_A, 'sandbox')],
        fetchImpl: fakeStatusFetch(orderRef, 9012, '100.000'),
      },
    )

    expect(outcome.kind).toBe('needs_review')
    expect(await paymentsOf(SALE_A)).toHaveLength(0)

    const [after] = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.id, row.id))
    expect(after.paymentId).toBeNull()
    // The row keeps the state it had: the money of the customer is settled
    // by somebody else.
    expect(after.status).toBe('pending')
  })

  it('rolls the payment, the sale and the ledger back when the row was settled by somebody else', async () => {
    // While the money is applied, the row of the link is settled by somebody
    // else. The payment, the sale and the ledger are rolled back together: a
    // row that names no payment never carries one.
    await pglite.exec(`
      CREATE OR REPLACE FUNCTION test_settle_link() RETURNS trigger AS $body$
      BEGIN
        UPDATE gateway_transactions
        SET status = 'success'
        WHERE sale_id = (SELECT sale_id FROM payments WHERE id = NEW.id)
          AND status = 'pending';
        RETURN NEW;
      END;
      $body$ LANGUAGE plpgsql;
    `)
    await pglite.exec(`
      CREATE TRIGGER test_settle_link_trigger
      AFTER INSERT ON payments
      FOR EACH ROW EXECUTE FUNCTION test_settle_link();
    `)

    try {
      const orderRef = 'S-11111111-666666666666'
      const row = await insertLink({ orderRef, providerRef: '9013' })

      const payload = paymentPayload(orderRef, 9013, '100.000')

      const outcome = await handleGatewayWebhook(
        dbConnectionSource,
        JSON.stringify(payload),
        signedHeaders(payload.Data, MYFATOORAH_SIGNATURE_FIELDS.PAYMENT_STATUS_CHANGED),
        {
          provider: 'myfatoorah',
          ownerScope: 'tenant',
          connectionIds: [tenantConnectionId(CONN_A, 'sandbox')],
          fetchImpl: fakeStatusFetch(orderRef, 9013, '100.000'),
        },
      )

      expect(outcome).toEqual({ kind: 'already_final', status: 'pending' })

      // Nothing of the money of the customer is left behind.
      expect(await paymentsOf(SALE_A)).toHaveLength(0)
      expect(await testDb.select().from(schema.glEntries)).toHaveLength(0)

      const [sale] = await testDb
        .select()
        .from(schema.sales)
        .where(eq(schema.sales.id, SALE_A))
      expect(sale.paidAmount).toBe('0.000')
      expect(sale.status).toBe('pending')

      const [after] = await testDb
        .select()
        .from(schema.gatewayTransactions)
        .where(eq(schema.gatewayTransactions.id, row.id))
      expect(after.paymentId).toBeNull()
      expect(after.status).toBe('pending')
    } finally {
      await pglite.exec('DROP TRIGGER IF EXISTS test_settle_link_trigger ON payments')
      await pglite.exec('DROP FUNCTION IF EXISTS test_settle_link()')
    }
  })
})
