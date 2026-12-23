/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

/**
 * Station 4.11 (`pospay-03-journey89-proposed-221226-1`):
 * Full E2E integration covering posted cash deposit -> appointment checkout
 * with 10% performer commission -> idempotent sale replay -> linked partial
 * return with proportional deposit split & commission clawback -> idempotent
 * return replay -> shift drawer summary & balanced non-duplicated GL entries.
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
import { PUT as agreeDeposit } from '@/app/api/service-appointments/[id]/deposit/route'
import { POST as collectDeposit } from '@/app/api/service-appointments/[id]/deposit/collect/route'
import { seedDepositCompany } from '@/lib/appointments/test-support/service-deposit'
import { reserveFixture } from '@/lib/appointments/booking/test-support/fixtures'
import { readDepositLiability } from '@/lib/appointments/deposits/liability'
import { computeShiftDrawerSummary, loadShiftDrawerEntry } from '@/lib/pos/shift-drawer-cash'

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

async function assertBalancedGlVouchers(tenantId: string) {
  const rows = (await query(
    `SELECT voucher_type, voucher_id,
            COALESCE(SUM(debit), 0)::numeric(14,3)::text AS debit,
            COALESCE(SUM(credit), 0)::numeric(14,3)::text AS credit
     FROM gl_entries
     WHERE tenant_id = $1
     GROUP BY voucher_type, voucher_id
     ORDER BY voucher_type, voucher_id`,
    [tenantId],
  )).rows as { voucher_type: string; voucher_id: string; debit: string; credit: string }[]
  expect(rows.length).toBeGreaterThan(0)
  for (const row of rows) {
    expect({ voucherType: row.voucher_type, voucherId: row.voucher_id, debit: row.debit })
      .toEqual({ voucherType: row.voucher_type, voucherId: row.voucher_id, debit: row.credit })
  }
  return rows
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

describe('Salon 4.11 checkout, commission, and partial return integration (pospay-03-journey89-proposed-221226-1)', () => {
  it('splits partial return proportionally across deposit and cash, claws back 10% commission, updates drawer, and replays cleanly', async () => {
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

    // 1. Agree and collect posted cash deposit of 2.000 KWD.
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

    // 2. Checkout 8.000 service sale (2.000 deposit + 6.000 cash balance) and replay saleKey.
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
    const glAfterFirstSale = await readGlLines(company.tenantId)

    const replaySale = await createSale(saleRequest(salePayload, saleKey))
    expect(replaySale.status).toBe(200)
    expect(replaySale.headers.get('Idempotent-Replay')).toBe('true')
    const replaySaleBody = await replaySale.json() as { id: string }
    expect(replaySaleBody.id).toBe(saleId)
    expect(await readGlLines(company.tenantId)).toEqual(glAfterFirstSale)

    expect((await query(
      'SELECT count(*)::int AS count FROM sales WHERE tenant_id = $1 AND is_return IS NOT TRUE',
      [company.tenantId],
    )).rows[0].count).toBe(1)
    expect((await query(
      "SELECT count(*)::int AS count FROM service_deposit_events WHERE deposit_id = $1 AND kind = 'apply'",
      [depositId],
    )).rows[0].count).toBe(1)
    expect((await query(
      `SELECT kind, commission_amount FROM salon_commission_entries
       WHERE tenant_id = $1 AND source_sale_id = $2 ORDER BY seq`,
      [company.tenantId, saleId],
    )).rows).toEqual([{ kind: 'earn', commission_amount: '0.800' }])

    const saleGl = await assertBalancedGlVouchers(company.tenantId)
    expect(saleGl).toHaveLength(2)

    const drawerAfterSale = await readDrawerCash(company.tenantId, company.actor, company.register.openingId)
    expect(drawerAfterSale.expectedCash).toBe('28.000')

    // 3. Linked partial return of 4.000 KWD (1.000 deposit share + 3.000 cash refund) and replay returnKey.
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
    const glAfterFirstReturn = await readGlLines(company.tenantId)

    const replayReturn = await createSale(saleRequest(returnPayload, returnKey))
    expect(replayReturn.status).toBe(200)
    expect(replayReturn.headers.get('Idempotent-Replay')).toBe('true')
    expect(await replayReturn.json()).toEqual(firstReturnBody)
    expect(await readGlLines(company.tenantId)).toEqual(glAfterFirstReturn)

    // Verify no duplicated sales, payments, refunds, deposit events, or return requests after both replays.
    expect((await query(
      'SELECT count(*)::int AS count FROM sales WHERE tenant_id = $1',
      [company.tenantId],
    )).rows[0].count).toBe(2)
    expect((await query(
      'SELECT method, amount FROM payments WHERE tenant_id = $1 ORDER BY amount DESC',
      [company.tenantId],
    )).rows).toEqual([
      { method: 'cash', amount: '6.000' },
      { method: 'cash', amount: '-3.000' },
    ])
    expect((await query(
      'SELECT method, amount FROM refunds WHERE tenant_id = $1',
      [company.tenantId],
    )).rows).toEqual([{ method: 'cash', amount: '3.000' }])
    expect((await query(
      'SELECT purpose, amount, state FROM service_deposit_refunds WHERE deposit_id = $1',
      [depositId],
    )).rows).toEqual([{ purpose: 'return', amount: '1.000', state: 'due' }])

    // Verify deposit event chain and source allocation.
    const events = (await query(
      `SELECT id, kind, amount, source_event_id, sale_id, operation_id, posting_state
       FROM service_deposit_events
       WHERE deposit_id = $1
       ORDER BY sequence`,
      [depositId],
    )).rows as {
      id: string
      kind: string
      amount: string
      source_event_id: string | null
      sale_id: string | null
      operation_id: string
      posting_state: string
    }[]
    expect(events).toHaveLength(3)
    const [collectEvent, applyEvent, unapplyEvent] = events
    expect(collectEvent).toMatchObject({ id: collectEventId, kind: 'collect', amount: '2.000', posting_state: 'posted' })
    expect(applyEvent).toMatchObject({ kind: 'apply', amount: '2.000', source_event_id: collectEventId, sale_id: saleId })
    expect(unapplyEvent).toMatchObject({
      kind: 'unapply',
      amount: '1.000',
      source_event_id: applyEvent.id,
      operation_id: returnSaleId,
      sale_id: null,
    })

    const liability = await withTenant({ user: { id: company.actor, tenantId: company.tenantId } }, async tx => {
      const [deposit] = await tx.select().from(serviceDeposits).where(eq(serviceDeposits.id, depositId))
      return readDepositLiability(tx, deposit)
    })
    expect({
      collected: liability.collected,
      applied: liability.applied,
      remaining: liability.remaining,
      reserved: liability.reserved,
      free: liability.free,
    }).toEqual({
      collected: BigInt(2000),
      applied: BigInt(1000),
      remaining: BigInt(1000),
      reserved: BigInt(1000),
      free: BigInt(0),
    })

    // Verify commission adjustment (-0.400, net 0.400 KWD).
    const commissionEntries = (await query(
      `SELECT kind, user_id, commission_amount, base_delta
       FROM salon_commission_entries
       WHERE tenant_id = $1 AND source_sale_id = $2
       ORDER BY seq`,
      [company.tenantId, saleId],
    )).rows as { kind: string; user_id: string; commission_amount: string; base_delta: string }[]
    expect(commissionEntries).toEqual([
      { kind: 'earn', user_id: company.staff, commission_amount: '0.800', base_delta: '8.000' },
      { kind: 'return', user_id: company.staff, commission_amount: '-0.400', base_delta: '-4.000' },
    ])
    const netCommission = commissionEntries.reduce((sum, entry) => sum + Number(entry.commission_amount), 0)
    expect(netCommission).toBeCloseTo(0.4, 6)

    // Verify shift drawer cash: opening 20.000 + 2.000 deposit + 6.000 sale cash - 3.000 cash refund = 25.000 (+5.000 net).
    const drawerAfterReturn = await readDrawerCash(company.tenantId, company.actor, company.register.openingId)
    expect(drawerAfterReturn.expectedCash).toBe('25.000')

    // Verify balanced, exact per-line, non-duplicated GL entries across collect, sale, and return.
    const finalGl = await assertBalancedGlVouchers(company.tenantId)
    expect(finalGl).toHaveLength(3)
    expect(glAfterFirstReturn).toEqual(sortGlLines([
      // Deposit collect (service_deposit): Dr cash 2.000 / Cr advance 2.000
      { voucher_type: 'service_deposit', voucher_id: collectEventId, account_id: company.cash, debit: '2.000', credit: '0.000' },
      { voucher_type: 'service_deposit', voucher_id: collectEventId, account_id: company.advance, debit: '0.000', credit: '2.000' },
      // Sale (sale): Dr receivable 8.000 / Cr income 8.000; Dr cash 6.000 / Cr receivable 6.000; Dr advance 2.000 / Cr receivable 2.000
      { voucher_type: 'sale', voucher_id: saleId, account_id: receivable, debit: '8.000', credit: '0.000' },
      { voucher_type: 'sale', voucher_id: saleId, account_id: income, debit: '0.000', credit: '8.000' },
      { voucher_type: 'sale', voucher_id: saleId, account_id: company.cash, debit: '6.000', credit: '0.000' },
      { voucher_type: 'sale', voucher_id: saleId, account_id: receivable, debit: '0.000', credit: '6.000' },
      { voucher_type: 'sale', voucher_id: saleId, account_id: company.advance, debit: '2.000', credit: '0.000' },
      { voucher_type: 'sale', voucher_id: saleId, account_id: receivable, debit: '0.000', credit: '2.000' },
      // Linked partial return (refund): Dr income 4.000 / Cr cash 3.000 / Cr advance 1.000
      { voucher_type: 'refund', voucher_id: returnSaleId, account_id: income, debit: '4.000', credit: '0.000' },
      { voucher_type: 'refund', voucher_id: returnSaleId, account_id: company.cash, debit: '0.000', credit: '3.000' },
      { voucher_type: 'refund', voucher_id: returnSaleId, account_id: company.advance, debit: '0.000', credit: '1.000' },
    ]))
  }, 180000)
})
