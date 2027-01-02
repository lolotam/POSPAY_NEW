import { act, cleanup, screen, waitFor } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'

const mockUseSession = jest.fn()

jest.mock('next/server', () => ({
  NextResponse: {
    json: jest.fn(),
  },
}))

jest.mock('next-auth/react', () => ({
  useSession: () => mockUseSession(),
}))

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  usePathname: () => '/c/test-shop/barcode/settings',
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
    warning: jest.fn(),
    info: jest.fn(),
  },
}))

import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { toast } from '@/components/ui/toast'
import { __resetMyScopeCacheForTests } from '@/hooks/useMyScope'
import { __resetSharedReadsForTests } from '@/lib/client/shared-read'
import BarcodeLabelSettingsPage from '@/app/c/[slug]/barcode/settings/page'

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

const COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

function renderPage(company: CompanyContext = COMPANY) {
  mockUseSession.mockReturnValue({
    data: {
      user: {
        id: company.isOwner ? 'test-label-owner' : 'test-label-manager',
        tenantId: company.tenantId,
        tenantSlug: company.tenantSlug,
        role: company.role,
        isOwner: company.isOwner,
      },
    },
    status: 'authenticated',
  })

  const fetchSettings = global.fetch
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url === '/api/role-permissions/effective') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ permissions: { manageSettings: company.isOwner } }),
      } as Response
    }
    if (url === '/api/my/scope') {
      return {
        ok: true,
        status: 200,
        json: async () => company.isOwner ? { mode: 'company' } : { mode: 'scoped', branchIds: ['branch-1'] },
      } as Response
    }
    return fetchSettings(input, init)
  })

  return render(
    <CompanyContextProvider value={company}>
      <BarcodeLabelSettingsPage />
    </CompanyContextProvider>,
  )
}

describe('BarcodeLabelSettingsPage', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    __resetMyScopeCacheForTests()
    __resetSharedReadsForTests()
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] })
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/label-settings' && (!init?.method || init.method === 'GET')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ codeWord: 'MAKEPROFIT' }),
        } as Response
      }
      if (url === '/api/label-settings' && init?.method === 'PUT') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true }),
        } as Response
      }
      return {
        ok: false,
        status: 404,
        json: async () => ({ error: `Unexpected URL: ${url}` }),
      } as Response
    })
  })

  afterEach(() => {
    // Unmount while fake timers are still installed so a pending debounce is cleared, then restore the clock.
    cleanup()
    jest.runOnlyPendingTimers()
    jest.useRealTimers()
    global.fetch = originalFetch
  })

  it('loads saved codeWord on mount and renders digit mapping legend for 10 unique letters', async () => {
    renderPage()

    expect(screen.getByRole('heading', { name: 'Label Settings' })).toBeInTheDocument()
    expect(screen.getByText('Loading...')).toBeInTheDocument()

    const input = await screen.findByPlaceholderText('e.g. MAKEPROFIT')
    expect(input).toHaveValue('MAKEPROFIT')
    expect(
      screen.getByText('M=1 A=2 K=3 E=4 P=5 R=6 O=7 F=8 I=9 T=0'),
    ).toBeInTheDocument()
    expect(global.fetch).toHaveBeenCalledWith('/api/label-settings')
  })

  it('shows empty helper text when no codeWord is configured', async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ codeWord: '' }),
    }) as Response)

    renderPage()

    const input = await screen.findByPlaceholderText('e.g. MAKEPROFIT')
    expect(input).toHaveValue('')
    expect(
      screen.getByText(
        'Enter a 10-letter word where each letter maps to a digit (1-9, 0). Example: MAKEPROFIT',
      ),
    ).toBeInTheDocument()
  })

  it('uppercases input, strips non-letters, validates uniqueness, and sends PUT /api/label-settings', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/label-settings' && (!init?.method || init.method === 'GET')) {
        return { ok: true, status: 200, json: async () => ({ codeWord: '' }) } as Response
      }
      if (url === '/api/label-settings' && init?.method === 'PUT') {
        return { ok: true, status: 200, json: async () => ({ success: true }) } as Response
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response
    })

    renderPage()

    const input = await screen.findByPlaceholderText('e.g. MAKEPROFIT')
    await user.type(input, 'aa12')

    expect(input).toHaveValue('AA')
    expect(screen.getByText('Each letter must be unique')).toBeInTheDocument()

    await user.clear(input)
    await user.paste('blacksmith')

    expect(input).toHaveValue('BLACKSMITH')
    expect(screen.queryByText('Each letter must be unique')).not.toBeInTheDocument()
    expect(
      screen.getByText('B=1 L=2 A=3 C=4 K=5 S=6 M=7 I=8 T=9 H=0'),
    ).toBeInTheDocument()

    // No PUT should fire before the 800ms debounce window elapses
    act(() => {
      jest.advanceTimersByTime(799)
    })
    const putCallsBefore = (global.fetch as jest.Mock).mock.calls.filter(
      ([url, init]) => url === '/api/label-settings' && init?.method === 'PUT',
    )
    expect(putCallsBefore).toHaveLength(0)

    // The save fires exactly at 800ms
    await act(async () => {
      jest.advanceTimersByTime(1)
    })

    const putCallsAfter = (global.fetch as jest.Mock).mock.calls.filter(
      ([url, init]) => url === '/api/label-settings' && init?.method === 'PUT',
    )
    expect(putCallsAfter).toHaveLength(1)
    expect(global.fetch).toHaveBeenCalledWith(
      '/api/label-settings',
      expect.objectContaining({
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ codeWord: 'BLACKSMITH' }),
      }),
    )
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('Label settings saved')
    })
  })

  it('keeps label settings non-editable without manageSettings and schedules no save', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/label-settings' && (!init?.method || init.method === 'GET')) {
        return { ok: true, status: 200, json: async () => ({ codeWord: '' }) } as Response
      }
      return { ok: false, status: 403, json: async () => ({ error: 'Forbidden' }) } as Response
    })

    await act(async () => {
      renderPage({ ...COMPANY, role: 'manager', isOwner: false })
    })

    const input = screen.queryByRole<HTMLInputElement>('textbox', { name: 'Code Word (10 unique letters)' })
    const editable = input !== null && !input.matches(':disabled') && !input.readOnly
    if (editable) await user.type(input, 'abcdefghij')

    await act(async () => {
      jest.advanceTimersByTime(800)
    })

    const saveRequests = jest.mocked(global.fetch).mock.calls.filter(
      ([url, init]) => url === '/api/label-settings' && init?.method === 'PUT',
    )
    expect({ editable, saveRequests: saveRequests.length }).toEqual({ editable: false, saveRequests: 0 })
  })

  it('shows server error toast when PUT /api/label-settings fails', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/label-settings' && (!init?.method || init.method === 'GET')) {
        return { ok: true, status: 200, json: async () => ({ codeWord: '' }) } as Response
      }
      if (url === '/api/label-settings' && init?.method === 'PUT') {
        return {
          ok: false,
          status: 400,
          json: async () => ({ error: 'Code word must have 10 unique letters' }),
        } as Response
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response
    })

    renderPage()

    const input = await screen.findByPlaceholderText('e.g. MAKEPROFIT')
    await user.click(input)
    await user.paste('BLACKSMITH')

    await act(async () => {
      jest.advanceTimersByTime(800)
    })

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Code word must have 10 unique letters')
    })
  })
})
