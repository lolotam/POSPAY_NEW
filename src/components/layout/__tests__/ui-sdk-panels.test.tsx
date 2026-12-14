import { fireEvent, renderHook, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'

// jsdom has no Web Animations API and no performance entries; the ui-sdk
// presence layer and the alert fetching code ask for them.
beforeAll(() => {
  Element.prototype.getAnimations = () => []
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

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: {
      user: {
        name: 'Ada Lovelace',
        role: 'owner',
        businessType: 'retail',
        accountId: 'acct-1',
        tenantName: 'Acme Retail',
      },
    },
  }),
  signOut: jest.fn(() => Promise.resolve()),
}))

jest.mock('@/components/providers/ThemeProvider', () => ({
  useTheme: () => ({ theme: 'dark', setTheme: mockSetTheme, resolvedTheme: 'dark' }),
}))

jest.mock('@/hooks', () => {
  const { useEffect, useRef } = jest.requireActual<typeof import('react')>('react')
  return {
    useRealtimeData: (callback: () => void) => {
      const ref = useRef(callback)
      ref.current = callback
      useEffect(() => {
        ref.current()
      }, [])
    },
  }
})

const mockSetTheme = jest.fn()
const mockPush = jest.fn()
const mockUsePathname = jest.fn(() => '/c/acme/items')
const mockUseSearchParams = jest.fn(() => new URLSearchParams())

jest.mock('next/server', () => ({
  NextResponse: {
    json: jest.fn(),
  },
}))

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
  usePathname: () => mockUsePathname(),
  useSearchParams: () => mockUseSearchParams(),
}))

jest.mock('@/hooks/useModuleAccess', () => ({
  useModuleAccess: () => ({
    isModuleEnabled: () => true,
    loaded: true,
    loadError: false,
  }),
}))

jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompany: () => ({ tenantSlug: 'acme' }),
  useCompanyOptional: () => ({ tenantSlug: 'acme', businessType: 'retail' }),
}))

jest.mock('@/components/modals/BugReportModal', () => ({
  BugReportModal: () => null,
}))

jest.mock('@/components/layout/SystemAnnouncement', () => ({
  SystemAnnouncement: () => null,
}))

jest.mock('@/components/layout/TrialBanner', () => ({
  TrialBanner: () => null,
}))

jest.mock('@/components/layout/StorageBanner', () => ({
  StorageBanner: () => null,
}))

import { __resetSharedReadsForTests } from '@/lib/client/shared-read'
import { AlertBell } from '@/components/layout/AlertBell'
import { CompanySwitcher } from '@/components/layout/CompanySwitcher'
import { ThemeToggle } from '@/components/ui/theme-toggle'
import { GlobalSearch } from '@/components/layout/GlobalSearch'
import { TenantShell } from '@/components/pospay/TenantShell'
import { usePanelAlign } from '@/lib/ui/use-panel-align'

beforeEach(() => {
  jest.clearAllMocks()
  __resetSharedReadsForTests()
  document.documentElement.dir = ''
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url.includes('/api/my-companies')) {
      return { ok: true, json: async () => [] }
    }
    return {
      ok: true,
      json: async () => ({
        data: [
          {
            id: 'a1',
            type: 'insight',
            severity: 'low',
            title: 'Slow sales on Tuesday',
            message: '',
            entityType: null,
            entityId: null,
            metadata: null,
            readAt: null,
            dismissedAt: null,
            createdAt: new Date().toISOString(),
          },
        ],
        unreadCount: 1,
      }),
    }
  }) as unknown as typeof fetch
})

