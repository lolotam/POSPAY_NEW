/** @jest-environment node */

/**
 * The contract of the accounting audit (station 2.6, part h).
 *
 * The real route runs against a real database. The legacy representation keeps
 * the body of the old contract: the same checks, the same names, the same
 * messages and the same details. The request that opts into the new contract
 * reads the same body plus the id, the outcome and the typed parameters of
 * every check.
 */
jest.mock('@/lib/branches/scope', () => {
  const actual = jest.requireActual('@/lib/branches/scope')
  return { ...actual, scopeOf: jest.fn(() => actual.COMPANY_SCOPE) }
})

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'

// Load PGlite via Node's native Module._load outside Jest's VM sandbox,
// because PGlite's CJS bundle uses dynamic import() which Jest's VM rejects
// without --experimental-vm-modules.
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

const mockSession = { tenantId: '' }

jest.mock('@/lib/db', () => ({
  withAuthTenant: jest.fn(
    async (callback: (session: unknown, db: unknown) => Promise<unknown>) =>
      callback(
        {
          user: {
            id: '55555555-5555-4555-8555-55555555555a',
            email: 'owner@example.com',
            name: 'Owner',
            role: 'owner',
            tenantId: mockSession.tenantId,
            tenantSlug: 'audit-shop',
            tenantName: 'Audit Shop',
            businessType: 'retail',
            isSuperAdmin: false,
            isOwner: true,
            mode: 'company',
          },
        },
        getTestDb(),
      ),
  ),
}))

import { GET as getAudit } from '@/app/api/accounting/audit/route'

const TENANT_A = '11111111-1111-4111-8111-11111111111a'
const TENANT_B = '22222222-2222-4222-8222-22222222222b'
const TENANT_C = '33333333-3333-4333-8333-33333333333c'
const ACTIVITY_ID = '44444444-4444-4444-8444-444444444444'
const BRANCH_ID = '55555555-5555-4555-8555-55555555555b'
const CASH_ACCOUNT_ID = '66666666-6666-4666-8666-666666666666'
const BANK_ACCOUNT_ID = '77777777-7777-4777-8777-777777777777'
const RECEIVABLE_ACCOUNT_ID = '88888888-8888-4888-8888-888888888888'
const PAYABLE_ACCOUNT_ID = '99999999-9999-4999-8999-999999999999'
const INCOME_ACCOUNT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const COGS_ACCOUNT_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const STOCK_ACCOUNT_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const TAX_ACCOUNT_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const SALE_WITHOUT_ENTRIES = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const SECOND_SALE = 'ffffffff-ffff-4fff-8fff-ffffffffffff'
const PURCHASE_WITHOUT_ENTRIES = '12121212-1212-4212-8212-121212121212'
const ORPHANED_VOUCHER_ID = '13131313-1313-4313-8313-131313131313'

/** A request that reads the audit, with or without the contract header. */
function auditRequest(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest('http://localhost/api/accounting/audit', { method: 'GET', headers })
}

/** The checks of a body, by their id. */
function checksById(body: { checks: Array<Record<string, unknown>> }) {
  return Object.fromEntries(body.checks.map(check => [check.id as string, check])) as Record<
    string,
    Record<string, unknown>
  >
}

