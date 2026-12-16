/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/pglite'
import { fixture, challenge, login, request, result, setupCheckedScans } from '../test-support/routes'
import type { Company } from '../test-support/fixtures'
import * as schema from '@/lib/db/schema'
import { POST as clock } from '@/app/api/attendance/clock/route'
import { POST as correct } from '@/app/api/attendance/manager-correction/route'

const scan = setupCheckedScans()

async function seed(c: Company) {
  const { pg } = fixture
  const db = drizzle(pg)
  const { tenantId, branchId, employee: userId } = c
  const branch = { tenantId, branchId }
  const [warehouse] = await db.insert(schema.warehouses).values({ ...branch, name: 'Store', code: 'S' }).returning()
  const [profile] = await db.insert(schema.posProfiles).values({ ...branch, name: 'Register' }).returning()
  const shift = { ...branch, userId, posProfileId: profile.id }
  const [opening] = await db.insert(schema.posOpeningEntries).values({
    ...shift, warehouseId: warehouse.id, entryNumber: 'OPEN-1',
  }).returning()
  await db.insert(schema.posOpeningBalances).values({
    tenantId, openingEntryId: opening.id, paymentMethod: 'cash', openingAmount: '20.000',
  })
  const [closing] = await db.insert(schema.posClosingEntries).values({
    ...shift, openingEntryId: opening.id, entryNumber: 'END-1', openingTime: new Date(),
  }).returning()
  await db.insert(schema.posClosingReconciliation).values({
    tenantId, closingEntryId: closing.id, paymentMethod: 'cash', actualAmount: '29.000', expectedAmount: '29.000',
  })
  const [sale] = await db.insert(schema.sales).values({ ...branch, invoiceNo: 'INV-1', total: '10.000' }).returning()
  await db.insert(schema.payments).values({ ...branch, saleId: sale.id, amount: '10.000', method: 'cash' })
  await db.insert(schema.refunds).values({ ...branch, saleId: sale.id, amount: '1.000', method: 'cash' })
  await db.insert(schema.commissions).values({
    tenantId, userId, saleId: sale.id, amount: '10.000', rate: '10.000', rateType: 'percentage', commissionAmount: '1.000',
  })
  const period = { tenantId, payrollMonth: 12, payrollYear: 2026 }
  const { rows } = await pg.query<{ id: string }>(
    'SELECT id FROM employee_profiles WHERE tenant_id=$1 AND user_id=$2', [tenantId, userId])
  await db.insert(schema.salarySlips).values({
    ...period, employeeProfileId: rows[0].id, userId, employeeName: 'Employee', slipNo: 'DEC',
    startDate: '2026-12-01', endDate: '2026-12-31', baseSalary: '500.000', paymentDays: '25.0',
  })
  await db.insert(schema.payrollRuns).values({ ...period, runNo: 'PAY-1' })
  // Leave is represented by employment status in this schema.
  await pg.query("UPDATE employee_profiles SET employment_status='on_leave' WHERE tenant_id=$1 AND user_id=$2",
    [tenantId, c.suspended])
}

async function snapshot() {
  const state = []
  for (const { tenantId } of [fixture.a, fixture.b]) {
    for (const table of ['pos_opening_entries', 'pos_closing_entries', 'pos_opening_balances',
      'pos_closing_reconciliation', 'sales', 'refunds', 'payments', 'gl_entries', 'commissions',
      'salon_commission_entries', 'commission_payouts', 'salary_slips', 'payroll_runs', 'employee_profiles']) {
      const { rows } = await fixture.pg.query('SELECT * FROM ' + table + ' WHERE tenant_id=$1 ORDER BY id', [tenantId])
      state.push({ tenantId, table, rows })
    }
  }
  return state
}

test('QR and manual transitions in either tenant preserve both financial and HR snapshots', async () => {
  const { a, b, pg } = fixture
  await seed(a)
  await seed(b)
  const before = await snapshot()
  for (const c of [a, b]) {
    const manual = (id?: string) => correct(request('POST', {
      employeeUserId: c.colleague, branchId: c.branchId, reason: 'Missed scan',
      ...(id ? { action: 'clock_out', expectedAttendanceId: id } : { action: 'clock_in' }),
    }, randomUUID()))
    login(c)
    const start = await result(await clock(scan(await challenge(c))))
    login(c, c.manager)
    const other = await result(await manual())
    expect(await snapshot()).toEqual(before)
    await fixture.setTime(c === a ? '2026-12-12T20:06:00Z' : '2026-12-12T20:07:00Z')
    await result(await manual(other.id))
    login(c)
    await result(await clock(scan(await challenge(c), start.id)))
    expect((await pg.query('SELECT source, count(*)::int AS n FROM attendance_window_consumptions WHERE tenant_id=$1 GROUP BY source ORDER BY source',
      [c.tenantId])).rows).toEqual([{ source: 'manual', n: 2 }, { source: 'qr', n: 2 }])
    expect(await snapshot()).toEqual(before)
  }
}, 60000)
