import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'

/**
 * The index of the company settings.
 *
 * The page is the map of the settings of the company: the cards of the
 * sections, the search over them, and the panels of the account, the AI
 * features, the subscription, the print settings, the logo and the session.
 */

// The module of the permissions brings the server of Next with it, and the
// server of Next asks for the Request of the network, which jsdom does not know.
jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    status: 'authenticated',
    data: {
      user: {
        id: 'owner-1',
        tenantId: 'acme-tenant',
        tenantName: 'Acme Auto',
        tenantSlug: 'acme',
        name: 'Waleed',
        email: 'waleed@example.com',
        role: 'owner',
        aiEnabled: false,
        businessType: 'retail',
      },
    },
    update: jest.fn(),
  }),
  signOut: jest.fn(async () => undefined),
}))

jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompany: () => ({ tenantId: 'acme-tenant', tenantSlug: 'acme', role: 'owner' }),
  useCompanyOptional: () => null,
}))

jest.mock('@/hooks/useMyScope', () => ({
  useMyScope: () => ({ scope: { mode: 'company' }, loading: false, error: null }),
}))


jest.mock('@/components/ui/logo-upload', () => ({
  LogoUpload: () => <div data-testid="logo-upload" />,
}))

jest.mock('@/lib/auth/events', () => ({
  broadcastAuthEvent: jest.fn(),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn() },
}))

import SettingsPage from '../page'

const PRINT_SETTINGS = {
  receipt: {
    paperSize: 'thermal_80mm',
    orientation: 'portrait',
    copies: 1,
    margins: { top: 5, right: 5, bottom: 5, left: 5 },
    showHeader: true,
    showFooter: true,
    showLogo: true,
  },
  work_order: {
    paperSize: 'a4',
    orientation: 'portrait',
    copies: 1,
    margins: { top: 10, right: 10, bottom: 10, left: 10 },
    showHeader: true,
    showFooter: true,
    showLogo: true,
  },
  estimate: {
    paperSize: 'a4',
    orientation: 'portrait',
    copies: 1,
    margins: { top: 10, right: 10, bottom: 10, left: 10 },
    showHeader: true,
    showFooter: true,
    showLogo: true,
  },
  invoice: {
    paperSize: 'a4',
    orientation: 'portrait',
    copies: 1,
    margins: { top: 10, right: 10, bottom: 10, left: 10 },
    showHeader: true,
    showFooter: true,
    showLogo: true,
  },
}

// jsdom lacks the Web Animations API, CSS.supports, ResizeObserver and the
// paint entries that the ui-sdk controls use.
beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS = {
    ...(global.CSS || {}),
    supports: () => false,
  } as typeof CSS
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', {
      configurable: true,
      writable: true,
      value: () => [],
    })
  }
})

