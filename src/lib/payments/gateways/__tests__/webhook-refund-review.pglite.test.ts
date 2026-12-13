/** @jest-environment node */
import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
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
    }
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

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
  logInfo: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

import { applyGatewayStatus, type GatewayTransactionRow } from '../webhook'
import type { GatewayStatusResult } from '../types'

const ACCOUNT_ID = '77777777-7777-4777-8777-777777777777'
const PLATFORM_CONNECTION_ID = 'platform:upayments:sandbox'
const PAYMENT_URL = 'https://sandbox.upayments.com?session_id=SESSION-OF-THE-REFUND'

describe('a money that came back (PGlite)', () => {
  beforeAll(async () => {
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

    testDb = drizzle(fakeClient as never, { schema })

    await testDb.insert(schema.accounts).values({
      id: ACCOUNT_ID,
      email: 'refund@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Refund Owner',
      phone: '+96550000001',
      walletBalance: '100.000',
      language: 'en',
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    await testDb.delete(schema.gatewayTransactions)
  })

  /**
   * A checkout of the platform that the customer may still pay.
   */
  async function insertRow(orderRef: string) {
    const [row] = await testDb
      .insert(schema.gatewayTransactions)
      .values({
        provider: 'upayments',
        ownerScope: 'platform',
        tenantId: null,
        connectionId: PLATFORM_CONNECTION_ID,
        accountId: ACCOUNT_ID,
        subscriptionId: null,
        pendingCompanyId: null,
        orderRef,
        providerRef: 'TRACK-OF-THE-REFUND',
        providerSessionId: 'SESSION-OF-THE-REFUND',
        amount: '50.000',
        currency: 'KWD',
        periodMonths: 12,
        paymentUrl: PAYMENT_URL,
        status: 'pending',
      })
      .returning()
    return row
  }

  /**
   * The answer of the provider about a payment whose money came back.
   *
   * The amount is the amount of the refund and not the amount of the order: a
   * partial refund carries the money that came back.
   */
  function refundStatus(row: { orderRef: string }, status: 'refunded' | 'charged_back') {
    return {
      status,
      providerStatus: status === 'refunded' ? 'REFUND' : 'DISPUTE',
      amountMinor: BigInt(30000),
      currency: 'KWD',
      baseCurrency: 'KWD',
      providerRef: 'TRACK-OF-THE-REFUND',
      orderRef: row.orderRef,
      amount: '30.000',
      paidAt: new Date(),
      terminal: null,
    } satisfies GatewayStatusResult
  }

  it('flags a partial refund for a person instead of failing the payment', async () => {
    const row = await insertRow('PP-REFUND-ORDER-0001')

    const outcome = await applyGatewayStatus(
      row as unknown as GatewayTransactionRow,
      refundStatus(row, 'refunded'),
    )

    expect(outcome.kind).toBe('recorded')

    const [after] = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.id, row.id))

    // The payment was made, and the money of it came back: the row waits for
    // a person, and it is never pushed into a failure.
    expect(after.status).toBe('pending')
    expect(after.reviewRequired).toBe(true)
    expect(after.reviewReason).toBe('refund')
    expect(after.activationBlocked).toBe(true)
    expect(after.reviewFlaggedAt).not.toBeNull()

    // The link of the customer is not freed: the customer may still be on
    // the page of the provider.
    expect(after.paymentUrl).toBe(PAYMENT_URL)

    // The trail of the row keeps the evidence of the money that came back.
    const events = Array.isArray(after.events) ? (after.events as Array<{ outcome?: string }>) : []
    expect(events.some((event) => event.outcome === 'refund')).toBe(true)
  })

  it('flags a dispute for a person instead of failing the payment', async () => {
    const row = await insertRow('PP-DISPUTE-ORDER-0001')

    const outcome = await applyGatewayStatus(
      row as unknown as GatewayTransactionRow,
      refundStatus(row, 'charged_back'),
    )

    expect(outcome.kind).toBe('recorded')

    const [after] = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.id, row.id))

    expect(after.status).toBe('pending')
    expect(after.reviewRequired).toBe(true)
    expect(after.reviewReason).toBe('dispute')
    expect(after.paymentUrl).toBe(PAYMENT_URL)
  })

  it('still fails a payment that was made with another amount', async () => {
    const row = await insertRow('PP-MISMATCH-ORDER-0001')

    const outcome = await applyGatewayStatus(row as unknown as GatewayTransactionRow, {
      status: 'paid',
      providerStatus: 'CAPTURED',
      amountMinor: BigInt(30000),
      currency: 'KWD',
      baseCurrency: 'KWD',
      providerRef: 'TRACK-OF-THE-REFUND',
      orderRef: row.orderRef,
      amount: '30.000',
      paidAt: new Date(),
      terminal: null,
    })

    // The money of the customer was taken, and it was not the money of the
    // plan: the payment is a failure, and the evidence of the money is kept.
    expect(outcome.kind).toBe('mismatch')

    const [after] = await testDb
      .select()
      .from(schema.gatewayTransactions)
      .where(eq(schema.gatewayTransactions.id, row.id))

    expect(after.status).toBe('failed')
    expect(after.reviewRequired).toBe(true)
  })
})
