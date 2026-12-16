import { sql } from 'drizzle-orm'
import type { PoolClient } from 'pg'
import type { TenantDb } from '@/lib/db/tenant-context'

export const attendanceControlsTables = [
  'attendance_past_corrections',
  'attendance_occurrences',
  'attendance_shift_definitions',
  'attendance_past_grants',
  'attendance_areas',
  'attendance_policies',
] as const

export const attendanceTables = [
  ...attendanceControlsTables,
  'attendance_rate_limits',
  'attendance_window_consumptions',
  'attendance_records',
  'attendance_qr_settings',
] as const

// Historical tenant deletions can run before 0174. Probe only its tables on the deleting transaction.
export async function missingAttendanceControlsTables(tx: PoolClient | Pick<TenantDb, 'execute'>) {
  type Missing = { name: string }
  const result = 'execute' in tx
    ? await tx.execute<Missing>(sql`SELECT name FROM unnest(${sql.param(attendanceControlsTables)}::text[]) AS t(name)
        WHERE to_regclass('public.' || name) IS NULL`)
    : await tx.query<Missing>(`SELECT name FROM unnest($1::text[]) AS t(name)
        WHERE to_regclass('public.' || name) IS NULL`, [attendanceControlsTables])
  return new Set(result.rows.map(row => row.name))
}

export const attendanceReceipts = [
  'attendance.clock.v1', 'attendance.manager-correction.v1', 'attendance.area.v1',
  'attendance.policy.v1', 'attendance.past-grant.v1', 'attendance.shift.v1',
  'attendance.roster.v1', 'attendance.past.v1',
]

export const attendanceAudits = [
  'attendance_record', 'attendance_qr_settings', 'attendance_policy', 'attendance_past_grant',
  'attendance_area', 'attendance_shift_definition', 'attendance_occurrence', 'attendance_past_correction',
]

// The account sweep subsequently switches to replica mode. Finish all constrained
// attendance deletes while the original transaction still enforces triggers.
export async function deleteAttendance(client: PoolClient, tenantId: string) {
  await client.query('DELETE FROM idempotency_keys WHERE tenant_id = $1 AND scope = ANY($2::text[])',
    [tenantId, attendanceReceipts])
  await client.query('DELETE FROM activity_logs WHERE tenant_id = $1 AND entity_type = ANY($2::text[])',
    [tenantId, attendanceAudits])
  const missing = await missingAttendanceControlsTables(client)
  for (const table of attendanceTables) {
    if (missing.has(table)) continue
    await client.query('DELETE FROM public.' + table + ' WHERE tenant_id = $1', [tenantId])
  }
}
