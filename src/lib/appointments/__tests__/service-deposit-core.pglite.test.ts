/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { NextResponse } from 'next/server'
import type { TenantDb } from '@/lib/db/tenant-context'
import { applyJournaledMigration, createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
import { expectExactDepositMoney, seedDepositTenants } from '../test-support/service-deposit'
import { depositBalance, depositMinor, depositStoredAmount, requireDepositClaim } from '../deposits/balance'
import { appendDepositEvent } from '../deposits/posting'
import { lockBookingRows } from '../booking/transaction'
import { lockBranchTableBills } from '@/lib/pos/open-table-bills'
import { lockAppointmentDeposit, lockServiceDeposit, lockDepositOpening, readLockedDeposit, writeDepositReceipt } from '../deposits/transaction'

jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({}))

let db: PGlite

beforeAll(async () => {
  db = await createMigratedPglite({ until: '0180_pos_payment_attempts' })
  await db.transaction(tx => applyJournaledMigration(tx, '0182_service_deposits'))
}, 60_000)
afterAll(async () => { await db?.close() })

function inTransaction<T>(run: (tx: TenantDb) => Promise<T>, tenantId?: string, statements?: string[]) {
  return db.transaction(async session => {
    if (tenantId) {
      await session.exec('SET LOCAL ROLE app_user')
      await session.query("SELECT set_config('app.tenant_id', $1, true), set_config('app.branch_ids', '*', true)", [tenantId])
    }
    return run(drizzle({
      query: async (config: { text: string; rowMode?: 'array' }, params: unknown[]) => {
        statements?.push(config.text)
        const result = await session.query(config.text, params, config.rowMode ? { rowMode: config.rowMode } : undefined)
        return { ...result, rowCount: result.affectedRows ?? result.rows.length }
      },
    } as never) as unknown as TenantDb)
  })
}

it('rejects excess precision and conserves each source independently of payout method', async () => {
  const { eligible: a, ineligible: b } = await seedDepositTenants(db.query.bind(db))
  const { rows } = await db.query<{ id: string; currency: string }>(
    'SELECT id, currency FROM tenants WHERE id = ANY($1::uuid[])', [[a.tenantId, b.tenantId]])
  const currency = rows.find(row => row.id === a.tenantId)!.currency
  expect(depositMinor('2.001', currency)).toBe(BigInt(2001))
  expect(() => depositMinor('2.001', rows.find(row => row.id === b.tenantId)!.currency)).toThrow()
  // The money columns carry three decimals for every currency: the zeros that
  // carry no meaning are dropped, and a fraction the currency does not have is
  // refused instead of being rounded away.
  const twoDecimals = rows.find(row => row.id === b.tenantId)!.currency
  expect(depositMinor('10.000', twoDecimals)).toBe(BigInt(1000))
  expect(depositStoredAmount('10.000', twoDecimals)).toBe(BigInt(1000))
  expect(depositMinor('10.000', currency)).toBe(BigInt(10000))
  expect(() => depositMinor('10.001', twoDecimals)).toThrow()
  expect(() => depositStoredAmount('10.001', twoDecimals)).toThrow()
  expect(() => depositMinor('10.0000', twoDecimals)).toThrow()
  expect(() => depositMinor('abc', currency)).toThrow()
  expect(() => depositMinor('10.000', 'XXX')).toThrow('DEPOSIT_CURRENCY_UNSUPPORTED')
  const balance = depositBalance({
    collected: BigInt(2000), applied: BigInt(100), refunded: BigInt(100), credited: BigInt(100), refundReserved: BigInt(200),
  })
  expectExactDepositMoney(balance.free.toString(), '1500')
  expect(balance.remaining).toBe(BigInt(1700))
  expect(() => requireDepositClaim(balance, BigInt(1501))).toThrow()
  expect(() => requireDepositClaim(balance, BigInt(1500), { collected: BigInt(900), applied: BigInt(500),
    refunded: BigInt(0), credited: BigInt(0), refundReserved: BigInt(0) })).toThrow()
  expect(() => requireDepositClaim(balance, BigInt(1500))).not.toThrow()
})

