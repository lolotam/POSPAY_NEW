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
  const { setRequestScope, getRequestScope, COMPANY_SCOPE, branchScopeSetting } =
    jest.requireActual<typeof import('@/lib/branches/scope')>('@/lib/branches/scope')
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
    // tables are visible to it, exactly as they are in the product. A scope
    // that a test loaded before the transaction is kept, the way the product
    // keeps the scope of a session it already loaded.
    if (isSessionContext(ctx) && !getRequestScope(ctx as object)) {
      setRequestScope(ctx as object, COMPANY_SCOPE)
    }

    return getTestDb().transaction(async (tx) => {
      const safeTenantId = tenantId.replace(/[^0-9a-fA-F-]/g, '')
      await tx.execute(`SELECT set_config('app.tenant_id', '${safeTenantId}', true)`)
      // The scope of the session is the scope of the transaction: a test that
      // runs for a member of one branch runs with the scope of that branch,
      // exactly as it runs in the product.
      const scope = getRequestScope(ctx as object) ?? COMPANY_SCOPE
      await tx.execute(
        `SELECT set_config('app.branch_ids', '${branchScopeSetting(scope)}', true)`,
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
  const { setRequestScope, getRequestScope, COMPANY_SCOPE, branchScopeSetting } =
    jest.requireActual<typeof import('@/lib/branches/scope')>('@/lib/branches/scope')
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
    // tables are visible to it, exactly as they are in the product. A scope
    // that a test loaded before the transaction is kept, the way the product
    // keeps the scope of a session it already loaded.
    if (isSessionContext(ctx) && !getRequestScope(ctx as object)) {
      setRequestScope(ctx as object, COMPANY_SCOPE)
    }

    return getTestDb().transaction(async (tx) => {
      const safeTenantId = tenantId.replace(/[^0-9a-fA-F-]/g, '')
      await tx.execute(`SELECT set_config('app.tenant_id', '${safeTenantId}', true)`)
      // The scope of the session is the scope of the transaction: a test that
      // runs for a member of one branch runs with the scope of that branch,
      // exactly as it runs in the product.
      const scope = getRequestScope(ctx as object) ?? COMPANY_SCOPE
      await tx.execute(
        `SELECT set_config('app.branch_ids', '${branchScopeSetting(scope)}', true)`,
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

/**
 * The order the lock of a sale and the read of what is still due happen in.
 *
 * The lock and the read are taken from two modules, and a mock factory runs
 * before the body of this file, so the trail lives on the global object.
 */
function moneyTrail(): string[] {
  const holder = globalThis as unknown as { __pospayMoneyTrail?: string[] }
  if (!holder.__pospayMoneyTrail) holder.__pospayMoneyTrail = []
  return holder.__pospayMoneyTrail
}

/**
 * The keys of the locks the sale took.
 *
 * The trail of the money says what happened; this one says which lock was
 * taken, so a test can prove that two paths took the very same lock.
 */
function lockKeyTrail(): string[] {
  const holder = globalThis as unknown as { __pospayLockKeyTrail?: string[] }
  if (!holder.__pospayLockKeyTrail) holder.__pospayLockKeyTrail = []
  return holder.__pospayLockKeyTrail
}

/**
 * The number of advisory locks the transaction held while what was still
 * due was read.
 */
function advisoryLockTrail(): number[] {
  const holder = globalThis as unknown as { __pospayAdvisoryLocks?: number[] }
  if (!holder.__pospayAdvisoryLocks) holder.__pospayAdvisoryLocks = []
  return holder.__pospayAdvisoryLocks
}

/**
 * The advisory locks the very same transaction held while what was still due
 * was read.
 *
 * The database names the lock it holds: the key of an advisory lock is the
 * classid and the objid of its row, and the key the product derives from the
 * company and the sale has to be the very same one.
 */
function advisoryKeyTrail(): Array<Array<{ classid: number; objid: number }>> {
  const holder = globalThis as unknown as {
    __pospayAdvisoryKeys?: Array<Array<{ classid: number; objid: number }>>
  }
  if (!holder.__pospayAdvisoryKeys) holder.__pospayAdvisoryKeys = []
  return holder.__pospayAdvisoryKeys
}

/**
 * QA-058, HIGH 2: the creation of a link and the settlement of a payment of
 * the same sale are serialized by one lock of the sale.
 *
 * Only the real implementations are wrapped: the trail records what happens,
 * the product behaviour is the one of the real modules.
 */
jest.mock('@/lib/payments/gateways/sale-lock', () => {
  const actual = jest.requireActual('@/lib/payments/gateways/sale-lock') as {
    lockSaleForPayment: (db: unknown, tenantId: string, saleId: string) => Promise<void>
    saleLockKeys: (tenantId: string, saleId: string) => [number, number]
  }
  const holder = globalThis as unknown as {
    __pospayMoneyTrail?: string[]
    __pospayLockKeyTrail?: string[]
  }
  return {
    ...actual,
    lockSaleForPayment: jest.fn(
      async (db: unknown, tenantId: string, saleId: string): Promise<void> => {
        if (!holder.__pospayMoneyTrail) holder.__pospayMoneyTrail = []
        holder.__pospayMoneyTrail.push('lock:' + saleId)
        if (!holder.__pospayLockKeyTrail) holder.__pospayLockKeyTrail = []
        holder.__pospayLockKeyTrail.push(actual.saleLockKeys(tenantId, saleId).join(','))
        return actual.lockSaleForPayment(db, tenantId, saleId)
      },
    ),
  }
})

jest.mock('@/lib/sales/outstanding', () => {
  const actual = jest.requireActual('@/lib/sales/outstanding') as Record<string, unknown>
  const read = actual.readSalePaymentAllocations as (
    ...args: unknown[]
  ) => Promise<unknown>
  const holder = globalThis as unknown as {
    __pospayMoneyTrail?: string[]
    __pospayAdvisoryLocks?: number[]
    __pospayAdvisoryKeys?: Array<Array<{ classid: number; objid: number }>>
  }
  return {
    ...actual,
    readSalePaymentAllocations: jest.fn(async (...args: unknown[]) => {
      if (!holder.__pospayMoneyTrail) holder.__pospayMoneyTrail = []
      holder.__pospayMoneyTrail.push('outstanding:' + String(args[4] ?? ''))

      // The lock of the sale is really held while what is still due is read:
      // the advisory locks of the transaction are counted in the database
      // itself, and not only called. The very same transaction says which
      // lock it holds, with the key the lock is derived from.
      if (!holder.__pospayAdvisoryLocks) holder.__pospayAdvisoryLocks = []
      if (!holder.__pospayAdvisoryKeys) holder.__pospayAdvisoryKeys = []
      const handle = args[2] as
        | { execute?: (query: unknown) => Promise<{ rows: unknown[] } | undefined> }
        | undefined
      try {
        const result = await handle?.execute?.(
          "SELECT count(*)::int AS count FROM pg_locks WHERE locktype = 'advisory'",
        )
        const row = result?.rows?.[0] as { count?: number } | undefined
        holder.__pospayAdvisoryLocks.push(Number(row?.count ?? 0))
      } catch {
        holder.__pospayAdvisoryLocks.push(-1)
      }
      try {
        const keys = await handle?.execute?.(
          "SELECT classid, objid FROM pg_locks WHERE locktype = 'advisory'",
        )
        holder.__pospayAdvisoryKeys.push(
          ((keys?.rows ?? []) as Array<{ classid?: unknown; objid?: unknown }>).map((entry) => ({
            classid: Number(entry.classid),
            objid: Number(entry.objid),
          })),
        )
      } catch {
        holder.__pospayAdvisoryKeys.push([])
      }

      return read(...args)
    }),
  }
})

import { encryptSecret, paymentConnectionAad } from '@/lib/crypto/secret-box'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { resetGatewayFetchImpl, setGatewayFetchImpl } from '@/lib/payments/gateways/config'
import { LINK_CREATION_TIMEOUT_MS } from '@/lib/payments/gateways/checkout-timeout'
import { tenantConnectionId } from '@/lib/payments/gateways/tenant-connections'
import { saleLockKeys } from '@/lib/payments/gateways/sale-lock'
import { loadTenantConnection } from '@/lib/payments/gateways/db-connection-source'
import { logError } from '@/lib/ai/error-logger'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import type { GatewayFetch } from '@/lib/payments/gateways/types'
import {
  POST as createPaymentLink,
  GET as readPaymentLink,
} from '@/app/api/sales/[id]/payment-link/route'
import { POST as checkPaymentLink } from '@/app/api/sales/[id]/payment-link/check/route'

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
/** A sale whose id carries letters: the case of an id can be changed. */
const SALE_D = 'abcd1234-1111-4111-8111-111111111111'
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

/**
 * QA-059: every url the provider was asked, and the ways a call to the
 * provider fails.
 *
 * A provider that refuses a request is a provider that was reached: the route
 * has to say so, and it has to keep the reason of the provider out of its
 * answer.
 */
let providerCalls: string[] = []
let refuseCheckoutWith: { status: number; body: string } | null = null
let providerCallFails = false
/** The body of the last charge Tap was asked for. */
let lastTapBody: Record<string, unknown> | null = null

/**
 * What UPayments answers about the transaction of an attempt (QA-061).
 *
 * UPayments knows a payment by the track id of the attempt only, so the
 * answer names the reference of our own order the provider confirmed.
 */
let upaymentsStatusResult = 'CAPTURED'
let upaymentsStatusOrderRef: string | null = null
let upaymentsStatusAmount = '100.000'
/**
 * Whether the provider says that nothing will change any more: the payment
 * link expired and no other attempt can be made on it.
 */
let upaymentsStatusTerminal = false
/**
 * Whether the provider answers that it does not know the reference it was
 * asked about.
 */
let upaymentsStatusNotFound = false
/** The attempts UPayments was asked about. */
let upaymentsStatusCalls: string[] = []

/**
 * The address of the checkout of UPayments, when the test answers with
 * another one.
 *
 * The address of the provider is trusted only when it is the address of
 * UPayments: a session that was read out of a host nobody controls is not a
 * session of ours.
 */
let upaymentsCheckoutLink: string | null = null

/** The charges Tap was asked about, and what it answers about each of them. */
let tapStatusCalls: string[] = []
let tapStatusAnswers: Record<string, unknown> = {}

const TAP_CHECKOUT_URL = 'https://pay.tap.company/charge/chg_1'

/**
 * The address of the checkout of UPayments, in the shape of its documented
 * answer: the session of the payment is in the address and nowhere else
 * (https://developers.upayments.com/reference/non-whitelabel).
 */
const UPAYMENTS_CHECKOUT_URL =
  'https://sandbox.upayments.com?session_id=SESSION-OF-THE-CHECKOUT'

const fakeCheckoutFetch: GatewayFetch = (async (url: string, options?: unknown) => {
  providerCalls.push(url)

  if (providerCallFails) {
    // The call never arrived: the provider could not be reached.
    throw new Error('socket hang up')
  }

  if (refuseCheckoutWith) {
    // The provider read the request and refused it, in its own words.
    return {
      ok: false,
      status: refuseCheckoutWith.status,
      json: async () => JSON.parse(refuseCheckoutWith?.body ?? '{}'),
      text: async () => refuseCheckoutWith?.body ?? '',
    } as never
  }

  if (url.includes('/charges/')) {
    // The status of a charge of Tap: the provider is asked by the id of the
    // charge, and the answer may name no order of ours at all.
    const chargeId = decodeURIComponent(url.slice(url.lastIndexOf('/') + 1))
    tapStatusCalls.push(chargeId)
    return {
      ok: true,
      status: 200,
      json: async () =>
        tapStatusAnswers[chargeId] ?? {
          id: chargeId,
          status: 'INITIATED',
          amount: '100.000',
          currency: 'KWD',
        },
      text: async () => '{}',
    } as never
  }

  if (url.includes('api.tap.company')) {
    lastTapBody = JSON.parse(String((options as { body?: string }).body ?? '{}')) as Record<
      string,
      unknown
    >
    return {
      ok: true,
      status: 200,
      json: async () => ({
        id: 'chg_1',
        transaction: { url: TAP_CHECKOUT_URL },
        currency: 'KWD',
      }),
      text: async () => '{}',
    } as never
  }

  if (url.includes('/get-payment-status')) {
    // The status of a transaction of UPayments: the provider is asked about
    // an attempt (the track id is the last part of the path) or about the
    // session of the payment (the session id is a query parameter).
    const askedBySession = url.includes('session_id=')
    const sessionId = askedBySession
      ? decodeURIComponent(url.slice(url.indexOf('session_id=') + 'session_id='.length))
      : null
    const trackId = askedBySession
      ? 'ATTEMPT-OF-THE-SESSION'
      : decodeURIComponent(url.slice(url.lastIndexOf('/') + 1))
    upaymentsStatusCalls.push(sessionId ?? trackId)

    if (upaymentsStatusNotFound) {
      // The provider does not know the reference it was asked about.
      return {
        ok: false,
        status: 404,
        json: async () => ({}),
        text: async () => '{}',
      } as never
    }

    return {
      ok: true,
      status: 200,
      json: async () => ({
        status: true,
        data: {
          transaction: {
            track_id: trackId,
            ...(sessionId ? { session_id: sessionId } : {}),
            merchant_requested_order_id: upaymentsStatusOrderRef,
            result: upaymentsStatusResult,
            total_price: upaymentsStatusAmount,
            currency_type: 'KWD',
            transaction_date: '2026-12-12 10:00:00',
            ...(upaymentsStatusTerminal ? { isTerminalStatus: true } : {}),
          },
        },
      }),
      text: async () => '{}',
    } as never
  }

  if (url.includes('upayments.com')) {
    // The documented answer of UPayments: the address of the checkout and the
    // session of the payment in it. The track id of an attempt is named only
    // once the customer chose a payment method, so the answer of the
    // checkout carries none.
    return {
      ok: true,
      status: 200,
      json: async () => ({
        status: true,
        message: 'Data received successfully',
        data: { link: upaymentsCheckoutLink ?? UPAYMENTS_CHECKOUT_URL },
      }),
      text: async () => '{}',
    } as never
  }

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
    {
      id: SALE_D,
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
  jest.clearAllMocks()
  invoiceStatus = 'Paid'
  checkoutCurrency = null
  failTheAddressWrite = false
  hangTheProvider = false
  saleClosedWhileTheProviderAnswers = null
  lastCheckoutSignal = null
  providerCalls = []
  refuseCheckoutWith = null
  providerCallFails = false
  lastTapBody = null
  upaymentsStatusResult = 'CAPTURED'
  upaymentsStatusOrderRef = null
  upaymentsStatusAmount = '100.000'
  upaymentsStatusTerminal = false
  upaymentsStatusNotFound = false
  upaymentsStatusCalls = []
  upaymentsCheckoutLink = null
  tapStatusCalls = []
  tapStatusAnswers = {}
  moneyTrail().length = 0
  lockKeyTrail().length = 0
  advisoryLockTrail().length = 0
  advisoryKeyTrail().length = 0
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

    // The link that is open is suspended: the money of the customer was
    // taken and is not settled, and the sale may not be charged a second
    // time. No money of the customer is applied.
    const links = await linksOf(SALE_A)
    expect(links.find((link) => link.id === open.id)?.status).toBe('cancelled')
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

describe('the fields of the customer a provider requires (QA-059)', () => {
  const CUSTOMER_A = 'c0000000-0000-4000-8000-000000000001'
  const CONN_TAP = '4e4e4e4e-4444-4444-8444-444444444444'
  const TAP_KEY = 'sk_test_fake_key_for_the_tests_only'

  beforeEach(async () => {
    await testDb.insert(schema.paymentConnections).values({
      id: CONN_TAP,
      tenantId: TENANT_A,
      provider: 'tap',
      mode: 'sandbox',
      baseCurrency: 'KWD',
      sandboxSecretEnc: encryptSecret(
        JSON.stringify({ apiKey: TAP_KEY, webhookSecret: TAP_KEY }),
        paymentConnectionAad({
          tenantId: TENANT_A,
          connectionId: CONN_TAP,
          provider: 'tap',
          mode: 'sandbox',
        }),
      ),
      sandboxSecretLast4: '9999',
    })

    // A customer of the company that carries no email.
    await testDb.insert(schema.customers).values({
      id: CUSTOMER_A,
      tenantId: TENANT_A,
      name: 'Walk-in Customer',
    })
    await testDb
      .update(schema.sales)
      .set({ customerId: CUSTOMER_A })
      .where(eq(schema.sales.id, SALE_A))
  })

  afterEach(async () => {
    await testDb
      .update(schema.sales)
      .set({ customerId: null })
      .where(eq(schema.sales.id, SALE_A))
    await testDb.delete(schema.customers).where(eq(schema.customers.id, CUSTOMER_A))
    await testDb
      .delete(schema.paymentConnections)
      .where(eq(schema.paymentConnections.id, CONN_TAP))
  })

  async function customerRow() {
    const [row] = await testDb
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, CUSTOMER_A))
    return row
  }

  it('refuses a Tap link for a customer without an email, and never asks the provider', async () => {
    const response = await createPaymentLink(linkRequest(SALE_A, { provider: 'tap' }), {
      params: Promise.resolve({ id: SALE_A }),
    })

    expect(response.status).toBe(422)
    const body = (await response.json()) as {
      code: string
      field: string
      provider: string
      message: { en: string; ar: string }
    }
    expect(body.code).toBe('CUSTOMER_FIELD_REQUIRED')
    expect(body.field).toBe('email')
    expect(body.provider).toBe('tap')
    expect(body.message).toEqual({
      en: "Add the customer's email to send a Tap payment link",
      ar: 'أضف البريد الإلكتروني للعميل لإرسال رابط دفع Tap',
    })

    // The provider was never asked, and no link was written.
    expect(providerCalls).toHaveLength(0)
    expect(await linksOf(SALE_A)).toHaveLength(0)
  })

  it('sends the email the cashier typed with the link, and leaves the customer alone', async () => {
    const response = await createPaymentLink(
      linkRequest(SALE_A, { provider: 'tap', customerEmail: 'typed@example.com' }),
      { params: Promise.resolve({ id: SALE_A }) },
    )

    expect(response.status).toBe(200)
    const body = (await response.json()) as { url: string; emailSaved: boolean }
    expect(body.url).toBe(TAP_CHECKOUT_URL)
    expect(body.emailSaved).toBe(false)

    // The provider was asked with the email of the request.
    expect((lastTapBody?.customer as { email?: string }).email).toBe('typed@example.com')

    // The customer was not touched: the box was not ticked.
    expect((await customerRow()).email).toBeNull()
  })

  it('saves the email on the customer only when the request asks for it', async () => {
    const response = await createPaymentLink(
      linkRequest(SALE_A, {
        provider: 'tap',
        customerEmail: 'saved@example.com',
        saveCustomerEmail: true,
      }),
      { params: Promise.resolve({ id: SALE_A }) },
    )

    expect(response.status).toBe(200)
    expect(((await response.json()) as { emailSaved: boolean }).emailSaved).toBe(true)
    expect((await customerRow()).email).toBe('saved@example.com')
  })

  it('refuses to save the email on the customer for a member who may not change a customer', async () => {
    // A member who may create a sale but not change a customer: the email of
    // a customer is shared by the whole company, so writing it is a change of
    // the customer and needs that permission.
    mockAuthWithCompany.mockResolvedValue({
      user: { ...buildSession(TENANT_A).user, role: 'pos_user', isOwner: false },
    })

    const response = await createPaymentLink(
      linkRequest(SALE_A, {
        provider: 'tap',
        customerEmail: 'saved@example.com',
        saveCustomerEmail: true,
      }),
      { params: Promise.resolve({ id: SALE_A }) },
    )

    expect(response.status).toBe(403)
    // The refusal comes before anything is written and before the provider is
    // asked: no link, and the customer is untouched.
    expect(providerCalls).toHaveLength(0)
    expect(await linksOf(SALE_A)).toHaveLength(0)
    expect((await customerRow()).email).toBeNull()
  })

  it('refuses to save the email on the customer for a member of one branch', async () => {
    // A customer is a company-wide record: a person of one branch does not
    // change the email of a customer the whole company shares.
    const scoped = buildSession(TENANT_A)
    const { setRequestScope } = jest.requireActual<typeof import('@/lib/branches/scope')>(
      '@/lib/branches/scope',
    )
    setRequestScope(scoped, { mode: 'scoped', branchIds: [BRANCH_A] })
    mockAuthWithCompany.mockResolvedValue(scoped)

    const response = await createPaymentLink(
      linkRequest(SALE_A, {
        provider: 'tap',
        customerEmail: 'saved@example.com',
        saveCustomerEmail: true,
      }),
      { params: Promise.resolve({ id: SALE_A }) },
    )

    expect(response.status).toBe(403)
    expect(providerCalls).toHaveLength(0)
    expect(await linksOf(SALE_A)).toHaveLength(0)
    expect((await customerRow()).email).toBeNull()
  })

  it('saves the email the way the screen of the customer normalises it', async () => {
    const response = await createPaymentLink(
      linkRequest(SALE_A, {
        provider: 'tap',
        customerEmail: '  Saved@Example.COM ',
        saveCustomerEmail: true,
      }),
      { params: Promise.resolve({ id: SALE_A }) },
    )

    expect(response.status).toBe(200)
    // The same schema the screen of the customer uses: the address is stored
    // lower-cased and trimmed.
    expect((await customerRow()).email).toBe('saved@example.com')
  })

  it('refuses a text that is not an email, before anything is written', async () => {
    const response = await createPaymentLink(
      linkRequest(SALE_A, { provider: 'tap', customerEmail: 'not an email' }),
      { params: Promise.resolve({ id: SALE_A }) },
    )

    expect(response.status).toBe(400)
    expect((await response.json()).code).toBe('INVALID_CUSTOMER_EMAIL')
    expect(providerCalls).toHaveLength(0)
    expect(await linksOf(SALE_A)).toHaveLength(0)
  })

  it('says that the provider rejected the request, and keeps its reason in the log only', async () => {
    refuseCheckoutWith = {
      status: 400,
      body: JSON.stringify({
        errors: [{ code: '1105', description: 'customer email is required' }],
      }),
    }

    const response = await createPaymentLink(
      linkRequest(SALE_A, { provider: 'tap', customerEmail: 'typed@example.com' }),
      { params: Promise.resolve({ id: SALE_A }) },
    )

    // A provider that answered was reached: this is not a network failure.
    expect(response.status).toBe(422)
    const raw = await response.text()
    expect(JSON.parse(raw).code).toBe('PROVIDER_REJECTED')
    expect(raw).not.toContain('1105')
    expect(raw).not.toContain('customer email is required')

    // The reason of the provider is in the log.
    const logged = (logError as jest.Mock).mock.calls.map((call) =>
      String((call[1] as Error | undefined)?.message ?? ''),
    )
    expect(logged.some((message) => message.includes('1105'))).toBe(true)

    const links = await linksOf(SALE_A)
    expect(links).toHaveLength(1)
    expect(links[0].status).toBe('cancelled')
  })

  it('still answers that the provider could not be reached when the call never arrived', async () => {
    providerCallFails = true

    const response = await createPaymentLink(
      linkRequest(SALE_A, { provider: 'tap', customerEmail: 'typed@example.com' }),
      { params: Promise.resolve({ id: SALE_A }) },
    )

    expect(response.status).toBe(502)
    expect((await response.json()).code).toBeUndefined()
  })

  it('asks UPayments for the same customer: its contract requires no field of the customer', async () => {
    // https://developers.upayments.com/reference/addcharge: the customer object
    // and every field of it are optional.
    const response = await createPaymentLink(linkRequest(SALE_A, { provider: 'upayments' }), {
      params: Promise.resolve({ id: SALE_A }),
    })

    expect(response.status).toBe(200)
    expect(((await response.json()) as { url: string }).url).toBe(UPAYMENTS_CHECKOUT_URL)
    expect(providerCalls.some((url) => url.includes('upayments.com'))).toBe(true)
  })

  it('tells the screen which fields each provider requires and whether the customer fills them', async () => {
    const response = await readPaymentLink(
      new NextRequest(`http://localhost/api/sales/${SALE_A}/payment-link`),
      { params: Promise.resolve({ id: SALE_A }) },
    )

    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      providers: Array<{ provider: string; requiredCustomerFields: string[] }>
      customer: { hasName: boolean; hasEmail: boolean }
    }
    expect(
      body.providers.find((entry) => entry.provider === 'tap')?.requiredCustomerFields,
    ).toEqual(['name', 'email'])
    expect(
      body.providers.find((entry) => entry.provider === 'upayments')?.requiredCustomerFields,
    ).toEqual([])
    expect(body.customer).toEqual({ hasName: true, hasEmail: false })
  })
})

describe('the check of a link of UPayments (QA-061)', () => {
  const UPAY_ORDER_REF = 'S-11111111-upayqa061a'

  /** A link of UPayments the row carries no reference of the attempt for. */
  async function insertUpaymentsLink() {
    const [row] = await testDb
      .insert(schema.gatewayTransactions)
      .values({
        provider: 'upayments',
        ownerScope: 'tenant',
        tenantId: TENANT_A,
        connectionId: tenantConnectionId(CONN_UPAY, 'sandbox'),
        saleId: SALE_A,
        createdBy: USER_A,
        orderRef: UPAY_ORDER_REF,
        providerRef: null,
        paymentUrl: UPAYMENTS_CHECKOUT_URL,
        amount: '100.000',
        currency: 'KWD',
        status: 'pending',
      })
      .returning()
    return row
  }

  /** The url the customer of the link came back with. */
  const returnUrl = '/pay/' + UPAY_ORDER_REF + '?track_id=SESSION123&result=CAPTURED'

  it('asks about the attempt of the return url and applies the captured payment once', async () => {
    const link = await insertUpaymentsLink()
    upaymentsStatusOrderRef = UPAY_ORDER_REF
    upaymentsStatusResult = 'CAPTURED'
    upaymentsStatusAmount = '100.000'

    const response = await checkPaymentLink(
      checkRequest(SALE_A, { linkId: link.id, returnParams: returnUrl }),
      { params: Promise.resolve({ id: SALE_A }) },
    )

    expect(response.status).toBe(200)
    expect((await response.json()).status).toBe('applied')

    // The provider was asked about the attempt the customer came back with,
    // and not by the reference of our own order, which it cannot look up.
    expect(upaymentsStatusCalls).toEqual(['SESSION123'])

    const payments = await testDb
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, SALE_A))
    expect(payments).toHaveLength(1)
    expect(payments[0].amount).toBe('100.000')

    const [after] = await linksOf(SALE_A)
    expect(after.status).toBe('success')
    expect(after.providerRef).toBe('SESSION123')
    expect(after.paymentId).toBe(payments[0].id)

    const entriesAfterFirst = await testDb.select().from(schema.glEntries)
    expect(entriesAfterFirst.length).toBeGreaterThan(0)

    // A second check of the same link is refused before the provider is
    // asked: no second payment of the sale, and no second entry in the
    // ledger.
    const second = await checkPaymentLink(
      checkRequest(SALE_A, { linkId: link.id, returnParams: returnUrl }),
      { params: Promise.resolve({ id: SALE_A }) },
    )

    expect(second.status).toBe(409)
    expect((await second.json()).code).toBe('LINK_ALREADY_PAID')

    expect(upaymentsStatusCalls).toEqual(['SESSION123'])
    expect(await testDb.select().from(schema.payments)).toHaveLength(1)
    expect(await testDb.select().from(schema.glEntries)).toHaveLength(entriesAfterFirst.length)
  })

  it('never asks the provider about the payment_id of the return url', async () => {
    // The status endpoint of UPayments takes a track id
    // (get-payment-status/<track_id>), and the notification of the provider
    // carries a track_id and a payment_id that are two different values
    // (__tests__/fixtures/upayments/webhook.json). A url that carries only
    // payment_id names no reference the provider can be asked with, so the
    // provider is not asked at all and the webhook finishes the work.
    const link = await insertUpaymentsLink()
    upaymentsStatusOrderRef = UPAY_ORDER_REF
    upaymentsStatusResult = 'CAPTURED'

    const response = await checkPaymentLink(
      checkRequest(SALE_A, {
        linkId: link.id,
        returnParams: '/pay/' + UPAY_ORDER_REF + '?payment_id=SESSION123&result=CAPTURED',
      }),
      { params: Promise.resolve({ id: SALE_A }) },
    )

    expect(response.status).toBe(200)
    expect((await response.json()).status).toBe('pending')
    expect(upaymentsStatusCalls).toEqual([])

    const [after] = await linksOf(SALE_A)
    expect(after.status).toBe('pending')
    expect(await testDb.select().from(schema.payments)).toHaveLength(0)
  })

  it('writes nothing when the attempt of the return url belongs to another order', async () => {
    const link = await insertUpaymentsLink()
    upaymentsStatusOrderRef = 'S-11111111-anotherorder'
    upaymentsStatusResult = 'CAPTURED'
    upaymentsStatusAmount = '100.000'

    const response = await checkPaymentLink(
      checkRequest(SALE_A, { linkId: link.id, returnParams: returnUrl }),
      { params: Promise.resolve({ id: SALE_A }) },
    )

    expect(response.status).toBe(200)
    expect((await response.json()).status).toBe('pending')

    // The answer of the provider is about another order: the row keeps its
    // state, and no money is applied.
    const [after] = await linksOf(SALE_A)
    expect(after.status).toBe('pending')
    expect(await testDb.select().from(schema.payments)).toHaveLength(0)
  })
})

describe('the hint of the return url (QA-058, HIGH 1)', () => {
  const CONN_TAP = '4c4c4c4c-4444-4444-8444-444444444444'
  const TAP_KEY = 'sk_test_fake_key_for_the_tests_only'
  const TAP_ORDER_REF = 'S-11111111-taphint001'

  beforeEach(async () => {
    await testDb.insert(schema.paymentConnections).values({
      id: CONN_TAP,
      tenantId: TENANT_A,
      provider: 'tap',
      mode: 'sandbox',
      baseCurrency: 'KWD',
      sandboxSecretEnc: encryptSecret(
        JSON.stringify({ apiKey: TAP_KEY, webhookSecret: TAP_KEY }),
        paymentConnectionAad({
          tenantId: TENANT_A,
          connectionId: CONN_TAP,
          provider: 'tap',
          mode: 'sandbox',
        }),
      ),
      sandboxSecretLast4: '9999',
    })
  })

  afterEach(async () => {
    await testDb.delete(schema.paymentConnections).where(eq(schema.paymentConnections.id, CONN_TAP))
  })

  it('never asks Tap about the reference of the return url, so no payment of another order is applied', async () => {
    // The charge of another order of the same company: the same amount and the
    // same currency, captured, and no order reference of ours in the answer.
    tapStatusAnswers['chg_other'] = {
      id: 'chg_other',
      status: 'CAPTURED',
      amount: '100.000',
      currency: 'KWD',
    }
    // The charge of this link is still being paid.
    tapStatusAnswers['chg_own'] = {
      id: 'chg_own',
      status: 'INITIATED',
      amount: '100.000',
      currency: 'KWD',
    }

    const [link] = await testDb
      .insert(schema.gatewayTransactions)
      .values({
        provider: 'tap',
        ownerScope: 'tenant',
        tenantId: TENANT_A,
        connectionId: tenantConnectionId(CONN_TAP, 'sandbox'),
        saleId: SALE_A,
        createdBy: USER_A,
        orderRef: TAP_ORDER_REF,
        providerRef: 'chg_own',
        paymentUrl: TAP_CHECKOUT_URL,
        amount: '100.000',
        currency: 'KWD',
        status: 'pending',
      })
      .returning()

    const response = await checkPaymentLink(
      checkRequest(SALE_A, {
        linkId: link.id,
        returnParams: '/pay/' + TAP_ORDER_REF + '?track_id=chg_other&result=CAPTURED',
      }),
      { params: Promise.resolve({ id: SALE_A }) },
    )

    expect(response.status).toBe(200)

    // Tap names the payment itself, so the provider is asked about the charge
    // of the row and never about the reference a visitor typed.
    expect(tapStatusCalls).toEqual(['chg_own'])

    // No money of another order is applied to this sale.
    expect(await testDb.select().from(schema.payments)).toHaveLength(0)
    const [after] = await linksOf(SALE_A)
    expect(after.status).toBe('pending')
    expect(after.paymentId).toBeNull()
  })
})

describe('the lock of the money of a sale (QA-058, HIGH 2)', () => {
  it('reads what is still due under the lock, and the settlement takes the same lock', async () => {
    const trail = moneyTrail()
    trail.length = 0

    const created = await createPaymentLink(linkRequest(SALE_A, { provider: 'myfatoorah' }), {
      params: Promise.resolve({ id: SALE_A }),
    })
    expect(created.status).toBe(200)

    // The lock of the sale is the first statement of the transaction, and what
    // is still due is read after it: a payment that is applied to an older
    // link of the sale can never land between the read and the insert.
    expect(trail.slice(0, 2)).toEqual(['lock:' + SALE_A, 'outstanding:' + SALE_A])

    // The settlement of a payment of the same sale takes the very same lock
    // before it locks the row of the link, so the two paths never interleave.
    trail.length = 0
    const [link] = await linksOf(SALE_A)
    const checked = await checkPaymentLink(checkRequest(SALE_A, { linkId: link.id }), {
      params: Promise.resolve({ id: SALE_A }),
    })
    expect(checked.status).toBe(200)
    expect((await checked.json()).status).toBe('applied')
    expect(trail[0]).toBe('lock:' + SALE_A)
    expect(trail[1]).toBe('outstanding:' + SALE_A)

    // The money of the old link is on the sale now: a second link would ask
    // the customer for money that was already taken.
    const second = await createPaymentLink(linkRequest(SALE_A, { provider: 'myfatoorah' }), {
      params: Promise.resolve({ id: SALE_A }),
    })
    expect(second.status).toBe(400)
    expect((await second.json()).code).toBe('SALE_NOT_PAYABLE')
  })
})

describe('a link whose money was taken and is not settled (QA-058, HIGH 3)', () => {
  /** A link the provider confirmed with another amount: a failure that carries the flag. */
  async function insertMismatchRow(orderRef: string) {
    const [row] = await testDb
      .insert(schema.gatewayTransactions)
      .values({
        provider: 'upayments',
        ownerScope: 'tenant',
        tenantId: TENANT_A,
        connectionId: tenantConnectionId(CONN_UPAY, 'sandbox'),
        saleId: SALE_A,
        createdBy: USER_A,
        orderRef,
        providerRef: 'SESSION123',
        paymentUrl: UPAYMENTS_CHECKOUT_URL,
        amount: '100.000',
        currency: 'KWD',
        status: 'failed',
        reviewRequired: true,
        reviewReason: 'Amount mismatch: expected 100.000, got 90.000',
        reviewFlaggedAt: new Date('2026-12-12T10:00:00Z'),
      })
      .returning()
    return row
  }

  it('refuses a new checkout for a payment the provider confirmed with another amount', async () => {
    await insertMismatchRow('S-11111111-mismatch01')

    const response = await createPaymentLink(linkRequest(SALE_A, { provider: 'upayments' }), {
      params: Promise.resolve({ id: SALE_A }),
    })

    // The money of the customer was taken and is waiting for a person: the
    // sale must not be charged a second time.
    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('PAYMENT_ALREADY_TAKEN')
    expect(providerCalls).toHaveLength(0)
    expect(await linksOf(SALE_A)).toHaveLength(1)
  })

  it('hides the address of the provider for a row whose money was taken and is not settled', async () => {
    const row = await insertMismatchRow('S-11111111-mismatch02')

    const response = await readPaymentLink(
      new NextRequest(`http://localhost/api/sales/${SALE_A}/payment-link`),
      { params: Promise.resolve({ id: SALE_A }) },
    )

    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      link: { id: string; url: string | null } | null
      review: Array<{ id: string }>
    }
    expect(body.link?.id).toBe(row.id)
    expect(body.link?.url).toBeNull()
    expect(body.review.map((entry) => entry.id)).toContain(row.id)
  })

  it('still allows a new checkout for a link that failed without taking money', async () => {
    await testDb.insert(schema.gatewayTransactions).values({
      provider: 'upayments',
      ownerScope: 'tenant',
      tenantId: TENANT_A,
      connectionId: tenantConnectionId(CONN_UPAY, 'sandbox'),
      saleId: SALE_A,
      createdBy: USER_A,
      orderRef: 'S-11111111-nomoney000',
      providerRef: 'SESSION123',
      paymentUrl: UPAYMENTS_CHECKOUT_URL,
      amount: '100.000',
      currency: 'KWD',
      status: 'failed',
    })

    const response = await createPaymentLink(linkRequest(SALE_A, { provider: 'upayments' }), {
      params: Promise.resolve({ id: SALE_A }),
    })

    // A failed attempt that took nothing is not money waiting for a person.
    expect(response.status).toBe(200)
  })
})

describe('a link that was already paid is never charged again (QA-061)', () => {
  const CONN_TAP = '4b4b4b4b-4444-4444-8444-444444444444'
  const TAP_KEY = 'sk_test_fake_key_for_the_tests_only'
  const PAID_ORDER_REF = 'S-11111111-paidpaidpa'
  const TAKEN_ORDER_REF = 'S-11111111-takentakent'

  beforeEach(async () => {
    await testDb.insert(schema.paymentConnections).values({
      id: CONN_TAP,
      tenantId: TENANT_A,
      provider: 'tap',
      mode: 'sandbox',
      baseCurrency: 'KWD',
      sandboxSecretEnc: encryptSecret(
        JSON.stringify({ apiKey: TAP_KEY, webhookSecret: TAP_KEY }),
        paymentConnectionAad({
          tenantId: TENANT_A,
          connectionId: CONN_TAP,
          provider: 'tap',
          mode: 'sandbox',
        }),
      ),
      sandboxSecretLast4: '9999',
    })
  })

  afterEach(async () => {
    await testDb
      .delete(schema.paymentConnections)
      .where(eq(schema.paymentConnections.id, CONN_TAP))
  })

  it.each(['tap', 'upayments'] as const)(
    'refuses a new %s checkout for a sale whose link was already paid, and never asks the provider',
    async (provider) => {
      // The link of the sale was paid and its money was applied: the sale is
      // paid in full, and the address of the provider is still on the row.
      await testDb
        .update(schema.sales)
        .set({ paidAmount: '100.000', status: 'completed' })
        .where(eq(schema.sales.id, SALE_A))

      await testDb.insert(schema.gatewayTransactions).values({
        provider: 'upayments',
        ownerScope: 'tenant',
        tenantId: TENANT_A,
        connectionId: tenantConnectionId(CONN_UPAY, 'sandbox'),
        saleId: SALE_A,
        createdBy: USER_A,
        orderRef: PAID_ORDER_REF,
        providerRef: 'SESSION123',
        paymentUrl: UPAYMENTS_CHECKOUT_URL,
        amount: '100.000',
        currency: 'KWD',
        status: 'success',
      })

      const response = await createPaymentLink(linkRequest(SALE_A, { provider }), {
        params: Promise.resolve({ id: SALE_A }),
      })

      expect(response.status).toBe(400)
      expect((await response.json()).code).toBe('SALE_NOT_PAYABLE')

      // The provider was never asked: a link that was paid can never be
      // charged a second time.
      expect(providerCalls).toHaveLength(0)
      expect(await linksOf(SALE_A)).toHaveLength(1)
    },
  )

  it.each(['tap', 'upayments'] as const)(
    'refuses a new %s checkout while the money of a link of the sale is not settled, and never asks the provider',
    async (provider) => {
      // The customer paid a link of this sale and the money is waiting for a
      // person: asking the customer for the money of the sale again would
      // charge the same sale twice.
      await testDb.insert(schema.gatewayTransactions).values({
        provider: 'upayments',
        ownerScope: 'tenant',
        tenantId: TENANT_A,
        connectionId: tenantConnectionId(CONN_UPAY, 'sandbox'),
        saleId: SALE_A,
        createdBy: USER_A,
        orderRef: TAKEN_ORDER_REF,
        providerRef: 'SESSION123',
        paymentUrl: UPAYMENTS_CHECKOUT_URL,
        amount: '100.000',
        currency: 'KWD',
        status: 'needs_review',
        reviewRequired: true,
        reviewReason: 'The payment is more than what was due on the sale',
        reviewFlaggedAt: new Date('2026-12-12T10:00:00Z'),
      })

      const response = await createPaymentLink(linkRequest(SALE_A, { provider }), {
        params: Promise.resolve({ id: SALE_A }),
      })

      expect(response.status).toBe(409)
      expect((await response.json()).code).toBe('PAYMENT_ALREADY_TAKEN')

      // Nothing was written and the provider was never asked.
      expect(providerCalls).toHaveLength(0)
      expect(await linksOf(SALE_A)).toHaveLength(1)
    },
  )

  it('refuses to check a link that was already paid, and never asks the provider', async () => {
    const [link] = await testDb
      .insert(schema.gatewayTransactions)
      .values({
        provider: 'upayments',
        ownerScope: 'tenant',
        tenantId: TENANT_A,
        connectionId: tenantConnectionId(CONN_UPAY, 'sandbox'),
        saleId: SALE_A,
        createdBy: USER_A,
        orderRef: PAID_ORDER_REF,
        providerRef: 'SESSION123',
        paymentUrl: UPAYMENTS_CHECKOUT_URL,
        amount: '100.000',
        currency: 'KWD',
        status: 'success',
      })
      .returning()

    const response = await checkPaymentLink(checkRequest(SALE_A, { linkId: link.id }), {
      params: Promise.resolve({ id: SALE_A }),
    })

    expect(response.status).toBe(409)
    const body = (await response.json()) as { code: string; status: string }
    expect(body.code).toBe('LINK_ALREADY_PAID')
    expect(body.status).toBe('success')

    // The provider was never asked, and the reservation of the next ask was
    // not spent.
    expect(providerCalls).toHaveLength(0)
    expect(upaymentsStatusCalls).toHaveLength(0)
    const [after] = await linksOf(SALE_A)
    expect(after.lastCheckedAt).toBeNull()
  })

  it('never hands out the address of a link that was already paid', async () => {
    await testDb.insert(schema.gatewayTransactions).values({
      provider: 'upayments',
      ownerScope: 'tenant',
      tenantId: TENANT_A,
      connectionId: tenantConnectionId(CONN_UPAY, 'sandbox'),
      saleId: SALE_A,
      createdBy: USER_A,
      orderRef: PAID_ORDER_REF,
      providerRef: 'SESSION123',
      paymentUrl: UPAYMENTS_CHECKOUT_URL,
      amount: '100.000',
      currency: 'KWD',
      status: 'success',
    })

    const response = await readPaymentLink(
      new NextRequest(`http://localhost/api/sales/${SALE_A}/payment-link`),
      { params: Promise.resolve({ id: SALE_A }) },
    )

    expect(response.status).toBe(200)
    const body = (await response.json()) as { link: { status: string; url: string | null } }
    expect(body.link.status).toBe('success')
    expect(body.link.url).toBeNull()
  })
})



describe('the lock of the money of a sale, whatever the case of its id (review round 2, HIGH 1)', () => {
  it('takes the very same lock for the same sale, whatever the case of its id', async () => {
    // The id of the sale comes from the request of the member of the company
    // when a link is created, and from the row when a payment of the sale is
    // settled. PostgreSQL writes a uuid in lower case and matches it without
    // the case, so the two ids name the same sale: the lock has to be the
    // same too, or the two paths never meet and the money of the customer
    // may be taken twice.
    const upper = SALE_D.toUpperCase()
    const keys = lockKeyTrail()
    keys.length = 0

    const created = await createPaymentLink(linkRequest(upper, { provider: 'myfatoorah' }), {
      params: Promise.resolve({ id: upper }),
    })
    expect(created.status).toBe(200)

    // The settlement takes the id of the sale from the row, and the row
    // carries it the way PostgreSQL wrote it: in lower case.
    const [link] = await linksOf(SALE_D)
    const checked = await checkPaymentLink(checkRequest(SALE_D, { linkId: link.id }), {
      params: Promise.resolve({ id: SALE_D }),
    })
    expect(checked.status).toBe(200)

    // Both paths took one lock, and it is the same one.
    expect(keys.length).toBeGreaterThanOrEqual(2)
    expect(new Set(keys).size).toBe(1)
  })

  it('really holds the lock of the sale while it reads what is still due', async () => {
    // The trail says what the paths did; the database says what was locked.
    // The advisory lock of the sale is held by the transaction while the
    // money that is still due is read, so a payment that is applied to an
    // older link of the sale cannot land between that read and the insert.
    advisoryLockTrail().length = 0

    const created = await createPaymentLink(linkRequest(SALE_D, { provider: 'myfatoorah' }), {
      params: Promise.resolve({ id: SALE_D }),
    })
    expect(created.status).toBe(200)

    expect(advisoryLockTrail().length).toBeGreaterThan(0)
    for (const count of advisoryLockTrail()) {
      expect(count).toBeGreaterThan(0)
    }
  })
})

describe('a failed attempt of UPayments (review round 2, HIGH 2)', () => {
  const UPAY_ORDER_REF = 'S-11111111-upayattempt1'

  /** A link of UPayments that carries the session of the payment. */
  async function insertUpaymentsLink(sessionId: string | null) {
    const [row] = await testDb
      .insert(schema.gatewayTransactions)
      .values({
        provider: 'upayments',
        ownerScope: 'tenant',
        tenantId: TENANT_A,
        connectionId: tenantConnectionId(CONN_UPAY, 'sandbox'),
        saleId: SALE_A,
        createdBy: USER_A,
        orderRef: UPAY_ORDER_REF,
        providerRef: null,
        providerSessionId: sessionId,
        paymentUrl: UPAYMENTS_CHECKOUT_URL,
        amount: '100.000',
        currency: 'KWD',
        status: 'pending',
      })
      .returning()
    return row
  }

  it('keeps the link open when one attempt failed, so the customer may pay it again', async () => {
    const link = await insertUpaymentsLink('SESSION-1')
    upaymentsStatusOrderRef = link.orderRef
    upaymentsStatusResult = 'NOT CAPTURED'
    upaymentsStatusAmount = '100.000'

    const response = await checkPaymentLink(checkRequest(SALE_A, { linkId: link.id }), {
      params: Promise.resolve({ id: SALE_A }),
    })

    expect(response.status).toBe(200)

    // The link is still open and still payable: the customer may pay it with
    // another attempt.
    const [after] = await linksOf(SALE_A)
    expect(after.status).toBe('pending')
    expect(after.paymentUrl).toBe(UPAYMENTS_CHECKOUT_URL)

    // And no second checkout may be started for the sale: the first link may
    // still be paid, and two payable links would take the money twice.
    const second = await createPaymentLink(linkRequest(SALE_A, { provider: 'upayments' }), {
      params: Promise.resolve({ id: SALE_A }),
    })
    expect(second.status).toBe(409)
    expect((await second.json()).code).toBe('PAYMENT_IN_PROGRESS')
  })

  it('closes the link when the provider says that no further attempt can be made', async () => {
    const link = await insertUpaymentsLink('SESSION-2')
    upaymentsStatusOrderRef = link.orderRef
    upaymentsStatusResult = 'NOT CAPTURED'
    upaymentsStatusAmount = '100.000'
    upaymentsStatusTerminal = true

    const response = await checkPaymentLink(checkRequest(SALE_A, { linkId: link.id }), {
      params: Promise.resolve({ id: SALE_A }),
    })

    expect(response.status).toBe(200)

    // The session of the payment is over: the link is closed, and the money
    // of the customer was never taken.
    const [after] = await linksOf(SALE_A)
    expect(after.status).toBe('cancelled')
    expect(await testDb.select().from(schema.payments)).toHaveLength(0)
  })
})

describe('the session of the payment of UPayments (review round 2, MEDIUM 1)', () => {
  const UPAY_ORDER_REF = 'S-11111111-upaysession'

  it('asks the provider about the session of the payment when the row names no attempt', async () => {
    // The customer paid and the webhook never arrived: the row carries no
    // attempt, and the session of the payment is the only reference the
    // provider can be asked with.
    const [link] = await testDb
      .insert(schema.gatewayTransactions)
      .values({
        provider: 'upayments',
        ownerScope: 'tenant',
        tenantId: TENANT_A,
        connectionId: tenantConnectionId(CONN_UPAY, 'sandbox'),
        saleId: SALE_A,
        createdBy: USER_A,
        orderRef: UPAY_ORDER_REF,
        providerRef: null,
        providerSessionId: 'SESSION-9',
        paymentUrl: UPAYMENTS_CHECKOUT_URL,
        amount: '100.000',
        currency: 'KWD',
        status: 'pending',
      })
      .returning()

    upaymentsStatusOrderRef = link.orderRef
    upaymentsStatusResult = 'CAPTURED'
    upaymentsStatusAmount = '100.000'

    const response = await checkPaymentLink(checkRequest(SALE_A, { linkId: link.id }), {
      params: Promise.resolve({ id: SALE_A }),
    })

    expect(response.status).toBe(200)
    expect((await response.json()).status).toBe('applied')

    // The provider was asked about the session, and the answer was about our
    // own order.
    expect(upaymentsStatusCalls).toEqual(['SESSION-9'])

    const payments = await testDb
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, SALE_A))
    expect(payments).toHaveLength(1)
    expect(payments[0].amount).toBe('100.000')
  })

  it('writes nothing when the answer of the session is about another order', async () => {
    const [link] = await testDb
      .insert(schema.gatewayTransactions)
      .values({
        provider: 'upayments',
        ownerScope: 'tenant',
        tenantId: TENANT_A,
        connectionId: tenantConnectionId(CONN_UPAY, 'sandbox'),
        saleId: SALE_A,
        createdBy: USER_A,
        orderRef: UPAY_ORDER_REF,
        providerRef: null,
        providerSessionId: 'SESSION-10',
        paymentUrl: UPAYMENTS_CHECKOUT_URL,
        amount: '100.000',
        currency: 'KWD',
        status: 'pending',
      })
      .returning()

    upaymentsStatusOrderRef = 'S-11111111-anotherorder'
    upaymentsStatusResult = 'CAPTURED'
    upaymentsStatusAmount = '100.000'

    const response = await checkPaymentLink(checkRequest(SALE_A, { linkId: link.id }), {
      params: Promise.resolve({ id: SALE_A }),
    })

    expect(response.status).toBe(200)
    expect((await response.json()).status).toBe('pending')
    expect(await testDb.select().from(schema.payments)).toHaveLength(0)
  })
})

describe('the money of a sale that is not settled (review round 2, HIGH 3)', () => {
  it('hides the address of the provider when an older link of the sale carries money that is not settled', async () => {
    // The customer paid an older link of the sale, and a person has not
    // settled the money yet: the newest link may not be handed out, or the
    // sale would be charged a second time.
    const inserted = await testDb.insert(schema.gatewayTransactions).values([
      {
        provider: 'upayments',
        ownerScope: 'tenant',
        tenantId: TENANT_A,
        connectionId: tenantConnectionId(CONN_UPAY, 'sandbox'),
        saleId: SALE_A,
        createdBy: USER_A,
        orderRef: 'S-11111111-oldmoney00',
        providerRef: 'SESSION-OLD',
        paymentUrl: UPAYMENTS_CHECKOUT_URL,
        amount: '100.000',
        currency: 'KWD',
        status: 'needs_review',
        reviewRequired: true,
        reviewReason: 'The customer paid a link that was closed',
        reviewFlaggedAt: new Date('2026-12-12T10:00:00Z'),
        createdAt: new Date('2026-12-12T09:00:00Z'),
      },
      {
        provider: 'upayments',
        ownerScope: 'tenant',
        tenantId: TENANT_A,
        connectionId: tenantConnectionId(CONN_UPAY, 'sandbox'),
        saleId: SALE_A,
        createdBy: USER_A,
        orderRef: 'S-11111111-newmoney00',
        providerRef: 'SESSION-NEW',
        paymentUrl: UPAYMENTS_CHECKOUT_URL,
        amount: '100.000',
        currency: 'KWD',
        status: 'pending',
        createdAt: new Date('2026-12-12T11:00:00Z'),
      },
    ]).returning()

    const response = await readPaymentLink(
      new NextRequest(`http://localhost/api/sales/${SALE_A}/payment-link`),
      { params: Promise.resolve({ id: SALE_A }) },
    )

    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      link: { id: string; url: string | null } | null
      review: Array<{ id: string }>
    }
    // The newest row of the sale is the one the screen shows, and it
    // carries no address: the money of the older row is not settled.
    expect(body.link?.id).toBe(inserted[1]?.id)
    expect(body.link?.url).toBeNull()
    expect(body.review).toHaveLength(1)
  })
})

