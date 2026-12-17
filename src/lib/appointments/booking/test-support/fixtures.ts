import { randomUUID } from 'node:crypto'

export type FixtureQuery = (sql: string, params?: string[]) => Promise<unknown>

type Company = {
  tenantId: string
  activityId: string
  east: string
  west: string
  staff: string
  otherStaff: string
  actor: string
  customer: string
  item: string
}

export async function seedBookingCompany(query: FixtureQuery, existingTenantId?: string): Promise<Company> {
  const tenantId = existingTenantId ?? randomUUID()
  const [activityId, east, west, staff, otherStaff, actor, customer, item] =
    Array.from({ length: 8 }, () => randomUUID())
  if (!existingTenantId) await query("INSERT INTO tenants (id, slug, name, email, business_type, timezone) VALUES ($1,$2,$2,$3,'salon','UTC')",
    [tenantId, tenantId, tenantId + '@example.test'])
  await query("INSERT INTO activities (id, tenant_id, name, business_type, is_default) VALUES ($1,$2,'Salon','salon',true)",
    [activityId, tenantId])
  await query("INSERT INTO branches (id, tenant_id, activity_id, name, code) VALUES ($1,$3,$4,'East','east'),($2,$3,$4,'West','west')",
    [east, west, tenantId, activityId])
  for (const id of [staff, otherStaff, actor]) {
    await query("INSERT INTO users (id, tenant_id, email, password_hash, full_name, role, access_mode) VALUES ($1,$2,$3,'fixture','Operator','manager','company')",
      [id, tenantId, id + '@example.test'])
  }
  await query("INSERT INTO employee_profiles (tenant_id, user_id) VALUES ($1,$2),($1,$3)", [tenantId, staff, otherStaff])
  await query("INSERT INTO customers (id, tenant_id, name) VALUES ($1,$2,'Customer')", [customer, tenantId])
  await query("INSERT INTO items (id, tenant_id, name, kind, duration_minutes, track_stock) VALUES ($1,$2,'Service','service',30,false)",
    [item, tenantId])
  return { tenantId, activityId, east, west, staff, otherStaff, actor, customer, item }
}

export async function reserveFixture(query: FixtureQuery, company: Company, options: {
  id?: string; branch?: string; staff?: string; customer?: string; actor?: string; time?: string; status?: string; day?: string
} = {}) {
  const { id = randomUUID(), branch = company.east, staff = company.staff, customer = company.customer, actor = company.actor, time = '09:00', status = 'scheduled', day = '2026-12-20' } = options
  await query(`INSERT INTO service_appointments (id, tenant_id, branch_id, staff_user_id, customer_id, created_by,
      scheduled_date, scheduled_time, time_zone, offset_minutes, starts_at, blocked_until, duration_minutes, buffer_minutes, status)
    VALUES ($1,$2,$3,$4,$5,$6,$9::date,$7,'UTC',0,
      ($9::date + $7::time) AT TIME ZONE 'UTC',
      ($9::date + $7::time) AT TIME ZONE 'UTC' + interval '40 minutes',30,10,$8)`,
  [id, company.tenantId, branch, staff, customer, actor, time, status, day])
  return id
}

export async function seedBookingEvidence(query: FixtureQuery, company: Company, appointmentId: string) {
  await query(`INSERT INTO service_booking_buffers (tenant_id, item_id, updated_by, buffer_minutes)
    VALUES ($1,$2,$3,10)`, [company.tenantId, company.item, company.actor])
  await query(`INSERT INTO service_appointment_lines
    (tenant_id, appointment_id, item_id, position, service_name, duration_minutes, buffer_minutes)
    VALUES ($1,$2,$3,1,'Fixture service',30,10)`, [company.tenantId, appointmentId, company.item])
  await query(`INSERT INTO service_appointment_events
    (tenant_id, appointment_id, version, actor_id, branch_id, staff_user_id, status, starts_at, blocked_until, kind)
    SELECT tenant_id, id, version, created_by, branch_id, staff_user_id, status, starts_at, blocked_until, 'created'
    FROM service_appointments WHERE tenant_id = $1 AND id = $2`, [company.tenantId, appointmentId])
}

export async function seedBookingShift(query: FixtureQuery, company: Company, input: {
  branchId?: string; staffUserId?: string; day?: string; start?: string; end?: string
} = {}) {
  const { branchId = company.east, staffUserId = company.staff, day = '2099-01-02', start = '08:00', end = '18:00' } = input
  const endDay = end < start ? new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10) : day
  const definition = randomUUID()
  const occurrence = randomUUID()
  await query(`INSERT INTO attendance_shift_definitions
    (id, tenant_id, branch_id, name, start_time, end_time, retired, version, updated_by)
    VALUES ($1,$2,$3,'Booking coverage',$4,$5,false,1,$6)`, [definition, company.tenantId, branchId, start, end, company.actor])
  await query(`INSERT INTO attendance_occurrences
    (id, tenant_id, definition_id, definition_version, branch_id, user_id, name, working_date, end_date,
      time_zone, start_time, end_time, start_offset_minutes, end_offset_minutes, starts_at, ends_at,
      grace_minutes, policy_version, published_by, published_at)
    VALUES ($1,$2,$3,1,$4,$5,'Booking coverage',$6,$7,'UTC',$8,$9,0,0,
      ($6::date + $8::time) at time zone 'UTC', ($7::date + $9::time) at time zone 'UTC',
      0,1,$10,clock_timestamp())`, [occurrence, company.tenantId, definition, branchId, staffUserId, day, endDay, start, end, company.actor])
  return occurrence
}
