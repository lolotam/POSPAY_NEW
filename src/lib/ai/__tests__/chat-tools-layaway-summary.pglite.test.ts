/** @jest-environment node */

/**
 * The payment method tool of the chat agent and the summary of a layaway.
 *
 * The tool `get_payment_method_breakdown` of `src/lib/ai/chat-tools.ts` reads
 * the money of a day twice: once in the receipts of the day (the tenders), and
 * once in the summaries of the layaways of the day.
 *
 * A summary is NOT a tender. The money of a layaway came in through its
 * instalments, and the completion of the contract takes no money at all, so the
 * summary row is replaced by the receipts it stands for: the money of a
 * layaway is counted once, by the receipt that brought it in.
 *
 * This suite proves two things on a real database (PGlite, the migrations of
 * the repository replayed):
 *
 * - the instalments of a completed layaway are the money of the report (4.000
 *   in cash and 6.000 on a card): the summary row of the contract is not a
 *   tender of its own, so the report of the day carries two lines (cash and
 *   card), never one line of 10.000;
 *
 * - three rows that must be IGNORED leave the report exactly as it was: a
 *   voided summary row, a summary row on a return sale, and the summary row of
 *   another company.
 *
 * The rows of the other company are written on a connection where the RLS
 * policies of the database do not hide them (PGlite runs as the owner of the
 * tables, and the policies of the money tables are applied by hand, outside the
 * journal of the migrations), so the filter of the company in the query of the
 * tool is the only thing that keeps them out of the report.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { sql } from 'drizzle-orm'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType

jest.mock('@/lib/db/pool', () => {
  const makePool = () => {
    const pool = pgliteAsPool(pglite)
    return {
      ...pool,
      query: async (
        q: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        v?: unknown[],
      ) => (await pool.connect()).query(q, v),
    }
  }
  return {
    getSharedPool: makePool,
    getTenantPool: makePool,
    closeSharedPool: jest.fn(),
  }
})

// The session of the company is not part of what this suite proves: the tool
// is called directly, with the scope of the company and its tenant.
jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(async () => null),
  resolveUserId: jest.fn(async () => null),
  resolveUserIdRequired: jest.fn(async () => null),
}))

import { closeAllPools, db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { chatTools } from '@/lib/ai/chat-tools'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { layawaySummaryReference } from '@/lib/layaways/summary-reference'

/** The company the tool runs for. */
const TENANT_A = '11111111-1111-4111-8111-1111111111a1'
/** The other company: its rows must never reach the report of the first one. */
const TENANT_B = '22222222-2222-4222-8222-2222222222b1'

const ACTIVITY_A = '33333333-3333-4333-8333-3333333333a1'
const ACTIVITY_B = '33333333-3333-4333-8333-3333333333b1'
const BRANCH_A = '44444444-4444-4444-8444-4444444444a1'
const WAREHOUSE_A = '55555555-5555-4555-8555-5555555555a1'
const USER_A = '66666666-6666-4666-8666-6666666666a1'
const CUSTOMER_A = '77777777-7777-4777-8777-7777777777a1'

const BRANCH_B = '88888888-8888-4888-8888-8888888888b1'
const USER_B = '99999999-9999-4999-8999-9999999999b1'
const CUSTOMER_B = 'aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1'

/** The invoice of the layaway that was completed (the money of the report). */
const SALE_A = 'bbbbbbb1-bbbb-4bbb-8bbb-bbbbbbbbbbb1'
/** The invoice of another layaway of the first company. */
const SALE_A_SECOND = 'bbbbbbb1-bbbb-4bbb-8bbb-bbbbbbbbbbb2'
/** The invoice of a return of the first company. */
const SALE_A_RETURN = 'bbbbbbb1-bbbb-4bbb-8bbb-bbbbbbbbbbb3'
/** The invoice of the other company. */
const SALE_B = 'ccccccc1-cccc-4ccc-8ccc-ccccccccccc1'

const LAYAWAY_A = 'ddddddd1-dddd-4ddd-8ddd-ddddddddddd1'
const LAYAWAY_A_SECOND = 'ddddddd1-dddd-4ddd-8ddd-ddddddddddd2'
const LAYAWAY_A_RETURN = 'ddddddd1-dddd-4ddd-8ddd-ddddddddddd3'
const LAYAWAY_B = 'eeeeeee1-eeee-4eee-8eee-eeeeeeeeeee1'

const CURRENCY = 'KWD'

/** The money of the instalments of the layaway of the report. */
const CASH_AMOUNT = '4.000'
const CARD_AMOUNT = '6.000'

