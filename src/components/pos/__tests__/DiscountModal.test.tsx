import { screen, waitFor } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { DiscountModal } from '@/components/pos/DiscountModal'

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

function renderDiscountModal(overrides: Partial<React.ComponentProps<typeof DiscountModal>> = {}) {
  const props: React.ComponentProps<typeof DiscountModal> = {
    isOpen: true,
    onClose: jest.fn(),
    onApply: jest.fn(),
    onRemove: jest.fn(),
    currentDiscount: { type: 'percentage', value: 0, reason: '' },
    subtotal: 8,
    maxDiscountPercent: 50,
    allowDiscount: true,
    ...overrides,
  }

  return {
    ...render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <DiscountModal {...props} />
      </CompanyContextProvider>,
    ),
    props,
  }
}

describe('DiscountModal', () => {
  it('applies percentage 10 with required reason and emits the discount object shape', async () => {
    const user = userEvent.setup({ delay: null })
    const { props } = renderDiscountModal()

    const valueInput = await screen.findByRole('spinbutton')
    const reasonInput = screen.getByRole('textbox')

    await user.type(valueInput, '10')
    await user.type(reasonInput, '  Loyal customer  ')

    expect(screen.getByText('Discount Amount')).toBeInTheDocument()
    expect(await screen.findByText('KWD 0.800')).toBeInTheDocument()
    expect(screen.getByText('10% of KWD 8.000')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Apply' }))

    await waitFor(() => {
      expect(props.onApply).toHaveBeenCalledTimes(1)
      expect(props.onApply).toHaveBeenCalledWith({
        type: 'percentage',
        value: 10,
        reason: 'Loyal customer',
      })
      expect(props.onClose).toHaveBeenCalledTimes(1)
    })
  })

  it('applies fixed 0.5 with required reason and emits the fixed discount object shape', async () => {
    const user = userEvent.setup({ delay: null })
    const { props } = renderDiscountModal()

    await user.click(await screen.findByRole('button', { name: 'Fixed Amount' }))

    const valueInput = screen.getByRole('spinbutton')
    const reasonInput = screen.getByRole('textbox')

    await user.type(valueInput, '0.5')
    await user.type(reasonInput, 'Promo')

    expect(screen.getByText('KWD 0.500')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Apply' }))

    await waitFor(() => {
      expect(props.onApply).toHaveBeenCalledTimes(1)
      expect(props.onApply).toHaveBeenCalledWith({
        type: 'fixed',
        value: 0.5,
        reason: 'Promo',
      })
      expect(props.onClose).toHaveBeenCalledTimes(1)
    })
  })

  it('disables Apply when value is empty and blocks submission with error when reason is missing', async () => {
    const user = userEvent.setup({ delay: null })
    const { props } = renderDiscountModal()

    const applyBtn = await screen.findByRole('button', { name: 'Apply' })
    expect(applyBtn).toBeDisabled()

    await user.type(screen.getByRole('spinbutton'), '10')
    expect(applyBtn).toBeEnabled()

    // Whitespace-only reason is blocked on click with validation message
    await user.type(screen.getByRole('textbox'), '   ')
    await user.click(applyBtn)

    expect(await screen.findByText('Discount reason is required')).toBeInTheDocument()
    expect(props.onApply).not.toHaveBeenCalled()
    expect(props.onClose).not.toHaveBeenCalled()
  })

  it('calls onClose without emitting onApply when Cancel is clicked', async () => {
    const user = userEvent.setup({ delay: null })
    const { props } = renderDiscountModal()

    await user.click(await screen.findByRole('button', { name: 'Cancel' }))

    expect(props.onClose).toHaveBeenCalledTimes(1)
    expect(props.onApply).not.toHaveBeenCalled()
  })
})