describe('the index of the company settings', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/role-permissions/effective') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ permissions: { manageUsers: true } }),
        } as Response
      }
      if (url === '/api/tenant') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ aiEnabled: false, aiConsentAcceptedAt: null }),
        } as unknown as Response
      }
      if (url === '/api/print-settings') {
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          json: async () => PRINT_SETTINGS,
        } as unknown as Response
      }
      return {
        ok: false,
        status: 404,
        json: async () => ({ error: 'Unexpected URL: ' + url }),
      } as unknown as Response
    }) as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('shows the translated sections of the settings in English', async () => {
    renderWithIntl(<SettingsPage />, { locale: 'en' })

    expect(await screen.findByRole('heading', { name: 'Settings', level: 1 })).toBeInTheDocument()
    expect(screen.getByText('Configure your business settings and preferences')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('Search settings...')).toBeInTheDocument()

    // The cards of the sections keep their English names.
    expect(await screen.findByRole('link', { name: /Staff/ })).toHaveAttribute(
      'href',
      '/c/acme/settings/staff',
    )
    expect(screen.getByRole('link', { name: /Warehouses/ })).toHaveAttribute(
      'href',
      '/c/acme/settings/warehouses',
    )

    // The panels of the page.
    expect(screen.getByText('Account Information')).toBeInTheDocument()
    expect(screen.getByText('AI Features')).toBeInTheDocument()
    expect(screen.getByText('Subscription')).toBeInTheDocument()
    expect(screen.getByText('Print Settings')).toBeInTheDocument()
    expect(screen.getByText('Company Logo')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Logout' })).toBeInTheDocument()
  })

  it('shows the translated sections of the settings in Arabic', async () => {
    renderWithIntl(<SettingsPage />, { locale: 'ar' })

    expect(await screen.findByRole('heading', { name: 'الإعدادات', level: 1 })).toBeInTheDocument()
    expect(screen.getByText('اضبط إعدادات شركتك وتفضيلاتها')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('ابحث في الإعدادات...')).toBeInTheDocument()

    const warehouses = document.querySelector('a[href="/c/acme/settings/warehouses"]')
    expect(warehouses).not.toBeNull()
    expect(warehouses).toHaveTextContent('المستودعات')
    expect(screen.getByText('معلومات الحساب')).toBeInTheDocument()
    expect(screen.getByText('إعدادات الطباعة')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'تسجيل الخروج' })).toBeInTheDocument()
  })

  it('searches the cards by their rendered title', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(<SettingsPage />, { locale: 'en' })

    const search = await screen.findByPlaceholderText('Search settings...')
    await screen.findByRole('link', { name: /Staff/ })
    await user.type(search, 'warehous')

    await waitFor(() => {
      expect(screen.queryByRole('link', { name: /Staff/ })).not.toBeInTheDocument()
    })
    expect(screen.getByRole('link', { name: /Warehouses/ })).toBeInTheDocument()
  })

  it('says that no card matches the search', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(<SettingsPage />, { locale: 'en' })

    const search = await screen.findByPlaceholderText('Search settings...')
    await user.type(search, 'nothing-matches-this')

    expect(
      await screen.findByText('No settings match "nothing-matches-this"'),
    ).toBeInTheDocument()
  })

  it('keeps the file manager card and its redirect', async () => {
    renderWithIntl(<SettingsPage />, { locale: 'en' })

    const filesCard = await screen.findByRole('link', { name: /File Manager/ })
    expect(filesCard).toHaveAttribute('href', '/c/acme/settings/files')
  })

  it('shows the print controls of a document in the chosen language', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(<SettingsPage />, { locale: 'en' })

    const printCard = await screen.findByRole('button', { name: 'Print Settings' })
    await user.click(printCard)

    const receipt = await screen.findByRole('button', { name: /Receipt/ })
    await user.click(receipt)

    expect(await screen.findByText('Paper Size')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Portrait' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Landscape' })).toBeInTheDocument()
    expect(screen.getByText('Default Copies')).toBeInTheDocument()
    expect(screen.getByText('Margins (mm)')).toBeInTheDocument()
    expect(screen.getByText('Show Header')).toBeInTheDocument()
  })

  it('shows the Arabic print controls of a document', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(<SettingsPage />, { locale: 'ar' })

    const printCard = await screen.findByRole('button', { name: 'إعدادات الطباعة' })
    await user.click(printCard)

    const receipt = await screen.findByRole('button', { name: /إيصال/ })
    await user.click(receipt)

    expect(await screen.findByText('حجم الورق')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'طولي' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'عرضي' })).toBeInTheDocument()
    expect(screen.getByText('إظهار الترويسة')).toBeInTheDocument()
  })

  it('opens the real consent dialog when the AI features are switched on', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(<SettingsPage />, { locale: 'en' })

    const toggle = await screen.findByRole('checkbox', { name: '' })
    await user.click(toggle)

    // The consent dialog is the real one, owned by one component.
    expect(
      await screen.findByRole('heading', { name: 'Enable AI Features' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'I Agree & Enable' })).toBeDisabled()
  })

  it('keeps the codes and the email of the account inside an LTR isolate', async () => {
    const { container } = renderWithIntl(<SettingsPage />, { locale: 'ar' })

    await screen.findByRole('heading', { name: 'الإعدادات', level: 1 })
    const isolates = container.querySelectorAll('bdi[dir="ltr"]')
    const values = Array.from(isolates).map((node) => node.textContent)
    expect(values).toEqual(expect.arrayContaining(['acme', 'waleed@example.com', 'owner']))
  })
})
