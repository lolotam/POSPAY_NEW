import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/pglite'
import type { PGlite } from '@electric-sql/pglite'
import * as schema from '@/lib/db/schema'
import * as enablement from '../enablement'
import { calendar, type Company } from './fixtures'

export function gate(disabled: string) {
  return jest.spyOn(enablement, 'isAttendanceEnabledFor')
    .mockImplementation(({ tenantId, activityId }) => tenantId !== disabled && activityId !== disabled)
}

export function reading(observedAt = calendar.split) {
  return { latitude: 1, longitude: 2, accuracyM: 10, observedAt }
}

export async function seedAreas(pg: PGlite, c: Company) {
  await drizzle(pg).insert(schema.attendanceAreas).values([c.branchId, c.second, c.shop].map(branchId => ({
    tenantId: c.tenantId, branchId, latitude: 1, longitude: 2, version: 1, updatedBy: c.owner,
  })))
}

export async function restaurant(pg: PGlite, c: Company) {
  const db = drizzle(pg)
  const { tenantId } = c
  const activityId = randomUUID(), branchId = randomUUID(), id = randomUUID()
  await db.insert(schema.activities).values({ id: activityId, tenantId, name: 'Cafe', businessType: 'restaurant' })
  await db.insert(schema.branches).values({ id: branchId, activityId, tenantId, name: 'Cafe', code: 'cafe' })
  const documentOnly = await c.person('cashier', branchId)
  await db.insert(schema.staffDocuments).values({
    id, tenantId, userId: documentOnly, uploadedBy: c.owner, documentType: 'health_certificate',
    expiresOn: '2027-01-01', fileSize: 50, mimeType: 'application/pdf', extension: 'pdf',
    objectKey: 'private/staff-documents/' + tenantId + '/' + id + '.pdf',
  })
  return { tenantId, branchId, activityId, documentOnly, employee: await c.person('cashier', branchId, 'active'),
    manager: await c.person('manager', branchId), companyManager: await c.person('manager', 'company'),
    hr: await c.person('hr_manager', 'company') }
}

export const controlTables = ['attendance_policies', 'attendance_areas', 'attendance_past_grants',
  'attendance_shift_definitions', 'attendance_occurrences', 'attendance_past_corrections'] as const

export async function controls(pg: PGlite, c: Company) {
  const { tenantId, branchId, owner, employee } = c
  const definition = randomUUID()
  await pg.query('insert into attendance_policies (tenant_id,updated_by,version,grace_minutes) values ($1,$2,1,0)', [tenantId,owner])
  await pg.query('insert into attendance_areas (tenant_id,updated_by,version,branch_id,latitude,longitude) values ($1,$2,1,$3,1,2)',
    [tenantId,owner,branchId])
  await pg.query('insert into attendance_past_grants (tenant_id,updated_by,version,user_id,enabled) values ($1,$2,1,$3,true)',
    [tenantId,owner,employee])
  await pg.query(`insert into attendance_shift_definitions (tenant_id,updated_by,version,branch_id,id,name,start_time,end_time,retired)
    values ($1,$2,1,$3,$4,'Night','22:00','06:00',false)`, [tenantId,owner,branchId,definition])
  await pg.query(`insert into attendance_occurrences (tenant_id,published_by,published_at,branch_id,user_id,definition_id,
    definition_version,name,working_date,end_date,time_zone,start_time,end_time,start_offset_minutes,end_offset_minutes,
    starts_at,ends_at,grace_minutes,policy_version)
    values ($1,$2,'2026-10-01Z',$3,$4,$5,1,'Night','2026-11-30','2026-12-01','UTC','22:00','06:00',0,0,
    '2026-11-30 22:00Z','2026-12-01 06:00Z',0,1)`, [tenantId,owner,branchId,employee,definition])
  await pg.query(`insert into attendance_past_corrections (tenant_id,recorded_by,recorded_at,branch_id,user_id,kind,
    reason,before_results,after_results,start_at,start_timezone,start_local_date,start_local_time,start_offset_minutes,
    end_at,end_timezone,end_local_date,end_local_time,end_offset_minutes)
    values ($1,$2,'2026-12-03Z',$3,$4,'visit','Gap','[]','[]','2026-11-30 23:00Z','UTC','2026-11-30','23:00',0,
    '2026-12-01 04:00Z','UTC','2026-12-01','04:00',0)`, [tenantId,owner,branchId,employee])
}

export async function payroll(pg: PGlite, c: Company) {
  await pg.query(`insert into payroll_runs (tenant_id,run_no,payroll_year,payroll_month) values ($1,'R',2026,11)`, [c.tenantId])
  await pg.query(`insert into salary_slips (tenant_id,user_id,employee_profile_id,slip_no,employee_name,payroll_year,
      payroll_month,start_date,end_date,base_salary)
    select tenant_id,user_id,id,'S','Test',2026,12,'2026-12-01','2026-12-31',0 from employee_profiles
    where tenant_id=$1 and user_id=$2`, [c.tenantId,c.employee])
}

export function failWrite(pg: PGlite, table: 'activity_logs' | 'attendance_areas' | 'idempotency_keys', action: 'INSERT' | 'UPDATE' | 'DELETE') {
  return pg.exec(`create or replace function fail_control() returns trigger language plpgsql as $$
    begin raise exception 'forced rollback'; end $$;
    create trigger fail_control before ${action} on ${table} for each row execute function fail_control()`)
}