describe('a refund of a link of a company (review round 2, HIGH 1)', () => {
  const UPAY_ORDER_REF = 'S-11111111-upayrefund1'

  it('flags the row under the lock of the sale, so no link may be issued beside it', async () => {
    // The flag of a row says whether its sale may be charged again, and the
    // path that issues a link reads the very same flag under the lock of the
    // sale. A flag that was written without the lock could land after a link
    // was already issued for money that is not settled.
    const [link] = await testDb
      .insert(schema.gatewayTransactions)
      .values({
        provider: 'upayments',
        ownerScope: 'tenant',
        tenantId: TENANT_A,
        connectionId: tenantConnectionId(CONN_UPAY, 'sandbox'),
        saleId: SALE_A,
        createdBy: USER_A,
        orderRef: UPAY_ORDER_REF,
        providerRef: null,
        providerSessionId: 'SESSION-REFUND',
        paymentUrl: UPAYMENTS_CHECKOUT_URL,
        amount: '100.000',
        currency: 'KWD',
        status: 'pending',
      })
      .returning()

    upaymentsStatusOrderRef = link.orderRef
    upaymentsStatusResult = 'REFUND'
    upaymentsStatusAmount = '100.000'

    const trail = moneyTrail()
    trail.length = 0

    const response = await checkPaymentLink(checkRequest(SALE_A, { linkId: link.id }), {
      params: Promise.resolve({ id: SALE_A }),
    })
    expect(response.status).toBe(200)

    // The flag was written under the lock of the sale.
    expect(trail).toContain('lock:' + SALE_A)

    const [after] = await linksOf(SALE_A)
    expect(after.reviewRequired).toBe(true)

    // And the sale may not be charged again while the money is not settled.
    const second = await createPaymentLink(linkRequest(SALE_A, { provider: 'upayments' }), {
      params: Promise.resolve({ id: SALE_A }),
    })
    expect(second.status).toBe(409)
    expect((await second.json()).code).toBe('PAYMENT_ALREADY_TAKEN')
  })
})

