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

  it('LIVE-DAY ties the booking receipt, service commission and partial return to one submitted shift and its dated exports', async () => {
    const outbound = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected outbound fetch'))
    try {
      const { GET: getSale } = jest.requireActual<typeof import('@/app/api/sales/[id]/route')>('@/app/api/sales/[id]/route')
      const { GET: getDeposit } = jest.requireActual<typeof import('@/app/api/service-appointments/[id]/deposit/route')>(
        '@/app/api/service-appointments/[id]/deposit/route')
      const { GET: getCredit } = jest.requireActual<typeof import('@/app/api/customers/[id]/credit/route')>(
        '@/app/api/customers/[id]/credit/route')
      const { POST: closeShift } = jest.requireActual<typeof import('@/app/api/pos-opening-entries/[id]/close/route')>(
        '@/app/api/pos-opening-entries/[id]/close/route')
      const { GET: daily } = jest.requireActual<typeof import('@/app/api/pos-daily-summary/route')>('@/app/api/pos-daily-summary/route')
      const { GET: exportRows } = jest.requireActual<typeof import('@/app/api/export/route')>('@/app/api/export/route')
      const { toMinor } = jest.requireActual<typeof import('@/lib/money')>('@/lib/money')
      const json = async (response: Response, status = 200) => {
        const body = await response.json()
        if (response.status !== status) throw new Error(`${response.status} instead of ${status}: ${JSON.stringify(body)}`)
        return body
      }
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

      const { tenantId, east, west, actor, customer, staff, item, cash, advance } = company
      const { openingId, profileId } = company.register
      const variance = randomUUID()
      await query(`INSERT INTO chart_of_accounts (id, tenant_id, account_number, name, root_type, account_type, currency)
        VALUES ($1,$2,'6900','Cash Over/Short','expense','expense_account',$3)`, [variance, tenantId, CURRENCY])
      await query('UPDATE accounting_settings SET default_cash_over_short_account_id=$2 WHERE tenant_id=$1', [tenantId, variance])
      await query("UPDATE items SET selling_price='12.000' WHERE tenant_id=$1 AND id=$2", [tenantId, item])
      expect((await query('SELECT allow_rate_change FROM pos_profiles WHERE tenant_id=$1 AND id=$2 AND branch_id=$3',
        [tenantId, profileId, east])).rows).toEqual([{ allow_rate_change: true }])
      const get = (path: string) => new NextRequest(`http://localhost/api/${path}`)
      const credit = () => getCredit(get(`customers/${customer}/credit`), ctx(customer)).then(response => json(response))
      const wallet = () => getDeposit(get(`service-appointments/${appointmentId}/deposit`), ctx(appointmentId)).then(response => json(response))
      const drawer = () => readDrawerCash(tenantId, actor, openingId)
      const idleDrawer = () => readDrawerCash(tenantId, actor, company.otherRegister.openingId)
      const idleSources = async () => (await query(`SELECT id FROM sales WHERE tenant_id=$1 AND branch_id=$2
        UNION ALL SELECT id FROM payments WHERE tenant_id=$1 AND branch_id=$2
        UNION ALL SELECT id FROM refunds WHERE tenant_id=$1 AND branch_id=$2
        UNION ALL SELECT id FROM service_deposit_events WHERE tenant_id=$1 AND branch_id=$2
        UNION ALL SELECT id FROM service_deposit_refunds WHERE tenant_id=$1 AND branch_id=$2
        UNION ALL SELECT id FROM salon_commission_entries WHERE tenant_id=$1 AND branch_id=$2
        UNION ALL SELECT id FROM pos_closing_entries WHERE tenant_id=$1 AND branch_id=$2`, [tenantId, west])).rows
      const before = { credit: await credit(), east: await drawer(), west: await idleDrawer() }
      expect(before.credit).toMatchObject({ customerId: customer, balance: '0.000', transactions: [] })
      expect(before.east.expectedCash).toBe('20.000')
      expect(before.west.expectedCash).toBe('20.000')
      expect(await idleSources()).toEqual([])
      expect(await readGlLines(tenantId)).toEqual([])

      const terms = await json(await agreeDeposit(bookingRequest('PUT', {
        amount: '2.000', expectedAppointmentVersion: 1,
      }, randomUUID()), ctx(appointmentId)), 201)
      expect(terms).toMatchObject({ id: expect.any(String), quotedTotal: '12.000', agreedAmount: '2.000', version: 1 })
      const collectionKey = randomUUID()
      const receipt = await json(await collectDeposit(bookingRequest('POST', {
        method: 'cash', amount: '2.000', branchId: east, openingId, profileId,
        expectedAppointmentVersion: 1, expectedDepositVersion: terms.version,
      }, collectionKey), ctx(appointmentId)))
      expect(receipt).toMatchObject({ id: terms.id, eventId: expect.any(String), state: 'held', amount: '2.000', version: 2 })
      const { id: depositId, eventId }: { id: string; eventId: string } = receipt
      expect((await drawer()).expectedCash).toBe('22.000')
      expect((await wallet()).deposit).toMatchObject({ id: depositId, collectingBranchId: east, collected: '2.000',
        applied: '0.000', remaining: '2.000', reserved: '0.000', free: '2.000' })
      const leg = (voucher_type: string, voucher_id: string, account_id: string, debit: string, credit: string) =>
        ({ voucher_type, voucher_id, account_id, debit, credit })
      const receiptLegs = [leg('service_deposit', eventId, cash, '2.000', '0.000'),
        leg('service_deposit', eventId, advance, '0.000', '2.000')]
      expect(await readGlLines(tenantId)).toEqual(sortGlLines(receiptLegs))

      const common = { customerId: customer, warehouseId: warehouse, posOpeningEntryId: openingId, discount: 0, tax: 0 }
      const service = { itemId: item, name: 'Signature service', unitPrice: 8 }
      const sale = await json(await createSale(saleRequest({
        ...common, appointment: { id: appointmentId, version: 1, depositVersion: receipt.version },
        cartItems: [{ ...service, quantity: 1, performers: [{ userId: staff, shareBps: 10000 }] }],
        subtotal: 8, total: 8, paymentMethod: 'cash', amountPaid: 6,
      }, randomUUID())))
      expect(sale).toMatchObject({ id: expect.any(String), appointmentAdvance: '2.000' })
      const saleId: string = sale.id
      expect((await drawer()).expectedCash).toBe('28.000')
      expect((await wallet()).deposit).toMatchObject({ id: depositId, applied: '2.000', remaining: '0.000' })
      const saleLegs = [...receiptLegs, leg('sale', saleId, receivable, '8.000', '0.000'),
        leg('sale', saleId, income, '0.000', '8.000'), leg('sale', saleId, cash, '6.000', '0.000'),
        leg('sale', saleId, receivable, '0.000', '6.000'), leg('sale', saleId, advance, '2.000', '0.000'),
        leg('sale', saleId, receivable, '0.000', '2.000')]
      expect(await readGlLines(tenantId)).toEqual(sortGlLines(saleLegs))
      const originalLineId = (await query('SELECT id FROM sale_items WHERE tenant_id=$1 AND sale_id=$2 AND item_id=$3',
        [tenantId, saleId, item])).rows[0].id as string
      const commissions = async () => (await query(`SELECT id, kind, event_sale_id, event_line_id, source_sale_id,
        source_line_id, parent_id, user_id, branch_id, earning_branch_id, currency, quantity_delta, base_delta, commission_amount
        FROM salon_commission_entries WHERE tenant_id=$1 ORDER BY kind`, [tenantId])).rows
      const source = { source_sale_id: saleId, source_line_id: originalLineId, user_id: staff, branch_id: east,
        earning_branch_id: east, currency: CURRENCY }
      const earned = await commissions()
      expect(earned).toEqual([{ ...source, id: expect.any(String), kind: 'earn', parent_id: null, event_sale_id: saleId,
        event_line_id: originalLineId, quantity_delta: '1.000', base_delta: '8.000', commission_amount: '0.800' }])

      const returnKey = randomUUID()
      const returnBody = { ...common, isReturn: true, returnAgainst: saleId, refundMethod: 'cash', refundAmount: 4,
        subtotal: -4, total: -4, cartItems: [{ ...service, quantity: '-0.5', originalSaleItemId: originalLineId }] }
      const returned = await json(await createSale(saleRequest(returnBody, returnKey)))
      expect(returned).toMatchObject({ id: expect.any(String), refundAmount: 3, depositReturned: 1 })
      const returnId: string = returned.id
      expect(returnId).not.toBe(saleId)
      const ledger = async () => (await query(`SELECT id, voucher_type, voucher_id, account_id, debit, credit,
        posting_date::text AS day FROM gl_entries WHERE tenant_id=$1 ORDER BY id`, [tenantId])).rows
      const booked = await ledger()
      const replay = await createSale(saleRequest(returnBody, returnKey))
      expect(replay.headers.get('Idempotent-Replay')).toBe('true')
      expect(await json(replay)).toEqual(returned)
      const afterReturn = await drawer()
      expect(afterReturn).toMatchObject({ expectedCash: '25.000', keptByMethod: { cash: '5.000' },
        totalSales: '8.000', totalReturns: '4.000', netSales: '4.000', transactionCount: 2 })
      const docs = (await query(`SELECT s.id, s.invoice_no, s.is_return, s.return_against, s.total, s.tax_amount,
        s.pos_opening_entry_id, s.branch_id, s.created_at::date::text AS day, i.id AS line_id, i.original_sale_item_id,
        i.total AS line_total, i.quantity, i.unit_price FROM sales s LEFT JOIN sale_items i
        ON i.tenant_id=s.tenant_id AND i.sale_id=s.id WHERE s.tenant_id=$1 ORDER BY s.total DESC`, [tenantId])).rows
      const day = String(docs[0].day)
      const header = { day, invoice_no: expect.any(String), pos_opening_entry_id: openingId, branch_id: east,
        tax_amount: '0.000', unit_price: '8.000' }
      expect(docs).toMatchObject([
        { ...header, id: saleId, is_return: false, return_against: null, total: '8.000', line_id: originalLineId,
          line_total: '8.000', quantity: '1.000' },
        { ...header, id: returnId, is_return: true, return_against: saleId, total: '4.000', line_id: expect.any(String),
          original_sale_item_id: originalLineId, line_total: '-4.000', quantity: '-0.500' },
      ])
      const entries = await commissions()
      expect(entries).toEqual([...earned, { ...source, id: expect.any(String), kind: 'return', parent_id: earned[0].id,
        event_sale_id: returnId, event_line_id: docs[1].line_id, quantity_delta: '-0.500', base_delta: '-4.000',
        commission_amount: '-0.400' }])
      const payments = (await query(`SELECT id, sale_id, pos_opening_entry_id, branch_id, method, amount
        FROM payments WHERE tenant_id=$1 ORDER BY amount DESC`, [tenantId])).rows
      const tender = { id: expect.any(String), pos_opening_entry_id: openingId, branch_id: east, method: 'cash' }
      expect(payments).toEqual([{ ...tender, sale_id: saleId, amount: '6.000' }, { ...tender, sale_id: returnId, amount: '-3.000' }])
      const payouts = (await query(`SELECT id, sale_id, original_sale_id, branch_id, method, amount, created_at::date::text AS day
        FROM refunds WHERE tenant_id=$1`, [tenantId])).rows
      expect(payouts).toEqual([{ id: expect.any(String), sale_id: returnId, original_sale_id: saleId, branch_id: east,
        method: 'cash', amount: '3.000', day }])
      const due = (await query(`SELECT id, deposit_id, operation_id, branch_id, purpose, state, amount, currency,
        actual_method, payout_reference, confirmed_at FROM service_deposit_refunds WHERE tenant_id=$1`, [tenantId])).rows
      expect(due).toEqual([{ id: expect.any(String), deposit_id: depositId, operation_id: returnId, branch_id: east,
        purpose: 'return', state: 'due', amount: '1.000', currency: CURRENCY, actual_method: null, payout_reference: null, confirmed_at: null }])
      expect(await json(await getSale(get(`sales/${saleId}`), ctx(saleId)))).toMatchObject({
        id: saleId, branchId: east, total: '8.000', taxAmount: '0.000', depositPriorReturnedTotal: '4.000',
        depositReturnBasis: { grossApplied: '2.000', netApplied: '1.000', priorUnapplied: '1.000' },
        refundableMoneyTotal: '3.000', depositRefundAmount: '1.000',
      })
      const events = (await query(`SELECT id, deposit_id, operation_id, kind, method, sale_id, source_event_id, amount,
        currency, branch_id, advance_account_id, tender_account_id, pos_opening_entry_id, posting_state, occurred_at
        FROM service_deposit_events WHERE tenant_id=$1 ORDER BY sequence`, [tenantId])).rows
      const eventSource = { deposit_id: depositId, branch_id: east, advance_account_id: advance, currency: CURRENCY }
      expect(events).toMatchObject([
        { ...eventSource, id: eventId, operation_id: collectionKey, kind: 'collect', amount: '2.000', method: 'cash',
          tender_account_id: cash, pos_opening_entry_id: openingId, posting_state: 'posted' },
        { ...eventSource, id: expect.any(String), kind: 'apply', amount: '2.000', sale_id: saleId,
          operation_id: saleId, source_event_id: eventId, posting_state: 'not_applicable' },
        { ...eventSource, id: expect.any(String), kind: 'unapply', amount: '1.000', sale_id: null,
          operation_id: returnId, source_event_id: events[1].id, posting_state: 'not_applicable' },
      ])
      const held = await wallet()
      expect(held).toMatchObject({ branchId: east, currency: CURRENCY, deposit: { id: depositId, collectingBranchId: east,
        quotedTotal: '12.000', collected: '2.000', applied: '1.000', remaining: '1.000', reserved: '1.000',
        free: '0.000', credited: '0.000', refunded: '0.000' },
        history: events.map(({ id, kind, amount }) => ({ id, kind, amount, branchId: east })) })
      expect((await query(`SELECT id, appointment_id, customer_id, sale_id FROM service_deposits WHERE tenant_id=$1`,
        [tenantId])).rows).toEqual([{ id: depositId, appointment_id: appointmentId, customer_id: customer, sale_id: saleId }])
      const finalLegs = [...saleLegs, leg('refund', returnId, income, '4.000', '0.000'),
        leg('refund', returnId, cash, '0.000', '3.000'), leg('refund', returnId, advance, '0.000', '1.000')]
      expect(await readGlLines(tenantId)).toEqual(sortGlLines(finalLegs))
      expect(booked).toHaveLength(11)
      expect(new Set(booked.map(row => row.id)).size).toBe(11)
      for (const row of booked) expect(row).toMatchObject({ id: expect.any(String), day })
      const balances = (await query(`SELECT account_id, SUM(credit-debit)::numeric(16,3)::text AS net
        FROM gl_entries WHERE tenant_id=$1 GROUP BY account_id`, [tenantId])).rows
      expect(Object.fromEntries(balances.map(row => [row.account_id, row.net]))).toEqual({
        [cash]: '-5.000', [advance]: held.deposit.remaining, [receivable]: '0.000', [income]: '4.000',
      })
      expect(await ledger()).toEqual(booked)

      const closed = await json(await closeShift(new NextRequest(`http://localhost/api/pos-opening-entries/${openingId}/close`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ posProfileId: profileId, actualAmounts: [{ paymentMethod: 'cash', amount: '25.000' }] }),
      }), ctx(openingId)))
      const counted = { paymentMethod: 'cash', openingAmount: '20.000', expectedAmount: '25.000', actualAmount: '25.000' }
      expect(closed).toMatchObject({ success: true, closingEntry: { id: expect.any(String), openingEntryId: openingId,
        branchId: east, posProfileId: profileId, status: 'submitted', closingTime: expect.stringMatching(`^${day}T`) },
        reconciliation: [{ ...counted, variance: 0 }],
        summary: { totalSales: 8, totalReturns: 4, netSales: 4, totalTransactions: 2, totalVariance: 0 } })
      const closeId: string = closed.closingEntry.id
      const closedDocs: { id: string; payments: { id: string; saleId: string; posOpeningEntryId: string; amount: string }[] }[] =
        closed.closingEntry.openingEntry.sales
      expect(closedDocs).toHaveLength(2)
      for (const payment of payments) {
        const document = closedDocs.find(doc => doc.id === payment.sale_id)
        expect(document?.payments).toMatchObject([{ id: payment.id, saleId: payment.sale_id, posOpeningEntryId: openingId }])
        expect(toMinor(document!.payments[0].amount, CURRENCY)).toBe(toMinor(String(payment.amount), CURRENCY))
      }
      const savedClose = (await query(`SELECT c.id, c.branch_id, c.opening_entry_id, c.submitted_by, c.status,
        c.closing_time::date::text AS day, c.net_sales, r.payment_method, r.opening_amount, r.expected_amount, r.actual_amount,
        r.difference FROM pos_closing_entries c LEFT JOIN pos_closing_reconciliation r
        ON r.tenant_id=c.tenant_id AND r.closing_entry_id=c.id WHERE c.tenant_id=$1`, [tenantId])).rows
      expect(savedClose).toEqual([{ id: closeId, branch_id: east, opening_entry_id: openingId, submitted_by: actor,
        status: 'submitted', day, net_sales: '4.000', payment_method: 'cash', opening_amount: '20.000',
        expected_amount: afterReturn.expectedCash, actual_amount: '25.000', difference: '0.000' }])
      const report = async (branch: string) => json(await daily(get(`pos-daily-summary?date=${day}&branchId=${branch}`)))
      const result = await report(east)
      const reconciliation = [{ ...counted, variance: '0.000' }]
      const totals = { totalSales: '8.000', totalReturns: '4.000', netSales: '4.000', totalTransactions: 2 }
      const received = [{ method: 'cash', currency: CURRENCY, amount: '2.000' }]
      expect(result).toMatchObject({ date: day, totalShifts: 1, summary: { ...totals, totalVariance: '0.000' },
        shifts: [{ ...totals, id: closeId, status: 'submitted', posProfile: { id: profileId },
          closingTime: closed.closingEntry.closingTime, reconciliation }], paymentMethodBreakdown: reconciliation,
        depositReceipts: received, depositNetByMethod: received, depositNetTotals: [{ currency: CURRENCY, amount: '2.000' }],
        depositRefunds: [], depositRefundsDue: [{ branchId: east, currency: CURRENCY, amount: due[0].amount }] })
      expect(result.depositMovements).toHaveLength(3)
      for (const event of events) {
        const at = (event.occurred_at as Date).toISOString()
        expect(at.slice(0, 10)).toBe(day)
        expect(result.depositMovements).toContainEqual(expect.objectContaining({ id: event.id, kind: event.kind,
          currency: CURRENCY, amount: event.amount, occurredAt: at, collectedBy: 'East' }))
      }
      const idle = await report(west)
      expect(idle).toMatchObject({ date: day, totalShifts: 0, shifts: [], summary: { totalTransactions: 0 },
        paymentMethodBreakdown: [], depositMovements: [], depositReceipts: [], depositNetByMethod: [],
        depositNetTotals: [], depositRefunds: [], depositRefundsDue: [] })
      for (const field of ['totalSales', 'totalReturns', 'netSales', 'totalVariance']) {
        expect(toMinor(idle.summary[field], CURRENCY)).toBe(BigInt(0))
      }

      const previous = new Date(`${day}T00:00:00Z`)
      previous.setUTCDate(previous.getUTCDate() - 1)
      const prior = previous.toISOString().slice(0, 10)
      const csv = async (entity: string, fields: string, count: number) => {
        const path = `export?entity=${entity}&format=csv&fields=${fields}`
        const excluded = await json(await exportRows(get(`${path}&startDate=${prior}&endDate=${prior}&countOnly=true`)))
        expect(excluded).toMatchObject({ count: 0, totalCount: count })
        const response = await exportRows(get(`${path}&startDate=${day}&endDate=${day}`))
        expect(response.status).toBe(200)
        expect(response.headers.get('X-Row-Count')).toBe(String(count))
        const [heading, ...rows] = (await response.text()).trim().split(/\r?\n/)
        expect(heading).toMatch(/^ID,/)
        expect(rows).toHaveLength(count)
        return rows.map(row => row.split(','))
      }
      const invoices = await csv('sales', 'id,invoiceNo,total,isReturn,createdAt', 2)
      for (const doc of docs) {
        expect(invoices).toContainEqual([doc.id, doc.invoice_no, doc.total, doc.is_return ? 'Yes' : 'No',
          expect.stringMatching(`^${day} `), 'Signature service', doc.quantity, doc.unit_price, '0.000', '0.000', doc.line_total])
      }
      const refunds = await csv('refunds', 'id,saleInvoiceNo,originalInvoiceNo,amount,method,createdAt', 1)
      expect(refunds).toEqual([[payouts[0].id, docs[1].invoice_no, docs[0].invoice_no, payouts[0].amount, 'cash',
        expect.stringMatching(`^${day} `)]])
      expect(await credit()).toEqual(before.credit)
      expect(await idleDrawer()).toEqual(before.west)
      expect(await idleSources()).toEqual([])
      expect(await ledger()).toEqual(booked)
      expect(await commissions()).toEqual(entries)
      expect(outbound).not.toHaveBeenCalled()
      console.info('LIVE-DAY', JSON.stringify({ tenantId, day, east, west, openingId, appointmentId, depositId, events,
        docs, payments, payouts, due, entries, booked, balances, savedClose, daily: result.summary,
        movements: result.depositMovements, wallet: held.deposit, idle: idle.summary, invoices, refunds }))
    } finally {
      outbound.mockRestore()
    }
  }, 180000)

  it('LIVE-LASTRETURN rolls back a fully staged final half and publishes only the committed same-key retry', async () => {
    const { GET: getSale } = jest.requireActual<typeof import('@/app/api/sales/[id]/route')>('@/app/api/sales/[id]/route')
    const transport = jest.requireActual<typeof import('@/lib/websocket/broadcast')>('@/lib/websocket/broadcast')
    const { broadcastChange, logAndBroadcast } = jest.requireMock('@/lib/websocket/broadcast') as {
      broadcastChange: jest.MockedFunction<typeof transport.broadcastChange>
      logAndBroadcast: jest.MockedFunction<typeof transport.logAndBroadcast>
    }
    const { checkRefundAnomalies } = jest.requireMock('@/lib/ai/anomaly-detector') as { checkRefundAnomalies: jest.Mock }
    const activity = jest.requireActual<typeof import('@/lib/utils/activity-log')>('@/lib/utils/activity-log')
    const previousProcessor = globalThis.__broadcastProcessor
    const outbound = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected outbound fetch'))
    const activitySink = jest.spyOn(activity, 'logActivity').mockResolvedValue(undefined)
    try {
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
      await query("UPDATE items SET selling_price = '12.000' WHERE tenant_id = $1 AND id = $2", [company.tenantId, company.item])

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

      const { tenantId, east, actor, staff, register, cash, advance } = company
      const lastKey = randomUUID()
      const submit = (key: string) => createSale(saleRequest(returnPayload, key))
      const caps = async () => {
        const response = await getSale(new NextRequest(`http://localhost/api/sales/${saleId}`), ctx(saleId))
        expect(response.status).toBe(200)
        return response.json()
      }
      const state = async () => {
        const rows: Record<string, unknown[]> = {}
        for (const table of ['sales', 'sale_items', 'sale_item_performers', 'payments', 'refunds', 'customers',
          'customer_credit_transactions', 'gl_entries', 'chart_of_accounts', 'stock_movements', 'warehouse_stock',
          'service_appointments', 'service_deposits', 'service_deposit_events', 'service_deposit_refunds',
          'service_deposit_refund_instructions', 'salon_commission_entries', 'salon_commission_periods',
          'activity_logs', 'notification_logs', 'service_deposit_work', 'document_counters', 'idempotency_keys']) {
          rows[table] = (await query(`SELECT to_jsonb(t)::text AS row FROM ${table} t WHERE tenant_id=$1 ORDER BY 1`, [tenantId])).rows
        }
        return { rows, drawer: await readDrawerCash(tenantId, actor, register.openingId) }
      }
      const linked = async () => (await query(`SELECT s.id, s.return_against, s.branch_id, s.original_branch_id,
        s.pos_opening_entry_id, s.total, i.id AS line_id, i.original_sale_item_id, p.id AS payment_id, p.amount AS payment,
        r.id AS refund_id, r.original_sale_id, r.amount AS cash_out, e.id AS unapply_id, e.source_event_id,
        e.advance_account_id, e.amount AS restored, q.id AS claim_id, q.amount AS reserved, q.state, q.actual_method,
        q.payout_reference, q.confirmed_at, c.id AS reversal_id, c.parent_id, c.source_sale_id, c.source_line_id,
        c.user_id, c.quantity_delta, c.base_delta, c.commission_amount
        FROM sales s JOIN sale_items i ON i.tenant_id=s.tenant_id AND i.sale_id=s.id
        JOIN payments p ON p.tenant_id=s.tenant_id AND p.sale_id=s.id AND p.branch_id=s.branch_id
          AND p.pos_opening_entry_id=s.pos_opening_entry_id AND p.method='cash'
        JOIN refunds r ON r.tenant_id=s.tenant_id AND r.sale_id=s.id AND r.branch_id=s.branch_id AND r.method='cash'
        JOIN service_deposit_events e ON e.tenant_id=s.tenant_id AND e.operation_id=s.id AND e.kind='unapply'
          AND e.branch_id=s.branch_id AND e.deposit_id=$2 AND e.currency=$3
        JOIN service_deposit_refunds q ON q.tenant_id=e.tenant_id AND q.operation_id=s.id AND q.deposit_id=e.deposit_id
          AND q.branch_id=e.branch_id AND q.currency=e.currency AND q.purpose='return'
        JOIN salon_commission_entries c ON c.tenant_id=s.tenant_id AND c.event_sale_id=s.id AND c.event_line_id=i.id
          AND c.branch_id=s.branch_id AND c.earning_branch_id=s.original_branch_id AND c.currency=$3 AND c.kind='return'
        WHERE s.tenant_id=$1 AND s.is_return ORDER BY c.seq`, [tenantId, depositId, CURRENCY])).rows
      const applications = (await query(`SELECT id, source_event_id, amount, advance_account_id FROM service_deposit_events
        WHERE tenant_id=$1 AND deposit_id=$2 AND kind='apply' AND sale_id=$3`, [tenantId, depositId, saleId])).rows
      expect(applications).toEqual([{ id: expect.any(String), source_event_id: collectEventId, amount: '2.000', advance_account_id: advance }])
      const earns = (await query(`SELECT id, commission_amount, base_delta FROM salon_commission_entries
        WHERE tenant_id=$1 AND source_sale_id=$2 AND source_line_id=$3 AND user_id=$4 AND kind='earn'`,
      [tenantId, saleId, originalLineId, staff])).rows
      expect(earns).toEqual([{ id: expect.any(String), commission_amount: '0.800', base_delta: '8.000' }])
      const half = (id: string) => ({ id, return_against: saleId, branch_id: east, original_branch_id: east,
        pos_opening_entry_id: register.openingId, total: '4.000', line_id: expect.any(String), original_sale_item_id: originalLineId,
        payment_id: expect.any(String), payment: '-3.000', refund_id: expect.any(String), original_sale_id: saleId,
        cash_out: '3.000', unapply_id: expect.any(String), source_event_id: applications[0].id, advance_account_id: advance,
        restored: '1.000', claim_id: expect.any(String), reserved: '1.000', state: 'due', actual_method: null,
        payout_reference: null, confirmed_at: null, reversal_id: expect.any(String), parent_id: earns[0].id,
        source_sale_id: saleId, source_line_id: originalLineId, user_id: staff, quantity_delta: '-0.500',
        base_delta: '-4.000', commission_amount: '-0.400' })
      const first = await linked()
      expect(first).toEqual([half(returnSaleId)])
      const remaining = { id: saleId, depositReturnBasis: { grossApplied: '2.000', netApplied: '1.000', priorUnapplied: '1.000' },
        depositPriorReturnedTotal: '4.000', refundableMoneyTotal: '3.000', depositRefundAmount: '1.000' }
      expect(await caps()).toMatchObject(remaining)
      const baseline = await state()
      expect(baseline.drawer.expectedCash).toBe('25.000')
      const initialGl = await readGlLines(tenantId)
      expect(initialGl).toHaveLength(11)
      const withLastVoucher = (voucher_id: string) => sortGlLines([...initialGl,
        { voucher_type: 'refund', voucher_id, account_id: income, debit: '4.000', credit: '0.000' },
        { voucher_type: 'refund', voucher_id, account_id: cash, debit: '0.000', credit: '3.000' },
        { voucher_type: 'refund', voucher_id, account_id: advance, debit: '0.000', credit: '1.000' },
      ])
      const completedKey = async () => (await query(`SELECT resource_id, status, response_status, branch_id FROM idempotency_keys
        WHERE tenant_id=$1 AND key=$2`, [tenantId, lastKey])).rows
      expect(await completedKey()).toEqual([])

      // The suite's inert websocket doubles would bypass the real effect queue. Observe its in-process delivery instead.
      const delivered: import('@/lib/websocket/broadcast').BroadcastMessage[] = []
      globalThis.__broadcastProcessor = message => delivered.push(message)
      broadcastChange.mockClear().mockImplementation(transport.broadcastChange)
      logAndBroadcast.mockClear().mockImplementation(transport.logAndBroadcast)
      const effects = () => ({ delivered: [...delivered], logged: activitySink.mock.calls.length,
        refundChecks: checkRefundAnomalies.mock.calls.length })
      const beforeEffects = effects()
      const client = await testPool.connect()
      const execute = client.query.bind(client)
      const witness: { links: Awaited<ReturnType<typeof linked>>; gl: Awaited<ReturnType<typeof readGlLines>>;
        key: Awaited<ReturnType<typeof completedKey>>; code?: string; rollback: boolean } = {
        links: [], gl: [], key: [], rollback: false,
      }
      // This pool shares one PGlite session. The last key update follows the nested sale savepoint and precedes outer commit.
      const boundary = jest.spyOn(client, 'query').mockImplementation(async (statement, values) => {
        const sql = (typeof statement === 'string' ? statement : statement.text).trim()
        const result = await execute(statement, values)
        if (/^rollback\s*;?$/i.test(sql) && witness.code) witness.rollback = true
        if (/^update\b/i.test(sql) && sql.includes('"idempotency_keys"')) {
          witness.key = await completedKey()
          if (witness.key.length === 1 && witness.key[0].status === 'done') {
            witness.links = await linked()
            witness.gl = await readGlLines(tenantId)
            try {
              await query('SELECT 1 / 0')
            } catch (error) {
              witness.code = (error as { code?: string }).code
              throw error
            }
          }
        }
        return result
      })
      let failed: Response
      try {
        failed = await submit(lastKey)
      } finally {
        boundary.mockRestore()
        client.release()
      }
      expect(witness).toMatchObject({ code: '22012', rollback: true })
      expect(failed.status).toBe(500)
      expect(await failed.json()).toEqual({ error: 'Failed to create sale' })
      const stagedId = witness.key[0].resource_id as string
      const savedKey = (resource_id: string) => ({ resource_id, status: 'done', response_status: 200, branch_id: east })
      expect(witness.key).toEqual([savedKey(stagedId)])
      expect(witness.links).toEqual([...first, half(stagedId)])
      expect(witness.gl).toEqual(withLastVoucher(stagedId))
      expect(broadcastChange).toHaveBeenCalledWith(tenantId, 'sale', 'created', stagedId, undefined, { branchIds: [east] })
      expect(logAndBroadcast).toHaveBeenCalled()
      expect(await completedKey()).toEqual([])
      expect(await state()).toEqual(baseline)
      expect(await caps()).toMatchObject(remaining)
      expect(effects()).toEqual(beforeEffects)

      const retry = await submit(lastKey)
      expect(retry.status).toBe(200)
      expect(retry.headers.has('Idempotent-Replay')).toBe(false)
      const body = await retry.json() as { id: string; depositReturned: number; refundAmount: number }
      expect(body).toMatchObject({ id: expect.any(String), depositReturned: 1, refundAmount: 3 })
      expect([saleId, returnSaleId]).not.toContain(body.id)
      expect(await completedKey()).toEqual([savedKey(body.id)])
      const finalLinks = await linked()
      expect(finalLinks).toEqual([...first, half(body.id)])
      expect(await readGlLines(tenantId)).toEqual(withLastVoucher(body.id))
      const liability = await withTenant({ user: { id: actor, tenantId } }, async tx => {
        const [deposit] = await tx.select().from(serviceDeposits).where(eq(serviceDeposits.tenantId, tenantId))
        expect(deposit).toMatchObject({ id: depositId, appointmentId, saleId, collectingBranchId: east,
          state: 'refund_due', collected: '2.000', applied: '0.000', refundReserved: '2.000', refunded: '0.000', credited: '0.000' })
        return readDepositLiability(tx, deposit)
      })
      expect(liability).toMatchObject({ remaining: BigInt(2000), reserved: BigInt(2000), free: BigInt(0),
        sources: [{ event: { id: collectEventId }, used: BigInt(0), reserved: BigInt(2000), spendable: BigInt(0) }] })
      expect(liability.fundingByRefund.size).toBe(2)
      for (const link of finalLinks) {
        expect(liability.fundingByRefund.get(link.claim_id as string)).toMatchObject([
          { event: { id: collectEventId }, amount: BigInt(1000) },
        ])
      }
      expect(await caps()).toMatchObject({ id: saleId, depositPriorReturnedTotal: '8.000', refundableMoneyTotal: '0.000',
        depositReturnBasis: { grossApplied: '2.000', netApplied: '0.000', priorUnapplied: '2.000' }, depositRefundAmount: '2.000' })
      const end = await state()
      expect(end.drawer.expectedCash).toBe('22.000')
      for (const [table, count] of Object.entries({ sales: 3, sale_items: 3, payments: 3, refunds: 2, gl_entries: 14,
        service_deposit_events: 4, service_deposit_refunds: 2, salon_commission_entries: 3, customer_credit_transactions: 0,
        service_deposit_refund_instructions: 0, stock_movements: 0 })) {
        expect(end.rows[table]).toHaveLength(count)
      }
      for (const table of ['payments', 'refunds', 'gl_entries', 'service_deposit_events', 'service_deposit_refunds',
        'salon_commission_entries', 'idempotency_keys']) {
        expect(end.rows[table]).toEqual(expect.arrayContaining(baseline.rows[table]))
      }
      const committed = effects()
      expect(committed.delivered.filter(message => message.entityType === 'sale')).toMatchObject([
        { tenantId, id: body.id, action: 'created', branchIds: [east] },
      ])
      expect(committed.refundChecks).toBe(beforeEffects.refundChecks + 1)
      const replay = await submit(lastKey)
      expect(replay.status).toBe(200)
      expect(replay.headers.get('Idempotent-Replay')).toBe('true')
      expect(await replay.json()).toEqual(body)
      expect(await state()).toEqual(end)
      expect(effects()).toEqual(committed)
      const over = await submit(randomUUID())
      expect(over.status).toBe(400)
      expect(await over.json()).toMatchObject({ code: 'SALE_FULLY_RETURNED' })
      expect(await state()).toEqual(end)
      expect(effects()).toEqual(committed)
      expect(outbound).not.toHaveBeenCalled()
      console.info('LIVE-LASTRETURN', JSON.stringify({ tenantId, openingId: register.openingId, saleId, depositId,
        collectEventId, stagedId, sqlstate: witness.code, rollback: witness.rollback, finalLinks,
        drawer: end.drawer.expectedCash, committed, finalVoucher: (await readGlLines(tenantId)).filter(row => row.voucher_id === body.id) }))
    } finally {
      globalThis.__broadcastProcessor = previousProcessor
      broadcastChange.mockReset()
      logAndBroadcast.mockReset()
      activitySink.mockRestore()
      outbound.mockRestore()
    }
  }, 180000)
})

