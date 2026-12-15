/** @jest-environment node */

/**
 * R36: the bill of a restaurant that is settled with KNET is posted to a bank
 * account of the company, or it is REFUSED.
 *
 * The money of a KNET amount is money of the bank, never money of the drawer.
 * The settle of the bill of a table goes through the same vouchers as the POS
 * (postSaleVoucherToGL), so the tender of KNET is resolved in ONE place: the
 * bank account of the company, or a refusal with its code.
 *
 * The refusal leaves the transaction of the settle, the transaction rolls back
 * and the table is NOT settled: the person of the company gets a 400 with the
 * code of the refusal.
 */

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
  logInfo: jest.fn(),
}))

import { bill, drawer, f, pg } from '@/lib/db/test-support/kitchen-settlement'
import { logError } from '@/lib/ai/error-logger'

/** The company of the fixture: the fixture is built before the tests run. */
let TENANT_ID = ''

beforeAll(() => {
  TENANT_ID = f.a.tenantId
})

const FY_ID = 'c1111111-1111-4111-8111-111111111111'
const ACC_CASH = 'c2222222-2222-4222-8222-222222222222'
const ACC_RECEIVABLE = 'c3333333-3333-4333-8333-333333333333'
const ACC_INCOME = 'c4444444-4444-4444-8444-444444444444'
const ACC_BANK = 'c5555555-5555-4555-8555-555555555555'
const MODE_KNET_ID = 'c6666666-6666-4666-8666-666666666666'

/** The accounts of the company, without any bank account. */
async function seedAccountingWithBank(bank: boolean): Promise<void> {
  await pg.query(
    `insert into fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)
     values ($1, $2, '2020-2035', '2020-01-01', '2035-12-31', false)`,
    [FY_ID, TENANT_ID],
  )
  await pg.query(
    `insert into chart_of_accounts
       (id, tenant_id, name, account_number, root_type, account_type, currency, is_active, is_group)
     values
       ($1, $3, 'Cash', '1200', 'asset', 'cash', 'KWD', true, false),
       ($2, $3, 'Accounts Receivable', '1100', 'asset', 'receivable', 'KWD', true, false),
       ($4, $3, 'Sales Revenue', '4100', 'income', 'income_account', 'KWD', true, false)`,
    [ACC_CASH, ACC_RECEIVABLE, TENANT_ID, ACC_INCOME],
  )
  if (bank) {
    await pg.query(
      `insert into chart_of_accounts
         (id, tenant_id, name, account_number, root_type, account_type, currency, is_active, is_group)
       values ($1, $2, 'Bank', '1210', 'asset', 'bank', 'KWD', true, false)`,
      [ACC_BANK, TENANT_ID],
    )
  }
  await pg.query(
    `insert into accounting_settings
       (tenant_id, default_cash_account_id, default_receivable_account_id, default_income_account_id,
        default_bank_account_id, current_fiscal_year_id, auto_post_sales, auto_post_purchases)
     values ($1, $2, $3, $4, $5, $6, true, true)`,
    [TENANT_ID, ACC_CASH, ACC_RECEIVABLE, ACC_INCOME, bank ? ACC_BANK : null, FY_ID],
  )
}

/** The mode of payment of KNET, with the account it points at. */
async function mapKnetOn(accountId: string | null): Promise<void> {
  await pg.query('delete from modes_of_payment where tenant_id = $1 and method_key = $2', [TENANT_ID, 'knet'])
  await pg.query(
    `insert into modes_of_payment (id, tenant_id, name, type, method_key, default_account_id, is_enabled, sort_order)
     values ($1, $2, 'KNET', 'bank', 'knet', $3, true, 5)`,
    [MODE_KNET_ID, TENANT_ID, accountId],
  )
}

async function orderOf(id: string): Promise<{ status: string }> {
  const result = await pg.query<{ status: string }>(
    'select status from restaurant_orders where id = $1',
    [id],
  )
  return result.rows[0]
}

async function glRows(): Promise<{ account_id: string; debit: string; credit: string }[]> {
  const result = await pg.query<{ account_id: string; debit: string; credit: string }>(
    'select account_id, debit, credit from gl_entries where tenant_id = $1',
    [TENANT_ID],
  )
  return result.rows
}

/** The settle of the bill of a table, with the tender of KNET. */
async function settleWithKnet(): Promise<{ answer: Response; orderId: string }> {
  const body = await bill()
  const answer = await drawer({
    ...body,
    payments: [{ method: 'knet', amount: body.total }],
  })
  return { answer, orderId: body.restaurantOrderId }
}

describe('R36: the bill of a restaurant that is settled with KNET (PGlite)', () => {
  afterEach(async () => {
    await pg.query('delete from gl_entries where tenant_id = $1', [TENANT_ID])
    await pg.query('delete from modes_of_payment where tenant_id = $1', [TENANT_ID])
    await pg.query('delete from accounting_settings where tenant_id = $1', [TENANT_ID])
    await pg.query('delete from chart_of_accounts where tenant_id = $1', [TENANT_ID])
    await pg.query('delete from fiscal_years where tenant_id = $1', [TENANT_ID])
  })

  it('refuses the settle and keeps the table open when the company has no bank account', async () => {
    await seedAccountingWithBank(false)

    const { answer, orderId } = await settleWithKnet()

    expect(answer.status).toBe(400)
    const body = (await answer.json()) as { code?: string }
    expect(body.code).toBe('GL_ACCOUNTS_MISSING')
    expect(await glRows()).toHaveLength(0)
    // The table is NOT settled: the refusal rolled the settle back.
    expect((await orderOf(orderId)).status).toBe('closed')

    // Station R36 (fix round 2, P7): the log of the refusal carries the
    // company of the request.
    expect(logError).toHaveBeenCalledWith(
      'api/restaurant-orders/[id]',
      expect.anything(),
      expect.objectContaining({ tenantId: TENANT_ID }),
    )
  })

  it('refuses the settle when the mode of payment of KNET points at the cash account', async () => {
    await seedAccountingWithBank(true)
    await mapKnetOn(ACC_CASH)

    const { answer, orderId } = await settleWithKnet()

    expect(answer.status).toBe(400)
    const body = (await answer.json()) as { code?: string }
    expect(body.code).toBe('GL_ACCOUNT_INVALID')
    expect(await glRows()).toHaveLength(0)
    expect((await orderOf(orderId)).status).toBe('closed')
  })

  it('posts the money of the bill on the bank account of the company and never on its cash account', async () => {
    await seedAccountingWithBank(true)
    await mapKnetOn(ACC_BANK)

    const { answer, orderId } = await settleWithKnet()

    expect(answer.status).toBe(200)
    expect((await orderOf(orderId)).status).toBe('completed')
    const rows = await glRows()
    expect(rows).toContainEqual(expect.objectContaining({ account_id: ACC_BANK, debit: '1.250' }))
    expect(rows.some((row) => row.account_id === ACC_CASH)).toBe(false)
  })
})
