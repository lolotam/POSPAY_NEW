import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { systemSettings } from '@/lib/db/schema'
import type { GatewayProvider } from './types'

/**
 * Which connectors the platform offers.
 *
 * The setting lives in the system settings table as jsonb, e.g.
 * { "myfatoorah": true, "tap": false }. A missing setting, a missing field or
 * anything that is not a boolean leaves the connector visible: switching a
 * connector off has to be an explicit act.
 */
export const CONNECTOR_VISIBILITY_SETTING_KEY = 'payment_connector_visibility'

/** The readers of the system settings the visibility check needs. */
export type SettingsReader = Pick<typeof db, 'select'>

/**
 * Whether a connector is visible, judged from the raw setting value.
 *
 * A missing value, a missing field or a field that is not false means visible.
 */
export function connectorVisibleFromSetting(
  value: unknown,
  provider: GatewayProvider,
): boolean {
  if (value === null || value === undefined) return true
  if (typeof value !== 'object' || Array.isArray(value)) return true

  const flag = (value as Record<string, unknown>)[provider]
  if (flag === undefined || flag === null) return true
  return flag !== false
}

/**
 * Whether a connector is visible right now.
 *
 * A database that cannot be read must not switch the connectors off: the check
 * fails open, so a payment is never refused because the settings table was
 * briefly unreachable.
 */
export async function isConnectorVisible(
  provider: GatewayProvider,
  client: SettingsReader = db,
): Promise<boolean> {
  try {
    const [row] = await client
      .select({ value: systemSettings.value })
      .from(systemSettings)
      .where(eq(systemSettings.key, CONNECTOR_VISIBILITY_SETTING_KEY))
      .limit(1)

    if (!row) return true
    return connectorVisibleFromSetting(row.value, provider)
  } catch {
    return true
  }
}
