/**
 * The one lock order of the billing paths.
 *
 * Every path that locks the billing tables locks them in this order:
 *
 *   accounts -> subscriptions -> tenants -> pending_companies ->
 *   gateway_transactions -> payment_deposits -> sales -> customers -> payments
 *
 * Two paths that take two of these locks in a different order can deadlock.
 * PostgreSQL then cancels one of the transactions, and a payment that was
 * already taken leaves the customer without a plan until a later confirmation
 * arrives. The subscription cron locks the subscription and then the tenant,
 * while the card confirmation locked the tenant and then the subscription:
 * that is exactly the pair that deadlocked.
 *
 * This test reads the sources of the paths and fails when one of them locks a
 * table before a table that comes earlier in the order. It looks at the
 * explicit locks (`FOR UPDATE` and `.for('update')`), because those are the
 * locks a path waits for; a plain UPDATE of a row the transaction already
 * holds the lock of waits for nothing.
 */
import fs from 'node:fs'
import path from 'node:path'

/** The order every billing path has to follow. */
const EXPECTED_LOCK_ORDER = [
  'accounts',
  'subscriptions',
  'tenants',
  'pending_companies',
  'gateway_transactions',
  'payment_deposits',
  'sales',
  'customers',
  'payments',
] as const

type BillingTable = (typeof EXPECTED_LOCK_ORDER)[number]

/** The paths that lock the billing tables, and what each of them is. */
const LOCKED_PATHS: ReadonlyArray<{ file: string; what: string }> = [
  { file: 'src/lib/payments/gateways/webhook.ts', what: 'the card confirmation' },
  { file: 'src/lib/billing/activate-company.ts', what: 'the activation of a company' },
  {
    file: 'src/lib/billing/payment-crossing.ts',
    what: 'the crossing of a card payment and a bank deposit',
  },
  {
    file: 'src/app/api/sys-control/payments/[id]/route.ts',
    what: 'the approval of a bank deposit',
  },
  { file: 'src/app/api/cron/enforce-subscriptions/route.ts', what: 'the subscription cron' },
  { file: 'src/lib/billing/delete-tenant.ts', what: 'the delete of a company' },
  { file: 'src/app/api/account/companies/route.ts', what: 'the delete of a company (route)' },
  {
    file: 'src/app/api/sys-control/subscriptions/[id]/route.ts',
    what: 'the admin edit of a subscription',
  },
  {
    file: 'src/lib/payments/gateways/tenant-sale-payment.ts',
    what: 'the application of an online payment to a sale',
  },
  {
    file: 'src/lib/billing/pending-checkout-guard.ts',
    what: 'the guard of a new checkout',
  },
  {
    file: 'src/app/api/sales/[id]/payments/route.ts',
    what: 'the payment of a sale taken at the counter',
  },
]

/** The spellings of the tables in the sources, and the table they name. */
const TABLE_NAMES: ReadonlyArray<{ pattern: RegExp; table: BillingTable }> = [
  { pattern: /\baccounts\b/, table: 'accounts' },
  { pattern: /\bsubscriptions\b/, table: 'subscriptions' },
  { pattern: /\btenants\b/, table: 'tenants' },
  { pattern: /\bpending_companies\b|\bpendingCompanies\b/, table: 'pending_companies' },
  {
    pattern: /\bgateway_transactions\b|\bgatewayTransactions\b/,
    table: 'gateway_transactions',
  },
  {
    pattern: /\bpayment_deposits\b|\bpaymentDeposits\b/,
    table: 'payment_deposits',
  },
  { pattern: /\bsales\b/, table: 'sales' },
  { pattern: /\bcustomers\b/, table: 'customers' },
  { pattern: /\bpayments\b/, table: 'payments' },
]

/** The comments of a source, so a word in a comment is never read as a table. */
function withoutComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
}

/**
 * The table every explicit lock of a source belongs to.
 *
 * The table of a lock is the table of the statement it belongs to: the last
 * `.from(...)`, `FROM ...` or `UPDATE ...` before the lock.
 */
function lockedTables(source: string): BillingTable[] {
  const text = withoutComments(source)
  const markers: number[] = []
  const patterns = [/\.for\(\s*['"]update['"]\s*\)/g, /\bFOR\s+UPDATE\b/gi]
  for (const pattern of patterns) {
    let match: RegExpExecArray | null
    while ((match = pattern.exec(text)) !== null) {
      markers.push(match.index)
    }
  }
  markers.sort((a, b) => a - b)

  const tables: BillingTable[] = []
  for (const marker of markers) {
    const before = text.slice(0, marker)
    // The table of the statement the lock belongs to.
    const sources = [
      ...before.matchAll(/\.from\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*\)/g),
      ...before.matchAll(/\bFROM\s+([A-Za-z_][A-Za-z0-9_]*)/gi),
      ...before.matchAll(/\bUPDATE\s+([A-Za-z_][A-Za-z0-9_]*)/gi),
    ]
    let last: { index: number; name: string } | null = null
    for (const found of sources) {
      const index = found.index ?? 0
      if (!last || index > last.index) {
        last = { index, name: found[1] }
      }
    }
    if (!last) continue
    const named = TABLE_NAMES.find((entry) => entry.pattern.test(last.name))
    if (named) tables.push(named.table)
  }
  return tables
}

describe('the lock order of the billing paths', () => {
  it('declares the same order in the source of the order itself', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const lockOrder = require('@/lib/billing/lock-order') as {
      BILLING_LOCK_ORDER: readonly string[]
    }
    expect([...lockOrder.BILLING_LOCK_ORDER]).toEqual([...EXPECTED_LOCK_ORDER])
  })

  test.each(LOCKED_PATHS)('$what locks the tables in the one order ($file)', ({ file }) => {
    const source = fs.readFileSync(path.join(process.cwd(), file), 'utf8')
    const tables = lockedTables(source)

    // The path has to say which order it follows, so the next reader does not
    // have to guess it.
    expect(source.toLowerCase()).toContain('lock order')

    let previous = -1
    for (const table of tables) {
      const index = EXPECTED_LOCK_ORDER.indexOf(table)
      expect(index).toBeGreaterThanOrEqual(0)
      expect(index).toBeGreaterThanOrEqual(previous)
      previous = index
    }
  })
})
