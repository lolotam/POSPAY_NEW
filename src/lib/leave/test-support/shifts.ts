import type { LeaveFixture } from './leave-overtime'
import { login, request } from './routes'
import { PUT } from '@/app/api/attendance/shifts/route'
import { POST as preview } from '@/app/api/attendance/roster/preview/route'
import { POST as publish } from '@/app/api/attendance/roster/route'

export async function shift(f: LeaveFixture, date: string, user: string = f.a.employee, branchId: string = f.a.branchId, actor = f.a.owner) {
  const { a, pg } = f
  await pg.query('insert into attendance_policies(tenant_id,updated_by,version,grace_minutes) values ($1,$2,1,0) on conflict do nothing', [a.tenantId, a.owner])
  login(f, actor)
  const response = await PUT(request({ branchId, name: 'Night ' + date, startTime: '20:00', endTime: '02:00', retired: false, expectedVersion: 0 }))
  expect(response.status).toBe(200)
  const { definitionId } = await response.json()
  const body = { action: 'publish', definitionId, definitionVersion: 1, date, userIds: [user], branchId }
  return { plan: () => preview(request(body)), commit: (previewRevision: string) => publish(request({ ...body, previewRevision })) }
}
export async function publishNight(f: LeaveFixture, date: string, user?: string, branch?: string) {
  const change = await shift(f, date, user, branch)
  const plan = await change.plan()
  expect(plan.status).toBe(200)
  const result = await change.commit((await plan.json()).previewRevision)
  expect(result.status).toBe(200)
  return (await result.json()).occurrenceIds[0] as string
}