describe('AlertBell on ui-sdk Popover', () => {
  it('opens the panel on the trigger and closes it with Escape', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(<AlertBell />)

    const trigger = screen.getByRole('button', { name: 'AI Alerts' })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')

    await user.click(trigger)
    // The alert list arrives from fetch after the panel opens; wait for it before asserting the heading.
    expect(await screen.findByText('Slow sales on Tuesday')).toBeInTheDocument()
    expect(screen.getByText('AI Alerts')).toBeInTheDocument()
    expect(trigger).toHaveAttribute('aria-expanded', 'true')

    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(screen.queryByText('Slow sales on Tuesday')).not.toBeInTheDocument()
    })
  })

  it('closes on outside click and returns focus to trigger on Escape from inside', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(
      <div>
        <div data-testid="outside">Outside</div>
        <AlertBell />
      </div>,
    )

    const trigger = screen.getByRole('button', { name: 'AI Alerts' })
    await user.click(trigger)
    await waitFor(() => {
      expect(screen.getByText('Slow sales on Tuesday')).toBeInTheDocument()
    })

    await user.click(screen.getByTestId('outside'))
    await waitFor(() => {
      expect(screen.queryByText('Slow sales on Tuesday')).not.toBeInTheDocument()
    })

    await user.click(trigger)
    const viewAll = await screen.findByRole('link', { name: 'View all logs' })
    viewAll.focus()
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(screen.queryByText('Slow sales on Tuesday')).not.toBeInTheDocument()
      expect(document.activeElement).toBe(trigger)
    })
  })

  it('keeps the legacy panel surface and viewport-capped classes', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(<AlertBell />)

    await user.click(screen.getByRole('button', { name: 'AI Alerts' }))
    await waitFor(() => {
      expect(screen.getByText('Slow sales on Tuesday')).toBeInTheDocument()
    })

    const panel = document.querySelector('[data-slot="popover-content"]')
    expect(panel).toHaveClass(
      'w-80',
      'sm:w-96',
      'bg-white',
      'shadow-lg',
      'max-h-[min(480px,var(--available-height))]',
      'max-w-[var(--available-width)]',
    )
  })

  it('does not re-fetch alerts on re-render', async () => {
    const { rerender } = renderWithIntl(<AlertBell />)
    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledTimes(1)
    })

    rerender(<AlertBell className="extra" />)
    expect(global.fetch).toHaveBeenCalledTimes(1)
  })
})

describe('usePanelAlign RTL alignment', () => {
  it('keeps legacy panels on their physical side in RTL while shell keeps logical alignment', () => {
    document.documentElement.dir = 'ltr'
    expect(renderHook(() => usePanelAlign('legacy', 'right', 'start')).result.current).toBe('end')
    expect(renderHook(() => usePanelAlign('legacy', 'left', 'start')).result.current).toBe('start')
    expect(renderHook(() => usePanelAlign('shell', 'right', 'start')).result.current).toBe('start')
    expect(renderHook(() => usePanelAlign('shell', 'right', 'end')).result.current).toBe('end')

    document.documentElement.dir = 'rtl'
    expect(renderHook(() => usePanelAlign('legacy', 'right', 'start')).result.current).toBe('start')
    expect(renderHook(() => usePanelAlign('legacy', 'left', 'start')).result.current).toBe('end')
    expect(renderHook(() => usePanelAlign('shell', 'right', 'start')).result.current).toBe('start')
    expect(renderHook(() => usePanelAlign('shell', 'right', 'end')).result.current).toBe('end')
  })
})

describe('CompanySwitcher on ui-sdk Menu', () => {
  it('lists the companies and navigates to the dashboard', async () => {
    const user = userEvent.setup({ delay: null })
    ;(global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      json: async () => [
        { id: 'c1', name: 'Acme Retail', slug: 'acme', businessType: 'retail', status: 'active', role: 'owner', isOwner: true, subscription: null },
        { id: 'c2', name: 'Beta Motors', slug: 'beta', businessType: 'retail', status: 'active', role: 'owner', isOwner: true, subscription: null },
      ],
    })

    renderWithIntl(<CompanySwitcher currentSlug="acme" />)

    await waitFor(() => {
      expect(screen.getByText('Acme Retail')).toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: /Acme Retail/ }))
    await waitFor(() => {
      expect(screen.getByRole('menu')).toBeInTheDocument()
    })
    expect(screen.getByText('Switch Company')).toBeInTheDocument()
    expect(screen.getByText('Manage Companies')).toBeInTheDocument()

    await user.click(screen.getByText('Beta Motors'))
    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith('/c/beta/dashboard')
    })
  })

  it('closes on outside click, returns focus to trigger on Escape, and exposes group chevron rotation', async () => {
    const user = userEvent.setup({ delay: null })
    ;(global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      json: async () => [
        { id: 'c1', name: 'Acme Retail', slug: 'acme', businessType: 'retail', status: 'active', role: 'owner', isOwner: true, subscription: null },
        { id: 'c2', name: 'Beta Motors', slug: 'beta', businessType: 'retail', status: 'active', role: 'owner', isOwner: true, subscription: null },
      ],
    })

    renderWithIntl(
      <div>
        <div data-testid="outside">Outside</div>
        <CompanySwitcher currentSlug="acme" />
      </div>,
    )

    const trigger = await screen.findByRole('button', { name: /Acme Retail/ })
    expect(trigger).toHaveClass('group')
    expect(trigger.querySelector(':scope > svg')).toHaveClass('group-data-open:rotate-180')

    await user.click(trigger)
    await waitFor(() => {
      expect(screen.getByRole('menu')).toBeInTheDocument()
    })

    await user.click(screen.getByTestId('outside'))
    await waitFor(() => {
      expect(screen.queryByRole('menu')).toBeNull()
    })

    await user.click(trigger)
    const item = await screen.findByRole('menuitem', { name: /Beta Motors/ })
    item.focus()
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(screen.queryByRole('menu')).toBeNull()
      expect(document.activeElement).toBe(trigger)
    })
  })
})

