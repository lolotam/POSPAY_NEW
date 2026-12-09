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
 * The locks a path takes through a helper, and the table of each one.
 *
 * A path does not have to write the lock itself: the guard of the checkout
 * asks a helper to lock the account and another one to lock the orders of the
 * gateway. A helper that locks a table is a lock of the path, and the test
 * has to see it.
 */
const HELPER_LOCKS: ReadonlyArray<{ pattern: RegExp; table: BillingTable }> = [
  { pattern: /\blockAccount\s*\(/g, table: 'accounts' },
  {
    // The helper locks the orders of the gateway when it is asked to lock
    // them: the call carries the options of the lock, so the pattern has to
    // read the whole call and not only its first argument.
    pattern: /\blistPendingGatewayCheckouts\([\s\S]{0,200}?lock:\s*true\s*\}\s*\)/g,
    table: 'gateway_transactions',
  },
]

/**
 * The table of the statement a lock belongs to.
 *
 * The table of a lock is the table of the statement it belongs to: the last
 * `.from(...)`, `FROM ...` or `UPDATE ...` before the lock.
 */
function tableOfStatement(before: string): BillingTable | null {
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
  if (!last) return null
  const named = TABLE_NAMES.find((entry) => entry.pattern.test(last.name))
  return named ? named.table : null
}

/**
 * The table every lock of a source belongs to, in the order the locks happen.
 *
 * The locks are the explicit ones (`FOR UPDATE` and `.for('update')`) and the
 * ones a path delegates to a helper.
 */
function lockedTables(source: string): BillingTable[] {
  const text = withoutComments(source)
  const sites: { index: number; table: BillingTable }[] = []

  const markers: number[] = []
  const patterns = [/\.for\(\s*['"]update['"]\s*\)/g, /\bFOR\s+UPDATE\b/gi]
  for (const pattern of patterns) {
    let match: RegExpExecArray | null
    while ((match = pattern.exec(text)) !== null) {
      markers.push(match.index)
    }
  }
  markers.sort((a, b) => a - b)
  for (const marker of markers) {
    const table = tableOfStatement(text.slice(0, marker))
    if (table) sites.push({ index: marker, table })
  }

  for (const helper of HELPER_LOCKS) {
    let match: RegExpExecArray | null
    while ((match = helper.pattern.exec(text)) !== null) {
      sites.push({ index: match.index, table: helper.table })
    }
  }

  sites.sort((a, b) => a.index - b.index)
  return sites.map((site) => site.table)
}

/**
 * The transactions of a source, one block each.
 *
 * The order of the locks is checked inside one transaction: two transactions
 * of the same path take their locks one after the other and never wait for
 * each other, so the order between them is not an order at all.
 */
function transactionBlocks(source: string): string[] {
  const text = withoutComments(source)
  const blocks: string[] = []
  const marker = /\bdb\.transaction\(/g
  let match: RegExpExecArray | null
  let start = 0
  while ((match = marker.exec(text)) !== null) {
    blocks.push(text.slice(start, match.index))
    start = match.index + match[0].length
  }
  blocks.push(text.slice(start))
  return blocks
}

describe('the lock order of the billing paths', () => {
  it('declares the same order in the source of the order itself', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const lockOrder = require('@/lib/billing/lock-order') as {
      BILLING_LOCK_ORDER: readonly string[]
    }
    expect([...lockOrder.BILLING_LOCK_ORDER]).toEqual([...EXPECTED_LOCK_ORDER])
  })

  it('sees the lock of the orders of the gateway in the guard of the checkout', () => {
    // The guard of the checkout reads the open orders under a lock before it
    // writes the new order: the answer of the provider is stale by then, and
    // the lock is what makes the read and the write one thing. A guard that
    // lost that lock would close an order somebody else settled.
    //
    // The test has to see the lock: a lock the test cannot see says nothing
    // about the order of the locks.
    const source = fs.readFileSync(
      path.join(process.cwd(), 'src/lib/billing/pending-checkout-guard.ts'),
      'utf8',
    )
    // The order of the customer is written twice: once when nothing holds
    // the customer, and once when the provider said that the old order can
    // no longer be paid. The second one is the transaction that closes the
    // old orders, and it is the one that has to lock them.
    const writers = transactionBlocks(source).filter((block) =>
      block.includes('insert(gatewayTransactions)'),
    )
    expect(writers.length).toBeGreaterThan(0)
    const writer = writers[writers.length - 1]
    expect(lockedTables(writer)).toContain('gateway_transactions')
  })

  test.each(LOCKED_PATHS)('$what locks the tables in the one order ($file)', ({ file }) => {
    const source = fs.readFileSync(path.join(process.cwd(), file), 'utf8')
    const blocks = transactionBlocks(source)

    // The path has to say which order it follows, so the next reader does not
    // have to guess it.
    expect(source.toLowerCase()).toContain('lock order')

    // The path has to take a lock at all: a path whose locks the test cannot
    // see says nothing about the order, and the test would pass green for a
    // path that locks the wrong table.
    expect(blocks.flatMap((block) => lockedTables(block)).length).toBeGreaterThan(0)

    // Every transaction of the path locks its tables in the one order.
    for (const block of blocks) {
      const tables = lockedTables(block)
      let previous = -1
      for (const table of tables) {
        const index = EXPECTED_LOCK_ORDER.indexOf(table)
        expect(index).toBeGreaterThanOrEqual(0)
        expect(index).toBeGreaterThanOrEqual(previous)
        previous = index
      }
    }
  })
})
