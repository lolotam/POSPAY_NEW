/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

/**
 * Defect check F1 (P0-1): a partial return of a deposit-funded invoice sent
 * twice with NO Idempotency-Key must not double-post or refund beyond the
 * returnable share (spec 016 FR-012/FR-013/FR-029).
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

function saleRequest(body: unknown, idempotencyKey?: string): NextRequest {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (idempotencyKey !== undefined) headers['Idempotency-Key'] = idempotencyKey
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers,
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
  const fiscalYear = randomUUID()
  await query(`INSERT INTO fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)
    VALUES ($1,$2,'2026','2026-01-01'::date,'2026-12-31'::date,false)`, [fiscalYear, company.tenantId])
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
      await query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,
        kind,amount,currency,branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,
        posting_state,occurred_at,source_event_id,approver_id,reason)
        VALUES ($1,$2,$3,$4,gen_random_uuid(),$5,$6,$7,$8,$9,'staff','bank_transfer',$10,$11,'disabled',now(),$12,$9,'Approved increase')`,
      [randomUUID(), company.tenantId, depositId, sequence, kind, receipt.amount, CURRENCY, company.east,
        company.actor, company.bank, 'receipt-' + index, approveId])
      await query(`UPDATE service_deposits SET collected=$2, state='held', collecting_branch_id=$3 WHERE id=$1`,
        [depositId, collected.toFixed(3), company.east])
    }
  }
  return depositId
}

async function warehouseOf(company: Awaited<ReturnType<typeof seedCompany>>) {
  return (await query('SELECT id FROM warehouses WHERE tenant_id=$1 AND branch_id=$2',
    [company.tenantId, company.east])).rows[0].id as string
}

/** The money returned by the returns of an invoice: cash refunds plus the deposit share. */
async function returnedMinor(tenantId: string, originalSaleId: string, depositId: string | null) {
  const refunds = (await query(`SELECT COALESCE(SUM(r.amount),0) AS amount FROM refunds r
    JOIN sales s ON s.id = r.sale_id
    WHERE r.tenant_id=$1 AND r.original_sale_id=$2 AND s.status <> 'void'`,
  [tenantId, originalSaleId])).rows[0].amount as string
  const depositShare = depositId
    ? (await query(`SELECT COALESCE(SUM(amount),0) AS amount FROM service_deposit_refunds
        WHERE tenant_id=$1 AND deposit_id=$2 AND purpose='return'`, [tenantId, depositId])).rows[0].amount as string
    : '0'
  return Math.round(Number(refunds) * 1000) + Math.round(Number(depositShare) * 1000)
}