describe('ThemeToggle on ui-sdk Menu', () => {
  it('shows the radio items, overrides SDK min-width for w-36, closes on outside click, and returns focus on Escape', async () => {
    const user = userEvent.setup({ delay: null })
    const onThemeChange = jest.fn()
    renderWithIntl(
      <div>
        <div data-testid="outside">Outside</div>
        <ThemeToggle onThemeChange={onThemeChange} />
      </div>,
    )

    const trigger = screen.getByRole('button', { name: 'Toggle theme' })
    await user.click(trigger)
    await waitFor(() => {
      expect(screen.getByRole('menu')).toBeInTheDocument()
    })
    expect(screen.getByRole('menu')).toHaveClass('min-w-0', 'w-36')
    expect(screen.getByText('Light')).toBeInTheDocument()
    expect(screen.getByText('Dark')).toBeInTheDocument()
    expect(screen.getByText('System')).toBeInTheDocument()

    await user.click(screen.getByTestId('outside'))
    await waitFor(() => {
      expect(screen.queryByRole('menu')).toBeNull()
    })

    await user.click(trigger)
    const systemItem = await screen.findByRole('menuitemradio', { name: 'System' })
    systemItem.focus()
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(screen.queryByRole('menu')).toBeNull()
      expect(document.activeElement).toBe(trigger)
    })

    await user.click(trigger)
    await user.click(await screen.findByText('System'))
    await waitFor(() => {
      expect(mockSetTheme).toHaveBeenCalledWith('system')
    })
    expect(onThemeChange).toHaveBeenCalledWith('system')
  })
})

