/** @jest-environment node */
// src/lib/db/__tests__/salon-payroll.pglite.test.ts
import {randomUUID} from 'node:crypto'
import bcrypt from 'bcryptjs'
import {NextRequest} from 'next/server'
import {attendanceFixture, type Fixture} from '@/lib/attendance/test-support/fixtures'
import {seedSupportEmployees} from '@/lib/payroll/test-support/fixtures'
import {cascadeDeleteTenant} from '@/lib/billing/delete-tenant'
import {DELETE} from '@/app/api/account/companies/route'

let mockFixture: Fixture
jest.setTimeout(120000)

jest.mock('@/lib/auth', () => ({authWithCompany: jest.fn()}))
jest.mock('@/lib/auth/account-auth', () => ({
  accountAuth: async () => ({user: {accountId: mockFixture.a.member.accountId}}),
}))
jest.mock('@/lib/files/storage', () => ({
  collectTenantFileKeys: async () => [],
  deleteTenantFileKeys: async () => 0,
}))
jest.mock('@/lib/ai/error-logger', () => ({logError: jest.fn()}))
jest.mock('@/lib/websocket/broadcast', () => ({broadcastAccountChange: jest.fn()}))
jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => ({
    ...mockFixture.pool,
    query: async (q: string, values?: unknown[]) => (await mockFixture.pool.connect()).query(q, values),
  }),
  getTenantPool: () => mockFixture.pool,
}))
jest.mock('pg', () => ({
  ...jest.requireActual<typeof import('pg')>('pg'),
  Pool: jest.fn(() => ({
    on: jest.fn(),
    end: jest.fn(async () => {}),
    async query(q: string, values?: unknown[]) {
      const res = await mockFixture.pg.query(q, values)
      return {...res, rowCount: /^\s*select/i.test(q) ? res.rows.length : res.affectedRows}
    },
    connect: async () => ({
      release() {},
      async query(q: string, values?: unknown[]) {
        const res = await mockFixture.pg.query(q, values)
        return {...res, rowCount: /^\s*select/i.test(q) ? res.rows.length : res.affectedRows}
      },
    }),
  })),
}))

type Company = Fixture['a']
type SupportEmps = Awaited<ReturnType<typeof seedSupportEmployees>>
type Emp = SupportEmps['a']
type Tx = Parameters<Parameters<Fixture['pg']['transaction']>[0]>[0]

interface ColRow {
  column_name: string
  data_type: string
  is_nullable: string
  numeric_precision: number | null
  numeric_scale: number | null
}
interface FkRow { dst: string; valid: boolean; cols: string[]; ref_cols: string[] }
interface IdxRow { pred: string | null; cols: string[] }
interface CheckRow { valid: boolean; def: string; cols: string[] }
interface RlsRow { relrowsecurity: boolean; relforcerowsecurity: boolean }
interface PolicyRow { policyname: string; roles: string[] }
interface SlipRow { id: string; status: string; employee_name: string; evidence: Record<string, unknown> }
interface AllocKey { tenant_id: string; slip_id: string; payout_id: string; user_id: string }
interface AllocRow extends AllocKey {
  currency: string
  approved_due: string
  payable: string
  difference: string
  released_at: Date | null
}
interface GuardRow { slip_id: string; rem_rec: number; rem_alloc: number }

const strip = (name: string) => name.replace(/^public\./, '')
const hasPairs = (fk: FkRow, want: string[]) =>
  fk.valid && want.every(p => fk.cols.map((c, i) => `${c}:${fk.ref_cols[i]}`).includes(p))