describe('the email of the customer and the codes of the failures (review round 2, MEDIUM 2 and 3)', () => {
  const CUSTOMER_D = 'c0000000-0000-4000-8000-00000000000d'
  const CUSTOMER_OTHER = 'c0000000-0000-4000-8000-00000000000e'
  const CONN_TAP = '4f4f4f4f-4444-4444-8444-444444444444'
  const TAP_KEY = 'sk_test_fake_key_for_the_tests_only'

  beforeEach(async () => {
    await testDb.insert(schema.paymentConnections).values({
      id: CONN_TAP,
      tenantId: TENANT_A,
      provider: 'tap',
      mode: 'sandbox',
      baseCurrency: 'KWD',
      sandboxSecretEnc: encryptSecret(
        JSON.stringify({ apiKey: TAP_KEY, webhookSecret: TAP_KEY }),
        paymentConnectionAad({
          tenantId: TENANT_A,
          connectionId: CONN_TAP,
          provider: 'tap',
          mode: 'sandbox',
        }),
      ),
      sandboxSecretLast4: '9999',
    })

    await testDb.insert(schema.customers).values({
      id: CUSTOMER_D,
      tenantId: TENANT_A,
      name: 'Customer D',
    })
    await testDb
      .update(schema.sales)
      .set({ customerId: CUSTOMER_D })
      .where(eq(schema.sales.id, SALE_D))
  })

  afterEach(async () => {
    await testDb
      .update(schema.sales)
      .set({ customerId: null })
      .where(eq(schema.sales.id, SALE_D))
    await testDb
      .delete(schema.customers)
      .where(eq(schema.customers.id, CUSTOMER_D))
    await testDb
      .delete(schema.paymentConnections)
      .where(eq(schema.paymentConnections.id, CONN_TAP))
  })

  it('answers with a stable code when the address belongs to another customer of the company', async () => {
    await testDb.insert(schema.customers).values({
      id: CUSTOMER_OTHER,
      tenantId: TENANT_A,
      name: 'Another Customer',
      email: 'taken@example.com',
    })

    const response = await createPaymentLink(
      linkRequest(SALE_D, {
        provider: 'tap',
        customerEmail: 'taken@example.com',
        saveCustomerEmail: true,
      }),
      { params: Promise.resolve({ id: SALE_D }) },
    )

    // The link is a link: the customer may pay it.
    expect(response.status).toBe(200)
    const body = (await response.json()) as { emailSaved: boolean; emailSaveCode?: string }
    expect(body.emailSaved).toBe(false)
    expect(body.emailSaveCode).toBe('EMAIL_ALREADY_IN_USE')

    // The address of the customer never reaches the log: the log of an error
    // may be read by the analysis of the product, and the error of the
    // database carries the address in its message and in its stack.
    const logged = (logError as jest.Mock).mock.calls.map((call) =>
      String((call[1] as Error | undefined)?.message ?? ''),
    )
    expect(logged.some((message) => message.includes('taken@example.com'))).toBe(false)
    expect(logged.some((message) => message.includes('could not be saved'))).toBe(true)

    await testDb
      .delete(schema.customers)
      .where(eq(schema.customers.id, CUSTOMER_OTHER))
  })

  it('answers that the provider could not be reached when Tap says the key and the environment do not match', async () => {
    // Tap answers 400 with the code 1101 when the secret key and the
    // environment of the account do not match: that is a fault of the
    // connection of the company, and not a request the member of the
    // company can correct.
    refuseCheckoutWith = {
      status: 400,
      body: JSON.stringify({ errors: [{ code: '1101' }] }),
    }

    const response = await createPaymentLink(
      linkRequest(SALE_D, { provider: 'tap', customerEmail: 'typed@example.com' }),
      { params: Promise.resolve({ id: SALE_D }) },
    )

    expect(response.status).toBe(502)
  })

  it('answers 404 when the provider does not know the payment it was asked about', async () => {
    const [link] = await testDb
      .insert(schema.gatewayTransactions)
      .values({
        provider: 'upayments',
        ownerScope: 'tenant',
        tenantId: TENANT_A,
        connectionId: tenantConnectionId(CONN_UPAY, 'sandbox'),
        saleId: SALE_D,
        createdBy: USER_A,
        orderRef: 'S-11111111-unknownref',
        providerRef: 'SESSION-UNKNOWN',
        paymentUrl: UPAYMENTS_CHECKOUT_URL,
        amount: '100.000',
        currency: 'KWD',
        status: 'pending',
      })
      .returning()

    upaymentsStatusNotFound = true

    const response = await checkPaymentLink(checkRequest(SALE_D, { linkId: link.id }), {
      params: Promise.resolve({ id: SALE_D }),
    })

    expect(response.status).toBe(404)
    expect((await response.json()).code).toBe('PAYMENT_NOT_FOUND')
  })
})