it('IV07-SHARE: A-P08.1 freezes 60/40 of a 10 KWD service at 20% through a plan change, two linked halves and replay', async () => {
  const { PUT: editPlan } = jest.requireActual<typeof import('@/app/api/commission-plans/[id]/route')>('@/app/api/commission-plans/[id]/route')
  const { POST: assign } = jest.requireActual<typeof import('@/app/api/commission-plans/[id]/versions/route')>('@/app/api/commission-plans/[id]/versions/route')
  const { POST: prepare } = jest.requireActual<typeof import('@/app/api/salon-statements/route')>('@/app/api/salon-statements/route')
  const { GET: detail } = jest.requireActual<typeof import('@/app/api/salon-statements/[id]/route')>('@/app/api/salon-statements/[id]/route')
  const outbound = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected outbound fetch'))
  try {
    const company = await seedDepositCompany(query as never, { country: 'KW', currency: CURRENCY, autoPost: true })
    const { tenantId, actor, staff, otherStaff, east, item, register, cash } = company
    mockAuthWithCompany.mockResolvedValue({ user: {
      id: actor, accountId: null, email: 'manager@share.test', name: 'Manager', role: 'manager',
      tenantId, tenantSlug: tenantId, tenantName: 'Share', businessType: 'salon', aiEnabled: false,
      isSuperAdmin: false, isOwner: false, mode: 'company',
    } })
    mockResolveUserIdRequired.mockResolvedValue(actor)
    const [income, receivable, fiscal, planId] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
    await query(`INSERT INTO chart_of_accounts (id, tenant_id, account_number, name, root_type, account_type, currency)
      VALUES ($1,$2,'4000','Sales','income','income_account','KWD'), ($3,$2,'1100','Receivable','asset','receivable','KWD')`,
    [income, tenantId, receivable])
    await query(`INSERT INTO fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)
      VALUES ($1,$2,'Share',current_date - 365,current_date + 365,false)`, [fiscal, tenantId])
    await query(`UPDATE accounting_settings SET default_income_account_id=$2, default_receivable_account_id=$3,
      current_fiscal_year_id=$4 WHERE tenant_id=$1`, [tenantId, income, receivable, fiscal])
    await query(`INSERT INTO salon_commission_activations (tenant_id, epoch, activated_at, writer_version, pool_zone)
      VALUES ($1,1,now(),'salon-4-5/1','Asia/Kuwait')`, [tenantId])
    await query('UPDATE items SET selling_price=10 WHERE tenant_id=$1 AND id=$2', [tenantId, item])
    const plan = (bps: number) => ({ base: { enabled: true, calc: { kind: 'PCT', bps } },
      tiers: { enabled: false }, package_sale: { enabled: false }, commissionableLines: 'services' })
    await query(`INSERT INTO commission_plans (id,tenant_id,name,plan) VALUES ($1,$2,'Service',$3::jsonb)`,
      [planId, tenantId, JSON.stringify(plan(2000))])
    const write = (path: string, body: object, method = 'POST') => new NextRequest(`http://localhost/api/${path}`, {
      method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    })
    const planPath = `commission-plans/${planId}`
    const version = async (userId: string, number: number, effectiveFrom: string, bps: number) => {
      const response = await assign(write(`${planPath}/versions`, { userId, effectiveFrom, wholePeriod: false }), ctx(planId))
      expect(response.status).toBe(201)
      const body = await response.json() as { id: string }
      expect(body).toMatchObject({ id: expect.any(String), userId, planId, version: number, plan: plan(bps) })
      return body.id
    }
    const people = [
      { userId: staff, shareBps: 6000, versionId: await version(staff, 1, '2020-01-01', 2000),
        base: '6.000', halfBase: '-3.000', gross: '1.200', half: '0.600' },
      { userId: otherStaff, shareBps: 4000, versionId: await version(otherStaff, 1, '2020-01-01', 2000),
        base: '4.000', halfBase: '-2.000', gross: '0.800', half: '0.400' },
    ]
    const warehouseId = (await query('SELECT warehouse_id FROM pos_opening_entries WHERE tenant_id=$1 AND id=$2',
      [tenantId, register.openingId])).rows[0].warehouse_id as string
    const pos = { customerId: company.customer, warehouseId, posOpeningEntryId: register.openingId, discount: 0, tax: 0 }
    const service = { itemId: item, name: 'Service', unitPrice: 10 }
    const submit = async (payload: object) => {
      const key = randomUUID()
      const send = () => createSale(saleRequest(payload, key))
      const response = await send()
      expect(response.status).toBe(200)
      expect(response.headers.has('Idempotent-Replay')).toBe(false)
      const body = await response.json() as { id: string }
      expect(body.id).toEqual(expect.any(String))
      const lines = (await query(`SELECT id, item_id, quantity, unit_price, total, original_sale_item_id FROM sale_items
        WHERE tenant_id=$1 AND sale_id=$2`, [tenantId, body.id])).rows
      expect(lines).toHaveLength(1)
      const lineId = lines[0].id as string
      expect((await query(`SELECT user_id, share_bps FROM sale_item_performers WHERE tenant_id=$1 AND sale_item_id=$2
        ORDER BY share_bps DESC`, [tenantId, lineId])).rows).toEqual([
        { user_id: staff, share_bps: 6000 }, { user_id: otherStaff, share_bps: 4000 },
      ])
      const replay = async () => {
        const snapshot = async () => {
          const state: Record<string, unknown[]> = {}
          for (const table of ['sales', 'sale_items', 'sale_item_performers', 'payments', 'refunds', 'gl_entries',
            'salon_commission_entries', 'salon_commission_periods', 'commission_payouts', 'salon_statement_lines', 'idempotency_keys']) {
            state[table] = (await query(`SELECT to_jsonb(t)::text FROM ${table} t WHERE tenant_id=$1 ORDER BY 1`, [tenantId])).rows
          }
          return state
        }
        const before = await snapshot()
        const again = await send()
        expect(again.status).toBe(200)
        expect(again.headers.get('Idempotent-Replay')).toBe('true')
        expect(await again.json()).toEqual(body)
        expect(await snapshot()).toEqual(before)
      }
      return { id: body.id, lineId, line: lines[0], replay }
    }
    const sale = await submit({ ...pos, subtotal: 10, total: 10, amountPaid: 10, paymentMethod: 'cash',
      cartItems: [{ ...service, quantity: 1, performers: people.map(({ userId, shareBps }) => ({ userId, shareBps })) }] })
    expect(sale.line).toEqual({ id: sale.lineId, item_id: item, quantity: '1.000', unit_price: '10.000',
      total: '10.000', original_sale_item_id: null })
    const ledger = async () => (await query(`SELECT id, kind, user_id, share_bps, item_id, branch_id, earning_branch_id,
      currency, event_sale_id, event_line_id, source_sale_id, source_line_id, parent_id, version_id, quantity_delta,
      session_delta, base_delta, commission_amount, pricing_snapshot, to_char(statement_month,'YYYY-MM') AS month
      FROM salon_commission_entries WHERE tenant_id=$1 ORDER BY seq, share_bps DESC`, [tenantId])).rows
    const earns = await ledger()
    const month = earns[0].month as string
    const source = { item_id: item, branch_id: east, earning_branch_id: east, currency: CURRENCY,
      source_sale_id: sale.id, source_line_id: sale.lineId, month }
    expect(earns).toEqual(people.map(person => ({ ...source, id: expect.any(String), kind: 'earn',
      user_id: person.userId, share_bps: person.shareBps, event_sale_id: sale.id, event_line_id: sale.lineId,
      parent_id: null, version_id: person.versionId, quantity_delta: '1.000', session_delta: 1,
      base_delta: person.base, commission_amount: person.gross, pricing_snapshot: expect.objectContaining({
        versionId: person.versionId, shareBps: person.shareBps, lineBaseMinor: '10000', ruleKind: 'FOLLOW_PLAN',
      }) })))
    const changed = await editPlan(write(planPath, { plan: plan(500) }, 'PUT'), ctx(planId))
    expect(changed.status).toBe(200)
    expect(await changed.json()).toMatchObject({ draft: true, versionsAffected: 0, versionCount: 2 })
    for (const person of people) {
      const next = await version(person.userId, 2, '2021-01-01', 500)
      expect((await query(`SELECT id, version, plan #>> '{base,calc,bps}' AS rate FROM commission_plan_versions
        WHERE tenant_id=$1 AND user_id=$2 AND effective_from <= current_date ORDER BY version`,
      [tenantId, person.userId])).rows).toEqual([
        { id: person.versionId, version: 1, rate: '2000' }, { id: next, version: 2, rate: '500' },
      ])
    }
    expect(await ledger()).toEqual(earns)
    const drafts = new Map<string, string>()
    const checkStatements = async (entries: typeof earns, halves: number) => {
      for (const person of people) {
        const { userId, shareBps, gross, half } = person
        const draft = await prepare(write('salon-statements', { userId, month, currency: CURRENCY }))
        expect(draft.status).toBe(halves === 0 ? 201 : 200)
        const { id } = await draft.json() as { id: string }
        if (halves === 0) drafts.set(userId, id)
        expect(id).toBe(drafts.get(userId))
        const statement = await detail(new NextRequest(`http://localhost/api/salon-statements/${id}`), ctx(id))
        expect(statement.status).toBe(200)
        const net = [gross, half, '0.000'][halves]
        const events = entries.filter(row => row.user_id === userId).map(row => expect.objectContaining({
          id: row.id, kind: row.kind, parentId: row.parent_id, commissionAmount: row.commission_amount,
          shareBps, itemId: item, sourceSaleId: sale.id, sourceLineId: sale.lineId, earningBranchId: east, eventBranchId: east,
        }))
        expect(await statement.json()).toMatchObject({ id, employee: { id: userId }, month, currency: CURRENCY,
          status: 'DRAFT', eventCount: halves + 1, totals: { gross, deductions: ['0.000', half, gross][halves], net, due: net },
          events: { total: halves + 1, items: expect.arrayContaining(events) } })
      }
    }
    await checkStatements(earns, 0)
    await sale.replay()
    const refund = { ...pos, isReturn: true, returnAgainst: sale.id, refundMethod: 'cash', refundAmount: 5,
      subtotal: -5, total: -5, cartItems: [{ ...service, originalSaleItemId: sale.lineId, quantity: '-0.5' }] }
    const documents = [sale.id]
    let previous = earns
    for (const halves of [1, 2]) {
      const returned = await submit(refund)
      expect(documents).not.toContain(returned.id)
      documents.push(returned.id)
      expect(returned.line).toEqual({ id: returned.lineId, item_id: item, quantity: '-0.500', unit_price: '10.000',
        total: '-5.000', original_sale_item_id: sale.lineId })
      const entries = await ledger()
      expect(entries).toEqual([...previous, ...people.map((person, i) => ({ ...source, id: expect.any(String),
        kind: 'return', user_id: person.userId, share_bps: person.shareBps, event_sale_id: returned.id,
        event_line_id: returned.lineId, parent_id: earns[i].id, version_id: null, pricing_snapshot: null,
        quantity_delta: '-0.500', session_delta: halves === 1 ? 0 : -1,
        base_delta: person.halfBase, commission_amount: `-${person.half}` }))])
      previous = entries
      await checkStatements(entries, halves)
      await returned.replay()
    }
    const returns = documents.slice(1).sort()
    const stored = { status: 'completed', salon_commission_owner: 'salon_v1', branch_id: east, pos_opening_entry_id: register.openingId }
    expect((await query(`SELECT id, status, salon_commission_owner, branch_id, pos_opening_entry_id, return_against, total
      FROM sales WHERE tenant_id=$1 ORDER BY is_return,id`, [tenantId])).rows).toEqual([
      { ...stored, id: sale.id, return_against: null, total: '10.000' },
      ...returns.map(id => ({ ...stored, id, return_against: sale.id, total: '5.000' })),
    ])
    expect((await query(`SELECT sale_id, method, amount FROM payments WHERE tenant_id=$1 ORDER BY amount DESC,sale_id`,
      [tenantId])).rows).toEqual([{ sale_id: sale.id, method: 'cash', amount: '10.000' },
      ...returns.map(sale_id => ({ sale_id, method: 'cash', amount: '-5.000' }))])
    expect((await query(`SELECT sale_id, original_sale_id, method, amount FROM refunds WHERE tenant_id=$1
      ORDER BY sale_id`, [tenantId])).rows).toEqual(returns.map(sale_id =>
      ({ sale_id, original_sale_id: sale.id, method: 'cash', amount: '5.000' })))
    expect((await query(`SELECT user_id, qualifying_amount, sessions::text, last_seq::text FROM salon_commission_periods
      WHERE tenant_id=$1 ORDER BY user_id`, [tenantId])).rows).toEqual([staff, otherStaff].sort().map(user_id =>
      ({ user_id, qualifying_amount: '0.000', sessions: '0', last_seq: '3' })))
    const leg = (voucher_type: string, voucher_id: string, account_id: string, debit: string, credit: string) =>
      ({ voucher_type, voucher_id, account_id, debit, credit })
    expect(await readGlLines(tenantId)).toEqual(sortGlLines([
      leg('sale', sale.id, receivable, '10.000', '0.000'), leg('sale', sale.id, income, '0.000', '10.000'),
      leg('sale', sale.id, cash, '10.000', '0.000'), leg('sale', sale.id, receivable, '0.000', '10.000'),
      ...returns.flatMap(id => [leg('refund', id, income, '5.000', '0.000'), leg('refund', id, cash, '0.000', '5.000')]),
    ]))
    expect((await readDrawerCash(tenantId, actor, register.openingId)).expectedCash).toBe('20.000')
    expect(outbound).not.toHaveBeenCalled()
  } finally {
    outbound.mockRestore()
  }
}, 180000)
