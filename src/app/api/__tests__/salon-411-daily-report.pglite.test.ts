/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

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
import { PUT as agreeDeposit } from '@/app/api/service-appointments/[id]/deposit/route'
import { POST as collectDeposit } from '@/app/api/service-appointments/[id]/deposit/collect/route'
import { seedDepositCompany } from '@/lib/appointments/test-support/service-deposit'
import { reserveFixture } from '@/lib/appointments/booking/test-support/fixtures'
import { computeShiftDrawerSummary, loadShiftDrawerEntry } from '@/lib/pos/shift-drawer-cash'
import { GET as getDeposit } from '@/app/api/service-appointments/[id]/deposit/route'
import { GET as getCredit } from '@/app/api/customers/[id]/credit/route'
import { GET as daily } from '@/app/api/pos-daily-summary/route'
import { POST as closeShift } from '@/app/api/pos-opening-entries/[id]/close/route'
import { GET as exportRows } from '@/app/api/export/route'
import { toMinor } from '@/lib/money'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock
const CURRENCY = 'KWD'

function saleRequest(body: unknown, idempotencyKey: string): NextRequest {
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify(body),
  })
}

function bookingRequest(method: string, body: object, idempotencyKey: string): NextRequest {
  return new NextRequest('https://example.test/api/service-appointments', {
    method,
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify(body),
  })
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) })

function query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> {
  return pglite.query(text, values as never[]) as unknown as Promise<{ rows: Record<string, unknown>[] }>
}

async function readGlLines(tenantId: string) {
  return (await query(
    `SELECT voucher_type, voucher_id, account_id, debit, credit
     FROM gl_entries
     WHERE tenant_id = $1
     ORDER BY voucher_type, voucher_id, account_id, debit DESC, credit DESC`,
    [tenantId],
  )).rows as {
    voucher_type: string
    voucher_id: string
    account_id: string
    debit: string
    credit: string
  }[]
}

function sortGlLines<T extends {
  voucher_type: string
  voucher_id: string
  account_id: string
  debit: string
  credit: string
}>(lines: T[]): T[] {
  const compareAsc = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0)
  return [...lines].sort((a, b) =>
    compareAsc(a.voucher_type, b.voucher_type)
    || compareAsc(a.voucher_id, b.voucher_id)
    || compareAsc(a.account_id, b.account_id)
    || compareAsc(b.debit, a.debit)
    || compareAsc(b.credit, a.credit),
  )
}

