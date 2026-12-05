import { screen, waitFor } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'
import { WarehouseFormModal } from '@/components/modals/WarehouseFormModal'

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

function createFetchMock() {
  return jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url === '/api/warehouses' && init?.method === 'POST') {
      return {
        ok: true,
        status: 201,
        json: async () => ({ id: 'wh-new', name: 'Branch Store', code: 'BR01' }),
      } as Response
    }
    return {
      ok: false,
      status: 404,
      json: async () => ({ error: `Unexpected URL: ${url}` }),
    } as Response
  })
}

describe('WarehouseFormModal', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = createFetchMock()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('fills required Name and Code, uppercases code, submits POST /api/warehouses, and calls onSaved/onClose', async () => {
    const user = userEvent.setup({ delay: null })
    const onClose = jest.fn()
    const onSaved = jest.fn()

    render(
      <WarehouseFormModal isOpen={true} onClose={onClose} onSaved={onSaved} />,
    )

    const nameInput = await screen.findByPlaceholderText('e.g., Main Warehouse')
    const codeInput = screen.getByPlaceholderText('e.g., MAIN')

    await user.type(nameInput, 'Branch Store')
    await user.type(codeInput, 'br01')
    expect(codeInput).toHaveValue('BR01')

    await user.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/warehouses',
        expect.objectContaining({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        }),
      )
    })

    const postCall = (global.fetch as jest.Mock).mock.calls.find(
      ([url, init]) => url === '/api/warehouses' && init?.method === 'POST',
    )
    expect(JSON.parse(postCall[1].body)).toEqual({
      name: 'Branch Store',
      code: 'BR01',
      address: null,
      phone: null,
      email: null,
      isDefault: false,
    })

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1)
      expect(onClose).toHaveBeenCalledTimes(1)
    })
  })

  it('calls onClose when Cancel is clicked', async () => {
    const user = userEvent.setup({ delay: null })
    const onClose = jest.fn()

    render(
      <WarehouseFormModal isOpen={true} onClose={onClose} onSaved={jest.fn()} />,
    )

    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
