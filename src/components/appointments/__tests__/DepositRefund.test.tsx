import { render, screen } from '@testing-library/react'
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
