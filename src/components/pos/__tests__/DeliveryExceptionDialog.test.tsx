import { act, fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { useCanOverrideDelivery } from '@/hooks/usePermission'
import { DeliveryExceptionDialog } from '../DeliveryExceptionDialog'
import type { DeliveryQuoteData } from '../DeliveryQuote'

jest.mock('@/hooks/usePermission', () => ({ useCanOverrideDelivery: jest.fn() }))

const quote: DeliveryQuoteData = {
  outcome: 'REJECTED', code: 'DELIVERY_MINIMUM_NOT_MET', policyMode: 'governed', policyRevision: 3,
  currency: 'KWD', eligibleAmount: '2.500', minimum: '3.000', shortfall: '0.500',
  areaId: 'a', areaNameAr: 'السالمية', areaNameEn: 'Salmiya',
  ordinaryFee: '0.750', baseFee: '0.750', freeDeliveryFrom: null, deliveryFee: null, amountDue: null,
  quoteFingerprint: 'q', exceptionReview: { required: ['MINIMUM_NOT_MET'], totalBeforeDelivery: '2.500' },
}
const submit = jest.fn()
const view = (data = quote) => <DeliveryExceptionDialog quote={data} onConfirm={submit} />
const button = () => screen.getByRole('button', { name: 'Confirm exception' })
const reason = () => screen.getByLabelText('Reason for exception')

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  global.CSS = { ...global.CSS, supports: () => false } as typeof CSS
})
beforeEach(() => {
  submit.mockClear()
  jest.mocked(useCanOverrideDelivery).mockReturnValue(true)
})
afterEach(() => { jest.restoreAllMocks() })

async function open(data = quote) {
  const user = userEvent.setup()
  const result = renderWithIntl(view(data))
  await user.click(screen.getByRole('button', { name: 'Review exception' }))
  await screen.findByRole('dialog')
  return { ...result, user }
}

it('shows minimum evidence and requires a meaningful reason and explicit waiver', async () => {
  const { user } = await open()
  for (const value of ['2.500', '3.000', '0.500', '0.750', '3.250']) {
    expect(screen.getByRole('dialog')).toHaveTextContent(value)
  }
  const waiver = screen.getByRole('checkbox', { name: 'Waive minimum order' })
  expect(waiver).not.toBeChecked()
  waiver.focus()
  await user.keyboard('[Space]')
  await user.type(reason(), '   ')
  expect(button()).toBeDisabled()
  await user.type(reason(), 'Regular customer ')
  await user.click(button())
  expect(submit).toHaveBeenCalledWith({ types: ['MINIMUM_NOT_MET'], reason: 'Regular customer' }, '0.750')
})

it('requires both selections for a lower fee below minimum', async () => {
  const { user } = await open()
  await user.click(screen.getByRole('checkbox', { name: 'Change delivery fee' }))
  await user.type(reason(), 'Service recovery')
  const input = screen.getByLabelText('Replacement fee')
  fireEvent.change(input, { target: { value: '0.250' } })
  expect(button()).toBeDisabled()
  await user.click(screen.getByRole('checkbox', { name: 'Waive minimum order' }))
  expect(screen.getByRole('dialog')).toHaveTextContent('2.750')
  await user.click(button())
  expect(submit).toHaveBeenCalledWith({
    types: ['MINIMUM_NOT_MET', 'FEE_CHANGE'], reason: 'Service recovery', newFee: '0.250',
  }, '0.250')
})

it('requires explicit uncovered pricing and a separate closing grant', async () => {
  const { user } = await open({ ...quote, areaId: null, minimum: null, shortfall: null,
    ordinaryFee: null, code: 'DELIVERY_OUT_OF_ZONE',
    exceptionReview: { required: ['OUT_OF_ZONE', 'AFTER_CLOSING'], totalBeforeDelivery: '2.800' } })
  expect(screen.queryByText('Change delivery fee')).toBeNull()
  await user.type(reason(), 'Approved')
  for (const box of screen.getAllByRole('checkbox')) await user.click(box)
  const input = screen.getByLabelText('Replacement fee')
  for (const value of ['', '-1', '0.0001']) {
    fireEvent.change(input, { target: { value } })
    expect(button()).toBeDisabled()
  }
  fireEvent.change(input, { target: { value: '0.000' } })
  expect(screen.getByRole('dialog')).toHaveTextContent('2.800')
  expect(button()).toBeEnabled()
})

it('drops the authorization on revocation or a changed quote', async () => {
  const { rerender } = await open()
  rerender(view({ ...quote, quoteFingerprint: 'next' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  jest.mocked(useCanOverrideDelivery).mockReturnValue(false)
  rerender(view())
  expect(screen.queryByRole('button')).toBeNull()
  expect(submit).not.toHaveBeenCalled()
})

it('discards a cancelled reason and restores focus', async () => {
  const { user } = await open()
  await user.type(reason(), 'Cancelled')
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  const review = await screen.findByRole('button', { name: 'Review exception' })
  expect(review).toHaveFocus()
  await user.click(review)
  expect(reason()).toHaveValue('')
  expect(submit).not.toHaveBeenCalled()
})

it('closes offline without submitting', async () => {
  await open()
  jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
  act(() => { window.dispatchEvent(new Event('offline')) })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByText('An internet connection is required for exceptions.')).toBeVisible()
  expect(submit).not.toHaveBeenCalled()
})