describe('the session of the payment of UPayments, from the checkout to the check (review round 3, HIGH 1)', () => {
  it('takes the session out of the address of the checkout, and settles the payment without a webhook', async () => {
    // The documented answer of UPayments puts the session of the payment in
    // the address of the checkout and nowhere else. The row of the link has
    // to carry it, or the payment cannot be asked about before the customer
    // chose a payment method.
    const created = await createPaymentLink(linkRequest(SALE_A, { provider: 'upayments' }), {
      params: Promise.resolve({ id: SALE_A }),
    })
    expect(created.status).toBe(200)

    const [link] = await linksOf(SALE_A)
    expect(link.paymentUrl).toBe(UPAYMENTS_CHECKOUT_URL)
    expect(link.providerSessionId).toBe('SESSION-OF-THE-CHECKOUT')
    // The track id of an attempt is named only once the customer chose a
    // payment method: the row of the link carries none.
    expect(link.providerRef).toBeNull()

    // The customer paid and the webhook never arrived: the session is the
    // only reference the provider can be asked with.
    upaymentsStatusOrderRef = link.orderRef
    upaymentsStatusResult = 'CAPTURED'
    upaymentsStatusAmount = '100.000'

    const checked = await checkPaymentLink(checkRequest(SALE_A, { linkId: link.id }), {
      params: Promise.resolve({ id: SALE_A }),
    })
    expect(checked.status).toBe(200)
    expect((await checked.json()).status).toBe('applied')

    // The provider was asked about the session of the payment, and about
    // nothing else.
    expect(upaymentsStatusCalls).toEqual(['SESSION-OF-THE-CHECKOUT'])

    const payments = await testDb
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, SALE_A))
    expect(payments).toHaveLength(1)
    expect(payments[0].amount).toBe('100.000')
  })

  it('keeps no session when the address of the checkout names another host', async () => {
    // The address of the provider is trusted only when it is the address of
    // UPayments: a session that was read out of a host nobody controls is
    // not a session of ours, and it is never written on the row.
    upaymentsCheckoutLink = 'https://pay.example.com/checkout?session_id=SESSION-FORGED'

    const created = await createPaymentLink(linkRequest(SALE_A, { provider: 'upayments' }), {
      params: Promise.resolve({ id: SALE_A }),
    })
    expect(created.status).toBe(200)

    const [link] = await linksOf(SALE_A)
    expect(link.providerSessionId).toBeNull()
  })
})

