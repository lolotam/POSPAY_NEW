/** @jest-environment node */
import crypto from 'node:crypto'
import Module from 'node:module'
import path from 'node:path'
import fs from 'node:fs'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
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
 * The role the privileged read runs on.
 *
 * It is null for the normal case (the privileged login), and the name of a
 * role for the case where the read has to fail loudly.
 */
let mockPrivilegedRole: string | null = null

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
        getTestDb().transaction(cb as Parameters<ReturnType<typeof drizzle>['transaction']>[0]),
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => {
      if (mockPrivilegedRole) {
        await getTestDb().execute(
          (await import('drizzle-orm')).sql`SET ROLE ${(await import('drizzle-orm')).sql.raw(mockPrivilegedRole!)}`,
        )
      }
      try {
        return await cb(getTestDb())
      } finally {
        if (mockPrivilegedRole) {
          await getTestDb().execute((await import('drizzle-orm')).sql`RESET ROLE`)
        }
      }
    }),
  }
})

jest.mock('@/lib/db/tenant-context', () => {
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
  logAndBroadcast: jest.fn(),
}))

import { encryptSecret, paymentConnectionAad } from '@/lib/crypto/secret-box'
import { parsePlatformConnectionId } from '@/lib/payments/gateways/connections'
import { dbConnectionSource } from '@/lib/payments/gateways/db-connection-source'
import {
  parseTenantConnectionId,
  tenantConnectionId,
  tenantWebhookUrl,
  TENANT_CONNECTION_ID_MAX_LENGTH,
} from '@/lib/payments/gateways/tenant-connections'
import {
  MYFATOORAH_SIGNATURE_FIELDS,
  myfatoorahCanonicalString,
  myfatoorahSignature,
} from '@/lib/payments/gateways/myfatoorah'
import { handleGatewayWebhook } from '@/lib/payments/gateways/webhook'
import { countConnectedTenantsByProvider } from '@/lib/payments/tenant-connectors/connected-count'
import { upaymentsSignature } from '@/lib/payments/gateways/upayments'
import type { GatewayFetch, GatewayHttpResponse } from '@/lib/payments/gateways/types'
import { applySalon45Draft } from '@/lib/db/test-support/replay-migrations'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const ACCOUNT_ID = '22222222-2222-4222-8222-222222222222'
const CONNECTION_ID = '33333333-3333-4333-8333-333333333333'
const TAP_CONNECTION_ID = '44444444-4444-4444-8444-444444444444'
const UPAYMENTS_CONNECTION_ID = '55555555-5555-4555-8555-555555555555'
const MYFATOORAH_NO_SECRET_ID = '66666666-6666-4666-8666-666666666666'
const TENANT_TWO = '77777777-7777-4777-8777-777777777777'
const BRANCH_ID = 'b0000000-0000-4000-8000-00000000000a'
const SALE_ID = '66666666-6666-4666-8666-666666666666'
const FISCAL_YEAR_ID = '99999999-9999-4999-8999-999999999991'
const SETTINGS_ID = '99999999-9999-4999-8999-999999999990'
const ACC_RECEIVABLE = 'a0000000-0000-4000-8000-000000000001'
const ACC_CASH = 'a0000000-0000-4000-8000-000000000002'
const ACC_PAYABLE = 'a0000000-0000-4000-8000-000000000003'
const ACC_BANK = 'a0000000-0000-4000-8000-000000000004'

const API_KEY = 'myfatoorah_fake_api_key_1234'
const WEBHOOK_SECRET = 'myfatoorah_fake_webhook_secret'

const FAKE_SECRETS_KEY = crypto.randomBytes(32).toString('base64')

