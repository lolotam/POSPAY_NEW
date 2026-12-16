import { sql } from 'drizzle-orm'
import type { PoolClient } from 'pg'
import type { TenantDb } from '@/lib/db/tenant-context'

export const leaveTables = [
  'leave_decision_notices', 'overtime_decisions', 'leave_movements',
  'leave_events', 'leave_dates', 'leave_requests', 'leave_allowances', 'leave_types', 'leave_approval_grants',
] as const

const receipts = ['leave.approval-grant.v1', 'leave.type.v1', 'leave.type.retire.v1', 'leave.allowance.v1',
  'leave.adjustment.v1', 'leave.submit.v1', 'leave.withdraw.v1', 'leave.decision.v1',
  'leave.overtime.v1', 'leave.overtime.replace.v1']
const audits = ['leave_approval_grant', 'leave_type', 'leave_allowance', 'leave_movement',
  'leave_request', 'leave_event', 'overtime_decision']

// Both callers already own the permanent-deletion transaction and verified tenant
// context. Use the claim as the authority, even after a slug change or dismissal.
export async function prepareLeaveDeletion(tx: PoolClient | Pick<TenantDb, 'execute'>, tenantId: string) {
  type Missing = { name: string }
  const result = 'execute' in tx
    ? await tx.execute<Missing>(sql`SELECT name FROM unnest(${sql.param(leaveTables)}::text[]) AS t(name)
        WHERE to_regclass('public.' || name) IS NULL`)
    : await tx.query<Missing>(`SELECT name FROM unnest($1::text[]) AS t(name)
        WHERE to_regclass('public.' || name) IS NULL`, [leaveTables])
  const missing = new Set(result.rows.map(row => row.name))
  if (missing.size === leaveTables.length) return missing
  const notices = `DELETE FROM public.account_notifications n USING public.leave_decision_notices c
    WHERE n.id = c.notification_id AND n.account_id = c.recipient_account_id
      AND n.type = 'salon_leave_decision' AND n.metadata->>'tenantId' = c.tenant_id::text AND c.tenant_id = `
  if ('execute' in tx) {
    await tx.execute(sql`DELETE FROM idempotency_keys WHERE tenant_id = ${tenantId} AND scope = ANY(${sql.param(receipts)}::text[])`)
    await tx.execute(sql`DELETE FROM activity_logs WHERE tenant_id = ${tenantId} AND entity_type = ANY(${sql.param(audits)}::text[])`)
    if (!missing.has('leave_decision_notices')) await tx.execute(sql`${sql.raw(notices)}${tenantId}`)
  } else {
    await tx.query('DELETE FROM idempotency_keys WHERE tenant_id = $1 AND scope = ANY($2::text[])', [tenantId, receipts])
    await tx.query('DELETE FROM activity_logs WHERE tenant_id = $1 AND entity_type = ANY($2::text[])', [tenantId, audits])
    if (!missing.has('leave_decision_notices')) await tx.query(notices + '$1', [tenantId])
  }
  return missing
}

export async function deleteLeave(client: PoolClient, tenantId: string) {
  const missing = await prepareLeaveDeletion(client, tenantId)
  for (const table of leaveTables) {
    if (!missing.has(table)) await client.query('DELETE FROM public.' + table + ' WHERE tenant_id = $1', [tenantId])
  }
}
