import { sql } from 'drizzle-orm'
import type { PoolClient } from 'pg'
import type { TenantDb } from '@/lib/db/tenant-context'
import { bookingWriteScopes } from './write-scopes'

const tables = [
  'service_appointment_events', 'service_appointment_lines',
  'service_appointments', 'service_booking_buffers',
] as const

const depositTables = ['service_deposit_work', 'service_deposit_events', 'service_deposit_refund_instructions', 'service_deposit_refunds',
  'service_deposits', 'service_waitlist_entries'] as const

export class UnresolvedServiceDeposits extends Error {
  constructor() {
    super('SERVICE_DEPOSIT_WORK_UNRESOLVED')
  }
}

async function deleteServiceDeposits(tx: PoolClient | Pick<TenantDb, 'execute'>, tenantId: string) {
  const catalog = `SELECT name FROM unnest($1::text[]) AS t(name)
    WHERE to_regclass('public.' || name) IS NOT NULL`
  const result = 'execute' in tx
    ? await tx.execute<{ name: string }>(sql`SELECT name FROM unnest(${sql.param(depositTables)}::text[]) AS t(name)
        WHERE to_regclass('public.' || name) IS NOT NULL`)
    : await tx.query<{ name: string }>(catalog, [depositTables])
  if (!result.rows.length) return
  const present = new Set(result.rows.map(row => row.name))
  // The callers already hold the tenant and gateway locks. Lock all existing
  // rows in writer order so a previously settled row cannot change after the check.
  const guards = [
    ['service_deposits', present.has('service_deposit_refund_instructions')
      ? "state IN ('link_pending', 'held', 'decision_due', 'refund_due')"
      : "state = 'link_pending' OR collected > applied + refunded + credited"],
    ['service_deposit_refunds', present.has('service_deposit_refund_instructions') && present.has('service_deposit_events')
      ? `state IN ('due', 'selected', 'uncertain')
        AND NOT EXISTS (SELECT 1 FROM public.service_deposit_refund_instructions i
          WHERE i.tenant_id = service_deposit_refunds.tenant_id AND i.refund_id = service_deposit_refunds.id
            AND i.state IN ('rejected', 'confirmed'))
        AND NOT EXISTS (SELECT 1 FROM public.service_deposit_events e
          WHERE e.tenant_id = service_deposit_refunds.tenant_id AND e.refund_id = service_deposit_refunds.id AND e.kind = 'refund')`
      : "state IN ('due', 'selected', 'uncertain')"],
    ['service_deposit_work', "state IN ('pending', 'processing', 'unknown')"],
  ] as const
  for (const [name, predicate] of guards) {
    if (!present.has(name)) continue
    const rows = 'execute' in tx
      ? await tx.execute<{ blocked: boolean }>(sql`SELECT (${sql.raw(predicate)}) AS blocked FROM public.${sql.identifier(name)}
        WHERE tenant_id = ${tenantId} ORDER BY id FOR UPDATE`)
      : await tx.query<{ blocked: boolean }>(`SELECT (${predicate}) AS blocked FROM public.${name}
        WHERE tenant_id = $1 ORDER BY id FOR UPDATE`, [tenantId])
    if (rows.rows.some(row => row.blocked)) throw new UnresolvedServiceDeposits()
  }

  const gateway = 'execute' in tx
    ? await tx.execute(sql`SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.gateway_transactions')
        AND attname = 'deposit_id' AND NOT attisdropped`)
    : await tx.query(`SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.gateway_transactions')
        AND attname = 'deposit_id' AND NOT attisdropped`)
  if (gateway.rows.length) {
    const pending = 'execute' in tx
      ? await tx.execute(sql`SELECT 1 FROM public.gateway_transactions
        WHERE tenant_id = ${tenantId} AND deposit_id IS NOT NULL AND status = 'pending' LIMIT 1`)
      : await tx.query(`SELECT 1 FROM public.gateway_transactions
        WHERE tenant_id = $1 AND deposit_id IS NOT NULL AND status = 'pending' LIMIT 1`, [tenantId])
    if (pending.rows.length) throw new UnresolvedServiceDeposits()
  }
  for (const name of depositTables) {
    if (name === 'service_deposits' && gateway.rows.length) {
      if ('execute' in tx) await tx.execute(sql`DELETE FROM public.gateway_transactions WHERE tenant_id = ${tenantId} AND deposit_id IS NOT NULL`)
      else await tx.query('DELETE FROM public.gateway_transactions WHERE tenant_id = $1 AND deposit_id IS NOT NULL', [tenantId])
    }
    if (!present.has(name)) continue
    if ('execute' in tx) await tx.execute(sql`DELETE FROM public.${sql.identifier(name)} WHERE tenant_id = ${tenantId}`)
    else await tx.query(`DELETE FROM public.${name} WHERE tenant_id = $1`, [tenantId])
  }
  if ('execute' in tx) {
    await tx.execute(sql`DELETE FROM public.idempotency_keys WHERE tenant_id = ${tenantId}
      AND (scope LIKE 'service-deposit:%' OR scope LIKE 'service-waitlist:%')`)
    await tx.execute(sql`DELETE FROM public.activity_logs WHERE tenant_id = ${tenantId}
      AND entity_type IN ('service-deposit', 'service-waitlist')`)
  } else {
    await tx.query(`DELETE FROM public.idempotency_keys WHERE tenant_id = $1
      AND (scope LIKE 'service-deposit:%' OR scope LIKE 'service-waitlist:%')`, [tenantId])
    await tx.query(`DELETE FROM public.activity_logs WHERE tenant_id = $1
      AND entity_type IN ('service-deposit', 'service-waitlist')`, [tenantId])
  }
}

// Both callers have already verified permanent deletion and own the transaction.
export async function deleteServiceAppointments(tx: PoolClient | Pick<TenantDb, 'execute'>, tenantId: string) {
  await deleteServiceDeposits(tx, tenantId)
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