describe('a capture that arrives late on a closed link (review round 3, HIGH 2)', () => {
  it('keeps the evidence on the link that was paid, and suspends the replacement', async () => {
    // The link A was closed and the link B replaced it. The provider then
    // confirmed a capture of A with another amount: the money of the
    // customer was taken, and the evidence of it belongs to A.
    const inserted = await testDb
      .insert(schema.gatewayTransactions)
      .values([
        {
          provider: 'upayments',
          ownerScope: 'tenant',
          tenantId: TENANT_A,
          connectionId: tenantConnectionId(CONN_UPAY, 'sandbox'),
          saleId: SALE_A,
          createdBy: USER_A,
          orderRef: 'S-11111111-latecapture',
          providerRef: 'TRACK-A',
          providerSessionId: 'SESSION-A',
          paymentUrl: UPAYMENTS_CHECKOUT_URL,
          amount: '100.000',
          currency: 'KWD',
          status: 'cancelled',
          createdAt: new Date('2026-12-12T09:00:00Z'),
        },
        {
          provider: 'upayments',
          ownerScope: 'tenant',
          tenantId: TENANT_A,
          connectionId: tenantConnectionId(CONN_UPAY, 'sandbox'),
          saleId: SALE_A,
          createdBy: USER_A,
          orderRef: 'S-11111111-replacement',
          providerRef: 'TRACK-B',
          providerSessionId: 'SESSION-B',
          paymentUrl: UPAYMENTS_CHECKOUT_URL,
          amount: '100.000',
          currency: 'KWD',
          status: 'pending',
          createdAt: new Date('2026-12-12T11:00:00Z'),
        },
      ])
      .returning()
    const closed = inserted.find((row) => row.status === 'cancelled')
    const open = inserted.find((row) => row.status === 'pending')
    if (!closed || !open) throw new Error('the two links of the sale were not written')

    upaymentsStatusOrderRef = closed.orderRef
    upaymentsStatusResult = 'CAPTURED'
    upaymentsStatusAmount = '90.000'

    const checked = await checkPaymentLink(checkRequest(SALE_A, { linkId: closed.id }), {
      params: Promise.resolve({ id: SALE_A }),
    })
    expect(checked.status).toBe(200)

    const rows = await linksOf(SALE_A)
    const afterClosed = rows.find((row) => row.id === closed.id)
    const afterOpen = rows.find((row) => row.id === open.id)

    // The evidence of the money that was taken is on the link that was paid,
    // and the link stays closed: it was a closed link.
    expect(afterClosed?.reviewRequired).toBe(true)
    expect(afterClosed?.reviewReason).toContain('Amount mismatch')
    expect(afterClosed?.status).toBe('cancelled')

    // The replacement is suspended in the same transaction: the sale may not
    // be charged a second time while the money of the customer waits for a
    // person.
    expect(afterOpen?.status).toBe('cancelled')

    // The screen hands out no address of the provider, and the link that
    // waits for a person is named.
    const read = await readPaymentLink(
      new NextRequest(`http://localhost/api/sales/${SALE_A}/payment-link`),
      { params: Promise.resolve({ id: SALE_A }) },
    )
    expect(read.status).toBe(200)
    const body = (await read.json()) as {
      link: { id: string; url: string | null } | null
      review: Array<{ id: string }>
    }
    expect(body.link?.id).toBe(open.id)
    expect(body.link?.url).toBeNull()
    expect(body.review.map((entry) => entry.id)).toContain(closed.id)

    // And the sale is not charged again: the provider is never asked for a
    // checkout, because the money of the customer is waiting for a person.
    const callsBefore = providerCalls.length
    const second = await createPaymentLink(linkRequest(SALE_A, { provider: 'upayments' }), {
      params: Promise.resolve({ id: SALE_A }),
    })
    expect(second.status).toBe(409)
    expect((await second.json()).code).toBe('PAYMENT_ALREADY_TAKEN')
    expect(providerCalls).toHaveLength(callsBefore)
  })
})

