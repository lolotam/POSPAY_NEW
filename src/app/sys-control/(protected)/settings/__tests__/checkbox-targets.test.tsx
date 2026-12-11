/**
 * The settings checkboxes are 14px boxes. The label around them carries the
 * 44px target, so the test presses the label and expects the value to change.
 */
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import SettingsClient from '../SettingsClient'

const originalFetch = global.fetch

beforeAll(() => {
  // jsdom knows no animation: the ui-sdk radio asks for the animations of
  // the element when it is pressed.
  if (!Element.prototype.getAnimations) {
    Element.prototype.getAnimations = () => []
  }
})

afterEach(() => {
  global.fetch = originalFetch
  jest.restoreAllMocks()
})

/**
 * The answers of the routes the page reads.
 *
 * The seasonal offer comes back enabled, so the two options that only show
 * while it runs are on the page from the start.
 */
function stubFetch(overrides?: { seasonalOffer?: Record<string, unknown> }) {
  const seasonalOffer = overrides?.seasonalOffer ?? {
    enabled: true,
    title: 'New Year Special!',
    badgeText: 'LIMITED TIME',
    discountPercent: 25,
    validUntil: '',
    description: 'Get started with our special pricing...',
    applicableTiers: [],
    showOnLanding: false,
    showOnPricing: false,
  }

  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('seasonal_offer')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ key: 'seasonal_offer', value: seasonalOffer }),
      } as Response
    }
    if (url.includes('system_announcement')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ key: 'system_announcement', value: { enabled: false, message: '', type: 'info' } }),
      } as Response
    }
    if (url.includes('volume_discounts')) {
      return { ok: true, status: 200, json: async () => ({ value: { tiers: [] } }) } as Response
    }
    if (url.includes('/api/sys-control/coupons')) {
      return { ok: true, status: 200, json: async () => [] } as Response
    }
    return { ok: true, status: 200, json: async () => ({ value: {} }) } as Response
  }) as unknown as typeof fetch
}

async function openTab(name: string) {
  const user = userEvent.setup()
  // The page reads its settings first, so the tabs come later.
  const tab = await screen.findByRole('tab', { name })
  await user.click(tab)
}

describe('sys-control settings checkbox targets', () => {
  it('gives the announcement label a 44px target that turns the value on', async () => {
    stubFetch()
    const user = userEvent.setup()

    render(<SettingsClient />)

    const checkbox = await screen.findByRole('checkbox', { name: /Enable announcement/i })
    const label = checkbox.closest('label')

    expect(label).not.toBeNull()
    expect(label).toHaveClass('min-h-[44px]', 'xl:min-h-0')
    expect(checkbox).not.toBeChecked()

    // The press lands on the label, which is the 44px target.
    await user.click(label as HTMLLabelElement)

    await waitFor(() => {
      expect(screen.getByRole('checkbox', { name: /Enable announcement/i })).toBeChecked()
    })
  })

  it('gives the seasonal offer label a 44px target that turns the value on', async () => {
    stubFetch({ seasonalOffer: { enabled: false, showOnLanding: false, showOnPricing: false } })
    const user = userEvent.setup()

    render(<SettingsClient />)

    await openTab('Promotions')

    const checkbox = await screen.findByRole('checkbox', { name: /Enable seasonal offer/i })
    const label = checkbox.closest('label')

    expect(label).not.toBeNull()
    expect(label).toHaveClass('min-h-[44px]', 'xl:min-h-0')
    expect(checkbox).not.toBeChecked()

    await user.click(label as HTMLLabelElement)

    await waitFor(() => {
      expect(screen.getByRole('checkbox', { name: /Enable seasonal offer/i })).toBeChecked()
    })
  })

  it('gives the display options of the seasonal offer a 44px target each', async () => {
    stubFetch()
    const user = userEvent.setup()

    render(<SettingsClient />)

    await openTab('Promotions')

    const landing = await screen.findByRole('checkbox', { name: /Show on landing page/i })
    const pricing = screen.getByRole('checkbox', { name: /Show on pricing page/i })

    expect(landing.closest('label')).toHaveClass('min-h-[44px]', 'xl:min-h-0')
    expect(pricing.closest('label')).toHaveClass('min-h-[44px]', 'xl:min-h-0')
    expect(landing).not.toBeChecked()
    expect(pricing).not.toBeChecked()

    await user.click(landing.closest('label') as HTMLLabelElement)

    await waitFor(() => {
      expect(screen.getByRole('checkbox', { name: /Show on landing page/i })).toBeChecked()
    })
    expect(screen.getByRole('checkbox', { name: /Show on pricing page/i })).not.toBeChecked()

    await user.click(pricing.closest('label') as HTMLLabelElement)

    await waitFor(() => {
      expect(screen.getByRole('checkbox', { name: /Show on pricing page/i })).toBeChecked()
    })
  })
})
