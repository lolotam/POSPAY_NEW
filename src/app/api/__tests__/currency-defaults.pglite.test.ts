/** @jest-environment node */

/**
 * PR 2: which currency a company or an account may hold.
 *
 * The product accepts only the six GCC currencies, so an unsupported code is rejected
 * at the request boundary and never reaches a column. A new company takes its currency
 * from its country: a Gulf country gets its own currency, every other country gets the
 * default one (owner decision 1.5). The wallet keeps the platform billing currency and
 * its free amount whatever the account's display preference is (owner decision 1.4).
 */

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

type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
  types?: unknown
}

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>
let sessionAccountId = ''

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

jest.mock('@/lib/auth/account-auth', () => ({
  accountAuth: jest.fn(async () => ({
    user: {
      accountId: sessionAccountId,
      email: 'owner@example.com',
    },
  })),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/files/storage', () => ({
  deleteTenantFiles: jest.fn(),
}))

jest.mock('@/lib/auth/rate-limit', () => ({
  ...jest.requireActual('@/lib/auth/rate-limit'),
  checkRateLimit: jest.fn(async () => ({ limited: false, remaining: 5 })),
  recordRateLimitAttempt: jest.fn(async () => undefined),
}))

// jose ships as ESM only, which Jest cannot require; the register route only uses it
// when an email verification token is supplied.
jest.mock('jose', () => ({
  jwtVerify: jest.fn(async () => ({ payload: {} })),
}))

import { PUT as updatePreferences } from '@/app/api/account/preferences/route'
import { POST as createCompany } from '@/app/api/account/companies/route'
import { POST as createPendingCompany } from '@/app/api/account/pending-companies/route'
import { POST as registerAccount } from '@/app/api/register/route'
import { GET as getWallet } from '@/app/api/account/wallet/route'
import { getFreeWalletAmount } from '@/lib/billing/wallet-reservations'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'
import { applySalon45Draft } from '@/lib/db/test-support/replay-migrations'

const SUBSCRIPTION_ID = '44444444-4444-4444-8444-444444444444'

let accountCounter = 0

async function createAccount(currency: string, walletBalance = '0'): Promise<string> {
  accountCounter += 1
  const id = `aaaaaaaa-0000-4000-8000-${String(accountCounter).padStart(12, '0')}`
  await testDb.insert(schema.accounts).values({
    id,
    email: `owner${accountCounter}@example.com`,
    passwordHash: '$2b$10$placeholderhashfortestonly0000000000000000000000',
    fullName: `Owner ${accountCounter}`,
    phone: `+9736000${String(accountCounter).padStart(4, '0')}`,
    currency,
    walletBalance,
  })
  return id
}