async function replayMigrations(): Promise<void> {
  const drizzleDir = path.join(process.cwd(), 'drizzle')
  const journal = JSON.parse(fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8')) as {
    entries: Array<{ tag: string }>
  }
  for (const entry of journal.entries) {
    const rawSql = fs.readFileSync(path.join(drizzleDir, entry.tag + '.sql'), 'utf8')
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

}

/** The blob of the credentials of a mode of a row. */
function encryptCredentials(
  connectionId: string,
  provider: string,
  mode: string,
  credentials: Record<string, string>,
  tenantId: string = TENANT_ID,
): string {
  return encryptSecret(
    JSON.stringify(credentials),
    paymentConnectionAad({
      tenantId,
      connectionId,
      provider,
      mode,
    }),
  )
}

beforeAll(async () => {
  process.env.PAYMENT_SECRETS_KEY = FAKE_SECRETS_KEY
  process.env.PAYMENT_SECRETS_KEY_VERSION = '1'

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
  await replayMigrations()
  testDb = drizzle(fakeClient as never, { schema })

  await testDb.insert(schema.accounts).values({
    id: ACCOUNT_ID,
    email: 'owner@example.com',
    passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
    fullName: 'Store Owner',
    phone: '+96550000001',
    walletBalance: '0.000',
  })
  await testDb.insert(schema.tenants).values({
    id: TENANT_ID,
    name: 'Connector Store',
    slug: 'connector-store',
    email: 'store@example.com',
    currency: 'KWD',
  })

  // The money of a company is applied to a sale: the fixture seeds the sale
  // and the ledger of the company, so the webhook of the company applies the
  // payment the way it does in production.
  await testDb.insert(schema.activities).values({
    id: BRANCH_ID,
    tenantId: TENANT_ID,
    name: 'retail',
    businessType: 'retail',
    isDefault: true,
    isActive: true,
  })
  await testDb.insert(schema.branches).values({
    id: BRANCH_ID,
    tenantId: TENANT_ID,
    activityId: BRANCH_ID,
    name: 'Main',
    code: 'MAIN',
    isDefault: true,
    isActive: true,
  })
  await testDb.insert(schema.sales).values({
    id: SALE_ID,
    tenantId: TENANT_ID,
    branchId: BRANCH_ID,
    invoiceNo: 'INV-CONNECTOR-1',
    subtotal: '100.000',
    total: '100.000',
    paidAmount: '0.000',
    status: 'pending',
  })
  await testDb.insert(schema.fiscalYears).values({
    id: FISCAL_YEAR_ID,
    tenantId: TENANT_ID,
    name: '2020-2035',
    startDate: '2020-01-01',
    endDate: '2035-12-31',
    isClosed: false,
  })
  await testDb.insert(schema.chartOfAccounts).values([
    {
      id: ACC_RECEIVABLE,
      tenantId: TENANT_ID,
      name: 'Accounts Receivable',
      accountNumber: '1100',
      rootType: 'asset',
      accountType: 'receivable',
      currency: 'KWD',
      isActive: true,
    },
    {
      id: ACC_CASH,
      tenantId: TENANT_ID,
      name: 'Cash',
      accountNumber: '1200',
      rootType: 'asset',
      accountType: 'cash',
      currency: 'KWD',
      isActive: true,
    },
    {
      id: ACC_PAYABLE,
      tenantId: TENANT_ID,
      name: 'Accounts Payable',
      accountNumber: '2100',
      rootType: 'liability',
      accountType: 'payable',
      currency: 'KWD',
      isActive: true,
    },
    {
      id: ACC_BANK,
      tenantId: TENANT_ID,
      name: 'Bank',
      accountNumber: '1220',
      rootType: 'asset',
      accountType: 'cash',
      currency: 'KWD',
      isActive: true,
    },
  ])
  await testDb.insert(schema.accountingSettings).values({
    id: SETTINGS_ID,
    tenantId: TENANT_ID,
    defaultReceivableAccountId: ACC_RECEIVABLE,
    defaultCashAccountId: ACC_CASH,
    defaultPayableAccountId: ACC_PAYABLE,
    defaultBankAccountId: ACC_BANK,
    currentFiscalYearId: FISCAL_YEAR_ID,
    autoPostSales: true,
  })
  await testDb.insert(schema.paymentConnections).values({
    id: CONNECTION_ID,
    tenantId: TENANT_ID,
    provider: 'myfatoorah',
    mode: 'sandbox',
    baseCurrency: 'KWD',
    sandboxSecretEnc: encryptCredentials(CONNECTION_ID, 'myfatoorah', 'sandbox', {
      apiKey: API_KEY,
      webhookSecret: WEBHOOK_SECRET,
    }),
    sandboxSecretLast4: '1234',
  })
  await testDb.insert(schema.tenants).values({
    id: TENANT_TWO,
    name: 'Second Store',
    slug: 'second-store',
    email: 'second@example.com',
    currency: 'KWD',
  })
  await testDb.insert(schema.paymentConnections).values({
    id: MYFATOORAH_NO_SECRET_ID,
    tenantId: TENANT_TWO,
    provider: 'myfatoorah',
    mode: 'sandbox',
    baseCurrency: 'KWD',
    sandboxSecretEnc: encryptCredentials(
      MYFATOORAH_NO_SECRET_ID,
      'myfatoorah',
      'sandbox',
      { apiKey: API_KEY },
      TENANT_TWO,
    ),
  })
  await testDb.insert(schema.paymentConnections).values({
    id: TAP_CONNECTION_ID,
    tenantId: TENANT_ID,
    provider: 'tap',
    mode: 'sandbox',
    baseCurrency: 'KWD',
    sandboxSecretEnc: encryptCredentials(TAP_CONNECTION_ID, 'tap', 'sandbox', {
      apiKey: 'sk_live_wrong_environment_key',
    }),
  })
  await testDb.insert(schema.paymentConnections).values({
    id: UPAYMENTS_CONNECTION_ID,
    tenantId: TENANT_ID,
    provider: 'upayments',
    mode: 'live',
    baseCurrency: 'KWD',
    liveSecretEnc: encryptCredentials(UPAYMENTS_CONNECTION_ID, 'upayments', 'live', {
      apiKey: 'upayments_fake_api_key',
      webhookSecret: 'upayments_fake_secret',
    }),
  })
}, 180000)

afterAll(async () => {
  await pglite.close()
})

beforeEach(() => {
  mockPrivilegedRole = null
})

describe('the id of a connection of a company', () => {
  it('names the row and the mode', () => {
    const id = tenantConnectionId(CONNECTION_ID, 'sandbox')
    expect(id).toBe('tenant:' + CONNECTION_ID + ':sandbox')
    expect(id.length).toBeLessThanOrEqual(TENANT_CONNECTION_ID_MAX_LENGTH)
    expect(id.length).toBe(51)
    expect(tenantConnectionId(CONNECTION_ID, 'live').length).toBe(48)
  })

  it('reads an id that names one row and one mode', () => {
    expect(parseTenantConnectionId('tenant:' + CONNECTION_ID + ':sandbox')).toEqual({
      connectionId: CONNECTION_ID,
      mode: 'sandbox',
    })
    expect(parseTenantConnectionId('tenant:' + CONNECTION_ID + ':live')).toEqual({
      connectionId: CONNECTION_ID,
      mode: 'live',
    })
  })

  it('refuses an id that names no row or no mode', () => {
    expect(parseTenantConnectionId('tenant:a:b:live')).toBeNull()
    expect(parseTenantConnectionId('tenant:' + CONNECTION_ID)).toBeNull()
    expect(parseTenantConnectionId('tenant:' + CONNECTION_ID + ':production')).toBeNull()
    expect(parseTenantConnectionId('platform:myfatoorah:sandbox')).toBeNull()
    expect(parseTenantConnectionId('')).toBeNull()
  })

  it('is refused by the reader of the ids of the platform', () => {
    expect(parsePlatformConnectionId('tenant:' + CONNECTION_ID + ':sandbox')).toBeNull()
    expect(parsePlatformConnectionId('platform:myfatoorah:sandbox')).toEqual({
      provider: 'myfatoorah',
      mode: 'sandbox',
    })
  })
})

describe('the source of the connections of the companies', () => {
  it('reads the connection of a company and decrypts the secrets of the mode', async () => {
    const connection = await dbConnectionSource.getConnection(
      tenantConnectionId(CONNECTION_ID, 'sandbox'),
    )

    expect(connection).not.toBeNull()
    expect(connection?.id).toBe('tenant:' + CONNECTION_ID + ':sandbox')
    expect(connection?.ownerScope).toBe('tenant')
    expect(connection?.tenantId).toBe(TENANT_ID)
    expect(connection?.provider).toBe('myfatoorah')
    expect(connection?.mode).toBe('sandbox')
    expect(connection?.baseCurrency).toBe('KWD')
    expect(connection?.credentials.apiKey).toBe(API_KEY)
    expect(connection?.credentials.webhookSecret).toBe(WEBHOOK_SECRET)
  })

  it('answers null for a mode that carries no secret', async () => {
    const connection = await dbConnectionSource.getConnection(
      tenantConnectionId(CONNECTION_ID, 'live'),
    )
    expect(connection).toBeNull()
  })

  it('answers null for an id that names no row', async () => {
    const connection = await dbConnectionSource.getConnection(
      tenantConnectionId('99999999-9999-4999-8999-999999999999', 'sandbox'),
    )
    expect(connection).toBeNull()
  })

  it('answers null for the key of the wrong environment of Tap', async () => {
    const connection = await dbConnectionSource.getConnection(
      tenantConnectionId(TAP_CONNECTION_ID, 'sandbox'),
    )
    expect(connection).toBeNull()
  })

  it('refuses UPayments when the url of the webhook cannot be built', async () => {
    const previous = process.env.NEXT_PUBLIC_APP_URL
    delete process.env.NEXT_PUBLIC_APP_URL
    try {
      const connection = await dbConnectionSource.getConnection(
        tenantConnectionId(UPAYMENTS_CONNECTION_ID, 'live'),
      )
      expect(connection).toBeNull()
    } finally {
      if (previous === undefined) delete process.env.NEXT_PUBLIC_APP_URL
      else process.env.NEXT_PUBLIC_APP_URL = previous
    }
  })

  it('never keeps a secret between two calls', async () => {
    const id = tenantConnectionId(CONNECTION_ID, 'sandbox')
    const first = await dbConnectionSource.getConnection(id)
    expect(first?.credentials.apiKey).toBe(API_KEY)

    // The row is changed: a source that kept the secret in its memory would
    // answer with the old one.
    await testDb
      .update(schema.paymentConnections)
      .set({
        sandboxSecretEnc: encryptCredentials(CONNECTION_ID, 'myfatoorah', 'sandbox', {
          apiKey: 'another_fake_key',
          webhookSecret: WEBHOOK_SECRET,
        }),
      })
      .where(eq(schema.paymentConnections.id, CONNECTION_ID))

    const second = await dbConnectionSource.getConnection(id)
    expect(second?.credentials.apiKey).toBe('another_fake_key')

    await testDb
      .update(schema.paymentConnections)
      .set({
        sandboxSecretEnc: encryptCredentials(CONNECTION_ID, 'myfatoorah', 'sandbox', {
          apiKey: API_KEY,
          webhookSecret: WEBHOOK_SECRET,
        }),
      })
      .where(eq(schema.paymentConnections.id, CONNECTION_ID))
  })

  it('fails loudly when the login cannot leave the row level security', async () => {
    // app_user is a plain role: it is under the policy of the table, so the
    // read of the privileged path would answer no row at all. The failure has
    // to be loud, never an empty answer.
    mockPrivilegedRole = 'app_user'
    await expect(
      dbConnectionSource.getConnection(tenantConnectionId(CONNECTION_ID, 'sandbox')),
    ).rejects.toThrow(/BYPASSRLS/)
  })
})

describe('the webhook of a company', () => {
  it('verifies a real signature with the secrets of the connection of the row', async () => {
    const orderRef = 'ORDER-TENANT-1'
    const invoiceId = 300034
    const payload = {
      Event: { Code: 1, Name: 'PAYMENT_STATUS_CHANGED' },
      Data: {
        Invoice: {
          Id: invoiceId,
          Status: 'Paid',
          ExternalIdentifier: orderRef,
        },
        Transaction: { Status: 'Paid', PaymentId: 'PAY-1' },
        Amount: { ValueInBaseCurrency: '10.000', BaseCurrency: 'KWD' },
      },
    }

    const canonical = myfatoorahCanonicalString(
      payload.Data,
      MYFATOORAH_SIGNATURE_FIELDS.PAYMENT_STATUS_CHANGED,
    )
    const signature = myfatoorahSignature(canonical, WEBHOOK_SECRET)

    // The row of the payment is inserted by the privileged path: the tenant
    // scope of a company is not a tenant session.
    await testDb.insert(schema.gatewayTransactions).values({
      provider: 'myfatoorah',
      ownerScope: 'tenant',
      tenantId: TENANT_ID,
      connectionId: tenantConnectionId(CONNECTION_ID, 'sandbox'),
      saleId: SALE_ID,
      orderRef,
      providerRef: String(invoiceId),
      amount: '10.000',
      currency: 'KWD',
      status: 'pending',
    })

    const fakeFetch = (async () =>
      ({
        ok: true,
        status: 200,
        json: async () => ({
          Data: {
            InvoiceId: invoiceId,
            InvoiceStatus: 'Paid',
            InvoiceValue: '10.000',
            Currency: 'KWD',
            CustomerReference: orderRef,
            InvoiceTransactions: [{ TransactionStatus: 'Succss', TransactionDate: '2026-01-01T00:00:00Z' }],
          },
        }),
        text: async () => '{}',
      }) as GatewayHttpResponse) as GatewayFetch

    const outcome = await handleGatewayWebhook(
      dbConnectionSource,
      JSON.stringify(payload),
      {
        get: (name: string) =>
          name.toLowerCase() === 'myfatoorah-signature' ? signature : null,
      },
      {
        provider: 'myfatoorah',
        ownerScope: 'tenant',
        connectionIds: [tenantConnectionId(CONNECTION_ID, 'sandbox')],
        fetchImpl: fakeFetch,
      },
    )

    expect(outcome).toEqual({ kind: 'applied', subscriptionId: null })

    const rows = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.orderRef, orderRef))
    expect(rows[0].status).toBe('success')
    expect(rows[0].succeededAt).not.toBeNull()
  })
})

