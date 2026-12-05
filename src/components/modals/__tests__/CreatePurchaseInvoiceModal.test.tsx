import { screen, waitFor } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'
import { CreatePurchaseInvoiceModal } from '@/components/modals/CreatePurchaseInvoiceModal'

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

function renderModal(overrides: Partial<React.ComponentProps<typeof CreatePurchaseInvoiceModal>> = {}) {
  const props: React.ComponentProps<typeof CreatePurchaseInvoiceModal> = {
    isOpen: true,
    onClose: jest.fn(),
    onConfirm: jest.fn(),
    processing: false,
    orderNo: 'PO-042',
    ...overrides,
  }

  return {
    ...render(<CreatePurchaseInvoiceModal {...props} />),
    props,
  }
}

describe('CreatePurchaseInvoiceModal', () => {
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

  it('validates required supplierInvoiceNo and emits trimmed payload on Create Invoice submit', async () => {
    const user = userEvent.setup({ delay: null })
    const today = new Date().toISOString().split('T')[0]
    const { props } = renderModal()

    expect(await screen.findByText('Create Purchase Invoice - PO-042')).toBeInTheDocument()
    expect(screen.getByText('Supplier Invoice No. is required.')).toBeInTheDocument()

    const submitBtn = screen.getByRole('button', { name: 'Create Invoice' })
    expect(submitBtn).toBeDisabled()

    await user.type(screen.getByPlaceholderText("Enter supplier's invoice number"), '  SUP-9988  ')

    expect(screen.queryByText('Supplier Invoice No. is required.')).not.toBeInTheDocument()
    expect(submitBtn).not.toBeDisabled()

    await user.click(submitBtn)

    await waitFor(() => {
      expect(props.onConfirm).toHaveBeenCalledTimes(1)
      expect(props.onConfirm).toHaveBeenCalledWith({
        supplierInvoiceNo: 'SUP-9988',
        supplierBillDate: today,
        costCenterId: undefined,
      })
    })
  })

  it('requires costCenterId when costCenters are provided and emits updated supplierBillDate', async () => {
    const user = userEvent.setup({ delay: null })
    const today = new Date().toISOString().split('T')[0]
    const { props } = renderModal({
      costCenters: [
        { id: 'cc-1', name: 'Main Workshop' },
        { id: 'cc-2', name: 'Parts Store' },
      ],
    })

    const invoiceInput = await screen.findByPlaceholderText("Enter supplier's invoice number")
    await user.type(invoiceInput, 'SUP-77')

    expect(screen.getByText('Cost Center is required.')).toBeInTheDocument()
    const submitBtn = screen.getByRole('button', { name: 'Create Invoice' })
    expect(submitBtn).toBeDisabled()

    const billDateInput = screen.getByDisplayValue(today)
    await user.clear(billDateInput)
    expect(screen.getByText('Bill Date is required.')).toBeInTheDocument()
    await user.type(billDateInput, '2026-11-20')

    await user.selectOptions(screen.getByRole('combobox'), 'cc-2')
    expect(submitBtn).not.toBeDisabled()

    await user.click(submitBtn)

    await waitFor(() => {
      expect(props.onConfirm).toHaveBeenCalledWith({
        supplierInvoiceNo: 'SUP-77',
        supplierBillDate: '2026-11-20',
        costCenterId: 'cc-2',
      })
    })
  })

  it('calls onClose on Cancel and disables buttons when processing', async () => {
    const user = userEvent.setup({ delay: null })
    const { props, rerender } = renderModal()

    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(props.onClose).toHaveBeenCalledTimes(1)

    rerender(<CreatePurchaseInvoiceModal {...props} processing={true} />)
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Creating...' })).toBeDisabled()
  })
})
