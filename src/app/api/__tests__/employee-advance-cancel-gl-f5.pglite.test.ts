/** @jest-environment node */
// Independent F5 acceptance tests — Phase B (specs/033-salon-phase4-e2e-closure/payroll-corrections.md §6.3).
//
// F5: POST /api/employee-advances/[id]/cancel must be fail-closed and atomic:
// every GL reversal failure rolls the tenant transaction back BEFORE the
// response, and the route maps the typed writer errors locally
// (409 GL_FISCAL_YEAR_CLOSED, 400 GL_FISCAL_YEAR_NOT_FOUND,
// 400 GL_ACCOUNT_INVALID) while SQL/untyped failures stay a generic 500
// without leaking the writer message. Legitimate empty reversals (never
// posted, no GL rows, already reversed) stay 200 cancellations (F5-6).
//
// The tests are written against the pre-Phase-B route (the try/catch swallow
// at cancel/route.ts still commits `cancelled` on reversal failure), so the
// typed-mapping tests are expected RED until Phase B lands.
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'

jest.mock('server-only', () => ({}), { virtual: true })

const poolState: { current: unknown } = { current: undefined }

jest.mock('@/lib/db/pool', () => ({
  getTenantPool: () => {
    if (!poolState.current) {
      throw new Error('Test tenant pool is not initialized')
    }
    return poolState.current
  },
}))
jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(async (session: { user: { id: string } }) => session.user.id),
}))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: async () => null }))
jest.mock('@/lib/websocket/broadcast', () => ({ broadcastChange: jest.fn(), logAndBroadcast: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

import { authWithCompany } from '@/lib/auth'
import { pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  attendanceFixture,
  signingFixture,
  type Company,
  type Fixture,
} from '@/lib/attendance/test-support/fixtures'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { POST as cancelAdvance } from '@/app/api/employee-advances/[id]/cancel/route'

jest.setTimeout(90_000)

type Role = 'owner' | 'manager' | 'hr_manager' | 'cashier'
type JsonRecord = Record<string, unknown>

function asRecord(value: unknown): JsonRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Expected JSON object')
  }
  return value as JsonRecord
}

function params(id: string) {
  return { params: Promise.resolve({ id }) }
}

function makeCancelReq(id: string, body: unknown = { cancellationReason: 'advance cancelled by audit' }): NextRequest {
  return new NextRequest(`https://example.test/api/employee-advances/${id}/cancel`, {
    method: 'POST',
    headers: new Headers({ 'content-type': 'application/json' }),
    body: JSON.stringify(body),
  })
}

async function readJson(res: Response): Promise<JsonRecord> {
  return asRecord(JSON.parse(await res.text()))
}

function expectPrivateNoStore(res: Response): void {
  const directives = (res.headers.get('cache-control') ?? '')
    .toLowerCase()
    .split(',')
    .map((part) => part.trim())
  expect(directives).toContain('private')
  expect(directives).toContain('no-store')
}

function asUser(
  c: Company,
  id: string,
  role: Role,
  options: { accountId?: string } = {},
): void {
  const session = c.session(id, options.accountId)
  const resolved = {
    ...session,
    user: {
      ...session.user,
      id,
      tenantId: c.tenantId,
      role,
      businessType: 'salon' as const,
      isOwner: role === 'owner',
      ...(options.accountId !== undefined ? { accountId: options.accountId } : {}),
    },
  } as Awaited<ReturnType<typeof authWithCompany>>
  jest.mocked(authWithCompany).mockResolvedValue(resolved)
}

function asOwner(c: Company): void {
  asUser(c, c.owner, 'owner')
}

let fx: Fixture

async function q<T>(c: Company, text: string, values: unknown[] = []): Promise<T[]> {
  return fx.pg.transaction(async (tx) => {
    await tx.query("SELECT set_config('app.tenant_id', $1, true)", [c.tenantId])
    await tx.query("SELECT set_config('app.branch_ids', '*', true)")
    return (await tx.query<T>(text, values)).rows
  })
}

async function seedAccount(
  c: Company,
  name: string,
): Promise<string> {
  const id = randomUUID()
  await q(
    c,
    `INSERT INTO chart_of_accounts (
       id, tenant_id, name, account_number, root_type, account_type,
       is_group, currency, is_active
     ) VALUES ($1, $2, $3, $4, 'asset', 'current_asset', false, 'KWD', true)`,
    [id, c.tenantId, name, `A-${id.slice(0, 8)}`],
  )
  return id
}

async function seedFiscalYear(
  c: Company,
  input: { name?: string; startDate?: string; endDate?: string; isClosed?: boolean } = {},
): Promise<{ id: string; name: string }> {
  const id = randomUUID()
  const name = input.name ?? `FY-${id.slice(0, 8)}`
  await q(
    c,
    `INSERT INTO fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)
     VALUES ($1, $2, $3, $4::date, $5::date, $6)`,
    [id, c.tenantId, name, input.startDate ?? '2026-01-01', input.endDate ?? '2026-12-31', input.isClosed ?? false],
  )
  return { id, name }
}

async function seedEmployee(c: Company): Promise<{ userId: string; profileId: string }> {
  const userId = await c.person('cashier', 'company', 'active', true)
  const rows = await q<{ id: string }>(
    c,
    `UPDATE employee_profiles
        SET employment_type = 'full_time',
            base_salary = '300.000',
            salary_frequency = 'monthly',
            salary_structure_id = NULL
      WHERE tenant_id = $1 AND user_id = $2
      RETURNING id`,
    [c.tenantId, userId],
  )
  const row = rows[0]
  if (!row) throw new Error('Expected updated employee_profiles row')
  return { userId, profileId: row.id }
}

async function seedAdvance(
  c: Company,
  emp: { userId: string; profileId: string },
  options: { balanceAmount: string; installment: string | null; status?: 'disbursed' | 'approved' | 'partially_recovered' },
): Promise<string> {
  const advanceId = randomUUID()
  await q(
    c,
    `INSERT INTO employee_advances (
       id, tenant_id, advance_no, employee_profile_id, user_id, employee_name,
       requested_amount, approved_amount, disbursed_amount, recovered_amount, balance_amount,
       recovery_method, recovery_amount_per_installment, status
     ) VALUES (
       $1, $2, $3, $4, $5, 'Salon Stylist',
       $6, $6, $6, '0.000', $6,
       'salary_deduction', $7, $8
     )`,
    [
      advanceId,
      c.tenantId,
      `ADV-${advanceId.slice(0, 8)}`,
      emp.profileId,
      emp.userId,
      options.balanceAmount,
      options.installment,
      options.status ?? 'disbursed',
    ],
  )
  return advanceId
}

/**
 * Seeds the disbursement voucher of an advance exactly as the disburse route
 * posts it: a balanced two-leg `employee_advance` voucher with the fiscal
 * year of the posting date. `debitAccountId` may point at a foreign account
 * and `fiscalYearId` at a foreign year to induce the typed writer refusals.
 */
async function seedAdvanceVoucher(
  c: Company,
  advanceId: string,
  input: {
    fiscalYearId: string | null
    postingDate: string
    amount: string
    advanceAccountId: string
    cashAccountId: string
  },
): Promise<string> {
  const voucherNumber = `ADV-${advanceId.slice(0, 8)}`
  await q(
    c,
    `INSERT INTO gl_entries (
       id, tenant_id, posting_date, account_id, debit, credit,
       voucher_type, voucher_id, voucher_number, fiscal_year_id
     ) VALUES
       ($1, $2, $3::date, $4, $5::numeric(16,3), 0, 'employee_advance', $6, $7, $8::uuid),
       ($9, $2, $3::date, $10, 0, $5::numeric(16,3), 'employee_advance', $6, $7, $8::uuid)`,
    [
      randomUUID(),
      c.tenantId,
      input.postingDate,
      input.advanceAccountId,
      input.amount,
      advanceId,
      voucherNumber,
      input.fiscalYearId,
      randomUUID(),
      input.cashAccountId,
    ],
  )
  return voucherNumber
}

async function seedReversalRows(
  c: Company,
  advanceId: string,
  voucherNumber: string,
  accounts: { advanceAccountId: string; cashAccountId: string },
): Promise<void> {
  await q(
    c,
    `INSERT INTO gl_entries (
       id, tenant_id, posting_date, account_id, debit, credit,
       voucher_type, voucher_id, voucher_number, remarks
     ) VALUES
       ($1, $2, '2026-06-15', $3, 0, '100.000', 'employee_advance', $4, $5, 'Reversal: prior'),
       ($6, $2, '2026-06-15', $7, '100.000', 0, 'employee_advance', $4, $5, 'Reversal: prior')`,
    [
      randomUUID(),
      c.tenantId,
      accounts.advanceAccountId,
      advanceId,
      `REV-${voucherNumber}`,
      randomUUID(),
      accounts.cashAccountId,
    ],
  )
}

async function advanceRow(c: Company, advanceId: string) {
  const [row] = await q<{
    status: string
    cancelled_at: string | null
    cancelled_by: string | null
    cancellation_reason: string | null
  }>(
    c,
    `SELECT status::text, cancelled_at::text, cancelled_by, cancellation_reason
       FROM employee_advances
      WHERE tenant_id = $1 AND id = $2`,
    [c.tenantId, advanceId],
  )
  if (!row) throw new Error('Expected employee advance row')
  return row
}

interface GlRow {
  id: string
  account_id: string
  debit: string
  credit: string
  voucher_number: string | null
  remarks: string | null
  fiscal_year_id: string | null
  posting_date: string
}

async function glRowsForAdvance(c: Company, advanceId: string): Promise<GlRow[]> {
  return q<GlRow>(
    c,
    `SELECT id, account_id, debit::text, credit::text, voucher_number, remarks,
            fiscal_year_id::text, posting_date::text
       FROM gl_entries
      WHERE tenant_id = $1 AND voucher_type = 'employee_advance' AND voucher_id = $2
      ORDER BY created_at, id`,
    [c.tenantId, advanceId],
  )
}

function reversalRows(rows: GlRow[]): GlRow[] {
  return rows.filter(
    (row) => row.voucher_number?.startsWith('REV-') || row.remarks?.startsWith('Reversal:'),
  )
}

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  Object.assign(process.env, signingFixture())
  fx = await attendanceFixture()
  poolState.current = pgliteAsPool(fx.pg)
}, 120_000)

