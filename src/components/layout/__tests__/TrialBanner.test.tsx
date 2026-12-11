import * as React from 'react'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { TrialBanner } from '@/components/layout/TrialBanner'

// The banner asks the session for the role before it shows at all. The hook module
// is replaced so the test does not pull the server-side auth chain into jsdom.
const mockUseUserRole = jest.fn<string, []>()
jest.mock('@/hooks', () => ({
  useUserRole: () => mockUseUserRole(),
}))

const TRIAL_END = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString()

describe('TrialBanner touch target', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    mockUseUserRole.mockReturnValue('owner')
    window.localStorage.clear()
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({ status: 'trial', trialEndsAt: TRIAL_END }),
    })) as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('gives the upgrade link a 44x44 hit area below xl', async () => {
    renderWithIntl(<TrialBanner companySlug="acme" />)

    const upgrade = await screen.findByRole('link', { name: 'Upgrade Now' })
    expect(upgrade).toHaveClass('max-xl:min-h-[44px]', 'max-xl:min-w-[44px]')
    expect(upgrade.getAttribute('href')).toContain('/account')
  })

  it('gives the close button a 44x44 hit area below xl and the compact box on the desktop', async () => {
    renderWithIntl(<TrialBanner companySlug="acme" />)

    const close = await screen.findByRole('button', { name: 'Dismiss' })
    expect(close).toHaveClass('min-h-[44px]', 'min-w-[44px]')
    expect(close).toHaveClass('xl:min-h-0', 'xl:min-w-0')
    expect(close).toHaveAttribute('type', 'button')
  })

  it('closes the banner and remembers the dismissal for the company', async () => {
    const user = userEvent.setup()
    renderWithIntl(<TrialBanner companySlug="acme" />)

    const close = await screen.findByRole('button', { name: 'Dismiss' })
    await user.click(close)

    expect(screen.queryByRole('link', { name: 'Upgrade Now' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Dismiss' })).not.toBeInTheDocument()
    expect(window.localStorage.getItem('trial_banner_dismissed_acme')).toBeTruthy()
  })

  it('keeps the banner away from a role that does not pay for the plan', async () => {
    mockUseUserRole.mockReturnValue('cashier')

    renderWithIntl(<TrialBanner companySlug="acme" />)

    expect(screen.queryByRole('link', { name: 'Upgrade Now' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Dismiss' })).not.toBeInTheDocument()
  })
})
