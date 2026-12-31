/** @jest-environment node */
// Independent F5 writer tests — Phase B (specs/033-salon-phase4-e2e-closure/payroll-corrections.md §6.3 F5-10).
//
// Both ledger writers must refuse a closed fiscal year with the TYPED
// GLFiscalYearClosedError (code GL_FISCAL_YEAR_CLOSED) while PRESERVING the
// current message texts verbatim: the salon payroll reversal pre-classifies
// failures by the regex /\bclosed\b|\boutside the fiscal year\b/i on the
// message (salon-payroll.ts reversal guard), so the text is load-bearing.
// Nothing may be written when the refusal fires; an open year must keep
// posting exactly as before.
import { randomUUID } from 'node:crypto'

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
// gl.ts broadcasts on every successful ledger write and affected-account
// update. Stub the boundary like the route suite does: an unstubbed
// logAndBroadcast fires real HTTP after the suite has finished and makes
// Jest exit nonzero even when every assertion passed.
jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

import { withTenant } from '@/lib/db/tenant-context'
import {
  createExactGLEntries,
  createGLEntries,
  GLFiscalYearClosedError,
} from '@/lib/accounting/gl'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  attendanceFixture,
  signingFixture,
  type Company,
  type Fixture,
} from '@/lib/attendance/test-support/fixtures'

jest.setTimeout(90_000)

// The pre-classification regex of the salon payroll reversal
// (src/lib/accounting/salon-payroll.ts, reversal guard) — message texts of
// both writers must keep matching it.
const SALON_REVERSAL_CLOSED_REGEX = /\bclosed\b|\boutside the fiscal year\b/i

let fx: Fixture

async function q<T>(c: Company, text: string, values: unknown[] = []): Promise<T[]> {
  return fx.pg.transaction(async (tx) => {
    await tx.query("SELECT set_config('app.tenant_id', $1, true)", [c.tenantId])
    await tx.query("SELECT set_config('app.branch_ids', '*', true)")
    return (await tx.query<T>(text, values)).rows
  })
}

async function seedAccount(c: Company, name: string): Promise<string> {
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
  input: { name: string; isClosed: boolean },
): Promise<string> {
  const id = randomUUID()
  await q(
    c,
    `INSERT INTO fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)
     VALUES ($1, $2, $3, '2026-01-01'::date, '2026-12-31'::date, $4)`,
    [id, c.tenantId, input.name, input.isClosed],
  )
  return id
}

async function glCount(c: Company, voucherId: string): Promise<number> {
  const rows = await q<{ n: string }>(
    c,
    `SELECT count(*)::text AS n FROM gl_entries
      WHERE tenant_id = $1 AND voucher_type = 'employee_advance' AND voucher_id = $2`,
    [c.tenantId, voucherId],
  )
  return Number(rows[0]?.n ?? '0')
}