async function readDrawerCash(tenantId: string, actorId: string, openingId: string) {
  return withTenant({ user: { id: actorId, tenantId } }, async tx => {
    const entry = await loadShiftDrawerEntry(tx, tenantId, openingId)
    return computeShiftDrawerSummary({ db: tx, tenantId, entry: entry!, currency: CURRENCY })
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

async function readJson(response: Response) {
  const body = await response.json()
  if (response.status !== 200) throw new Error(`${response.status}: ${JSON.stringify(body)}`)
  return body
}

async function runShift() {
  const company = await seedDepositCompany(query as never, { country: 'KW', currency: CURRENCY, autoPost: true })
  const income = randomUUID()
  const receivable = randomUUID()
  const fiscalYear = randomUUID()
  const planId = randomUUID()
  const versionId = randomUUID()

  await query(
    `INSERT INTO chart_of_accounts (id, tenant_id, account_number, name, root_type, account_type, currency)
     VALUES ($1, $2, '4000', 'Sales', 'income', 'income_account', $4),
            ($3, $2, '1100', 'Receivable', 'asset', 'receivable', $4)`,
    [income, company.tenantId, receivable, CURRENCY],
  )
  const currentYear = new Date().getUTCFullYear()
  await query(
    `INSERT INTO fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)
     VALUES ($1, $2, $3, $4::date, $5::date, false)`,
    [fiscalYear, company.tenantId, String(currentYear), `${currentYear - 1}-01-01`, `${currentYear + 1}-12-31`],
  )
  await query(
    `UPDATE accounting_settings
     SET default_income_account_id = $2,
         default_receivable_account_id = $3,
         current_fiscal_year_id = $4
     WHERE tenant_id = $1`,
    [company.tenantId, income, receivable, fiscalYear],
  )
  const variance = randomUUID()
  await query(`INSERT INTO chart_of_accounts (id, tenant_id, account_number, name, root_type, account_type, currency)
    VALUES ($1, $2, '6900', 'Cash Over/Short', 'expense', 'expense_account', $3)`, [variance, company.tenantId, CURRENCY])
  await query('UPDATE accounting_settings SET default_cash_over_short_account_id = $1 WHERE tenant_id = $2',
    [variance, company.tenantId])
  await query(
    `INSERT INTO salon_commission_activations (tenant_id, epoch, activated_at, writer_version, pool_zone)
     VALUES ($1, 1, now(), 'salon-4-5/1', 'Asia/Kuwait')`,
    [company.tenantId],
  )
  const commissionPlan = {
    base: { enabled: true, calc: { kind: 'PCT' as const, bps: 1000 } },
    tiers: { enabled: false as const },
    package_sale: { enabled: false as const },
    commissionableLines: 'services' as const,
  }
  await query(
    `INSERT INTO commission_plans (id, tenant_id, name, plan)
     VALUES ($1, $2, 'Journey 10pct Plan', $3::jsonb)`,
    [planId, company.tenantId, JSON.stringify(commissionPlan)],
  )
  await query(
    `INSERT INTO commission_plan_versions (id, tenant_id, plan_id, user_id, version, effective_from, plan)
     VALUES ($1, $2, $3, $4, 1, '2020-01-01'::date, $5::jsonb)`,
    [versionId, company.tenantId, planId, company.staff, JSON.stringify(commissionPlan)],
  )
  await query("UPDATE items SET selling_price = '8.000' WHERE id = $1", [company.item])

  const appointmentId = await reserveFixture(query as never, company, { day: '2099-05-01' })
  await query(
    `INSERT INTO service_appointment_lines
       (tenant_id, appointment_id, item_id, position, service_name, duration_minutes, buffer_minutes)
     VALUES ($1, $2, $3, 1, 'Signature service', 30, 10)`,
    [company.tenantId, appointmentId, company.item],
  )
  await query(
    `INSERT INTO service_appointment_events
       (tenant_id, appointment_id, version, actor_id, branch_id, staff_user_id, status, starts_at, blocked_until, kind)
     SELECT tenant_id, id, version, created_by, branch_id, staff_user_id, status, starts_at, blocked_until, 'created'
     FROM service_appointments WHERE tenant_id = $1 AND id = $2`,
    [company.tenantId, appointmentId],
  )
  await query("UPDATE service_appointments SET status = 'arrived' WHERE id = $1", [appointmentId])

  const warehouse = (await query(
    'SELECT id FROM warehouses WHERE tenant_id = $1 AND branch_id = $2',
    [company.tenantId, company.east],
  )).rows[0].id as string

  mockAuthWithCompany.mockResolvedValue({
    user: {
      id: company.actor,
      accountId: null,
      email: 'manager@journey.test',
      name: 'Manager',
      role: 'manager',
      tenantId: company.tenantId,
      tenantSlug: company.tenantId,
      tenantName: 'Salon Journey',
      businessType: 'salon',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: false,
      mode: 'company' as const,
    },
  } as Awaited<ReturnType<typeof authWithCompany>>)
  mockResolveUserIdRequired.mockResolvedValue(company.actor)

  const { tenantId, east, west, actor, customer } = company
  const { openingId, profileId } = company.register
  const credit = () => getCredit(new NextRequest(`http://localhost/api/customers/${customer}/credit`), ctx(customer)).then(readJson)
  const idleDrawer = () => readDrawerCash(tenantId, actor, company.otherRegister.openingId)
  const before = {
    credit: await credit(), gl: await readGlLines(tenantId), west: await idleDrawer(),
    east: await readDrawerCash(tenantId, actor, openingId),
  }
  const agreed = await agreeDeposit(
    bookingRequest('PUT', { amount: '2.000', expectedAppointmentVersion: 1 }, randomUUID()),
    ctx(appointmentId),
  )
  expect(agreed.status).toBe(201)
  const collected = await collectDeposit(
    bookingRequest('POST', {
      method: 'cash',
      amount: '2.000',
      branchId: company.east,
      openingId: company.register.openingId,
      profileId: company.register.profileId,
      expectedAppointmentVersion: 1,
      expectedDepositVersion: 1,
    }, randomUUID()),
    ctx(appointmentId),
  )
  expect(collected.status).toBe(200)
  const collectedBody = await collected.json() as { id: string; eventId: string; version: number }
  const depositId = collectedBody.id
  const collectEventId = collectedBody.eventId
  expect(collectedBody.version).toBe(2)

  const drawerAfterDeposit = await readDrawerCash(company.tenantId, company.actor, company.register.openingId)
  expect(drawerAfterDeposit.expectedCash).toBe('22.000')

  const saleKey = randomUUID()
  const salePayload = {
    appointment: { id: appointmentId, version: 1, depositVersion: 2 },
    customerId: company.customer,
    warehouseId: warehouse,
    posOpeningEntryId: company.register.openingId,
    cartItems: [{
      itemId: company.item,
      name: 'Signature service',
      quantity: 1,
      unitPrice: 8,
      performers: [{ userId: company.staff, shareBps: 10000 }],
    }],
    subtotal: 8,
    discount: 0,
    tax: 0,
    total: 8,
    paymentMethod: 'cash',
    amountPaid: 6,
  }
  const firstSale = await createSale(saleRequest(salePayload, saleKey))
  expect(firstSale.status).toBe(200)
  const firstSaleBody = await firstSale.json() as { id: string; appointmentAdvance: string }
  const saleId = firstSaleBody.id
  expect(firstSaleBody.appointmentAdvance).toBe('2.000')
  const drawerAfterSale = await readDrawerCash(company.tenantId, company.actor, company.register.openingId)
  expect(drawerAfterSale.expectedCash).toBe('28.000')

  const originalLineId = (await query(
    'SELECT id FROM sale_items WHERE tenant_id = $1 AND sale_id = $2',
    [company.tenantId, saleId],
  )).rows[0].id as string

  const returnKey = randomUUID()
  const returnPayload = {
    customerId: company.customer,
    warehouseId: warehouse,
    posOpeningEntryId: company.register.openingId,
    isReturn: true,
    returnAgainst: saleId,
    refundMethod: 'cash',
    refundAmount: 4,
    subtotal: -4,
    discount: 0,
    tax: 0,
    total: -4,
    cartItems: [{
      itemId: company.item,
      name: 'Signature service',
      unitPrice: 8,
      originalSaleItemId: originalLineId,
      quantity: '-0.5',
    }],
  }
  const firstReturn = await createSale(saleRequest(returnPayload, returnKey))
  expect(firstReturn.status).toBe(200)
  const firstReturnBody = await firstReturn.json() as {
    id: string
    refundAmount: number
    depositReturned: number
  }
  const returnSaleId = firstReturnBody.id
  expect(firstReturnBody.depositReturned).toBe(1)
  expect(firstReturnBody.refundAmount).toBe(3)

  const drawer = await readDrawerCash(tenantId, actor, openingId)
  const beforeClose = await readGlLines(tenantId)
  const closeResponse = await closeShift(new NextRequest(`http://localhost/api/pos-opening-entries/${openingId}/close`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ posProfileId: profileId, actualAmounts: [{ paymentMethod: 'cash', amount: '25.000' }] }),
  }), ctx(openingId))
  const close = { status: closeResponse.status, body: await closeResponse.json() }
  const events = (await query(`SELECT id, kind, amount, currency, branch_id, operation_id, source_event_id,
    sale_id, pos_opening_entry_id, advance_account_id, occurred_at FROM service_deposit_events
    WHERE tenant_id = $1 AND deposit_id = $2 ORDER BY sequence`, [tenantId, depositId])).rows
  const documents = (await query(`SELECT id, invoice_no, branch_id, pos_opening_entry_id, total, is_return, return_against,
    created_at::date::text AS day FROM sales WHERE tenant_id = $1 ORDER BY total DESC`, [tenantId])).rows
  const day = String(documents[0].day)
  const report = (branch: string, date = day) => daily(new NextRequest(
    `http://localhost/api/pos-daily-summary?date=${date}&branchId=${branch}`)).then(readJson)
  return { company, tenantId, east, west, openingId, profileId, customer, appointmentId, saleId, returnSaleId,
    income, receivable, depositId, collectEventId, events, documents, day, credit, idleDrawer, report,
    before, drawer, beforeClose, close }
}

