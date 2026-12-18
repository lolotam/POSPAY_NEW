/** @jest-environment node */
import { createReplayPglite } from '@/lib/db/test-support/replay-pglite'

/**
 * D6 PR 3c-ii: the page the customer comes back to.
 *
 * The page is read-only: it never asks the provider, it never writes a row,
 * and it shows nothing about the sale or the customer of the company. An
 * unknown reference gets the same neutral answer as a payment that did not
 * go through.
 */

import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { seedDepositCompany } from '@/lib/appointments/test-support/service-deposit'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { renderToStaticMarkup } from 'react-dom/server'
import { DEFAULT_LOCALE } from '@/i18n/config'
import * as schema from '@/lib/db/schema'


type PgQueryConfig = { text: string; values?: unknown[]; rowMode?: 'array' }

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

jest.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => ({ get: () => undefined }),
}))

/**
 * The messages of the application are the real files of the product, so the
 * page is checked against the text a customer really reads.
 */
jest.mock('@/i18n/messages', () => ({
  loadMessages: async (locale: string) => ({
    common: JSON.parse(
      fs.readFileSync(path.join(process.cwd(), 'messages', locale, 'common.json'), 'utf8'),
    ),
  }),
}))

import PublicPaymentPage from '@/app/pay/[orderRef]/page'

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const BRANCH_A = 'b0000000-0000-4000-8000-00000000000a'
const USER_A = '33333333-3333-4333-8333-333333333333'
const SALE_A = '66666666-6666-4666-8666-666666666666'

/**
 * The words of the page as the customer reads them, read from the
 * messages of the product in the default language of the product (Arabic,
 * `messages/ar/common.json`). The test follows the default locale of the
 * application instead of repeating one language here.
 */
const publicPaymentText = (
  JSON.parse(
    fs.readFileSync(
      path.join(process.cwd(), 'messages', DEFAULT_LOCALE, 'common.json'),
      'utf8',
    ),
  ) as { publicPayment: { received: string; processing: string; notCompleted: string } }
).publicPayment

beforeAll(async () => {
  pglite = createReplayPglite()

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

  await testDb.insert(schema.tenants).values({
    id: TENANT_A,
    name: 'Alpha Store',
    slug: 'alpha-store',
    email: 'alpha@example.com',
    currency: 'KWD',
  })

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

  await testDb.insert(schema.sales).values({
    id: SALE_A,
    tenantId: TENANT_A,
    branchId: BRANCH_A,
    invoiceNo: 'INV-A-1',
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
  await testDb.delete(schema.gatewayTransactions)
})

/** The page of an order reference, as the customer reads it. */
async function pageOf(orderRef: string) {
  const element = await PublicPaymentPage({ params: Promise.resolve({ orderRef }) })
  return renderToStaticMarkup(element)
}

/** The row of the link of a payment of a company. */
async function insertLink(orderRef: string, status: string) {
  await testDb.insert(schema.gatewayTransactions).values({
    provider: 'myfatoorah',
    ownerScope: 'tenant',
    tenantId: TENANT_A,
    connectionId: 'tenant:44444444-4444-4444-8444-444444444444:sandbox',
    saleId: SALE_A,
    createdBy: USER_A,
    orderRef,
    amount: '100.000',
    currency: 'KWD',
    status: status as never,
  })
}

describe('the page the customer comes back to (PGlite)', () => {
  it('shows the company, the amount and a neutral state, and writes nothing', async () => {
    await insertLink('S-11111111-aaaaaaaaaaaa', 'pending')

    const rowsBefore = await testDb.select().from(schema.gatewayTransactions)
    const html = await pageOf('S-11111111-aaaaaaaaaaaa')
    const rowsAfter = await testDb.select().from(schema.gatewayTransactions)

    expect(html).toContain('Alpha Store')
    expect(html).toContain('100.000')
    expect(html).toContain(publicPaymentText.processing)

    // The page never writes a row.
    expect(rowsAfter).toEqual(rowsBefore)
  })

  it('says that the payment was received when the link is a success', async () => {
    await insertLink('S-11111111-bbbbbbbbbbbb', 'success')

    const html = await pageOf('S-11111111-bbbbbbbbbbbb')

    expect(html).toContain(publicPaymentText.received)
    expect(html).toContain('Alpha Store')
  })

  it('answers an unknown reference with the same neutral answer', async () => {
    const html = await pageOf('S-99999999-zzzzzzzzzzzz')

    expect(html).toContain(publicPaymentText.notCompleted)
    // Nothing about a company, nothing about an amount.
    expect(html).not.toContain('Alpha Store')
    expect(html).not.toContain('100.000')
  })

  it('says that the payment is being processed when the money was taken and the sale is not paid yet', async () => {
    // The money of the customer was taken and the payment of the sale is not
    // written yet: the payment is being processed, and the customer is never
    // told that the payment did not go through.
    await insertLink('S-11111111-needsrevi', 'needs_review')
    const needsReview = await pageOf('S-11111111-needsrevi')
    expect(needsReview).toContain(publicPaymentText.processing)

    // A second payment of a sale that was paid in full is the money of the
    // customer too: it is being processed as well.
    await insertLink('S-11111111-duplicat', 'duplicate')
    const duplicate = await pageOf('S-11111111-duplicat')
    expect(duplicate).toContain(publicPaymentText.processing)
  })

  it('shows nothing about the sale of the company', async () => {
    await insertLink('S-11111111-cccccccccccc', 'pending')

    const html = await pageOf('S-11111111-cccccccccccc')

    expect(html).not.toContain('INV-A-1')
    expect(html).not.toContain('Alpha Owner')
  })

  it('keeps an expired deposit return private and leaves the attempt and liability untouched', async () => {
    const company = await seedDepositCompany(pglite.query.bind(pglite), { country: 'KW', currency: 'KWD', autoPost: true })
    const depositId = randomUUID()
    const orderRef = 'S-deposit-expired'
    await testDb.insert(schema.serviceDeposits).values({
      id: depositId, tenantId: company.tenantId, appointmentId: company.appointment, customerId: company.customer,
      quoteLines: [], quotedTotal: '8.000', agreedAmount: '2.000', currency: 'KWD', state: 'link_pending',
      createdBy: company.actor,
    })
    await testDb.insert(schema.gatewayTransactions).values({
      provider: 'tap', ownerScope: 'tenant', tenantId: company.tenantId, connectionId: 'private-merchant',
      orderRef, amount: '2.000', currency: 'KWD', periodMonths: null, depositId, depositBranchId: company.east,
      createdAt: new Date('2025-01-01T00:00:00Z'), depositExpiresAt: new Date('2025-01-02T00:00:00Z'),
      paymentUrl: 'https://example.test/private-payment-url',
    })
    const before = await testDb.select().from(schema.gatewayTransactions)
    const html = await pageOf(orderRef)
    expect(html).toContain(publicPaymentText.notCompleted)
    for (const value of [depositId, company.customer, company.appointment, company.east, 'private-payment-url', 'private-merchant']) {
      expect(html).not.toContain(value)
    }
    expect(await testDb.select().from(schema.gatewayTransactions)).toEqual(before)
    expect(await testDb.select().from(schema.serviceDepositEvents)).toEqual([])
  })
})