function ownerSession(c: Company) {
  return { user: { id: c.owner, tenantId: c.tenantId } }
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

beforeEach(() => {
  jest.clearAllMocks()
})

describe('GL writers refuse a closed fiscal year with the typed error (F5-10)', () => {
  it('createGLEntries throws GLFiscalYearClosedError with the verbatim message and writes nothing', async () => {
    const closedYear = await seedFiscalYear(fx.a, { name: 'FY-2026-SHUT', isClosed: true })
    const advanceAccount = await seedAccount(fx.a, 'Employee Advance Receivable')
    const cashAccount = await seedAccount(fx.a, 'Cash on Hand')
    const voucherId = randomUUID()

    const error = await withTenant(ownerSession(fx.a), (tx) =>
      createGLEntries(tx, {
        tenantId: fx.a.tenantId,
        postingDate: '2026-06-15',
        voucherType: 'employee_advance',
        voucherId,
        voucherNumber: 'ADV-WRITER-1',
        fiscalYearId: closedYear,
        entries: [
          { accountId: advanceAccount, debit: '10.000' },
          { accountId: cashAccount, credit: '10.000' },
        ],
      }),
    ).then(
      () => {
        throw new Error('Expected createGLEntries to refuse the closed fiscal year')
      },
      (caught: unknown) => caught,
    )

    expect(error).toBeInstanceOf(GLFiscalYearClosedError)
    const typed = error as GLFiscalYearClosedError
    expect(typed.name).toBe('GLFiscalYearClosedError')
    expect(typed.code).toBe('GL_FISCAL_YEAR_CLOSED')
    expect(typed.message).toBe('Cannot post to closed fiscal year "FY-2026-SHUT". Reopen the fiscal year first.')
    // Message preservation is load-bearing for the salon reversal regex.
    expect(SALON_REVERSAL_CLOSED_REGEX.test(typed.message)).toBe(true)

    // The refusal fired before any row was written.
    expect(await glCount(fx.a, voucherId)).toBe(0)
    // Silent upon refusal: nothing was written, so nothing is broadcast.
    expect(logAndBroadcast).not.toHaveBeenCalled()
  })

  it('createExactGLEntries throws GLFiscalYearClosedError with the verbatim message and writes nothing', async () => {
    const closedYear = await seedFiscalYear(fx.a, { name: 'FY-2026-SEALED', isClosed: true })
    const advanceAccount = await seedAccount(fx.a, 'Employee Advance Receivable')
    const cashAccount = await seedAccount(fx.a, 'Cash on Hand')
    const voucherId = randomUUID()

    const error = await withTenant(ownerSession(fx.a), (tx) =>
      createExactGLEntries(tx, {
        tenantId: fx.a.tenantId,
        postingDate: '2026-06-15',
        voucherType: 'employee_advance',
        voucherId,
        voucherNumber: 'REV-ADV-WRITER-2',
        fiscalYearId: closedYear,
        entries: [
          { accountId: advanceAccount, debit: '5.000', credit: '0.000' },
          { accountId: cashAccount, debit: '0.000', credit: '5.000' },
        ],
      }),
    ).then(
      () => {
        throw new Error('Expected createExactGLEntries to refuse the closed fiscal year')
      },
      (caught: unknown) => caught,
    )

    expect(error).toBeInstanceOf(GLFiscalYearClosedError)
    const typed = error as GLFiscalYearClosedError
    expect(typed.name).toBe('GLFiscalYearClosedError')
    expect(typed.code).toBe('GL_FISCAL_YEAR_CLOSED')
    expect(typed.message).toBe('The fiscal year FY-2026-SEALED is closed')
    expect(SALON_REVERSAL_CLOSED_REGEX.test(typed.message)).toBe(true)

    expect(await glCount(fx.a, voucherId)).toBe(0)
    // Silent upon refusal: the exact writer writes nothing and broadcasts
    // nothing on a refusal (it never broadcasts, unlike createGLEntries).
    expect(logAndBroadcast).not.toHaveBeenCalled()
  })
})

describe('GL writers keep posting to an open fiscal year (F5-10 regression guard)', () => {
  it('createGLEntries posts a balanced voucher to an open year', async () => {
    const openYear = await seedFiscalYear(fx.a, { name: 'FY-2026-WIDE-OPEN', isClosed: false })
    const advanceAccount = await seedAccount(fx.a, 'Employee Advance Receivable')
    const cashAccount = await seedAccount(fx.a, 'Cash on Hand')
    const voucherId = randomUUID()

    const ids = await withTenant(ownerSession(fx.a), (tx) =>
      createGLEntries(tx, {
        tenantId: fx.a.tenantId,
        postingDate: '2026-06-15',
        voucherType: 'employee_advance',
        voucherId,
        voucherNumber: 'ADV-WRITER-3',
        fiscalYearId: openYear,
        entries: [
          { accountId: advanceAccount, debit: '10.000' },
          { accountId: cashAccount, credit: '10.000' },
        ],
      }),
    )
    expect(ids).toHaveLength(2)
    expect(await glCount(fx.a, voucherId)).toBe(2)

    const [advanceRow] = await q<{ balance: string }>(
      fx.a,
      `SELECT balance::text FROM chart_of_accounts WHERE tenant_id = $1 AND id = $2`,
      [fx.a.tenantId, advanceAccount],
    )
    expect(advanceRow?.balance).toBe('10.000')

    // The ordinary open-year write broadcasts the ledger event and both
    // affected accounts (through the stub).
    expect(logAndBroadcast).toHaveBeenCalledWith(fx.a.tenantId, 'gl-entry', 'created', voucherId)
    expect(logAndBroadcast).toHaveBeenCalledWith(fx.a.tenantId, 'account', 'updated', advanceAccount)
    expect(logAndBroadcast).toHaveBeenCalledWith(fx.a.tenantId, 'account', 'updated', cashAccount)
  })

  it('createExactGLEntries posts a balanced voucher to an open year', async () => {
    const openYear = await seedFiscalYear(fx.a, { name: 'FY-2026-UNLOCKED', isClosed: false })
    const advanceAccount = await seedAccount(fx.a, 'Employee Advance Receivable')
    const cashAccount = await seedAccount(fx.a, 'Cash on Hand')
    const voucherId = randomUUID()

    const ids = await withTenant(ownerSession(fx.a), (tx) =>
      createExactGLEntries(tx, {
        tenantId: fx.a.tenantId,
        postingDate: '2026-06-15',
        voucherType: 'employee_advance',
        voucherId,
        voucherNumber: 'ADV-WRITER-4',
        fiscalYearId: openYear,
        entries: [
          { accountId: advanceAccount, debit: '5.000', credit: '0.000' },
          { accountId: cashAccount, debit: '0.000', credit: '5.000' },
        ],
      }),
    )
    expect(ids).toHaveLength(2)
    expect(await glCount(fx.a, voucherId)).toBe(2)
  })
})
