import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { systemSettings } from '@/lib/db/schema'
import { isGatewayProvider } from './types'
import type { GatewayMode, GatewayProvider } from './types'
import { normalizeGatewayMode, readGatewayMode } from './connections'

/**
 * The decisions of the super admin about the connectors of the platform.
 *
 * They live in the system settings table as jsonb, so no migration is needed
 * for them:
 * - `payment_primary_connector` = { "provider": "myfatoorah" | "tap" | null }
 * - `payment_connector_mode` = { "myfatoorah": "sandbox" | "live", ... }
 *
 * The secrets of a connector are never here: they come from the environment.
 */

/** The key of the setting that names the connector the platform pays with. */
export const PRIMARY_CONNECTOR_SETTING_KEY = 'payment_primary_connector'

/** The key of the setting that names the environment of every connector. */
export const CONNECTOR_MODE_SETTING_KEY = 'payment_connector_mode'

/** The readers of the system settings the connectors need. */
export type ConnectorSettingsReader = Pick<typeof db, 'select'>

/**
 * The transaction the admin routes write their settings in.
 *
 * The reader of a setting and the writer of a setting are one transaction:
 * the guard of a change and the change itself are never two moments.
 */
export type SettingsTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0]

/** A reader of the settings, or a transaction that reads them. */
export type SettingsReaderOrTransaction = ConnectorSettingsReader | SettingsTransaction

/**
 * The connector the platform pays with, as the setting names it.
 *
 * A setting that names no connector, or a connector the platform does not
 * know, names no connector at all: the platform then takes no card payment,
 * because it does not know which account would take the money.
 */
export function primaryConnectorFromSetting(value: unknown): GatewayProvider | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'object' || Array.isArray(value)) return null

  const provider = (value as Record<string, unknown>).provider
  if (typeof provider !== 'string') return null
  if (!isGatewayProvider(provider)) return null
  return provider
}

/**
 * The environment of a connector, as the setting names it.
 *
 * A setting that says nothing about that connector says nothing: the
 * environment of the deployment is the fallback then.
 */
export function connectorModeFromSetting(
  value: unknown,
  provider: GatewayProvider,
): GatewayMode | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'object' || Array.isArray(value)) return null

  const mode = (value as Record<string, unknown>)[provider]
  if (typeof mode !== 'string') return null
  return normalizeGatewayMode(mode)
}

/**
 * The connector the platform pays with right now.
 *
 * A settings table that cannot be read names no connector: the platform then
 * refuses to take a card payment instead of taking it with an account nobody
 * chose.
 */
export async function readPrimaryConnector(
  client: ConnectorSettingsReader = db,
): Promise<GatewayProvider | null> {
  try {
    const [row] = await client
      .select({ value: systemSettings.value })
      .from(systemSettings)
      .where(eq(systemSettings.key, PRIMARY_CONNECTOR_SETTING_KEY))
      .limit(1)

    if (!row) return null
    return primaryConnectorFromSetting(row.value)
  } catch {
    return null
  }
}

/**
 * The environment a connector talks to right now.
 *
 * The setting of the platform comes first: the environment of the deployment
 * is only the fallback of a setting that says nothing about that connector.
 * A connector that is not in the setting is a connector of the sandbox.
 *
 * The read of the settings table never falls back to the environment of the
 * deployment when the table itself cannot be read. A deployment that says
 * `MYFATOORAH_MODE=live` while the super admin moved the connector to the
 * sandbox would otherwise take real money again as soon as the database
 * stumbles. An unknown environment is null, and null means the platform
 * refuses to take a card payment.
 */
export async function readConnectorMode(
  provider: GatewayProvider,
  client: SettingsReaderOrTransaction = db,
): Promise<GatewayMode | null> {
  const reader = client as ConnectorSettingsReader
  let row: { value: unknown } | undefined
  try {
    ;[row] = await reader
      .select({ value: systemSettings.value })
      .from(systemSettings)
      .where(eq(systemSettings.key, CONNECTOR_MODE_SETTING_KEY))
      .limit(1)
  } catch {
    // The settings table could not be read: the environment of this connector
    // is unknown, and an unknown environment is no environment at all.
    return null
  }

  if (row) {
    const mode = connectorModeFromSetting(row.value, provider)
    if (mode) return mode
  }

  // The table was read and it says nothing about this connector: the
  // environment of the deployment decides, as it did before the setting
  // existed.
  return readGatewayMode(provider)
}