it('checks replay identity, changed intent, revoked permissions and fresh deposit versions', async () => {
  const { eligible: a, ineligible: b } = await seedDepositTenants(db.query.bind(db))
  const session = { user: { tenantId: a.tenantId, id: a.actor } }
  const input = {
    session, appointmentId: a.appointment, branchId: a.east, key: randomUUID(),
    action: 'terms', purpose: 'schedule', intent: { agreedAmount: '2.000' },
  } as const
  const write = jest.fn(async () => NextResponse.json({ id: a.appointment }, { status: 201 }))
  const attempt = (override: Partial<Parameters<typeof writeDepositReceipt>[1]> = {}) =>
    inTransaction(tx => writeDepositReceipt(tx, { ...input, ...override }, write), a.tenantId)
  expect((await attempt()).status).toBe(201)
  expect((await attempt()).status).toBe(201)
  expect((await attempt({ intent: { agreedAmount: '2.001' } })).status).toBe(422)
  expect((await attempt({ appointmentId: b.appointment })).status).toBe(404)
  expect(write).toHaveBeenCalledTimes(1)
  await expect(inTransaction(tx => lockDepositOpening(tx, a.register), a.tenantId))
    .resolves.toEqual({ id: a.register.openingId })
  await expect(inTransaction(tx => lockDepositOpening(tx, { ...a.register, profileId: a.otherRegister.profileId }), a.tenantId))
    .resolves.toBeNull()
  await expect(inTransaction(tx => readLockedDeposit(tx, {
    tenantId: a.tenantId, appointmentId: a.appointment, expectedVersion: 1,
  }))).rejects.toThrow('DEPOSIT_CHANGED')
  await a.revokeActor()
  expect((await attempt()).status).toBe(404)
  expect(write).toHaveBeenCalledTimes(1)
})

it('records exact ledger legs and operational receipts, and rolls back missing or inactive required accounts', async () => {
  const { eligible: a, ineligible: b } = await seedDepositTenants(db.query.bind(db))
  const createReceipt = (company: typeof a, currency: string, method: 'wamd' | 'online') => inTransaction(async tx => {
    const depositId = randomUUID()
    const eventId = randomUUID()
    await tx.execute(sql`INSERT INTO service_deposits
      (id, tenant_id, appointment_id, customer_id, quote_lines, quoted_total, agreed_amount, currency, state, created_by)
      VALUES (${depositId}, ${company.tenantId}, ${company.appointment}, ${company.customer},
        '[]', 5, 2, ${currency}, 'awaiting', ${company.actor})`)
    const occurredAt = new Date('2026-12-20T09:00:00Z')
    const gateway = method === 'online' ? randomUUID() : null
    if (gateway) await tx.execute(sql`INSERT INTO gateway_transactions
      (id, tenant_id, owner_scope, provider, connection_id, order_ref, amount, currency, status, period_months,
       deposit_id, deposit_branch_id, deposit_expires_at, provider_transaction_id, succeeded_at)
      VALUES (${gateway}, ${company.tenantId}, 'tenant', 'tap', 'test', ${gateway}, 2, ${currency},
        'success', NULL, ${depositId}, ${company.east}, now() + interval '15 minutes', ${gateway}, now())`)
    await appendDepositEvent(tx, {
      id: eventId, tenantId: company.tenantId, depositId, branchId: company.east, actorId: company.actor,
      actorKind: 'staff', kind: 'collect', operationId: randomUUID(), sequence: 1, method,
      amount: currency === 'KWD' ? '2.000' : '2.00',
      currency, occurredAt, postingState: 'disabled', gatewayTransactionId: gateway,
      salonWamdMobileSnapshot: method === 'wamd' ? '+96512345678' : null,
      transferReference: method === 'wamd' ? 'test-proof-1' : null,
    }, {
      appointmentId: company.appointment, customerId: company.customer, collectingBranchId: company.east,
      currentBookingBranchId: company.east, initiatorId: company.actor, purpose: 'booking', status: 'held',
      beforeLiability: '0.000', afterLiability: '2.000',
    }, { date: '2026-12-20', tenderAccountId: company.bank })
    await tx.execute(sql`UPDATE service_deposits SET collected=2, collecting_branch_id=${company.east},
      state='held' WHERE id=${depositId}`)
    return eventId
  })
  await db.query('UPDATE accounting_settings SET default_advance_received_account_id = NULL WHERE tenant_id = $1', [a.tenantId])
  await expect(createReceipt(a, 'KWD', 'wamd')).rejects.toThrow('DEPOSIT_GL_ACCOUNTS_MISSING')
  await db.query('UPDATE accounting_settings SET default_advance_received_account_id = $2 WHERE tenant_id = $1', [a.tenantId, a.advance])
  await db.query('UPDATE chart_of_accounts SET is_active = false WHERE id = $1', [a.bank])
  await expect(createReceipt(a, 'KWD', 'wamd')).rejects.toThrow('is not active')
  expect((await db.query('SELECT id FROM service_deposits WHERE tenant_id = $1', [a.tenantId])).rows).toEqual([])
  await db.query('UPDATE chart_of_accounts SET is_active = true WHERE id = $1', [a.bank])
  const event = await createReceipt(a, 'KWD', 'wamd')
  const disabled = await createReceipt(b, 'SAR', 'online')
  expect((await db.query('SELECT debit, credit FROM gl_entries WHERE voucher_id = $1 ORDER BY debit', [event])).rows)
    .toEqual([{ debit: '0.000', credit: '2.000' }, { debit: '2.000', credit: '0.000' }])
  expect((await db.query('SELECT debit FROM gl_entries WHERE voucher_id = $1', [disabled])).rows).toEqual([])
  expect((await db.query('SELECT posting_state FROM service_deposit_events WHERE id = $1', [disabled])).rows)
    .toEqual([{ posting_state: 'disabled' }])
})

