import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'

/**
 * The banners of the company layout.
 *
 * The owner asked for the dismiss button of every banner to be at least
 * 44 by 44 CSS px below 1280 px, and to keep its accessible name.
 */

jest.mock('@/hooks', () => ({
  useUserRole: () => 'owner',
}))

import { StorageBanner } from '../StorageBanner'
import { TrialBanner } from '../TrialBanner'
import { SystemAnnouncement } from '../SystemAnnouncement'

const TOUCH_TARGET_CLASSES = ['min-h-[44px]', 'min-w-[44px]', 'xl:min-h-0', 'xl:min-w-0']

function expectTouchTarget(button: HTMLElement) {
  for (const token of TOUCH_TARGET_CLASSES) {
    expect(button.className).toContain(token)
  }
}

describe('the banners of the company layout', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/company/storage-quota') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ dbPercent: 85, filePercent: 40, warningLevel: 'warning' }),
        } as Response
      }
      if (url === '/api/company/subscription') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: 'trial',
            trialEndsAt: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString(),
          }),
        } as Response
      }
      if (url === '/api/system/announcement') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ enabled: true, message: 'Scheduled maintenance on Friday.', type: 'info' }),
        } as Response
      }
      return {
        ok: false,
        status: 404,
        json: async () => ({ error: 'Unexpected URL: ' + url }),
      } as Response
    }) as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('gives the storage banner a dismiss target of 44 by 44 px', async () => {
    renderWithIntl(<StorageBanner companySlug="acme" />, { locale: 'en' })

    const dismiss = await screen.findByRole('button', { name: 'Dismiss' })
    expectTouchTarget(dismiss)
  })

  it('gives the trial banner a dismiss target of 44 by 44 px', async () => {
    renderWithIntl(<TrialBanner companySlug="acme" />, { locale: 'en' })

    const dismiss = await screen.findByRole('button', { name: 'Dismiss' })
    expectTouchTarget(dismiss)
  })

  it('gives the announcement a dismiss target of 44 by 44 px', async () => {
    renderWithIntl(<SystemAnnouncement />, { locale: 'en' })

    const dismiss = await screen.findByRole('button', { name: 'Dismiss' })
    expectTouchTarget(dismiss)
  })

  it('keeps the Arabic accessible name of the dismiss button', async () => {
    renderWithIntl(<SystemAnnouncement />, { locale: 'ar' })

    const dismiss = await screen.findByRole('button', { name: 'إغلاق' })
    expectTouchTarget(dismiss)
  })
})
