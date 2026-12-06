import { eq, sql } from 'drizzle-orm'
import { adminAuditLogs, systemSettings } from '@/lib/db/schema'
import { getClientIp } from '@/lib/http/client-ip'
import {
  CONNECTOR_MODE_SETTING_KEY,
  PRIMARY_CONNECTOR_SETTING_KEY,
  type SettingsTransaction,
} from './settings'
import { CONNECTOR_VISIBILITY_SETTING_KEY } from './visibility'

/**
 * The writes of the settings the super admin changes.
 *
 * Every change of a setting is one transaction: the row is locked, the guard
 * of the change is checked against the locked row, the setting is written and
 * the trail of the admin is written in the same transaction. A change that is
 * not allowed never leaves a row behind, and a change that is allowed always
 * leaves a trail behind.
 */

/**
 * The settings the routes lock, in one fixed order.
 *
 * The order is the same in every route, so two admins that change two
 * settings at the same moment never wait for each other in a circle.
 */
export const LOCKED_SETTING_KEYS = [
  CONNECTOR_MODE_SETTING_KEY,
  CONNECTOR_VISIBILITY_SETTING_KEY,
  PRIMARY_CONNECTOR_SETTING_KEY,
] as const

/**
 * The address of the admin, for the trail of the change.
 *
 * The trail of the admin is written in the transaction of the change, so the
 * address is read from the request of that change and never from a later
 * moment.
 */
export function adminAuditContext(request: {
  headers: { get(name: string): string | null }
}): { ipAddress: string | null; userAgent: string | null } {
  return {
    ipAddress: getClientIp((name) => request.headers.get(name)),
    userAgent: request.headers.get('user-agent'),
  }
}

/**
 * Locks the rows of the settings of the connectors and reads their values.
 *
 * The rows are locked in the fixed order of the keys, so two transactions
 * never wait for each other in a circle. A setting that is not there yet is
 * simply not locked: the insert of the writer creates it, and the conflict
 * of the insert resolves the race between two writers.
 */
export async function lockConnectorSettings(
  tx: SettingsTransaction,
): Promise<Record<string, unknown>> {
  const values: Record<string, unknown> = {}

  for (const key of LOCKED_SETTING_KEYS) {
    const [row] = await tx
      .select({ value: systemSettings.value })
      .from(systemSettings)
      .where(eq(systemSettings.key, key))
      .limit(1)
      .for('update')

    values[key] = row?.value
  }

  return values
}

/**
 * Writes the map of a setting, merging the change into it.
 *
 * The map of the setting is merged and never replaced: two admins that
 * change two connectors at the same moment both leave their change behind.
 * The row is written with an upsert, so two writers that create the setting
 * at the same moment do not collide.
 */
export async function upsertSettingMap(
  tx: SettingsTransaction,
  key: string,
  patch: Record<string, unknown>,
  description: string,
): Promise<{ id: string; value: Record<string, unknown> }> {
  const [row] = await tx
    .insert(systemSettings)
    .values({ key, value: patch, description })
    .onConflictDoUpdate({
      target: systemSettings.key,
      set: {
        // The map of the setting is merged with the change, not replaced by
        // it: a change of one connector never erases the state of another
        // one.
        value: sql`case when jsonb_typeof(${systemSettings.value}) = 'object' then ${systemSettings.value} else '{}'::jsonb end || excluded.value`,
        updatedAt: new Date(),
      },
    })
    .returning({ id: systemSettings.id, value: systemSettings.value })

  const value =
    row?.value && typeof row.value === 'object' && !Array.isArray(row.value)
      ? (row.value as Record<string, unknown>)
      : patch

  return { id: row!.id, value }
}

/**
 * Writes the trail of the admin, in the transaction of the change itself.
 *
 * The trail is written with the change, never after it: a change that was
 * written always has a trail, and a change that was refused never has one.
 * The helper of the admin swallows its errors, so the trail is written here
 * instead.
 */
export async function insertSettingAudit(
  tx: SettingsTransaction,
  entry: {
    superAdminId: string
    resourceId: string
    key: string
    provider: string | null
    from: unknown
    to: unknown
    ipAddress: string | null
    userAgent: string | null
  },
): Promise<void> {
  await tx.insert(adminAuditLogs).values({
    superAdminId: entry.superAdminId,
    action: 'update',
    resource: 'setting',
    resourceId: entry.resourceId,
    details: {
      key: entry.key,
      provider: entry.provider,
      from: entry.from,
      to: entry.to,
    },
    ipAddress: entry.ipAddress,
    userAgent: entry.userAgent,
  })
}