/**
 * The lines of the answer of the tool, as the money of the report reads them.
 *
 * The tool answers one line per method of payment: `- cash: 4 (1 transactions)`.
 * The money is a number of the currency of the company (KWD, three decimals),
 * so 4.000 and 6.000 are read back as 4 and 6.
 */
interface BreakdownLine {
  method: string
  total: number
  count: number
}

function parseBreakdown(text: string): BreakdownLine[] {
  const lines: BreakdownLine[] = []
  for (const line of text.split('\n')) {
    const match = /^-\s*(.+?):\s*([\d.,]+)\s*\((\d+)\s+transactions?\)\s*$/.exec(line.trim())
    if (!match) continue
    lines.push({
      method: match[1],
      total: Number(match[2].replace(/,/g, '')),
      count: Number(match[3]),
    })
  }
  return lines
}

/** The tool of the breakdown of the payment methods. */
function paymentTool() {
  const tool = chatTools.find((candidate) => candidate.name === 'get_payment_method_breakdown')
  if (!tool) throw new Error('The tool of the payment methods is missing')
  return tool
}

/** The breakdown of the day of a company, as the tool answers it. */
async function breakdownOf(tenantId: string): Promise<string> {
  return paymentTool().execute(COMPANY_SCOPE, db, { tenantId })
}

/** A company with its branch, its warehouse, its person and its customer. */
async function seedCompany(input: {
  tenantId: string
  slug: string
  activityId: string
  branchId: string
  warehouseId?: string
  userId: string
  customerId: string
}): Promise<void> {
  await db.insert(schema.tenants).values({
    id: input.tenantId,
    name: input.slug,
    slug: input.slug,
    email: `${input.slug}@layaway-summary.test`,
    businessType: 'retail',
    currency: CURRENCY,
    timezone: 'UTC',
  })
  await db.insert(schema.activities).values({
    id: input.activityId,
    tenantId: input.tenantId,
    name: 'Main',
    businessType: 'retail',
    isDefault: true,
    isActive: true,
  })
  await db.insert(schema.branches).values({
    id: input.branchId,
    tenantId: input.tenantId,
    activityId: input.activityId,
    name: 'Main Branch',
    code: `BR-${input.slug}`,
    isDefault: true,
    isActive: true,
  })
  if (input.warehouseId) {
    await db.insert(schema.warehouses).values({
      id: input.warehouseId,
      tenantId: input.tenantId,
      branchId: input.branchId,
      name: 'Main Warehouse',
      code: `WH-${input.slug}`,
      isDefault: true,
      isActive: true,
    })
  }
  await db.insert(schema.users).values({
    id: input.userId,
    tenantId: input.tenantId,
    email: `owner-${input.slug}@layaway-summary.test`,
    passwordHash: 'h',
    fullName: 'Owner',
    role: 'owner',
    accessMode: 'company',
    isActive: true,
  })
  await db.insert(schema.customers).values({
    id: input.customerId,
    tenantId: input.tenantId,
    name: `Customer of ${input.slug}`,
    balance: '0.000',
  })
}

/** A contract of a company, completed and paid in full. */
async function seedLayaway(input: {
  id: string
  tenantId: string
  layawayNo: string
  customerId: string
  total: string
  paidAmount: string
  createdBy: string
}): Promise<void> {
  await db.insert(schema.layaways).values({
    id: input.id,
    tenantId: input.tenantId,
    layawayNo: input.layawayNo,
    customerId: input.customerId,
    subtotal: input.total,
    taxAmount: '0.000',
    total: input.total,
    depositAmount: '0.000',
    paidAmount: input.paidAmount,
    balanceDue: '0.000',
    status: 'completed',
    createdBy: input.createdBy,
  })
}

/** The instalments of a contract: the receipts that brought the money in. */
async function seedInstalments(input: {
  tenantId: string
  layawayId: string
  receivedBy: string
  rows: Array<{ amount: string; method: 'cash' | 'card' }>
}): Promise<void> {
  await db.insert(schema.layawayPayments).values(
    input.rows.map((row, index) => ({
      tenantId: input.tenantId,
      layawayId: input.layawayId,
      amount: row.amount,
      paymentMethod: row.method,
      receivedBy: input.receivedBy,
      // The order of the receipts is the order they were taken in.
      createdAt: new Date(Date.now() + index * 1000),
    })),
  )
}

