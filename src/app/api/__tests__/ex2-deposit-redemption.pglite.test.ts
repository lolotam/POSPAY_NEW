/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { POST as collect } from '@/app/api/service-appointments/[id]/deposit/collect/route'
import { POST as dispose } from '@/app/api/service-appointments/[id]/deposit/disposition/route'
import { PUT as agree } from '@/app/api/service-appointments/[id]/deposit/route'
import { POST as changeStatus } from '@/app/api/service-appointments/[id]/status/route'
import { POST as createSale } from '@/app/api/sales/route'
import { authWithCompany } from '@/lib/auth'
import { reserveFixture, seedBookingEvidence } from '@/lib/appointments/booking/test-support/fixtures'
import { seedDepositCompany } from '@/lib/appointments/test-support/service-deposit'
import { closeAllPools, withTenant } from '@/lib/db'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { computeShiftDrawerSummary, loadShiftDrawerEntry } from '@/lib/pos/shift-drawer-cash'
import { broadcastChange, logAndBroadcast } from '@/lib/websocket/broadcast'

let pg: Awaited<ReturnType<typeof createMigratedPglite>>
let mockPool: ReturnType<typeof pgliteAsPool>
const previousRole = process.env.DATABASE_APP_ROLE

jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/db/pool', () => ({ getSharedPool: () => mockPool, getTenantPool: () => mockPool, closeSharedPool: jest.fn() }))
jest.mock('@/lib/auth', () => ({
  ...jest.requireActual('@/lib/auth/resolve-user'),
  authWithCompany: jest.fn(),
}))
jest.mock('@/lib/websocket/broadcast', () => ({ broadcastChange: jest.fn(), broadcastAccountChange: jest.fn(), logAndBroadcast: jest.fn() }))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn(), logInfo: jest.fn() }))
jest.mock('@/lib/ai/anomaly-detector', () => ({ checkSaleAnomalies: jest.fn(), checkRefundAnomalies: jest.fn(), checkDuplicateTransaction: jest.fn() }))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  pg = await createMigratedPglite()
  mockPool = pgliteAsPool(pg)
}, 120_000)

