/** @jest-environment node */
import { coordinateWindow, validateWindow } from '../windows'
import { attendanceFixture, calendar, signingFixture, type Fixture } from '@/lib/attendance/test-support/fixtures'
import { validatePunch } from '../punch-policy'
import { reading, seedAreas } from '../test-support/attendance-controls'
import { signToken } from '../token'
jest.mock('server-only', () => ({}), { virtual: true })

let f: Fixture
beforeAll(async () => { f = await attendanceFixture() }, 120000)
afterAll(async () => { await f?.pg.close() })
import { withTenantTransaction } from '@/lib/db/tenant-context'
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => f.pool }))
beforeAll(() => { process.env.DATABASE_APP_ROLE = 'app_user' })

function windowFor(branchId:string, source:'display'|'manual' = 'display') {
  return withTenantTransaction(f.a.session(f.a.activityManager),tx => coordinateWindow(tx,f.a.tenantId,branchId,source))
}

test('first manual window uses default epoch alignment, shared by displays without signing', async () => {
  const { a,setTime } = f
  await setTime('2026-12-12T20:05:12.400Z')
  const first = await windowFor(a.branchId,'manual')
  expect(first.windowStart % 30).toBe(0)
  expect(first.windowSeconds).toBe(30)
  expect(first.windowEnd - first.windowStart).toBe(30)
  expect(await windowFor(a.branchId)).toMatchObject(first)
  expect(await windowFor(a.branchId)).toMatchObject(first)
})

test.each([[30,45],[30,60],[45,30],[45,60],[60,30],[60,45]])('duration %i to %i retains boundaries and audit', async (from,to) => {
  const { a,pg,setTime } = f
  await pg.query(`insert into attendance_qr_settings (rotation_seconds,tenant_id,branch_id) values ($1,$2,$3)
    on conflict (tenant_id,branch_id) where branch_id is not null do update
    set rotation_seconds=excluded.rotation_seconds,current_window_start=null,current_window_seconds=null`,
  [from,a.tenantId,a.branchId])
  await setTime('2026-12-12T20:06:00Z')
  const before = await windowFor(a.branchId)
  expect(before.windowSeconds).toBe(from)
  await pg.query(`update attendance_qr_settings set rotation_seconds=$1,updated_by=$2,updated_at='2026-01-01Z'
    where tenant_id=$3 and branch_id=$4`,[to,a.manager,a.tenantId,a.branchId])
  const at = (ms:number) => setTime(new Date(before.windowEnd * 1000 + ms).toISOString())
  await at(-1)
  const active = await windowFor(a.branchId,'manual')
  expect(active.windowStart).toBe(before.windowStart)
  expect(active.windowSeconds).toBe(from)
  const check = () => withTenantTransaction(a.session(),tx => validateWindow(tx,a.tenantId,a.branchId,before))
  await expect(check()).resolves.toMatchObject({ windowSeconds:from })
  await at(0)
  await expect(check()).rejects.toThrow('QR_EXPIRED')
  expect(await windowFor(a.branchId)).toMatchObject({ windowStart:before.windowEnd, windowSeconds:to })
  expect((await pg.query(`select updated_by,rotation_seconds,updated_at from attendance_qr_settings
    where tenant_id=$1 and branch_id=$2`,[a.tenantId,a.branchId])).rows)
    .toEqual([{ updated_by:a.manager, rotation_seconds:to, updated_at:new Date('2026-01-01Z') }])
})