describe('the webhook url of a connection of a company', () => {
  const previousAppUrl = process.env.NEXT_PUBLIC_APP_URL

  beforeEach(() => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://app.example.com'
  })

  afterEach(() => {
    if (previousAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL
    else process.env.NEXT_PUBLIC_APP_URL = previousAppUrl
  })

  it('names the row of the company and nothing else', async () => {
    const connection = await dbConnectionSource.getConnection(
      tenantConnectionId(CONNECTION_ID, 'sandbox'),
    )

    expect(connection?.webhookUrl).toBe(
      'https://app.example.com/api/payments/webhook/myfatoorah/' + CONNECTION_ID,
    )
  })

  it('is one url for the two modes of one row', () => {
    expect(tenantWebhookUrl('myfatoorah', CONNECTION_ID, 'sandbox')).toBe(
      'https://app.example.com/api/payments/webhook/myfatoorah/' + CONNECTION_ID,
    )
    expect(tenantWebhookUrl('myfatoorah', CONNECTION_ID, 'live')).toBe(
      'https://app.example.com/api/payments/webhook/myfatoorah/' + CONNECTION_ID,
    )
  })

  it('is empty when the id names no row', () => {
    expect(tenantWebhookUrl('myfatoorah', 'not-a-uuid', 'sandbox')).toBe('')
  })

  it('is empty when the address of the application is not a usable one', () => {
    delete process.env.NEXT_PUBLIC_APP_URL
    expect(tenantWebhookUrl('myfatoorah', CONNECTION_ID, 'live')).toBe('')
  })
})

