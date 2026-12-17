import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/pglite'
import { attendanceFixture, type Company, type Fixture } from '@/lib/attendance/test-support/fixtures'
import { restaurant } from '@/lib/attendance/test-support/attendance-controls'
import { activities, branches, businessTypeEnum } from '@/lib/db/schema'

export const leaveTables = ['leave_decision_notices', 'overtime_decisions', 'leave_movements',
  'leave_events', 'leave_dates', 'leave_requests', 'leave_allowances', 'leave_types', 'leave_approval_grants']

// Require a dedicated local test database. Never include the supplied connection in errors.
export function stationPgUrl() {
  const value = process.env.SALON49_PG_URL?.trim()
  if (value) {
    const url = URL.parse(value)
    if (url && ['postgres:', 'postgresql:'].includes(url.protocol) &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
      /^\/[\w-]*(?:test|disposable|throwaway)[\w-]*$/i.test(url.pathname) &&
      !url.search && !url.hash) return value
  }
  throw new Error('SALON49_PG_URL must identify a disposable local test database')
}

export async function leaveFixture(until?: string) {
  // attendanceFixture uses createMigratedPglite and a session-local clock.
  const f = await attendanceFixture(until)
  const { a, b, pg } = f
  try {
    await f.setTime('2026-12-13T20:30:00Z')
    await pg.query("update activities set is_active=false where tenant_id=$1 and business_type<>'retail'", [b.tenantId])
    const retailEmployee = await b.person('cashier', b.shop, 'active')
    const cafe = await restaurant(pg, a)
    const db = drizzle(pg)
    const all: string[] = [a.shop, a.branchId, a.second, cafe.branchId]
    for (const businessType of businessTypeEnum.enumValues) {
      if (['restaurant', 'retail', 'salon'].includes(businessType)) continue
      const [activity] = await db.insert(activities).values({ tenantId: a.tenantId, name: businessType, businessType }).returning()
      const [branch] = await db.insert(branches).values({ tenantId: a.tenantId, activityId: activity.id,
        name: businessType, code: businessType.slice(0, 5) }).returning()
      all.push(branch.id)
    }
    const grantRole = (role: string, key = 'approveLeaveOvertime', granted = true) =>
      pg.query('insert into role_permission_overrides(tenant_id,role,permission_key,is_granted) values ($1,$2,$3,$4)',
        [a.tenantId, role, key, granted])
    const grantPerson = (id: string) => pg.query(`insert into leave_approval_grants
      (tenant_id,user_id,updated_by,enabled,version) values ($1,$2,$3,true,1)`, [a.tenantId,id,a.owner])
    return { ...f, ...cafe, all, grantRole, grantPerson, retailEmployee }
  } catch (error) { await pg.close(); throw error }
}

export type LeaveFixture = Awaited<ReturnType<typeof leaveFixture>>

export async function asApp<T>(f: Fixture, c: Company, work: () => Promise<T>, rollback = false) {
  await f.pg.exec('begin; set local role app_user')
  try {
    await f.pg.query("select set_config('app.tenant_id',$1,true), set_config('app.branch_ids','*',true)", [c.tenantId])
    expect((await f.pg.query('select current_user')).rows).toEqual([{ current_user: 'app_user' }])
    const result = await work()
    await f.pg.exec(rollback ? 'rollback' : 'commit')
    return result
  } catch (error) { await f.pg.exec('rollback'); throw error }
}

export const revision = 'ot:v1:' + 'a'.repeat(64)
export async function seedLeave({ pg }: Fixture, c: Company, user = c.member.id) {
  const { tenantId, owner, branchId } = c
  const type = randomUUID(), allowance = randomUUID(), request = randomUUID(), event = randomUUID()
  await pg.query('insert into leave_types(tenant_id,id,name,paid,created_by) values ($1,$2,\'Annual\',true,$3)',
    [tenantId,type,owner])
  await pg.query(`insert into leave_allowances(tenant_id,id,user_id,type_id,calendar_year,opening_days,created_by)
    values ($1,$2,$3,$4,2026,5,$5)`, [tenantId,allowance,user,type,owner])
  await pg.query(`insert into leave_requests(tenant_id,id,user_id,branch_id,type_id,type_name,paid,start_date,end_date,
    time_zone,state,version) values ($1,$2,$3,$4,$5,'Annual',true,'2026-12-10','2026-12-10','UTC','approved',2)`,
    [tenantId,request,user,branchId,type])
  await pg.query(`insert into leave_dates(tenant_id,user_id,branch_id,request_id,day,binding_revision,active)
    values ($1,$2,$3,$4,'2026-12-10','off',true)`, [tenantId,user,branchId,request])
  await pg.query(`insert into leave_events(tenant_id,id,user_id,branch_id,request_id,actor_id,state,request_version)
    values ($1,$2,$3,$4,$5,$6,'approved',2)`, [tenantId,event,user,branchId,request,owner])
  await pg.query(`insert into leave_movements(tenant_id,allowance_id,user_id,type_id,calendar_year,actor_id,kind,delta_days,request_id)
    values ($1,$2,$3,$4,2026,$5,'debit',-1,$6)`, [tenantId,allowance,user,type,owner,request])
  return { type, allowance, request, event, user }
}

export function publish(f: Fixture, c: Company, event: string, account = c.member.accountId, id: string = randomUUID()) {
  return f.pg.query(`insert into leave_decision_notices(tenant_id,event_id,user_id,recipient_account_id,notification_id)
    values ($1,$2,$3,$4,$5)`, [c.tenantId,event,c.member.id,account,id])
}
