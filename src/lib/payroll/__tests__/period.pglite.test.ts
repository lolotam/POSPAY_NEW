/** @jest-environment node */
import {randomUUID} from 'node:crypto'
import {fixture} from '@/lib/attendance/test-support/routes'
import {seedMonthlyEmployee, seedOver50PeriodIdentities, seedSupportEmployees, transferEmployeeBranch} from '../test-support/fixtures'
import {controls} from '@/lib/attendance/test-support/attendance-controls'
import {readPayrollPeriod, type Reference} from '@/lib/leave/period-facts'
import type {PeriodQuery} from '@/lib/validation/schemas/leave'
import {AbortWrite} from '@/lib/idempotency/server'
import {withTenantTransaction} from '@/lib/db/tenant-context'
import {lockPayrollPeriods} from '@/lib/attendance/period-protection'
import {NextResponse} from 'next/server'
import {collectPeriodSlice, readLockedPeriodSlice, previewPeriodSlice, planSliceReplacement, classifyPeriodSlice} from '../period'

type Page = Awaited<ReturnType<typeof readPayrollPeriod>>
type Row = Page['rows'][number]

const uid = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const altRev = (v: string, d = '2') => (v.endsWith(d) ? v.slice(0, -1) + '3' : v.slice(0, -1) + d)
const abort = (code: string, status: number) => new AbortWrite(NextResponse.json({code}, {status}))
const mkLeave = (dateId: string, requestId: string, paid: boolean): NonNullable<Row['leave']> => ({
  requestId, version: 1, typeId: paid ? uid(91) : uid(92), paid, state: 'approved', dateId,
})