afterAll(async () => {
  try {
    await closeAllPools()
  } finally {
    if (previousRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = previousRole
    await pg?.close()
  }
})

function request(method: 'POST' | 'PUT', path: string, key: string, body: object) {
  return new NextRequest(`http://localhost/api/${path}`, {
    method, headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify(body),
  })
}

async function json(response: Response, status: number) {
  const body = await response.json()
  expect({ status: response.status, body }).toMatchObject({ status })
  return body
}

const snapshotTables = [
  'service_appointments', 'service_appointment_events', 'service_deposits', 'service_deposit_events',
  'service_deposit_refunds', 'service_deposit_refund_instructions', 'service_deposit_work',
  'customers', 'customer_credit_transactions', 'sales', 'sale_items', 'payments', 'refunds',
  'gl_entries', 'chart_of_accounts', 'stock_movements', 'warehouse_stock', 'pos_opening_entries',
  'pos_opening_balances', 'pos_payment_attempts', 'gateway_transactions', 'notification_logs',
  'idempotency_keys', 'activity_logs', 'document_counters',
] as const

type SnapshotTable = typeof snapshotTables[number]
type SnapshotRow<T extends SnapshotTable> = T extends 'service_deposit_events'
  ? { id: string; sequence: number }
  : T extends 'customer_credit_transactions' ? { id: string } : unknown

const compositeSnapshotOrder: Partial<Record<SnapshotTable, string>> = {
  service_appointment_events: 'tenant_id, appointment_id, version',
  document_counters: 'tenant_id, series',
  idempotency_keys: 'tenant_id, scope, key',
}

it('EX2 AC1/AC2 redeems exactly one posted no-show credit without fee, drawer movement or a second spend', async () => {
  const company = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: true })
  const { tenantId, customer, actor, item, east, cash, advance, register, otherRegister } = company
  const fiscalYear = randomUUID()
  const revenue = randomUUID()
  const receivable: string = randomUUID()
  await pg.query(`INSERT INTO fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)
    VALUES ($1,$2,'EX2 posting year',date_trunc('year', CURRENT_DATE)::date,
      (date_trunc('year', CURRENT_DATE) + interval '1 year - 1 day')::date,false)`, [fiscalYear, tenantId])
  await pg.query(`INSERT INTO chart_of_accounts (id, tenant_id, account_number, name, root_type, account_type, currency)
    VALUES ($2,$1,'4000','Service Revenue','income','income_account','KWD'),
      ($3,$1,'1100','Accounts Receivable','asset','receivable','KWD')`, [tenantId, revenue, receivable])
  await pg.query(`UPDATE accounting_settings SET current_fiscal_year_id=$2, default_income_account_id=$3,
    default_receivable_account_id=$4 WHERE tenant_id=$1`, [tenantId, fiscalYear, revenue, receivable])
  await pg.query(`INSERT INTO modes_of_payment (tenant_id, name, type, method_key, default_account_id)
    VALUES ($1,'Cash','cash','cash',$2)`, [tenantId, cash])
  await pg.query(`INSERT INTO salon_commission_activations (tenant_id, epoch, activated_at, writer_version, pool_zone)
    VALUES ($1,1,'2026-01-01T00:00:00Z','salon-4-5/1','Asia/Kuwait')`, [tenantId])
  await pg.query(`UPDATE items SET selling_price='2.000', cost_price='0.000' WHERE tenant_id=$1 AND id=$2`, [tenantId, item])
  const start = new Date(Date.now() - 5 * 60_000).toISOString()
  const appointment = await reserveFixture(pg.query.bind(pg), company, { day: start.slice(0, 10), time: start.slice(11, 16) })
  await seedBookingEvidence(pg.query.bind(pg), company, appointment)
  const context = { params: Promise.resolve({ id: appointment }) }
  const bookingPath = `service-appointments/${appointment}`
  const session = {
    user: {
      id: actor, accountId: null, role: 'manager', email: 'operator@example.test', name: 'Operator',
      tenantId, tenantSlug: tenantId, tenantName: 'EX2 Salon', businessType: 'salon',
      mode: 'company', isOwner: false, isSuperAdmin: false, aiEnabled: false,
    },
  } satisfies NonNullable<Awaited<ReturnType<typeof authWithCompany>>>
  jest.mocked(authWithCompany).mockResolvedValue(session)

  const rows = async <T extends SnapshotTable>(table: T) => (await pg.query<SnapshotRow<T>>(
    `SELECT * FROM ${table} WHERE tenant_id=$1 ORDER BY ${compositeSnapshotOrder[table] ?? 'id'}`, [tenantId],
  )).rows
  const drawer = (openingId: string) => withTenant(session, async tx => {
    const entry = await loadShiftDrawerEntry(tx, tenantId, openingId)
    if (!entry) throw new Error('Missing fixture opening')
    return (await computeShiftDrawerSummary({ db: tx, tenantId, entry, currency: 'KWD' })).expectedCash
  })
  const drawers = async () => [await drawer(register.openingId), await drawer(otherRegister.openingId)]
  const balance = async () => (await pg.query(`SELECT balance FROM customers WHERE tenant_id=$1 AND id=$2`, [tenantId, customer])).rows
  const snapshot = async () => ({
    tables: await Promise.all(snapshotTables.map(rows)), drawers: await drawers(),
    effects: [jest.mocked(broadcastChange).mock.calls.length, jest.mocked(logAndBroadcast).mock.calls.length],
  })
  const journal = async (id: string, type: string, expectedFiscalYearId: string, legs: string[][]) => {
    const entries = (await pg.query<{ account_id: string; debit: string; credit: string }>(
      `SELECT tenant_id, fiscal_year_id, voucher_id, voucher_type, account_id, debit, credit, party_type, party_id
       FROM gl_entries WHERE tenant_id=$1 AND voucher_id=$2 ORDER BY id`, [tenantId, id],
    )).rows
    for (const entry of entries) {
      expect(entry).toMatchObject({
        tenant_id: tenantId, voucher_id: id, voucher_type: type, fiscal_year_id: expectedFiscalYearId,
      })
      if (type === 'sale' && [advance, receivable].includes(entry.account_id)) {
        expect(entry).toMatchObject({ party_type: 'customer', party_id: customer })
      }
    }
    expect(entries.map(entry => [entry.account_id, entry.debit, entry.credit]).sort()).toEqual(legs.sort())
  }

  expect(await drawers()).toEqual(['20.000', '20.000'])
  expect(await balance()).toEqual([{ balance: '0.000' }])
  expect(await rows('customer_credit_transactions')).toEqual([])
  expect(await rows('gl_entries')).toEqual([])
  const terms = await json(await agree(request('PUT', `${bookingPath}/deposit`, randomUUID(), {
    amount: '2.000', expectedAppointmentVersion: 1,
  }), context), 201)
  expect(terms).toMatchObject({ id: expect.any(String), appointmentId: appointment, customerId: customer,
    branchId: east, currency: 'KWD', agreedAmount: '2.000', state: 'awaiting' })
  const collectKey = randomUUID()
  const receipt = await json(await collect(request('POST', `${bookingPath}/deposit/collect`, collectKey, {
    method: 'cash', amount: '2.000', branchId: east, expectedAppointmentVersion: 1,
    expectedDepositVersion: 1, openingId: register.openingId, profileId: register.profileId,
  }), context), 200)
  expect(receipt).toMatchObject({ id: terms.id, eventId: expect.any(String), amount: '2.000', state: 'held', version: 2 })
  const heldEvents = await rows('service_deposit_events')
  expect(heldEvents).toMatchObject([{
    id: receipt.eventId, tenant_id: tenantId, deposit_id: terms.id, kind: 'collect', method: 'cash', amount: '2.000',
    currency: 'KWD', operation_id: collectKey, branch_id: east, pos_opening_entry_id: register.openingId,
    posting_state: 'posted', advance_account_id: advance, tender_account_id: cash, source_event_id: null,
  }])
  await journal(receipt.eventId, 'service_deposit', fiscalYear, [[cash, '2.000', '0.000'], [advance, '0.000', '2.000']])
  const heldGL = await rows('gl_entries')
  expect(heldGL).toHaveLength(2)
  expect(await drawers()).toEqual(['22.000', '20.000'])
  expect(await json(await changeStatus(request('POST', `${bookingPath}/status`, randomUUID(), {
    action: 'no_show', expectedVersion: 1,
  }), context), 200)).toEqual({ id: appointment, version: 2, status: 'no_show' })
  expect(await rows('service_appointment_events')).toEqual(expect.arrayContaining([expect.objectContaining({
    tenant_id: tenantId, appointment_id: appointment, branch_id: east, status: 'no_show', version: 2,
  })]))
  expect(await rows('service_deposits')).toMatchObject([{ id: terms.id, state: 'decision_due', version: 3 }])
  expect(await balance()).toEqual([{ balance: '0.000' }])
  expect(await rows('customer_credit_transactions')).toEqual([])

  const dispositionKey = randomUUID()
  expect(await json(await dispose(request('POST', `${bookingPath}/deposit/disposition`, dispositionKey, {
    method: 'credit', amount: '2.000', expectedAppointmentVersion: 2, expectedDepositVersion: 3,
  }), context), 200)).toEqual({ id: terms.id, state: 'settled' })
  const creditRows = await rows('customer_credit_transactions')
  expect(creditRows).toMatchObject([{
    id: expect.any(String), tenant_id: tenantId, customer_id: customer, type: 'add', amount: '2.000',
    balance_after: '2.000', reference_type: 'service_deposit', reference_id: terms.id,
  }])
  const depositEvents = (await rows('service_deposit_events')).sort((a, b) => Number(a.sequence) - Number(b.sequence))
  expect(depositEvents).toEqual([...heldEvents, expect.objectContaining({
    id: expect.any(String), tenant_id: tenantId, deposit_id: terms.id, kind: 'credit', amount: '2.000',
    currency: 'KWD', operation_id: dispositionKey, branch_id: east, approver_id: actor, pos_opening_entry_id: null,
    source_event_id: receipt.eventId, credit_transaction_id: creditRows[0].id, posting_state: 'not_applicable',
  })])
  const settledDeposit = await rows('service_deposits')
  expect(settledDeposit).toMatchObject([{
    id: terms.id, tenant_id: tenantId, appointment_id: appointment, customer_id: customer, currency: 'KWD',
    collecting_branch_id: east, state: 'settled', version: 4, collected: '2.000', credited: '2.000',
    refunded: '0.000', refund_reserved: '0.000', applied: '0.000', sale_id: null,
  }])
  expect(await rows('activity_logs')).toEqual(expect.arrayContaining([expect.objectContaining({
    tenant_id: tenantId, entity_id: terms.id, metadata: expect.objectContaining({
      eventId: depositEvents[1].id, sourceEventId: receipt.eventId, appointmentId: appointment,
      customerId: customer, collectingBranchId: east, beforeLiability: '2.000', afterLiability: '0.000',
    }),
  })]))
  expect(await balance()).toEqual([{ balance: '2.000' }])
  expect(await rows('gl_entries')).toEqual(heldGL)
  expect(await drawers()).toEqual(['22.000', '20.000'])

  const [{ warehouse_id: warehouseId }] = (await pg.query<{ warehouse_id: string }>(
    `SELECT warehouse_id FROM pos_opening_entries WHERE tenant_id=$1 AND id=$2`, [tenantId, register.openingId],
  )).rows
  const saleBody = {
    customerId: customer, warehouseId, posOpeningEntryId: register.openingId,
    cartItems: [{ itemId: item, name: 'Service', quantity: 1, unitPrice: '2.000', total: '2.000' }],
    subtotal: '2.000', total: '2.000', tax: '0.000', discount: '0.000',
    paymentMethod: 'cash', amountPaid: '0.000', creditAmount: '2.000',
  }
  const saleKey = randomUUID()
  const sell = (key: string) => createSale(request('POST', 'sales', key, saleBody))
  const sale = await json(await sell(saleKey), 200)
  expect(sale).toMatchObject({ id: expect.any(String), invoiceNo: expect.any(String) })
  expect(await rows('sales')).toMatchObject([{
    id: sale.id, invoice_no: sale.invoiceNo, tenant_id: tenantId, customer_id: customer, branch_id: east,
    pos_opening_entry_id: register.openingId, status: 'completed', total: '2.000', paid_amount: '2.000', tax_amount: '0.000',
  }])
  expect(await rows('sale_items')).toMatchObject([{
    tenant_id: tenantId, sale_id: sale.id, item_id: item, quantity: '1.000', total: '2.000',
  }])
  expect(await rows('payments')).toMatchObject([{
    tenant_id: tenantId, sale_id: sale.id, branch_id: east, method: 'credit', amount: '2.000',
    applied_amount: '2.000', pos_opening_entry_id: null,
  }])
  const spent = await rows('customer_credit_transactions')
  expect(spent).toHaveLength(2)
  expect(spent).toContainEqual(creditRows[0])
  expect(spent).toContainEqual(expect.objectContaining({
    tenant_id: tenantId, customer_id: customer, type: 'use', amount: '2.000', balance_after: '0.000',
    reference_type: 'sale', reference_id: sale.id,
  }))
  expect(await balance()).toEqual([{ balance: '0.000' }])
  await journal(sale.id, 'sale', fiscalYear, [
    [advance, '2.000', '0.000'], [revenue, '0.000', '2.000'],
    [receivable, '2.000', '0.000'], [receivable, '0.000', '2.000'],
  ])
  const allGL = await rows('gl_entries')
  expect(allGL).toHaveLength(6)
  expect(allGL).toEqual(expect.arrayContaining(heldGL))
  expect(await rows('service_deposits')).toEqual(settledDeposit)
  expect((await rows('service_deposit_events')).sort((a, b) => Number(a.sequence) - Number(b.sequence))).toEqual(depositEvents)
  expect(await drawers()).toEqual(['22.000', '20.000'])
  for (const table of ['refunds', 'service_deposit_refunds', 'service_deposit_refund_instructions', 'service_deposit_work',
    'stock_movements', 'warehouse_stock', 'pos_payment_attempts', 'gateway_transactions', 'notification_logs'] as const) {
    expect({ table, entries: await rows(table) }).toEqual({ table, entries: [] })
  }
  expect(await rows('idempotency_keys')).toContainEqual(expect.objectContaining({
    tenant_id: tenantId, branch_id: east, scope: 'sale.create', key: saleKey,
    resource_id: sale.id, status: 'done', response_status: 200,
  }))

  const once = await snapshot()
  const replay = await sell(saleKey)
  expect(replay.headers.get('Idempotent-Replay')).toBe('true')
  expect(await json(replay, 200)).toEqual(sale)
  expect(await snapshot()).toEqual(once)
  const rejected = await sell(randomUUID())
  expect(rejected.headers.get('Idempotent-Replay')).toBeNull()
  expect(await json(rejected, 400)).toEqual({ error: 'Insufficient customer credit balance' })
  expect(await snapshot()).toEqual(once)
}, 60_000)
