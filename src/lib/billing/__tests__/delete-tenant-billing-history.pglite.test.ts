/** @jest-environment node */
// cascadeDeleteTenant (the shared tenant cascade delete) keeps the account-level money records.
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
const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const TENANT_ID = '22222222-2222-4222-8222-222222222222'
const PLAN_ID = '33333333-3333-4333-8333-333333333331'
const SUBSCRIPTION_ID = '44444444-4444-4444-8444-444444444444'
const USER_ID = '55555555-5555-4555-8555-555555555555'
const CONNECTION_ID = '66666666-6666-4666-8666-666666666666'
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
    rowMode === 'array' ? { rowMode: 'array' } : undefined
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


import { cascadeDeleteTenant } from '@/lib/billing/delete-tenant'

describe('cascadeDeleteTenant keeps the wallet ledger, deposits and card payments', () => {
  beforeAll(async () => {
    pglite = new PGlite()
    const drizzleClient = {
      query: (queryOrText: string | PgQueryConfig, values?: unknown[]) => runPgliteQuery(queryOrText, values),
      release: () => {},
    }
    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journal = JSON.parse(fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8')) as {
      entries: Array<{ tag: string }>
    }
    for (const entry of journal.entries) {
      const rawSql = fs.readFileSync(path.join(drizzleDir, `${entry.tag}.sql`), 'utf8')
      for (const piece of rawSql.split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean)) {
        await pglite.exec(piece)
      }
    }
    testDb = drizzle(drizzleClient as never, { schema })

    await testDb.insert(schema.accounts).values({
      id: ACCOUNT_ID, email: 'owner@example.com', passwordHash: 'hash', fullName: 'Owner', phone: '+96550000003',
      walletBalance: '7.000',
    })
    await testDb.delete(schema.subscriptionPlans)
    await testDb.insert(schema.subscriptionPlans).values({ id: PLAN_ID, code: 'standard', priceYearly: '50.000' })
    await testDb.insert(schema.tenants).values({
      id: TENANT_ID, name: 'Gone Co', slug: 'gone-co', email: 'gone@example.com', primaryOwnerId: ACCOUNT_ID,
    })
    await testDb.insert(schema.subscriptions).values({
      id: SUBSCRIPTION_ID, tenantId: TENANT_ID, billingAccountId: ACCOUNT_ID, planId: PLAN_ID, status: 'active',
    })
    await testDb.insert(schema.creditTransactions).values([
      { accountId: ACCOUNT_ID, type: 'credit', amount: '10.000', description: 'Top up', balanceAfter: '10.000' },
      { accountId: ACCOUNT_ID, type: 'debit', amount: '3.000', description: 'Renewal', balanceAfter: '7.000', subscriptionId: SUBSCRIPTION_ID },
    ])
    await testDb.insert(schema.paymentDeposits).values({
      accountId: ACCOUNT_ID, subscriptionId: SUBSCRIPTION_ID, amount: '3.000', depositDate: '2026-12-01', status: 'approved',
    })
    // The connection of the company was created by a user of the company:
    // the user is removed before the company is, and the connection must not
    // hold the removal of the company back.
    await testDb.insert(schema.users).values({
      id: USER_ID,
      tenantId: TENANT_ID,
      email: 'gone-owner@example.com',
      passwordHash: 'hash',
      fullName: 'Gone Owner',
      role: 'owner',
    })
    await testDb.insert(schema.paymentConnections).values({
      id: CONNECTION_ID,
      tenantId: TENANT_ID,
      provider: 'myfatoorah',
      mode: 'sandbox',
      baseCurrency: 'KWD',
      createdBy: USER_ID,
    })
    await testDb.insert(schema.payhereTransactions).values([
      { accountId: ACCOUNT_ID, subscriptionId: SUBSCRIPTION_ID, orderId: 'CRON-PAID', amount: '3.000', status: 'success' },
      { accountId: ACCOUNT_ID, subscriptionId: SUBSCRIPTION_ID, orderId: 'CRON-OPEN', amount: '3.000', status: 'pending' },
    ])

    // The storage-usage triggers (0096) re-insert tenant_usage while the tenant is deleted, which
    // fails cascadeDeleteTenant on any database (pre-existing, tracked separately). The company
    // DELETE route avoids it with session_replication_role = 'replica'; the test does the same.
    await pglite.exec("SET session_replication_role = 'replica'")
    await cascadeDeleteTenant(TENANT_ID)
    await pglite.exec("SET session_replication_role = 'origin'")
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  it('deletes the company and its subscription', async () => {
    expect(await testDb.query.tenants.findFirst({ where: eq(schema.tenants.id, TENANT_ID) })).toBeUndefined()
    expect(await testDb.query.subscriptions.findFirst({ where: eq(schema.subscriptions.id, SUBSCRIPTION_ID) })).toBeUndefined()
  })

  it('keeps the ledger detached, still adding up to the wallet balance', async () => {
    const ledger = await testDb.select().from(schema.creditTransactions)
    expect(ledger).toHaveLength(2)
    expect(ledger.every((row) => row.subscriptionId === null)).toBe(true)
    const net = ledger.reduce((sum, row) => sum + (row.type === 'credit' ? 1 : -1) * Number(row.amount), 0)
    const account = await testDb.query.accounts.findFirst({ where: eq(schema.accounts.id, ACCOUNT_ID) })
    expect(Number(account?.walletBalance)).toBe(net)
  })

  it('lets the user who created a connection leave the company', async () => {
    // The connection of a company names the user who created it, and that
    // user may leave the company before the company is removed: the row of
    // the connection keeps the name of no one, and the removal of the
    // company is not held back by it.
    const tenantId = '77777777-7777-4777-8777-777777777777'
    const userId = '88888888-8888-4888-8888-888888888888'
    const connectionId = '99999999-9999-4999-8999-999999999999'

    await testDb.insert(schema.tenants).values({
      id: tenantId,
      name: 'Another Co',
      slug: 'another-co',
      email: 'another@example.com',
    })
    await testDb.insert(schema.users).values({
      id: userId,
      tenantId,
      email: 'another-owner@example.com',
      passwordHash: 'hash',
      fullName: 'Another Owner',
      role: 'owner',
    })
    await testDb.insert(schema.paymentConnections).values({
      id: connectionId,
      tenantId,
      provider: 'myfatoorah',
      mode: 'sandbox',
      baseCurrency: 'KWD',
      createdBy: userId,
    })

    await testDb.delete(schema.users).where(eq(schema.users.id, userId))

    const row = await testDb.query.paymentConnections.findFirst({
      where: eq(schema.paymentConnections.id, connectionId),
    })
    expect(row).toBeDefined()
    expect(row?.createdBy).toBeNull()
  })

  it('keeps deposits and card payments, and cancels the open checkout', async () => {
    const deposits = await testDb.select().from(schema.paymentDeposits)
    expect(deposits).toHaveLength(1)
    expect(deposits[0].subscriptionId).toBeNull()
    const card = await testDb.select().from(schema.payhereTransactions)
    expect(card.map((row) => [row.orderId, row.status, row.subscriptionId]).sort()).toEqual([
      ['CRON-OPEN', 'cancelled', null],
      ['CRON-PAID', 'success', null],
    ])
  })
})