describe('a connection without the secret of the webhook', () => {
  it('is not a connection of MyFatoorah', async () => {
    const connection = await dbConnectionSource.getConnection(
      tenantConnectionId(MYFATOORAH_NO_SECRET_ID, 'sandbox'),
    )
    expect(connection).toBeNull()
  })
})

describe('the count of the companies that are connected', () => {
  it('fails loudly when the login cannot leave the row level security', async () => {
    mockPrivilegedRole = 'app_user'
    await expect(countConnectedTenantsByProvider()).rejects.toThrow(/BYPASSRLS/)
  })

  it('counts the companies that have a connection of their own', async () => {
    const counts = await countConnectedTenantsByProvider()
    expect(counts.myfatoorah).toBe(2)
    expect(counts.tap).toBe(1)
    expect(counts.upayments).toBe(1)
  })
})

describe('the webhook of a company with UPayments', () => {
  const TRACK_ID = 'b0a1b2c3-d4e5-4f60-8a9b-0c1d2e3f4a5b'
  const orderRef = 'ORDER-TENANT-UP'

  it('verifies a real signature with the secrets of the connection of the row', async () => {
    const previous = process.env.NEXT_PUBLIC_APP_URL
    process.env.NEXT_PUBLIC_APP_URL = 'https://app.example.com'
    try {
      const connection = await dbConnectionSource.getConnection(
        tenantConnectionId(UPAYMENTS_CONNECTION_ID, 'live'),
      )
      const webhookUrl = connection?.webhookUrl ?? ''
      expect(webhookUrl).toBe(
        'https://app.example.com/api/payments/webhook/upayments/' + UPAYMENTS_CONNECTION_ID,
      )

      const payload = {
        track_id: TRACK_ID,
        requested_order_id: orderRef,
        result: 'CAPTURED',
        payment_id: 'PAY-1',
        isTerminalStatus: true,
      }
      const rawBody = JSON.stringify(payload)
      const timestamp = String(Math.floor(Date.now() / 1000))
      const signature = upaymentsSignature(
        timestamp,
        'POST',
        webhookUrl,
        rawBody,
        'upayments_fake_secret',
      )

      await testDb.insert(schema.gatewayTransactions).values({
        provider: 'upayments',
        ownerScope: 'tenant',
        tenantId: TENANT_ID,
        connectionId: tenantConnectionId(UPAYMENTS_CONNECTION_ID, 'live'),
        saleId: SALE_ID,
        orderRef,
        providerRef: TRACK_ID,
        amount: '10.000',
        currency: 'KWD',
        status: 'pending',
      })

      const fakeFetch = (async (url: string) => {
        if (url.includes('/api/v1/get-payment-status/')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              status: true,
              data: {
                transaction: {
                  track_id: TRACK_ID,
                  merchant_requested_order_id: orderRef,
                  result: 'CAPTURED',
                  total_price: '10.000',
                  transaction_date: '2026-01-01 00:00:00',
                  currency_type: 'KWD',
                },
              },
            }),
            text: async () => '{}',
          } as GatewayHttpResponse
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({}),
          text: async () => '{}',
        } as GatewayHttpResponse
      }) as GatewayFetch

      const outcome = await handleGatewayWebhook(
        dbConnectionSource,
        rawBody,
        {
          get: (name: string) => {
            const key = name.toLowerCase()
            if (key === 'x-signature') return signature
            if (key === 'x-timestamp') return timestamp
            return null
          },
        },
        {
          provider: 'upayments',
          ownerScope: 'tenant',
          connectionIds: [tenantConnectionId(UPAYMENTS_CONNECTION_ID, 'live')],
          fetchImpl: fakeFetch,
        },
      )

      expect(outcome).toEqual({ kind: 'applied', subscriptionId: null })

      const rows = await testDb
        .select()
        .from(schema.gatewayTransactions)
        .where(eq(schema.gatewayTransactions.orderRef, orderRef))
      expect(rows[0].status).toBe('success')
      expect(rows[0].succeededAt).not.toBeNull()
    } finally {
      if (previous === undefined) delete process.env.NEXT_PUBLIC_APP_URL
      else process.env.NEXT_PUBLIC_APP_URL = previous
    }
  })
})
