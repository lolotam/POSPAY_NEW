/** @jest-environment node */
jest.mock('@/lib/db', () => ({ db: {} }))

import {
  connectorModeFromSetting,
  type ConnectorSettingsReader,
  primaryConnectorFromSetting,
  readConnectorMode,
  readPrimaryConnector,
} from '../settings'

// The decisions of the super admin live in the system settings table as jsonb.
// The readers of this file are the only place that reads them.

/**
 * A reader that answers the rows it was given.
 *
 * The key of the row is not read on purpose: the reader of the setting asks
 * for one key at a time, so a test hands it the row of that key.
 */
function readerWith(rows: Array<{ value: unknown }>): ConnectorSettingsReader {
  return {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => rows,
        }),
      }),
    }),
  } as unknown as ConnectorSettingsReader
}

/** A reader that fails, like a database that cannot be reached. */
function brokenReader(): ConnectorSettingsReader {
  return {
    select: () => {
      throw new Error('the settings table cannot be read')
    },
  } as unknown as ConnectorSettingsReader
}

describe('the primary connector of the platform', () => {
  it('is the connector the setting names', () => {
    expect(primaryConnectorFromSetting({ provider: 'tap' })).toBe('tap')
    expect(primaryConnectorFromSetting({ provider: 'myfatoorah' })).toBe('myfatoorah')
  })

  it('is no connector when the setting names none, or names one the platform does not know', () => {
    expect(primaryConnectorFromSetting({ provider: null })).toBeNull()
    expect(primaryConnectorFromSetting({})).toBeNull()
    expect(primaryConnectorFromSetting({ provider: 'stripe' })).toBeNull()
    expect(primaryConnectorFromSetting({ provider: 7 })).toBeNull()
    expect(primaryConnectorFromSetting(null)).toBeNull()
    expect(primaryConnectorFromSetting('tap')).toBeNull()
  })

  it('is read from the settings table', async () => {
    expect(await readPrimaryConnector(readerWith([{ value: { provider: 'tap' } }]))).toBe('tap')
    expect(await readPrimaryConnector(readerWith([]))).toBeNull()
  })

  it('is no connector when the settings cannot be read: the platform takes no card payment', async () => {
    expect(await readPrimaryConnector(brokenReader())).toBeNull()
  })
})

describe('the environment of a connector', () => {
  it('is the environment the setting names', () => {
    expect(connectorModeFromSetting({ tap: 'live' }, 'tap')).toBe('live')
    expect(connectorModeFromSetting({ tap: 'sandbox' }, 'tap')).toBe('sandbox')
    // The old name of the sandbox is the sandbox.
    expect(connectorModeFromSetting({ tap: 'test' }, 'tap')).toBe('sandbox')
  })

  it('is unknown when the setting says nothing about that connector', () => {
    expect(connectorModeFromSetting({ myfatoorah: 'live' }, 'tap')).toBeNull()
    expect(connectorModeFromSetting({ tap: 'production' }, 'tap')).toBeNull()
    expect(connectorModeFromSetting({ tap: 7 }, 'tap')).toBeNull()
    expect(connectorModeFromSetting(null, 'tap')).toBeNull()
  })

  it('comes from the setting before the environment of the deployment', async () => {
    process.env.TAP_MODE = 'live'
    try {
      expect(await readConnectorMode('tap', readerWith([{ value: { tap: 'sandbox' } }]))).toBe(
        'sandbox',
      )
      // The setting says nothing about that connector: the environment decides.
      expect(await readConnectorMode('tap', readerWith([{ value: { myfatoorah: 'live' } }]))).toBe(
        'live',
      )
      expect(await readConnectorMode('tap', readerWith([]))).toBe('live')
    } finally {
      delete process.env.TAP_MODE
    }
  })

  it('is the sandbox when nothing says anything', async () => {
    expect(await readConnectorMode('tap', readerWith([]))).toBe('sandbox')
  })

  it('is unknown when the settings cannot be read: the platform takes no money', async () => {
    // The environment of the deployment is the fallback of a setting that
    // says nothing about the connector. It is never the fallback of a
    // settings table that cannot be read: a deployment that says
    // MYFATOORAH_MODE=live would take real money again the moment the
    // database stumbles.
    process.env.TAP_MODE = 'live'
    try {
      expect(await readConnectorMode('tap', brokenReader())).toBeNull()
    } finally {
      delete process.env.TAP_MODE
    }
  })
})
