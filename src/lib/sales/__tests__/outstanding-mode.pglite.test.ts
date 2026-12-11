/** @jest-environment node */

/**
 * Station 1.9c.ii, Part B (R-B2): the two modes of the read of the money of a
 * sale.
 *
 * The caller names the mode; there is no default:
 *
 *   - `{ elevated: true }` reads the payments of the sale from every branch.
 *     The write paths use it, and the scope argument is not used for the
 *     payments in this mode.
 *   - `{ elevated: false }` reads the payments of the branches of the scope
 *     only, and never takes the money of another branch from the header of the
 *     sale.
 *
 * The vouchers (the payment entries and the journal entries) carry no branch:
 * they are the accounting of the company, so both modes read them the same way.
 *
 * A payment row can never belong to another branch than its sale (the
 * composite foreign key of `payments` refuses it), so the branch of the
 * payment is the branch of the sale: the scoped mode is proven on a sale of
 * branch B read with the scope of branch A.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { COMPANY_SCOPE, type BranchScope } from '@/lib/branches/scope'
import { readSalePaymentAllocations, saleOutstanding } from '@/lib/sales/outstanding'

const TENANT_ID = '11111111-1111-4111-8111-1111111111e1'
const OWNER_ID = '22222222-2222-4222-8222-2222222222e1'
const ACT_ID = '33333333-3333-4333-8333-3333333333e1'
const BRANCH_A = '44444444-4444-4444-8444-4444444444e1'
const BRANCH_B = '44444444-4444-4444-8444-4444444444e2'
const WH_A = '55555555-5555-4555-8555-5555555555e1'
const WH_B = '55555555-5555-4555-8555-5555555555e2'
const CUSTOMER_ID = '66666666-6666-4666-8666-6666666666e1'
const SALE_B = '77777777-7777-4777-8777-7777777777e1'
const SALE_HEADER = '77777777-7777-4777-8777-7777777777e2'
const PAYMENT_ENTRY = '88888888-8888-4888-8888-8888888888e1'
const JOURNAL_ENTRY = '88888888-8888-4888-8888-8888888888e2'
const JOURNAL_ITEM = '88888888-8888-4888-8888-8888888888e3'
const ACCOUNT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaae1'

const SCOPE_A: BranchScope = { mode: 'scoped', branchIds: [BRANCH_A] }

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) throw new Error('PGlite testDb is not initialized yet')
  return testDb
}

beforeAll(async () => {
  pglite = await createMigratedPglite()
  const client = await pgliteAsPool(pglite).connect()
  testDb = drizzle(client as never, { schema })

  await testDb.insert(schema.tenants).values({
    id: TENANT_ID,
    name: 'Mode Store',
    slug: 'mode-store',
    email: 'owner@mode-store.test',
    currency: 'KWD',
  })
  await testDb.insert(schema.activities).values({
    id: ACT_ID,
    tenantId: TENANT_ID,
    name: 'retail',
    businessType: 'retail',
    isDefault: true,
    isActive: true,
  })
  await testDb.insert(schema.branches).values([
    { id: BRANCH_A, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch A', code: 'BR-A', isDefault: true, isActive: true },
    { id: BRANCH_B, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch B', code: 'BR-B', isDefault: false, isActive: true },
  ])
  await testDb.insert(schema.warehouses).values([
    { id: WH_A, tenantId: TENANT_ID, branchId: BRANCH_A, name: 'WH A', code: 'WH-A', isDefault: true },
    { id: WH_B, tenantId: TENANT_ID, branchId: BRANCH_B, name: 'WH B', code: 'WH-B', isDefault: false },
  ])
  await testDb.insert(schema.users).values({
    id: OWNER_ID,
    tenantId: TENANT_ID,
    email: 'owner@mode-store.test',
    passwordHash: 'h',
    fullName: 'Owner',
    role: 'owner',
    accessMode: 'company',
    isActive: true,
  })
  await testDb.insert(schema.customers).values({
    id: CUSTOMER_ID,
    tenantId: TENANT_ID,
    name: 'Customer',
    balance: '0.000',
  })
  await testDb.insert(schema.chartOfAccounts).values({
    id: ACCOUNT_ID,
    tenantId: TENANT_ID,
    currency: 'KWD',
    name: 'Accounts Receivable',
    accountNumber: '1100',
    rootType: 'asset',
    accountType: 'receivable',
  })

  await testDb.insert(schema.sales).values([
    {
      id: SALE_B,
      tenantId: TENANT_ID,
      branchId: BRANCH_B,
      warehouseId: WH_B,
      invoiceNo: 'INV-M-B',
      subtotal: '100.000',
      total: '100.000',
      paidAmount: '40.000',
      status: 'partial',
      customerId: CUSTOMER_ID,
    },
    // A sale that carries no payment row at all: its money is on the header.
    {
      id: SALE_HEADER,
      tenantId: TENANT_ID,
      branchId: BRANCH_A,
      warehouseId: WH_A,
      invoiceNo: 'INV-M-H',
      subtotal: '100.000',
      total: '100.000',
      paidAmount: '25.000',
      status: 'partial',
      customerId: CUSTOMER_ID,
    },
  ])

  // The payment of the sale of branch B: it carries the branch of its sale.
  await testDb.insert(schema.payments).values({
    tenantId: TENANT_ID,
    saleId: SALE_B,
    branchId: BRANCH_B,
    amount: '40.000',
    method: 'cash',
    receivedBy: OWNER_ID,
  })

  // A voucher of the company, allocated to the sale of branch B.
  await testDb.insert(schema.paymentEntries).values({
    id: PAYMENT_ENTRY,
    tenantId: TENANT_ID,
    entryNumber: 'PE-M-1',
    paymentType: 'receive',
    postingDate: '2026-12-10',
    partyType: 'customer',
    partyId: CUSTOMER_ID,
    paidAmount: '10.000',
    receivedAmount: '10.000',
    totalAllocatedAmount: '10.000',
    unallocatedAmount: '0.000',
    writeOffAmount: '0.000',
    status: 'submitted',
    createdBy: OWNER_ID,
  })
  await testDb.insert(schema.journalEntries).values({
    id: JOURNAL_ENTRY,
    tenantId: TENANT_ID,
    entryNumber: 'JE-M-1',
    postingDate: '2026-12-10',
    totalDebit: '5.000',
    totalCredit: '5.000',
    status: 'submitted',
    createdBy: OWNER_ID,
  })
  await testDb.insert(schema.journalEntryItems).values({
    id: JOURNAL_ITEM,
    tenantId: TENANT_ID,
    journalEntryId: JOURNAL_ENTRY,
    accountId: ACCOUNT_ID,
    debit: '5.000',
    credit: '0.000',
  })
  await testDb.insert(schema.paymentEntryReferences).values([
    {
      tenantId: TENANT_ID,
      paymentEntryId: PAYMENT_ENTRY,
      referenceType: 'sale',
      referenceId: SALE_B,
      totalAmount: '10.000',
      outstandingAmount: '0.000',
      allocatedAmount: '10.000',
    },
    {
      tenantId: TENANT_ID,
      paymentEntryId: PAYMENT_ENTRY,
      sourceJeItemId: JOURNAL_ITEM,
      referenceType: 'sale',
      referenceId: SALE_B,
      totalAmount: '5.000',
      outstandingAmount: '0.000',
      allocatedAmount: '5.000',
    },
  ])
}, 240_000)

afterAll(async () => {
  if (pglite) await pglite.close()
})

describe('Station 1.9c.ii: the two modes of the read of the money of a sale (PGlite)', () => {
  it('reads the payments of every branch in the elevated mode, whatever scope is passed', async () => {
    const allocations = await readSalePaymentAllocations(
      { elevated: true },
      // The scope of a person of branch A: the elevated mode does not use it
      // for the payments.
      SCOPE_A,
      getTestDb(),
      TENANT_ID,
      SALE_B,
      'KWD',
    )

    expect(allocations.directPaid).toBe('40.000')
    // The row that was reconciled with a journal entry names the payment
    // entry as well, so it is read by both queries (as in the read of today).
    expect(allocations.peAllocated).toBe('15.000')
    expect(allocations.jeAllocated).toBe('5.000')

    const { totalPaid, outstanding } = saleOutstanding('100.000', allocations, 'KWD')
    expect(totalPaid).toBe('60.000')
    expect(outstanding).toBe('40.000')
  })

  it('never reads a payment row of a branch outside the scope in the scoped mode', async () => {
    const allocations = await readSalePaymentAllocations(
      { elevated: false },
      SCOPE_A,
      getTestDb(),
      TENANT_ID,
      SALE_B,
      'KWD',
    )

    // The payment of branch B is not read: the person may not see it.
    expect(allocations.directPaid).toBe('0.000')
    // The vouchers carry no branch, so they are read the same way in both
    // modes.
    expect(allocations.peAllocated).toBe('15.000')
    expect(allocations.jeAllocated).toBe('5.000')
  })

  it('reads the payments of the branches of the scope in the scoped mode', async () => {
    const allocations = await readSalePaymentAllocations(
      { elevated: false },
      { mode: 'scoped', branchIds: [BRANCH_B] },
      getTestDb(),
      TENANT_ID,
      SALE_B,
      'KWD',
    )

    expect(allocations.directPaid).toBe('40.000')
  })

  it('reads the header of a sale that carries no payment row only in the elevated mode', async () => {
    const elevated = await readSalePaymentAllocations(
      { elevated: true },
      COMPANY_SCOPE,
      getTestDb(),
      TENANT_ID,
      SALE_HEADER,
      'KWD',
    )
    // The header is the denormalised sum of every branch, so the elevated
    // mode reads it: it is the real money of the sale.
    expect(elevated.legacyHeaderPaid).toBe('25.000')

    const scoped = await readSalePaymentAllocations(
      { elevated: false },
      SCOPE_A,
      getTestDb(),
      TENANT_ID,
      SALE_HEADER,
      'KWD',
    )
    // A narrowed read never takes the money of another branch from the
    // header of the sale.
    expect(scoped.legacyHeaderPaid).toBe('0.000')
    expect(scoped.directPaid).toBe('0.000')
  })
})