describe('payroll period slice', () => {
  let session: ReturnType<typeof fixture.a.session>
  let query: PeriodQuery, emptyQuery: PeriodQuery
  let aProfile = '', bProfile = ''
  let baseline: Page, empty: Page, base: Row
  let prevNextAuthSecret: string | undefined

  const row = (over: Partial<Row> = {}): Row => ({
    ...base, previousRevision: null, disposition: 'worked', tombstone: false, state: 'complete', complete: true,
    conflict: false, pending: false, provisional: false, workedOnLeave: false, unresolvedVisitIds: [], visits: [],
    units: 0, leave: null, decisionId: null, sourceRevision: null, proposedMinutes: null, approvedMinutes: 0, overtimeStatus: null, ...over,
  })
  const missing = (id: string, over: Partial<Row> = {}): Row => row({
    id, occurrenceId: id.replace('-8000-', '-9000-'), disposition: 'possible_absence', state: 'missing', complete: false,
    workedMinutes: null, workedUs: null, gapsUs: null, visits: [], workedOnLeave: false, units: 0, ...over,
  })
  const page = (rows: Row[], over: Partial<Page> = {}): Page => ({...empty, ...over, rows})
  const locked = (employeeProfileId: string, q: PeriodQuery = query) => withTenantTransaction(session, async (tx) => {
    await lockPayrollPeriods(tx, fixture.a.tenantId)
    return readLockedPeriodSlice(tx, session, {...q, employeeProfileId})
  })
  const captureAbort = async (run: () => Promise<unknown>) => {
    let caught: unknown
    try {
      await run()
    } catch (err) {
      caught = err
    }
    expect(caught).toBeInstanceOf(AbortWrite)
    if (!(caught instanceof AbortWrite)) throw new Error('expected AbortWrite')
    return caught
  }

  beforeAll(async () => {
    prevNextAuthSecret = process.env.NEXTAUTH_SECRET
    if (!process.env.NEXTAUTH_SECRET) {
      process.env.NEXTAUTH_SECRET = 'test-payroll-period-cursor-secret'
    }
    const seeded = await seedSupportEmployees(fixture)
    await controls(fixture.pg, fixture.a)
    aProfile = seeded.a.profileId
    bProfile = seeded.b.profileId
    session = fixture.a.session(fixture.a.owner)
    query = {from: '2026-11-30', to: '2026-11-30', userId: fixture.a.employee, pageSize: 1}
    emptyQuery = {...query, from: '2026-12-01', to: '2026-12-01'}
    baseline = await readPayrollPeriod(session, query, [])
    base = baseline.rows[0]
    empty = await readPayrollPeriod(session, emptyQuery, [])
  })

  afterAll(() => {
    if (prevNextAuthSecret === undefined) {
      delete process.env.NEXTAUTH_SECRET
    } else {
      process.env.NEXTAUTH_SECRET = prevNextAuthSecret
    }
  })

  test('reads real overnight baseline and empty Dec 1', () => {
    expect(baseline.nextCursor).toBeNull()
    expect(baseline.unresolved).toEqual([])
    expect(baseline.rows).toHaveLength(1)
    expect(base.workingDate).toBe('2026-11-30')
    expect(base.zone).toBeTruthy()
    expect(baseline.aggregateZone).toBeTruthy()
    expect([baseline.totals.workedMinutes, baseline.totals.scheduledMinutes]).toEqual([300, 480])
    expect([empty.rows, empty.unresolved, empty.nextCursor]).toEqual([[], [], null])
  })

  test('reads locked own slice', async () => {
    const own = await locked(aProfile)
    expect(own.nextCursor).toBeNull()
    expect(own.rows.map((r) => r.id)).toEqual([base.id])
    expect([own.totals.workedMinutes, own.totals.scheduledMinutes]).toEqual([300, 480])
  })

  test('refuses locked foreign nonempty slice', async () => {
    const err = await captureAbort(() => locked(bProfile, query))
    expect(err.response.status).toBe(404)
  })

  test('refuses locked foreign empty slice', async () => {
    const err = await captureAbort(() => locked(bProfile, emptyQuery))
    expect(err.response.status).toBe(404)
  })

  test('paginates unresolved-only page with fixed query and single totals', async () => {
    const previous: Reference[] = [{id: base.id, revision: base.revision}]
    const unres = row({id: uid(10), occurrenceId: null, scheduledMinutes: null, workedMinutes: null, workedUs: null, gapsUs: null, disposition: 'unresolved', tombstone: false, state: null, complete: false, unresolvedVisitIds: [uid(11)], units: 0})
    const worked = row({id: uid(12)})
    const totals = {units: 0, possibleAbsences: 0, approvedMinutes: 0, workedMinutes: 300, scheduledMinutes: 480}
    const calls: Array<{q: PeriodQuery, prev: Reference[]}> = []
    const res = await collectPeriodSlice(async (q, prev) => {
      calls.push({q: {...q}, prev: [...prev]})
      return calls.length === 1
        ? page([], {unresolved: [unres], totals, nextCursor: 'cursor-2'})
        : page([worked], {unresolved: [], totals, nextCursor: null})
    }, query, previous, {maxRestarts: 1})
    expect(calls).toHaveLength(2)
    expect(calls[0]).toEqual({q: query, prev: previous})
    expect(calls[1]).toEqual({q: {...query, cursor: 'cursor-2'}, prev: previous})
    expect(res.nextCursor).toBeNull()
    expect(res.rows.map((r) => r.id)).toEqual([worked.id])
    expect(res.unresolved.map((r) => r.id)).toEqual([unres.id])
    expect(res.totals).toEqual(totals)
  })

  test('restarts on 409 dropping abandoned IDs', async () => {
    const previous: Reference[] = [{id: base.id, revision: base.revision}]
    const calls: Array<{cursor: string | null | undefined, prev: Reference[]}> = []
    const res = await collectPeriodSlice(async (q, prev) => {
      calls.push({cursor: q.cursor, prev: [...prev]})
      if (calls.length === 1) return page([row({id: uid(20)})], {nextCursor: 'c-1'})
      if (calls.length === 2) throw abort('PERIOD_CHANGED', 409)
      return page([row({id: uid(21)})], {nextCursor: null})
    }, query, previous, {maxRestarts: 1})
    expect(calls).toEqual([
      {cursor: undefined, prev: previous},
      {cursor: 'c-1', prev: previous},
      {cursor: undefined, prev: previous},
    ])
    expect([res.nextCursor, res.rows.map((r) => r.id)]).toEqual([null, [uid(21)]])
  })

  test('fails closed on persistent 409 PERIOD_CHANGED', async () => {
    let n409 = 0
    const err = await captureAbort(() => collectPeriodSlice(async () => {
      n409 += 1
      if (n409 % 2 === 1) return page([row({id: uid(22)})], {nextCursor: 'c-' + n409})
      throw abort('PERIOD_CHANGED', 409)
    }, query, [], {maxRestarts: 1}))
    expect(err.response.status).toBe(409)
    await expect(err.response.json()).resolves.toEqual({code: 'PERIOD_CHANGED'})
    expect(n409).toBe(4)
  })

  test('fails closed on 400 INVALID_CURSOR', async () => {
    let n400 = 0
    const err = await captureAbort(() => collectPeriodSlice(async () => {
      n400 += 1
      if (n400 === 1) return page([row({id: uid(23)})], {nextCursor: 'bad'})
      throw abort('INVALID_CURSOR', 400)
    }, query, [], {maxRestarts: 1}))
    expect(err.response.status).toBe(400)
    await expect(err.response.json()).resolves.toEqual({code: 'INVALID_CURSOR'})
    expect(n400).toBe(2)
  })

  test('fails closed on 403 FORBIDDEN', async () => {
    let n403 = 0
    const err = await captureAbort(() => collectPeriodSlice(async () => {
      n403 += 1
      throw abort('FORBIDDEN', 403)
    }, query, [], {maxRestarts: 1}))
    expect(err.response.status).toBe(403)
    await expect(err.response.json()).resolves.toEqual({code: 'FORBIDDEN'})
    expect(n403).toBe(1)
  })

  test('fails closed on 403 FORBIDDEN after first page', async () => {
    const cursors: Array<string | null | undefined> = []
    let n403 = 0
    const err = await captureAbort(() => collectPeriodSlice(async (q) => {
      n403 += 1
      cursors.push(q.cursor)
      if (n403 === 1) return page([row({id: uid(24)})], {nextCursor: 'c-2'})
      throw abort('FORBIDDEN', 403)
    }, query, [], {maxRestarts: 1}))
    expect(err.response.status).toBe(403)
    await expect(err.response.json()).resolves.toEqual({code: 'FORBIDDEN'})
    expect(cursors).toEqual([undefined, 'c-2'])
    expect(n403).toBe(2)
  })

  test('plans removals for disappeared IDs and tombstones with order-safe digest', () => {
    const rev2 = altRev(base.revision, '2')
    const rev3 = altRev(base.revision, '4')
    const r1 = row({id: uid(31), revision: base.revision, previousRevision: null})
    const r2 = row({id: uid(32), revision: rev2, previousRevision: null})
    const dead = row({id: uid(34), disposition: 'removed', tombstone: true, state: null, complete: false})
    const plan = planSliceReplacement([r1.id, uid(33), dead.id], page([r1, dead]))
    expect(plan.removeIds).toEqual(expect.arrayContaining([uid(33), dead.id]))
    expect(plan.removeIds).not.toContain(r1.id)
    expect(plan.removeIds).toHaveLength(2)
    const asOf = '2026-12-01T00:00:00.000Z'
    const d1 = planSliceReplacement([r1.id, r2.id], page([r1, r2], {asOf})).digest
    const d2 = planSliceReplacement([r1.id, r2.id], page([row({...r2, previousRevision: base.revision}), row({...r1, previousRevision: rev2})], {asOf: '2026-12-02T00:00:00.000Z'})).digest
    const d3 = planSliceReplacement([r1.id, r2.id], page([row({...r1, revision: rev3}), r2], {asOf})).digest
    expect(d2).toBe(d1)
    expect(d3).not.toBe(d1)
  })

  const zero = {approvedOvertimeMinutes: 0, unpaidUnits: 0, paidUnits: 0, confirmedAbsenceDates: []}
  const unresolvedVisit = () => row({id: uid(46), workingDate: '2026-12-03', occurrenceId: null, scheduledMinutes: null, workedMinutes: null, workedUs: null, gapsUs: null, disposition: 'unresolved', state: null, complete: false, conflict: true, unresolvedVisitIds: [uid(47)], units: 0})

  test('classifies no evidence', () => {
    expect(classifyPeriodSlice(empty, [])).toEqual(zero)
  })

  test('classifies confirmation and withheld absence', () => {
    const miss = missing(uid(40))
    expect(classifyPeriodSlice(page([miss]), [])).toEqual(zero)
    expect(classifyPeriodSlice(page([miss]), [miss.id])).toEqual({...zero, confirmedAbsenceDates: ['2026-11-30']})
  })

  test('classifies conflicting branches', () => {
    const ambig = [missing(uid(41), {branchId: base.branchId}), row({id: uid(42), branchId: uid(99), disposition: 'worked', state: 'complete'})]
    expect(classifyPeriodSlice(page(ambig), [uid(41)])).toEqual(zero)
  })

  test('classifies provisional, pending, and conflicting rows', () => {
    const gated = [
      missing(uid(43), {provisional: true}),
      missing(uid(44), {workingDate: '2026-12-01', pending: true}),
      missing(uid(45), {workingDate: '2026-12-02', conflict: true}),
    ]
    const unres = unresolvedVisit()
    expect(classifyPeriodSlice(page(gated, {unresolved: [unres]}), [uid(43), uid(44), uid(45), uid(46)])).toEqual(zero)
  })

  test('classifies unmatched visit', () => {
    const unres = unresolvedVisit()
    const cleanOnUnresDate = missing(uid(48), {workingDate: '2026-12-03'})
    expect(classifyPeriodSlice(page([cleanOnUnresDate]), [cleanOnUnresDate.id])).toEqual({...zero, confirmedAbsenceDates: ['2026-12-03']})
    expect(classifyPeriodSlice(page([cleanOnUnresDate], {unresolved: [unres]}), [cleanOnUnresDate.id])).toEqual(zero)
  })

  test('classifies deduped leave', () => {
    const leaves = [
      missing(uid(60), {disposition: 'covered', units: 1, leave: mkLeave(uid(51), uid(50), true)}),
      missing(uid(61), {disposition: 'covered', units: 1, leave: mkLeave(uid(51), uid(50), true)}),
      missing(uid(62), {workingDate: '2026-12-01', disposition: 'covered', units: 1, leave: mkLeave(uid(52), uid(53), false)}),
      missing(uid(63), {workingDate: '2026-12-01', disposition: 'covered', units: 1, leave: mkLeave(uid(52), uid(53), false)}),
      row({id: uid(64), workingDate: '2026-12-02', occurrenceId: null, scheduledMinutes: null, workedMinutes: null, workedUs: null, gapsUs: null, state: null, complete: false, disposition: 'covered', units: 1, leave: mkLeave(uid(54), uid(55), true)}),
    ]
    expect(classifyPeriodSlice(page(leaves), [])).toEqual({...zero, paidUnits: 2, unpaidUnits: 1})
  })

  test('classifies effective and blocked OT', () => {
    const ot = [
      row({id: uid(70), occurrenceId: uid(100), decisionId: uid(80), sourceRevision: base.sourceRevision, proposedMinutes: 60, approvedMinutes: 60, overtimeStatus: 'approved'}),
      row({id: uid(71), workingDate: '2026-12-01', occurrenceId: uid(101), decisionId: uid(81), sourceRevision: base.sourceRevision, proposedMinutes: 90, approvedMinutes: 40, overtimeStatus: 'partial'}),
      row({id: uid(72), workingDate: '2026-12-02', occurrenceId: uid(102), decisionId: uid(82), sourceRevision: base.sourceRevision, proposedMinutes: 60, approvedMinutes: 60, overtimeStatus: 'blocked'}),
      row({id: uid(73), workingDate: '2026-12-03', occurrenceId: uid(103), decisionId: uid(83), sourceRevision: base.sourceRevision, proposedMinutes: 60, approvedMinutes: 60, overtimeStatus: 'superseded'}),
      row({id: uid(74), workingDate: '2026-12-04', occurrenceId: uid(104), decisionId: null, sourceRevision: base.sourceRevision, proposedMinutes: 60, approvedMinutes: 60, overtimeStatus: 'approved'}),
    ]
    expect(classifyPeriodSlice(page(ot, {totals: {...empty.totals, approvedMinutes: 100, workedMinutes: 300, scheduledMinutes: 480}}), [])).toEqual({...zero, approvedOvertimeMinutes: 100})
    expect(classifyPeriodSlice(page([ot[2]], {totals: {...empty.totals, approvedMinutes: 60, workedMinutes: 300, scheduledMinutes: 480}}), [])).toEqual(zero)
    expect(classifyPeriodSlice(page([ot[3]], {totals: {...empty.totals, approvedMinutes: 60, workedMinutes: 300, scheduledMinutes: 480}}), [])).toEqual(zero)
    expect(classifyPeriodSlice(page([ot[4]], {totals: {...empty.totals, approvedMinutes: 60, workedMinutes: 300, scheduledMinutes: 480}}), [])).toEqual(zero)
  })

  test('reflects real SQL past correction revision and proposed minutes', async () => {
    await fixture.pg.query(
      "update attendance_past_corrections set end_at='2026-12-01 08:00Z',end_local_time='08:00' where tenant_id=$1 and user_id=$2",
      [fixture.a.tenantId, fixture.a.employee],
    )
    const revised = await collectPeriodSlice((q, prev) => readPayrollPeriod(session, q, prev), query, [{id: base.id, revision: base.revision}], {maxRestarts: 1})
    expect([revised.nextCursor, revised.rows.length]).toEqual([null, 1])
    expect(revised.rows[0].id).toBe(base.id)
    expect(revised.rows[0].revision).not.toBe(base.revision)
    expect([revised.rows[0].previousRevision, revised.rows[0].proposedMinutes]).toEqual([base.revision, 60])
  })

  test('paginates real >50-identity period slice identically for preview and locked reads', async () => {
    const seeded = await seedOver50PeriodIdentities(fixture, fixture.a, {year: 2026, month: 10, count: 56})
    const q: PeriodQuery = {from: seeded.from, to: seeded.to, userId: seeded.userId, pageSize: 50}
    const firstPage = await readPayrollPeriod(session, q, [])
    expect(firstPage.nextCursor).not.toBeNull()
    expect(firstPage.rows).toHaveLength(50)
    expect(firstPage.unresolved).toEqual([])

    const preview = await previewPeriodSlice(session, q)
    const lockedSlice = await locked(seeded.profileId, q)
    const expectedIds = [...seeded.occurrenceIds].sort()
    const previewOccIds = preview.rows.map((r) => r.occurrenceId).sort()
    const lockedOccIds = lockedSlice.rows.map((r) => r.occurrenceId).sort()

    expect(preview.nextCursor).toBeNull()
    expect(lockedSlice.nextCursor).toBeNull()
    expect(preview.unresolved).toEqual([])
    expect(lockedSlice.unresolved).toEqual([])
    expect(preview.rows).toHaveLength(56)
    expect(lockedSlice.rows).toHaveLength(56)
    expect(new Set(previewOccIds).size).toBe(56)
    expect(previewOccIds).toEqual(expectedIds)
    expect(lockedOccIds).toEqual(expectedIds)
    expect(planSliceReplacement([], preview).digest).toBe(planSliceReplacement([], lockedSlice).digest)
  })

  test('preserves historical East attribution after East to West branch transfer', async () => {
    const userId = await fixture.a.person('cashier', fixture.a.branchId, 'active')
    const seeded = await seedMonthlyEmployee(fixture, fixture.a, {userId, department: 'Transfer'})
    const eastDefId = randomUUID()
    const westDefId = randomUUID()
    const eastOccId = randomUUID()
    const westOccId = randomUUID()
    const eastName = 'Transfer East ' + eastDefId.slice(0, 8)
    const westName = 'Transfer West ' + westDefId.slice(0, 8)

    await fixture.pg.transaction(async tx => {
      await tx.query(`select set_config('app.tenant_id', $1, true)`, [fixture.a.tenantId])
      await tx.query(
        `insert into attendance_shift_definitions (tenant_id, updated_by, version, branch_id, id, name, start_time, end_time, retired)
         values ($1, $2, 1, $3, $4, $5, '08:00', '16:00', false)`,
        [fixture.a.tenantId, fixture.a.owner, fixture.a.branchId, eastDefId, eastName],
      )
      await tx.query(
        `insert into attendance_occurrences (
           id, tenant_id, published_by, published_at, branch_id, user_id, definition_id,
           definition_version, name, working_date, end_date, time_zone, start_time, end_time,
           start_offset_minutes, end_offset_minutes, starts_at, ends_at, grace_minutes, policy_version
         ) values (
           $1, $2, $3, '2026-09-01Z', $4, $5, $6,
           1, $7, '2026-09-10', '2026-09-10', 'UTC', '08:00', '16:00',
           0, 0, '2026-09-10 08:00Z', '2026-09-10 16:00Z', 0, 1
         )`,
        [eastOccId, fixture.a.tenantId, fixture.a.owner, fixture.a.branchId, userId, eastDefId, eastName],
      )
      await tx.query(
        `insert into attendance_past_corrections (
           tenant_id, recorded_by, recorded_at, branch_id, user_id, kind,
           reason, before_results, after_results,
           start_at, start_timezone, start_local_date, start_local_time, start_offset_minutes,
           end_at, end_timezone, end_local_date, end_local_time, end_offset_minutes
         ) values (
           $1, $2, '2026-09-12Z', $3, $4, 'visit',
           'Transfer evidence', '[]', '[]',
           '2026-09-10 08:00Z', 'UTC', '2026-09-10', '08:00', 0,
           '2026-09-10 16:00Z', 'UTC', '2026-09-10', '16:00', 0
         )`,
        [fixture.a.tenantId, fixture.a.owner, fixture.a.branchId, userId],
      )
    })

    await transferEmployeeBranch(fixture, fixture.a, userId, fixture.a.branchId, fixture.a.second)

    await fixture.pg.transaction(async tx => {
      await tx.query(`select set_config('app.tenant_id', $1, true)`, [fixture.a.tenantId])
      await tx.query(
        `insert into attendance_shift_definitions (tenant_id, updated_by, version, branch_id, id, name, start_time, end_time, retired)
         values ($1, $2, 1, $3, $4, $5, '08:00', '16:00', false)`,
        [fixture.a.tenantId, fixture.a.owner, fixture.a.second, westDefId, westName],
      )
      await tx.query(
        `insert into attendance_occurrences (
           id, tenant_id, published_by, published_at, branch_id, user_id, definition_id,
           definition_version, name, working_date, end_date, time_zone, start_time, end_time,
           start_offset_minutes, end_offset_minutes, starts_at, ends_at, grace_minutes, policy_version
         ) values (
           $1, $2, $3, '2026-09-01Z', $4, $5, $6,
           1, $7, '2026-09-11', '2026-09-11', 'UTC', '08:00', '16:00',
           0, 0, '2026-09-11 08:00Z', '2026-09-11 16:00Z', 0, 1
         )`,
        [westOccId, fixture.a.tenantId, fixture.a.owner, fixture.a.second, userId, westDefId, westName],
      )
    })

    const transferred = await locked(seeded.profileId, {from: '2026-09-10', to: '2026-09-11', userId, pageSize: 50})
    expect(transferred.nextCursor).toBeNull()
    expect(transferred.unresolved).toEqual([])
    expect(transferred.rows).toHaveLength(2)
    expect(transferred.rows[0].workingDate).toBe('2026-09-10')
    expect(transferred.rows[0].branchId).toBe(fixture.a.branchId)
    expect(transferred.rows[0].occurrenceId).toBe(eastOccId)
    expect(transferred.rows[0].state).toBe('complete')
    expect(transferred.rows[0].workedMinutes).toBe(480)
    expect(transferred.rows[1].workingDate).toBe('2026-09-11')
    expect(transferred.rows[1].branchId).toBe(fixture.a.second)
    expect(transferred.rows[1].occurrenceId).toBe(westOccId)
    expect(transferred.rows[1].state).toBe('missing')
  })
})
