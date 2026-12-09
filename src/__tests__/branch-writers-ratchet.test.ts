/** @jest-environment node */
import fs from 'node:fs'
import path from 'node:path'

const REPO_ROOT = path.resolve(__dirname, '../..')
const SCAN_ROOTS = ['src', 'scripts']

/**
 * The branch-stamped tables of station 1.8 (spec section 4). Every insert of
 * one of them has to be known here, so a new writer cannot slip in without a
 * branch stamp.
 */
const TARGET_TABLES: Record<string, { table: string; stamps: string[] }> = {
  sales: { table: 'sales', stamps: ['branchId'] },
  heldSales: { table: 'held_sales', stamps: ['branchId'] },
  payments: { table: 'payments', stamps: ['branchId'] },
  refunds: { table: 'refunds', stamps: ['branchId'] },
  posOpeningEntries: { table: 'pos_opening_entries', stamps: ['branchId'] },
  posClosingEntries: { table: 'pos_closing_entries', stamps: ['branchId'] },
  stockMovements: { table: 'stock_movements', stamps: ['branchId'] },
  stockTransfers: { table: 'stock_transfers', stamps: ['fromBranchId', 'toBranchId'] },
  purchaseOrders: { table: 'purchase_orders', stamps: ['branchId'] },
  purchases: { table: 'purchases', stamps: ['branchId'] },
  workOrders: { table: 'work_orders', stamps: ['branchId'] },
  restaurantOrders: { table: 'restaurant_orders', stamps: ['branchId'] },
  appointments: { table: 'appointments', stamps: ['branchId'] },
  dayEndSessions: { table: 'day_end_sessions', stamps: ['branchId'] },
  warehouses: { table: 'warehouses', stamps: ['branchId'] },
  posProfiles: { table: 'pos_profiles', stamps: ['branchId'] },
}

interface WriterEntry {
  file: string
  table: string
  inserts: number
}

/**
 * The ratchet manifest: every file that inserts a branch-stamped table, with
 * the number of inserts it performs. A new file, a removed insert or a changed
 * count fails the ratchet until the manifest is updated on purpose.
 */