/** The invoice of a completed contract. */
async function seedSale(input: {
  id: string
  tenantId: string
  branchId: string
  warehouseId?: string
  invoiceNo: string
  customerId: string
  total: string
  createdBy: string
  isReturn?: boolean
}): Promise<void> {
  await db.insert(schema.sales).values({
    id: input.id,
    tenantId: input.tenantId,
    branchId: input.branchId,
    warehouseId: input.warehouseId,
    invoiceNo: input.invoiceNo,
    customerId: input.customerId,
    subtotal: input.total,
    taxAmount: '0.000',
    total: input.total,
    paidAmount: input.total,
    paymentMethod: 'card',
    status: 'completed',
    isReturn: input.isReturn ?? false,
    createdBy: input.createdBy,
  })
}

/** A payment row of an invoice. */
async function seedPayment(input: {
  id: string
  tenantId: string
  branchId: string
  saleId: string
  amount: string
  method: 'cash' | 'card'
  reference?: string | null
  receivedBy?: string | null
  voidedAt?: Date | null
}): Promise<void> {
  await db.insert(schema.payments).values({
    id: input.id,
    tenantId: input.tenantId,
    branchId: input.branchId,
    saleId: input.saleId,
    amount: input.amount,
    appliedAmount: input.amount,
    method: input.method,
    reference: input.reference ?? null,
    receivedBy: input.receivedBy ?? null,
    voidedAt: input.voidedAt ?? null,
  })
}

/**
 * The layaway that was completed, with its instalments and its summary row.
 *
 * The summary row carries the marker of the summary (`LAYAWAY_SUMMARY:<no>`)
 * and NO receiver: it is the row of the system, not a receipt of a cashier.
 * The money of the contract is 10.000: 4.000 in cash and 6.000 on a card.
 */
async function seedCompletedLayaway(): Promise<void> {
  await seedLayaway({
    id: LAYAWAY_A,
    tenantId: TENANT_A,
    layawayNo: 'LAY-000701',
    customerId: CUSTOMER_A,
    total: '10.000',
    paidAmount: '10.000',
    createdBy: USER_A,
  })
  await seedInstalments({
    tenantId: TENANT_A,
    layawayId: LAYAWAY_A,
    receivedBy: USER_A,
    rows: [
      { amount: CASH_AMOUNT, method: 'cash' },
      { amount: CARD_AMOUNT, method: 'card' },
    ],
  })
  await seedSale({
    id: SALE_A,
    tenantId: TENANT_A,
    branchId: BRANCH_A,
    warehouseId: WAREHOUSE_A,
    invoiceNo: 'INV-A-001',
    customerId: CUSTOMER_A,
    total: '10.000',
    createdBy: USER_A,
  })
  await seedPayment({
    id: 'fffffff1-ffff-4fff-8fff-fffffffffff1',
    tenantId: TENANT_A,
    branchId: BRANCH_A,
    saleId: SALE_A,
    amount: '10.000',
    method: 'card',
    reference: layawaySummaryReference('LAY-000701'),
    receivedBy: null,
  })
}

/**
 * The case of a voided summary row.
 *
 * Two voided summary rows of the first company are written:
 *
 * - one on the invoice of ANOTHER layaway of the company (`LAY-000702`): a
 *   summary row that was voided is not money that came in, so the report of the
 *   day must not change;
 *
 * - one on the invoice of the layaway of the report (`LAY-000701`): a summary
 *   row that was written twice and voided once. This is where the filter of the
 *   query really bites: a second summary row on the same invoice makes the
 *   summary ambiguous, and the money of the layaway would be lost from the
 *   report (the reader of the money refuses to substitute the instalments of
 *   an invoice that carries two links to the same contract).
 */
async function seedVoidedSummaryRows(): Promise<void> {
  await seedLayaway({
    id: LAYAWAY_A_SECOND,
    tenantId: TENANT_A,
    layawayNo: 'LAY-000702',
    customerId: CUSTOMER_A,
    total: '200.000',
    paidAmount: '200.000',
    createdBy: USER_A,
  })
  await seedInstalments({
    tenantId: TENANT_A,
    layawayId: LAYAWAY_A_SECOND,
    receivedBy: USER_A,
    rows: [
      { amount: '100.000', method: 'cash' },
      { amount: '100.000', method: 'card' },
    ],
  })
  await seedSale({
    id: SALE_A_SECOND,
    tenantId: TENANT_A,
    branchId: BRANCH_A,
    warehouseId: WAREHOUSE_A,
    invoiceNo: 'INV-A-002',
    customerId: CUSTOMER_A,
    total: '200.000',
    createdBy: USER_A,
  })
  // The summary of the second contract, voided: it stands for no money.
  await seedPayment({
    id: 'fffffff1-ffff-4fff-8fff-fffffffffff2',
    tenantId: TENANT_A,
    branchId: BRANCH_A,
    saleId: SALE_A_SECOND,
    amount: '200.000',
    method: 'card',
    reference: layawaySummaryReference('LAY-000702'),
    receivedBy: null,
    voidedAt: new Date(),
  })
  // The summary of the contract of the report, written twice: the second row
  // was voided.
  await seedPayment({
    id: 'fffffff1-ffff-4fff-8fff-fffffffffff3',
    tenantId: TENANT_A,
    branchId: BRANCH_A,
    saleId: SALE_A,
    amount: '10.000',
    method: 'card',
    reference: layawaySummaryReference('LAY-000701'),
    receivedBy: null,
    voidedAt: new Date(),
  })
}

