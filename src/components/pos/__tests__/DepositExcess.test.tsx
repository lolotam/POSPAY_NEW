import { fireEvent, render, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import messages from '../../../../messages/en/serviceAppointments.json'
import { DepositExcess } from '../DepositExcess'
import { depositExcessChoices } from '@/lib/appointments/deposits/excess-choices'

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

/**
 * Station 4.11 (Carbon round 4, finding 6): the list of the ways is not a
 * constant of the screen. It is computed over the receipts of the deposit and
 * over the money the bill REALLY took: a discount or a redemption of points
 * leaves an excess that the price of the catalogue never showed, and the
 * receipt of the payment link that is left may then be paid back to the link.
 */
const allowed = ['cash', 'credit', 'bank_transfer', 'wamd'] as const

it('offers the bank transfer and the WAMD transfer when a receipt of the payment link is left', () => {
  const methods = depositExcessChoices({
    sources: [{ method: 'online', spendable: '2.000' }],
    applied: '1.500',
    currency: 'KWD',
    payoutAllowed: true,
    allowed,
  })
  render(<NextIntlClientProvider locale="en" messages={{ serviceAppointments: messages }}>
    <DepositExcess amount="0.500" currency="KWD" methods={methods} choose={() => {}} />
  </NextIntlClientProvider>)
  expect(screen.getByRole('button', { name: 'Cash refund' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Keep as customer credit' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Bank transfer refund' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Wamd refund' })).toBeTruthy()
})

it('offers only the cash and the credit when no receipt of the payment link is left', () => {
  const methods = depositExcessChoices({
    sources: [{ method: 'online', spendable: '2.000' }],
    applied: '2.000',
    currency: 'KWD',
    payoutAllowed: true,
    allowed,
  })
  render(<NextIntlClientProvider locale="en" messages={{ serviceAppointments: messages }}>
    <DepositExcess amount="0.000" currency="KWD" methods={methods} choose={() => {}} />
  </NextIntlClientProvider>)
  expect(screen.getByRole('button', { name: 'Cash refund' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Keep as customer credit' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Bank transfer refund' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Wamd refund' })).toBeNull()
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