const EXPECTED_BRANCH_WRITERS: WriterEntry[] = [
  { file: 'src/app/api/appointments/[id]/route.ts', table: 'work_orders', inserts: 1 },
  { file: 'src/app/api/appointments/route.ts', table: 'appointments', inserts: 2 },
  { file: 'src/app/api/held-sales/route.ts', table: 'held_sales', inserts: 1 },
  { file: 'src/app/api/insurance-estimates/[id]/convert/route.ts', table: 'work_orders', inserts: 1 },
  { file: 'src/app/api/layaways/[id]/complete/route.ts', table: 'payments', inserts: 1 },
  { file: 'src/app/api/layaways/[id]/complete/route.ts', table: 'sales', inserts: 1 },
  { file: 'src/app/api/layaways/[id]/complete/route.ts', table: 'stock_movements', inserts: 1 },
  { file: 'src/app/api/pos-opening-entries/[id]/close/route.ts', table: 'pos_closing_entries', inserts: 1 },
  { file: 'src/app/api/pos-opening-entries/route.ts', table: 'pos_opening_entries', inserts: 1 },
  { file: 'src/app/api/pos-profiles/route.ts', table: 'pos_profiles', inserts: 1 },
  { file: 'src/app/api/purchase-orders/[id]/create-invoice/route.ts', table: 'purchases', inserts: 1 },
  { file: 'src/app/api/purchase-orders/[id]/create-invoice/route.ts', table: 'stock_movements', inserts: 1 },
  { file: 'src/app/api/purchase-orders/[id]/receive/route.ts', table: 'stock_movements', inserts: 1 },
  { file: 'src/app/api/purchase-orders/route.ts', table: 'purchase_orders', inserts: 1 },
  { file: 'src/app/api/purchase-receipts/[id]/route.ts', table: 'stock_movements', inserts: 1 },
  { file: 'src/app/api/purchase-requisitions/[id]/convert-to-po/route.ts', table: 'purchase_orders', inserts: 1 },
  { file: 'src/app/api/purchases/[id]/return/route.ts', table: 'purchases', inserts: 1 },
  { file: 'src/app/api/purchases/[id]/return/route.ts', table: 'stock_movements', inserts: 1 },
  { file: 'src/app/api/purchases/[id]/route.ts', table: 'stock_movements', inserts: 3 },
  { file: 'src/app/api/purchases/route.ts', table: 'purchases', inserts: 1 },
  { file: 'src/app/api/restaurant-orders/[id]/route.ts', table: 'payments', inserts: 1 },
  { file: 'src/app/api/restaurant-orders/[id]/route.ts', table: 'sales', inserts: 1 },
  { file: 'src/app/api/restaurant-orders/[id]/route.ts', table: 'stock_movements', inserts: 1 },
  { file: 'src/app/api/restaurant-orders/route.ts', table: 'restaurant_orders', inserts: 1 },
  { file: 'src/app/api/sales-orders/[id]/create-invoice/route.ts', table: 'sales', inserts: 1 },
  { file: 'src/app/api/sales-orders/[id]/create-invoice/route.ts', table: 'stock_movements', inserts: 1 },
  { file: 'src/app/api/sales/[id]/payments/route.ts', table: 'payments', inserts: 2 },
  { file: 'src/app/api/sales/[id]/route.ts', table: 'stock_movements', inserts: 1 },
  { file: 'src/app/api/sales/route.ts', table: 'payments', inserts: 3 },
  { file: 'src/app/api/sales/route.ts', table: 'refunds', inserts: 1 },
  { file: 'src/app/api/sales/route.ts', table: 'sales', inserts: 1 },
  { file: 'src/app/api/sales/route.ts', table: 'stock_movements', inserts: 1 },
  { file: 'src/app/api/stock-adjustments/bulk/route.ts', table: 'stock_movements', inserts: 1 },
  { file: 'src/app/api/stock-takes/[id]/complete/route.ts', table: 'stock_movements', inserts: 1 },
  { file: 'src/app/api/stock-transfers/[id]/route.ts', table: 'stock_movements', inserts: 4 },
  { file: 'src/app/api/stock-transfers/route.ts', table: 'stock_transfers', inserts: 1 },
  { file: 'src/app/api/supplier-quotations/[id]/convert-to-po/route.ts', table: 'purchase_orders', inserts: 1 },
  { file: 'src/app/api/vehicle-sales/route.ts', table: 'sales', inserts: 1 },
  { file: 'src/app/api/warehouses/[id]/stock/route.ts', table: 'stock_movements', inserts: 1 },
  { file: 'src/app/api/warehouses/route.ts', table: 'warehouses', inserts: 1 },
  { file: 'src/app/api/work-orders/[id]/invoice/route.ts', table: 'payments', inserts: 2 },
  { file: 'src/app/api/work-orders/[id]/invoice/route.ts', table: 'sales', inserts: 1 },
  { file: 'src/app/api/work-orders/[id]/invoice/route.ts', table: 'stock_movements', inserts: 1 },
  { file: 'src/app/api/work-orders/[id]/route.ts', table: 'stock_movements', inserts: 1 },
  { file: 'src/app/api/work-orders/route.ts', table: 'work_orders', inserts: 1 },
  { file: 'src/lib/payments/gateways/tenant-sale-payment.ts', table: 'payments', inserts: 1 },
  { file: 'src/lib/setup/create-seed-data.ts', table: 'pos_profiles', inserts: 2 },
  { file: 'src/lib/setup/create-seed-data.ts', table: 'warehouses', inserts: 3 },
]


/**
 * The paths that write as the system and not as a person.
 *
 * A system path sees every branch of the tenant, so there is no scope to
 * check against: the cron that expires the holds of every tenant and the
 * deletion of a whole tenant are not writes of a person.
 */
const SYSTEM_PATHS: ReadonlySet<string> = new Set([
  'src/app/api/cron/cleanup-held-sales/route.ts',
  'src/lib/billing/delete-tenant.ts',
])

interface MutationEntry {
  file: string
  table: string
  mutations: number
}

/**
 * The second manifest of the ratchet: every file that updates or deletes a
 * row of a branch-stamped table, with the number of mutations it performs.
 * A new file, a removed mutation or a changed count fails the ratchet until
 * the manifest is updated on purpose (station 1.9, K6).
 */