const sameCols = (a: string[], b: string[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort())
const monthBounds = (month: number) => {
  const mm = String(month).padStart(2, '0')
  const last = String(new Date(Date.UTC(2026, month, 0)).getUTCDate()).padStart(2, '0')
  return {start: `2026-${mm}-01`, end: `2026-${mm}-${last}`}
}
const makeEvidence = (label: string, month: number) => {
  const {start, end} = monthBounds(month)
  return {
    version: 1,
    company: label,
    employee: label,
    currency: 'KWD',
    startDate: start,
    endDate: end,
    sourceDigest: `sha256-${randomUUID()}`,
    policyVersion: '4.12-v1',
    baseSalary: '80.000',
    commissionAmount: '20.000',
    advanceDeduction: '10.000',
    netPay: '90.000',
    lines: [],
    exclusions: [],
    advances: [],
  }
}

const colMap = async (table: string) =>
  new Map(
    (
      await mockFixture.pg.query<ColRow>(
        `select column_name, data_type, is_nullable, numeric_precision, numeric_scale from information_schema.columns where table_schema = 'public' and table_name = $1`,
        [table],
      )
    ).rows.map(c => [c.column_name, c]),
  )

const foreignKeys = async (table: string) =>
  (
    await mockFixture.pg.query<FkRow>(
      `select c.confrelid::regclass::text as dst, c.convalidated as valid, array(select a.attname::text from unnest(c.conkey) with ordinality k(n, o) join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.n order by k.o) as cols, array(select a.attname::text from unnest(c.confkey) with ordinality k(n, o) join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.n order by k.o) as ref_cols from pg_constraint c where c.contype = 'f' and c.conrelid = to_regclass($1)`,
      [`public.${table}`],
    )
  ).rows

const uniqueIndexes = async (table: string) =>
  (
    await mockFixture.pg.query<IdxRow>(
      `select pg_get_expr(i.indpred, i.indrelid) as pred, array(select a.attname::text from unnest(i.indkey::int2[]) with ordinality k(n, o) join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.n where k.o <= i.indnkeyatts order by k.o) as cols from pg_index i where i.indrelid = to_regclass($1) and i.indisunique and i.indisvalid`,
      [`public.${table}`],
    )
  ).rows

const checks = async (table: string) =>
  (
    await mockFixture.pg.query<CheckRow>(
      `select c.convalidated as valid, pg_get_constraintdef(c.oid) as def, array(select a.attname::text from unnest(c.conkey) k(n) join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.n) as cols from pg_constraint c where c.contype = 'c' and c.conrelid = to_regclass($1)`,
      [`public.${table}`],
    )
  ).rows

const asTenant = <T>(f: Fixture, tenantId: string, fn: (tx: Tx) => Promise<T>) =>
  f.pg.transaction(async tx => {
    await tx.query(`select set_config('app.tenant_id', $1, true)`, [tenantId])
    return fn(tx)
  })

const asAppUser = <T>(f: Fixture, tenantId: string, fn: (tx: Tx) => Promise<T>) =>
  f.pg.transaction(async tx => {
    await tx.query('set local role app_user', [])
    await tx.query(`select set_config('app.tenant_id', $1, true)`, [tenantId])
    return fn(tx)
  })

const expectBlockedOrZero = async (f: Fixture, tenantId: string, sql: string, params: unknown[]) => {
  try {
    const res = await asAppUser(f, tenantId, tx => tx.query(sql, params))
    expect(res.affectedRows ?? 0).toBe(0)
  } catch (err) {
    expect(err).toMatchObject({code: '42501'})
  }
}

const withFreshFixture = async <T>(fn: (f: Fixture, emps: SupportEmps) => Promise<T>): Promise<T> => {
  const prev = mockFixture
  const f = await attendanceFixture()
  mockFixture = f
  try {
    const emps = await seedSupportEmployees(f)
    return await fn(f, emps)
  } finally {
    mockFixture = prev
    await f.pg.close()
  }
}

const insertRun = (tenantId: string, month: number, extra = '', vals: unknown[] = []) =>
  mockFixture.pg.transaction(async tx => {
    await tx.query(`select set_config('app.tenant_id', $1, true)`, [tenantId])
    const cols = extra ? `, ${extra}` : ''
    const ph = vals.length ? `, ${vals.map((_, i) => `$${i + 4}`).join(', ')}` : ''
    return tx.query<{id: string}>(
      `insert into payroll_runs (tenant_id, run_no, payroll_year, payroll_month, status${cols}) values ($1, $2, 2026, $3, 'draft'${ph}) returning id`,
      [tenantId, `SP-${randomUUID().slice(0, 8)}`, month, ...vals],
    )
  })

const insertSlipTx = (
  tx: Tx,
  tenantId: string,
  emp: Emp,
  label: string,
  month: number,
  evidence?: Record<string, unknown>,
) => {
  const {start, end} = monthBounds(month)
  const extraCol = evidence ? ', evidence' : ''
  const extraPh = evidence ? ', $20' : ''
  const vals: unknown[] = [
    tenantId,
    `SS-${randomUUID().slice(0, 8)}`,
    emp.profileId,
    emp.userId,
    label,
    month,
    2026,
    start,
    end,
    '30.0',
    '30.0',
    '80.000',
    '100.000',
    '10.000',
    '0.000',
    '90.000',
    '20.000',
    '10.000',
    'draft',
  ]
  if (evidence) vals.push(JSON.stringify(evidence))
  return tx.query<{id: string}>(
    `insert into salary_slips (tenant_id, slip_no, employee_profile_id, user_id, employee_name, payroll_month, payroll_year, start_date, end_date, total_working_days, payment_days, base_salary, gross_pay, total_deductions, total_employer_contributions, net_pay, commission_amount, advance_deduction, status${extraCol}) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19${extraPh}) returning id`,
    vals,
  )
}

const insertSlip = async (
  f: Fixture,
  company: Company,
  emp: Emp,
  label: string,
  month: number,
  evidence?: Record<string, unknown>,
) => (await asTenant(f, company.tenantId, tx => insertSlipTx(tx, company.tenantId, emp, label, month, evidence))).rows[0].id

const insertApprovedPayout = (f: Fixture, company: Company, emp: Emp, month: number) =>
  asTenant(f, company.tenantId, async tx => {
    const {start, end} = monthBounds(month)
    const id = (
      await tx.query<{id: string}>(
        `insert into commission_payouts (tenant_id, user_id, payout_no, status, origin, employee_name, period_start, period_end, edition, currency, total_amount, commissions_count, created_by) values ($1, $2, $3, 'draft', 'salon', 'Fixture employee', $4, $5, 1, 'KWD', '20.000', 1, $6) returning id`,
        [company.tenantId, emp.userId, `CP-${randomUUID().slice(0, 8)}`, start, end, company.owner],
      )
    ).rows[0].id
    await tx.query(
      `update commission_payouts set status = 'approved', approved_at = now(), approved_by = $1, disposition = 'payable' where tenant_id = $2 and id = $3`,
      [company.owner, company.tenantId, id],
    )
    return id
  })

const insertAllocationTx = (
  tx: Tx,
  params: {tenantId: string; slipId: string; payoutId: string; userId: string; createdBy: string},
) =>
  tx.query<AllocKey>(
    `insert into salon_payroll_allocations (tenant_id, slip_id, payout_id, user_id, currency, approved_due, payable, difference, created_by) values ($1, $2, $3, $4, 'KWD', '20.000', '20.000', '0.000', $5) returning tenant_id, slip_id, payout_id, user_id`,
    [params.tenantId, params.slipId, params.payoutId, params.userId, params.createdBy],
  )

const insertAllocation = async (
  f: Fixture,
  params: {tenantId: string; slipId: string; payoutId: string; userId: string; createdBy: string},
) => (await asTenant(f, params.tenantId, tx => insertAllocationTx(tx, params))).rows[0]

const insertAdvance = async (f: Fixture, company: Company, emp: Emp, label: string) =>
  (
    await asTenant(f, company.tenantId, tx =>
      tx.query<{id: string}>(
        `insert into employee_advances (tenant_id, advance_no, employee_profile_id, user_id, employee_name, requested_amount) values ($1, $2, $3, $4, $5, '50.000') returning id`,
        [company.tenantId, `ADV-${randomUUID().slice(0, 8)}`, emp.profileId, emp.userId, label],
      ),
    )
  ).rows[0].id

const insertRecovery = (f: Fixture, tenantId: string, advanceId: string, slipId: string) =>
  asTenant(f, tenantId, tx =>
    tx.query(
      `insert into advance_recovery_records (tenant_id, advance_id, salary_slip_id, amount, balance_after) values ($1, $2, $3, '10.000', '40.000')`,
      [tenantId, advanceId, slipId],
    ),
  )

const countById = async (f: Fixture, table: 'tenants' | 'salary_slips' | 'commission_payouts' | 'employee_advances', id: string) =>
  Number((await f.pg.query<{c: string}>(`select count(*)::text as c from ${table} where id = $1`, [id])).rows[0]?.c ?? '0')

const countRecovery = async (f: Fixture, tenantId: string, advanceId: string, slipId: string) =>
  Number(
    (
      await f.pg.query<{c: string}>(
        `select count(*)::text as c from advance_recovery_records where tenant_id = $1 and advance_id = $2 and salary_slip_id = $3`,
        [tenantId, advanceId, slipId],
      )
    ).rows[0]?.c ?? '0',
  )

const countAlloc = async (f: Fixture, tenantId: string, slipId: string, payoutId: string) =>
  Number(
    (
      await f.pg.query<{c: string}>(
        `select count(*)::text as c from salon_payroll_allocations where tenant_id = $1 and slip_id = $2 and payout_id = $3`,
        [tenantId, slipId, payoutId],
      )
    ).rows[0]?.c ?? '0',
  )

const installSlipDeleteGuard = async (f: Fixture) => {
  await f.pg.query('create schema _t004_guard', [])
  await f.pg.exec(`create sequence if not exists _t004_guard.recoveries_hit;
create sequence if not exists _t004_guard.allocations_hit;`)
  await f.pg.query(
    'create table _t004_guard.log (slip_id uuid not null, rem_rec int not null, rem_alloc int not null)',
    [],
  )
  await f.pg.query(
    `create function _t004_guard.before_slip_delete() returns trigger language plpgsql as $$
     declare
       v_rec int := 0;
       v_alloc int := 0;
     begin
       select count(*)::int into v_rec from public.advance_recovery_records where salary_slip_id = OLD.id;
       if to_regclass('public.salon_payroll_allocations') is not null then
         execute 'select count(*)::int from public.salon_payroll_allocations where slip_id = $1' into v_alloc using OLD.id;
       end if;
       insert into _t004_guard.log (slip_id, rem_rec, rem_alloc) values (OLD.id, v_rec, v_alloc);
       if v_rec > 0 then
         perform nextval('_t004_guard.recoveries_hit');
       end if;
       if v_alloc > 0 then
         perform nextval('_t004_guard.allocations_hit');
       end if;
       if v_rec > 0 or v_alloc > 0 then
         raise exception 'salary_slip % deleted before children (recoveries=%, allocations=%)', OLD.id, v_rec, v_alloc;
       end if;
       return OLD;
     end;
     $$`,
    [],
  )
  await f.pg.query(
    `create trigger t004_before_slip_delete before delete on public.salary_slips for each row execute function _t004_guard.before_slip_delete()`,
    [],
  )
  await f.pg.query('ALTER TABLE public.salary_slips ENABLE ALWAYS TRIGGER t004_before_slip_delete', [])
}

const seedCleanupGraph = async (f: Fixture, emps: SupportEmps) => {
  await installSlipDeleteGuard(f)
  const slipA = await insertSlip(f, f.a, emps.a, 'Emp A', 11)
  const slipB = await insertSlip(f, f.b, emps.b, 'Emp B', 11)
  const payoutA = await insertApprovedPayout(f, f.a, emps.a, 11)
  const payoutB = await insertApprovedPayout(f, f.b, emps.b, 11)
  const advA = await insertAdvance(f, f.a, emps.a, 'Emp A')
  const advB = await insertAdvance(f, f.b, emps.b, 'Emp B')
  await insertRecovery(f, f.a.tenantId, advA, slipA)
  await insertRecovery(f, f.b.tenantId, advB, slipB)
  const hasAlloc =
    (await f.pg.query<{oid: string | null}>(`select to_regclass('public.salon_payroll_allocations') as oid`, [])).rows[0]
      ?.oid !== null
  if (hasAlloc) {
    await insertAllocation(f, {tenantId: f.a.tenantId, slipId: slipA, payoutId: payoutA, userId: emps.a.userId, createdBy: f.a.owner})
    await insertAllocation(f, {tenantId: f.b.tenantId, slipId: slipB, payoutId: payoutB, userId: emps.b.userId, createdBy: f.b.owner})
  }
  return {slipA, slipB, payoutA, payoutB, advA, advB, hasAlloc}
}

const assertCleanupOutcome = async (f: Fixture, s: Awaited<ReturnType<typeof seedCleanupGraph>>) => {
  expect(await countById(f, 'tenants', f.a.tenantId)).toBe(0)
  expect(await countById(f, 'salary_slips', s.slipA)).toBe(0)
  expect(await countById(f, 'commission_payouts', s.payoutA)).toBe(0)
  expect(await countById(f, 'employee_advances', s.advA)).toBe(0)
  expect(await countRecovery(f, f.a.tenantId, s.advA, s.slipA)).toBe(0)
  expect(await countById(f, 'tenants', f.b.tenantId)).toBe(1)
  expect(await countById(f, 'salary_slips', s.slipB)).toBe(1)
  expect(await countById(f, 'commission_payouts', s.payoutB)).toBe(1)
  expect(await countById(f, 'employee_advances', s.advB)).toBe(1)
  expect(await countRecovery(f, f.b.tenantId, s.advB, s.slipB)).toBe(1)
  const recB = (
    await f.pg.query<{amount: string; balance_after: string}>(
      `select amount, balance_after from advance_recovery_records where tenant_id = $1 and advance_id = $2 and salary_slip_id = $3`,
      [f.b.tenantId, s.advB, s.slipB],
    )
  ).rows[0]
  expect(recB).toEqual({amount: '10.000', balance_after: '40.000'})
  if (s.hasAlloc) {
    expect(await countAlloc(f, f.a.tenantId, s.slipA, s.payoutA)).toBe(0)
    expect(await countAlloc(f, f.b.tenantId, s.slipB, s.payoutB)).toBe(1)
    const allocB = (
      await f.pg.query<{approved_due: string; payable: string; difference: string; released_at: Date | null}>(
        `select approved_due, payable, difference, released_at from salon_payroll_allocations where tenant_id = $1 and slip_id = $2 and payout_id = $3`,
        [f.b.tenantId, s.slipB, s.payoutB],
      )
    ).rows[0]
    expect(allocB).toEqual({approved_due: '20.000', payable: '20.000', difference: '0.000', released_at: null})
  }
  const guardRows = (await f.pg.query<GuardRow>('select slip_id, rem_rec, rem_alloc from _t004_guard.log', [])).rows
  expect(guardRows).toEqual([{slip_id: s.slipA, rem_rec: 0, rem_alloc: 0}])
  expect(s.hasAlloc).toBe(true)
}

describe('salon payroll database schema', () => {
  let supportEmps: SupportEmps

  beforeAll(async () => {
    mockFixture = await attendanceFixture()
    supportEmps = await seedSupportEmployees(mockFixture)
  })

  afterAll(async () => {
    if (mockFixture) await mockFixture.pg.close()
  })

  it('defines required columns with expected nullability and types', async () => {
    const runs = await colMap('payroll_runs')
    expect(runs.get('branch_id')?.is_nullable).toBe('YES')
    expect(['smallint', 'integer', 'bigint']).toContain(runs.get('review_version')?.data_type)
    expect(['json', 'jsonb']).toContain(runs.get('posting')?.data_type)
    const slips = await colMap('salary_slips')
    expect(slips.get('evidence')?.is_nullable).toBe('YES')
    expect(['json', 'jsonb']).toContain(slips.get('evidence')?.data_type)
    const allocs = await colMap('salon_payroll_allocations')
    for (const col of ['tenant_id', 'slip_id', 'payout_id', 'user_id', 'currency', 'approved_due', 'payable', 'difference', 'created_by']) {
      expect(allocs.get(col)?.is_nullable).toBe('NO')
    }
    for (const col of ['approved_due', 'payable', 'difference']) {
      expect(allocs.get(col)?.data_type).toBe('numeric')
      expect(Number(allocs.get(col)?.numeric_precision)).toBe(14)
      expect(Number(allocs.get(col)?.numeric_scale)).toBe(3)
    }
    expect(allocs.get('released_at')?.is_nullable).toBe('YES')
    const basis = (await colMap('salon_commission_periods')).get('salary_basis')
    expect(basis?.is_nullable).toBe('YES')
    expect(basis?.data_type).toBe('numeric')
    expect(Number(basis?.numeric_precision)).toBe(14)
    expect(Number(basis?.numeric_scale)).toBe(3)
    const rev = (await colMap('advance_recovery_records')).get('reversed_at')
    expect(rev?.is_nullable).toBe('YES')
    expect(rev?.data_type).toMatch(/^timestamp/)
  })

  it('enforces tenant-qualified and same-user foreign keys', async () => {
    const runFks = await foreignKeys('payroll_runs')
    expect(runFks.some(fk => strip(fk.dst) === 'branches' && hasPairs(fk, ['branch_id:id', 'tenant_id:tenant_id']))).toBe(true)
    const allocFks = await foreignKeys('salon_payroll_allocations')
    expect(
      allocFks.some(
        fk => strip(fk.dst) === 'salary_slips' && hasPairs(fk, ['tenant_id:tenant_id', 'slip_id:id', 'user_id:user_id']),
      ),
    ).toBe(true)
    expect(
      allocFks.some(
        fk =>
          strip(fk.dst) === 'commission_payouts' &&
          fk.cols.includes('payout_id') &&
          hasPairs(fk, ['tenant_id:tenant_id', 'user_id:user_id', 'payout_id:id']),
      ),
    ).toBe(true)
  })

  it('enforces active uniqueness and numeric check constraints', async () => {
    const slipIdx = await uniqueIndexes('salary_slips')
    expect(
      slipIdx.some(
        i =>
          sameCols(i.cols, ['tenant_id', 'user_id', 'payroll_year', 'payroll_month']) &&
          !!i.pred &&
          /evidence\s+is\s+not\s+null/i.test(i.pred) &&
          /status/i.test(i.pred) &&
          /cancelled/i.test(i.pred) &&
          /<>|!=|is\s+distinct\s+from/i.test(i.pred),
      ),
    ).toBe(true)
    const allocIdx = await uniqueIndexes('salon_payroll_allocations')
    expect(
      allocIdx.some(i => sameCols(i.cols, ['tenant_id', 'payout_id']) && !!i.pred && /released_at\s+is\s+null/i.test(i.pred)),
    ).toBe(true)
    expect(
      (await checks('payroll_runs')).some(
        c => c.valid && c.cols.includes('review_version') && /review_version\s*(>\s*\(?\s*0|>=\s*\(?\s*1)/i.test(c.def),
      ),
    ).toBe(true)
    expect(
      (await checks('salon_commission_periods')).some(
        c => c.valid && c.cols.includes('salary_basis') && /salary_basis[\s\S]*>=\s*\(?\s*0/i.test(c.def),
      ),
    ).toBe(true)
  })

  it('validates payroll_runs draft inserts for branch FK and positive review_version', async () => {
    expect((await insertRun(mockFixture.a.tenantId, 1)).rows).toHaveLength(1)
    expect((await insertRun(mockFixture.a.tenantId, 2, 'branch_id', [mockFixture.a.branchId])).rows).toHaveLength(1)
    await expect(insertRun(mockFixture.a.tenantId, 3, 'branch_id', [mockFixture.b.branchId])).rejects.toMatchObject({code: '23503'})
    await expect(insertRun(mockFixture.a.tenantId, 4, 'review_version', [0])).rejects.toMatchObject({code: '23514'})
  })

  it('transitions draft salary_slips to submitted and rejects evidence mutation', async () => {
    const evA = makeEvidence('Emp A', 5)
    const evB = makeEvidence('Emp B', 5)
    const slipA = await insertSlip(mockFixture, mockFixture.a, supportEmps.a, 'Emp A', 5, evA)
    const slipB = await insertSlip(mockFixture, mockFixture.b, supportEmps.b, 'Emp B', 5, evB)
    const subA = await asTenant(mockFixture, mockFixture.a.tenantId, tx =>
      tx.query(`update salary_slips set status = 'submitted' where tenant_id = $1 and id = $2`, [mockFixture.a.tenantId, slipA]),
    )
    const subB = await asTenant(mockFixture, mockFixture.b.tenantId, tx =>
      tx.query(`update salary_slips set status = 'submitted' where tenant_id = $1 and id = $2`, [mockFixture.b.tenantId, slipB]),
    )
    expect(subA.affectedRows).toBe(1)
    expect(subB.affectedRows).toBe(1)
    const tampered = {...evA, sourceDigest: `sha256-tampered-${randomUUID()}`}
    await expect(
      asAppUser(mockFixture, mockFixture.a.tenantId, tx =>
        tx.query(`update salary_slips set evidence = $1 where tenant_id = $2 and id = $3`, [
          JSON.stringify(tampered),
          mockFixture.a.tenantId,
          slipA,
        ]),
      ),
    ).rejects.toMatchObject({code: expect.stringMatching(/^(23514|23001|P0001|42501|22023)$/)})
    const afterA = (
      await mockFixture.pg.query<SlipRow>(
        `select id, status, employee_name, evidence from salary_slips where tenant_id = $1 and id = $2`,
        [mockFixture.a.tenantId, slipA],
      )
    ).rows[0]
    const afterB = (
      await mockFixture.pg.query<SlipRow>(
        `select id, status, employee_name, evidence from salary_slips where tenant_id = $1 and id = $2`,
        [mockFixture.b.tenantId, slipB],
      )
    ).rows[0]
    expect(afterA).toMatchObject({id: slipA, status: 'submitted', evidence: evA})
    expect(afterB).toMatchObject({id: slipB, status: 'submitted', evidence: evB})
  })

  it('refuses duplicate live salary_slips with evidence per tenant, user, and month', async () => {
    const evA = makeEvidence('Emp A', 6)
    const evB = makeEvidence('Emp B', 6)
    await insertSlip(mockFixture, mockFixture.a, supportEmps.a, 'Emp A', 6, evA)
    await expect(insertSlip(mockFixture, mockFixture.a, supportEmps.a, 'Emp A Dup', 6, evA)).rejects.toMatchObject({code: '23505'})
    expect(await insertSlip(mockFixture, mockFixture.b, supportEmps.b, 'Emp B', 6, evB)).toBeTruthy()
  })

  it('inserts approved salon payouts and allocations for both tenants', async () => {
    const slipA = await insertSlip(mockFixture, mockFixture.a, supportEmps.a, 'Emp A', 11, makeEvidence('Emp A', 11))
    const slipB = await insertSlip(mockFixture, mockFixture.b, supportEmps.b, 'Emp B', 11, makeEvidence('Emp B', 11))
    const payoutA = await insertApprovedPayout(mockFixture, mockFixture.a, supportEmps.a, 11)
    const payoutB = await insertApprovedPayout(mockFixture, mockFixture.b, supportEmps.b, 11)
    const allocA = await insertAllocation(mockFixture, {
      tenantId: mockFixture.a.tenantId,
      slipId: slipA,
      payoutId: payoutA,
      userId: supportEmps.a.userId,
      createdBy: mockFixture.a.owner,
    })
    const allocB = await insertAllocation(mockFixture, {
      tenantId: mockFixture.b.tenantId,
      slipId: slipB,
      payoutId: payoutB,
      userId: supportEmps.b.userId,
      createdBy: mockFixture.b.owner,
    })
    expect(allocA).toEqual({
      tenant_id: mockFixture.a.tenantId,
      slip_id: slipA,
      payout_id: payoutA,
      user_id: supportEmps.a.userId,
    })
    expect(allocB).toEqual({
      tenant_id: mockFixture.b.tenantId,
      slip_id: slipB,
      payout_id: payoutB,
      user_id: supportEmps.b.userId,
    })
  })

  it('rejects invalid tenant and user foreign keys on salon_payroll_allocations', async () => {
    const slipA = await insertSlip(mockFixture, mockFixture.a, supportEmps.a, 'Emp A', 7, makeEvidence('Emp A', 7))
    const slipB = await insertSlip(mockFixture, mockFixture.b, supportEmps.b, 'Emp B', 7, makeEvidence('Emp B', 7))
    const payoutA = await insertApprovedPayout(mockFixture, mockFixture.a, supportEmps.a, 7)
    const payoutB = await insertApprovedPayout(mockFixture, mockFixture.b, supportEmps.b, 7)
    await expect(
      insertAllocation(mockFixture, {
        tenantId: mockFixture.a.tenantId,
        slipId: slipB,
        payoutId: payoutA,
        userId: supportEmps.a.userId,
        createdBy: mockFixture.a.owner,
      }),
    ).rejects.toMatchObject({code: '23503'})
    await expect(
      insertAllocation(mockFixture, {
        tenantId: mockFixture.a.tenantId,
        slipId: slipA,
        payoutId: payoutB,
        userId: supportEmps.a.userId,
        createdBy: mockFixture.a.owner,
      }),
    ).rejects.toMatchObject({code: '23503'})
    await expect(
      insertAllocation(mockFixture, {
        tenantId: randomUUID(),
        slipId: slipA,
        payoutId: payoutA,
        userId: supportEmps.a.userId,
        createdBy: mockFixture.a.owner,
      }),
    ).rejects.toMatchObject({code: '23503'})
    await expect(
      insertAllocation(mockFixture, {
        tenantId: mockFixture.a.tenantId,
        slipId: slipA,
        payoutId: payoutA,
        userId: supportEmps.b.userId,
        createdBy: mockFixture.a.owner,
      }),
    ).rejects.toMatchObject({code: '23503'})
    await expect(
      insertAllocation(mockFixture, {
        tenantId: mockFixture.a.tenantId,
        slipId: slipA,
        payoutId: payoutA,
        userId: randomUUID(),
        createdBy: mockFixture.a.owner,
      }),
    ).rejects.toMatchObject({code: '23503'})
  })

  it('rejects active duplicate salon_payroll_allocations for the same payout', async () => {
    const slipA1 = await insertSlip(mockFixture, mockFixture.a, supportEmps.a, 'Emp A', 10, makeEvidence('Emp A', 10))
    const slipA2 = await insertSlip(mockFixture, mockFixture.a, supportEmps.a, 'Emp A', 12, makeEvidence('Emp A', 12))
    const payoutA = await insertApprovedPayout(mockFixture, mockFixture.a, supportEmps.a, 10)
    await insertAllocation(mockFixture, {
      tenantId: mockFixture.a.tenantId,
      slipId: slipA1,
      payoutId: payoutA,
      userId: supportEmps.a.userId,
      createdBy: mockFixture.a.owner,
    })
    await expect(
      insertAllocation(mockFixture, {
        tenantId: mockFixture.a.tenantId,
        slipId: slipA2,
        payoutId: payoutA,
        userId: supportEmps.a.userId,
        createdBy: mockFixture.a.owner,
      }),
    ).rejects.toMatchObject({code: '23505'})
    await expect(
      insertAllocation(mockFixture, {
        tenantId: mockFixture.a.tenantId,
        slipId: slipA1,
        payoutId: payoutA,
        userId: supportEmps.a.userId,
        createdBy: mockFixture.a.owner,
      }),
    ).rejects.toMatchObject({code: '23505'})
  })

  it('enforces ENABLE and FORCE RLS with tenant_isolation_policy on salon_payroll_allocations', async () => {
    const cls = (
      await mockFixture.pg.query<RlsRow>(
        `select relrowsecurity, relforcerowsecurity from pg_class where oid = to_regclass('public.salon_payroll_allocations')`,
        [],
      )
    ).rows[0]
    expect(cls).toEqual({relrowsecurity: true, relforcerowsecurity: true})
    const policies = (
      await mockFixture.pg.query<PolicyRow>(
        `select policyname, roles::text[] as roles from pg_policies where schemaname = 'public' and tablename = $1`,
        ['salon_payroll_allocations'],
      )
    ).rows
    expect(policies.some(p => p.policyname === 'tenant_isolation_policy' && p.roles.includes('app_user'))).toBe(true)
  })

  it('isolates populated salary_slips rows two-way under app_user', async () => {
    await withFreshFixture(async (f, emps) => {
      const slipA = await insertSlip(f, f.a, emps.a, 'Emp A', 8)
      const slipB = await insertSlip(f, f.b, emps.b, 'Emp B', 8)
      const pairs: Array<[Company, string, Company, Emp, string]> = [
        [f.a, slipA, f.b, emps.b, slipB],
        [f.b, slipB, f.a, emps.a, slipA],
      ]
      for (const [own, ownSlip, other, otherEmp, otherSlip] of pairs) {
        const visible = (
          await asAppUser(f, own.tenantId, tx => tx.query<{id: string}>('select id from salary_slips order by id', []))
        ).rows.map(r => r.id)
        expect(visible).toEqual([ownSlip])
        const upd = await asAppUser(f, own.tenantId, tx =>
          tx.query(`update salary_slips set employee_name = 'tampered' where id = $1`, [otherSlip]),
        )
        expect(upd.affectedRows ?? 0).toBe(0)
        await expectBlockedOrZero(f, own.tenantId, 'delete from salary_slips where id = $1', [otherSlip])
        await expect(
          asAppUser(f, own.tenantId, tx => insertSlipTx(tx, other.tenantId, otherEmp, 'Cross Tenant', 9)),
        ).rejects.toMatchObject({code: '42501'})
      }
      const after = (
        await f.pg.query<{id: string; employee_name: string}>(
          'select id, employee_name from salary_slips where id = any($1::uuid[]) order by employee_name',
          [[slipA, slipB]],
        )
      ).rows
      expect(after).toEqual([
        {id: slipA, employee_name: 'Emp A'},
        {id: slipB, employee_name: 'Emp B'},
      ])
    })
  })

  it('isolates populated salon_payroll_allocations rows two-way under app_user', async () => {
    await withFreshFixture(async (f, emps) => {
      const slipA = await insertSlip(f, f.a, emps.a, 'Emp A', 9)
      const slipB = await insertSlip(f, f.b, emps.b, 'Emp B', 9)
      const payoutA = await insertApprovedPayout(f, f.a, emps.a, 9)
      const payoutB = await insertApprovedPayout(f, f.b, emps.b, 9)
      const allocA = await insertAllocation(f, {tenantId: f.a.tenantId, slipId: slipA, payoutId: payoutA, userId: emps.a.userId, createdBy: f.a.owner})
      const allocB = await insertAllocation(f, {tenantId: f.b.tenantId, slipId: slipB, payoutId: payoutB, userId: emps.b.userId, createdBy: f.b.owner})
      const pairs: Array<[Company, AllocKey, Company, AllocKey]> = [
        [f.a, allocA, f.b, allocB],
        [f.b, allocB, f.a, allocA],
      ]
      for (const [own, ownKey, other, otherKey] of pairs) {
        const visible = (
          await asAppUser(f, own.tenantId, tx =>
            tx.query<AllocKey>(
              'select tenant_id, slip_id, payout_id, user_id from salon_payroll_allocations order by tenant_id, slip_id, payout_id',
              [],
            ),
          )
        ).rows
        expect(visible).toEqual([ownKey])
        const upd = await asAppUser(f, own.tenantId, tx =>
          tx.query(
            `update salon_payroll_allocations set approved_due = '21.000', payable = '21.000' where tenant_id = $1 and slip_id = $2 and payout_id = $3`,
            [otherKey.tenant_id, otherKey.slip_id, otherKey.payout_id],
          ),
        )
        expect(upd.affectedRows ?? 0).toBe(0)
        await expectBlockedOrZero(
          f,
          own.tenantId,
          'delete from salon_payroll_allocations where tenant_id = $1 and slip_id = $2 and payout_id = $3',
          [otherKey.tenant_id, otherKey.slip_id, otherKey.payout_id],
        )
        await expect(
          asAppUser(f, own.tenantId, tx =>
            insertAllocationTx(tx, {
              tenantId: other.tenantId,
              slipId: otherKey.slip_id,
              payoutId: otherKey.payout_id,
              userId: otherKey.user_id,
              createdBy: other.owner,
            }),
          ),
        ).rejects.toMatchObject({code: '42501'})
      }
      const after = (
        await f.pg.query<AllocRow>(
          `select tenant_id, slip_id, payout_id, user_id, currency, approved_due, payable, difference, released_at from salon_payroll_allocations where tenant_id = any($1::uuid[]) order by tenant_id`,
          [[f.a.tenantId, f.b.tenantId]],
        )
      ).rows
      expect(after).toHaveLength(2)
      for (const row of after) {
        expect(row).toMatchObject({currency: 'KWD', approved_due: '20.000', payable: '20.000', difference: '0.000', released_at: null})
      }
    })
  })

  it('removes tenant a allocations and recoveries before salary_slips via billing cascadeDeleteTenant', async () => {
    await withFreshFixture(async (f, emps) => {
      const seeded = await seedCleanupGraph(f, emps)
      await cascadeDeleteTenant(f.a.tenantId)
      await assertCleanupOutcome(f, seeded)
    })
  })

  it('removes tenant a allocations and recoveries before salary_slips via account DELETE route', async () => {
    await withFreshFixture(async (f, emps) => {
      const seeded = await seedCleanupGraph(f, emps)
      const password = randomUUID()
      const hash = await bcrypt.hash(password, 4)
      await f.pg.query('update accounts set password_hash = $1 where id = $2', [hash, f.a.member.accountId])
      await f.pg.query('update account_tenants set is_owner = true where account_id = $1 and tenant_id = $2', [
        f.a.member.accountId,
        f.a.tenantId,
      ])
      const envSpy = jest.replaceProperty(process, 'env', {...process.env, DATABASE_URL_ADMIN: 'pglite-test-double'})
      let res: Response
      try {
        const req = new NextRequest('https://example.test/api/account/companies', {
          method: 'DELETE',
          headers: {'content-type': 'application/json'},
          body: JSON.stringify({tenantId: f.a.tenantId, password}),
        })
        res = await DELETE(req)
      } finally {
        envSpy.restore()
      }
      if (!res.ok) {
        const { rows } = await f.pg.query<{
          recoveries: boolean
          allocations: boolean
        }>('select (select is_called from _t004_guard.recoveries_hit) as recoveries, (select is_called from _t004_guard.allocations_hit) as allocations')
        throw new Error(`DELETE failed (${res.status}): ${await res.text()} (recoveries=${rows[0].recoveries}, allocations=${rows[0].allocations})`)
      }
      expect(res.ok).toBe(true)
      await assertCleanupOutcome(f, seeded)
    })
  })

  const payPayout = (f: Fixture, tenantId: string, payoutId: string, paidBy: string, ref: string) =>
    asTenant(f, tenantId, (tx) =>
      tx.query(
        `UPDATE commission_payouts SET status='paid',paid_by=$3,paid_at=now(),payment_method='bank_transfer',payment_reference=$4,settled_amount=total_amount,auto_posted=false,posting_note='posting skipped: auto-post off' WHERE tenant_id=$1 AND id=$2`,
        [tenantId, payoutId, paidBy, ref],
      ),
    )
  const insAlloc = (f: Fixture, tId: string, sId: string, pId: string, uId: string, due: number, diff: number, pay: number, by: string) =>
    asTenant(f, tId, (tx) =>
      tx.query(
        `INSERT INTO salon_payroll_allocations (tenant_id,slip_id,payout_id,user_id,currency,approved_due,difference,payable,created_by) VALUES ($1,$2,$3,$4,'KWD',$5,$6,$7,$8)`,
        [tId, sId, pId, uId, due, diff, pay, by],
      ),
    )
  const insRec = (f: Fixture, tId: string, aId: string, sId: string, amt: number, bal: number, applied: boolean) =>
    asTenant(f, tId, (tx) =>
      tx.query<{ id: string }>(
        `INSERT INTO advance_recovery_records (tenant_id,advance_id,salary_slip_id,amount,balance_after,applied_at) VALUES ($1,$2,$3,$4,$5,CASE WHEN $6::boolean THEN now() END) RETURNING id`,
        [tId, aId, sId, amt, bal, applied],
      ),
    )

  test('T006 salon_payroll_allocations grants DML only to app_user', async () => {
    const { rows } = await asTenant(mockFixture, mockFixture.a.tenantId, (tx) =>
      tx.query<{ sel: boolean; ins: boolean; upd: boolean; del: boolean; trn: boolean; trg: boolean; ref: boolean }>(
        `SELECT has_table_privilege('app_user','salon_payroll_allocations','SELECT') AS sel,has_table_privilege('app_user','salon_payroll_allocations','INSERT') AS ins,has_table_privilege('app_user','salon_payroll_allocations','UPDATE') AS upd,has_table_privilege('app_user','salon_payroll_allocations','DELETE') AS del,has_table_privilege('app_user','salon_payroll_allocations','TRUNCATE') AS trn,has_table_privilege('app_user','salon_payroll_allocations','TRIGGER') AS trg,has_table_privilege('app_user','salon_payroll_allocations','REFERENCES') AS ref`,
      ),
    )
    expect(rows[0]).toEqual({ sel: true, ins: true, upd: true, del: true, trn: false, trg: false, ref: false })
  })

  test('T006 salon_payroll_allocations rejects non-positive and mismatched amounts', async () => {
    const slipId = await insertSlip(mockFixture, mockFixture.a, supportEmps.a, 'A', 1, makeEvidence('A', 1))
    const payoutId = await insertApprovedPayout(mockFixture, mockFixture.a, supportEmps.a, 1)
    const { tenantId, owner } = mockFixture.a
    const { userId } = supportEmps.a
    const cases: Array<[number, number, number]> = [[0, 20, 20], [-1, 21, 20], [20, -20, 0], [20, -21, -1], [20, 0, 21]]
    for (const [due, diff, pay] of cases) {
      await expect(insAlloc(mockFixture, tenantId, slipId, payoutId, userId, due, diff, pay, owner)).rejects.toMatchObject({ code: '23514' })
    }
    const ok = await insAlloc(mockFixture, tenantId, slipId, payoutId, userId, 20, 0, 20, owner)
    expect(ok.affectedRows).toBe(1)
  })

  test('T006 salon_payroll_allocations enforces release pair once without reinstatement', async () => {
    const slipId = await insertSlip(mockFixture, mockFixture.a, supportEmps.a, 'A', 2, makeEvidence('A', 2))
    const payoutId = await insertApprovedPayout(mockFixture, mockFixture.a, supportEmps.a, 2)
    const { tenantId, owner } = mockFixture.a
    await insertAllocation(mockFixture, { tenantId, slipId, payoutId, userId: supportEmps.a.userId, createdBy: owner })
    const upd = (sql: string, params: unknown[]) => asTenant(mockFixture, tenantId, (tx) => tx.query(sql, params))
    await expect(upd('UPDATE salon_payroll_allocations SET released_at=now() WHERE tenant_id=$1 AND slip_id=$2', [tenantId, slipId])).rejects.toMatchObject({ code: '23514' })
    await expect(upd('UPDATE salon_payroll_allocations SET released_by=$3 WHERE tenant_id=$1 AND slip_id=$2', [tenantId, slipId, owner])).rejects.toMatchObject({ code: '23514' })
    expect((await upd('UPDATE salon_payroll_allocations SET released_at=now(),released_by=$3 WHERE tenant_id=$1 AND slip_id=$2', [tenantId, slipId, owner])).affectedRows).toBe(1)
    await expect(upd("UPDATE salon_payroll_allocations SET released_at=now()+interval '1 second',released_by=$3 WHERE tenant_id=$1 AND slip_id=$2", [tenantId, slipId, owner])).rejects.toMatchObject({ code: '23514' })
    await expect(upd('UPDATE salon_payroll_allocations SET released_at=NULL,released_by=NULL WHERE tenant_id=$1 AND slip_id=$2', [tenantId, slipId])).rejects.toMatchObject({ code: '23514' })
  })

  test('T006 reciprocal exclusion blocks payout payment until allocation released', async () => {
    const slipId = await insertSlip(mockFixture, mockFixture.a, supportEmps.a, 'A', 3, makeEvidence('A', 3))
    const payoutId = await insertApprovedPayout(mockFixture, mockFixture.a, supportEmps.a, 3)
    const { tenantId, owner } = mockFixture.a
    await insertAllocation(mockFixture, { tenantId, slipId, payoutId, userId: supportEmps.a.userId, createdBy: owner })
    await expect(payPayout(mockFixture, tenantId, payoutId, owner, randomUUID())).rejects.toMatchObject({ code: '23514' })
    const rel = await asTenant(mockFixture, tenantId, (tx) =>
      tx.query('UPDATE salon_payroll_allocations SET released_at=now(),released_by=$3 WHERE tenant_id=$1 AND slip_id=$2', [tenantId, slipId, owner]),
    )
    expect(rel.affectedRows).toBe(1)
    expect((await payPayout(mockFixture, tenantId, payoutId, owner, randomUUID())).affectedRows).toBe(1)
  })

  test('T006 reciprocal exclusion blocks new allocation on paid payout', async () => {
    const slipId = await insertSlip(mockFixture, mockFixture.a, supportEmps.a, 'A', 4, makeEvidence('A', 4))
    const payoutId = await insertApprovedPayout(mockFixture, mockFixture.a, supportEmps.a, 4)
    const { tenantId, owner } = mockFixture.a
    expect((await payPayout(mockFixture, tenantId, payoutId, owner, randomUUID())).affectedRows).toBe(1)
    await expect(insertAllocation(mockFixture, { tenantId, slipId, payoutId, userId: supportEmps.a.userId, createdBy: owner })).rejects.toMatchObject({ code: '23514' })
  })

  test('T006 advance_recovery_records allows legacy null, validates applied, enforces live unique', async () => {
    const slipId = await insertSlip(mockFixture, mockFixture.a, supportEmps.a, 'A', 8, makeEvidence('A', 8))
    const advId = await insertAdvance(mockFixture, mockFixture.a, supportEmps.a, 'A')
    const { tenantId } = mockFixture.a
    expect((await insRec(mockFixture, tenantId, advId, slipId, 1, 0, false)).affectedRows).toBe(1)
    const cases: Array<[number, number]> = [[0, 0], [-1, 0], [1, -1]]
    for (const [amt, bal] of cases) {
      await expect(insRec(mockFixture, tenantId, advId, slipId, amt, bal, true)).rejects.toMatchObject({ code: '23514' })
    }
    expect((await insRec(mockFixture, tenantId, advId, slipId, 1, 0, true)).affectedRows).toBe(1)
    await expect(insRec(mockFixture, tenantId, advId, slipId, 1, 0, true)).rejects.toMatchObject({ code: '23505' })
  })

  test('T006 advance_recovery_records enforces reversal pair once without unset', async () => {
    const slipId = await insertSlip(mockFixture, mockFixture.a, supportEmps.a, 'A', 9, makeEvidence('A', 9))
    const advId = await insertAdvance(mockFixture, mockFixture.a, supportEmps.a, 'A')
    const { tenantId, owner } = mockFixture.a
    const { rows } = await insRec(mockFixture, tenantId, advId, slipId, 1, 0, true)
    const id = rows[0].id
    const upd = (sql: string, params: unknown[]) => asTenant(mockFixture, tenantId, (tx) => tx.query(sql, params))
    await expect(upd('UPDATE advance_recovery_records SET reversed_at=now() WHERE tenant_id=$1 AND id=$2', [tenantId, id])).rejects.toMatchObject({ code: '23514' })
    await expect(upd('UPDATE advance_recovery_records SET reversed_by=$3 WHERE tenant_id=$1 AND id=$2', [tenantId, id, owner])).rejects.toMatchObject({ code: '23514' })
    expect((await upd('UPDATE advance_recovery_records SET reversed_at=now(),reversed_by=$3 WHERE tenant_id=$1 AND id=$2', [tenantId, id, owner])).affectedRows).toBe(1)
    await expect(upd("UPDATE advance_recovery_records SET reversed_at=now()+interval '1 second',reversed_by=$3 WHERE tenant_id=$1 AND id=$2", [tenantId, id, owner])).rejects.toMatchObject({ code: '23514' })
    await expect(upd('UPDATE advance_recovery_records SET reversed_at=NULL,reversed_by=NULL WHERE tenant_id=$1 AND id=$2', [tenantId, id])).rejects.toMatchObject({ code: '23514' })
  })

  test('T006 advance_recovery_records rejects foreign tenant advance', async () => {
    const foreignAdvId = await insertAdvance(mockFixture, mockFixture.a, supportEmps.a, 'A')
    const slipB = await insertSlip(mockFixture, mockFixture.b, supportEmps.b, 'B', 8, makeEvidence('B', 8))
    await expect(insRec(mockFixture, mockFixture.b.tenantId, foreignAdvId, slipB, 1, 0, true)).rejects.toMatchObject({ code: '23503' })
  })

  test('T006 salon_commission_periods accepts legacy key-only row', async () => {
    const { tenantId } = mockFixture.a
    const { userId } = supportEmps.a
    const ins = await asTenant(mockFixture, tenantId, (tx) =>
      tx.query(`INSERT INTO salon_commission_periods (tenant_id,user_id,currency,tier_month) VALUES ($1,$2,'KWD','2026-01-01')`, [tenantId, userId]),
    )
    expect(ins.affectedRows).toBe(1)
    const { rows } = await asTenant(mockFixture, tenantId, (tx) =>
      tx.query<{ salary_basis: string | null; salary_profile_id: string | null; salary_sampled_at: string | null }>(
        `SELECT salary_basis,salary_profile_id,salary_sampled_at FROM salon_commission_periods WHERE tenant_id=$1 AND user_id=$2 AND currency='KWD' AND tier_month='2026-01-01'`,
        [tenantId, userId],
      ),
    )
    expect(rows[0]).toEqual({ salary_basis: null, salary_profile_id: null, salary_sampled_at: null })
  })

  test('T006 salon_commission_periods rejects negative and partial salary freeze', async () => {
    const { tenantId } = mockFixture.a
    const { userId, profileId } = supportEmps.a
    const cases: Array<[number | null, boolean, boolean]> = [
      [-1, true, true],
      [0, false, false],
      [null, true, false],
      [null, false, true],
      [0, true, false],
      [0, false, true],
      [null, true, true],
    ]
    for (const [basis, hasProf, hasTs] of cases) {
      await expect(
        asTenant(mockFixture, tenantId, (tx) =>
          tx.query(
            `INSERT INTO salon_commission_periods (tenant_id,user_id,currency,tier_month,salary_basis,salary_profile_id,salary_sampled_at) VALUES ($1,$2,'KWD','2026-02-01',$3,$4,CASE WHEN $5::boolean THEN now() END)`,
            [tenantId, userId, basis, hasProf ? profileId : null, hasTs],
          ),
        ),
      ).rejects.toMatchObject({ code: '23514' })
    }
  })

  test('T006 salon_commission_periods accepts zero freeze and blocks reprice or removal', async () => {
    const { tenantId } = mockFixture.a
    const { userId, profileId } = supportEmps.a
    const ins = await asTenant(mockFixture, tenantId, (tx) =>
      tx.query<{ salary_basis: string | number | null }>(
        `INSERT INTO salon_commission_periods (tenant_id,user_id,currency,tier_month,salary_basis,salary_profile_id,salary_sampled_at) VALUES ($1,$2,'KWD','2026-03-01',0,$3,now()) RETURNING salary_basis`,
        [tenantId, userId, profileId],
      ),
    )
    expect(ins.rows).toHaveLength(1)
    expect(ins.rows[0]?.salary_basis).not.toBeNull()
    expect(Number(ins.rows[0]?.salary_basis)).toBe(0)
    const upd = (sql: string) => asTenant(mockFixture, tenantId, (tx) => tx.query(sql, [tenantId, userId]))
    await expect(upd(`UPDATE salon_commission_periods SET salary_basis=10 WHERE tenant_id=$1 AND user_id=$2 AND currency='KWD' AND tier_month='2026-03-01'`)).rejects.toMatchObject({ code: '23514' })
    await expect(upd(`UPDATE salon_commission_periods SET salary_sampled_at=now()+interval '1 second' WHERE tenant_id=$1 AND user_id=$2 AND currency='KWD' AND tier_month='2026-03-01'`)).rejects.toMatchObject({ code: '23514' })
    await expect(upd(`UPDATE salon_commission_periods SET salary_basis=NULL,salary_profile_id=NULL,salary_sampled_at=NULL WHERE tenant_id=$1 AND user_id=$2 AND currency='KWD' AND tier_month='2026-03-01'`)).rejects.toMatchObject({ code: '23514' })
  })

  it('T006 allocation rejects same-tenant mismatched employee payout and accepts matching payout', async () => {
    await withFreshFixture(async (f, emps) => {
      const { rows } = await f.pg.query<{ id: string }>(
        'select id from employee_profiles where tenant_id = $1 and user_id = $2',
        [f.a.tenantId, f.a.colleague]
      )
      if (!rows[0]) throw new Error('missing colleague profile')
      const other = { ...emps.a, userId: f.a.colleague, profileId: rows[0].id }
      const slipId = await insertSlip(f, f.a, emps.a, 'A', 1, makeEvidence('A', 1))
      const otherPayoutId = await insertApprovedPayout(f, f.a, other, 1)
      await expect(
        insertAllocation(f, {
          tenantId: f.a.tenantId,
          slipId,
          payoutId: otherPayoutId,
          userId: emps.a.userId,
          createdBy: f.a.owner,
        })
      ).rejects.toMatchObject({ code: '23503' })
      await expect(
        insertAllocation(f, {
          tenantId: f.a.tenantId,
          slipId,
          payoutId: otherPayoutId,
          userId: other.userId,
          createdBy: f.a.owner,
        })
      ).rejects.toMatchObject({ code: '23503' })
      const ownPayoutId = await insertApprovedPayout(f, f.a, emps.a, 1)
      await insertAllocation(f, {
        tenantId: f.a.tenantId,
        slipId,
        payoutId: ownPayoutId,
        userId: emps.a.userId,
        createdBy: f.a.owner,
      })
      const saved = await f.pg.query(
        'select 1 from salon_payroll_allocations where tenant_id = $1 and slip_id = $2 and payout_id = $3 and user_id = $4',
        [f.a.tenantId, slipId, ownPayoutId, emps.a.userId]
      )
      expect(saved.rows).toHaveLength(1)
    })
  })

  it('T006 advance recovery rejects same-tenant mismatched employee advance and accepts matching advance', async () => {
    await withFreshFixture(async (f, emps) => {
      const { rows } = await f.pg.query<{ id: string }>(
        'select id from employee_profiles where tenant_id = $1 and user_id = $2',
        [f.a.tenantId, f.a.colleague]
      )
      if (!rows[0]) throw new Error('missing colleague profile')
      const other = { ...emps.a, userId: f.a.colleague, profileId: rows[0].id }
      const slipId = await insertSlip(f, f.a, emps.a, 'A', 1, makeEvidence('A', 1))
      const otherAdvanceId = await insertAdvance(f, f.a, other, 'Other')
      await expect(
        insRec(f, f.a.tenantId, otherAdvanceId, slipId, 1, 0, true)
      ).rejects.toMatchObject({ code: '23503' })
      const ownAdvanceId = await insertAdvance(f, f.a, emps.a, 'Own')
      await insRec(f, f.a.tenantId, ownAdvanceId, slipId, 1, 0, true)
    })
  })

  it('T006 commission period rejects mismatched employee profile and accepts matching profile', async () => {
    await withFreshFixture(async (f, emps) => {
      const { rows } = await f.pg.query<{ id: string }>(
        'select id from employee_profiles where tenant_id = $1 and user_id = $2',
        [f.a.tenantId, f.a.colleague]
      )
      if (!rows[0]) throw new Error('missing colleague profile')
      const other = { ...emps.a, userId: f.a.colleague, profileId: rows[0].id }
      await expect(
        f.pg.query(
          'insert into salon_commission_periods (tenant_id, user_id, currency, tier_month, salary_basis, salary_profile_id, salary_sampled_at) values ($1, $2, $3, $4, $5, $6, now())',
          [f.a.tenantId, emps.a.userId, 'KWD', '2039-01-01', 1000, other.profileId]
        )
      ).rejects.toMatchObject({ code: '23503' })
      await expect(
        f.pg.query(
          'insert into salon_commission_periods (tenant_id, user_id, currency, tier_month, salary_basis, salary_profile_id, salary_sampled_at) values ($1, $2, $3, $4, $5, $6, now())',
          [f.a.tenantId, other.userId, 'KWD', '2039-02-01', 1000, emps.a.profileId]
        )
      ).rejects.toMatchObject({ code: '23503' })
      const saved = await f.pg.query<{ salary_profile_id: string }>(
        'insert into salon_commission_periods (tenant_id, user_id, currency, tier_month, salary_basis, salary_profile_id, salary_sampled_at) values ($1, $2, $3, $4, $5, $6, now()) returning salary_profile_id',
        [f.a.tenantId, emps.a.userId, 'KWD', '2039-03-01', 1000, emps.a.profileId]
      )
      expect(saved.rows).toEqual([{ salary_profile_id: emps.a.profileId }])
    })
  })

  it.each<{ title: string, month: number, reviewVersion: number | null, posting: string | null }>([
    { title: 'T006 allows legacy null review_version and null posting', month: 5, reviewVersion: null, posting: null },
    { title: 'T006 allows review_version 1 with null posting', month: 6, reviewVersion: 1, posting: null },
    { title: 'T006 allows review_version 2 with object posting', month: 7, reviewVersion: 2, posting: JSON.stringify({ ok: true }) },
  ])('$title', async ({ month, reviewVersion, posting }) => {
    const { rows } = await insertRun(mockFixture.a.tenantId, month, 'review_version, posting', [reviewVersion, posting])
    expect(rows).toHaveLength(1)
    expect(rows[0]?.id).toBeTruthy()
  })
  it.each<{ title: string, month: number, reviewVersion: number, posting: string | null }>([
    { title: 'T006 rejects review_version 0', month: 8, reviewVersion: 0, posting: null },
    { title: 'T006 rejects negative review_version', month: 9, reviewVersion: -1, posting: null },
    { title: 'T006 rejects array posting', month: 10, reviewVersion: 2, posting: JSON.stringify([1]) },
  ])('$title', async ({ month, reviewVersion, posting }) => {
    await expect(insertRun(mockFixture.a.tenantId, month, 'review_version, posting', [reviewVersion, posting])).rejects.toMatchObject({ code: '23514' })
  })

  it.each([
    {
      dst: 'commission_payouts',
      pairs: ['tenant_id:tenant_id', 'user_id:user_id', 'payout_id:id'],
    },
    {
      dst: 'salary_slips',
      pairs: ['tenant_id:tenant_id', 'user_id:user_id', 'slip_id:id'],
    },
  ])('T006 isolated: salon_payroll_allocations FK to $dst', async ({ dst, pairs }) => {
    const allocFks = await foreignKeys('salon_payroll_allocations')
    expect(allocFks.some((fk) => strip(fk.dst) === dst && hasPairs(fk, pairs))).toBe(true)
  })

  it('T006 isolated: salon_payroll_allocations partial unique index on (tenant_id, payout_id)', async () => {
    const allocIdx = await uniqueIndexes('salon_payroll_allocations')
    expect(
      allocIdx.some(
        (i) =>
          sameCols(i.cols, ['tenant_id', 'payout_id']) &&
          !!i.pred &&
          /released_at\s+is\s+null/i.test(i.pred),
      ),
    ).toBe(true)
  })

  it.each([
    {
      table: 'payroll_runs',
      col: 'review_version',
      label: 'positive',
      pattern: /^\s*CHECK\s*\(+\s*"?review_version"?\s*(?:>\s*\(*0\)*(?:::\w+)?|>=\s*\(*1\)*(?:::\w+)?)\s*\)+\s*$/i,
    },
    {
      table: 'salon_commission_periods',
      col: 'salary_basis',
      label: 'nonnegative',
      pattern: /^\s*CHECK\s*\(+\s*"?salary_basis"?\s*>=\s*\(*0(?:\.0+)?\)*(?:::\w+)?\s*\)+\s*$/i,
    },
  ])('T006 isolated: $table has valid $label $col check', async ({ table, col, pattern }) => {
    const tableChecks = await checks(table)
    expect(
      tableChecks.some((c) => c.valid && sameCols(c.cols, [col]) && pattern.test(c.def)),
    ).toBe(true)
  })

  describe('T006 isolated', () => {
    const RB = Symbol('rollback')
    let f: Fixture, emps: {a: Emp, b: Emp}
    let slipA: string, payoutA: string, advA: string, colSlipA: string
    let colAdvA: string, payoutB: string, advB: string, slipB: string
    const recW = 'where tenant_id=$1 and advance_id=$2 and salary_slip_id=$3'
    const allW = 'where tenant_id=$1 and slip_id=$2 and payout_id=$3'
    const perW = "where tenant_id=$1 and user_id=$2 and currency='KWD' and tier_month='2026-06-01'"
    const inTx = async (tenant: string, fn: (tx: Tx) => Promise<void>) => {
      try {
        await f.pg.transaction(async tx => {
          await tx.query("select set_config('app.tenant_id',$1,true)", [tenant])
          await fn(tx)
          throw RB
        })
      } catch (e) {
        if (e !== RB) throw e
      }
    }
    const rej = (p: Promise<unknown>, code: string) => expect(p).rejects.toMatchObject({code})
    const insRec = (tx: Tx, o: {adv?: string, slip?: string, amt?: string, bal?: string, app?: boolean, uid?: string | null, revBy?: string | null} = {}) => {
      const p: unknown[] = [f.a.tenantId, o.adv ?? advA, o.slip ?? slipA, o.amt ?? '1.000', o.bal ?? '0.000', o.app ?? true, o.revBy ?? null]
      const h = o.uid !== undefined
      if (h) p.push(o.uid)
      return tx.query<{user_id: string | null}>(
        `insert into advance_recovery_records(tenant_id,advance_id,salary_slip_id,amount,balance_after,applied_at,reversed_at,reversed_by${h ? ',user_id' : ''}) values($1,$2,$3,$4,$5,case when $6::boolean then now() else null end,null,$7${h ? ',$8' : ''}) returning user_id`,
        p,
      )
    }
    const revRec = (tx: Tx) =>
      tx.query<{reversed_at: unknown, reversed_by: string | null}>(`update advance_recovery_records set reversed_at=now(),reversed_by=$4 ${recW} returning reversed_at,reversed_by`, [f.a.tenantId, advA, slipA, f.a.owner])
    const insAlloc = (tx: Tx, o: {tenant?: string, slip?: string, payout?: string, uid?: string, due?: string, diff?: string, pay?: string, relBy?: string | null} = {}) =>
      tx.query(
        'insert into salon_payroll_allocations(tenant_id,slip_id,payout_id,user_id,currency,approved_due,difference,payable,created_by,released_at,released_by) values($1,$2,$3,$4,$5,$6,$7,$8,$9,null,$10) returning 1',
        [o.tenant ?? f.a.tenantId, o.slip ?? slipA, o.payout ?? payoutA, o.uid ?? emps.a.userId, 'KWD', o.due ?? '20.000', o.diff ?? '0.000', o.pay ?? '20.000', f.a.owner, o.relBy ?? null],
      )
    const relAlloc = (tx: Tx) =>
      tx.query(`update salon_payroll_allocations set released_at=now(),released_by=$4 ${allW} returning 1`, [f.a.tenantId, slipA, payoutA, f.a.owner])
    const insPer = (tx: Tx, b: string | null, p: string | null, s: boolean) =>
      tx.query<{salary_basis: string | number | null, salary_profile_id: string | null, salary_sampled_at: unknown}>(
        'insert into salon_commission_periods(tenant_id,user_id,currency,tier_month,salary_basis,salary_profile_id,salary_sampled_at) values($1,$2,$3,$4,$5,$6,case when $7::boolean then now() else null end) returning salary_basis,salary_profile_id,salary_sampled_at',
        [f.a.tenantId, emps.a.userId, 'KWD', '2026-06-01', b, p, s],
      )
    beforeAll(async () => {
      f = await attendanceFixture()
      emps = await seedSupportEmployees(f)
      const cp = await f.pg.query<{id: string}>('select id from employee_profiles where tenant_id=$1 and user_id=$2', [f.a.tenantId, f.a.colleague])
      expect(cp.rows).toHaveLength(1)
      const colA: Emp = {...emps.a, userId: f.a.colleague, profileId: cp.rows[0].id}
      slipA = await insertSlip(f, f.a, emps.a, 'A', 1, makeEvidence('A', 1))
      payoutA = await insertApprovedPayout(f, f.a, emps.a, 1)
      advA = await insertAdvance(f, f.a, emps.a, 'A')
      colSlipA = await insertSlip(f, f.a, colA, 'A', 1, makeEvidence('A', 1))
      colAdvA = await insertAdvance(f, f.a, colA, 'A')
      payoutB = await insertApprovedPayout(f, f.b, emps.b, 1)
      advB = await insertAdvance(f, f.b, emps.b, 'B')
      slipB = await insertSlip(f, f.b, emps.b, 'B', 1, makeEvidence('B', 1))
    })
    afterAll(async () => { await f?.pg.close() })
    it('recovery legacy null applied_at omitting user_id preserves null', () => inTx(f.a.tenantId, async tx => {
      expect((await insRec(tx, {app: false})).rows).toEqual([{user_id: null}])
    }))
    it('recovery marked omitting user_id derives employee from slip', () => inTx(f.a.tenantId, async tx => {
      expect((await insRec(tx)).rows).toEqual([{user_id: emps.a.userId}])
    }))
    it('recovery accepts matching explicit user_id', () => inTx(f.a.tenantId, async tx => {
      expect((await insRec(tx, {uid: emps.a.userId})).rows).toEqual([{user_id: emps.a.userId}])
    }))
    it('recovery rejects wrong colleague user_id on insert', () => inTx(f.a.tenantId, async tx => {
      await rej(insRec(tx, {uid: f.a.colleague}), '23503')
    }))
    it.each<[string, 'user_id' | 'advance_id' | 'salary_slip_id', 'col' | 'colAdv' | 'advB' | 'colSlip' | 'slipB']>([
      ['wrong user_id', 'user_id', 'col'],
      ['advance to colleague', 'advance_id', 'colAdv'],
      ['advance to foreign tenant', 'advance_id', 'advB'],
      ['slip to colleague', 'salary_slip_id', 'colSlip'],
      ['slip to foreign tenant', 'salary_slip_id', 'slipB'],
    ])('recovery rejects update %s', (_, col, kind) => inTx(f.a.tenantId, async tx => {
      expect((await insRec(tx)).rows).toHaveLength(1)
      const val = {col: f.a.colleague, colAdv: colAdvA, advB, colSlip: colSlipA, slipB}[kind]
      await rej(tx.query(`update advance_recovery_records set ${col}=$4 ${recW}`, [f.a.tenantId, advA, slipA, val]), '23503')
    }))
    it('recovery rejects removing applied_at', () => inTx(f.a.tenantId, async tx => {
      expect((await insRec(tx)).rows).toHaveLength(1)
      await rej(tx.query(`update advance_recovery_records set applied_at=null ${recW}`, [f.a.tenantId, advA, slipA]), '23514')
    }))
    it.each<[string, string, string, boolean]>([
      ['negative amount', '-1.000', '0.000', false],
      ['negative balance', '1.000', '-1.000', false],
      ['reversed_by alone', '1.000', '0.000', true],
    ])('recovery rejects insert %s', (_, amt, bal, revOnly) => inTx(f.a.tenantId, async tx => {
      await rej(insRec(tx, {amt, bal, revBy: revOnly ? f.a.owner : null}), '23514')
    }))
    it('recovery valid reversal succeeds', () => inTx(f.a.tenantId, async tx => {
      expect((await insRec(tx)).rows).toHaveLength(1)
      const r = await revRec(tx)
      expect(r.rows).toHaveLength(1)
      expect(r.rows[0].reversed_at).toBeTruthy()
      expect(r.rows[0].reversed_by).toBe(f.a.owner)
    }))
    it.each<[string, string]>([
      ['changing reversed_at', "reversed_at=reversed_at+interval '1 minute'"],
      ['unsetting reversal pair', 'reversed_at=null,reversed_by=null'],
    ])('recovery rejects %s after reversal', (_, setSql) => inTx(f.a.tenantId, async tx => {
      expect((await insRec(tx)).rows).toHaveLength(1)
      expect((await revRec(tx)).rows).toHaveLength(1)
      await rej(tx.query(`update advance_recovery_records set ${setSql} ${recW}`, [f.a.tenantId, advA, slipA]), '23514')
    }))
    it('recovery rejects duplicate marked row', () => inTx(f.a.tenantId, async tx => {
      expect((await insRec(tx)).rows).toHaveLength(1)
      await rej(insRec(tx), '23505')
    }))
    it.each<[string, string, string, string, boolean]>([
      ['negative due balanced diff', '-1.000', '21.000', '20.000', false],
      ['zero payable', '20.000', '-20.000', '0.000', false],
      ['negative payable', '20.000', '-21.000', '-1.000', false],
      ['amount mismatch', '20.000', '0.000', '19.000', false],
      ['released_by alone', '20.000', '0.000', '20.000', true],
    ])('allocation rejects insert %s', (_, due, diff, pay, relOnly) => inTx(f.a.tenantId, async tx => {
      await rej(insAlloc(tx, {due, diff, pay, relBy: relOnly ? f.a.owner : null}), '23514')
    }))
    it.each<[string, string]>([
      ['changing released_at', "released_at=released_at+interval '1 minute'"],
      ['reinstating after release', 'released_at=null,released_by=null'],
    ])('allocation rejects %s', (_, setSql) => inTx(f.a.tenantId, async tx => {
      expect((await insAlloc(tx)).rows).toHaveLength(1)
      expect((await relAlloc(tx)).rows).toHaveLength(1)
      await rej(tx.query(`update salon_payroll_allocations set ${setSql} ${allW}`, [f.a.tenantId, slipA, payoutA]), '23514')
    }))
    it('allocation release allows valid bank payment', () => inTx(f.a.tenantId, async tx => {
      expect((await insAlloc(tx)).rows).toHaveLength(1)
      expect((await relAlloc(tx)).rows).toHaveLength(1)
      const r = await tx.query("update commission_payouts set status='paid',paid_by=$2,paid_at=now(),payment_method='bank_transfer',payment_reference=$3,settled_amount=total_amount,auto_posted=false,posting_note='posting skipped: auto-post off' where id=$1 and tenant_id=$4 returning 1", [payoutA, f.a.owner, randomUUID(), f.a.tenantId])
      expect(r.rows).toHaveLength(1)
    }))
    it.each<[string, 'payoutB' | 'colSlip' | 'badUser' | 'userB' | 'badTenant']>([
      ['foreign payout', 'payoutB'],
      ['colleague slip with own payout', 'colSlip'],
      ['nonexistent user', 'badUser'],
      ['foreign user', 'userB'],
      ['nonexistent tenant', 'badTenant'],
    ])('allocation rejects %s', (_, kind) => inTx(f.a.tenantId, async tx => {
      const m: Record<typeof kind, {tenant?: string, slip?: string, payout?: string, uid?: string}> = {payoutB: {payout: payoutB}, colSlip: {slip: colSlipA}, badUser: {uid: randomUUID()}, userB: {uid: emps.b.userId}, badTenant: {tenant: randomUUID()}}
      await rej(insAlloc(tx, m[kind]), '23503')
    }))
    it('allocation rejects identical primary key duplicate', () => inTx(f.a.tenantId, async tx => {
      expect((await insAlloc(tx)).rows).toHaveLength(1)
      await rej(insAlloc(tx), '23505')
    }))
    it.each<[string, boolean, boolean, boolean]>([
      ['basis only', true, false, false],
      ['profile only', false, true, false],
      ['sampled_at only', false, false, true],
      ['basis and profile', true, true, false],
      ['basis and sampled_at', true, false, true],
      ['profile and sampled_at', false, true, true],
    ])('period rejects partial null %s', (_, hasB, hasP, hasS) => inTx(f.a.tenantId, async tx => {
      await rej(insPer(tx, hasB ? '0.000' : null, hasP ? emps.a.profileId : null, hasS), '23514')
    }))
    it('period accepts explicit zero freeze', () => inTx(f.a.tenantId, async tx => {
      const r = await insPer(tx, '0.000', emps.a.profileId, true)
      expect(r.rows).toHaveLength(1)
      expect(r.rows[0].salary_basis).not.toBeNull()
      expect(Number(r.rows[0].salary_basis)).toBe(0)
      expect(r.rows[0].salary_profile_id).toBe(emps.a.profileId)
      expect(r.rows[0].salary_sampled_at).toBeTruthy()
    }))
    it.each<[string, string]>([
      ['changing salary_sampled_at', "salary_sampled_at=salary_sampled_at+interval '1 minute'"],
      ['clearing all salary fields', 'salary_basis=null,salary_profile_id=null,salary_sampled_at=null'],
    ])('period rejects %s after zero freeze', (_, setSql) => inTx(f.a.tenantId, async tx => {
      expect((await insPer(tx, '0.000', emps.a.profileId, true)).rows).toHaveLength(1)
      await rej(tx.query(`update salon_commission_periods set ${setSql} ${perW}`, [f.a.tenantId, emps.a.userId]), '23514')
    }))
    it('period accepts positive matching profile', () => inTx(f.a.tenantId, async tx => {
      const r = await insPer(tx, '100.000', emps.a.profileId, true)
      expect(r.rows).toHaveLength(1)
      expect(r.rows[0].salary_basis).not.toBeNull()
      expect(Number(r.rows[0].salary_basis)).toBe(100)
      expect(r.rows[0].salary_profile_id).toBe(emps.a.profileId)
      expect(r.rows[0].salary_sampled_at).toBeTruthy()
    }))
  })

  it.each([
    { name: 'payroll_runs before branches (billing)', kind: 'payroll', mode: 'billing' },
    { name: 'payroll_runs before branches (account)', kind: 'payroll', mode: 'account' },
    { name: 'salon_commission_periods before employee_profiles (billing)', kind: 'commission', mode: 'billing' },
    { name: 'salon_commission_periods before employee_profiles (account)', kind: 'commission', mode: 'account' },
  ] as const)('T007 parent order: $name', async ({ kind, mode }) => {
    await withFreshFixture(async (f, emps) => {
      const isPayroll = kind === 'payroll'
      const [child, parent, fk] = isPayroll ? ['payroll_runs', 'branches', 'branch_id'] : ['salon_commission_periods', 'employee_profiles', 'salary_profile_id']
      const [parentA, parentB] = isPayroll ? [f.a.branchId, f.b.branchId] : [emps.a.profileId, emps.b.profileId]
      const esc = (v: unknown) => String(v).replace(/'/g, "''")
      if (isPayroll) {
        for (const t of [f.a, f.b]) {
          await f.pg.query(
            `INSERT INTO payroll_runs (tenant_id, run_no, payroll_year, payroll_month, status, branch_id, review_version) VALUES ($1, 'synthetic', 2026, 11, 'draft', $2, 1)`,
            [t.tenantId, t.branchId],
          )
        }
      } else {
        for (const [t, e] of [[f.a, emps.a], [f.b, emps.b]] as const) {
          await f.pg.query(
            `INSERT INTO salon_commission_periods (tenant_id, user_id, currency, tier_month, salary_basis, salary_profile_id, salary_sampled_at) VALUES ($1, $2, 'KWD', '2026-11-01', 300.000, $3, now())`,
            [t.tenantId, e.userId, e.profileId],
          )
        }
      }
      const bChildBefore = (await f.pg.query(`SELECT * FROM ${child} WHERE tenant_id = $1`, [f.b.tenantId])).rows
      const bParentBefore = (await f.pg.query(`SELECT * FROM ${parent} WHERE id = $1`, [parentB])).rows
      expect(bChildBefore).toHaveLength(1)
      expect(bParentBefore).toHaveLength(1)
      await f.pg.exec(`
        CREATE SEQUENCE t007_seen_seq;
        CREATE SEQUENCE t007_bad_seq;
        CREATE FUNCTION t007_check_order() RETURNS trigger AS $$
        BEGIN
          IF lower(OLD.id::text) = lower('${esc(parentA)}') THEN PERFORM nextval('t007_seen_seq'); END IF;
          IF EXISTS (SELECT 1 FROM ${child} WHERE ${fk} = OLD.id) THEN
            PERFORM nextval('t007_bad_seq');
            RAISE EXCEPTION 'T007_ORDER_VIOLATION: ${child} remained before ${parent} %', OLD.id USING ERRCODE = 'P0001';
          END IF;
          RETURN OLD;
        END;
        $$ LANGUAGE plpgsql;
        CREATE TRIGGER t007_order_trg BEFORE DELETE ON ${parent} FOR EACH ROW EXECUTE FUNCTION t007_check_order();
        ALTER TABLE ${parent} ENABLE ALWAYS TRIGGER t007_order_trg;
      `)
      let password = ''
      if (mode === 'account') {
        password = randomUUID()
        await f.pg.query('UPDATE accounts SET password_hash = $1 WHERE id = $2', [await bcrypt.hash(password, 4), f.a.member.accountId])
        await f.pg.query('UPDATE account_tenants SET is_owner = true WHERE tenant_id = $1 AND account_id = $2', [f.a.tenantId, f.a.member.accountId])
      }
      let deleteErr: unknown
      let ok = true
      try {
        if (mode === 'billing') {
          await cascadeDeleteTenant(f.a.tenantId)
        } else {
          const res = await (async () => {
            const envSpy = jest.replaceProperty(process, 'env', { ...process.env, DATABASE_URL_ADMIN: 'pglite-test-double' })
            try {
              return await DELETE(new NextRequest('https://example.test/api/account/companies', {
                method: 'DELETE',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ tenantId: f.a.tenantId, password }),
              }))
            } finally {
              envSpy.restore()
            }
          })()
          ok = res.ok
          if (!ok) deleteErr = new Error(`DELETE failed (${res.status}): ${await res.text()}`)
        }
      } catch (err) {
        deleteErr = err
        ok = false
      }
      const obs = (await f.pg.query<{ seen: boolean; bad: boolean }>(
        'SELECT (SELECT is_called FROM t007_seen_seq) AS seen, (SELECT is_called FROM t007_bad_seq) AS bad',
      )).rows[0]
      if (obs?.bad) {
        const msg = deleteErr instanceof Error ? deleteErr.message : String(deleteErr)
        throw new Error(`T007 order violation: ${child} remained before ${parent} delete` + (deleteErr !== undefined ? ` (${msg})` : ''))
      }
      if (deleteErr !== undefined) throw deleteErr
      expect(ok).toBe(true)
      expect(obs?.seen).toBe(true)
      expect((await f.pg.query(`SELECT 1 FROM ${child} WHERE tenant_id = $1 OR ${fk} = $2`, [f.a.tenantId, parentA])).rows).toHaveLength(0)
      expect((await f.pg.query(`SELECT 1 FROM ${parent} WHERE id = $1`, [parentA])).rows).toHaveLength(0)
      expect((await f.pg.query(`SELECT * FROM ${child} WHERE tenant_id = $1`, [f.b.tenantId])).rows).toEqual(bChildBefore)
      expect((await f.pg.query(`SELECT * FROM ${parent} WHERE id = $1`, [parentB])).rows).toEqual(bParentBefore)
    })
  })
})
