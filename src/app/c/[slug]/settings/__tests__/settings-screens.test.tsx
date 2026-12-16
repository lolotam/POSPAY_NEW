import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'

/**
 * The live administration screens of the company settings.
 *
 * Every screen of this part reads its words from the settings namespace, so
 * a screen that shows English in Arabic (or the other way round) is a
 * regression of the namespace.
 */

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: {
      user: {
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

jest.mock('@/hooks', () => {
  const actual = jest.requireActual<typeof import('@/hooks')>('@/hooks')
  const { useEffect, useRef } = jest.requireActual<typeof import('react')>('react')
  return {
    ...actual,
    // The real hook loads the data when the screen mounts; the test keeps that
    // behaviour and only leaves out the websocket.
    useRealtimeData: (fetchFn: () => void | Promise<void>) => {
      const ref = useRef(fetchFn)
      ref.current = fetchFn
      useEffect(() => {
        void ref.current()
      }, [])
    },
  }
})

jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompany: () => ({ tenantSlug: 'acme', role: 'owner' }),
  useCompanyOptional: () => null,
}))

jest.mock('@/hooks/useMyScope', () => ({
  useMyScope: () => ({ scope: { mode: 'company' }, loading: false, error: null }),
}))


jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn() },
}))

import ModuleAccessPage from '../module-access/page'
import WarehousesPage from '../warehouses/page'
import PosProfilesPage from '../pos-profiles/page'
import BranchesPage from '../branches/page'
import LoyaltyPage from '../loyalty/page'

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