const EXPECTED_BRANCH_MUTATIONS: MutationEntry[] = [
  { file: 'src/app/api/accounting/payment-entries/[id]/cancel/route.ts', table: 'purchases', mutations: 1 },
  { file: 'src/app/api/accounting/payment-entries/[id]/cancel/route.ts', table: 'sales', mutations: 1 },
  { file: 'src/app/api/accounting/payment-reconciliation/reconcile/route.ts', table: 'purchases', mutations: 1 },
  { file: 'src/app/api/accounting/payment-reconciliation/reconcile/route.ts', table: 'sales', mutations: 1 },
  { file: 'src/app/api/accounting/payment-reconciliation/unreconcile/route.ts', table: 'purchases', mutations: 1 },
  { file: 'src/app/api/accounting/payment-reconciliation/unreconcile/route.ts', table: 'sales', mutations: 1 },
  { file: 'src/app/api/appointments/[id]/route.ts', table: 'appointments', mutations: 4 },
  { file: 'src/app/api/appointments/[id]/route.ts', table: 'workOrders', mutations: 1 },
  { file: 'src/app/api/branches/[id]/assignments/route.ts', table: 'posProfiles', mutations: 1 },
  { file: 'src/app/api/branches/[id]/assignments/route.ts', table: 'warehouses', mutations: 1 },
  { file: 'src/app/api/held-sales/[id]/route.ts', table: 'heldSales', mutations: 2 },
  { file: 'src/app/api/pos-closing-entries/[id]/route.ts', table: 'posClosingEntries', mutations: 1 },
  { file: 'src/app/api/pos-closing-entries/[id]/route.ts', table: 'posOpeningEntries', mutations: 1 },
  { file: 'src/app/api/pos-opening-entries/[id]/close/route.ts', table: 'posOpeningEntries', mutations: 1 },
  { file: 'src/app/api/pos-opening-entries/[id]/route.ts', table: 'posOpeningEntries', mutations: 1 },
  { file: 'src/app/api/pos-opening-entries/route.ts', table: 'posProfiles', mutations: 1 },
  { file: 'src/app/api/pos-opening-entries/route.ts', table: 'warehouses', mutations: 1 },
  { file: 'src/app/api/pos-profiles/[id]/route.ts', table: 'posProfiles', mutations: 3 },
  { file: 'src/app/api/pos-profiles/route.ts', table: 'posProfiles', mutations: 1 },
  { file: 'src/app/api/purchase-orders/[id]/create-invoice/route.ts', table: 'purchaseOrders', mutations: 1 },
  { file: 'src/app/api/purchase-orders/[id]/items/[itemId]/route.ts', table: 'purchaseOrders', mutations: 1 },
  { file: 'src/app/api/purchase-orders/[id]/items/route.ts', table: 'purchaseOrders', mutations: 2 },
  { file: 'src/app/api/purchase-orders/[id]/receive/route.ts', table: 'purchaseOrders', mutations: 2 },
  { file: 'src/app/api/purchase-orders/[id]/route.ts', table: 'purchaseOrders', mutations: 2 },
  { file: 'src/app/api/purchase-orders/bulk-action/route.ts', table: 'purchaseOrders', mutations: 2 },
  { file: 'src/app/api/purchase-orders/route.ts', table: 'purchaseOrders', mutations: 2 },
  { file: 'src/app/api/purchase-receipts/[id]/route.ts', table: 'purchaseOrders', mutations: 1 },
  { file: 'src/app/api/purchase-requisitions/[id]/convert-to-po/route.ts', table: 'purchaseOrders', mutations: 1 },
  { file: 'src/app/api/purchases/[id]/items/[itemId]/route.ts', table: 'purchases', mutations: 2 },
  { file: 'src/app/api/purchases/[id]/items/route.ts', table: 'purchases', mutations: 2 },
  { file: 'src/app/api/purchases/[id]/payments/route.ts', table: 'purchases', mutations: 1 },
  { file: 'src/app/api/purchases/[id]/route.ts', table: 'purchaseOrders', mutations: 1 },
  { file: 'src/app/api/purchases/[id]/route.ts', table: 'purchases', mutations: 4 },
  { file: 'src/app/api/purchases/[id]/route.ts', table: 'stockMovements', mutations: 1 },
  { file: 'src/app/api/purchases/route.ts', table: 'purchases', mutations: 1 },
  { file: 'src/app/api/restaurant-orders/[id]/items/[itemId]/route.ts', table: 'restaurantOrders', mutations: 1 },
  { file: 'src/app/api/restaurant-orders/[id]/items/route.ts', table: 'restaurantOrders', mutations: 1 },
  { file: 'src/app/api/restaurant-orders/[id]/route.ts', table: 'restaurantOrders', mutations: 2 },
  { file: 'src/app/api/sales/[id]/payments/route.ts', table: 'sales', mutations: 1 },
  { file: 'src/app/api/sales/[id]/route.ts', table: 'payments', mutations: 1 },
  { file: 'src/app/api/sales/[id]/route.ts', table: 'sales', mutations: 1 },
  { file: 'src/app/api/sales/route.ts', table: 'heldSales', mutations: 1 },
  { file: 'src/app/api/sales/route.ts', table: 'restaurantOrders', mutations: 1 },
  { file: 'src/app/api/sales/route.ts', table: 'workOrders', mutations: 1 },
  { file: 'src/app/api/stock-transfers/[id]/route.ts', table: 'stockTransfers', mutations: 8 },
  { file: 'src/app/api/warehouses/[id]/route.ts', table: 'posProfiles', mutations: 1 },
  { file: 'src/app/api/warehouses/[id]/route.ts', table: 'warehouses', mutations: 3 },
  { file: 'src/app/api/warehouses/route.ts', table: 'warehouses', mutations: 1 },
  { file: 'src/app/api/work-orders/[id]/invoice/route.ts', table: 'appointments', mutations: 1 },
  { file: 'src/app/api/work-orders/[id]/invoice/route.ts', table: 'workOrders', mutations: 1 },
  { file: 'src/app/api/work-orders/[id]/parts/route.ts', table: 'workOrders', mutations: 1 },
  { file: 'src/app/api/work-orders/[id]/route.ts', table: 'appointments', mutations: 4 },
  { file: 'src/app/api/work-orders/[id]/route.ts', table: 'payments', mutations: 1 },
  { file: 'src/app/api/work-orders/[id]/route.ts', table: 'sales', mutations: 1 },
  { file: 'src/app/api/work-orders/[id]/route.ts', table: 'workOrders', mutations: 2 },
  { file: 'src/app/api/work-orders/[id]/services/route.ts', table: 'workOrders', mutations: 1 },
  { file: 'src/lib/accounting/payment-entry.ts', table: 'purchases', mutations: 1 },
  { file: 'src/lib/accounting/payment-entry.ts', table: 'sales', mutations: 1 },
  // The payment of the customer is applied to the sale: the sale is paid in
  // the same transaction as the payment row.
  { file: 'src/lib/payments/gateways/tenant-sale-payment.ts', table: 'sales', mutations: 1 },
  { file: 'src/lib/setup/create-seed-data.ts', table: 'posProfiles', mutations: 2 },
  { file: 'src/lib/setup/create-seed-data.ts', table: 'warehouses', mutations: 1 },
]

