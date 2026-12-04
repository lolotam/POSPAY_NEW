import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StockTransferFormModal } from '@/components/modals/StockTransferFormModal'

const mockPush = jest.fn()

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
  useParams: () => ({ slug: 'test-shop' }),
}))

// jsdom lacks Web Animations API, CSS.supports, ResizeObserver, paint entries, and element geometry.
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

const WAREHOUSES = [
  { id: 'wh-1', name: 'Main Warehouse', code: 'MAIN', isDefault: true, isActive: true },
  { id: 'wh-2', name: 'Branch Store', code: 'BR01', isDefault: false, isActive: true },
]

function createFetchMock() {
  return jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url.startsWith('/api/warehouses')) {
      return {
        ok: true,
        status: 200,
        json: async () => WAREHOUSES,
      } as Response
    }
    if (url === '/api/stock-transfers' && init?.method === 'POST') {
      return {
        ok: true,
        status: 201,
        json: async () => ({ id: 'tr-1', transferNo: 'TR-0001' }),
      } as Response
    }
    if (url === '/api/stock-transfers/tr-1' && init?.method === 'PUT') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: 'tr-1', transferNo: 'TR-0001' }),
      } as Response
    }
    return {
      ok: false,
      status: 404,
      json: async () => ({ error: `Unexpected URL: ${url}` }),
    } as Response
  })
}

describe('StockTransferFormModal', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = createFetchMock()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('picks source/destination warehouses and notes, submits POST /api/stock-transfers with exact body, and redirects', async () => {
    const user = userEvent.setup({ delay: null })
    const onClose = jest.fn()
    const onSaved = jest.fn()

    render(
      <StockTransferFormModal isOpen={true} onClose={onClose} onSaved={onSaved} />,
    )

    const fromSelect = await screen.findByRole('combobox', { name: 'Select source warehouse' })
    const toSelect = screen.getByRole('combobox', { name: 'Select destination warehouse' })

    await waitFor(() => {
      expect(fromSelect).not.toBeDisabled()
      expect(toSelect).not.toBeDisabled()
    })

    const submitBtn = screen.getByRole('button', { name: 'Create & Add Items' })
    expect(submitBtn).toBeDisabled()

    await user.click(fromSelect)
    await user.click(await screen.findByRole('option', { name: /Main Warehouse/ }))

    await user.click(toSelect)
    await user.click(await screen.findByRole('option', { name: /Branch Store/ }))

    await user.type(
      screen.getByPlaceholderText('Reason for transfer, special instructions, etc...'),
      '  Restock branch  ',
    )

    expect(submitBtn).not.toBeDisabled()
    await user.click(submitBtn)

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/stock-transfers',
        expect.objectContaining({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        }),
      )
    })

    const postCall = (global.fetch as jest.Mock).mock.calls.find(
      ([url, init]) => url === '/api/stock-transfers' && init?.method === 'POST',
    )
    expect(JSON.parse(postCall[1].body)).toEqual({
      fromWarehouseId: 'wh-1',
      toWarehouseId: 'wh-2',
      notes: 'Restock branch',
      items: [],
    })
    expect(onSaved).toHaveBeenCalledWith({ id: 'tr-1', transferNo: 'TR-0001' })
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(mockPush).toHaveBeenCalledWith('/c/test-shop/stock-transfers/tr-1')
  })

  it('shows warning and disables submit when fromWarehouseId equals toWarehouseId', async () => {
    const user = userEvent.setup({ delay: null })

    render(
      <StockTransferFormModal isOpen={true} onClose={jest.fn()} onSaved={jest.fn()} />,
    )

    const fromSelect = await screen.findByRole('combobox', { name: 'Select source warehouse' })
    const toSelect = screen.getByRole('combobox', { name: 'Select destination warehouse' })

    await waitFor(() => {
      expect(fromSelect).not.toBeDisabled()
    })

    await user.click(fromSelect)
    await user.click(await screen.findByRole('option', { name: /Main Warehouse/ }))

    await user.click(toSelect)
    await user.click(await screen.findByRole('option', { name: /Main Warehouse/ }))

    expect(screen.getByText('Source and destination warehouses must be different.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Create & Add Items' })).toBeDisabled()
  })

  it('calls onClose when Cancel is clicked', async () => {
    const user = userEvent.setup({ delay: null })
    const onClose = jest.fn()

    render(<StockTransferFormModal isOpen={true} onClose={onClose} onSaved={jest.fn()} />)

    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it.todo('adding items[{itemId, quantity}] occurs on /c/[slug]/stock-transfers/[id] after redirect; StockTransferFormModal always emits items: [] on create')
})
