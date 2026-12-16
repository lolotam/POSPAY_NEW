/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { fixture, login, challenge, request, result, scan } from '@/lib/attendance/test-support/routes'
import { payroll, reading } from '@/lib/attendance/test-support/attendance-controls'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { lockAttendancePeriods, lockPayrollPeriods, periodsProtected, payrollRunProtected } from '@/lib/attendance/period-protection'
import { authWithCompany } from '@/lib/auth'
import { POST as clock } from '../attendance/clock/route'
import { PUT as saveArea } from '../attendance/area/route'
import { PUT as policy } from '../attendance/policy/route'
import { PUT as settings } from '../attendance/settings/route'
import { GET as decide, PUT as grant } from '../attendance/past-grants/route'
import { POST as create } from '../payroll-runs/route'
import { POST as cancel } from '../payroll-runs/[id]/cancel/route'
import { POST as processRun } from '../payroll-runs/[id]/process/route'
import { POST as submit } from '../salary-slips/[id]/submit/route'

jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: async () => null }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

beforeAll(async () => {
  const { pg, a } = fixture
  await payroll(pg, a)
  await pg.exec(`CREATE FUNCTION verify_writer() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF current_user <> 'app_user' THEN RAISE EXCEPTION 'unexpected writer'; END IF;
      RETURN NEW;
    END $$`)
  for (const table of ['attendance_records', 'attendance_window_consumptions', 'attendance_policies',
    'attendance_qr_settings', 'attendance_past_grants', 'attendance_areas', 'payroll_runs', 'salary_slips']) {
    await pg.exec('CREATE TRIGGER verify_writer BEFORE INSERT OR UPDATE ON ' + table +
      ' FOR EACH ROW EXECUTE FUNCTION verify_writer()')
  }
  await pg.exec('SET ROLE app_user')
})

test('app_user saves policy and rotation, grants and decides correction rights', async () => {
  const { a } = fixture
  login(a, a.owner)
  const put = (body: object) => request('PUT', body, randomUUID())
  await result(await settings(put({ scope: 'branch', branchId: a.branchId, rotationSeconds: 45 })))
  for (const expectedVersion of [0, 1]) {
    await result(await policy(put({ expectedVersion, graceMinutes: expectedVersion })))
    const enabled = !expectedVersion
    await result(await grant(put({ userId: a.employee, expectedVersion, enabled })))
    expect(await result(await decide(request('GET', undefined, undefined, '?userId=' + a.employee))))
      .toMatchObject({ enabled, effective: enabled })
  }
})

test('app_user opens and closes an interval under the real settings and employee locks', async () => {
  const { a } = fixture
  login(a, a.manager)
  for (const expectedVersion of [0, 1]) {
    await result(await saveArea(request('PUT', { branchId: a.branchId, expectedVersion, latitude: 1, longitude: 2,
      radiusM: 100 + expectedVersion }, randomUUID())))
  }
  login(a)
  const { id } = await result(await clock(scan(await challenge(a), undefined, undefined, reading())))
  const later = '2026-12-12T20:07:00Z'
  await fixture.setTime(later)
  expect(await result(await clock(scan(await challenge(a), id, undefined, reading(later)))))
    .toMatchObject({ id, status: 'clocked_out' })
})

test('app_user takes both period barriers and checks populated payroll rows', async () => {
  const { a } = fixture
  for (const lock of [lockAttendancePeriods, lockPayrollPeriods]) {
    await withTenantTransaction(a.session(a.owner), async tx => {
      expect((await tx.execute(sql`SELECT current_user AS actor`)).rows).toEqual([{ actor: 'app_user' }])
      await lock(tx, a.tenantId)
      await tx.execute(sql`SELECT id FROM payroll_runs WHERE tenant_id=${a.tenantId} FOR UPDATE`)
      await tx.execute(sql`SELECT id FROM salary_slips WHERE tenant_id=${a.tenantId} FOR SHARE`)
      expect(await periodsProtected(tx, a.tenantId, a.employee, [{ from: '2026-11-30', to: '2026-12-01' }])).toBe(false)
      expect(await payrollRunProtected(tx, a.tenantId, { payrollYear: 2026, payrollMonth: 12 }, [a.employee])).toBe(false)
    })
  }
})

test('app_user creates and cancels a payroll run', async () => {
  const { a } = fixture
  jest.mocked(authWithCompany).mockResolvedValue({
    user: { ...a.session(a.owner).user, role: 'owner' },
  } as Awaited<ReturnType<typeof authWithCompany>>)
  const response = await create(request('POST', { payrollMonth: 8, payrollYear: 2026, departments: ['Support'] }))
  expect(response.status).toBe(200)
  const id = await withTenantTransaction(a.session(a.owner), async tx =>
    (await tx.execute<{ id: string }>(sql`SELECT id FROM payroll_runs WHERE tenant_id=${a.tenantId} AND payroll_month=8`)).rows[0].id)
  const cancelled = await cancel(request('POST', { cancellationReason: 'Approved reversal' }), { params: Promise.resolve({ id }) })
  expect(cancelled?.status).toBe(200)
})

test('app_user executes payroll process and salary submit row locks, then attendance sees protection', async () => {
  const { a } = fixture
  const session = a.session(a.owner)
  jest.mocked(authWithCompany).mockResolvedValue({
    user: { ...session.user, role: 'owner' },
  } as Awaited<ReturnType<typeof authWithCompany>>)
  const [run, slip] = await withTenantTransaction(session, async tx => [
    (await tx.execute<{ id: string }>(sql`SELECT id FROM payroll_runs WHERE tenant_id=${a.tenantId} AND payroll_month=11`)).rows[0],
    (await tx.execute<{ id: string }>(sql`SELECT id FROM salary_slips WHERE tenant_id=${a.tenantId} AND user_id=${a.employee}`)).rows[0],
  ])
  expect((await processRun(request('POST', {}), { params: Promise.resolve(run) }))?.status).toBe(200)
  expect((await submit(request('POST', {}), { params: Promise.resolve(slip) })).status).toBe(200)
  await withTenantTransaction(session, async tx => {
    await lockAttendancePeriods(tx, a.tenantId)
    for (const day of ['2026-11-30', '2026-12-01']) {
      expect(await periodsProtected(tx, a.tenantId, a.employee, [{ from: day, to: day }])).toBe(true)
    }
  })
})
