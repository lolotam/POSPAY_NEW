import { screen, waitFor, within } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'
import { ReceiveItemsModal, type ReceiveItemData } from '@/components/modals/ReceiveItemsModal'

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

const PO_ITEMS: ReceiveItemData[] = [
  {
    id: 'po-item-a',
    itemId: 'inv-a',
    itemName: 'Item A',
    itemSku: 'SKU-A',
    orderedQty: 3,
    receivedQty: 1,
  },
  {
    id: 'po-item-b',
    itemId: 'inv-b',
    itemName: 'Item B',
    itemSku: 'SKU-B',
    orderedQty: 2,
    receivedQty: 0,
  },
]

function renderModal(overrides: Partial<React.ComponentProps<typeof ReceiveItemsModal>> = {}) {
  const props: React.ComponentProps<typeof ReceiveItemsModal> = {
    isOpen: true,
    onClose: jest.fn(),
    onConfirm: jest.fn(),
    items: PO_ITEMS,
    processing: false,
    orderNo: 'PO-001',
    ...overrides,
  }

  return {
    ...render(<ReceiveItemsModal {...props} />),
    props,
  }
}

describe('ReceiveItemsModal', () => {
  beforeEach(() => {
    jest.useFakeTimers({
      now: new Date('2026-12-04T12:00:00Z'),
      doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    })
    if (typeof performance.getEntriesByType !== 'function') {
      Object.defineProperty(performance, 'getEntriesByType', {
        configurable: true,
        writable: true,
        value: () => [],
      })
    }
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('renders partially received PO items, updates quantity totals, and emits exact onConfirm payload', async () => {
    const user = userEvent.setup({ delay: null })
    const today = new Date().toISOString().split('T')[0]
    const { props } = renderModal()

    expect(await screen.findByText('Receive Items - PO-001')).toBeInTheDocument()

    const rowA = screen.getByRole('row', { name: /Item A/ })
    const rowB = screen.getByRole('row', { name: /Item B/ })

    const initialCellsA = within(rowA).getAllByRole('cell')
    expect(initialCellsA[1]).toHaveTextContent('3')
    expect(initialCellsA[2]).toHaveTextContent('1')
    expect(initialCellsA[4]).toHaveTextContent('2')

    const initialCellsB = within(rowB).getAllByRole('cell')
    expect(initialCellsB[1]).toHaveTextContent('2')
    expect(initialCellsB[2]).toHaveTextContent('0')
    expect(initialCellsB[4]).toHaveTextContent('2')

    // Initial summary: 5 ordered, 1 already received, 0 receiving now, 20% completion
    expect(screen.getByText('Total Ordered')).toBeInTheDocument()
    expect(screen.getByText('5')).toBeInTheDocument()
    expect(screen.getByText('Already Received')).toBeInTheDocument()
    expect(screen.getByText('Receiving Now')).toBeInTheDocument()
    expect(screen.getByText('Completion')).toBeInTheDocument()
    expect(screen.getByText('20%')).toBeInTheDocument()

    const submitBtn = screen.getByRole('button', { name: 'Receive 0 Items' })
    expect(submitBtn).toBeDisabled()
    expect(screen.getByText('Enter quantities for at least one item to receive.')).toBeInTheDocument()

    const qtyA = within(rowA).getByRole('spinbutton')
    const qtyB = within(rowB).getByRole('spinbutton')
    const noteA = within(rowA).getByPlaceholderText('Optional')

    await user.type(qtyA, '1')
    await user.click(noteA)
    await user.paste('Box 1')
    await user.type(qtyB, '2')

    expect(qtyA).toHaveValue(1)
    expect(qtyB).toHaveValue(2)
    expect(within(rowA).getAllByRole('cell')[4]).toHaveTextContent('1')
    expect(within(rowB).getAllByRole('cell')[4]).toHaveTextContent('0')

    expect(screen.getByText('80%')).toBeInTheDocument()

    expect(screen.getByText('Supplier Invoice No. is required.')).toBeInTheDocument()
    const receiveBtn = screen.getByRole('button', { name: 'Receive 2 Items' })
    expect(receiveBtn).toBeDisabled()

    await user.click(screen.getByPlaceholderText("Enter supplier's invoice number"))
    await user.paste('  INV-1001  ')
    await user.click(screen.getByPlaceholderText('Add notes about this delivery...'))
    await user.paste('Front door delivery')

    expect(receiveBtn).not.toBeDisabled()
    await user.click(receiveBtn)

    await waitFor(() => {
      expect(props.onConfirm).toHaveBeenCalledTimes(1)
      expect(props.onConfirm).toHaveBeenCalledWith({
        items: [
          { itemId: 'po-item-a', receivedQuantity: 1, notes: 'Box 1' },
          { itemId: 'po-item-b', receivedQuantity: 2, notes: undefined },
        ],
        updateStock: true,
        notes: 'Front door delivery',
        supplierInvoiceNo: 'INV-1001',
        supplierBillDate: today,
      })
    })
  })

  it('clamps over-received quantity to remaining receivable and supports Receive all remaining quantities', async () => {
    const user = userEvent.setup({ delay: null })
    const today = new Date().toISOString().split('T')[0]
    const { props } = renderModal()

    const rowA = await screen.findByRole('row', { name: /Item A/ })
    const rowB = screen.getByRole('row', { name: /Item B/ })
    const qtyA = within(rowA).getByRole('spinbutton')

    // Item A has orderedQty 3 and receivedQty 1 -> max receivable is 2
    await user.type(qtyA, '9')
    expect(qtyA).toHaveValue(2)
    expect(within(rowA).getAllByRole('cell')[4]).toHaveTextContent('0')
    expect(screen.getByText('60%')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Receive all remaining quantities' }))
    expect(qtyA).toHaveValue(2)
    expect(within(rowB).getByRole('spinbutton')).toHaveValue(2)
    expect(screen.getByText('4')).toBeInTheDocument()
    expect(screen.getByText('100%')).toBeInTheDocument()

    await user.click(screen.getByRole('checkbox', { name: /Update warehouse stock/i }))
    await user.click(screen.getByPlaceholderText("Enter supplier's invoice number"))
    await user.paste('INV-ALL')

    await user.click(screen.getByRole('button', { name: 'Receive 2 Items' }))

    await waitFor(() => {
      expect(props.onConfirm).toHaveBeenCalledWith({
        items: [
          { itemId: 'po-item-a', receivedQuantity: 2, notes: undefined },
          { itemId: 'po-item-b', receivedQuantity: 2, notes: undefined },
        ],
        updateStock: false,
        notes: '',
        supplierInvoiceNo: 'INV-ALL',
        supplierBillDate: today,
      })
    })
  })

  it('calls onClose on Cancel and disables buttons when processing', async () => {
    const user = userEvent.setup({ delay: null })
    const { props, rerender } = renderModal()

    const cancelBtn = await screen.findByRole('button', { name: 'Cancel' })
    await user.click(cancelBtn)
    expect(props.onClose).toHaveBeenCalledTimes(1)

    rerender(<ReceiveItemsModal {...props} processing={true} />)
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Processing...' })).toBeDisabled()
  })
})
