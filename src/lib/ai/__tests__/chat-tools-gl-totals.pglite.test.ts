/** @jest-environment node */

/**
 * WSR-012b: the two GL tools of the AI chat (today's revenue and expenses,
 * this month's P&L) were rewritten from a correlated subquery that Postgres
 * rejected on main into a left join on chart_of_accounts. A behaviour change:
 * these are the exact totals they answer now. The company has several accounts
 * of each root type and another company has entries too, so a join that
 * multiplied or mixed rows would change the numbers.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool>

function getTestPool() {
  if (!testPool) throw new Error('PGlite testPool is not initialized yet')
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.mock('@/lib/auth', () => ({ auth: jest.fn(), authWithCompany: jest.fn() }))

import { withoutTenant } from '@/lib/db'
import { chatTools } from '@/lib/ai/chat-tools'

const TENANT_A = '11111111-1111-4111-8111-0000000012c1'
const TENANT_B = '11111111-1111-4111-8111-0000000012c2'
const ACC = {
  salesA: 'a0000000-0000-4000-8000-0000000012c1',
  serviceA: 'a0000000-0000-4000-8000-0000000012c2',
  rentA: 'a0000000-0000-4000-8000-0000000012c3',
  wagesA: 'a0000000-0000-4000-8000-0000000012c4',
  cashA: 'a0000000-0000-4000-8000-0000000012c5',
  salesB: 'a0000000-0000-4000-8000-0000000012c6',
}

/** Today in the form the tools compare with: the UTC date, as they compute it. */
const today = new Date().toISOString().slice(0, 10)
const nextMonthDate = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1)
const nextMonth = `${nextMonthDate.getFullYear()}-${String(nextMonthDate.getMonth() + 1).padStart(2, '0')}-01`

async function run(name: string): Promise<string> {
  const tool = chatTools.find((candidate) => candidate.name === name)!
  return withoutTenant((db) =>
    tool.execute({ mode: 'company' }, db as unknown as Parameters<typeof tool.execute>[1], { tenantId: TENANT_A })
  )
}

describe('the GL tools answer exact totals (WSR-012b, PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    testPool = pgliteAsPool(pglite)
    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values([
        { id: TENANT_A, name: 'GL A', slug: 'wsr012b-gl-a', email: 'a@gl.test' },
        { id: TENANT_B, name: 'GL B', slug: 'wsr012b-gl-b', email: 'b@gl.test' },
      ])
      const account = (id: string, tenantId: string, rootType: 'income' | 'expense' | 'asset', number: string) => ({
        id, tenantId, name: `Account ${number}`, accountNumber: number, rootType,
        accountType: rootType === 'income' ? 'income_account' as const : rootType === 'expense' ? 'expense_account' as const : 'cash' as const,
      })
      await tx.insert(schema.chartOfAccounts).values([
        account(ACC.salesA, TENANT_A, 'income', '4100'),
        account(ACC.serviceA, TENANT_A, 'income', '4200'),
        account(ACC.rentA, TENANT_A, 'expense', '5100'),
        account(ACC.wagesA, TENANT_A, 'expense', '5200'),
        account(ACC.cashA, TENANT_A, 'asset', '1100'),
        account(ACC.salesB, TENANT_B, 'income', '4100'),
      ])
      const entry = (tenantId: string, accountId: string, debit: string, credit: string) => ({
        tenantId, accountId, postingDate: today, debit, credit,
        voucherType: 'journal_entry', voucherId: '00000000-0000-4000-8000-0000000012c9',
      })
      await tx.insert(schema.glEntries).values([
        // Income of A: credits 100.000 + 50.250 + 40.000, a debit (return) of 10.125.
        entry(TENANT_A, ACC.salesA, '0', '100.000'),
        entry(TENANT_A, ACC.salesA, '10.125', '0'),
        entry(TENANT_A, ACC.serviceA, '0', '50.250'),
        entry(TENANT_A, ACC.serviceA, '0', '40.000'),
        // Expenses of A: debits 30.000 + 12.500, a credit (refund) of 2.500.
        entry(TENANT_A, ACC.rentA, '30.000', '0'),
        entry(TENANT_A, ACC.wagesA, '12.500', '0'),
        entry(TENANT_A, ACC.wagesA, '0', '2.500'),
        // An asset movement of A, and the income of B: neither counts.
        entry(TENANT_A, ACC.cashA, '999.000', '0'),
        entry(TENANT_B, ACC.salesB, '0', '777.000'),
        // Income posted for next month: not this month's P&L.
        { ...entry(TENANT_A, ACC.salesA, '0', '500.000'), postingDate: nextMonth },
      ])
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  // Revenue 100 - 10.125 + 50.25 + 40 = 180.125; expenses 30 + 12.5 - 2.5 = 40.
  const revenue = (180.125).toLocaleString()
  const expenses = (40).toLocaleString()

  it("today's revenue and expenses are the exact sums of the caller's entries", async () => {
    expect(await run('get_revenue_expenses_today')).toBe(
      `Today's GL summary:\n- Revenue: ${revenue}\n- Expenses: ${expenses}`
    )
  })

  it("this month's P&L is the exact sum of the caller's entries", async () => {
    expect(await run('get_monthly_pnl')).toBe(
      `This month's P&L:\n- Revenue: ${revenue}\n- Expenses: ${expenses}\n- Net: ${(140.125).toLocaleString()}`
    )
  })
})