describe('the contract of the accounting audit (PGlite)', () => {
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
        .map(s => s.trim())
        .filter(s => s.length > 0)

      for (const piece of statements) {
        await pglite.exec(piece)
      }
    }

    testDb = drizzle(fakeClient as never, { schema })
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    mockSession.tenantId = TENANT_A
    await pglite.exec(`
      INSERT INTO tenants (id, name, slug, email, currency)
      VALUES
        ('${TENANT_A}', 'Audit Shop', 'audit-shop', 'owner@example.com', 'KWD'),
        ('${TENANT_B}', 'Quiet Shop', 'quiet-shop', 'quiet@example.com', 'KWD'),
        ('${TENANT_C}', 'Bare Shop', 'bare-shop', 'bare@example.com', 'KWD')
      ON CONFLICT (id) DO NOTHING;

      INSERT INTO activities (id, tenant_id, name, business_type, is_default, is_active)
      VALUES ('${ACTIVITY_ID}', '${TENANT_A}', 'retail', 'retail', true, true)
      ON CONFLICT (id) DO NOTHING;

      INSERT INTO branches (id, tenant_id, activity_id, name, code, is_default, is_active)
      VALUES ('${BRANCH_ID}', '${TENANT_A}', '${ACTIVITY_ID}', 'Main', 'MAIN', true, true)
      ON CONFLICT (id) DO NOTHING;

      INSERT INTO chart_of_accounts
        (id, tenant_id, name, account_number, root_type, account_type, balance)
      VALUES
        ('${CASH_ACCOUNT_ID}', '${TENANT_A}', 'Cash in Hand', '1100', 'asset', 'cash', '100.000'),
        ('${BANK_ACCOUNT_ID}', '${TENANT_A}', 'Bank', '1200', 'asset', 'bank', '0.000'),
        ('${RECEIVABLE_ACCOUNT_ID}', '${TENANT_A}', 'Receivable', '1300', 'asset', 'receivable', '0.000'),
        ('${PAYABLE_ACCOUNT_ID}', '${TENANT_A}', 'Payable', '2000', 'liability', 'payable', '0.000'),
        ('${INCOME_ACCOUNT_ID}', '${TENANT_A}', 'Income', '4000', 'income', 'income_account', '0.000'),
        ('${COGS_ACCOUNT_ID}', '${TENANT_A}', 'Cost of goods sold', '5000', 'expense', 'cost_of_goods_sold', '0.000'),
        ('${STOCK_ACCOUNT_ID}', '${TENANT_A}', 'Stock', '1400', 'asset', 'stock', '0.000'),
        ('${TAX_ACCOUNT_ID}', '${TENANT_A}', 'Tax', '2100', 'liability', 'tax', '0.000')
      ON CONFLICT (id) DO NOTHING;

      INSERT INTO gl_entries
        (id, tenant_id, posting_date, account_id, debit, credit, voucher_type, voucher_id)
      VALUES
        ('14141414-1414-4414-8414-141414141414', '${TENANT_A}', '2026-12-01', '${CASH_ACCOUNT_ID}', '90.000', '0.000', 'journal_entry', '15151515-1515-4515-8515-151515151515'),
        ('16161616-1616-4616-8616-161616161616', '${TENANT_A}', '2026-12-02', '${CASH_ACCOUNT_ID}', '0.000', '50.000', 'sale', '${ORPHANED_VOUCHER_ID}')
      ON CONFLICT (id) DO NOTHING;

      INSERT INTO sales (id, tenant_id, invoice_no, branch_id, status)
      VALUES
        ('${SALE_WITHOUT_ENTRIES}', '${TENANT_A}', 'INV-0001', '${BRANCH_ID}', 'completed'),
        ('${SECOND_SALE}', '${TENANT_A}', 'INV-0002', '${BRANCH_ID}', 'completed')
      ON CONFLICT (id) DO NOTHING;

      INSERT INTO purchases (id, tenant_id, purchase_no, branch_id, status)
      VALUES ('${PURCHASE_WITHOUT_ENTRIES}', '${TENANT_A}', 'PO-0001', '${BRANCH_ID}', 'paid')
      ON CONFLICT (id) DO NOTHING;

      INSERT INTO accounting_settings (
        tenant_id,
        default_cash_account_id,
        default_bank_account_id,
        default_receivable_account_id,
        default_payable_account_id,
        default_income_account_id,
        default_cogs_account_id,
        default_stock_account_id,
        default_tax_account_id,
        auto_post_sales,
        auto_post_purchases
      )
      VALUES (
        '${TENANT_A}',
        NULL,
        NULL,
        '${RECEIVABLE_ACCOUNT_ID}',
        '${PAYABLE_ACCOUNT_ID}',
        '${INCOME_ACCOUNT_ID}',
        '${COGS_ACCOUNT_ID}',
        '${STOCK_ACCOUNT_ID}',
        '${TAX_ACCOUNT_ID}',
        true,
        false
      )
      ON CONFLICT (tenant_id) DO NOTHING;
    `)
  })

  it('answers the default request with the body of the old contract', async () => {
    const response = await getAudit(auditRequest())

    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      checks: Array<Record<string, unknown>>
      summary: Record<string, unknown>
      auditedAt: string
    }

    expect(body.checks).toHaveLength(7)
    expect(body.summary).toMatchObject({ total: 7 })
    expect(typeof body.auditedAt).toBe('string')

    // The old body names every check and carries no id, no outcome and no
    // typed parameters.
    for (const check of body.checks) {
      expect(Object.keys(check).sort()).toEqual(
        expect.arrayContaining(['message', 'name', 'status']),
      )
      expect(check.id).toBeUndefined()
      expect(check.outcome).toBeUndefined()
      expect(check.params).toBeUndefined()
    }

    const balance = body.checks.find(check => check.name === 'Debit/Credit Balance')
    expect(balance?.status).toBe('fail')
    expect(String(balance?.message)).toMatch(/^IMBALANCED by/)
    expect(balance?.details).toEqual({ totalDebit: 90, totalCredit: 50, imbalance: 40 })

    // The old body keeps the English labels of the missing accounts.
    const configuration = body.checks.find(check => check.name === 'System Account Configuration')
    expect(configuration?.message).toBe('Missing: Cash, Bank')
    expect(configuration?.details).toMatchObject({
      autoPostSales: true,
      autoPostPurchases: false,
      missing: ['Cash', 'Bank'],
    })
  })

  it('adds the id, the outcome and the typed parameters to the request that opts in', async () => {
    const response = await getAudit(auditRequest({ 'X-PosPay-Error-Contract': '1' }))

    expect(response.status).toBe(200)
    expect(response.headers.get('Vary')).toBe('X-PosPay-Error-Contract')

    const body = (await response.json()) as { checks: Array<Record<string, unknown>> }
    const checks = checksById(body)

    expect(Object.keys(checks).sort()).toEqual([
      'accountBalanceConsistency',
      'costCenterCoverageSales',
      'debitCreditBalance',
      'orphanedGlEntries',
      'systemAccountConfiguration',
      'unpostedPurchases',
      'unpostedSales',
    ])

    expect(checks.debitCreditBalance.outcome).toBe('imbalanced')
    expect(checks.debitCreditBalance.params).toEqual({
      totalDebit: '90.000',
      totalCredit: '50.000',
      imbalance: '40.000',
    })

    expect(checks.accountBalanceConsistency.outcome).toBe('balanceDrift')
    expect(checks.accountBalanceConsistency.params).toMatchObject({ driftCount: 1 })
    expect(
      (checks.accountBalanceConsistency.params as { driftRows: Array<Record<string, unknown>> })
        .driftRows[0],
    ).toEqual({
      accountNumber: '1100',
      name: 'Cash in Hand',
      runningBalance: '100.000',
      calculatedBalance: '40.000',
      drift: '60.000',
    })

    expect(checks.unpostedSales.outcome).toBe('missingEntries')
    expect(checks.unpostedSales.params).toEqual({ count: 2 })
    expect(checks.unpostedPurchases.outcome).toBe('missingEntries')
    expect(checks.unpostedPurchases.params).toEqual({ count: 1 })

    expect(checks.systemAccountConfiguration.outcome).toBe('missingAccounts')
    expect(checks.systemAccountConfiguration.params).toEqual({
      missingAccountIds: ['cash', 'bank'],
      autoPostSales: true,
      autoPostPurchases: false,
    })

    expect(checks.costCenterCoverageSales.outcome).toBe('coverage')
    expect(checks.costCenterCoverageSales.params).toEqual({
      percent: 0,
      assigned: 0,
      total: 2,
    })

    expect(checks.orphanedGlEntries.outcome).toBe('orphansFound')
    expect(checks.orphanedGlEntries.params).toEqual({
      total: 1,
      entries: [{ voucherType: 'sale', count: 1 }],
    })

    // The legacy fields travel beside the new ones.
    expect(checks.debitCreditBalance.name).toBe('Debit/Credit Balance')
    expect(checks.debitCreditBalance.status).toBe('fail')
    expect(checks.systemAccountConfiguration.details).toMatchObject({
      missing: ['Cash', 'Bank'],
    })
  })

  it('answers an unsupported contract version with the body of the old contract', async () => {
    const response = await getAudit(auditRequest({ 'X-PosPay-Error-Contract': '2' }))

    const body = (await response.json()) as { checks: Array<Record<string, unknown>> }
    expect(body.checks[0].id).toBeUndefined()
    // Both representations declare the header they vary by, so a cache never
    // serves one of them to a client that asked for the other.
    expect(response.headers.get('Vary')).toBe('X-PosPay-Error-Contract')
  })

  it('answers the checks of a company without transactions with the outcomes of an empty company', async () => {
    mockSession.tenantId = TENANT_B
    await pglite.exec(`
      INSERT INTO accounting_settings (
        tenant_id,
        default_cash_account_id,
        default_bank_account_id,
        default_receivable_account_id,
        default_payable_account_id,
        default_income_account_id,
        default_cogs_account_id,
        default_stock_account_id,
        default_tax_account_id,
        auto_post_sales,
        auto_post_purchases
      )
      VALUES (
        '${TENANT_B}',
        '${CASH_ACCOUNT_ID}',
        '${BANK_ACCOUNT_ID}',
        '${RECEIVABLE_ACCOUNT_ID}',
        '${PAYABLE_ACCOUNT_ID}',
        '${INCOME_ACCOUNT_ID}',
        '${COGS_ACCOUNT_ID}',
        '${STOCK_ACCOUNT_ID}',
        '${TAX_ACCOUNT_ID}',
        true,
        true
      )
      ON CONFLICT (tenant_id) DO NOTHING;
    `)

    const response = await getAudit(auditRequest({ 'X-PosPay-Error-Contract': '1' }))
    const body = (await response.json()) as { checks: Array<Record<string, unknown>> }
    const checks = checksById(body)

    expect(checks.debitCreditBalance.outcome).toBe('balanced')
    expect(checks.debitCreditBalance.params).toEqual({
      totalDebit: '0.000',
      totalCredit: '0.000',
      imbalance: '0.000',
    })
    expect(checks.accountBalanceConsistency.outcome).toBe('balancesMatch')
    expect(checks.unpostedSales.outcome).toBe('allPosted')
    expect(checks.unpostedSales.params).toEqual({ count: 0 })
    expect(checks.unpostedPurchases.outcome).toBe('allPosted')
    expect(checks.systemAccountConfiguration.outcome).toBe('configured')
    expect(checks.systemAccountConfiguration.params).toEqual({
      missingAccountIds: [],
      autoPostSales: true,
      autoPostPurchases: true,
    })
    // A company without sales has every sale covered.
    expect(checks.costCenterCoverageSales.params).toEqual({
      percent: 100,
      assigned: 0,
      total: 0,
    })
    expect(checks.orphanedGlEntries.outcome).toBe('noOrphans')
  })

  it('names the missing settings of a company that has none', async () => {
    mockSession.tenantId = TENANT_C

    const response = await getAudit(auditRequest({ 'X-PosPay-Error-Contract': '1' }))
    const body = (await response.json()) as { checks: Array<Record<string, unknown>> }
    const checks = checksById(body)

    expect(checks.systemAccountConfiguration.outcome).toBe('noSettings')
    expect(checks.systemAccountConfiguration.status).toBe('fail')
    expect(checks.systemAccountConfiguration.message).toBe(
      'No accounting settings found. Run setup wizard.',
    )
  })

  it('names the failure of a check that could not run', async () => {
    // The settings of the company are out of reach for this run, so the check
    // of the configuration fails on its own.
    await pglite.exec('ALTER TABLE accounting_settings RENAME TO accounting_settings_hidden')

    try {
      const response = await getAudit(auditRequest({ 'X-PosPay-Error-Contract': '1' }))
      const body = (await response.json()) as { checks: Array<Record<string, unknown>> }
      const checks = checksById(body)

      expect(checks.systemAccountConfiguration.outcome).toBe('checkFailed')
      expect(checks.systemAccountConfiguration.status).toBe('fail')
      expect(checks.systemAccountConfiguration.message).toBe('Failed to check')
      // The other checks keep their own outcome.
      expect(checks.debitCreditBalance.outcome).toBe('imbalanced')
    } finally {
      await pglite.exec('ALTER TABLE accounting_settings_hidden RENAME TO accounting_settings')
    }
  })

  it('answers a request without a session with the refusal of the contract', async () => {
    const { withAuthTenant } = await import('@/lib/db')
    const mocked = withAuthTenant as jest.Mock
    mocked.mockResolvedValueOnce(null)

    const response = await getAudit(auditRequest({ 'X-PosPay-Error-Contract': '1' }))

    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({
      error: 'Unauthorized',
      issue: { code: 'UNAUTHORIZED' },
    })
  })
})
