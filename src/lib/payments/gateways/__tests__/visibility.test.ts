/** @jest-environment node */
jest.mock('@/lib/db', () => ({ db: {} }))

import {
  connectorVisibleFromSetting,
  isConnectorVisible,
  isConnectorVisibleFailClosed,
  readConnectorVisibility,
  type SettingsReader,
} from '../visibility'

/** A reader that answers with the setting it is given. */
function readerWith(value: unknown): SettingsReader {
  return {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => (value === undefined ? [] : [{ value }]),
        }),
      }),
    }),
  } as unknown as SettingsReader
}

/** A reader whose database cannot be read. */
const failingReader = {
  select: () => {
    throw new Error('the database is unreachable')
  },
} as unknown as SettingsReader

describe('the visibility of a connector', () => {
  describe('read from the setting', () => {
    it('is visible when the setting says nothing about it', () => {
      expect(connectorVisibleFromSetting(undefined, 'tap')).toBe(true)
      expect(connectorVisibleFromSetting(null, 'tap')).toBe(true)
      expect(connectorVisibleFromSetting({}, 'tap')).toBe(true)
      expect(connectorVisibleFromSetting({ myfatoorah: true }, 'tap')).toBe(true)
    })

    it('is hidden only when the setting says false', () => {
      expect(connectorVisibleFromSetting({ tap: false }, 'tap')).toBe(false)
      expect(connectorVisibleFromSetting({ tap: true }, 'tap')).toBe(true)
      expect(connectorVisibleFromSetting({ tap: 'no' }, 'tap')).toBe(true)
      expect(connectorVisibleFromSetting({ tap: null }, 'tap')).toBe(true)
    })

    it('is visible when the setting is not a map of the connectors', () => {
      expect(connectorVisibleFromSetting('tap', 'tap')).toBe(true)
      expect(connectorVisibleFromSetting(42, 'tap')).toBe(true)
      expect(connectorVisibleFromSetting([{ tap: false }], 'tap')).toBe(true)
    })
  })

  describe('read from the database', () => {
    it('is visible when the setting is not there at all', async () => {
      await expect(isConnectorVisible('tap', readerWith(undefined))).resolves.toBe(true)
    })

    it('is hidden when the setting says false', async () => {
      await expect(isConnectorVisible('tap', readerWith({ tap: false }))).resolves.toBe(false)
      await expect(isConnectorVisible('myfatoorah', readerWith({ tap: false }))).resolves.toBe(true)
    })

    it('is visible when the database cannot be read: the check fails open', async () => {
      await expect(isConnectorVisible('tap', failingReader)).resolves.toBe(true)
    })
  })

  // The gate of a company is the other way round: a company that is about to
  // hand its credentials over may not do it when the availability of the
  // provider cannot be verified.
  describe('the gate of a company', () => {
    it('says that the visibility is unknown when the database cannot be read', async () => {
      await expect(readConnectorVisibility('tap', failingReader)).resolves.toEqual({
        visible: false,
        unknown: true,
      })
    })

    it('fails closed when the database cannot be read', async () => {
      await expect(isConnectorVisibleFailClosed('tap', failingReader)).resolves.toBe(false)
    })

    it('fails closed only for the provider the setting hides', async () => {
      const reader = readerWith({ tap: false })
      await expect(isConnectorVisibleFailClosed('tap', reader)).resolves.toBe(false)
      await expect(isConnectorVisibleFailClosed('myfatoorah', reader)).resolves.toBe(true)
    })

    it('says that the visibility is known when the setting is read', async () => {
      await expect(readConnectorVisibility('tap', readerWith({ tap: false }))).resolves.toEqual({
        visible: false,
        unknown: false,
      })
      await expect(readConnectorVisibility('tap', readerWith(undefined))).resolves.toEqual({
        visible: true,
        unknown: false,
      })
    })
  })
})
