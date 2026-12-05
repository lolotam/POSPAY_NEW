import { useEffect } from 'react'
import { screen, waitFor, within } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'

jest.mock('next/server', () => ({
  NextResponse: {
    json: jest.fn(),
  },
}))

jest.mock('next-auth/react', () => ({
  useSession: jest.fn(() => ({ data: null, status: 'unauthenticated' })),
}))

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  usePathname: () => '/c/test-shop/barcode/label-templates',
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('@/hooks', () => ({
  useRealtimeData: (fetchFn: () => void | Promise<void>) => {
    useEffect(() => {
      void fetchFn()
    }, [fetchFn])
    return { refresh: fetchFn, isRealtime: false, isConnected: false }
  },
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
import BarcodeLabelTemplatesPage from '@/app/c/[slug]/barcode/label-templates/page'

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

const TEMPLATES = [
  {
    id: 'tpl-1',
    name: 'Standard Price Tag',
    description: 'Barcode + price',
    widthMm: '50',
    heightMm: '30',
    isDefault: true,
    isActive: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    elements: [{ id: 'e1' }, { id: 'e2' }, { id: 'e3' }],
  },
  {
    id: 'tpl-2',
    name: 'Jewelry Tag',
    description: null,
    widthMm: '30',
    heightMm: '20',
    isDefault: false,
    isActive: true,
    createdAt: '2026-01-02T00:00:00.000Z',
    elements: [{ id: 'e4' }],
  },
]

function renderPage() {
  return render(
    <CompanyContextProvider value={COMPANY}>
      <BarcodeLabelTemplatesPage />
    </CompanyContextProvider>,
  )
}

describe('BarcodeLabelTemplatesPage', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/label-templates' && (!init?.method || init.method === 'GET')) {
        return { ok: true, status: 200, json: async () => TEMPLATES } as Response
      }
      if (url === '/api/label-templates/tpl-2/set-default' && init?.method === 'POST') {
        return { ok: true, status: 200, json: async () => ({ success: true }) } as Response
      }
      if (url === '/api/label-templates/tpl-2' && init?.method === 'DELETE') {
        return { ok: true, status: 200, json: async () => ({ success: true }) } as Response
      }
      return { ok: false, status: 404, json: async () => ({ error: `Unexpected URL: ${url}` }) } as Response
    })
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('shows loading state then renders template rows and navigation links', async () => {
    renderPage()

    expect(screen.getByText('Loading label templates...')).toBeInTheDocument()

    expect(await screen.findByRole('heading', { name: 'Label Templates' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'New Template' })).toHaveAttribute(
      'href',
      '/c/test-shop/barcode/label-templates/new',
    )

    const row1 = screen.getByRole('row', { name: /Standard Price Tag/ })
    expect(within(row1).getByRole('link', { name: 'Standard Price Tag' })).toHaveAttribute(
      'href',
      '/c/test-shop/barcode/label-templates/tpl-1',
    )
    expect(within(row1).getByText('Barcode + price')).toBeInTheDocument()
    expect(within(row1).getByText('50 x 30 mm')).toBeInTheDocument()
    expect(within(row1).getByText('3')).toBeInTheDocument()
    expect(within(row1).queryByTitle('Set as default')).not.toBeInTheDocument()
    expect(within(row1).getByTitle('Edit')).toHaveAttribute(
      'href',
      '/c/test-shop/barcode/label-templates/tpl-1',
    )

    const row2 = screen.getByRole('row', { name: /Jewelry Tag/ })
    expect(within(row2).getByText('30 x 20 mm')).toBeInTheDocument()
    expect(within(row2).getByText('1')).toBeInTheDocument()
    expect(within(row2).getByTitle('Set as default')).toBeInTheDocument()
  })

  it('filters templates by search text and shows no-match message', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()

    await screen.findByRole('link', { name: 'Standard Price Tag' })

    const searchInput = screen.getByPlaceholderText('Search templates...')
    await user.type(searchInput, 'Jewelry')

    expect(screen.queryByRole('link', { name: 'Standard Price Tag' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Jewelry Tag' })).toBeInTheDocument()

    await user.clear(searchInput)
    await user.type(searchInput, 'Nonexistent')
    expect(screen.getByText('No templates match your search')).toBeInTheDocument()
  })

  it('renders empty state when no templates exist', async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => [],
    }) as Response)

    renderPage()
    expect(
      await screen.findByText('No label templates yet. Create your first template!'),
    ).toBeInTheDocument()
  })

  it('calls POST /api/label-templates/:id/set-default and reports success or error toast', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()

    const row2 = await screen.findByRole('row', { name: /Jewelry Tag/ })
    await user.click(within(row2).getByTitle('Set as default'))

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/label-templates/tpl-2/set-default', {
        method: 'POST',
      })
    })
    expect(toast.success).toHaveBeenCalledWith('Default template updated')

    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/label-templates') {
        return { ok: true, status: 200, json: async () => TEMPLATES } as Response
      }
      if (url === '/api/label-templates/tpl-2/set-default' && init?.method === 'POST') {
        return { ok: false, status: 500, json: async () => ({ error: 'Failed' }) } as Response
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response
    })

    await user.click(within(row2).getByTitle('Set as default'))
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Failed to set default')
    })
  })

  it('opens confirmation modal on delete and sends DELETE /api/label-templates/:id when confirmed', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()

    const row2 = await screen.findByRole('row', { name: /Jewelry Tag/ })
    await user.click(within(row2).getByTitle('Delete'))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Delete Label Template')).toBeInTheDocument()
    expect(
      within(dialog).getByText('Are you sure you want to delete this template? This action cannot be undone.'),
    ).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/label-templates/tpl-2', {
        method: 'DELETE',
      })
    })
    expect(toast.success).toHaveBeenCalledWith('Template deleted')
  })

  it('shows error toast when delete request fails', async () => {
    const user = userEvent.setup({ delay: null })
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/label-templates') {
        return { ok: true, status: 200, json: async () => TEMPLATES } as Response
      }
      if (url === '/api/label-templates/tpl-2' && init?.method === 'DELETE') {
        return { ok: false, status: 400, json: async () => ({ error: 'Cannot delete' }) } as Response
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response
    })

    renderPage()

    const row2 = await screen.findByRole('row', { name: /Jewelry Tag/ })
    await user.click(within(row2).getByTitle('Delete'))

    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Failed to delete template')
    })
  })
})
