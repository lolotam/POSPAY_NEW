import { fireEvent, render, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import messages from '../../../../messages/en/serviceAppointments.json'
import { DepositExcess } from '../DepositExcess'

it('requires a choice and exposes only authorised choices', () => {
  const choose = jest.fn()
  render(<NextIntlClientProvider locale="en" messages={{ serviceAppointments: messages }}>
    <DepositExcess amount="0.500" currency="KWD" methods={['credit', 'bank_transfer']} choose={choose} />
  </NextIntlClientProvider>)
  expect(choose).not.toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: 'Cash refund' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Keep as customer credit' }))
  expect(choose).toHaveBeenCalledWith({ amount: '0.500', method: 'credit' })
})

it('shows the new amount without carrying the old choice across a reopen', () => {
  const choose = jest.fn()
  const view = (amount: string, selected?: 'cash') => (
    <NextIntlClientProvider locale="en" messages={{ serviceAppointments: messages }}>
      <DepositExcess amount={amount} currency="KWD" methods={['cash', 'credit']} selected={selected} choose={choose} />
    </NextIntlClientProvider>
  )
  const { rerender, unmount } = render(view('0.500', 'cash'))
  expect(screen.getByRole('button', { name: 'Cash refund' })).toHaveAttribute('aria-pressed', 'true')
  rerender(view('0.750'))
  expect(screen.getByRole('group', { name: /0.750 KWD/ })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Cash refund' })).toHaveAttribute('aria-pressed', 'false')
  unmount()
  render(view('0.750'))
  expect(screen.getByRole('button', { name: 'Keep as customer credit' })).toHaveAttribute('aria-pressed', 'false')
  expect(choose).not.toHaveBeenCalled()
})
