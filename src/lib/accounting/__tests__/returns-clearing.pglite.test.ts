/** @jest-environment node */

/**
 * The Returns Clearing account of a tenant and the refund of a layaway that was
 * completed without a sale journal (station layaway-cash, R08/R11 and U07).
 *
 * The provisioning is serialised and keyed by identity, never by number or name;
 * the posting of an uncovered cash refund debits the clearing account, credits
 * the account the money leaves from, and keeps the trial balance balanced.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[]
  ) => Promise<unknown>
}

function getTestPool() {
  if (!testPool) throw new Error('PGlite testPool is not initialized yet')
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

import { withoutTenant } from '@/lib/db'
import {
  ensureReturnsClearingAccount,
  postLayawayReturnToGL,
  RETURNS_CLEARING_SYSTEM_KEY,
} from '@/lib/accounting/layaway-return'
import { readPostingSettings } from '@/lib/accounting/layaway-gl'
import { sumMoney } from '@/lib/money'

const TENANT_A = '11111111-1111-4111-8111-1111111111a1'
const TENANT_B = '11111111-1111-4111-8111-1111111111b1'
const FY_ID = '22222222-2222-4222-8222-2222222222a1'
const ACC_CASH_ID = '33333333-3333-4333-8333-3333333333a1'
const CUSTOMER_ID = '44444444-4444-4444-8444-4444444444a1'
const SALE_ID = '55555555-5555-4555-8555-5555555555a1'
const LAYAWAY_ID = '66666666-6666-4666-8666-6666666666a1'
const CURRENCY = 'KWD'

describe('the Returns Clearing account and the refund of an unposted layaway (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    delete process.env.DATABASE_APP_ROLE
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    testPool = {
      ...basePool,
      async query(queryOrText, values) {
        const client = await basePool.connect()
        try {
          return await client.query(queryOrText, values)
        } finally {
          client.release()
        }
      },
    }

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values([
        { id: TENANT_A, name: 'Clearing A', slug: 'clearing-a', email: 'a@clearing.test', businessType: 'retail', currency: CURRENCY, timezone: 'UTC' },
        { id: TENANT_B, name: 'Clearing B', slug: 'clearing-b', email: 'b@clearing.test', businessType: 'retail', currency: CURRENCY, timezone: 'UTC' },
      ])
      await tx.insert(schema.fiscalYears).values({
        id: FY_ID,
        tenantId: TENANT_A,
        name: '2020-2035',
        startDate: '2020-01-01',
        endDate: '2035-12-31',
        isClosed: false,
      })
      await tx.insert(schema.customers).values({
        id: CUSTOMER_ID,
        tenantId: TENANT_A,
        name: 'Layaway Customer',
      })
      await tx.insert(schema.chartOfAccounts).values({
        id: ACC_CASH_ID,
        tenantId: TENANT_A,
        currency: CURRENCY,
        name: 'Cash',
        accountNumber: '1200',
        rootType: 'asset',
        accountType: 'cash',
      })
      await tx.insert(schema.accountingSettings).values({
        tenantId: TENANT_A,
        defaultCashAccountId: ACC_CASH_ID,
        currentFiscalYearId: FY_ID,
        autoPostSales: true,
        autoPostPurchases: true,
      })
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  it('provisions the keyed leaf once and reuses it on every later use', async () => {
    const first = await withoutTenant((tx) => ensureReturnsClearingAccount(tx, TENANT_A))
    const second = await withoutTenant((tx) => ensureReturnsClearingAccount(tx, TENANT_A))

    expect(second).toBe(first)

    const rows = await withoutTenant((tx) =>
      tx
        .select()
        .from(schema.chartOfAccounts)
        .where(eq(schema.chartOfAccounts.systemKey, RETURNS_CLEARING_SYSTEM_KEY))
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].isSystemAccount).toBe(true)
    expect(rows[0].tenantId).toBe(TENANT_A)
  })

  it('gives a second tenant an account of its own', async () => {
    const other = await withoutTenant((tx) => ensureReturnsClearingAccount(tx, TENANT_B))
    const own = await withoutTenant((tx) => ensureReturnsClearingAccount(tx, TENANT_A))

    expect(other).not.toBe(own)
  })

  it('refuses when another account already occupies the template number', async () => {
    const TENANT_C = '11111111-1111-4111-8111-1111111111c1'
    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({
        id: TENANT_C,
        name: 'Clearing C',
        slug: 'clearing-c',
        email: 'c@clearing.test',
        businessType: 'retail',
        currency: CURRENCY,
        timezone: 'UTC',
      })
      await tx.insert(schema.chartOfAccounts).values({
        tenantId: TENANT_C,
        currency: CURRENCY,
        name: 'An unrelated account',
        accountNumber: '2190',
        rootType: 'liability',
        accountType: 'current_liability',
      })
    })

    await expect(
      withoutTenant((tx) => ensureReturnsClearingAccount(tx, TENANT_C))
    ).rejects.toThrow('GL_ACCOUNTS_MISSING')

    // The conflicting account is never adopted, renumbered or duplicated.
    const rows = await withoutTenant((tx) =>
      tx
        .select()
        .from(schema.chartOfAccounts)
        .where(eq(schema.chartOfAccounts.tenantId, TENANT_C))
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].systemKey).toBeNull()
  })

  it('posts an uncovered cash refund to Returns Clearing and keeps the trial balance balanced', async () => {
    await withoutTenant(async (tx) => {
      await tx.insert(schema.layaways).values({
        id: LAYAWAY_ID,
        tenantId: TENANT_A,
        layawayNo: 'LAY-000001',
        customerId: CUSTOMER_ID,
        subtotal: '10.000',
        taxAmount: '0.000',
        total: '10.000',
        depositAmount: '0.000',
        paidAmount: '10.000',
        balanceDue: '0.000',
        status: 'completed',
      })
    })

    const entryIds = await withoutTenant(async (tx) => {
      const settings = await readPostingSettings(tx, TENANT_A)
      if (!settings) throw new Error('the fixture has no accounting settings')
      return postLayawayReturnToGL(tx, TENANT_A, {
        refundSaleId: SALE_ID,
        refundInvoiceNo: 'INV-000002',
        originalSaleId: SALE_ID,
        originalInvoiceNo: 'INV-000001',
        layawayId: LAYAWAY_ID,
        layawayNo: 'LAY-000001',
        customerId: CUSTOMER_ID,
        postingDate: new Date().toISOString().split('T')[0],
        currency: CURRENCY,
        settings,
        shares: [{ method: 'cash', amount: '10.000' }],
        creditShare: '0',
      })
    })

    expect(entryIds).toHaveLength(2)

    const rows = await withoutTenant((tx) =>
      tx.select().from(schema.glEntries).where(eq(schema.glEntries.tenantId, TENANT_A))
    )

    const debits = sumMoney(rows.map((row) => String(row.debit)), CURRENCY)
    const credits = sumMoney(rows.map((row) => String(row.credit)), CURRENCY)
    expect(debits).toBe('10.000')
    expect(credits).toBe('10.000')

    const clearingId = await withoutTenant((tx) => ensureReturnsClearingAccount(tx, TENANT_A))
    const clearingDebit = rows.filter(
      (row) => row.accountId === clearingId && Number(row.debit) > 0
    )
    const cashCredit = rows.filter((row) => row.accountId === ACC_CASH_ID && Number(row.credit) > 0)

    expect(clearingDebit).toHaveLength(1)
    expect(cashCredit).toHaveLength(1)
    // The memo carries both the layaway number and the original invoice number.
    expect(clearingDebit[0].remarks).toContain('LAY-000001')
    expect(clearingDebit[0].remarks).toContain('INV-000001')
  })
})
