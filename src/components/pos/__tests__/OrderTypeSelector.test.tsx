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

/**
 * Round 9 (P3): the label of a type is never cut.
 *
 * The four types sit in one row, and the row is narrow on a phone: the label
 * wraps instead of disappearing behind an ellipsis, and the button keeps the
 * height of a finger on every screen.
 */
it('wraps the label of a type and keeps the button big enough for a finger', () => {
  render(<OrderTypeSelector value="dine_in" onChange={jest.fn()} />)

  for (const label of ['Dine In', 'Takeaway', 'Delivery', 'Drive-through']) {
    const button = screen.getByRole('button', { name: label })
    expect(button.className).toContain('min-h-[44px]')
    expect(button.className).toContain('min-w-[44px]')
    expect(button.className).not.toContain('xl:min-h-0')
    const text = screen.getByText(label)
    expect(text.className).not.toContain('truncate')
    expect(text.className).toContain('break-words')
    expect(text.className).toContain('text-center')
  }
})