function buildJsonRequest(url: string, method: string, body: Record<string, unknown>): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('currency defaults on the account and company routes (PGlite)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

    const drizzleClient = {
      query: (queryOrText: string | PgQueryConfig, values?: unknown[]) =>
        runPgliteQuery(queryOrText, values),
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
    // Station 4.5: the unnumbered draft of the station
    // (docs/pospay/specs/salon-4-5-migration.draft.sql) is applied on top of the
    // journal, because schema.ts declares its columns and its tables.
    await applySalon45Draft(pglite)


    testDb = drizzle(drizzleClient as never, { schema })

  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  describe('PUT /api/account/preferences', () => {
    it('rejects an unsupported currency and saves nothing', async () => {
      sessionAccountId = await createAccount('KWD')

      const res = await updatePreferences(
        buildJsonRequest('http://localhost/api/account/preferences', 'PUT', {
          currency: 'LKR',
        })
      )

      expect(res.status).toBe(400)

      const account = await testDb.query.accounts.findFirst({
        where: eq(schema.accounts.id, sessionAccountId),
      })
      expect(account?.currency).toBe('KWD')
    })

    it('accepts a supported currency', async () => {
      sessionAccountId = await createAccount('KWD')

      const res = await updatePreferences(
        buildJsonRequest('http://localhost/api/account/preferences', 'PUT', {
          currency: 'AED',
        })
      )

      expect(res.status).toBe(200)

      const account = await testDb.query.accounts.findFirst({
        where: eq(schema.accounts.id, sessionAccountId),
      })
      expect(account?.currency).toBe('AED')
    })
  })

  describe('POST /api/account/companies', () => {
    it('rejects an unsupported currency and creates nothing', async () => {
      sessionAccountId = await createAccount('KWD')

      const res = await createCompany(
        buildJsonRequest('http://localhost/api/account/companies', 'POST', {
          name: 'Unsupported Currency Store',
          slug: 'unsupported-currency-store',
          businessType: 'retail',
          country: 'KW',
          currency: 'LKR',
          dateFormat: 'DD/MM/YYYY',
          timeFormat: '12h',
        })
      )

      expect(res.status).toBe(400)

      const tenants = await testDb.select().from(schema.tenants)
      expect(tenants).toHaveLength(0)
    })

    it('rejects a company in a country outside the GCC', async () => {
      sessionAccountId = await createAccount('KWD')

      const res = await createCompany(
        buildJsonRequest('http://localhost/api/account/companies', 'POST', {
          name: 'American Store',
          slug: 'american-store',
          businessType: 'retail',
          country: 'US',
          dateFormat: 'MM/DD/YYYY',
          timeFormat: '12h',
        })
      )

      expect(res.status).toBe(400)
      const body = await res.json()
      expect(body.code).toBe('COUNTRY_NOT_SUPPORTED')

      const tenant = await testDb.query.tenants.findFirst({
        where: eq(schema.tenants.slug, 'american-store'),
      })
      expect(tenant).toBeUndefined()
    })

    it('gives a company in a Gulf country that country currency', async () => {
      sessionAccountId = await createAccount('KWD')

      const res = await createCompany(
        buildJsonRequest('http://localhost/api/account/companies', 'POST', {
          name: 'Emirates Store',
          slug: 'emirates-store',
          businessType: 'retail',
          country: 'AE',
          dateFormat: 'DD/MM/YYYY',
          timeFormat: '12h',
        })
      )

      expect(res.status).toBe(201)

      const tenant = await testDb.query.tenants.findFirst({
        where: eq(schema.tenants.slug, 'emirates-store'),
      })
      expect(tenant?.currency).toBe('AED')
    })

    it('derives the currency from the country even when a supported currency is submitted', async () => {
      sessionAccountId = await createAccount('KWD')

      const res = await createCompany(
        buildJsonRequest('http://localhost/api/account/companies', 'POST', {
          name: 'Conflicting Currency Store',
          slug: 'conflicting-store',
          businessType: 'retail',
          country: 'KW',
          currency: 'AED',
          dateFormat: 'DD/MM/YYYY',
          timeFormat: '12h',
        })
      )

      expect(res.status).toBe(201)

      const tenant = await testDb.query.tenants.findFirst({
        where: eq(schema.tenants.slug, 'conflicting-store'),
      })
      expect(tenant?.currency).toBe('KWD')
      expect(tenant?.country).toBe('KW')
    })
  })

  describe('POST /api/account/pending-companies', () => {
    it('rejects an unsupported currency and creates nothing', async () => {
      sessionAccountId = await createAccount('KWD')

      const res = await createPendingCompany(
        buildJsonRequest('http://localhost/api/account/pending-companies', 'POST', {
          name: 'Rejected Pending Store',
          slug: 'rejected-pending-store',
          businessType: 'retail',
          country: 'KW',
          currency: 'LKR',
          dateFormat: 'DD/MM/YYYY',
          timeFormat: '12h',
        })
      )

      expect(res.status).toBe(400)

      const pending = await testDb.query.pendingCompanies.findFirst({
        where: eq(schema.pendingCompanies.slug, 'rejected-pending-store'),
      })
      expect(pending).toBeUndefined()
    })

    it('creates the pending company and leaves the currency to the country at activation', async () => {
      sessionAccountId = await createAccount('KWD')

      const res = await createPendingCompany(
        buildJsonRequest('http://localhost/api/account/pending-companies', 'POST', {
          name: 'Accepted Pending Store',
          slug: 'accepted-pending-store',
          businessType: 'retail',
          country: 'AE',
          currency: 'AED',
          dateFormat: 'DD/MM/YYYY',
          timeFormat: '12h',
        })
      )

      expect(res.status).toBe(201)

      const pending = await testDb.query.pendingCompanies.findFirst({
        where: eq(schema.pendingCompanies.slug, 'accepted-pending-store'),
      })
      expect(pending?.country).toBe('AE')
      // The pending company has no currency of its own: it is derived from the country
      // when the company is activated.
      const tenant = await testDb.query.tenants.findFirst({
        where: eq(schema.tenants.slug, 'accepted-pending-store'),
      })
      expect(tenant).toBeUndefined()
    })
  })

  describe('POST /api/register', () => {
    it('rejects an unsupported currency and creates no account', async () => {
      const res = await registerAccount(
        buildJsonRequest('http://localhost/api/register', 'POST', {
          fullName: 'Rejected Registrant',
          email: 'rejected-registrant@example.com',
          password: 'Str0ng-Passw0rd!',
          country: 'KW',
          currency: 'LKR',
          phone: '+97360009999',
          tosAcceptedAt: new Date().toISOString(),
        })
      )

      expect(res.status).toBe(400)

      const account = await testDb.query.accounts.findFirst({
        where: eq(schema.accounts.email, 'rejected-registrant@example.com'),
      })
      expect(account).toBeUndefined()
    })

    it('registers the account with the currency of its country', async () => {
      const res = await registerAccount(
        buildJsonRequest('http://localhost/api/register', 'POST', {
          fullName: 'Accepted Registrant',
          email: 'accepted-registrant@example.com',
          password: 'Str0ng-Passw0rd!',
          country: 'KW',
          currency: 'KWD',
          phone: '+97360008888',
          tosAcceptedAt: new Date().toISOString(),
        })
      )

      expect(res.status).toBe(200)

      const account = await testDb.query.accounts.findFirst({
        where: eq(schema.accounts.email, 'accepted-registrant@example.com'),
      })
      expect(account?.currency).toBe('KWD')
      expect(account?.country).toBe('KW')
    })
  })

  describe('GET /api/account/wallet', () => {
    it('keeps the wallet in the platform billing currency and its free amount independent of the display preference', async () => {
      sessionAccountId = await createAccount('KWD', '100.00')

      await testDb.insert(schema.payhereTransactions).values({
        accountId: sessionAccountId,
        orderId: 'RSPOS-WALLET-RESERVATION',
        amount: '30.00',
        currency: PLATFORM_BILLING_CURRENCY,
        status: 'pending',
        walletCreditApplied: '30.00',
      })

      const subscriptionId = SUBSCRIPTION_ID
      const freeBefore = await testDb.transaction((tx) =>
        getFreeWalletAmount(tx as never, sessionAccountId, subscriptionId)
      )
      expect(freeBefore).toBe(70)

      const walletBefore = await getWallet()
      expect(walletBefore.status).toBe(200)
      const walletBodyBefore = await walletBefore.json()
      expect(walletBodyBefore.currency).toBe(PLATFORM_BILLING_CURRENCY)
      expect(walletBodyBefore.balance).toBe(100)

      // The account changes its display preference; the wallet must not follow it.
      const updateRes = await updatePreferences(
        buildJsonRequest('http://localhost/api/account/preferences', 'PUT', {
          currency: 'AED',
        })
      )
      expect(updateRes.status).toBe(200)

      const freeAfter = await testDb.transaction((tx) =>
        getFreeWalletAmount(tx as never, sessionAccountId, subscriptionId)
      )
      expect(freeAfter).toBe(freeBefore)

      const walletAfter = await getWallet()
      const walletBodyAfter = await walletAfter.json()
      expect(walletBodyAfter.currency).toBe(walletBodyBefore.currency)
      expect(walletBodyAfter.currency).toBe(PLATFORM_BILLING_CURRENCY)
      expect(walletBodyAfter.balance).toBe(walletBodyBefore.balance)
    })
  })
})