/**
 * The case of a summary row on a return sale.
 *
 * The contract `LAY-000703` was completed for 200.000 (100.000 in cash and
 * 100.000 on a card), and its summary row was written on a RETURN sale of the
 * company. A return is not a sale: the summaries of the day are the summaries
 * of the sales, so the row must be ignored.
 */
async function seedSummaryOnReturnSale(): Promise<void> {
  await seedLayaway({
    id: LAYAWAY_A_RETURN,
    tenantId: TENANT_A,
    layawayNo: 'LAY-000703',
    customerId: CUSTOMER_A,
    total: '200.000',
    paidAmount: '200.000',
    createdBy: USER_A,
  })
  await seedInstalments({
    tenantId: TENANT_A,
    layawayId: LAYAWAY_A_RETURN,
    receivedBy: USER_A,
    rows: [
      { amount: '100.000', method: 'cash' },
      { amount: '100.000', method: 'card' },
    ],
  })
  await seedSale({
    id: SALE_A_RETURN,
    tenantId: TENANT_A,
    branchId: BRANCH_A,
    warehouseId: WAREHOUSE_A,
    invoiceNo: 'INV-A-RETURN',
    customerId: CUSTOMER_A,
    total: '200.000',
    createdBy: USER_A,
    isReturn: true,
  })
  await seedPayment({
    id: 'fffffff1-ffff-4fff-8fff-fffffffffff4',
    tenantId: TENANT_A,
    branchId: BRANCH_A,
    saleId: SALE_A_RETURN,
    amount: '200.000',
    method: 'card',
    reference: layawaySummaryReference('LAY-000703'),
    receivedBy: null,
  })
}

/**
 * The case of another company.
 *
 * The second company has a layaway of its own, with its instalments and its
 * summary row: the money of that company must never reach the report of the
 * first one.
 *
 * The summary row of the second company is written TWICE: once on the invoice
 * of its own contract, and once on the invoice of the layaway of the FIRST
 * company. The second row is the dirty row the filter of the company of the
 * query defends against: the row is visible to the query (the RLS policies do
 * not hide it on this connection), and only the filter of the company keeps it
 * out of the candidates. The foreign key of the database forbids a payment row
 * of one company on an invoice of another company, so the row is written with
 * the check of the foreign keys of the session turned off.
 */
async function seedSummaryRowOfAnotherCompany(): Promise<void> {
  await seedLayaway({
    id: LAYAWAY_B,
    tenantId: TENANT_B,
    layawayNo: 'LAY-000801',
    customerId: CUSTOMER_B,
    total: '10.000',
    paidAmount: '10.000',
    createdBy: USER_B,
  })
  await seedInstalments({
    tenantId: TENANT_B,
    layawayId: LAYAWAY_B,
    receivedBy: USER_B,
    rows: [
      { amount: CASH_AMOUNT, method: 'cash' },
      { amount: CARD_AMOUNT, method: 'card' },
    ],
  })
  await seedSale({
    id: SALE_B,
    tenantId: TENANT_B,
    branchId: BRANCH_B,
    invoiceNo: 'INV-B-001',
    customerId: CUSTOMER_B,
    total: '10.000',
    createdBy: USER_B,
  })
  // The summary of the contract of the second company, on its own invoice.
  await seedPayment({
    id: 'fffffff1-ffff-4fff-8fff-fffffffffff5',
    tenantId: TENANT_B,
    branchId: BRANCH_B,
    saleId: SALE_B,
    amount: '10.000',
    method: 'card',
    reference: layawaySummaryReference('LAY-000801'),
    receivedBy: null,
  })
  // The same summary, written on the invoice of the FIRST company: the row
  // belongs to the second company, so the filter of the company of the query
  // has to leave it out.
  await db.execute(sql`SET session_replication_role = replica`)
  try {
    await seedPayment({
      id: 'fffffff1-ffff-4fff-8fff-fffffffffff6',
      tenantId: TENANT_B,
      branchId: BRANCH_B,
      saleId: SALE_A,
      amount: '10.000',
      method: 'card',
      reference: layawaySummaryReference('LAY-000801'),
      receivedBy: null,
    })
  } finally {
    await db.execute(sql`SET session_replication_role = origin`)
  }
}

