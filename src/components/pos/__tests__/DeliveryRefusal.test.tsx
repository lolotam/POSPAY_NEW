import { fireEvent, screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  DeliveryRefusal,
  isDeliveryDecisionRefusal,
  isDeliveryRefusalPayload,
  type DeliveryRefusalPayload,
} from '@/components/pos/DeliveryRefusal'

function renderRefusal(
  refusal: DeliveryRefusalPayload,
  props: Partial<React.ComponentProps<typeof DeliveryRefusal>> = {},
  locale: 'en' | 'ar' = 'en',
) {
  return renderWithIntl(
    <DeliveryRefusal refusal={refusal} currency="KWD" {...props} />,
    { locale },
  )
}

describe('DeliveryRefusal', () => {
  it('shows changed fees and totals before the translated code and never the raw server sentence', () => {
    renderRefusal({
      code: 'DELIVERY_FEE_MISMATCH',
      error: 'RAW SERVER SENTENCE THAT MUST NEVER SHOW',
      previousDeliveryFee: '0.750',
      deliveryFee: '1.000',
      previousTotal: '6.750',
      newTotal: '7.000',
      currency: 'KWD',
    })

    const root = screen.getByRole('alert')
    expect(root).not.toHaveTextContent('RAW SERVER SENTENCE THAT MUST NEVER SHOW')
    const changed = screen.getByTestId('delivery-refusal-changed')
    const message = screen.getByTestId('delivery-refusal-message')
    expect(changed.compareDocumentPosition(message) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(changed).toHaveTextContent('Delivery fee changed')
    expect(screen.getByTestId('delivery-refusal-previous-fee')).toHaveTextContent('0.750')
    expect(screen.getByTestId('delivery-refusal-new-fee')).toHaveTextContent('1.000')
    expect(screen.getByTestId('delivery-refusal-previous-total')).toHaveTextContent('6.750')
    expect(screen.getByTestId('delivery-refusal-new-total')).toHaveTextContent('7.000')
    expect(message).toHaveTextContent('The delivery fee does not match the applicable charge.')
  })

  it('answers a changed quotation with the new charge once instead of repeating the code', () => {
    renderRefusal({
      code: 'DELIVERY_QUOTE_CHANGED',
      previousDeliveryFee: '0.750',
      deliveryFee: '1.000',
      policyMode: 'governed',
      policyRevision: 4,
      currency: 'KWD',
    })

    expect(screen.queryByTestId('delivery-refusal-message')).toBeNull()
    const changed = screen.getByTestId('delivery-refusal-changed')
    expect(changed).toHaveTextContent('Delivery fee changed')
    expect(screen.getByTestId('delivery-refusal-previous-fee')).toHaveTextContent('0.750')
    expect(screen.getByTestId('delivery-refusal-new-fee')).toHaveTextContent('1.000')
  })

  it('asks for an explicit manual fee when the policy changed to manual mode', () => {
    renderRefusal({
      code: 'DELIVERY_QUOTE_CHANGED',
      outcome: 'FEE_CHANGED',
      previousDeliveryFee: null,
      deliveryFee: null,
      requiresManualFee: true,
      policyMode: 'manual',
      policyRevision: null,
      changedComponents: ['policyMode', 'deliveryFee'],
      quotation: { deliveryFee: '0.000', policyMode: 'manual' },
      currency: 'KWD',
    })

    expect(screen.getByTestId('delivery-refusal-changed')).toHaveTextContent('Delivery fee changed')
    expect(screen.queryByTestId('delivery-refusal-new-fee')).toBeNull()
    expect(screen.queryByTestId('delivery-refusal-previous-fee')).toBeNull()
    expect(screen.getByTestId('delivery-refusal-manual-fee')).toHaveTextContent(
      'Enter and confirm a manual delivery fee for this order.',
    )
  })

  it('prefers the machine code over the reason when both are present', () => {
    renderRefusal({ code: 'DELIVERY_OUT_OF_ZONE', reason: 'DELIVERY_BRANCH_CLOSED' })

    expect(screen.getByTestId('delivery-refusal-message')).toHaveTextContent(
      'The address is outside the delivery areas of this branch.',
    )
    expect(screen.getByRole('alert')).not.toHaveTextContent(
      'The branch is closed and is not accepting delivery orders.',
    )
  })

  it('falls back to the reason when the payload carries no code', () => {
    renderRefusal({ reason: 'DELIVERY_PHONE_REQUIRED' })

    expect(screen.getByTestId('delivery-refusal-message')).toHaveTextContent(
      'A delivery phone number is required.',
    )
  })

  it('falls back to the translated generic message for an unknown code and never shows the raw sentence', () => {
    renderRefusal({
      code: 'NOT_A_DELIVERY_CODE',
      reason: 'ALSO_UNKNOWN',
      error: 'Internal sentence of the server',
    })

    const root = screen.getByRole('alert')
    expect(screen.getByTestId('delivery-refusal-message')).toHaveTextContent(
      'Could not calculate the delivery fee',
    )
    expect(root).not.toHaveTextContent('Internal sentence of the server')
    expect(root).not.toHaveTextContent('NOT_A_DELIVERY_CODE')
    expect(root).not.toHaveTextContent('ALSO_UNKNOWN')
  })

  it('shows the eligible amount, minimum and shortfall in English', () => {
    renderRefusal({
      code: 'DELIVERY_MINIMUM_NOT_MET',
      eligibleAmount: '2.500',
      minimum: '3.000',
      shortfall: '0.500',
      currency: 'KWD',
    })

    const threshold = screen.getByTestId('delivery-refusal-threshold')
    expect(threshold).toHaveTextContent('Eligible amount')
    expect(threshold).toHaveTextContent('2.500')
    expect(threshold).toHaveTextContent('Minimum order')
    expect(threshold).toHaveTextContent('3.000')
    expect(threshold).toHaveTextContent('Shortfall')
    expect(threshold).toHaveTextContent('0.500')
    expect(screen.getByTestId('delivery-refusal-message')).toHaveTextContent(
      'The order does not meet the minimum order amount.',
    )
  })

  it('translates the refusal and its labels in Arabic', () => {
    renderRefusal(
      {
        code: 'DELIVERY_MINIMUM_NOT_MET',
        eligibleAmount: '2.500',
        minimum: '3.000',
        shortfall: '0.500',
        currency: 'KWD',
      },
      {},
      'ar',
    )

    const root = screen.getByRole('alert')
    expect(screen.getByTestId('delivery-refusal-message')).toHaveTextContent(
      'الحد الأدنى لقيمة الطلب غير مكتمل.',
    )
    expect(root).toHaveTextContent('قيمة الطلب المؤهلة')
    expect(root).toHaveTextContent('الحد الأدنى للطلب')
    expect(root).toHaveTextContent('المبلغ الناقص')
  })

  it('shows the cutoff, closing time and the next opening window', () => {
    renderRefusal({
      code: 'DELIVERY_PREP_CUTOFF',
      cutoffLocal: '22:30',
      closingLocal: '23:00',
      nextOpening: {
        localDate: '2026-12-21',
        openLocal: '10:00',
        closeLocal: '23:00',
        cutoffLocal: '22:30',
      },
    })

    const timing = screen.getByTestId('delivery-refusal-timing')
    expect(timing).toHaveTextContent('Preparation cutoff')
    expect(timing).toHaveTextContent('22:30')
    expect(timing).toHaveTextContent('Branch closes')
    expect(timing).toHaveTextContent('23:00')
    expect(screen.getByTestId('delivery-refusal-next-opening')).toHaveTextContent('Next opening')
    expect(screen.getByTestId('delivery-refusal-next-opening')).toHaveTextContent('2026-12-21')
    expect(screen.getByTestId('delivery-refusal-next-opening')).toHaveTextContent('10:00 - 23:00')
    expect(screen.queryByTestId('delivery-refusal-no-next-opening')).toBeNull()
  })

  it('says that no upcoming opening is scheduled when the branch is closed and no window returns', () => {
    renderRefusal({
      code: 'DELIVERY_BRANCH_CLOSED',
      closingLocal: '23:00',
      nextOpening: null,
    })

    expect(screen.getByTestId('delivery-refusal-no-next-opening')).toHaveTextContent(
      'No upcoming opening is scheduled.',
    )
    expect(screen.queryByTestId('delivery-refusal-next-opening')).toBeNull()
    expect(screen.getByTestId('delivery-refusal-timing')).toHaveTextContent('23:00')
  })

  it('offers Retry and Edit for the unavailable state and disables them while retrying', () => {
    const onRetry = jest.fn()
    const onEdit = jest.fn()
    const { rerender } = renderWithIntl(
      <DeliveryRefusal
        refusal={{ code: 'DELIVERY_AVAILABILITY_UNAVAILABLE' }}
        currency="KWD"
        onRetry={onRetry}
        onEdit={onEdit}
      />,
    )

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Delivery availability could not be checked right now. Try again.',
    )
    const retry = screen.getByRole('button', { name: 'Try again' })
    const edit = screen.getByRole('button', { name: 'Edit delivery details' })
    expect(retry.className).toContain('min-h-[44px]')
    expect(retry.className).toContain('min-w-[44px]')
    expect(edit.className).toContain('min-h-[44px]')
    expect(edit.className).toContain('min-w-[44px]')
    fireEvent.click(retry)
    fireEvent.click(edit)
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(onEdit).toHaveBeenCalledTimes(1)

    rerender(
      <DeliveryRefusal
        refusal={{ code: 'DELIVERY_AVAILABILITY_UNAVAILABLE' }}
        currency="KWD"
        onRetry={onRetry}
        onEdit={onEdit}
        retrying
      />,
    )
    expect(screen.getByRole('button', { name: 'Try again' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Edit delivery details' })).toBeDisabled()
  })

  it('renders a destination refusal with the default alert test id and no optional sections', () => {
    renderRefusal({ code: 'DELIVERY_AREA_REQUIRED' }, { testId: 'custom-refusal' })

    const root = screen.getByTestId('custom-refusal')
    expect(root).toHaveAttribute('role', 'alert')
    expect(root).toHaveTextContent('Select a delivery area or name an uncovered destination.')
    expect(screen.queryByTestId('delivery-refusal-changed')).toBeNull()
    expect(screen.queryByTestId('delivery-refusal-threshold')).toBeNull()
    expect(screen.queryByTestId('delivery-refusal-timing')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('classifies refusal payloads narrowly for the delivery decision screens', () => {
    expect(isDeliveryRefusalPayload({ code: 'DELIVERY_OUT_OF_ZONE' })).toBe(true)
    expect(isDeliveryRefusalPayload({ outcome: 'REJECTED' })).toBe(true)
    expect(isDeliveryRefusalPayload({ id: 'order-1', items: [], updatedAt: '2026-12-20T12:00:00.000Z' })).toBe(false)
    expect(isDeliveryRefusalPayload(null)).toBe(false)

    expect(isDeliveryDecisionRefusal({ code: 'DELIVERY_OUT_OF_ZONE' })).toBe(true)
    expect(isDeliveryDecisionRefusal({ code: 'DELIVERY_NOT_CONFIRMED' })).toBe(true)
    expect(isDeliveryDecisionRefusal({ outcome: 'FEE_CHANGED', code: 'DELIVERY_QUOTE_CHANGED' })).toBe(true)
    expect(isDeliveryDecisionRefusal({ outcome: 'REJECTED', code: 'DELIVERY_MINIMUM_NOT_MET' })).toBe(true)
    expect(isDeliveryDecisionRefusal({ code: 'GL_ACCOUNTS_MISSING' })).toBe(false)
    expect(isDeliveryDecisionRefusal({ reason: 'PROFILE_USER_MISSING' })).toBe(false)
    expect(isDeliveryDecisionRefusal(null)).toBe(false)
  })
})
