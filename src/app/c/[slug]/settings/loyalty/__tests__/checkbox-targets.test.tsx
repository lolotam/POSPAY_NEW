import type { ReactNode } from 'react'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import DashboardLoyaltyPage from '@/app/(dashboard)/settings/loyalty/page'
import { CompanyContextProvider } from '@/components/providers/CompanyContextProvider'
import { renderWithIntl } from '@/test-utils/intl'
import CompanyLoyaltyPage from '../page'

jest.mock('@/components/pospay/CompanyScopeGuard', () => ({
  CompanyScopeGuard: ({ children }: { children: ReactNode }) => children,
}))

jest.mock('@/hooks/useRealtimeData', () => ({ useRealtimeData: jest.fn() }))

const originalFetch = globalThis.fetch

beforeEach(() => {
  globalThis.fetch = jest.fn(async () => ({ ok: true, json: async () => null }) as Response)
})

afterEach(() => {
  globalThis.fetch = originalFetch
})

describe.each([
  { route: 'company', Page: CompanyLoyaltyPage },
  { route: 'dashboard', Page: DashboardLoyaltyPage },
])('$route loyalty settings', ({ Page }) => {
  it('gives each tier a 44px label that toggles its active state', async () => {
    const user = userEvent.setup()
    renderWithIntl(
      <CompanyContextProvider value={{
        tenantId: 'tenant', tenantSlug: 'shop', tenantName: 'Shop', businessType: 'retail',
        role: 'owner', isOwner: true, currency: 'KWD', dateFormat: 'DD.MM.YYYY', timeFormat: '24h',
      }}>
        <Page />
      </CompanyContextProvider>,
    )

    const table = within(await screen.findByRole('table'))
    for (const name of ['Bronze Active', 'Silver Active', 'Gold Active', 'Platinum Active']) {
      const checkbox = table.getByRole('checkbox', { name })
      const label = checkbox.closest('label')!
      expect(label).toHaveClass('inline-flex', 'min-h-[44px]', 'min-w-[44px]', 'xl:min-h-0', 'xl:min-w-0')
      expect(checkbox).toBeChecked()

      await user.click(label)
      expect(checkbox).not.toBeChecked()

      await user.click(label)
      expect(checkbox).toBeChecked()

      // A press on the box inside the label toggles it once, not twice.
      await user.click(checkbox)
      expect(checkbox).not.toBeChecked()
      await user.click(checkbox)
      expect(checkbox).toBeChecked()
    }
  })
})

it('names the company tier checkboxes in Arabic', async () => {
  renderWithIntl(
    <CompanyContextProvider value={{
      tenantId: 'tenant', tenantSlug: 'shop', tenantName: 'Shop', businessType: 'retail',
      role: 'owner', isOwner: true, currency: 'KWD', dateFormat: 'DD.MM.YYYY', timeFormat: '24h',
    }}>
      <CompanyLoyaltyPage />
    </CompanyContextProvider>,
    { locale: 'ar' },
  )
  const table = within(await screen.findByRole('table'))
  expect(table.getAllByRole('checkbox', { name: /نشط$/ })).toHaveLength(4)
})

it('gives the points expiry label a 44px height below xl', async () => {
  renderWithIntl(
    <CompanyContextProvider value={{
      tenantId: 'tenant', tenantSlug: 'shop', tenantName: 'Shop', businessType: 'retail',
      role: 'owner', isOwner: true, currency: 'KWD', dateFormat: 'DD.MM.YYYY', timeFormat: '24h',
    }}>
      <DashboardLoyaltyPage />
    </CompanyContextProvider>,
  )
  const expiry = await screen.findByRole('checkbox', { name: /points expire/i })
  expect(expiry.closest('label')).toHaveClass('min-h-[44px]', 'xl:min-h-0')
})
