import { sql } from 'drizzle-orm'
import type { PoolClient } from 'pg'
import type { TenantDb } from '@/lib/db/tenant-context'
import { bookingWriteScopes } from './write-scopes'

const tables = [
  'service_appointment_events', 'service_appointment_lines',
  'service_appointments', 'service_booking_buffers',
] as const

// Both callers have already verified permanent deletion and own the transaction.
export async function deleteServiceAppointments(tx: PoolClient | Pick<TenantDb, 'execute'>, tenantId: string) {
  const missingQuery = "SELECT name FROM unnest($1::text[]) AS t(name) WHERE to_regclass('public.' || name) IS NULL"
  const result = 'execute' in tx
    ? await tx.execute<{ name: string }>(sql`SELECT name FROM unnest(${sql.param(tables)}::text[]) AS t(name)
        WHERE to_regclass('public.' || name) IS NULL`)
    : await tx.query<{ name: string }>(missingQuery, [tables])
  const missing = new Set(result.rows.map(row => row.name))
  if (missing.size === tables.length) return

  const scopes = Object.values(bookingWriteScopes)
  if ('execute' in tx) {
    await tx.execute(sql`DELETE FROM public.idempotency_keys WHERE tenant_id = ${tenantId} AND scope = ANY(${sql.param(scopes)}::text[])`)
    await tx.execute(sql`DELETE FROM public.activity_logs WHERE tenant_id = ${tenantId}
      AND entity_type IN ('service-appointment', 'service-booking-buffer')`)
    for (const table of tables) {
      if (!missing.has(table)) await tx.execute(sql`DELETE FROM ${sql.identifier('public')}.${sql.identifier(table)} WHERE tenant_id = ${tenantId}`)
    }
  } else {
    await tx.query('DELETE FROM public.idempotency_keys WHERE tenant_id = $1 AND scope = ANY($2::text[])', [tenantId, scopes])
    await tx.query("DELETE FROM public.activity_logs WHERE tenant_id = $1 AND entity_type IN ('service-appointment', 'service-booking-buffer')", [tenantId])
    for (const table of tables) {
      if (!missing.has(table)) await tx.query(`DELETE FROM public.${table} WHERE tenant_id = $1`, [tenantId])
    }
  }
}