const MUTATION_PATTERN = /\.(update|delete)\(\s*([A-Za-z_][A-Za-z0-9_]*)/g

/**
 * The calls that check the branch of a row against the scope of the person.
 * A writer that has none of them writes a branch it may not write.
 */
const SCOPE_CHECK_MARKERS = [
  'requireBranchAccess(',
  'assertRowInScope(',
  'assertRowFoundInScope(',
  'visibleRow(',
]

const INSERT_PATTERN = /\.insert\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*\)/g
const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs']

/** The text between `values(` and its matching closing parenthesis. */
function valuesPayload(content: string, insertIndex: number): string {
  const valuesIndex = content.indexOf('.values(', insertIndex)
  if (valuesIndex === -1) return ''
  const open = content.indexOf('(', valuesIndex)
  if (open === -1) return ''
  let depth = 0
  for (let i = open; i < content.length; i += 1) {
    const char = content[i]
    if (char === "'" || char === '"' || char === '`') {
      const quote = char
      i += 1
      while (i < content.length) {
        if (content[i] === '\\') {
          i += 2
          continue
        }
        if (content[i] === quote) break
        i += 1
      }
      continue
    }
    if (char === '(') depth += 1
    else if (char === ')') {
      depth -= 1
      if (depth === 0) return content.slice(open + 1, i)
    }
  }
  return content.slice(open + 1)
}