afterAll(async () => {
  poolState.current = undefined
  await fx?.pg.close()
})

beforeEach(async () => {
  jest.clearAllMocks()
  await fx.setTime('2026-12-12T22:00:00.000Z')
})

describe('employee advance cancel route — fail-closed GL reversal semantics (F5-1..F5-5)', () => {
  it('F5-1: a disbursed advance whose voucher year is closed answers 409 GL_FISCAL_YEAR_CLOSED, rolls back and stays disbursed', async () => {
    const closedYear = await seedFiscalYear(fx.a, { name: 'FY-2026-CLOSED', isClosed: true })
    const advanceAccount = await seedAccount(fx.a, 'Employee Advance Receivable')
    const cashAccount = await seedAccount(fx.a, 'Cash on Hand')
    const emp = await seedEmployee(fx.a)
    const advanceId = await seedAdvance(fx.a, emp, { balanceAmount: '100.000', installment: null })
    await seedAdvanceVoucher(fx.a, advanceId, {
      fiscalYearId: closedYear.id,
      postingDate: '2026-06-15',
      amount: '100.000',
      advanceAccountId: advanceAccount,
      cashAccountId: cashAccount,
    })
    asOwner(fx.a)

    const res = await cancelAdvance(makeCancelReq(advanceId), params(advanceId))

    expect(res.status).toBe(409)
    expectPrivateNoStore(res)
    const record = await readJson(res)
    expect(record.code).toBe('GL_FISCAL_YEAR_CLOSED')
    // The body carries the writer message verbatim: message preservation is
    // load-bearing for the salon-payroll reversal regex.
    expect(record.error).toBe('Cannot post to closed fiscal year "FY-2026-CLOSED". Reopen the fiscal year first.')

    // Rollback before the response: the advance keeps its disbursed state.
    expect(await advanceRow(fx.a, advanceId)).toEqual({
      status: 'disbursed',
      cancelled_at: null,
      cancelled_by: null,
      cancellation_reason: null,
    })
    // No reversal legs were written and none of the original legs changed.
    const rows = await glRowsForAdvance(fx.a, advanceId)
    expect(rows).toHaveLength(2)
    expect(reversalRows(rows)).toHaveLength(0)

    expect(logAndBroadcast).not.toHaveBeenCalled()
    expect(logError).not.toHaveBeenCalledWith('api/employee-advances/[id]/cancel', expect.anything())
  })

  it('F5-2: after the fiscal year is reopened the retry cancels the advance with balanced REV- rows and stores the reason', async () => {
    const year = await seedFiscalYear(fx.a, { name: 'FY-2026-RETRY', isClosed: true })
    const advanceAccount = await seedAccount(fx.a, 'Employee Advance Receivable')
    const cashAccount = await seedAccount(fx.a, 'Cash on Hand')
    const emp = await seedEmployee(fx.a)
    const advanceId = await seedAdvance(fx.a, emp, { balanceAmount: '100.000', installment: null })
    const voucherNumber = await seedAdvanceVoucher(fx.a, advanceId, {
      fiscalYearId: year.id,
      postingDate: '2026-06-15',
      amount: '100.000',
      advanceAccountId: advanceAccount,
      cashAccountId: cashAccount,
    })
    asOwner(fx.a)

    const refused = await cancelAdvance(makeCancelReq(advanceId), params(advanceId))
    expect(refused.status).toBe(409)
    expect((await readJson(refused)).code).toBe('GL_FISCAL_YEAR_CLOSED')
    expect((await advanceRow(fx.a, advanceId)).status).toBe('disbursed')

    await q(fx.a, `UPDATE fiscal_years SET is_closed = false WHERE tenant_id = $1 AND id = $2`, [
      fx.a.tenantId,
      year.id,
    ])

    const retry = await cancelAdvance(
      makeCancelReq(advanceId, { cancellationReason: 'auditor reopened the year' }),
      params(advanceId),
    )
    expect(retry.status).toBe(200)
    expectPrivateNoStore(retry)
    expect((await readJson(retry)).status).toBe('cancelled')

    const advance = await advanceRow(fx.a, advanceId)
    expect(advance.status).toBe('cancelled')
    expect(advance.cancellation_reason).toBe('auditor reopened the year')
    expect(advance.cancelled_by).toBe(fx.a.owner)
    expect(advance.cancelled_at).not.toBeNull()

    const rows = await glRowsForAdvance(fx.a, advanceId)
    expect(rows).toHaveLength(4)
    const reversals = reversalRows(rows)
    expect(reversals).toHaveLength(2)
    // Every reversal leg is an exact swap of its original leg.
    for (const original of rows.filter((row) => !reversalRows([row]))) {
      const swap = reversals.find((row) => row.account_id === original.account_id)
      expect(swap).toBeDefined()
      expect(swap?.debit).toBe(original.credit)
      expect(swap?.credit).toBe(original.debit)
      expect(swap?.voucher_number).toBe(`REV-${voucherNumber}`)
    }
    // The voucher stays balanced over originals plus reversals.
    const totalDebit = rows.reduce((sum, row) => sum + Number(row.debit), 0)
    const totalCredit = rows.reduce((sum, row) => sum + Number(row.credit), 0)
    expect(totalDebit).toBeCloseTo(totalCredit, 6)

    expect(logAndBroadcast).toHaveBeenCalledWith(fx.a.tenantId, 'employee-advance', 'updated', advanceId)
  })

  it('F5-3: a voucher whose fiscal year is not one of the company answers 400 GL_FISCAL_YEAR_NOT_FOUND and rolls back', async () => {
    const foreignYear = await seedFiscalYear(fx.b, { name: 'FY-FOREIGN' })
    const advanceAccount = await seedAccount(fx.a, 'Employee Advance Receivable')
    const cashAccount = await seedAccount(fx.a, 'Cash on Hand')
    const emp = await seedEmployee(fx.a)
    const advanceId = await seedAdvance(fx.a, emp, { balanceAmount: '80.000', installment: null })
    await seedAdvanceVoucher(fx.a, advanceId, {
      fiscalYearId: foreignYear.id,
      postingDate: '2026-06-15',
      amount: '80.000',
      advanceAccountId: advanceAccount,
      cashAccountId: cashAccount,
    })
    asOwner(fx.a)

    const res = await cancelAdvance(makeCancelReq(advanceId), params(advanceId))

    expect(res.status).toBe(400)
    expectPrivateNoStore(res)
    const record = await readJson(res)
    expect(record.code).toBe('GL_FISCAL_YEAR_NOT_FOUND')
    expect(await advanceRow(fx.a, advanceId)).toMatchObject({ status: 'disbursed', cancelled_at: null })
    const rows = await glRowsForAdvance(fx.a, advanceId)
    expect(reversalRows(rows)).toHaveLength(0)
    expect(logAndBroadcast).not.toHaveBeenCalled()
    expect(logError).not.toHaveBeenCalledWith('api/employee-advances/[id]/cancel', expect.anything())
  })

  it('F5-4: a voucher pointing at an account of another company answers 400 GL_ACCOUNT_INVALID and rolls back', async () => {
    const openYear = await seedFiscalYear(fx.a, { name: 'FY-2026-OPEN' })
    const foreignAccount = await seedAccount(fx.b, 'Account of salon-b')
    const cashAccount = await seedAccount(fx.a, 'Cash on Hand')
    const emp = await seedEmployee(fx.a)
    const advanceId = await seedAdvance(fx.a, emp, { balanceAmount: '60.000', installment: null })
    await seedAdvanceVoucher(fx.a, advanceId, {
      fiscalYearId: openYear.id,
      postingDate: '2026-06-15',
      amount: '60.000',
      advanceAccountId: foreignAccount,
      cashAccountId: cashAccount,
    })
    asOwner(fx.a)

    const res = await cancelAdvance(makeCancelReq(advanceId), params(advanceId))

    expect(res.status).toBe(400)
    expectPrivateNoStore(res)
    const record = await readJson(res)
    expect(record.code).toBe('GL_ACCOUNT_INVALID')
    expect(await advanceRow(fx.a, advanceId)).toMatchObject({ status: 'disbursed', cancelled_at: null })
    const rows = await glRowsForAdvance(fx.a, advanceId)
    expect(reversalRows(rows)).toHaveLength(0)
    expect(logAndBroadcast).not.toHaveBeenCalled()
    expect(logError).not.toHaveBeenCalledWith('api/employee-advances/[id]/cancel', expect.anything())
  })

  it('F5-5: an untyped reversal failure answers the generic 500 without leakage, rolls back and logs under the route tag', async () => {
    const openYear = await seedFiscalYear(fx.a, { name: 'FY-2026-OPEN', startDate: '2026-01-01', endDate: '2026-12-31' })
    const advanceAccount = await seedAccount(fx.a, 'Employee Advance Receivable')
    const cashAccount = await seedAccount(fx.a, 'Cash on Hand')
    const emp = await seedEmployee(fx.a)
    const advanceId = await seedAdvance(fx.a, emp, { balanceAmount: '40.000', installment: null })
    // The voucher names the open year but its posting date lies outside it:
    // the writer refuses with a plain Error (untyped), as today.
    await seedAdvanceVoucher(fx.a, advanceId, {
      fiscalYearId: openYear.id,
      postingDate: '2027-03-15',
      amount: '40.000',
      advanceAccountId: advanceAccount,
      cashAccountId: cashAccount,
    })
    asOwner(fx.a)

    const res = await cancelAdvance(makeCancelReq(advanceId), params(advanceId))

    expect(res.status).toBe(500)
    // No leakage: the body is exactly the generic sentence, nothing of the
    // writer message, SQL or internal state.
    expect(await res.json()).toEqual({ error: 'Failed to cancel employee advance' })

    expect(await advanceRow(fx.a, advanceId)).toMatchObject({ status: 'disbursed', cancelled_at: null })
    const rows = await glRowsForAdvance(fx.a, advanceId)
    expect(rows).toHaveLength(2)
    expect(reversalRows(rows)).toHaveLength(0)

    expect(logError).toHaveBeenCalledWith('api/employee-advances/[id]/cancel', expect.any(Error))
    // The retired swallow tag of the defect must stay silent.
    expect(logError).not.toHaveBeenCalledWith('api/employee-advances/[id]/cancel/gl-reversal', expect.anything())
    expect(logAndBroadcast).not.toHaveBeenCalled()
  })
})

