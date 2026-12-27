import type { ReactNode } from 'react'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CompanyContextProvider } from '@/components/providers/CompanyContextProvider'
import { renderWithIntl } from '@/test-utils/intl'
import AccountingSettingsPage from '../page'

jest.mock('@/components/pospay/CompanyScopeGuard', () => ({
  CompanyScopeGuard: ({ children }: { children: ReactNode }) => children,
}))

const mockPlatformAccess = {
  configure: true,
  takeOrders: true,
  settle: true,
  prepare: true,
  cancelSubmitted: true,
  refund: true,
  void: true,
  viewCommercialReports: true,
}

jest.mock('@/hooks/usePermission', () => ({
  usePermission: () => true,
  useResolvedPermission: () => true,
  useAllowedOrderTypes: () => ['dine_in', 'takeaway', 'delivery', 'drive_through'],
  useCanDispatchDelivery: () => true,
  useDeliveryPlatformAccess: () => mockPlatformAccess,
}))

jest.mock('@/hooks', () => {
  const { useEffect } = jest.requireActual<typeof import('react')>('react')
  return {
    useRealtimeData: (refresh: () => Promise<void>) => {
      useEffect(() => { void refresh() }, [refresh])
      return { refresh }
    },
    useUnsavedChangesWarning: jest.fn(),
  }
})

it('gives both automatic posting checkboxes 44px targets and toggles each by pointer and keyboard', async () => {
  const originalFetch = global.fetch
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => [] }) as Response)

  try {
    const user = userEvent.setup()
    renderWithIntl(
      <CompanyContextProvider value={{
        tenantId: 'tenant', tenantSlug: 'shop', tenantName: 'Shop', businessType: 'restaurant',
        role: 'owner', isOwner: true, currency: 'KWD', dateFormat: 'DD.MM.YYYY', timeFormat: '24h',
      }}>
        <AccountingSettingsPage />
      </CompanyContextProvider>,
    )

    for (const name of ['Auto-post sales to General Ledger', 'Auto-post purchases to General Ledger']) {
      const checkbox = await screen.findByRole('checkbox', { name })
      expect(checkbox).toHaveClass('min-h-[44px]', 'min-w-[44px]')
      expect(checkbox).not.toBeChecked()
      await user.click(checkbox.closest('label')!)
      expect(checkbox).toBeChecked()
      checkbox.focus()
      await user.keyboard(' ')
      expect(checkbox).not.toBeChecked()
      await user.click(checkbox)
      expect(checkbox).toBeChecked()
    }
  } finally {
    global.fetch = originalFetch
  }
})
