import { screen, waitFor } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'

// Importing `@/hooks` barrel transitively evaluates `usePermission` -> `next-auth/react` (ESM) & `next/server`.
jest.mock('next/server', () => ({
  NextResponse: {
    json: jest.fn(),
  },
}))

jest.mock('next-auth/react', () => ({
  useSession: jest.fn(() => ({ data: null, status: 'unauthenticated' })),
}))

import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { CategoryFormModal } from '@/components/modals/CategoryFormModal'

// jsdom lacks Web Animations API, CSS.supports, ResizeObserver, paint entries, and element geometry.
beforeAll(() => {
  Element.prototype.getAnimations = () => []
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

const KWD_COMPANY: CompanyContext = {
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

function createFetchMock() {
  return jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url === '/api/categories?all=true') {
      return {
        ok: true,
        status: 200,
        json: async () => [
          { id: 'cat-1', name: 'Engine Parts', parentId: null, isActive: true },
        ],
      } as Response
    }
    if (url === '/api/categories' && init?.method === 'POST') {
      return {
        ok: true,
        status: 201,
        json: async () => ({
          id: 'cat-2',
          name: 'Filters',
          parentId: null,
          isActive: true,
        }),
      } as Response
    }
    return {
      ok: false,
      status: 404,
      json: async () => ({ error: `Unexpected URL: ${url}` }),
    } as Response
  })
}

describe('CategoryFormModal', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = createFetchMock()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('gives a restaurant company the examples of a restaurant', async () => {
    const restaurantCompany: CompanyContext = { ...KWD_COMPANY, businessType: 'restaurant' }

    render(
      <CompanyContextProvider value={restaurantCompany}>
        <CategoryFormModal isOpen={true} onClose={jest.fn()} onSaved={jest.fn()} />
      </CompanyContextProvider>,
    )

    expect(await screen.findByPlaceholderText('e.g., Starters, Main Courses, Desserts')).toBeInTheDocument()
  })

  it('fills name, submits POST /api/categories with exact payload, and calls onSaved/onClose', async () => {
    const user = userEvent.setup({ delay: null })
    const onClose = jest.fn()
    const onSaved = jest.fn()

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <CategoryFormModal isOpen={true} onClose={onClose} onSaved={onSaved} />
      </CompanyContextProvider>,
    )

    const nameInput = await screen.findByPlaceholderText('e.g., Beverages, Snacks, Personal Care')
    await user.type(nameInput, 'Filters')

    await user.click(screen.getByRole('button', { name: 'Create Category' }))

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/categories',
        expect.objectContaining({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        }),
      )
    })

    const postCall = (global.fetch as jest.Mock).mock.calls.find(
      ([url, init]) => url === '/api/categories' && init?.method === 'POST',
    )
    expect(JSON.parse(postCall[1].body)).toEqual({
      name: 'Filters',
      parentId: null,
      isActive: true,
    })

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledWith({
        id: 'cat-2',
        name: 'Filters',
        parentId: null,
        isActive: true,
      })
      expect(onClose).toHaveBeenCalledTimes(1)
    })
  })

  it('shows validation error when name is blank and calls onClose on Cancel', async () => {
    const user = userEvent.setup({ delay: null })
    const onClose = jest.fn()

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <CategoryFormModal isOpen={true} onClose={onClose} onSaved={jest.fn()} />
      </CompanyContextProvider>,
    )

    await user.click(await screen.findByRole('button', { name: 'Create Category' }))
    expect(await screen.findByText('Category name is required')).toBeInTheDocument()

    const postCall = (global.fetch as jest.Mock).mock.calls.find(
      ([url, init]) => url === '/api/categories' && init?.method === 'POST',
    )
    expect(postCall).toBeUndefined()

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
