/** @jest-environment node */

/**
 * The deletion of a company that took money online, from the account.
 *
 * A company whose online payment waits for a person is not deleted: the
 * money of the customer would disappear with the company. The rows that wait
 * for a person are the rows that carry the flag of the review, whatever the
 * status of the row is: a payment that was refunded waits for a person even
 * when the payment itself is a success.
 *
 * The check is made again inside the transaction of the deletion, on rows
 * that are locked: a payment that lands while the company is being deleted
 * cannot slip in after the count.
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import bcrypt from 'bcryptjs'
import * as schema from '@/lib/db/schema'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type PgQueryConfig = { text: string; values?: unknown[]; rowMode: 'array' }

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const TENANT_ID = '22222222-2222-4222-8222-222222222222'
const BRANCH_ID = 'b0000000-0000-4000-8000-00000000000a'
const SALE_ID = '66666666-6666-4666-8666-666666666666'
const PASSWORD = 'the-password-of-the-owner'

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) throw new Error('PGlite testDb is not initialized yet')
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
      cb(getTestDb()),
    ),
    withTenantTransaction: jest.fn(
      async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
        getTestDb().transaction((tx) => cb(tx) as never),
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

/**
 * The connection of the administrator.
 *
 * The deletion of a company runs on the privileged connection, because it has
 * to cross the keys of the rows. The connection is a fake here: it answers
 * the questions of the deletion, and it tells how many online payments of
 * the company wait for a person.
 */
jest.mock('pg', () => {
  const actual = jest.requireActual('pg')
  const state = { unsettledCount: 0 }
  const client = {
    async query(queryOrText: string | PgQueryConfig) {
      const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
      if (text.includes('count(*)')) {
        return { rows: [{ count: state.unsettledCount }], rowCount: 1 }
      }
      if (text.includes('FROM tenants')) {
        return { rows: [{ id: '22222222-2222-4222-8222-222222222222' }], rowCount: 1 }
      }
      return { rows: [], rowCount: 0 }
    },
    release() {},
  }
  return {
    ...actual,
    __adminState: state,
    Pool: jest.fn(() => ({
      connect: async () => client,
      on: jest.fn(),
      end: async () => {},
    })),
  }
})

jest.mock('@/lib/auth/account-auth', () => ({
  accountAuth: jest.fn(async () => ({ user: { accountId: '11111111-1111-4111-8111-111111111111' } })),
}))

jest.mock('@/lib/files/storage', () => ({
  deleteTenantFiles: jest.fn(async () => 0),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
  logInfo: jest.fn(),
}))

jest.mock('@/lib/billing/detach-billing-history', () => ({
  detachBillingHistory: jest.fn(async () => undefined),
}))

import { DELETE as deleteCompany } from '@/app/api/account/companies/route'
import { applySalon45Draft } from '@/lib/db/test-support/replay-migrations'

const adminState = (jest.requireMock('pg') as { __adminState: { unsettledCount: number } })
  .__adminState

beforeAll(async () => {
  // The connection of the administrator is a fake here, but the route wants
  // to know where it would connect to.
  process.env.DATABASE_URL_ADMIN = 'postgres://postgres:postgres@localhost:5432/pospay'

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

  await testDb.insert(schema.accounts).values({
    id: ACCOUNT_ID,
    email: 'owner@example.com',
    passwordHash: bcrypt.hashSync(PASSWORD, 10),
    fullName: 'Owner',
    phone: '+96550000003',
    walletBalance: '0.000',
  })

  await testDb.insert(schema.tenants).values({
    id: TENANT_ID,
    name: 'Gone Co',
    slug: 'gone-co',
    email: 'gone@example.com',
    primaryOwnerId: ACCOUNT_ID,
    currency: 'KWD',
  })

  await testDb.insert(schema.accountTenants).values({
    accountId: ACCOUNT_ID,
    tenantId: TENANT_ID,
    isOwner: true,
    isActive: true,
  })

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
    invoiceNo: 'INV-GONE-1',
    subtotal: '100.000',
    total: '100.000',
    paidAmount: '0.000',
    status: 'pending',
  })
}, 240_000)

afterAll(async () => {
  if (pglite) await pglite.close()
})

beforeEach(async () => {
  adminState.unsettledCount = 0
  await testDb.delete(schema.gatewayTransactions)
})

/** The row of the link of a payment of the company. */
async function insertLink(status: string, reviewRequired = false) {
  await testDb.insert(schema.gatewayTransactions).values({
    provider: 'myfatoorah',
    ownerScope: 'tenant',
    tenantId: TENANT_ID,
    connectionId: 'tenant:99999999-9999-4999-8999-999999999999:sandbox',
    saleId: SALE_ID,
    orderRef: 'S-22222222-aaaaaaaaaaaa',
    providerRef: '9001',
    amount: '100.000',
    currency: 'KWD',
    status: status as never,
    reviewRequired,
    reviewReason: reviewRequired ? 'refund' : null,
  })
}

/** The request of the owner of the account. */
function deleteRequest() {
  return new NextRequest('http://localhost/api/account/companies', {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tenantId: TENANT_ID, password: PASSWORD }),
  })
}

describe('the deletion of a company that took money online (PGlite)', () => {
  it('refuses to delete a company whose online payment waits for a person', async () => {
    await insertLink('needs_review')

    const response = await deleteCompany(deleteRequest())

    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('UNSETTLED_ONLINE_PAYMENTS')

    // The company is still there.
    const [tenant] = await testDb.select().from(schema.tenants).where(eq(schema.tenants.id, TENANT_ID))
    expect(tenant).toBeDefined()
  })

  it('refuses to delete a company whose payment was refunded', async () => {
    // The payment of the sale is a success, and the provider reported a
    // refund afterwards: the money of the customer came back, and nobody
    // looked at it yet.
    await insertLink('success', true)

    const response = await deleteCompany(deleteRequest())

    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('UNSETTLED_ONLINE_PAYMENTS')

    const [tenant] = await testDb.select().from(schema.tenants).where(eq(schema.tenants.id, TENANT_ID))
    expect(tenant).toBeDefined()
  })

  it('refuses to delete a company when a payment lands while the deletion runs', async () => {
    // The rows of the company carry no money that waits for a person, and the
    // count inside the transaction of the deletion finds one: a payment
    // landed while the company was being deleted.
    adminState.unsettledCount = 1

    const response = await deleteCompany(deleteRequest())

    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('UNSETTLED_ONLINE_PAYMENTS')

    // The company is still there: the transaction of the deletion was
    // rolled back.
    const [tenant] = await testDb.select().from(schema.tenants).where(eq(schema.tenants.id, TENANT_ID))
    expect(tenant).toBeDefined()
  })
})
