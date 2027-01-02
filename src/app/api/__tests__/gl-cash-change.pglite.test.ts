/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedRestaurantFixture } from '@/lib/db/test-support/restaurant-fixture'
import { ledger } from '@/lib/db/test-support/offline-ledger'

/**
 * GL-CASH-CHANGE: gross cash less change must equal the amount kept in the drawer.
 */

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[],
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

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))

jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))

jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { POST as createSale } from '@/app/api/sales/route'
import { seedDepositCompany } from '@/lib/appointments/test-support/service-deposit'
import { reserveFixture, seedBookingShift } from '@/lib/appointments/booking/test-support/fixtures'
import { appendDepositEvent } from '@/lib/appointments/deposits/posting'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const CURRENCY = 'KWD'

function saleRequest(body: unknown, idempotencyKey: string): NextRequest {
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(body),
  })
}

beforeAll(async () => {
  pglite = await createMigratedPglite()
  testPool = {
    ...pgliteAsPool(pglite),
    async query(queryOrText, values) {
      const client = await pgliteAsPool(pglite).connect()
      try {
        return await client.query(queryOrText as never, values as never)
      } finally {
        client.release()
      }
    },
  }
  process.env.DATABASE_APP_ROLE = 'app_user'
  __resetAppRoleCheckForTests()
}, 240000)

afterAll(async () => {
  await pglite?.close()
})

function query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> {
  return pglite.query(text, values as never[]) as unknown as Promise<{ rows: Record<string, unknown>[] }>
}

async function seedCompany(businessType: 'salon' | 'retail' = 'salon') {
  const company = await seedDepositCompany(query as never, { country: 'KW', currency: CURRENCY, autoPost: true })
  const income = randomUUID()
  const receivable = randomUUID()
  await query(`INSERT INTO chart_of_accounts (id,tenant_id,account_number,name,root_type,account_type,currency)
    VALUES ($1,$2,'4000','Sales','income','income_account',$4),($3,$2,'1100','Receivable','asset','receivable',$4)`,
  [income, company.tenantId, receivable, CURRENCY])
  await query(`UPDATE accounting_settings SET default_income_account_id=$2, default_receivable_account_id=$3
    WHERE tenant_id=$1`, [company.tenantId, income, receivable])
  // The sale posts on today's UTC date. Seed a single open fiscal year for that date.
  const postingYear = String(new Date().getUTCFullYear())
  const fiscalYear = randomUUID()
  await query(`INSERT INTO fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)
    VALUES ($1,$2,$3,$4::date,$5::date,false)`,
  [fiscalYear, company.tenantId, postingYear, `${postingYear}-01-01`, `${postingYear}-12-31`])
  await query('UPDATE accounting_settings SET current_fiscal_year_id=$2 WHERE tenant_id=$1',
    [company.tenantId, fiscalYear])
  if (businessType === 'salon') {
    await query(`INSERT INTO salon_commission_activations (tenant_id, epoch, activated_at, writer_version, pool_zone)
      VALUES ($1, 1, now(), 'salon-4-5/1', 'UTC')`, [company.tenantId])
    await query(`INSERT INTO commission_service_overrides (id,tenant_id,user_id,service_id,rule_kind,effective_from,created_by)
      VALUES ($1,$2,$3,$4,'ZERO','2026-01-01'::date,$5)`,
    [randomUUID(), company.tenantId, company.staff, company.item, company.actor])
  } else {
    await query("UPDATE tenants SET business_type='retail' WHERE id=$1", [company.tenantId])
    await query("UPDATE activities SET business_type='retail' WHERE tenant_id=$1", [company.tenantId])
  }
  await seedBookingShift(query as never, company, { staffUserId: company.actor, day: '2099-06-01' })
  const session = { user: { id: company.actor, tenantId: company.tenantId } }
  mockAuthWithCompany.mockResolvedValue({
    user: {
      id: company.actor, tenantId: company.tenantId, tenantSlug: company.tenantId,
      role: 'manager', businessType,
    },
  } as Awaited<ReturnType<typeof authWithCompany>>)
  mockResolveUserIdRequired.mockResolvedValue(company.actor)
  return { ...company, session, receivable, income }
}

