/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { fixture as f, challenge, login, request, result, setupCheckedScans } from '@/lib/attendance/test-support/routes'
import { GET } from '../my/attendance/route'
import { POST } from '../attendance/clock/route'

const scan = setupCheckedScans()

test('clock out needs the expected open interval', async () => {
  login(f.a)
  const qr = await challenge(f.a)
  await result(await POST(request('POST', { ...qr, action: 'clock_out' })), 400)
  expect((await result(await POST(scan(qr, randomUUID())), 409)).code).toBe('NO_OPEN_ATTENDANCE')
})

test('retail interval, QR and branch isolation in both directions before conditional closure', async () => {
  const companies = [f.a, f.b]
  const ids: string[] = []
  for (const c of companies) {
    login(c, c.companyUser)
    const { id } = await result(await POST(scan(await challenge(c, c.shop))))
    ids.push(id)
    expect((await result(await GET(request('GET')))).openAttendance.id).toBe(id)
  }
  await f.setTime('2026-12-12T20:06:00Z')
  for (const [index, c] of companies.entries()) {
    const other = companies[1 - index]
    const id = ids[index]
    login(c, c.companyUser)
    const qr = await challenge(c, c.shop)
    const foreign = await challenge(other, other.shop)
    await result(await POST(scan(foreign, id)), 404)
    await result(await POST(scan({ ...foreign, branchId: c.shop }, id)), 400)
    expect((await result(await POST(scan(qr, ids[1 - index])), 409)).code).toBe('ATTENDANCE_CHANGED')
    expect((await result(await POST(scan(await challenge(c), id)), 409)).code).toBe('BRANCH_MISMATCH')
    login(c, c.employee)
    expect((await result(await POST(scan(await challenge(c), id)), 409)).code).toBe('NO_OPEN_ATTENDANCE')
    login(c, c.companyUser)
    expect(JSON.stringify(await result(await GET(request('GET'))))).not.toContain(ids[1 - index])
  }
  for (const [index, c] of companies.entries()) {
    login(c, c.companyUser)
    const id = ids[index]
    const rows = () => f.pg.query('select id, clock_out_at from attendance_records where tenant_id=$1 and user_id=$2', [c.tenantId, c.companyUser])
    expect((await rows()).rows).toEqual([{ id, clock_out_at: null }])
    expect(await result(await POST(scan(await challenge(c, c.shop), id)))).toMatchObject({ id, status: 'clocked_out', action: 'clock_out' })
    expect((await rows()).rows).toEqual([{ id, clock_out_at: new Date('2026-12-12T20:06Z') }])
    expect((await f.pg.query('select source from attendance_window_consumptions where tenant_id=$1 and attendance_id=$2',
      [c.tenantId, id])).rows).toEqual([{ source: 'qr' }, { source: 'qr' }])
  }
  await f.setTime('2026-12-12T20:07:00Z')
  login(f.b, f.b.companyUser)
  expect((await result(await POST(scan(await challenge(f.b, f.b.shop), ids[1])), 409)).code).toBe('NO_OPEN_ATTENDANCE')
})