describe('employee advance cancel route — legitimate empty reversals (F5-6)', () => {
  it('F5-6a: an approved advance that was never disbursed cancels without any reversal', async () => {
    const emp = await seedEmployee(fx.a)
    const advanceId = await seedAdvance(fx.a, emp, {
      balanceAmount: '50.000',
      installment: null,
      status: 'approved',
    })
    asOwner(fx.a)

    const res = await cancelAdvance(makeCancelReq(advanceId), params(advanceId))

    expect(res.status).toBe(200)
    expect((await readJson(res)).status).toBe('cancelled')
    expect(await advanceRow(fx.a, advanceId)).toMatchObject({
      status: 'cancelled',
      cancellation_reason: 'advance cancelled by audit',
    })
    expect(await glRowsForAdvance(fx.a, advanceId)).toHaveLength(0)
    expect(logError).not.toHaveBeenCalled()
    expect(logAndBroadcast).toHaveBeenCalledWith(fx.a.tenantId, 'employee-advance', 'updated', advanceId)
  })

  it('F5-6b: a disbursed advance with no GL rows (auto-post off / no default accounts) cancels as a no-op reversal', async () => {
    const emp = await seedEmployee(fx.a)
    const advanceId = await seedAdvance(fx.a, emp, { balanceAmount: '70.000', installment: null })
    asOwner(fx.a)

    const res = await cancelAdvance(makeCancelReq(advanceId), params(advanceId))

    expect(res.status).toBe(200)
    expect((await readJson(res)).status).toBe('cancelled')
    expect(await glRowsForAdvance(fx.a, advanceId)).toHaveLength(0)
    expect(logError).not.toHaveBeenCalled()
  })

  it('F5-6c: an already-reversed voucher cancels without a second reversal', async () => {
    const advanceAccount = await seedAccount(fx.a, 'Employee Advance Receivable')
    const cashAccount = await seedAccount(fx.a, 'Cash on Hand')
    const emp = await seedEmployee(fx.a)
    const advanceId = await seedAdvance(fx.a, emp, { balanceAmount: '100.000', installment: null })
    const voucherNumber = await seedAdvanceVoucher(fx.a, advanceId, {
      fiscalYearId: null,
      postingDate: '2026-06-15',
      amount: '100.000',
      advanceAccountId: advanceAccount,
      cashAccountId: cashAccount,
    })
    await seedReversalRows(fx.a, advanceId, voucherNumber, { advanceAccountId: advanceAccount, cashAccountId: cashAccount })
    const before = await glRowsForAdvance(fx.a, advanceId)
    expect(before).toHaveLength(4)
    asOwner(fx.a)

    const res = await cancelAdvance(makeCancelReq(advanceId), params(advanceId))

    expect(res.status).toBe(200)
    expect((await readJson(res)).status).toBe('cancelled')
    const after = await glRowsForAdvance(fx.a, advanceId)
    expect(after).toHaveLength(4)
    expect(reversalRows(after)).toHaveLength(2)
    expect(logError).not.toHaveBeenCalled()
  })
})

