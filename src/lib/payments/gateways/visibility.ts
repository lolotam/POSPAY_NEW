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

/**
 * What the visibility of a connector is right now, and whether it is known.
 *
 * A setting that cannot be read is not a connector that is hidden: it is a
 * connector whose visibility is unknown, and the two are told apart so the
 * screen can say "cannot verify right now" instead of "hidden by the admin".
 */
export interface ConnectorVisibility {
  /** Whether the connector is offered. */
  visible: boolean
  /** Whether the setting could not be read at all. */
  unknown: boolean
}

/**
 * Reads the visibility of a connector and says whether it could be read.
 *
 * The read never fails: a database that cannot be read leaves the visibility
 * unknown, and the caller decides what to do with a connector it cannot
 * verify.
 */
export async function readConnectorVisibility(
  provider: GatewayProvider,
  client: SettingsReader = db,
): Promise<ConnectorVisibility> {
  try {
    const [row] = await client
      .select({ value: systemSettings.value })
      .from(systemSettings)
      .where(eq(systemSettings.key, CONNECTOR_VISIBILITY_SETTING_KEY))
      .limit(1)

    if (!row) return { visible: true, unknown: false }
    return { visible: connectorVisibleFromSetting(row.value, provider), unknown: false }
  } catch {
    return { visible: false, unknown: true }
  }
}

/**
 * Whether a company may connect a provider right now, failing closed.
 *
 * The platform reads the visibility with `isConnectorVisible`, which fails
 * open: a payment of the platform is never refused because the settings table
 * was briefly unreachable. A company that is about to hand its credentials to
 * us is the other way round: a visibility that cannot be verified is no
 * permission, so the connector is treated as hidden until it is verified.
 */
export async function isConnectorVisibleFailClosed(
  provider: GatewayProvider,
  client: SettingsReader = db,
): Promise<boolean> {
  const visibility = await readConnectorVisibility(provider, client)
  return visibility.visible && !visibility.unknown
}