function collectSourceFiles(dir: string): string[] {
  const results: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules' || entry.name === 'drizzle') continue
      results.push(...collectSourceFiles(path.join(dir, entry.name)))
    } else if (entry.isFile() && SOURCE_EXTENSIONS.includes(path.extname(entry.name))) {
      if (/\.(test|spec)\./.test(entry.name)) continue
      results.push(path.join(dir, entry.name))
    }
  }
  return results
}

interface Discovery {
  entries: WriterEntry[]
  unstamped: string[]
}

/** The stamps the payload of an insert does not name. */
function missingStamps(payload: string, stamps: string[]): string[] {
  return stamps.filter((stamp) => !new RegExp(`(^|[^\\w$])${stamp}\\s*[:,]`).test(payload))
}

function discoverWriters(): Discovery {
  const entries: WriterEntry[] = []
  const unstamped: string[] = []

  for (const root of SCAN_ROOTS) {
    const rootDir = path.join(REPO_ROOT, root)
    if (!fs.existsSync(rootDir)) continue

    for (const filePath of collectSourceFiles(rootDir)) {
      const content = fs.readFileSync(filePath, 'utf8')
      const relPath = path.relative(REPO_ROOT, filePath).replace(/\\/g, '/')

      let match: RegExpExecArray | null
      INSERT_PATTERN.lastIndex = 0
      while ((match = INSERT_PATTERN.exec(content)) !== null) {
        const identifier = match[1]
        const target = TARGET_TABLES[identifier]
        if (!target) continue

        const payload = valuesPayload(content, match.index)
        const missing = missingStamps(payload, target.stamps)
        if (missing.length > 0) {
          unstamped.push(`${relPath} -> ${target.table} (missing ${missing.join(', ')})`)
        }

        const existing = entries.find((entry) => entry.file === relPath && entry.table === target.table)
        if (existing) existing.inserts += 1
        else entries.push({ file: relPath, table: target.table, inserts: 1 })
      }
    }
  }

  entries.sort((a, b) => (a.file === b.file ? a.table.localeCompare(b.table) : a.file.localeCompare(b.file)))
  return { entries, unstamped }
}

/** The problems between the manifest and what the sources really do. */
function compareWriters(expected: WriterEntry[], discovered: WriterEntry[]): string[] {
  const problems: string[] = []

  for (const entry of discovered) {
    const match = expected.find((item) => item.file === entry.file && item.table === entry.table)
    if (!match) {
      problems.push(`New branch writer not in the manifest: ${entry.file} -> ${entry.table}`)
      continue
    }
    if (match.inserts !== entry.inserts) {
      problems.push(
        `Insert count changed for ${entry.file} -> ${entry.table}: manifest ${match.inserts}, found ${entry.inserts}`,
      )
    }
  }

  for (const entry of expected) {
    const match = discovered.find((item) => item.file === entry.file && item.table === entry.table)
    if (!match) {
      problems.push(`Stale manifest entry, no insert found: ${entry.file} -> ${entry.table}`)
    }
  }

  return problems
}


interface MutationDiscovery {
  entries: MutationEntry[]
}

function discoverMutations(): MutationDiscovery {
  const entries: MutationEntry[] = []

  for (const root of SCAN_ROOTS) {
    const rootDir = path.join(REPO_ROOT, root)
    if (!fs.existsSync(rootDir)) continue

    for (const filePath of collectSourceFiles(rootDir)) {
      const content = fs.readFileSync(filePath, 'utf8')
      const relPath = path.relative(REPO_ROOT, filePath).replace(/\\/g, '/')
      if (SYSTEM_PATHS.has(relPath)) continue

      let match: RegExpExecArray | null
      MUTATION_PATTERN.lastIndex = 0
      while ((match = MUTATION_PATTERN.exec(content)) !== null) {
        const identifier = match[2]
        if (!TARGET_TABLES[identifier]) continue

        const existing = entries.find(
          (entry) => entry.file === relPath && entry.table === identifier,
        )
        if (existing) existing.mutations += 1
        else entries.push({ file: relPath, table: identifier, mutations: 1 })
      }
    }
  }

  entries.sort((a, b) => (a.file === b.file ? a.table.localeCompare(b.table) : a.file.localeCompare(b.file)))
  return { entries }
}

