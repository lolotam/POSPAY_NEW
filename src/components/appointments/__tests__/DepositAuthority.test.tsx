import { render, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import messages from '../../../../messages/en/serviceAppointments.json'
import { DepositAuthority } from '../DepositAuthority'
import { bookingRequest } from '../booking-ui'

jest.mock('../booking-ui', () => ({ ...jest.requireActual('../booking-ui'), bookingRequest: jest.fn() }))
afterEach(() => jest.resetAllMocks())

it.each([['viewer', false], ['reception', false], ['cashier', false], ['manager', true]] as const)
('shows approval controls according to the %s capabilities', async (_role, canApprove) => {
  jest.mocked(bookingRequest).mockResolvedValue({
    canApprove, branchId: 'destination', currency: 'KWD', history: [],
    deposit: { version: 2, state: 'held', agreedAmount: '2.000', currency: 'KWD', collectingBranchId: 'origin', earnedBranchId: null },
  })
  render(<NextIntlClientProvider locale="en" messages={{ serviceAppointments: messages }}>
    <DepositAuthority appointmentId="booking" branches={[{ id: 'origin', name: 'Origin' }, { id: 'destination', name: 'Destination' }]} />
  </NextIntlClientProvider>)
  expect(await screen.findByText('Collected by Origin')).toBeVisible()
  expect(screen.getByText('Current booking branch Destination')).toBeVisible()
  const approval = screen.queryByRole('button', { name: 'Approve exception' })
  if (canApprove) expect(approval).toBeVisible()
  else expect(approval).not.toBeInTheDocument()
})
