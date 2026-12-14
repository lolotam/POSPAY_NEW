import { renderWithIntl } from '@/test-utils/intl'
import { screen } from '@testing-library/react'
import { KitchenOutputField } from '../KitchenOutputField'

test('shows four translated choices, saved selection and fixed receipts only for restaurants', () => {
  const {rerender} = renderWithIntl(<KitchenOutputField restaurant value="cashier" onChange={jest.fn()}/>)
  expect(screen.getAllByRole('button')).toHaveLength(4)
  expect(screen.getByRole('button',{pressed:true})).toHaveTextContent(/cashier/i)
  expect(screen.getByText(/receipts/i)).toBeVisible()
  rerender(<KitchenOutputField restaurant={false} value="kds" onChange={jest.fn()}/>)
  expect(screen.queryAllByRole('button')).toHaveLength(0)
})