describe('an attempt of UPayments that failed with another amount (review round 3, HIGH 3)', () => {
  it('keeps the link open, because a failed attempt is never a capture', async () => {
    const [link] = await testDb
      .insert(schema.gatewayTransactions)
      .values({
        provider: 'upayments',
        ownerScope: 'tenant',
        tenantId: TENANT_A,
        connectionId: tenantConnectionId(CONN_UPAY, 'sandbox'),
        saleId: SALE_A,
        createdBy: USER_A,
        orderRef: 'S-11111111-failedamount',
        providerRef: null,
        providerSessionId: 'SESSION-FAILED',
        paymentUrl: UPAYMENTS_CHECKOUT_URL,
        amount: '100.000',
        currency: 'KWD',
        status: 'pending',
      })
      .returning()

    upaymentsStatusOrderRef = link.orderRef
    upaymentsStatusResult = 'NOT CAPTURED'
    // The attempt named another amount than the link: a difference of that
    // kind is not a difference of money, the attempt simply failed.
    upaymentsStatusAmount = '90.000'

    const checked = await checkPaymentLink(checkRequest(SALE_A, { linkId: link.id }), {
      params: Promise.resolve({ id: SALE_A }),
    })
    expect(checked.status).toBe(200)
    expect((await checked.json()).status).toBe('pending')

    // The link is still open and still payable: the customer may pay it with
    // another attempt, and the link was never freed.
    const [after] = await linksOf(SALE_A)
    expect(after.status).toBe('pending')
    expect(after.reviewRequired).toBe(false)
    expect(after.paymentUrl).toBe(UPAYMENTS_CHECKOUT_URL)

    // And no second checkout is started for the sale.
    const second = await createPaymentLink(linkRequest(SALE_A, { provider: 'upayments' }), {
      params: Promise.resolve({ id: SALE_A }),
    })
    expect(second.status).toBe(409)
    expect((await second.json()).code).toBe('PAYMENT_IN_PROGRESS')
  })
})

