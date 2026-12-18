import { fireEvent, screen } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import { OrderTypeSelector } from '@/components/pos/OrderTypeSelector'

/**
 * The order types the waiter may take: the tables and the cars.
 */
const WAITER_TYPES = ['dine_in', 'drive_through'] as const

it('closes the order types the role of the person may not take, and says why', () => {
  const onChange = jest.fn()
  render(
    <OrderTypeSelector
      value="dine_in"
      onChange={onChange}
      allowedTypes={WAITER_TYPES}
      blockedReason="Your role cannot take this order type"
    />,
  )

  expect(screen.getByRole('button', { name: 'Dine In' })).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Drive-through' })).toBeEnabled()

  const takeaway = screen.getByRole('button', { name: 'Takeaway' })
  expect(takeaway).toBeDisabled()
  expect(takeaway).toHaveAttribute('title', 'Your role cannot take this order type')
  const delivery = screen.getByRole('button', { name: 'Delivery' })
  expect(delivery).toBeDisabled()

  // A closed button never takes the order: it never answers 403 either.
  fireEvent.click(takeaway)
  expect(onChange).not.toHaveBeenCalled()
})

it('leaves every type open when the role of the person takes them all', () => {
  const onChange = jest.fn()
  render(<OrderTypeSelector value="dine_in" onChange={onChange} />)

  for (const label of ['Dine In', 'Takeaway', 'Delivery', 'Drive-through']) {
    expect(screen.getByRole('button', { name: label })).toBeEnabled()
  }
})