async function seedAppointment(company: Awaited<ReturnType<typeof seedCompany>>, lines: number) {
  const appointmentId = await reserveFixture(query as never, company, { day: '2099-05-01' })
  for (let index = 0; index < lines; index += 1) {
    await query(`INSERT INTO service_appointment_lines
      (tenant_id,appointment_id,item_id,position,service_name,duration_minutes,buffer_minutes)
      VALUES ($1,$2,$3,$4,'Fixture service',30,10)`,
    [company.tenantId, appointmentId, company.item, index + 1])
  }
  await query(`INSERT INTO service_appointment_events
    (tenant_id,appointment_id,version,actor_id,branch_id,staff_user_id,status,starts_at,blocked_until,kind)
    SELECT tenant_id, id, version, created_by, branch_id, staff_user_id, status, starts_at, blocked_until, 'created'
    FROM service_appointments WHERE tenant_id = $1 AND id = $2`, [company.tenantId, appointmentId])
  await query("UPDATE service_appointments SET status='arrived' WHERE id=$1", [appointmentId])
  return appointmentId
}

async function seedDeposit(
  company: Awaited<ReturnType<typeof seedCompany>>,
  appointmentId: string,
  amount: string,
) {
  const depositId = randomUUID()
  await query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
    agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',$5,$5,$6,'awaiting',$7)`,
  [depositId, company.tenantId, appointmentId, company.customer, amount, CURRENCY, company.actor])
  await withTenant(company.session, async tx => {
    await appendDepositEvent(tx, {
      id: randomUUID(), tenantId: company.tenantId, depositId, sequence: 1,
      operationId: randomUUID(), kind: 'collect', amount,
      currency: CURRENCY, branchId: company.east, actorId: company.actor, actorKind: 'staff',
      method: 'bank_transfer', tenderAccountId: company.bank, transferReference: 'receipt-0',
      postingState: 'posted', advanceAccountId: company.advance, occurredAt: new Date(),
    }, {
      appointmentId, customerId: company.customer, collectingBranchId: company.east,
      currentBookingBranchId: company.east, initiatorId: company.actor, purpose: 'collection',
      status: 'collected', beforeLiability: '0.000', afterLiability: amount,
    }, { date: '2026-12-20', tenderAccountId: company.bank, originalAdvanceAccountId: company.advance })
    await query(`UPDATE service_deposits SET collected=$2, state='held', collecting_branch_id=$3 WHERE id=$1`,
      [depositId, amount, company.east])
  })
  return depositId
}

async function warehouseOf(company: Awaited<ReturnType<typeof seedCompany>>) {
  return (await query('SELECT id FROM warehouses WHERE tenant_id=$1 AND branch_id=$2',
    [company.tenantId, company.east])).rows[0].id as string
}

async function saleVoucher(tenantId: string, saleId: string, cashAccountId: string, receivableAccountId: string) {
  const rows = (await query(`SELECT account_id, debit, credit, remarks FROM gl_entries
    WHERE tenant_id=$1 AND voucher_type='sale' AND voucher_id=$2`,
  [tenantId, saleId])).rows as { account_id: string; debit: string; credit: string; remarks: string | null }[]
  const cash = rows.filter(row => row.account_id === cashAccountId)
  const cashDebit = cash.reduce((sum, row) => sum + Number(row.debit) - Number(row.credit), 0)
  const receivableDebit = rows.filter(row => row.account_id === receivableAccountId)
    .reduce((sum, row) => sum + Number(row.debit), 0)
  const receivableCredit = rows.filter(row => row.account_id === receivableAccountId)
    .reduce((sum, row) => sum + Number(row.credit), 0)
  const totalDebit = rows.reduce((sum, row) => sum + Number(row.debit), 0)
  const totalCredit = rows.reduce((sum, row) => sum + Number(row.credit), 0)
  return {
    voucherLines: rows.length,
    cashDebit,
    cashLines: cash.length,
    grossCash: cash.reduce((sum, row) => sum + Number(row.debit), 0),
    changeLines: rows.filter(row => row.remarks === 'Change given to the customer')
      .map(row => ({ accountId: row.account_id, amount: row.credit })),
    receivableNet: receivableDebit - receivableCredit,
    balanced: totalDebit === totalCredit,
    totalDebit,
    totalCredit,
  }
}