describe('F1: identical partial return sent twice without Idempotency-Key', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  // TODO(owner decision P0-1): retried return without Idempotency-Key - API contract card pending owner; code left unchanged
  it.skip('(a) salon deposit-funded invoice: refunds the half only once', async () => {
    const company = await seedCompany('salon')
    const appointmentId = await seedAppointment(company, 1)
    const depositId = await seedDeposit(company, appointmentId, [{ amount: '2.000', posted: true }], '2.000')
    await query("UPDATE items SET selling_price='8.000' WHERE id=$1", [company.item])
    const warehouse = await warehouseOf(company)

    const saleResponse = await createSale(saleRequest({
      appointment: { id: appointmentId, version: 1, depositVersion: 1 },
      customerId: company.customer,
      warehouseId: warehouse,
      posOpeningEntryId: company.register.openingId,
      cartItems: [{ itemId: company.item, name: 'Service', quantity: 1, unitPrice: 8,
        performers: [{ userId: company.staff, shareBps: 10000 }] }],
      subtotal: 8, discount: 0, tax: 0, total: 8,
      paymentMethod: 'cash', amountPaid: 6,
    }, randomUUID()))
    const saleBody = await saleResponse.json() as { id?: string; error?: string; code?: string }
    expect([saleResponse.status, saleBody.error ?? saleBody.code ?? '']).toEqual([200, ''])
    const saleId = saleBody.id as string
    const lineId = (await query('SELECT id FROM sale_items WHERE sale_id=$1', [saleId])).rows[0].id as string

    const returnBody = {
      customerId: company.customer,
      warehouseId: warehouse,
      posOpeningEntryId: company.register.openingId,
      isReturn: true,
      returnAgainst: saleId,
      refundMethod: 'cash',
      refundAmount: 4,
      subtotal: -4, discount: 0, tax: 0, total: -4,
      cartItems: [{ itemId: company.item, name: 'Service', unitPrice: 8,
        originalSaleItemId: lineId, quantity: '-0.5' }],
    }

    const first = await createSale(saleRequest(returnBody))
    const firstBody = await first.json() as { id?: string; error?: string; code?: string }
    expect([first.status, firstBody.error ?? firstBody.code ?? '']).toEqual([200, ''])
    expect(firstBody.id).toBeTruthy()

    // The identical replay, still with NO Idempotency-Key.
    const second = await createSale(saleRequest(returnBody))
    const secondBody = await second.json() as { id?: string; error?: string; code?: string }

    const returns = (await query(`SELECT id FROM sales
      WHERE tenant_id=$1 AND return_against=$2 AND is_return=true AND status <> 'void'`,
    [company.tenantId, saleId])).rows
    const totalReturnedMinor = await returnedMinor(company.tenantId, saleId, depositId)
    const depositReserved = Number((await query(
      'SELECT refund_reserved FROM service_deposits WHERE id=$1', [depositId])).rows[0].refund_reserved)

    expect({
      returns: returns.length,
      totalReturnedMinor,
      depositReservedMinor: Math.round(depositReserved * 1000),
    }).toEqual({
      returns: 1,
      totalReturnedMinor: 4000,
      depositReservedMinor: 1000,
    })
    expect(second.status >= 400 || secondBody.id === firstBody.id).toBe(true)
  }, 180000)

  // TODO(owner decision P0-1): retried return without Idempotency-Key - API contract card pending owner; code left unchanged
  it.skip('(b) plain retail cash sale without deposit: refunds the half only once', async () => {
    const company = await seedCompany('retail')
    await query("UPDATE items SET selling_price='8.000', kind='product', duration_minutes=NULL WHERE id=$1", [company.item])
    const warehouse = await warehouseOf(company)

    const saleResponse = await createSale(saleRequest({
      customerId: company.customer,
      warehouseId: warehouse,
      posOpeningEntryId: company.register.openingId,
      cartItems: [{ itemId: company.item, name: 'Service', quantity: 1, unitPrice: 8 }],
      subtotal: 8, discount: 0, tax: 0, total: 8,
      paymentMethod: 'cash', amountPaid: 8,
    }, randomUUID()))
    const saleBody = await saleResponse.json() as { id?: string; error?: string; code?: string }
    expect([saleResponse.status, saleBody.error ?? saleBody.code ?? '']).toEqual([200, ''])
    const saleId = saleBody.id as string
    const lineId = (await query('SELECT id FROM sale_items WHERE sale_id=$1', [saleId])).rows[0].id as string

    const returnBody = {
      customerId: company.customer,
      warehouseId: warehouse,
      posOpeningEntryId: company.register.openingId,
      isReturn: true,
      returnAgainst: saleId,
      refundMethod: 'cash',
      refundAmount: 4,
      subtotal: -4, discount: 0, tax: 0, total: -4,
      cartItems: [{ itemId: company.item, name: 'Service', unitPrice: 8,
        originalSaleItemId: lineId, quantity: '-0.5' }],
    }

    const first = await createSale(saleRequest(returnBody))
    const firstBody = await first.json() as { id?: string; error?: string; code?: string }
    expect([first.status, firstBody.error ?? firstBody.code ?? '']).toEqual([200, ''])
    expect(firstBody.id).toBeTruthy()

    const second = await createSale(saleRequest(returnBody))
    const secondBody = await second.json() as { id?: string; error?: string; code?: string }

    const returns = (await query(`SELECT id FROM sales
      WHERE tenant_id=$1 AND return_against=$2 AND is_return=true AND status <> 'void'`,
    [company.tenantId, saleId])).rows
    const totalRefundedMinor = await returnedMinor(company.tenantId, saleId, null)

    expect({
      returns: returns.length,
      totalRefundedMinor,
    }).toEqual({
      returns: 1,
      totalRefundedMinor: 4000,
    })
    expect(second.status >= 400 || secondBody.id === firstBody.id).toBe(true)
  }, 180000)
})