/** The problems between the manifest and what the sources really do. */
function compareMutations(expected: MutationEntry[], discovered: MutationEntry[]): string[] {
  const problems: string[] = []

  for (const entry of discovered) {
    const match = expected.find((item) => item.file === entry.file && item.table === entry.table)
    if (!match) {
      problems.push(`New branch mutation not in the manifest: ${entry.file} -> ${entry.table}`)
      continue
    }
    if (match.mutations !== entry.mutations) {
      problems.push(
        `Mutation count changed for ${entry.file} -> ${entry.table}: manifest ${match.mutations}, found ${entry.mutations}`,
      )
    }
  }

  for (const entry of expected) {
    const match = discovered.find((item) => item.file === entry.file && item.table === entry.table)
    if (!match) {
      problems.push(`Stale manifest entry, no mutation found: ${entry.file} -> ${entry.table}`)
    }
  }

  return problems
}

describe('branch writers ratchet (station 1.8, spec K4)', () => {
  it('every insert of a branch-stamped table is in the manifest, with the right count', () => {
    const { entries } = discoverWriters()
    const problems = compareWriters(EXPECTED_BRANCH_WRITERS, entries)

    if (problems.length > 0) {
      throw new Error(
        [
          'Branch writer ratchet failed.',
          ...problems,
          'How to add a new branch writer:',
          '  1. Stamp the insert with the branch of the operation (resolveBranch, never a client branch id).',
          '  2. Insert through the typed payload helper of src/lib/branches/inserts.ts.',
          '  3. Add { file, table, inserts } to EXPECTED_BRANCH_WRITERS in src/__tests__/branch-writers-ratchet.test.ts.',
        ].join('\n'),
      )
    }

    expect(entries).toEqual(EXPECTED_BRANCH_WRITERS)
  })

  it('every insert of a branch-stamped table names its branch stamp', () => {
    const { unstamped } = discoverWriters()

    if (unstamped.length > 0) {
      throw new Error(
        ['Branch stamp ratchet failed.', ...unstamped.map((entry) => `  ${entry}`)].join('\n'),
      )
    }

    expect(unstamped).toEqual([])
  })

  it('has no day_end_sessions writer yet', () => {
    const { entries } = discoverWriters()
    const dayEndWriters = entries.filter((entry) => entry.table === 'day_end_sessions')

    expect(dayEndWriters).toEqual([])
    expect(EXPECTED_BRANCH_WRITERS.filter((entry) => entry.table === 'day_end_sessions')).toEqual([])
  })

  it('fails when a known file gets an extra insert', () => {
    const { entries } = discoverWriters()
    const target = entries.find((entry) => entry.file === 'src/app/api/purchases/route.ts' && entry.table === 'purchases')
    expect(target).toBeDefined()

    const tampered: WriterEntry[] = entries.map((entry) =>
      entry === target ? { ...entry, inserts: entry.inserts + 1 } : entry,
    )

    const problems = compareWriters(EXPECTED_BRANCH_WRITERS, tampered)

    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('src/app/api/purchases/route.ts -> purchases')
    expect(problems[0]).toContain('Insert count changed')
  })

  it('fails when a transfer payload misses one end', () => {
    const payload = '{ tenantId: "t", fromBranchId: "b1", status: "draft" }'

    expect(missingStamps(payload, ['fromBranchId', 'toBranchId'])).toEqual(['toBranchId'])
    expect(missingStamps('{ fromBranchId: "b1", toBranchId: "b2" }', ['fromBranchId', 'toBranchId'])).toEqual([])
  })

  it('fails when a file is missing from the manifest', () => {
    const { entries } = discoverWriters()
    const shortened = EXPECTED_BRANCH_WRITERS.filter(
      (entry) => !(entry.file === 'src/app/api/stock-transfers/route.ts' && entry.table === 'stock_transfers'),
    )

    const problems = compareWriters(shortened, entries)

    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('src/app/api/stock-transfers/route.ts -> stock_transfers')
    expect(problems[0]).toContain('New branch writer not in the manifest')
  })
})

