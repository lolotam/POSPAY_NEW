import { screen, waitFor } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'
import { StockAdjustmentModal, type StockIssueItem } from '@/components/modals/StockAdjustmentModal'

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

const SAMPLE_ITEMS: StockIssueItem[] = [
  {
    itemId: 'est-item-1',
    partName: 'Brake Pad',
    inventoryItemId: 'inv-1',
    requiredQty: 10,
    availableStock: 5,
  },
  {
    itemId: 'est-item-2',
    partName: 'Oil Filter',
    inventoryItemId: 'inv-2',
    requiredQty: 3,
    availableStock: 0,
  },
]

function renderModal(overrides: Partial<React.ComponentProps<typeof StockAdjustmentModal>> = {}) {
  const props: React.ComponentProps<typeof StockAdjustmentModal> = {
    isOpen: true,
    onClose: jest.fn(),
    onConfirm: jest.fn(),
    items: SAMPLE_ITEMS,
    processing: false,
    ...overrides,
  }

  return {
    ...render(<StockAdjustmentModal {...props} />),
    props,
  }
}

describe('StockAdjustmentModal', () => {
  it('initializes partial quantity to availableStock, updates quantity, and emits exact adjustments on submit', async () => {
    const user = userEvent.setup({ delay: null })
    const { props } = renderModal()

    const qtyInput = await screen.findByRole('spinbutton')
    expect(qtyInput).toHaveValue(5)
    expect(screen.getByText('No stock - will skip')).toBeInTheDocument()

    // Select existing value and replace it so intermediate empty value does not switch action to 'skip'
    await user.tripleClick(qtyInput)
    await user.keyboard('3')
    expect(qtyInput).toHaveValue(3)

    await user.click(screen.getByRole('button', { name: 'Continue with Conversion' }))

    await waitFor(() => {
      expect(props.onConfirm).toHaveBeenCalledTimes(1)
      expect(props.onConfirm).toHaveBeenCalledWith([
        { itemId: 'est-item-1', action: 'partial', quantity: 3 },
        { itemId: 'est-item-2', action: 'skip' },
      ])
    })
  })

  it('clamps entered quantity to availableStock and switches action to skip when quantity is cleared to 0', async () => {
    const user = userEvent.setup({ delay: null })
    const { props } = renderModal({
      items: [SAMPLE_ITEMS[0]],
    })

    const qtyInput = await screen.findByRole('spinbutton')
    await user.tripleClick(qtyInput)
    await user.keyboard('99')
    expect(qtyInput).toHaveValue(5)

    // Clearing the number input produces 0 -> switches item to 'skip' and unmounts spinbutton
    await user.clear(qtyInput)
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument()
    expect(screen.getByRole('combobox')).toHaveValue('skip')

    await user.click(screen.getByRole('button', { name: 'Continue with Conversion' }))

    await waitFor(() => {
      expect(props.onConfirm).toHaveBeenCalledWith([
        { itemId: 'est-item-1', action: 'skip' },
      ])
    })
  })

  it('calls onClose when Cancel is clicked and disables buttons while processing', async () => {
    const user = userEvent.setup({ delay: null })
    const { props, rerender } = renderModal()

    const cancelBtn = await screen.findByRole('button', { name: 'Cancel' })
    await user.click(cancelBtn)
    expect(props.onClose).toHaveBeenCalledTimes(1)

    rerender(<StockAdjustmentModal {...props} processing={true} />)
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Converting...' })).toBeDisabled()
  })
})