/** The distinct credit lines one sale posted to an account, sorted ascending. */
async function accountCreditLines(tenantId: string, saleId: string, accountId: string): Promise<string[]> {
  const rows = (await query(`SELECT credit::numeric(14,3)::text AS credit FROM gl_entries
    WHERE tenant_id=$1 AND voucher_type='sale' AND voucher_id=$2 AND account_id=$3 AND credit::numeric > 0
    ORDER BY credit::numeric ASC`, [tenantId, saleId, accountId])).rows as { credit: string }[]
  return rows.map(row => row.credit)
}

/** The total credited to an account by one sale. */
async function accountCreditTotal(tenantId: string, saleId: string, accountId: string): Promise<string> {
  const row = (await query(`SELECT COALESCE(SUM(credit),0)::numeric(14,3)::text AS credit FROM gl_entries
    WHERE tenant_id=$1 AND voucher_type='sale' AND voucher_id=$2 AND account_id=$3`,
  [tenantId, saleId, accountId])).rows[0] as { credit: string }
  return row.credit
}

describe('GL-CASH-CHANGE: single-tender cash sales', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('GL-CASH-CHANGE (a) deposit-funded salon sale: 8.000 invoice, 2.000 deposit, 10.000 tendered, 4.000 change', async () => {
    const company = await seedCompany('salon')
    const appointmentId = await seedAppointment(company, 1)
    await seedDeposit(company, appointmentId, '2.000')
    await query("UPDATE items SET selling_price='8.000' WHERE id=$1", [company.item])
    const warehouse = await warehouseOf(company)

    const response = await createSale(saleRequest({
      appointment: { id: appointmentId, version: 1, depositVersion: 1 },
      customerId: company.customer,
      warehouseId: warehouse,
      posOpeningEntryId: company.register.openingId,
      cartItems: [{ itemId: company.item, name: 'Service', quantity: 1, unitPrice: 8,
        performers: [{ userId: company.staff, shareBps: 10000 }] }],
      subtotal: 8, discount: 0, tax: 0, total: 8,
      paymentMethod: 'cash', amountPaid: 10,
    }, randomUUID()))
    const body = await response.json() as { id?: string; error?: string; code?: string }
    expect([response.status, body.error ?? body.code ?? '']).toEqual([200, ''])
    const saleId = body.id as string

    const voucher = await saleVoucher(company.tenantId, saleId, company.cash, company.receivable)
    expect(voucher).toMatchObject({
      cashDebit: 6,
      grossCash: 10,
      cashLines: 2,
      changeLines: [{ accountId: company.cash, amount: '4.000' }],
      receivableNet: 0,
      balanced: true,
    })
  }, 180000)

  it('GL-CASH-CHANGE (b) plain retail sale without deposit: 6.000 invoice, 10.000 tendered, 4.000 change', async () => {
    const company = await seedCompany('retail')
    await query("UPDATE items SET selling_price='6.000', kind='product', duration_minutes=NULL WHERE id=$1", [company.item])
    const warehouse = await warehouseOf(company)

    const response = await createSale(saleRequest({
      customerId: company.customer,
      warehouseId: warehouse,
      posOpeningEntryId: company.register.openingId,
      cartItems: [{ itemId: company.item, name: 'Service', quantity: 1, unitPrice: 6 }],
      subtotal: 6, discount: 0, tax: 0, total: 6,
      paymentMethod: 'cash', amountPaid: 10,
    }, randomUUID()))
    const body = await response.json() as { id?: string; error?: string; code?: string }
    expect([response.status, body.error ?? body.code ?? '']).toEqual([200, ''])
    const saleId = body.id as string

    const voucher = await saleVoucher(company.tenantId, saleId, company.cash, company.receivable)
    expect(voucher).toMatchObject({
      cashDebit: 6,
      grossCash: 10,
      cashLines: 2,
      changeLines: [{ accountId: company.cash, amount: '4.000' }],
      receivableNet: 0,
      balanced: true,
    })
  }, 180000)

  it.each([
    { amountPaid: 0, balance: '2.000', arCredits: ['10.000'] },
    { amountPaid: 1, balance: '3.000', arCredits: ['1.000', '9.000'] },
  ])('GL-CASH-CHANGE: 12.000 requested credit on a 10.000 sale with $amountPaid cash is capped to the unpaid balance', async ({ amountPaid, balance, arCredits }) => {
    const company = await seedCompany('retail')
    await query("UPDATE customers SET balance='12.000' WHERE id=$1", [company.customer])
    await query("UPDATE items SET selling_price='10.000', kind='product', duration_minutes=NULL WHERE id=$1", [company.item])

    const response = await createSale(saleRequest({
      customerId: company.customer,
      warehouseId: await warehouseOf(company),
      posOpeningEntryId: company.register.openingId,
      cartItems: [{ itemId: company.item, name: 'Service', quantity: 1, unitPrice: 10 }],
      subtotal: 10, discount: 0, tax: 0, total: 10,
      paymentMethod: 'cash', amountPaid, creditAmount: 12,
    }, randomUUID()))
    const body = await response.json() as { id: string; error?: string; code?: string }
    expect([response.status, body.error ?? body.code ?? '']).toEqual([200, ''])

    const voucher = await saleVoucher(company.tenantId, body.id, company.cash, company.receivable)
    expect(voucher).toMatchObject({
      grossCash: amountPaid,
      cashDebit: amountPaid,
      cashLines: amountPaid > 0 ? 1 : 0,
      changeLines: [],
      receivableNet: 0,
      balanced: true,
    })
    expect(await accountCreditLines(company.tenantId, body.id, company.receivable)).toEqual(arCredits)
    expect((await query('SELECT balance::numeric(14,3)::text AS balance FROM customers WHERE tenant_id=$1 AND id=$2',
      [company.tenantId, company.customer])).rows).toEqual([{ balance }])
  }, 180000)

  it.each([
    { addOverpaymentToCredit: false, keptCash: 10, change: '2.000', advanceCredit: '0.000', balance: '0.000' },
    { addOverpaymentToCredit: true, keptCash: 12, change: null, advanceCredit: '2.000', balance: '2.000' },
  ])('GL-CASH-CHANGE: 10.000 sale with 12.000 cash, addOverpaymentToCredit=$addOverpaymentToCredit', async ({ addOverpaymentToCredit, keptCash, change, advanceCredit, balance }) => {
    const company = await seedCompany('retail')
    await query("UPDATE items SET selling_price='10.000', kind='product', duration_minutes=NULL WHERE id=$1", [company.item])

    const response = await createSale(saleRequest({
      customerId: company.customer,
      warehouseId: await warehouseOf(company),
      posOpeningEntryId: company.register.openingId,
      cartItems: [{ itemId: company.item, name: 'Service', quantity: 1, unitPrice: 10 }],
      subtotal: 10, discount: 0, tax: 0, total: 10,
      paymentMethod: 'cash', amountPaid: 12, creditAmount: 0, addOverpaymentToCredit,
    }, randomUUID()))
    const body = await response.json() as { id: string; error?: string; code?: string }
    expect([response.status, body.error ?? body.code ?? '']).toEqual([200, ''])

    const voucher = await saleVoucher(company.tenantId, body.id, company.cash, company.receivable)
    expect(voucher).toMatchObject({
      grossCash: 12,
      cashDebit: keptCash,
      cashLines: change ? 2 : 1,
      changeLines: change ? [{ accountId: company.cash, amount: change }] : [],
      receivableNet: 0,
      balanced: true,
    })
    expect(await accountCreditTotal(company.tenantId, body.id, company.advance)).toBe(advanceCredit)
    expect((await query('SELECT balance::numeric(14,3)::text AS balance FROM customers WHERE tenant_id=$1 AND id=$2',
      [company.tenantId, company.customer])).rows).toEqual([{ balance }])
  }, 180000)

  it('GL-CASH-CHANGE: posting off keeps the capped 9.000 store credit payment and writes no GL', async () => {
    const company = await seedCompany('retail')
    await query('UPDATE accounting_settings SET auto_post_sales=false WHERE tenant_id=$1', [company.tenantId])
    await query("UPDATE customers SET balance='12.000' WHERE id=$1", [company.customer])
    await query("UPDATE items SET selling_price='10.000', kind='product', duration_minutes=NULL WHERE id=$1", [company.item])

    const response = await createSale(saleRequest({
      customerId: company.customer,
      warehouseId: await warehouseOf(company),
      posOpeningEntryId: company.register.openingId,
      cartItems: [{ itemId: company.item, name: 'Service', quantity: 1, unitPrice: 10 }],
      subtotal: 10, discount: 0, tax: 0, total: 10,
      paymentMethod: 'cash', amountPaid: 1, creditAmount: 12,
    }, randomUUID()))
    const body = await response.json() as { id: string; error?: string; code?: string }
    expect([response.status, body.error ?? body.code ?? '']).toEqual([200, ''])

    expect((await query(`SELECT method, amount::numeric(14,3)::text AS amount,
      applied_amount::numeric(14,3)::text AS applied_amount
      FROM payments WHERE tenant_id=$1 AND sale_id=$2 ORDER BY method`,
    [company.tenantId, body.id])).rows).toEqual([
      { method: 'cash', amount: '1.000', applied_amount: '1.000' },
      { method: 'credit', amount: '9.000', applied_amount: '9.000' },
    ])
    expect((await query('SELECT balance::numeric(14,3)::text AS balance FROM customers WHERE tenant_id=$1 AND id=$2',
      [company.tenantId, company.customer])).rows).toEqual([{ balance: '3.000' }])
    expect((await query('SELECT count(*)::int AS count FROM gl_entries WHERE tenant_id=$1',
      [company.tenantId])).rows).toEqual([{ count: 0 }])
  }, 180000)

  it.each([
    { scenario: 'with change', suffix: '-change', paid: '2.000', change: '0.750' },
    { scenario: 'exact payment', suffix: '-exact', paid: '1.250', change: null },
  ])('GL-CASH-CHANGE restaurant: $scenario', async ({ suffix, paid, change }) => {
    const { a, a1, cashier, openings } = await seedRestaurantFixture(pglite, suffix)
    const { accounts } = await ledger({ pg: pglite, a }, true)
    mockAuthWithCompany.mockResolvedValue({ user: {
      id: cashier, tenantId: a.tenantId, tenantSlug: 'kitchen-a' + suffix,
      role: 'owner', mode: 'company', isOwner: true, businessType: 'restaurant',
    } })
    mockResolveUserIdRequired.mockResolvedValue(cashier)
    await query('UPDATE items SET track_stock=false WHERE id=$1', [a1.line.itemId])
    // restaurant_orders.updated_at is timestamp without time zone, so raw PGlite
    // parses OID 1114 in the process time zone while the app adapter treats it as
    // UTC. AT TIME ZONE 'UTC' returns timestamptz, parsed as the same instant in any zone.
    const { rows: [order] } = await pglite.query<{ updated_at: Date }>(
      "UPDATE restaurant_orders SET status='closed', created_by=$2 WHERE id=$1 RETURNING updated_at AT TIME ZONE 'UTC' AS updated_at",
      [a1.order.id, cashier],
    )
    const response = await createSale(saleRequest({
      restaurantOrderId: a1.order.id, orderType: 'takeaway', expectedUpdatedAt: order.updated_at.toISOString(),
      warehouseId: a1.warehouseId, posOpeningEntryId: openings[0].id,
      cartItems: [{ restaurantOrderItemId: a1.line.id, itemId: a1.line.itemId, name: a1.line.itemName,
        quantity: 1, unitPrice: '1.250', total: '1.250', modifiers: [], discount: '0.000', taxAmount: '0.000' }],
      subtotal: '1.250', total: '1.250', discount: '0.000', tax: '0.000', tipAmount: '0.000',
      paymentMethod: 'cash', amountPaid: paid,
    }, randomUUID()))
    const body = await response.json() as { id: string; error?: string; code?: string }
    expect([response.status, body.error ?? body.code ?? '']).toEqual([200, ''])

    const voucher = await saleVoucher(a.tenantId, body.id, accounts.cash, accounts.receivable)
    expect(voucher).toMatchObject({
      cashDebit: 1.25,
      grossCash: Number(paid),
      cashLines: change ? 2 : 1,
      changeLines: change ? [{ accountId: accounts.cash, amount: change }] : [],
      receivableNet: 0,
      balanced: true,
    })
  }, 180000)
})