describe('branch scope ratchet (station 1.9, spec K6 and K7)', () => {
  it('every update or delete of a branch-stamped table is in the manifest, with the right count', () => {
    const { entries } = discoverMutations()
    const problems = compareMutations(EXPECTED_BRANCH_MUTATIONS, entries)

    if (problems.length > 0) {
      throw new Error(
        [
          'Branch mutation ratchet failed.',
          ...problems,
          'How to add a new branch mutation:',
          '  1. Read the branch of the row in the same transaction.',
          '  2. Check it with requireBranchAccess, assertRowInScope or visibleRow.',
          '  3. Add { file, table, mutations } to EXPECTED_BRANCH_MUTATIONS.',
        ].join('\n'),
      )
    }

    expect(entries).toEqual(EXPECTED_BRANCH_MUTATIONS)
  })

  it('every writer of a branch-stamped row checks the branch scope', () => {
    const files = new Set<string>()
    for (const entry of EXPECTED_BRANCH_WRITERS) files.add(entry.file)
    for (const entry of EXPECTED_BRANCH_MUTATIONS) files.add(entry.file)

    const missing: string[] = []
    for (const file of files) {
      const content = fs.readFileSync(path.join(REPO_ROOT, file), 'utf8')
      if (!SCOPE_CHECK_MARKERS.some((marker) => content.includes(marker))) {
        missing.push(file)
      }
    }

    if (missing.length > 0) {
      throw new Error(
        [
          'Branch scope ratchet failed: these writers touch a branch-stamped row',
          'without checking the branch against the scope of the person.',
          ...missing.map((file) => `  ${file}`),
        ].join('\n'),
      )
    }

    expect(missing).toEqual([])
  })

  it('lifts the branch scope in one helper and the two sale paths only', () => {
    const callers: string[] = []
    for (const root of SCAN_ROOTS) {
      const rootDir = path.join(REPO_ROOT, root)
      if (!fs.existsSync(rootDir)) continue
      for (const filePath of collectSourceFiles(rootDir)) {
        const content = fs.readFileSync(filePath, 'utf8')
        if (content.includes('withScopeElevated')) {
          callers.push(path.relative(REPO_ROOT, filePath).replace(/\\/g, '/'))
        }
      }
    }

    // Station 1.9, K7: the elevation exists for the two reads that need the
    // rows of another branch: the return path of the sale route (the origin
    // of the return and the returns already posted against it) and the void
    // path of the sale route (the returns already posted against the invoice
    // that is voided, which may live in another branch). No other path may
    // lift the scope.
    expect(callers.sort()).toEqual([
      'src/app/api/sales/[id]/route.ts',
      'src/app/api/sales/route.ts',
      'src/lib/branches/scope.ts',
    ])
  })

  it('lifts the branch scope in the return path of the sale route only', () => {
    const content = fs.readFileSync(path.join(REPO_ROOT, 'src/app/api/sales/route.ts'), 'utf8')
    const calls = content.split('withScopeElevated(').length - 1

    expect(calls).toBe(1)
    expect(content).toContain('if (isReturn && returnAgainst) {')
  })

  it('lifts the branch scope in the void path of the sale route only', () => {
    const content = fs.readFileSync(path.join(REPO_ROOT, 'src/app/api/sales/[id]/route.ts'), 'utf8')
    const calls = content.split('withScopeElevated(').length - 1

    expect(calls).toBe(1)
    expect(content).toContain('existingReturns')
  })

  it('defines the elevation helper in one file only', () => {
    const helpers: string[] = []
    for (const root of SCAN_ROOTS) {
      const rootDir = path.join(REPO_ROOT, root)
      if (!fs.existsSync(rootDir)) continue
      for (const filePath of collectSourceFiles(rootDir)) {
        const content = fs.readFileSync(filePath, 'utf8')
        if (content.includes('export async function withScopeElevated')) {
          helpers.push(path.relative(REPO_ROOT, filePath).replace(/\\/g, '/'))
        }
      }
    }

    expect(helpers).toEqual(['src/lib/branches/scope.ts'])
  })
})