describe('GlobalSearch on ui-sdk Autocomplete', () => {
  it.each([
    ['en', 'Win32', 'Search... (Ctrl+K)'],
    ['ar', 'Win32', 'بحث... (Ctrl+K)'],
    ['en', 'MacIntel', 'Search... (⌘K)'],
    ['ar', 'MacIntel', 'بحث... (⌘K)'],
  ] as const)('uses the %s placeholder for %s', (locale, platform, placeholder) => {
    // A desktop with a mouse; the platform is read from the user agent.
    const userAgent = platform === 'MacIntel'
      ? 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Safari/605.1.15'
      : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36'
    const agentGetter = jest.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(userAgent)
    const originalMatchMedia = window.matchMedia
    window.matchMedia = ((query: string) => ({
      matches: query.includes('pointer: fine'),
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    })) as typeof window.matchMedia
    try {
      renderWithIntl(<GlobalSearch />, { locale })
      expect(screen.getByRole('combobox')).toHaveAttribute('placeholder', placeholder)
    } finally {
      agentGetter.mockRestore()
      window.matchMedia = originalMatchMedia
    }
  })

  it.each([
    ['en', 'Search...'],
    ['ar', 'بحث...'],
  ] as const)('uses the %s placeholder without a shortcut on a touch device', (locale, placeholder) => {
    const originalMatchMedia = window.matchMedia
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    })) as typeof window.matchMedia
    try {
      renderWithIntl(<GlobalSearch />, { locale })
      expect(screen.getByRole('combobox')).toHaveAttribute('placeholder', placeholder)
    } finally {
      window.matchMedia = originalMatchMedia
    }
  })

  it('focuses the field through the owner ref, supports ArrowDown then Enter navigation, and caps panel height', async () => {
    const user = userEvent.setup({ delay: null })
    const inputRef = { current: null as HTMLInputElement | null }
    ;(global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      json: async () => ({
        query: 'ac',
        totalCount: 1,
        results: {
          customers: [{ id: 'k1', type: 'customer', title: 'Acme Client', subtitle: 'Riyadh', url: '/c/acme/customers/k1' }],
          vehicles: [], workOrders: [], estimates: [], sales: [], items: [], suppliers: [], categories: [], purchaseOrders: [], pages: [],
        },
      }),
    })

    renderWithIntl(<GlobalSearch inputRef={inputRef} />)

    const input = screen.getByRole('combobox', { name: 'Search' })
    expect(input).toBe(inputRef.current)

    await user.type(input, 'ac')
    await waitFor(() => {
      expect(screen.getByText('Acme Client')).toBeInTheDocument()
    })
    expect(screen.getByText('1 result found')).toBeInTheDocument()
    expect(document.querySelector('[data-slot="autocomplete-content"]')).toHaveClass(
      'max-h-[min(24rem,var(--available-height))]',
    )

    await user.keyboard('{ArrowDown}{Enter}')
    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith('/c/acme/customers/k1')
    })
  })

  it('keeps a single Ctrl+K owner inside TenantShell and ignores Ctrl+K when disableShortcut is set', async () => {
    const user = userEvent.setup({ delay: null })
    const inputRef = { current: null as HTMLInputElement | null }
    const { unmount } = renderWithIntl(
      <div>
        <button type="button">Outside focus</button>
        <GlobalSearch inputRef={inputRef} disableShortcut />
      </div>,
    )

    const outsideButton = screen.getByRole('button', { name: 'Outside focus' })
    outsideButton.focus()
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true })
    expect(document.activeElement).toBe(outsideButton)
    unmount()

    const preventDefaultSpy = jest.spyOn(KeyboardEvent.prototype, 'preventDefault')
    renderWithIntl(
      <TenantShell
        tenantName="Acme Retail"
        userEmail="owner@acme.test"
        appVersion="1.0.0"
        companySlug="acme"
      >
        <div>Body</div>
      </TenantShell>,
    )

    const shellInput = screen.getByRole('combobox', { name: 'Search' })

    // Open the drawer first: if two shortcut owners existed, GlobalSearch would
    // focus immediately before the drawer settled, and preventDefault would fire twice.
    await user.click(screen.getByRole('button', { name: 'Open navigation' }))
    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'Module navigation' })).toBeInTheDocument()
    })

    preventDefaultSpy.mockClear()
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true })
    expect(preventDefaultSpy).toHaveBeenCalledTimes(1)

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Module navigation' })).toBeNull()
      expect(document.activeElement).toBe(shellInput)
    })
    preventDefaultSpy.mockRestore()
  })

  it('renders AlertBell in Arabic when locale is ar', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(<AlertBell />, { locale: 'ar' })

    const trigger = screen.getByRole('button', { name: 'تنبيهات الذكاء الاصطناعي' })
    expect(screen.queryByRole('button', { name: 'AI Alerts' })).not.toBeInTheDocument()

    await user.click(trigger)
    expect(await screen.findByText('عرض كل السجلات')).toBeInTheDocument()
    expect(screen.queryByText('View all logs')).not.toBeInTheDocument()
  })

  it('falls back cleanly when a search result type is "constructor" without logging console.error', async () => {
    const user = userEvent.setup({ delay: null })
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    ;(global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      json: async () => ({
        query: 'proto',
        totalCount: 1,
        results: {
          customers: [{ id: 'k-proto', type: 'constructor', title: 'Proto Safe Item', url: '/c/acme/items/k-proto' }],
          vehicles: [], workOrders: [], estimates: [], sales: [], items: [], suppliers: [], categories: [], purchaseOrders: [], pages: [],
        },
      }),
    })

    try {
      renderWithIntl(<GlobalSearch />)
      const input = screen.getByRole('combobox', { name: 'Search' })
      await user.type(input, 'proto')

      await waitFor(() => {
        expect(screen.getByText('Proto Safe Item')).toBeInTheDocument()
      })
      expect(screen.getByText('constructor')).toBeInTheDocument()
      expect(errorSpy).not.toHaveBeenCalled()
    } finally {
      errorSpy.mockRestore()
    }
  })
})