describe('a link that is older than a day (review round 3, HIGH 3)', () => {
  /** A link of UPayments that is older than a day, and still open. */
  async function insertOldLink(sessionId: string) {
    const [row] = await testDb
      .insert(schema.gatewayTransactions)
      .values({
        provider: 'upayments',
        ownerScope: 'tenant',
        tenantId: TENANT_A,
        connectionId: tenantConnectionId(CONN_UPAY, 'sandbox'),
        saleId: SALE_A,
        createdBy: USER_A,
        orderRef: 'S-11111111-oldlink001',
        providerRef: 'TRACK-OLD',
        providerSessionId: sessionId,
        paymentUrl: UPAYMENTS_CHECKOUT_URL,
        amount: '100.000',
        currency: 'KWD',
        status: 'pending',
        createdAt: new Date('2026-01-05T09:00:00Z'),
      })
      .returning()
    return row
  }

  it('issues a replacement only when the provider confirms that the session is over', async () => {
    const old = await insertOldLink('SESSION-OLD-EXPIRED')
    upaymentsStatusOrderRef = old.orderRef
    upaymentsStatusResult = 'NOT CAPTURED'
    upaymentsStatusAmount = '100.000'
    upaymentsStatusTerminal = true

    const response = await createPaymentLink(linkRequest(SALE_A, { provider: 'upayments' }), {
      params: Promise.resolve({ id: SALE_A }),
    })
    expect(response.status).toBe(200)

    // The provider was asked about the session of the old link before the
    // replacement was issued.
    expect(upaymentsStatusCalls).toEqual(['SESSION-OLD-EXPIRED'])

    const rows = await linksOf(SALE_A)
    expect(rows.find((row) => row.id === old.id)?.status).toBe('cancelled')
    expect(rows.find((row) => row.status === 'pending')?.id).not.toBe(old.id)
  })

  it('refuses a replacement while the provider says that the session may still be paid', async () => {
    const old = await insertOldLink('SESSION-OLD-ALIVE')
    upaymentsStatusOrderRef = old.orderRef
    // The session is authorized and not over yet: the customer may still pay
    // it. A session that was paid is settled instead, and the sale takes no
    // more money.
    upaymentsStatusResult = 'AUTHORIZED'
    upaymentsStatusAmount = '100.000'
    upaymentsStatusTerminal = false

    const response = await createPaymentLink(linkRequest(SALE_A, { provider: 'upayments' }), {
      params: Promise.resolve({ id: SALE_A }),
    })
    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('PAYMENT_LINK_STILL_OPEN')

    // The old link is still open: the customer may still pay it, and the
    // sale is not charged again.
    const [after] = await linksOf(SALE_A)
    expect(after.status).toBe('pending')
    expect(await linksOf(SALE_A)).toHaveLength(1)
  })
})