describe('employee advance cancel route — tenant, permissions and scope (F5 refusals)', () => {
  it('refuses an actor without approveAdvances with 403 before any read', async () => {
    const emp = await seedEmployee(fx.a)
    const advanceId = await seedAdvance(fx.a, emp, { balanceAmount: '30.000', installment: null })
    const cashier = await fx.a.person('cashier', 'company', 'active', true)
    asUser(fx.a, cashier, 'cashier')

    const res = await cancelAdvance(makeCancelReq(advanceId), params(advanceId))

    expect(res.status).toBe(403)
    expect(await advanceRow(fx.a, advanceId)).toMatchObject({ status: 'disbursed', cancelled_at: null })
    expect(logAndBroadcast).not.toHaveBeenCalled()
  })

  it('refuses a branch-scoped actor with 403 (company screen required)', async () => {
    const emp = await seedEmployee(fx.a)
    const advanceId = await seedAdvance(fx.a, emp, { balanceAmount: '30.000', installment: null })
    const branchManager = await fx.a.person('manager', fx.a.branchId)
    asUser(fx.a, branchManager, 'manager')

    const res = await cancelAdvance(makeCancelReq(advanceId), params(advanceId))

    expect(res.status).toBe(403)
    expect(await advanceRow(fx.a, advanceId)).toMatchObject({ status: 'disbursed', cancelled_at: null })
    expect(logAndBroadcast).not.toHaveBeenCalled()
  })

  it('answers 404 for the advance of another tenant and leaves that tenant untouched', async () => {
    const closedYearB = await seedFiscalYear(fx.b, { name: 'FY-B-CLOSED', isClosed: true })
    const advanceAccountB = await seedAccount(fx.b, 'Employee Advance Receivable')
    const cashAccountB = await seedAccount(fx.b, 'Cash on Hand')
    const empB = await seedEmployee(fx.b)
    const advanceIdB = await seedAdvance(fx.b, empB, { balanceAmount: '90.000', installment: null })
    await seedAdvanceVoucher(fx.b, advanceIdB, {
      fiscalYearId: closedYearB.id,
      postingDate: '2026-06-15',
      amount: '90.000',
      advanceAccountId: advanceAccountB,
      cashAccountId: cashAccountB,
    })
    asOwner(fx.a)

    const res = await cancelAdvance(makeCancelReq(advanceIdB), params(advanceIdB))

    expect(res.status).toBe(404)
    expect(await readJson(res)).toEqual({ error: 'Employee advance not found' })
    // Tenant B keeps its advance and its voucher rows untouched.
    expect(await advanceRow(fx.b, advanceIdB)).toMatchObject({ status: 'disbursed', cancelled_at: null })
    expect(await glRowsForAdvance(fx.b, advanceIdB)).toHaveLength(2)
    expect(logAndBroadcast).not.toHaveBeenCalled()
  })
})