test('inheritance, regression, missing window and continuity across Dubai midnight', async () => {
  const { pg,a,setTime } = f
  await setTime('2026-12-12T19:59:55Z')
  await expect(withTenantTransaction(a.session(),tx => validateWindow(tx,a.tenantId,a.second,{
    windowStart:0,windowEnd:30,windowSeconds:30,
  }))).rejects.toThrow('QR_NOT_CURRENT')
  await pg.query(`insert into attendance_qr_settings(tenant_id,rotation_seconds) values ($1,45)
    on conflict (tenant_id) where branch_id is null do update set rotation_seconds=45`,[a.tenantId])
  await pg.query(`insert into attendance_qr_settings(tenant_id,branch_id,current_window_start,current_window_seconds)
    values ($1,$2,'2026-12-12 19:59:20Z',30)`,[a.tenantId,a.second])
  const w = await windowFor(a.second,'manual')
  expect(w.windowSeconds).toBe(45)
  await setTime('2026-12-12T20:00:00Z')
  expect((await windowFor(a.second)).windowStart).toBe(w.windowStart)
  await setTime('2026-12-12T19:59:49.999Z')
  await expect(windowFor(a.second)).rejects.toThrow('CLOCK_UNAVAILABLE')
})

test('real policy uses the tenant fallback across DST, sharing a manual window with a signed scan', async () => {
  const { b, setTime } = f
  const { tenantId, branchId, employee, manager } = b
  const session = b.session(manager)
  const onVerified = jest.fn()
  const correction = { session, actorId: manager, subjectId: employee, branchId,
    action: 'clock_in' as const, source: 'manual' as const }
  for (const [earlier, later] of [calendar.spring, calendar.fall]) {
    await setTime(later)
    expect(await validatePunch({ ...correction, stage: 'admit' })).toEqual({ ok: true })
    const occurredAt = new Date(earlier)
    const result = await withTenantTransaction(session, tx =>
      validatePunch({ ...correction, tx, stage: 'write', occurredAt, onVerified }))
    expect(result).toEqual({ ok: true })
    expect(onVerified).toHaveBeenLastCalledWith(expect.objectContaining({
      occurredAt, recordedAt: new Date(later), timeZone: 'America/New_York', signingKeyId: null,
    }))
  }
  const env = signingFixture()
  Object.assign(process.env, env)
  const window = await withTenantTransaction(session, tx => coordinateWindow(tx, tenantId, branchId, 'display'))
  const token = signToken({ ...window, tenantId, branchId })
  const scan = { session: b.session(), actorId: employee, subjectId: employee, branchId,
    action: 'clock_in' as const, source: 'qr' as const, token }
  await seedAreas(f.pg, b)
  const sample = reading(f.now())
  const verify = () => withTenantTransaction(scan.session, tx =>
    validatePunch({ ...scan, tx, stage: 'write', reading: sample, onVerified }))
  expect(await verify()).toEqual({ ok: true })
  expect(onVerified).toHaveBeenLastCalledWith(expect.objectContaining({
    windowStart: window.windowStart, signingKeyId: 'first', tokenVersion: 1, areaVersion: 1,
  }))
  await setTime(new Date(window.windowEnd * 1000).toISOString())
  expect(await verify()).toEqual({ ok: false, status: 409, code: 'QR_EXPIRED' })
})

test.each([30,45,60])('20 consecutive %i second windows across operators and manual establishment',async seconds=>{
  const {pg,a,setTime} = f
  const {tenantId,branchId} = a
  await pg.query(`update attendance_qr_settings set rotation_seconds=$1,current_window_start=null,current_window_seconds=null
    where tenant_id=$2 and branch_id=$3`,[seconds,tenantId,branchId])
  let start = Date.parse('2026-12-15T00:00:00Z')/1000
  for (let i=0;i<20;i++) {
    await setTime(new Date(start*1000).toISOString())
    const issued = await windowFor(branchId,i===0?'manual':'display')
    expect(issued).toMatchObject({windowStart:start,windowEnd:start+seconds,windowSeconds:seconds})
    const second = await withTenantTransaction(a.session(a.owner),tx=>coordinateWindow(tx,tenantId,branchId,'display'))
    expect(second).toEqual(issued)
    const verify = () => withTenantTransaction(a.session(),tx=>validateWindow(tx,tenantId,branchId,issued))
    await expect(verify()).resolves.toMatchObject({windowStart:start})
    start += seconds
    await setTime(new Date(start*1000).toISOString())
    await expect(verify()).rejects.toThrow('QR_EXPIRED')
  }
},60000)