describe('the codes of Tap that are a fault of the integration (review round 3, MEDIUM 4)', () => {
  const CONN_TAP = '4a4a4a4a-4444-4444-8444-444444444444'
  const TAP_KEY = 'sk_test_fake_key_for_the_tests_only'

  beforeEach(async () => {
    await testDb.insert(schema.paymentConnections).values({
      id: CONN_TAP,
      tenantId: TENANT_A,
      provider: 'tap',
      mode: 'sandbox',
      baseCurrency: 'KWD',
      sandboxSecretEnc: encryptSecret(
        JSON.stringify({ apiKey: TAP_KEY, webhookSecret: TAP_KEY }),
        paymentConnectionAad({
          tenantId: TENANT_A,
          connectionId: CONN_TAP,
          provider: 'tap',
          mode: 'sandbox',
        }),
      ),
      sandboxSecretLast4: '9999',
    })
  })

  afterEach(async () => {
    await testDb
      .delete(schema.paymentConnections)
      .where(eq(schema.paymentConnections.id, CONN_TAP))
  })

  it.each(['9999', '2108'])(
    'answers that the provider could not be reached when Tap answers %s',
    async (code) => {
      // Tap answers 400 with the code 9999 when its own server failed, and
      // with the code 2108 when the account is not allowed to do what the
      // call asks: neither is corrected by the request of the member of the
      // company, so the answer is a 502 and not a 422.
      refuseCheckoutWith = {
        status: 400,
        body: JSON.stringify({ errors: [{ code }] }),
      }

      const response = await createPaymentLink(
        linkRequest(SALE_D, { provider: 'tap', customerEmail: 'typed@example.com' }),
        { params: Promise.resolve({ id: SALE_D }) },
      )

      expect(response.status).toBe(502)
      expect((await response.json()).error).toBe('The payment provider could not be reached')
    },
  )
})

describe('the very key of the lock of the sale (review round 3)', () => {
  it('holds the lock of the sale under the key it derives from the sale', async () => {
    // The trail says what the paths did; the database says which lock was
    // held, with the key of the advisory lock, on the very transaction that
    // read what is still due.
    advisoryKeyTrail().length = 0

    const created = await createPaymentLink(linkRequest(SALE_D, { provider: 'myfatoorah' }), {
      params: Promise.resolve({ id: SALE_D }),
    })
    expect(created.status).toBe(200)

    const [first, second] = saleLockKeys(TENANT_A, SALE_D)
    expect(advisoryKeyTrail().length).toBeGreaterThan(0)
    for (const held of advisoryKeyTrail()) {
      expect(held).toEqual(
        expect.arrayContaining([{ classid: first >>> 0, objid: second >>> 0 }]),
      )
    }
  })
})

describe('a session of UPayments that carries money (review round 4, HIGH 1)', () => {
  const UPAY_ORDER_REF = 'S-11111111-upaymoney001'

  /** A link of UPayments that is older than a day, and still open. */
  async function insertOldLink(sessionId: string) {
    const [row] = await testDb
      .insert(schema.gatewayTransactions)
      .values({
        provider: 'upayments',
        ownerScope: 'tenant',
        tenantId: TENANT_A,
        connectionId: tenantConnectionId(CONN_UPAY, 'sandbox'),
        saleId: SALE_A,
        createdBy: USER_A,
        orderRef: UPAY_ORDER_REF,
        providerRef: 'TRACK-OLD',
        providerSessionId: sessionId,
        paymentUrl: UPAYMENTS_CHECKOUT_URL,
        amount: '100.000',
        currency: 'KWD',
        status: 'pending',
        createdAt: new Date('2026-01-05T09:00:00Z'),
      })
      .returning()
    return row
  }

  it('settles a session that was paid, and never closes the link', async () => {
    const old = await insertOldLink('SESSION-PAID')
    upaymentsStatusOrderRef = old.orderRef
    upaymentsStatusResult = 'CAPTURED'
    upaymentsStatusAmount = '100.000'
    upaymentsStatusTerminal = true

    const response = await createPaymentLink(linkRequest(SALE_A, { provider: 'upayments' }), {
      params: Promise.resolve({ id: SALE_A }),
    })

    // The money of the customer is on the sale now: the sale takes no more
    // money, and no replacement is issued for it.
    expect(response.status).toBe(400)
    expect((await response.json()).code).toBe('SALE_NOT_PAYABLE')

    const rows = await linksOf(SALE_A)
    const after = rows.find((row) => row.id === old.id)
    expect(after?.status).toBe('success')
    expect(after?.paymentId).not.toBeNull()
    expect(rows).toHaveLength(1)

    const payments = await testDb
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, SALE_A))
    expect(payments).toHaveLength(1)
    expect(payments[0].amount).toBe('100.000')
  })

  it('never closes a session whose money came back, and flags the row for a person', async () => {
    const old = await insertOldLink('SESSION-REFUNDED')
    upaymentsStatusOrderRef = old.orderRef
    upaymentsStatusResult = 'REFUND'
    upaymentsStatusAmount = '100.000'
    upaymentsStatusTerminal = true

    const response = await createPaymentLink(linkRequest(SALE_A, { provider: 'upayments' }), {
      params: Promise.resolve({ id: SALE_A }),
    })

    // The money of the customer came back: the sale may not be charged again.
    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('PAYMENT_ALREADY_TAKEN')

    const rows = await linksOf(SALE_A)
    const after = rows.find((row) => row.id === old.id)
    // The link carries money that waits for a person: it is never closed as a
    // link that nobody paid.
    expect(after?.status).toBe('pending')
    expect(after?.reviewRequired).toBe(true)
    expect(rows).toHaveLength(1)
  })
})

describe('the address of a customer of the company (review round 4, MEDIUM 3)', () => {
  const CUSTOMER_E = 'c0000000-0000-4000-8000-00000000000f'

  beforeEach(async () => {
    await testDb.insert(schema.customers).values({
      id: CUSTOMER_E,
      tenantId: TENANT_A,
      name: 'Customer E',
    })
    await testDb
      .update(schema.sales)
      .set({ customerId: CUSTOMER_E })
      .where(eq(schema.sales.id, SALE_D))
  })

  afterEach(async () => {
    await testDb
      .update(schema.sales)
      .set({ customerId: null })
      .where(eq(schema.sales.id, SALE_D))
    await testDb.delete(schema.customers).where(eq(schema.customers.id, CUSTOMER_E))
  })

  async function customerRow() {
    const [row] = await testDb
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, CUSTOMER_E))
    return row
  }

  it('writes the address of a customer that carries none, and tells the company', async () => {
    const response = await createPaymentLink(
      linkRequest(SALE_D, {
        provider: 'myfatoorah',
        customerEmail: 'typed@example.com',
        saveCustomerEmail: true,
      }),
      { params: Promise.resolve({ id: SALE_D }) },
    )

    expect(response.status).toBe(200)
    expect(((await response.json()) as { emailSaved: boolean }).emailSaved).toBe(true)
    expect((await customerRow()).email).toBe('typed@example.com')

    // The change of the customer is written down in the trail of the company.
    const activities = await testDb.select().from(schema.activityLogs)
    expect(
      activities.some(
        (row) => row.entityType === 'customer' && row.entityId === CUSTOMER_E,
      ),
    ).toBe(true)

    // And the screens of the company are told about the customer.
    const broadcast = (logAndBroadcast as jest.Mock).mock.calls.find(
      (call) => call[1] === 'customer' && call[3] === CUSTOMER_E,
    )
    expect(broadcast).toBeDefined()
    expect(broadcast?.[0]).toBe(TENANT_A)
    expect(broadcast?.[2]).toBe('updated')
  })

  it('never replaces the address of a customer that carries one already', async () => {
    await testDb
      .update(schema.customers)
      .set({ email: 'kept@example.com' })
      .where(eq(schema.customers.id, CUSTOMER_E))

    const response = await createPaymentLink(
      linkRequest(SALE_D, {
        provider: 'myfatoorah',
        customerEmail: 'typed@example.com',
        saveCustomerEmail: true,
      }),
      { params: Promise.resolve({ id: SALE_D }) },
    )

    // The link is a link: the customer may pay it.
    expect(response.status).toBe(200)
    const body = (await response.json()) as { emailSaved: boolean; emailSaveCode?: string }
    expect(body.emailSaved).toBe(false)
    expect(body.emailSaveCode).toBe('EMAIL_ALREADY_SET')

    // The address of the customer is the one it had.
    expect((await customerRow()).email).toBe('kept@example.com')
  })
})

