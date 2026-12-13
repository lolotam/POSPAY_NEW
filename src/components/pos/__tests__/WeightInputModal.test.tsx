/**
 * Station 2.7d (PM money rule): the money of the weight the cashier enters.
 *
 * The register prices a weighed line with the shared money module
 * (`computeWeightedLinePrice` in `src/lib/pos/cart-money.ts`, the helper the
 * sale route uses), so the screen and the route of the sale price the same
 * weight at the same price the same way.
 */

import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { computeWeightedLinePrice } from '@/lib/pos/cart-money'

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

import { WeightInputModal } from '../WeightInputModal'

const KWD_COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'supermarket',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

const ITEM = {
  id: 'item-1',
  name: 'Cheese',
  sellingPrice: '0.255',
  currentStock: '10.000',
  availableStock: '10.000',
}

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
})

afterEach(() => {
  cleanup()
})

describe('The money of the weight the cashier enters (station 2.7d)', () => {
  it('prices the weight the way the route of the sale prices it', async () => {
    const user = userEvent.setup({ delay: null })
    const onConfirm = jest.fn()

    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <WeightInputModal
          isOpen
          item={ITEM as never}
          onClose={jest.fn()}
          onConfirm={onConfirm}
        />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    const weight = await screen.findByRole('spinbutton')
    await user.type(weight, '2.3')

    // The price of the register: the price of the item times the weight,
    // rounded once at the decimals of the currency.
    const expected = computeWeightedLinePrice(ITEM.sellingPrice, 2.3, 'KWD')
    expect(expected).toBe('0.587')

    await waitFor(() => {
      expect(screen.getByText(`KWD ${expected}`)).toBeInTheDocument()
    })
  })
})
