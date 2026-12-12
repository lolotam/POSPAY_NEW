/**
 * @jest-environment jsdom
 *
 * Only the six GCC countries are offered, so a registration that detects no
 * location keeps the Kuwait default.
 */

import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import RegisterClient from '../RegisterClient'

jest.mock('next/image', () => ({
  __esModule: true,
  default: () => null,
}))

beforeAll(() => {
  // jsdom lacks the Web Animations API and performance.getEntriesByType, both
  // of which ui-sdk reads when it prepares and dismisses the select popup.
  Element.prototype.getAnimations = () => []
  if (!global.performance.getEntriesByType) {
    global.performance.getEntriesByType = () => []
  }
})

describe('the country of a new registration', () => {
  const originalFetch = global.fetch
  let resolvedOptions: jest.SpyInstance

  beforeEach(() => {
    // No location is detected: the timezone of the browser names no country.
    resolvedOptions = jest
      .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
      .mockReturnValue({ timeZone: 'UTC' } as Intl.ResolvedDateTimeFormatOptions)

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ user: null }),
    }) as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
    resolvedOptions.mockRestore()
  })

  it('is Kuwait when no location was detected', async () => {
    renderWithIntl(<RegisterClient />)

    const trigger = await screen.findByRole('combobox', { name: 'Country' })

    expect(trigger).toHaveTextContent('Kuwait')
  })
})