it('writes the audit row before the accounts of the ledger, and the accounts by identifier', async () => {
  const { eligible: a } = await seedDepositTenants(db.query.bind(db))
  const statements: string[] = []
  const depositId = randomUUID()
  await inTransaction(async tx => {
    await tx.execute(sql`INSERT INTO service_deposits (id, tenant_id, appointment_id, customer_id, quote_lines,
      quoted_total, agreed_amount, currency, state, created_by)
      VALUES (${depositId}, ${a.tenantId}, ${a.appointment}, ${a.customer}, '[]', 5, 2, 'KWD', 'awaiting', ${a.actor})`)
    await appendDepositEvent(tx, {
      id: randomUUID(), tenantId: a.tenantId, depositId, branchId: a.east, actorId: a.actor,
      actorKind: 'staff', kind: 'collect', operationId: randomUUID(), sequence: 1, method: 'cash',
      amount: '2.000', currency: 'KWD', occurredAt: new Date('2026-12-20T09:00:00Z'), postingState: 'disabled',
      posOpeningEntryId: a.register.openingId,
    }, {
      appointmentId: a.appointment, customerId: a.customer, collectingBranchId: a.east,
      currentBookingBranchId: a.east, initiatorId: a.actor, purpose: 'booking', status: 'held',
      beforeLiability: '0.000', afterLiability: '2.000',
    }, { date: '2026-12-20', tenderAccountId: a.cash })
    // The row of the deposit is the projection of its events: the event and the
    // row are written in ONE transaction, or the check of the commit refuses
    // the transaction (P4012).
    await tx.execute(sql`UPDATE service_deposits SET collected=2, collecting_branch_id=${a.east},
      state='held' WHERE id=${depositId}`)
  }, a.tenantId, statements)
  // The tracked tables take the lock of the counter of the company, and the
  // counter comes before the accounts of the ledger (docs/pospay/LOCK_ORDER.md).
  const audit = statements.findIndex(statement => /insert into "activity_logs"/i.test(statement))
  const accounts = statements.findIndex(statement => /from chart_of_accounts/i.test(statement))
  expect(audit).toBeGreaterThanOrEqual(0)
  expect(accounts).toBeGreaterThan(audit)
  expect(statements[accounts]).toMatch(/ORDER BY id/i)
})

it('acquires booking staff before the deposit key and user rows, including before deposit creation', async () => {
  const { eligible: a } = await seedDepositTenants(db.query.bind(db))
  const paths = [
    ['booking create', (tx: TenantDb) => lockBookingRows(tx, a.tenantId,
      { actorId: a.actor, requestedStaffId: a.staff, branchIds: [a.east] },
      () => lockServiceDeposit(tx, a.tenantId, randomUUID()))],
    ['booking change / cancellation / transfer / collection / no-show', (tx: TenantDb) => lockBookingRows(tx, a.tenantId,
      { actorId: a.actor, appointment: { id: a.appointment, staffUserId: a.staff }, branchIds: [] },
      () => lockServiceDeposit(tx, a.tenantId, a.appointment))],
    ['checkout / refund / link / exceptions / capture / work / no-show disposition', (tx: TenantDb) =>
      lockAppointmentDeposit(tx, a.tenantId, a.appointment)],
  ] as const
  for (const [path, lock] of paths) {
    const statements: string[] = []
    await inTransaction(async tx => { await lock(tx) }, a.tenantId, statements)
    const advisory = statements.filter(statement => /pg_advisory_xact_lock/i.test(statement))
    expect({ path, advisory }).toEqual({ path, advisory: [
      expect.stringMatching(/pg_advisory_xact_lock\(hashtextextended/i),
      expect.stringMatching(/pg_advisory_xact_lock\(\$1, \$2\)/i),
    ] })
    const users = statements.findIndex(statement => /for no key update/i.test(statement))
    if (users !== -1) expect(statements.indexOf(advisory[1])).toBeLessThan(users)
  }
  const noShowStatements: string[] = []
  await inTransaction(async tx => {
    await lockBranchTableBills(tx, a.tenantId, a.east)
    await lockBookingRows(tx, a.tenantId, { actorId: a.actor,
      appointment: { id: a.appointment, staffUserId: a.staff }, branchIds: [] },
    () => lockServiceDeposit(tx, a.tenantId, a.appointment))
  }, a.tenantId, noShowStatements)
  expect(noShowStatements.filter(statement => /pg_advisory_xact_lock/i.test(statement))).toEqual([
    expect.stringContaining('pos_open_table_bills'), expect.stringMatching(/hashtextextended/i),
    expect.stringContaining('service-deposit'),
  ])
})