/**
 * An ordinary card receipt of the other company, today. The tender query of
 * the tool reads it unless its own tenant filters leave it out (WSR-012).
 */
async function seedReceiptOfAnotherCompany(): Promise<void> {
  await seedSale({
    id: SALE_B,
    tenantId: TENANT_B,
    branchId: BRANCH_B,
    invoiceNo: 'INV-B-002',
    customerId: CUSTOMER_B,
    total: '7.000',
    createdBy: USER_B,
  })
  await seedPayment({
    id: 'fffffff1-ffff-4fff-8fff-fffffffffff9',
    tenantId: TENANT_B,
    branchId: BRANCH_B,
    saleId: SALE_B,
    amount: '7.000',
    method: 'card',
    receivedBy: USER_B,
  })
}

describe('the payment method tool of the chat agent and the summary of a layaway (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    delete process.env.DATABASE_APP_ROLE

    pglite = await createMigratedPglite()

    await seedCompany({
      tenantId: TENANT_A,
      slug: 'layaway-summary-a',
      activityId: ACTIVITY_A,
      branchId: BRANCH_A,
      warehouseId: WAREHOUSE_A,
      userId: USER_A,
      customerId: CUSTOMER_A,
    })
    await seedCompany({
      tenantId: TENANT_B,
      slug: 'layaway-summary-b',
      activityId: ACTIVITY_B,
      branchId: BRANCH_B,
      userId: USER_B,
      customerId: CUSTOMER_B,
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    await db.delete(schema.layawayPayments)
    await db.delete(schema.layaways)
    await db.delete(schema.payments)
    await db.delete(schema.saleItems)
    await db.delete(schema.sales)
  })

  it('counts the instalments of a completed layaway and not its summary row', async () => {
    await seedCompletedLayaway()

    const text = await breakdownOf(TENANT_A)
    const lines = parseBreakdown(text)

    // The money of the layaway is the money of its instalments: 4.000 in cash
    // and 6.000 on a card.
    expect(lines).toHaveLength(2)
    expect(lines.find((line) => line.method === 'cash')).toEqual({ method: 'cash', total: 4, count: 1 })
    expect(lines.find((line) => line.method === 'card')).toEqual({ method: 'card', total: 6, count: 1 })

    // The summary row is not a tender of its own: the report carries the two
    // instalments, never one line of 10.000.
    expect(text).toContain('- cash: 4 (1 transactions)')
    expect(text).toContain('- card: 6 (1 transactions)')
    expect(text).not.toContain('- card: 10')
  })

  it('reads nothing when the company of the tool is unknown (P2)', async () => {
    await seedCompletedLayaway()

    // The tool does not know its company: it reads nothing at all, and it
    // never runs a query without the filter of the company (the money of
    // every company would be in the answer otherwise).
    const text = await breakdownOf('')

    expect(text).toBe('No payment data today.')
    expect(parseBreakdown(text)).toHaveLength(0)
  })

  const ignoredRows: Array<{ name: string; seed: () => Promise<void> }> = [
    {
      name: 'a voided summary row of the company',
      seed: seedVoidedSummaryRows,
    },
    {
      name: 'a summary row on a return sale of the company',
      seed: seedSummaryOnReturnSale,
    },
    {
      name: 'the summary row of another company',
      seed: seedSummaryRowOfAnotherCompany,
    },
    {
      name: 'an ordinary receipt of another company',
      seed: seedReceiptOfAnotherCompany,
    },
  ]

  it.each(ignoredRows)('ignores $name', async ({ seed }) => {
    await seedCompletedLayaway()
    await seed()

    const text = await breakdownOf(TENANT_A)
    const lines = parseBreakdown(text)

    // The report of the company is exactly the report of the layaway that was
    // completed: the row that must be ignored changes nothing.
    expect(lines).toHaveLength(2)
    expect(lines.find((line) => line.method === 'cash')).toEqual({ method: 'cash', total: 4, count: 1 })
    expect(lines.find((line) => line.method === 'card')).toEqual({ method: 'card', total: 6, count: 1 })
  })
})