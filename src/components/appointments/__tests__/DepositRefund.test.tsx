import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import messages from '../../../../messages/en/serviceAppointments.json'
import { bookingRequest } from '../booking-ui'
import { DepositRefund } from '../DepositRefund'

jest.mock('../booking-ui', () => ({ ...jest.requireActual('../booking-ui'), bookingRequest: jest.fn() }))

it('shows the masked destination and keeps an uncertain payout out of ordinary confirmation', async () => {
  jest.mocked(bookingRequest).mockResolvedValue({
    openings: [], rows: [{ id: 'r-1', appointmentId: 'appointment', version: 3, state: 'uncertain',
      amount: '2.000', currency: 'KWD', method: 'wamd', maskedDestination: '••••5678', methods: ['wamd'] }],
  })
  render(<NextIntlClientProvider locale="en" messages={{ serviceAppointments: messages }}>
    <DepositRefund branchId="branch" />
  </NextIntlClientProvider>)
  expect(await screen.findByText('Payout outcome uncertain')).toBeVisible()
  expect(screen.getByText('••••5678')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Confirm payout' })).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Confirm proven nonpayment' })).toBeDisabled()
})

it('blocks cash payout when the operator has no open drawer', async () => {
  jest.mocked(bookingRequest).mockResolvedValue({
    openings: [], rows: [{ id: 'r-2', appointmentId: 'appointment', version: 2, state: 'selected',
      amount: '2.000', currency: 'KWD', method: 'cash', maskedDestination: null, methods: ['cash'] }],
  })
  render(<NextIntlClientProvider locale="en" messages={{ serviceAppointments: messages }}>
    <DepositRefund branchId="branch" />
  </NextIntlClientProvider>)
  expect(await screen.findByText('Open your drawer in this branch before paying cash.')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Confirm payout' })).toBeDisabled()
})

it('turns the money of a returned deposit into customer credit, without a payout reference', async () => {
  jest.mocked(bookingRequest).mockResolvedValue({
    openings: [], rows: [{ id: 'r-3', appointmentId: 'appointment', version: 2, state: 'selected',
      amount: '8.000', currency: 'KWD', method: 'credit', maskedDestination: null, methods: ['credit'] }],
  })
  render(<NextIntlClientProvider locale="en" messages={{ serviceAppointments: messages }}>
    <DepositRefund branchId="branch" />
  </NextIntlClientProvider>)
  expect(await screen.findByText(messages.refund.creditNotice)).toBeVisible()
  // A credit is not a payout: no drawer and no payout reference are asked for.
  expect(screen.queryByLabelText(messages.refund.proof)).not.toBeInTheDocument()
  const confirm = screen.getByRole('button', { name: messages.refund.creditConfirm })
  expect(confirm).toBeEnabled()
  fireEvent.click(confirm)
  await waitFor(() => expect(jest.mocked(bookingRequest).mock.calls
    .some(([url]) => String(url).includes('/deposit/refunds/r-3/confirm'))).toBe(true))
  const call = jest.mocked(bookingRequest).mock.calls
    .find(([url]) => String(url).includes('/deposit/refunds/r-3/confirm'))
  const init = call?.[1] as RequestInit
  expect(JSON.parse(String(init.body))).toEqual({ version: 2, confirmed: true })
})