describe('the live administration screens of the settings', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.startsWith('/api/pos-profiles')) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              id: 'p-1',
              name: 'Front Counter',
              code: 'FRONT',
              isDefault: true,
              status: 'active',
              paymentMethods: [],
              users: [],
            },
            { id: 'p-2', name: 'Default POS', code: 'DEFAULT', status: 'active' },
          ],
        } as unknown as Response
      }
      if (url.startsWith('/api/warehouses')) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              id: 'w-1',
              name: 'Main Warehouse',
              code: 'MAIN',
              address: 'Kuwait City',
              phone: null,
              email: null,
              isDefault: true,
              isActive: true,
            },
          ],
        } as unknown as Response
      }
      if (url === '/api/branches') {
        return { ok: true, json: async () => [
          { id: 'b-1', name: 'Main Branch', code: 'MAIN', activityName: 'supermarket', activityNameAr: null, activityIsActive: true },
        ] } as Response
      }
      if (url === '/api/activities') {
        return { ok: true, json: async () => [] } as Response
      }
      if (url === '/api/loyalty-programs') {
        return { ok: true, json: async () => ({ name: 'Loyalty Rewards' }) } as Response
      }
      if (url === '/api/module-access') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            access: [
              { moduleKey: 'dashboard', role: 'owner', isEnabled: true },
              { moduleKey: 'stock', role: 'manager', isEnabled: false },
            ],
          }),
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

  it('shows the module access screen in English', async () => {
    renderWithIntl(<ModuleAccessPage />, { locale: 'en' })

    expect(
      await screen.findByRole('heading', { name: 'Module Access Control' }),
    ).toBeInTheDocument()
    expect(screen.getByText('Dashboard')).toBeInTheDocument()
    expect(screen.getByText('Stock')).toBeInTheDocument()
  })

  it('shows the warehouses screen in English', async () => {
    renderWithIntl(<WarehousesPage />, { locale: 'en' })

    expect((await screen.findAllByText('Warehouses')).length).toBeGreaterThan(0)
    expect(await screen.findByText('Main Warehouse')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add Warehouse' })).toBeInTheDocument()
  })

  it('shows the warehouses screen in Arabic', async () => {
    renderWithIntl(<WarehousesPage />, { locale: 'ar' })

    expect((await screen.findAllByText('المستودعات')).length).toBeGreaterThan(0)
    expect(await screen.findByText('Main Warehouse')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'إضافة مستودع' })).toBeInTheDocument()
  })

  it('shows the POS profiles screen in English and in Arabic', async () => {
    const { unmount } = renderWithIntl(<PosProfilesPage />, { locale: 'en' })

    expect((await screen.findAllByText('POS Profile')).length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'Add Profile' })).toBeInTheDocument()
    expect(await screen.findByText('Default POS')).toBeInTheDocument()
    unmount()

    renderWithIntl(<PosProfilesPage />, { locale: 'ar' })

    expect((await screen.findAllByText('ملف نقطة البيع')).length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'إضافة ملف' })).toBeInTheDocument()
    expect(await screen.findByText('نقطة البيع الافتراضية')).toBeInTheDocument()
    expect(screen.getByText('Front Counter')).toBeInTheDocument()
  })

  it.each([
    ['en', 'Add Warehouse', 'Create', 'Name is required', 'Code is required'],
    ['ar', 'إضافة مستودع', 'إنشاء', 'الاسم مطلوب', 'الرمز مطلوب'],
  ] as const)('shows the warehouse field errors in %s', async (locale, add, create, nameError, codeError) => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(<WarehousesPage />, { locale })
    await user.click(await screen.findByRole('button', { name: add }))
    expect(screen.queryByText(nameError)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: create }))
    expect(await screen.findByText(nameError)).toBeVisible()
    expect(screen.getByText(codeError)).toBeVisible()
  })

  it.each([['en', 'Supermarket'], ['ar', 'سوبرماركت']] as const)(
    'localizes a seeded branch activity in %s',
    async (locale, label) => {
      renderWithIntl(<BranchesPage />, { locale })
      expect(await screen.findByText(label)).toBeInTheDocument()
    },
  )

  // The program name is editable data: the field shows the stored value in
  // every language, so saving never writes a translation over it.
  it.each(['en', 'ar'] as const)(
    'shows the stored loyalty program name in %s',
    async (locale) => {
      renderWithIntl(<LoyaltyPage />, { locale })
      expect(await screen.findByDisplayValue('Loyalty Rewards')).toBeInTheDocument()
    },
  )

  // LOYALTY-SETTINGS-390: the 720px tiers table scrolls inside its own box with
  // a smaller font, and nothing above it can be stretched by the table.
  it.each(['en', 'ar'] as const)('keeps the loyalty tiers table inside its own scroll box in %s', async (locale) => {
    renderWithIntl(<LoyaltyPage />, { locale })
    await screen.findByDisplayValue('Loyalty Rewards')
    const table = screen.getAllByRole('table')[0]
    const box = table.closest('[role="region"]') as HTMLElement
    expect(box.className).toContain('overflow-x-auto')
    // Positioned, so the visually hidden / absolute checkbox inputs inside the table are clipped by the box
    // and cannot widen the page (QA: documentElement.scrollWidth 718 en / 728 ar at 390).
    expect(box.className).toContain('relative')
    expect(box.className).toContain('max-w-full')
    expect(table.className).toContain('min-w-[720px]')
    expect(table.className).toContain('text-[11px]')
    // Every ancestor up to the page root may shrink, so the box and not the page scrolls.
    let node: HTMLElement | null = box.parentElement
    const root = table.closest('.max-w-4xl') as HTMLElement
    while (node && node !== root.parentElement) {
      expect(node === root || node.className.includes('min-w-0') || node.className.includes('w-full')).toBe(true)
      node = node.parentElement
    }
  })

  it('shows the module access screen in Arabic', async () => {
    renderWithIntl(<ModuleAccessPage />, { locale: 'ar' })

    expect(
      await screen.findByRole('heading', { name: 'التحكم في وصول الوحدات' }),
    ).toBeInTheDocument()
    expect(screen.getByText('لوحة المعلومات')).toBeInTheDocument()
    expect(screen.getByText('المخزون')).toBeInTheDocument()
  })
})
