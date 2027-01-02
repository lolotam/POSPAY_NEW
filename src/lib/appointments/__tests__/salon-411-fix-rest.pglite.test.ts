/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

/**
 * Defect checks F3..F10 of station 4.11 (spec 016). Each describe asserts the
 * behaviour the specification requires; a failing assertion confirms a defect.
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
import { serviceDeposits } from '@/lib/db/schema'
import { POST as createSale } from '@/app/api/sales/route'
import { GET as readPosDraft } from '@/app/api/service-appointments/[id]/pos-draft/route'
import { GET as readDepositRoute, PUT as agreeDeposit } from '@/app/api/service-appointments/[id]/deposit/route'
import { POST as collectDeposit } from '@/app/api/service-appointments/[id]/deposit/collect/route'
import { POST as approve } from '@/app/api/service-appointments/[id]/deposit/approval/route'
import { POST as adjust } from '@/app/api/service-appointments/[id]/deposit/adjust/route'
import { POST as status } from '@/app/api/service-appointments/[id]/status/route'
import { POST as disposition } from '@/app/api/service-appointments/[id]/deposit/disposition/route'
import { GET as attention } from '@/app/api/service-appointments/attention/route'
import { POST as selectRefund } from '@/app/api/service-appointments/[id]/deposit/refunds/[refundId]/select/route'
import { POST as confirmRefund } from '@/app/api/service-appointments/[id]/deposit/refunds/[refundId]/confirm/route'
import { POST as reconcileRefund } from '@/app/api/service-appointments/[id]/deposit/refunds/[refundId]/reconcile/route'
import { seedDepositCompany } from '@/lib/appointments/test-support/service-deposit'
import { reserveFixture, seedBookingShift } from '@/lib/appointments/booking/test-support/fixtures'
import { appendDepositEvent } from '@/lib/appointments/deposits/posting'
import { readDepositLiability } from '@/lib/appointments/deposits/liability'
import { computeShiftDrawerSummary, loadShiftDrawerEntry } from '@/lib/pos/shift-drawer-cash'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock
const CURRENCY = 'KWD'

function saleRequest(body: unknown, idempotencyKey?: string): NextRequest {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (idempotencyKey !== undefined) headers['Idempotency-Key'] = idempotencyKey
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
}

function bookingRequest(method = 'GET', body?: object, key?: string,
  queryString?: Record<string, string>): NextRequest {
  return new NextRequest('https://example.test/api/service-appointments?' + new URLSearchParams(queryString),
    {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: {
        'Content-Type': 'application/json',
        ...(key && { 'Idempotency-Key': key }),
      },
    })
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
const refundCtx = (id: string, refundId: string) => ({ params: Promise.resolve({ id, refundId }) })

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

async function seedCompany(autoPost = true) {
  const company = await seedDepositCompany(query as never, { country: 'KW', currency: CURRENCY, autoPost })
  const income = randomUUID()
  const receivable = randomUUID()
  await query(`INSERT INTO chart_of_accounts (id,tenant_id,account_number,name,root_type,account_type,currency)
    VALUES ($1,$2,'4000','Sales','income','income_account',$4),($3,$2,'1100','Receivable','asset','receivable',$4)`,
  [income, company.tenantId, receivable, CURRENCY])
  await query(`UPDATE accounting_settings SET default_income_account_id=$2, default_receivable_account_id=$3
    WHERE tenant_id=$1`, [company.tenantId, income, receivable])
  const postingYear = String(new Date().getUTCFullYear())
  const fiscalYear = randomUUID()
  await query(`INSERT INTO fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)
    VALUES ($1,$2,$3,$4::date,$5::date,false)`,
  [fiscalYear, company.tenantId, postingYear, `${postingYear}-01-01`, `${postingYear}-12-31`])
  await query('UPDATE accounting_settings SET current_fiscal_year_id=$2 WHERE tenant_id=$1',
    [company.tenantId, fiscalYear])
  await query(`INSERT INTO salon_commission_activations (tenant_id, epoch, activated_at, writer_version, pool_zone)
    VALUES ($1, 1, now(), 'salon-4-5/1', 'UTC')`, [company.tenantId])
  await query(`INSERT INTO commission_service_overrides (id,tenant_id,user_id,service_id,rule_kind,effective_from,created_by)
    VALUES ($1,$2,$3,$4,'ZERO','2026-01-01'::date,$5)`,
  [randomUUID(), company.tenantId, company.staff, company.item, company.actor])
  await seedBookingShift(query as never, company, { staffUserId: company.actor, day: '2099-06-01' })
  const session = { user: { id: company.actor, tenantId: company.tenantId } }
  mockAuthWithCompany.mockResolvedValue({
    user: {
      id: company.actor, tenantId: company.tenantId, tenantSlug: company.tenantId,
      role: 'manager', businessType: 'salon',
    },
  } as Awaited<ReturnType<typeof authWithCompany>>)
  mockResolveUserIdRequired.mockResolvedValue(company.actor)
  return { ...company, session, receivable, income }
}

async function seedAppointment(company: Awaited<ReturnType<typeof seedCompany>>, options: {
  day?: string
  lines?: number
  status?: string
} = {}) {
  const appointmentId = await reserveFixture(query as never, company, { day: options.day ?? '2099-05-01' })
  const lines = options.lines ?? 1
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
  const status = options.status ?? 'arrived'
  if (status !== 'scheduled') {
    await query('UPDATE service_appointments SET status=$2 WHERE id=$1', [appointmentId, status])
  }
  return appointmentId
}

async function seedDeposit(
  company: Awaited<ReturnType<typeof seedCompany>>,
  appointmentId: string,
  receipts: { amount: string; posted: boolean }[],
  agreed: string,
) {
  const depositId = randomUUID()
  const total = receipts.reduce((sum, receipt) => sum + Number(receipt.amount), 0).toFixed(3)
  await query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
    agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',$5,$6,$7,'awaiting',$8)`,
  [depositId, company.tenantId, appointmentId, company.customer, total, agreed, CURRENCY, company.actor])
  let collected = 0
  let sequence = 0
  for (const [index, receipt] of receipts.entries()) {
    collected += Number(receipt.amount)
    const kind = index === 0 ? 'collect' : 'adjust_in'
    let approveId: string | null = null
    if (index > 0) {
      approveId = randomUUID()
      sequence += 1
      await query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,
        kind,amount,currency,branch_id,actor_id,actor_kind,approver_id,reason,approval_evidence,posting_state,
        occurred_at) VALUES ($1,$2,$3,$4,gen_random_uuid(),
        'approve','0.000',$5,$6,$7,'staff',$7,'Approved increase','{}','not_applicable',now())`,
      [approveId, company.tenantId, depositId, sequence, CURRENCY, company.east, company.actor])
    }
    sequence += 1
    if (receipt.posted) {
      await withTenant(company.session, async tx => {
        await appendDepositEvent(tx, {
          id: randomUUID(), tenantId: company.tenantId, depositId, sequence,
          operationId: randomUUID(), kind, amount: receipt.amount,
          currency: CURRENCY, branchId: company.east, actorId: company.actor, actorKind: 'staff',
          method: 'bank_transfer', tenderAccountId: company.bank, transferReference: 'receipt-' + index,
          postingState: 'posted', advanceAccountId: company.advance, occurredAt: new Date(),
          ...(approveId ? { sourceEventId: approveId, approverId: company.actor, reason: 'Approved increase' } : {}),
        }, {
          appointmentId, customerId: company.customer, collectingBranchId: company.east,
          currentBookingBranchId: company.east, initiatorId: company.actor, purpose: 'collection',
          status: 'collected', beforeLiability: '0.000', afterLiability: receipt.amount,
        }, { date: '2026-12-20', tenderAccountId: company.bank, originalAdvanceAccountId: company.advance })
        await query(`UPDATE service_deposits SET collected=$2, state='held', collecting_branch_id=$3 WHERE id=$1`,
          [depositId, collected.toFixed(3), company.east])
      })
    } else {
      await query('BEGIN')
      try {
        await query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,
          kind,amount,currency,branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,
          posting_state,occurred_at,source_event_id,approver_id,reason)
          VALUES ($1,$2,$3,$4,gen_random_uuid(),$5,$6,$7,$8,$9,'staff','bank_transfer',$10,$11,'disabled',now(),$12,$9,'Approved increase')`,
        [randomUUID(), company.tenantId, depositId, sequence, kind, receipt.amount, CURRENCY, company.east,
          company.actor, company.bank, 'receipt-' + index, approveId])
        await query(`UPDATE service_deposits SET collected=$2, state='held', collecting_branch_id=$3 WHERE id=$1`,
          [depositId, collected.toFixed(3), company.east])
        await query('COMMIT')
      } catch (error) {
        await query('ROLLBACK')
        throw error
      }
    }
  }
  return depositId
}

async function warehouseOf(company: Awaited<ReturnType<typeof seedCompany>>) {
  return (await query('SELECT id FROM warehouses WHERE tenant_id=$1 AND branch_id=$2',
    [company.tenantId, company.east])).rows[0].id as string
}

async function cancelDeposit(company: Awaited<ReturnType<typeof seedCompany>>, appointmentId: string) {
  const response = await status(bookingRequest('POST', {
    action: 'cancel', expectedVersion: 1, reason: 'Customer request',
  }, randomUUID()), ctx(appointmentId))
  return response
}

describe('F3 (P1): the first return refund settles against the receipt it reversed', () => {
  it('settles the first return against receipt A and keeps receipt B reserved', async () => {
    const company = await seedCompany(true)
    const appointmentId = await seedAppointment(company, { day: '2099-05-01', status: 'arrived' })
    const depositId = await seedDeposit(company, appointmentId,
      [{ amount: '2.000', posted: true }, { amount: '2.000', posted: false }], '4.000')
    await query("UPDATE items SET selling_price='4.000' WHERE id=$1", [company.item])
    const warehouse = await warehouseOf(company)

    const receiptA = (await query(`SELECT id FROM service_deposit_events
      WHERE deposit_id=$1 AND kind='collect'`, [depositId])).rows[0].id as string
    const receiptB = (await query(`SELECT id FROM service_deposit_events
      WHERE deposit_id=$1 AND kind='adjust_in'`, [depositId])).rows[0].id as string

    const sold = await createSale(saleRequest({
      appointment: { id: appointmentId, version: 1, depositVersion: 1 },
      customerId: company.customer,
      warehouseId: warehouse,
      posOpeningEntryId: company.register.openingId,
      cartItems: [{ itemId: company.item, name: 'Service', quantity: 1, unitPrice: 4,
        performers: [{ userId: company.staff, shareBps: 10000 }] }],
      subtotal: 4, discount: 0, tax: 0, total: 4,
      paymentMethod: 'cash', amountPaid: 0,
    }, randomUUID()))
    const soldBody = await sold.json() as { id?: string; error?: string; code?: string }
    const saleId = soldBody.id as string
    const lineId = (await query('SELECT id FROM sale_items WHERE sale_id=$1', [saleId])).rows[0].id as string

    const returnBody = (amount: number) => ({
      customerId: company.customer,
      warehouseId: warehouse,
      posOpeningEntryId: company.register.openingId,
      isReturn: true,
      returnAgainst: saleId,
      refundMethod: 'cash',
      refundAmount: amount,
      subtotal: -amount, discount: 0, tax: 0, total: -amount,
      cartItems: [{ itemId: company.item, name: 'Service', unitPrice: 4,
        originalSaleItemId: lineId, quantity: '-0.5' }],
    })

    const firstReturn = await createSale(saleRequest(returnBody(2), randomUUID()))
    const firstRefunds = (await query(`SELECT id, amount, state FROM service_deposit_refunds
      WHERE deposit_id=$1 AND purpose='return' ORDER BY created_at`, [depositId])).rows
    const firstRefundId = firstRefunds[0]?.id as string
    const secondReturn = await createSale(saleRequest(returnBody(2), randomUUID()))
    const refunds = (await query(`SELECT id, amount, state FROM service_deposit_refunds
      WHERE deposit_id=$1 AND purpose='return' ORDER BY created_at`, [depositId])).rows

    const payoutCtx = refundCtx(appointmentId, firstRefundId)
    const selected = await selectRefund(bookingRequest('POST', {
      version: 1, method: 'bank_transfer', amount: '2.000',
      destination: 'GB82WEST12345698765432',
    }, randomUUID()), payoutCtx)
    const confirmed = await confirmRefund(bookingRequest('POST', {
      version: 2, reference: 'f3-payout', confirmed: true,
    }, randomUUID()), payoutCtx)

    const refundEvents = (await query(`SELECT id, source_event_id, posting_state
      FROM service_deposit_events WHERE deposit_id=$1 AND refund_id=$2 AND kind='refund'`,
    [depositId, firstRefundId])).rows
    const eventId = refundEvents[0]?.id as string | undefined
    const glRows = eventId
      ? (await query(`SELECT account_id, debit, credit FROM gl_entries
          WHERE tenant_id=$1 AND voucher_id=$2 ORDER BY debit DESC`, [company.tenantId, eventId])).rows
      : []
    const liability = await withTenant(company.session, async tx => {
      const [deposit] = await tx.select().from(serviceDeposits).where(eq(serviceDeposits.id, depositId))
      return readDepositLiability(tx, deposit)
    })
    const reservedOf = (eventId: string) =>
      liability.sources.find(source => source.event.id === eventId)?.reserved.toString() ?? null

    const result = {
      saleStatus: sold.status,
      firstReturnStatus: firstReturn.status,
      secondReturnStatus: secondReturn.status,
      refundRequestCounts: firstRefunds.length * 10 + refunds.length,
      selectStatus: selected.status,
      confirmStatus: confirmed.status,
      refundSourceEventId: refundEvents[0]?.source_event_id ?? null,
      refundPostingState: refundEvents[0]?.posting_state ?? null,
      gl: glRows.map(row => ({
        accountId: row.account_id, debit: row.debit, credit: row.credit,
      })),
      reservedByReceipt: { A: reservedOf(receiptA), B: reservedOf(receiptB) },
    }
    expect(result).toEqual({
      saleStatus: 200,
      firstReturnStatus: 200,
      secondReturnStatus: 200,
      refundRequestCounts: 12,
      selectStatus: 200,
      confirmStatus: 200,
      refundSourceEventId: receiptA,
      refundPostingState: 'posted',
      gl: [
        { accountId: company.advance, debit: '2.000', credit: '0.000' },
        { accountId: company.bank, debit: '0.000', credit: '2.000' },
      ],
      reservedByReceipt: { A: '0', B: '2000' },
    })
  }, 180000)
})

describe('F4 (P1): one sale per appointment even without an applied deposit', () => {
  it('(a) refuses the second checkout of an appointment with a zero deposit', async () => {
    const company = await seedCompany(true)
    const appointmentId = await seedAppointment(company, { day: '2099-05-02', status: 'arrived' })
    const depositId = randomUUID()
    await query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
      agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,0,$5,'zero',$6)`,
    [depositId, company.tenantId, appointmentId, company.customer, CURRENCY, company.actor])
    await expectOneSale(company, appointmentId, 1)
  }, 180000)

  it('refuses the second checkout when the appointment started without a deposit row', async () => {
    const company = await seedCompany(true)
    const appointmentId = await seedAppointment(company, { day: '2099-05-04' })
    await expectOneSale(company, appointmentId, null)
  }, 180000)

  async function expectOneSale(company: Awaited<ReturnType<typeof seedCompany>>, appointmentId: string,
    depositVersion: number | null) {
    await query("UPDATE items SET selling_price='8.000' WHERE id=$1", [company.item])
    const warehouse = await warehouseOf(company)
    const checkout = {
      appointment: { id: appointmentId, version: 1, depositVersion },
      customerId: company.customer,
      warehouseId: warehouse,
      posOpeningEntryId: company.register.openingId,
      cartItems: [{ itemId: company.item, name: 'Service', quantity: 1, unitPrice: 8,
        performers: [{ userId: company.staff, shareBps: 10000 }] }],
      subtotal: 8, discount: 0, tax: 0, total: 8,
      paymentMethod: 'cash', amountPaid: 8,
    }
    const draft = () => readPosDraft(bookingRequest('GET', undefined, undefined, {
      branchId: company.east, expectedVersion: '1',
    }), ctx(appointmentId))
    const before = await draft()
    if (before.status !== 200) {
      throw new Error(`Expected POS draft HTTP 200, got ${before.status}\n${await before.text()}`)
    }
    expect(await before.json()).toMatchObject({ appointment: checkout.appointment })
    const first = await createSale(saleRequest(checkout, randomUUID()))
    if (first.status !== 200) {
      throw new Error(`Expected first checkout HTTP 200, got ${first.status}\n${await first.text()}`)
    }
    const { id: saleId } = await first.json()
    const stale = await createSale(saleRequest(checkout, randomUUID()))
    expect(stale.status).toBe(409)
    expect(await stale.json()).toMatchObject({ code: 'DEPOSIT_CHECKOUT_CHANGED' })

    // With the current version and no applied sale, only the checkout decision blocks a new invoice.
    const { rows } = await query(`SELECT d.version, d.sale_id, e.operation_id FROM service_deposits d
      JOIN service_deposit_events e ON e.tenant_id=d.tenant_id AND e.deposit_id=d.id
      WHERE d.tenant_id=$1 AND d.appointment_id=$2 AND e.kind='decision' AND e.reference='checkout'`,
    [company.tenantId, appointmentId])
    expect(rows).toEqual([{ version: 2, sale_id: null, operation_id: saleId }])
    const retry = await createSale(saleRequest({
      ...checkout, appointment: { ...checkout.appointment, depositVersion: 2 },
    }, randomUUID()))
    expect(retry.status).toBe(409)
    expect(await retry.json()).toMatchObject({ code: 'DEPOSIT_CHECKOUT_CHANGED' })
    const after = await draft()
    expect(after.status).toBe(409)
    expect(await after.json()).toMatchObject({ code: 'DEPOSIT_CHECKOUT_CHANGED' })
    const saleCount = (await query(`SELECT count(*)::int AS count FROM sales
      WHERE tenant_id=$1 AND is_return IS NOT TRUE`, [company.tenantId])).rows[0].count as number
    expect(saleCount).toBe(1)
  }

  it('(b) refuses the second checkout of an appointment whose deposit was fully refunded', async () => {
    const company = await seedCompany(true)
    const appointmentId = await seedAppointment(company, { day: '2099-05-03', status: 'arrived' })
    const depositId = randomUUID()
    const collect = randomUUID()
    const refund = randomUUID()
    await pglite.transaction(async tx => {
      await tx.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
        agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','awaiting',$5)`,
      [depositId, company.tenantId, appointmentId, company.customer, company.actor])
      await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,
        currency,branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at)
        VALUES ($1,$2,$3,1,gen_random_uuid(),'collect','2.000','KWD',$4,$5,'staff','bank_transfer',$6,'receipt-1',
          'disabled',now())`,
      [collect, company.tenantId, depositId, company.east, company.actor, company.bank])
      await tx.query("UPDATE service_deposits SET collected='2.000', state='held', collecting_branch_id=$2 WHERE id=$1",
        [depositId, company.east])
      await tx.query(`INSERT INTO service_deposit_refunds (id,tenant_id,deposit_id,operation_id,purpose,amount,currency,
        branch_id,requested_by,reason,state) VALUES ($1,$2,$3,$4,'cancel','2.000','KWD',$5,$6,'Paid back','due')`,
      [refund, company.tenantId, depositId, randomUUID(), company.east, company.actor])
      await tx.query(`INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
        branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at,refund_id,
        source_event_id)
        VALUES ($1,$2,2,gen_random_uuid(),'refund','2.000','KWD',$3,$4,'staff','bank_transfer',$5,'paid-back-1',
          'disabled',now(),$6,$7)`,
      [company.tenantId, depositId, company.east, company.actor, company.bank, refund, collect])
      await tx.query("UPDATE service_deposits SET refunded='2.000', state='settled' WHERE id=$1", [depositId])
    })
    await expectOneSale(company, appointmentId, 1)
  }, 180000)
})

describe('F5 (P1): Wamd pays a customer number and always excludes the salon', () => {
  async function wamdRefund(phone: string, mobile: string | null, salon: string) {
    const company = await seedCompany(true)
    const appointmentId = await seedAppointment(company, { day: '2099-01-02', status: 'scheduled' })
    await query('UPDATE customers SET phone=$2, mobile_phone=$3 WHERE id=$1', [company.customer, phone, mobile])
    await query('UPDATE tenants SET salon_wamd_mobile=$2 WHERE id=$1', [company.tenantId, salon])
    const depositId = await seedDeposit(company, appointmentId, [{ amount: '2.000', posted: true }], '2.000')
    const cancelled = await cancelDeposit(company, appointmentId)
    expect(cancelled.status).toBe(200)
    const refundRow = (await query(`SELECT id FROM service_deposit_refunds
      WHERE deposit_id=$1 AND purpose='cancel'`, [depositId])).rows[0]
    const refundId = refundRow?.id as string
    const context = refundCtx(appointmentId, refundId)
    const select = (destination: string) => selectRefund(bookingRequest('POST', {
      version: 1, method: 'wamd', amount: '2.000', destination,
    }, randomUUID()), context)
    return { tenantId: company.tenantId, refundId, context, select }
  }

  it.each([
    ['another number', '+96550000002', '+96512345678', 'DEPOSIT_REFUND_DESTINATION'],
    ["the salon's unlisted number", '+96512345678', '+96512345678', 'DEPOSIT_REFUND_DESTINATION'],
    ["the salon's number shared with the customer", '+96550000001', '+96550000001', 'DEPOSIT_WAMD_CHANGED'],
  ])('refuses %s as the Wamd refund destination', async (_label, destination, salon, code) => {
    const { refundId, select } = await wamdRefund('+96550000001', '+96550000001', salon)
    const selected = await select(destination)
    expect(selected.status).toBe(422)
    expect(await selected.json()).toMatchObject({ code })
    const instructionCount = (await query(`SELECT count(*)::int AS count FROM service_deposit_refund_instructions
      WHERE refund_id=$1`, [refundId])).rows[0].count as number
    expect(instructionCount).toBe(0)
  }, 120000)

  it.each([
    { phone: '5000 0001', mobile: null },
    { phone: '5000 0001', mobile: '+96560000002' },
    { phone: '+96560000002', mobile: '5000-0001' },
  ])('matches either normalized field (phone $phone, mobile $mobile)', async ({ phone, mobile }) => {
    const { select } = await wamdRefund(phone, mobile, '+96551234567')
    const selected = await select('+96550000001')
    expect(selected.status).toBe(200)
    expect(await selected.json()).toMatchObject({ state: 'selected', version: 2, method: 'wamd' })
  }, 120000)

  it.each(['confirm', 'reconcile'])('rechecks the stored destination on %s', async action => {
    const destination = '+96550000001'
    const { tenantId, refundId, context, select } = await wamdRefund('+96560000002', destination, '+96551234567')
    expect((await select(destination)).status).toBe(200)
    const reconcile = action === 'reconcile'
    if (reconcile) {
      const unknown = await reconcileRefund(bookingRequest('POST', {
        version: 2, outcome: 'unknown', reference: 'f5-investigating',
      }, randomUUID()), context)
      expect(unknown.status).toBe(200)
      expect(await unknown.json()).toMatchObject({ state: 'uncertain', version: 3 })
    }
    const version = reconcile ? 3 : 2
    const route = reconcile ? reconcileRefund : confirmRefund
    const pay = () => route(bookingRequest('POST', {
      version, confirmed: true, reference: 'f5-paid', ...(reconcile && { outcome: 'paid' }),
    }, randomUUID()), context)

    await query('UPDATE tenants SET salon_wamd_mobile=$2 WHERE id=$1', [tenantId, destination])
    const blocked = await pay()
    expect(blocked.status).toBe(422)
    expect(await blocked.json()).toMatchObject({ code: 'DEPOSIT_WAMD_CHANGED' })
    expect((await query('SELECT state, version FROM service_deposit_refund_instructions WHERE refund_id=$1',
      [refundId])).rows).toEqual([{ state: reconcile ? 'uncertain' : 'selected', version }])
    expect((await query("SELECT id FROM service_deposit_events WHERE refund_id=$1 AND kind='refund'",
      [refundId])).rows).toEqual([])

    await query("UPDATE tenants SET salon_wamd_mobile='+96551234567' WHERE id=$1", [tenantId])
    expect((await pay()).status).toBe(200)
  }, 120000)
})

describe('F6 (P1): a bank refund selected from account A confirms against A', () => {
  it('confirms and posts against account A after the bank mode is remapped to B', async () => {
    const company = await seedCompany(true)
    const appointmentId = await seedAppointment(company, { day: '2099-01-03', status: 'scheduled' })
    const depositId = await seedDeposit(company, appointmentId, [{ amount: '2.000', posted: true }], '2.000')
    const cancelled = await cancelDeposit(company, appointmentId)
    const refundId = (await query(`SELECT id FROM service_deposit_refunds
      WHERE deposit_id=$1 AND purpose='cancel'`, [depositId])).rows[0].id as string
    const payoutCtx = refundCtx(appointmentId, refundId)
    const selected = await selectRefund(bookingRequest('POST', {
      version: 1, method: 'bank_transfer', amount: '2.000',
      destination: 'GB82WEST12345698765432',
    }, randomUUID()), payoutCtx)
    const instruction = (await query(`SELECT bank_account_id, state FROM service_deposit_refund_instructions
      WHERE refund_id=$1`, [refundId])).rows[0]
    const accountB = randomUUID()
    await query(`INSERT INTO chart_of_accounts (id,tenant_id,account_number,name,root_type,account_type,currency)
      VALUES ($1,$2,'1020','Bank B','asset','bank',$3)`, [accountB, company.tenantId, CURRENCY])
    await query("UPDATE modes_of_payment SET default_account_id=$2 WHERE tenant_id=$1 AND method_key='bank_transfer'",
      [company.tenantId, accountB])
    const confirmed = await confirmRefund(bookingRequest('POST', {
      version: 2, reference: 'f6-payout', confirmed: true,
    }, randomUUID()), payoutCtx)
    const confirmedBody = await confirmed.json() as { code?: string; error?: string }
    const refundEvent = (await query(`SELECT id, tender_account_id, posting_state
      FROM service_deposit_events WHERE deposit_id=$1 AND refund_id=$2 AND kind='refund'`,
    [depositId, refundId])).rows[0]
    const eventId = refundEvent?.id as string | undefined
    const glRows = eventId
      ? (await query(`SELECT account_id, debit, credit FROM gl_entries
          WHERE tenant_id=$1 AND voucher_id=$2 ORDER BY debit DESC`, [company.tenantId, eventId])).rows
      : []
    expect({
      cancelStatus: cancelled.status,
      selectStatus: selected.status,
      chosenAccountId: instruction?.bank_account_id ?? null,
      confirmStatus: confirmed.status,
      confirmCode: confirmedBody.code ?? confirmedBody.error ?? '',
      refundTenderAccountId: refundEvent?.tender_account_id ?? null,
      gl: glRows.map(row => ({ accountId: row.account_id, debit: row.debit, credit: row.credit })),
    }).toEqual({
      cancelStatus: 200,
      selectStatus: 200,
      chosenAccountId: company.bank,
      confirmStatus: 200,
      confirmCode: '',
      refundTenderAccountId: company.bank,
      gl: [
        { accountId: company.advance, debit: '2.000', credit: '0.000' },
        { accountId: company.bank, debit: '0.000', credit: '2.000' },
      ],
    })
  }, 120000)
})

it('F7 (by design, round-6 e5): refund_due with a free remainder stays out of the no-show list until the last refund settles', async () => {
  const company = await seedCompany(true)
  const appointmentId = await seedAppointment(company, { day: '2020-01-01', status: 'scheduled' })
  const depositId = await seedDeposit(company, appointmentId, [{ amount: '5.000', posted: true }], '5.000')
  const intent = { action: 'decrease', amount: '2.000', expectedVersion: 1, reason: 'Approved partial refund' }
  const issued = await approve(bookingRequest('POST', intent, randomUUID()), ctx(appointmentId))
  expect(issued.status).toBe(201)
  const { approvalId } = await issued.json()
  const adjusted = await adjust(bookingRequest('POST', { ...intent, approvalId }, randomUUID()), ctx(appointmentId))
  expect(adjusted.status).toBe(200)

  const listedVisit = async () => {
    const response = await attention(bookingRequest('GET', undefined, undefined, { customerId: company.customer }))
    expect(response.status).toBe(200)
    const { rows } = await response.json() as {
      rows: { id: string; status: string; state: string; amount: string; canDecide: boolean;
        version: number; depositVersion: number }[]
    }
    return rows.find(row => row.id === appointmentId)
  }

  const pending = await withTenant(company.session, async tx => {
    const [deposit] = await tx.select().from(serviceDeposits).where(eq(serviceDeposits.id, depositId))
    const { reserved, free } = await readDepositLiability(tx, deposit)
    return { state: deposit.state, reserved, free }
  })
  expect(pending).toEqual({ state: 'refund_due', reserved: BigInt(2000), free: BigInt(3000) })
  expect(await listedVisit()).toBeUndefined()

  const refundId = (await query(`SELECT id FROM service_deposit_refunds
    WHERE deposit_id=$1 AND purpose='adjustment' AND state='due'`, [depositId])).rows[0].id as string
  const payoutCtx = refundCtx(appointmentId, refundId)
  const selected = await selectRefund(bookingRequest('POST', {
    method: 'cash', amount: '2.000', version: 1,
  }, randomUUID()), payoutCtx)
  expect(selected.status).toBe(200)
  expect(await listedVisit()).toBeUndefined()
  const confirmed = await confirmRefund(bookingRequest('POST', {
    version: 2, reference: 'f7-partial-cash', confirmed: true,
    openingId: company.register.openingId, profileId: company.register.profileId,
  }, randomUUID()), payoutCtx)
  expect(confirmed.status).toBe(200)
  expect(await confirmed.json()).toMatchObject({ id: refundId, state: 'confirmed' })

  const overdue = await listedVisit()
  expect(overdue).toMatchObject({ status: 'scheduled', state: 'held', amount: '3.000' })
  const marked = await status(bookingRequest('POST', {
    action: 'no_show', expectedVersion: overdue?.version,
  }, randomUUID()), ctx(appointmentId))
  expect(marked.status).toBe(200)

  const missed = await listedVisit()
  expect(missed).toMatchObject({ status: 'no_show', state: 'decision_due', amount: '3.000', canDecide: true })
  const decided = await disposition(bookingRequest('POST', {
    method: 'refund', amount: '3.000',
    expectedAppointmentVersion: missed?.version,
    expectedDepositVersion: missed?.depositVersion,
  }, randomUUID()), ctx(appointmentId))
  expect(decided.status).toBe(200)
}, 120000)

describe('F8 (P2): remaining liability after collection and partial refunds', () => {
  it('returns the full KWD precision immediately when the till submits 2.00', async () => {
    const company = await seedCompany(true)
    const appointmentId = await seedAppointment(company, { day: '2099-04-02', status: 'scheduled' })
    await query("UPDATE items SET selling_price='8.000' WHERE id=$1", [company.item])
    const agreed = await agreeDeposit(bookingRequest('PUT', {
      amount: '2.000', expectedAppointmentVersion: 1,
    }, randomUUID()), ctx(appointmentId))
    expect(agreed.status).toBe(201)
    const collected = await collectDeposit(bookingRequest('POST', {
      method: 'cash', amount: '2.00', branchId: company.east, expectedAppointmentVersion: 1, expectedDepositVersion: 1,
      openingId: company.register.openingId, profileId: company.register.profileId,
    }, randomUUID()), ctx(appointmentId))
    expect(collected.status).toBe(200)
    expect(await collected.json()).toMatchObject({ state: 'held', amount: '2.000' })
    const read = await readDepositRoute(bookingRequest('GET'), ctx(appointmentId))
    expect(read.status).toBe(200)
    expect(await read.json()).toMatchObject({ deposit: { agreedAmount: '2.000', remaining: '2.000' } })
  }, 120000)

  it('exposes remaining 2.000 after collecting 3.000 and settling a 1.000 adjustment refund', async () => {
    const company = await seedCompany(true)
    const appointmentId = await seedAppointment(company, { day: '2099-04-01', status: 'scheduled' })
    const depositId = await seedDeposit(company, appointmentId, [{ amount: '3.000', posted: true }], '3.000')
    const intent = { action: 'decrease', amount: '1', expectedVersion: 1, reason: 'Approved partial refund' }
    const issued = await approve(bookingRequest('POST', intent, randomUUID()), ctx(appointmentId))
    const { approvalId } = await issued.json() as { approvalId?: string }
    const adjusted = await adjust(bookingRequest('POST', { ...intent, approvalId }, randomUUID()),
      ctx(appointmentId))
    const refundId = (await query(`SELECT id FROM service_deposit_refunds
      WHERE deposit_id=$1 AND purpose='adjustment'`, [depositId])).rows[0].id as string
    const payoutCtx = refundCtx(appointmentId, refundId)
    const selected = await selectRefund(bookingRequest('POST', {
      method: 'cash', amount: '1', version: 1,
    }, randomUUID()), payoutCtx)
    const confirmed = await confirmRefund(bookingRequest('POST', {
      version: 2, reference: 'f8-partial-cash', confirmed: true,
      openingId: company.register.openingId, profileId: company.register.profileId,
    }, randomUUID()), payoutCtx)
    const read = await readDepositRoute(bookingRequest('GET'), ctx(appointmentId))
    const body = await read.json() as { deposit?: { remaining?: string; collected?: string; state?: string } }
    expect({
      issueStatus: issued.status,
      adjustStatus: adjusted.status,
      selectStatus: selected.status,
      confirmStatus: confirmed.status,
      readStatus: read.status,
      collected: body.deposit?.collected ?? null,
      remaining: body.deposit?.remaining ?? null,
    }).toEqual({
      issueStatus: 201,
      adjustStatus: 200,
      selectStatus: 200,
      confirmStatus: 200,
      readStatus: 200,
      collected: '3.000',
      remaining: '2.000',
    })
  }, 120000)
})

describe('F9 (P2): excess credit audit records the liability before and after the credit', () => {
  it('records beforeLiability 2.000 and afterLiability 1.000 for the 1.000 excess credit', async () => {
    const company = await seedCompany(true)
    const appointmentId = await seedAppointment(company, { day: '2099-05-04', status: 'arrived' })
    const depositId = await seedDeposit(company, appointmentId, [{ amount: '5.000', posted: true }], '5.000')
    await pglite.transaction(async tx => {
      await tx.query(`INSERT INTO service_deposit_refunds (id,tenant_id,deposit_id,operation_id,purpose,amount,currency,
        branch_id,requested_by,approved_by,reason,state)
        VALUES ($1,$2,$3,gen_random_uuid(),'adjustment','1.000','KWD',$4,$5,$5,'Approved partial refund','due')`,
      [randomUUID(), company.tenantId, depositId, company.east, company.actor])
      await tx.query("UPDATE service_deposits SET state='refund_due' WHERE id=$1", [depositId])
    })
    await query("UPDATE items SET selling_price='3.000' WHERE id=$1", [company.item])
    const warehouse = await warehouseOf(company)
    const sold = await createSale(saleRequest({
      appointment: { id: appointmentId, version: 1, depositVersion: 1,
        excess: { method: 'credit', amount: '1.000' } },
      customerId: company.customer,
      warehouseId: warehouse,
      posOpeningEntryId: company.register.openingId,
      cartItems: [{ itemId: company.item, name: 'Service', quantity: 1, unitPrice: 3,
        performers: [{ userId: company.staff, shareBps: 10000 }] }],
      subtotal: 3, discount: 0, tax: 0, total: 3,
      paymentMethod: 'cash', amountPaid: 0,
    }, randomUUID()))
    const soldBody = await sold.json() as { code?: string; error?: string }
    const audit = (await query(`SELECT e.kind, e.amount, a.metadata->>'beforeLiability' AS before,
        a.metadata->>'afterLiability' AS after
      FROM activity_logs a
      JOIN service_deposit_events e ON e.id::text = a.metadata->>'eventId'
      WHERE a.tenant_id=$1 AND a.entity_type='service-deposit' AND e.deposit_id=$2 AND e.kind='credit'`,
    [company.tenantId, depositId])).rows
    expect({
      saleStatus: sold.status,
      saleCode: soldBody.code ?? soldBody.error ?? '',
      creditAudit: audit.map(row => ({ amount: row.amount, before: row.before, after: row.after })),
    }).toEqual({
      saleStatus: 200,
      saleCode: '',
      creditAudit: [{ amount: '1.000', before: '2.000', after: '1.000' }],
    })
  }, 180000)
})

describe('F10 (P2): the reclass GL voucher carries the credit event id', () => {
  it('writes voucher_id equal to the id of the no-show credit event', async () => {
    const company = await seedCompany(false)
    const appointmentId = await seedAppointment(company, { day: '2020-01-02', status: 'scheduled' })
    const depositId = await seedDeposit(company, appointmentId, [{ amount: '2.000', posted: true }], '2.000')
    await query("UPDATE accounting_settings SET auto_post_sales=true WHERE tenant_id=$1", [company.tenantId])
    const marked = await status(bookingRequest('POST', {
      action: 'no_show', expectedVersion: 1,
    }, randomUUID()), ctx(appointmentId))
    const booking = (await query('SELECT version FROM service_appointments WHERE id=$1',
      [appointmentId])).rows[0]
    const deposit = (await query('SELECT version FROM service_deposits WHERE id=$1',
      [depositId])).rows[0]
    const decided = await disposition(bookingRequest('POST', {
      method: 'credit', amount: '2.000',
      expectedAppointmentVersion: booking?.version,
      expectedDepositVersion: deposit?.version,
    }, randomUUID()), ctx(appointmentId))
    const decidedBody = await decided.json() as { code?: string; error?: string }
    const creditEvents = (await query(`SELECT id FROM service_deposit_events
      WHERE deposit_id=$1 AND kind='credit'`, [depositId])).rows
    const vouchers = (await query(`SELECT DISTINCT voucher_id FROM gl_entries
      WHERE tenant_id=$1 AND voucher_type='service_deposit'`, [company.tenantId])).rows
    const eventIds = creditEvents.map(row => row.id as string)
    const voucherIds = vouchers.map(row => row.voucher_id as string)
    expect({
      markedStatus: marked.status,
      dispositionStatus: decided.status,
      dispositionCode: decidedBody.code ?? decidedBody.error ?? '',
    }).toEqual({ markedStatus: 200, dispositionStatus: 200, dispositionCode: '' })
    expect(eventIds).toHaveLength(1)
    expect({ voucherIds, eventIds }).toEqual({ voucherIds: eventIds, eventIds })
  }, 120000)
})

describe('016 SC-009: unposted receipt B cash continuation', () => {
  it('settles posted receipt A against GL and continues with cash payout for unposted receipt B without GL', async () => {
    const company = await seedCompany(true)
    const appointmentId = await seedAppointment(company, { day: '2099-05-05', status: 'arrived' })
    const depositId = await seedDeposit(company, appointmentId, [
      { amount: '2.000', posted: true },
      { amount: '2.000', posted: false },
    ], '4.000')
    await query("UPDATE items SET selling_price='4.000' WHERE id=$1", [company.item])
    const warehouse = await warehouseOf(company)

    const receipts = (await query(
      `SELECT id, kind, amount, posting_state, advance_account_id
       FROM service_deposit_events
       WHERE deposit_id = $1 AND kind IN ('collect', 'adjust_in')
       ORDER BY sequence`,
      [depositId],
    )).rows
    expect(receipts).toHaveLength(2)
    const receiptA = receipts[0].id as string
    const receiptB = receipts[1].id as string
    expect(receipts[0]).toMatchObject({ kind: 'collect', amount: '2.000', posting_state: 'posted', advance_account_id: company.advance })
    expect(receipts[1]).toMatchObject({ kind: 'adjust_in', amount: '2.000', posting_state: 'disabled', advance_account_id: null })

    const sold = await createSale(saleRequest({
      appointment: { id: appointmentId, version: 1, depositVersion: 1 },
      customerId: company.customer,
      warehouseId: warehouse,
      posOpeningEntryId: company.register.openingId,
      cartItems: [{
        itemId: company.item,
        name: 'Service',
        quantity: 1,
        unitPrice: 4,
        performers: [{ userId: company.staff, shareBps: 10000 }],
      }],
      subtotal: 4, discount: 0, tax: 0, total: 4,
      paymentMethod: 'cash', amountPaid: 0,
    }, randomUUID()))
    expect(sold.status).toBe(200)
    const saleId = (await sold.json() as { id: string }).id
    const lineId = (await query('SELECT id FROM sale_items WHERE sale_id=$1', [saleId])).rows[0].id as string

    const returnBody = (amount: number) => ({
      customerId: company.customer,
      warehouseId: warehouse,
      posOpeningEntryId: company.register.openingId,
      isReturn: true,
      returnAgainst: saleId,
      refundMethod: 'cash',
      refundAmount: amount,
      subtotal: -amount, discount: 0, tax: 0, total: -amount,
      cartItems: [{
        itemId: company.item,
        name: 'Service',
        unitPrice: 4,
        originalSaleItemId: lineId,
        quantity: '-0.5',
      }],
    })

    const firstReturn = await createSale(saleRequest(returnBody(2), randomUUID()))
    expect(firstReturn.status).toBe(200)
    const firstRefunds = (await query(
      `SELECT id, purpose, amount, state FROM service_deposit_refunds
       WHERE deposit_id=$1 AND purpose='return' ORDER BY created_at`,
      [depositId],
    )).rows
    expect(firstRefunds).toHaveLength(1)
    expect(firstRefunds[0]).toMatchObject({ purpose: 'return', amount: '2.000', state: 'due' })
    const firstRefundId = firstRefunds[0].id as string

    const secondReturn = await createSale(saleRequest(returnBody(2), randomUUID()))
    expect(secondReturn.status).toBe(200)
    const allRefunds = (await query(
      `SELECT id, purpose, amount, state FROM service_deposit_refunds
       WHERE deposit_id=$1 AND purpose='return' ORDER BY created_at`,
      [depositId],
    )).rows
    expect(allRefunds).toHaveLength(2)
    const secondRefund = allRefunds.find(row => row.id !== firstRefundId)!
    expect(secondRefund).toMatchObject({ purpose: 'return', amount: '2.000', state: 'due' })
    const secondRefundId = secondRefund.id as string

    const refundACtx = refundCtx(appointmentId, firstRefundId)
    expect((await selectRefund(bookingRequest('POST', {
      version: 1,
      method: 'bank_transfer',
      amount: '2.000',
      destination: 'GB82WEST12345698765432',
    }, randomUUID()), refundACtx)).status).toBe(200)
    expect((await confirmRefund(bookingRequest('POST', {
      version: 2,
      reference: 'sc009-receipt-a-bank',
      confirmed: true,
    }, randomUUID()), refundACtx)).status).toBe(200)

    const refundAEvent = (await query(
      `SELECT id, source_event_id, posting_state
       FROM service_deposit_events
       WHERE deposit_id = $1 AND refund_id = $2 AND kind = 'refund'`,
      [depositId, firstRefundId],
    )).rows[0]
    expect(refundAEvent).toMatchObject({ source_event_id: receiptA, posting_state: 'posted' })
    const refundAGl = (await query(
      `SELECT account_id, debit, credit FROM gl_entries WHERE tenant_id = $1 AND voucher_id = $2 ORDER BY debit DESC`,
      [company.tenantId, refundAEvent.id],
    )).rows
    expect(refundAGl).toEqual([
      { account_id: company.advance, debit: '2.000', credit: '0.000' },
      { account_id: company.bank, debit: '0.000', credit: '2.000' },
    ])

    const afterA = await withTenant(company.session, async tx => {
      const [deposit] = await tx.select().from(serviceDeposits).where(eq(serviceDeposits.id, depositId))
      return readDepositLiability(tx, deposit)
    })
    const reservedOf = (eventId: string) =>
      afterA.sources.find(source => source.event.id === eventId)?.reserved.toString() ?? null
    expect({ A: reservedOf(receiptA), B: reservedOf(receiptB) }).toEqual({ A: '0', B: '2000' })

    const drawerBefore = await withTenant(company.session, async tx => {
      const entry = await loadShiftDrawerEntry(tx, company.tenantId, company.register.openingId)
      return computeShiftDrawerSummary({ db: tx, tenantId: company.tenantId, entry: entry!, currency: CURRENCY })
    })
    expect(drawerBefore.expectedCash).toBe('20.000')

    const refundBCtx = refundCtx(appointmentId, secondRefundId)
    expect((await selectRefund(bookingRequest('POST', {
      version: 1,
      method: 'cash',
      amount: '2.000',
    }, randomUUID()), refundBCtx)).status).toBe(200)
    const confirmedB = await confirmRefund(bookingRequest('POST', {
      version: 2,
      reference: 'sc009-receipt-b-cash',
      confirmed: true,
      openingId: company.register.openingId,
      profileId: company.register.profileId,
    }, randomUUID()), refundBCtx)
    expect(confirmedB.status).toBe(200)
    expect(await confirmedB.json()).toMatchObject({ id: secondRefundId, state: 'confirmed' })

    const refundBEvent = (await query(
      `SELECT id, source_event_id, method, amount, posting_state, advance_account_id
       FROM service_deposit_events
       WHERE deposit_id = $1 AND refund_id = $2 AND kind = 'refund'`,
      [depositId, secondRefundId],
    )).rows[0]
    expect(refundBEvent).toMatchObject({
      source_event_id: receiptB,
      method: 'cash',
      amount: '2.000',
      posting_state: 'disabled',
      advance_account_id: null,
    })
    const refundBGl = (await query(
      `SELECT account_id, debit, credit FROM gl_entries WHERE tenant_id = $1 AND voucher_id = $2`,
      [company.tenantId, refundBEvent.id],
    )).rows
    expect(refundBGl).toEqual([])

    // Receipt A: collect (Cr 2.000), sale apply (Dr 2.000), return 1 unapply (Cr 2.000), refund A payout (Dr 2.000) -> nets to zero.
    const advanceTotals = (await query(
      `SELECT COALESCE(SUM(debit), 0)::numeric(14,3)::text AS debit,
              COALESCE(SUM(credit), 0)::numeric(14,3)::text AS credit
       FROM gl_entries WHERE tenant_id = $1 AND account_id = $2`,
      [company.tenantId, company.advance],
    )).rows[0]
    expect(advanceTotals).toEqual({ debit: '4.000', credit: '4.000' })

    const drawerAfter = await withTenant(company.session, async tx => {
      const entry = await loadShiftDrawerEntry(tx, company.tenantId, company.register.openingId)
      return computeShiftDrawerSummary({ db: tx, tenantId: company.tenantId, entry: entry!, currency: CURRENCY })
    })
    expect(drawerAfter.expectedCash).toBe('18.000')

    const finalLiability = await withTenant(company.session, async tx => {
      const [deposit] = await tx.select().from(serviceDeposits).where(eq(serviceDeposits.id, depositId))
      const liability = await readDepositLiability(tx, deposit)
      return { state: deposit.state, remaining: liability.remaining, reserved: liability.reserved, free: liability.free }
    })
    expect(finalLiability).toEqual({
      state: 'settled',
      remaining: BigInt(0),
      reserved: BigInt(0),
      free: BigInt(0),
    })
  }, 180000)
})