describe('EX1 A-P10.1 posted cash, one shift and its daily report', () => {
  let shift: Awaited<ReturnType<typeof runShift>>
  beforeAll(async () => {
    shift = await runShift()
  }, 180000)

  it('links all three vouchers to the same deposit history, original and return; no spendable credit', async () => {
    const { company, income, receivable, saleId, returnSaleId, collectEventId, events, before, day,
      tenantId, east, openingId, documents, depositId, appointmentId, customer, credit, beforeClose } = shift
    expect(before.gl).toEqual([])
    expect(before.credit).toMatchObject({ customerId: customer, balance: '0.000', transactions: [] })
    expect(await credit()).toEqual(before.credit)
    expect(documents).toMatchObject([
      { id: saleId, total: '8.000', is_return: false, branch_id: east, pos_opening_entry_id: openingId, return_against: null, day },
      { id: returnSaleId, total: '4.000', is_return: true, branch_id: east, pos_opening_entry_id: openingId, return_against: saleId, day },
    ])
    expect(events).toMatchObject([
      { id: collectEventId, kind: 'collect', amount: '2.000', pos_opening_entry_id: openingId, branch_id: east },
      { kind: 'apply', amount: '2.000', operation_id: saleId, sale_id: saleId, source_event_id: collectEventId,
        branch_id: east, advance_account_id: company.advance },
      { kind: 'unapply', amount: '1.000', operation_id: returnSaleId, source_event_id: events[1].id,
        branch_id: east, advance_account_id: company.advance },
    ])
    const wallet = await readJson(await getDeposit(new NextRequest(
      `http://localhost/api/service-appointments/${appointmentId}/deposit`), ctx(appointmentId)))
    expect(wallet).toMatchObject({ branchId: east, currency: CURRENCY,
      deposit: { id: depositId, collected: '2.000', applied: '1.000', remaining: '1.000', reserved: '1.000',
        refunded: '0.000', credited: '0.000', free: '0.000', collectingBranchId: east },
      history: events.map(({ id, kind, amount }) => ({ id, kind, amount, branchId: east })),
    })
    expect(beforeClose).toEqual(sortGlLines([
      { voucher_type: 'service_deposit', voucher_id: collectEventId, account_id: company.cash, debit: '2.000', credit: '0.000' },
      { voucher_type: 'service_deposit', voucher_id: collectEventId, account_id: company.advance, debit: '0.000', credit: '2.000' },
      { voucher_type: 'sale', voucher_id: saleId, account_id: receivable, debit: '8.000', credit: '0.000' },
      { voucher_type: 'sale', voucher_id: saleId, account_id: income, debit: '0.000', credit: '8.000' },
      { voucher_type: 'sale', voucher_id: saleId, account_id: company.cash, debit: '6.000', credit: '0.000' },
      { voucher_type: 'sale', voucher_id: saleId, account_id: receivable, debit: '0.000', credit: '6.000' },
      { voucher_type: 'sale', voucher_id: saleId, account_id: company.advance, debit: '2.000', credit: '0.000' },
      { voucher_type: 'sale', voucher_id: saleId, account_id: receivable, debit: '0.000', credit: '2.000' },
      { voucher_type: 'refund', voucher_id: returnSaleId, account_id: income, debit: '4.000', credit: '0.000' },
      { voucher_type: 'refund', voucher_id: returnSaleId, account_id: company.cash, debit: '0.000', credit: '3.000' },
      { voucher_type: 'refund', voucher_id: returnSaleId, account_id: company.advance, debit: '0.000', credit: '1.000' },
    ]))
    const balances = (await query(`SELECT account_id, SUM(credit - debit)::numeric(16,3)::text AS net
      FROM gl_entries WHERE tenant_id = $1 GROUP BY account_id`, [tenantId])).rows
    expect(Object.fromEntries(balances.map(row => [row.account_id, row.net]))).toEqual({
      [company.advance]: wallet.deposit.remaining, [company.cash]: '-5.000', [income]: '4.000', [receivable]: '0.000',
    })
    expect((await query(`SELECT DISTINCT posting_date::text AS day FROM gl_entries WHERE tenant_id = $1`, [tenantId])).rows)
      .toEqual([{ day }])
    console.info('EX1 ledger', JSON.stringify({ tenantId, east, openingId, appointmentId, depositId, events, documents,
      day, balances, beforeClose, deposit: wallet.deposit, credit: before.credit }))
  })

  it('closes the actual opening at 25.000, with no variance voucher or second application receipt', async () => {
    const { close, before, drawer, openingId, profileId, east, tenantId, saleId, returnSaleId, beforeClose, day } = shift
    expect(before.east.expectedCash).toBe('20.000')
    expect(drawer).toMatchObject({ expectedCash: '25.000', keptByMethod: { cash: '5.000' },
      totalSales: '8.000', totalReturns: '4.000', netSales: '4.000', transactionCount: 2 })
    expect(close).toMatchObject({ status: 200, body: { success: true,
      closingEntry: { id: expect.any(String), openingEntryId: openingId, branchId: east, posProfileId: profileId,
        status: 'submitted', closingTime: expect.stringMatching(`^${day}T`) },
      reconciliation: [{ paymentMethod: 'cash', openingAmount: '20.000', expectedAmount: '25.000',
        actualAmount: '25.000', variance: 0 }],
      summary: { totalSales: 8, totalReturns: 4, netSales: 4, totalTransactions: 2, totalVariance: 0 },
    } })
    const rows: { id: string; payments: { saleId: string; posOpeningEntryId: string; method: string; amount: string }[] }[] =
      close.body.closingEntry.openingEntry.sales
    expect(rows).toHaveLength(2)
    const payments = rows.flatMap(row => row.payments.map(payment => ({
      document: row.id, sale: payment.saleId, opening: payment.posOpeningEntryId, method: payment.method,
      fils: toMinor(payment.amount, CURRENCY),
    })))
    expect(payments).toHaveLength(2)
    expect(payments).toEqual(expect.arrayContaining([
      { document: saleId, sale: saleId, opening: openingId, method: 'cash', fils: BigInt(6000) },
      { document: returnSaleId, sale: returnSaleId, opening: openingId, method: 'cash', fils: BigInt(-3000) },
    ]))
    expect(await readGlLines(tenantId)).toEqual(beforeClose)
  })

  it('reads the submitted close and the exact dated collect/apply/unapply IDs in East', async () => {
    const { report, east, day, events, close, drawer } = shift
    const result = await report(east)
    console.info('EX1 daily', JSON.stringify(result))
    const cash = { paymentMethod: 'cash', openingAmount: '20.000', expectedAmount: '25.000',
      actualAmount: '25.000', variance: '0.000' }
    const receipt = { method: 'cash', currency: CURRENCY, amount: '2.000' }
    const totals = { totalSales: '8.000', totalReturns: '4.000', netSales: '4.000', totalTransactions: 2 }
    expect(result).toMatchObject({ date: day, totalShifts: 1, summary: { ...totals, totalVariance: '0.000' },
      shifts: [{ ...totals, id: close.body.closingEntry.id, status: 'submitted',
        closingTime: close.body.closingEntry.closingTime, reconciliation: [cash] }],
      paymentMethodBreakdown: [cash], depositReceipts: [receipt], depositNetByMethod: [receipt],
      depositNetTotals: [{ currency: CURRENCY, amount: '2.000' }], depositRefunds: [],
      depositRefundsDue: [{ branchId: east, currency: CURRENCY, amount: '1.000' }],
    })
    expect(result.paymentMethodBreakdown[0].expectedAmount).toBe(drawer.expectedCash)
    expect(result.depositMovements).toHaveLength(3)
    for (const event of events) {
      const at = (event.occurred_at as Date).toISOString()
      expect(at.slice(0, 10)).toBe(day)
      expect(result.depositMovements).toContainEqual(expect.objectContaining({
        id: event.id, kind: event.kind, amount: event.amount, currency: CURRENCY, occurredAt: at, collectedBy: 'East',
      }))
    }
  })

  it('leaves West untouched and excludes this shift and all movements from the preceding day', async () => {
    const { west, east, idleDrawer, before, report, day, tenantId, beforeClose } = shift
    expect(before.west.expectedCash).toBe('20.000')
    expect(await idleDrawer()).toEqual(before.west)
    const previous = new Date(`${day}T00:00:00Z`)
    previous.setUTCDate(previous.getUTCDate() - 1)
    for (const [branch, date] of [[west, day], [east, previous.toISOString().slice(0, 10)]]) {
      const result = await report(branch, date)
      expect(result).toMatchObject({ date, totalShifts: 0, shifts: [], paymentMethodBreakdown: [],
        depositMovements: [], depositReceipts: [], depositRefunds: [], depositNetTotals: [], depositNetByMethod: [],
        depositRefundsDue: [], summary: { totalTransactions: 0 } })
      for (const field of ['totalSales', 'totalReturns', 'netSales', 'totalVariance']) {
        expect(toMinor(result.summary[field], CURRENCY)).toBe(BigInt(0))
      }
    }
    expect((await query(`SELECT id FROM sales WHERE tenant_id = $1 AND branch_id = $2
      UNION ALL SELECT id FROM service_deposit_events WHERE tenant_id = $1 AND branch_id = $2
      UNION ALL SELECT id FROM refunds WHERE tenant_id = $1 AND branch_id = $2
      UNION ALL SELECT id FROM pos_closing_entries WHERE tenant_id = $1 AND branch_id = $2`, [tenantId, west])).rows).toEqual([])
    expect(await readGlLines(tenantId)).toEqual(beforeClose)
  })

  it('exports the linked sales and actual cash payout for the same posting day', async () => {
    const { tenantId, day, documents, saleId, returnSaleId, east, beforeClose } = shift
    const csv = async (entity: string, fields: string, count: string) => {
      const response = await exportRows(new NextRequest(
        `http://localhost/api/export?entity=${entity}&format=csv&fields=${fields}&startDate=${day}&endDate=${day}`))
      const data = await response.text()
      expect({ status: response.status, count: response.headers.get('X-Row-Count'), data })
        .toMatchObject({ status: 200, count, data: expect.stringContaining('ID,') })
      console.info('EX1 export', entity, data)
      return data.split('\n').slice(1)
    }
    const invoices = await csv('sales', 'id,invoiceNo,total,isReturn,createdAt', '2')
    expect(invoices).toHaveLength(2)
    expect(invoices).toEqual(expect.arrayContaining([
      expect.stringMatching(`^${saleId},${documents[0].invoice_no},8[.]000,No,${day} `),
      expect.stringMatching(`^${returnSaleId},${documents[1].invoice_no},4[.]000,Yes,${day} .*,-4[.]000$`),
    ]))
    const refunds = (await query(`SELECT id, sale_id, original_sale_id, amount, branch_id FROM refunds WHERE tenant_id = $1`,
      [tenantId])).rows
    expect(refunds).toMatchObject([{ sale_id: returnSaleId, original_sale_id: saleId, amount: '3.000', branch_id: east }])
    const payout = await csv('refunds', 'id,saleInvoiceNo,originalInvoiceNo,amount,method,createdAt', '1')
    expect(payout).toEqual([expect.stringMatching(
      `^${refunds[0].id},${documents[1].invoice_no},${documents[0].invoice_no},3[.]000,cash,${day} `)])
    expect(await readGlLines(tenantId)).toEqual(beforeClose)
  })
})
