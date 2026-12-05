/** @jest-environment node */

/**
 * The Gulf defaults live in the catalog as well as in schema.ts.
 *
 * Migration 0130 sets nine column defaults explicitly, because the database and
 * schema.ts had drifted apart: 0013 created accounts, tenants and credit_transactions
 * with currency 'USD', country 'US' and timezone 'UTC', 0032 added tenants.timezone with
 * 'Asia/Colombo', and 0045/0049 created the accounting tables with 'LKR'. A schema.ts default that
 * differs from the database default would leave a fresh database on the old values.
 *
 * The four platform-billing tables kept an LKR default until migration 0134, which
 * moved platform billing to KWD (D6-1, owner decision 2026-12-05).
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import {
  accounts,
  chartOfAccounts,
  creditTransactions,
  paymentDeposits,
  paymentRequests,
  payhereTransactions,
  subscriptionPlans,
  tenants,
} from '@/lib/db/schema'

// Load PGlite via Node's native Module._load outside Jest's VM sandbox,
// because PGlite's CJS bundle uses dynamic import() which Jest's VM rejects
// without --experimental-vm-modules.
const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

let pglite: PGliteType

describe('GCC currency and time-zone column defaults (PGlite catalog)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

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
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  async function columnDefault(table: string, column: string): Promise<string | null> {
    const res = await pglite.query<{ column_default: string | null }>(
      `SELECT column_default
         FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2`,
      [table, column]
    )
    return res.rows[0]?.column_default ?? null
  }

  it.each([
    { table: 'accounts', column: 'currency', expected: 'KWD' },
    { table: 'accounts', column: 'timezone', expected: 'Asia/Kuwait' },
    { table: 'accounts', column: 'country', expected: 'KW' },
    { table: 'tenants', column: 'currency', expected: 'KWD' },
    { table: 'tenants', column: 'timezone', expected: 'Asia/Kuwait' },
    { table: 'tenants', column: 'country', expected: 'KW' },
    { table: 'chart_of_accounts', column: 'currency', expected: 'KWD' },
    { table: 'payment_requests', column: 'currency', expected: 'KWD' },
  ])('$table.$column defaults to $expected', async ({ table, column, expected }) => {
    const raw = await columnDefault(table, column)
    expect(raw).not.toBeNull()
    expect(raw).toMatch(new RegExp(`^'${expected}'::`))
  })

  it.each([
    { table: 'subscription_plans', column: 'currency' },
    { table: 'payment_deposits', column: 'currency' },
    { table: 'credit_transactions', column: 'currency' },
    { table: 'payhere_transactions', column: 'currency' },
  ])('$table.$column defaults to the platform billing currency (KWD)', async ({ table, column }) => {
    const raw = await columnDefault(table, column)
    expect(raw).not.toBeNull()
    expect(raw).toMatch(/^'KWD'::/)
  })

  it('the four platform-billing tables default to KWD in the schema', () => {
    expect(subscriptionPlans.currency.default).toBe('KWD')
    expect(paymentDeposits.currency.default).toBe('KWD')
    expect(creditTransactions.currency.default).toBe('KWD')
    expect(payhereTransactions.currency.default).toBe('KWD')
  })

  it('a wallet credit transaction without a currency is denominated in the platform billing currency', async () => {
    // credit_transactions rows are written without a currency, so the column default is
    // what a wallet credit or debit is denominated in. 0013 left it on 'USD'; 0130
    // aligns it with the schema and with owner decision 1.4.
    await pglite.exec(`
      INSERT INTO accounts (id, email, password_hash, full_name, phone)
      VALUES ('11111111-1111-4111-8111-111111111111',
              'wallet@example.com', 'hash', 'Wallet Owner', '+97360000002')
    `)

    const res = await pglite.query<{ currency: string }>(
      `INSERT INTO credit_transactions (account_id, type, amount, description, balance_after)
            VALUES ('11111111-1111-4111-8111-111111111111', 'credit', '25.000', 'Wallet top up', '25.000')
       RETURNING currency`
    )

    expect(res.rows[0]?.currency).toBe('KWD')
  })

  it('the four columns PR 2 changed are the only ones the schema moved off Sri Lanka', () => {
    expect(accounts.currency.default).toBe('KWD')
    expect(accounts.timezone.default).toBe('Asia/Kuwait')
    expect(accounts.country.default).toBe('KW')
    expect(tenants.currency.default).toBe('KWD')
    expect(tenants.timezone.default).toBe('Asia/Kuwait')
    expect(tenants.country.default).toBe('KW')
    expect(chartOfAccounts.currency.default).toBe('KWD')
    expect(paymentRequests.currency.default).toBe('KWD')
  })

  it('an account row without a currency, country or time zone gets the Gulf defaults', async () => {
    const res = await pglite.query<{
      currency: string
      country: string
      timezone: string
    }>(
      `INSERT INTO accounts (email, password_hash, full_name, phone)
            VALUES ('defaults@example.com', 'hash', 'Defaults Owner', '+97360000001')
       RETURNING currency, country, timezone`
    )

    expect(res.rows[0]).toEqual({
      currency: 'KWD',
      country: 'KW',
      timezone: 'Asia/Kuwait',
    })
  })

  it('a tenant row without a currency, country or time zone gets the Gulf defaults', async () => {
    const res = await pglite.query<{
      currency: string
      country: string
      timezone: string
    }>(
      `INSERT INTO tenants (name, slug, email)
            VALUES ('Defaults Store', 'defaults-store', 'defaults-store@example.com')
       RETURNING currency, country, timezone`
    )

    expect(res.rows[0]).toEqual({
      currency: 'KWD',
      country: 'KW',
      timezone: 'Asia/Kuwait',
    })
  })
})
