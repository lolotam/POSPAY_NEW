import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import messages from '../../../../messages/en/serviceAppointments.json'
import { DepositCollection } from '../DepositCollection'
import { bookingRequest } from '../booking-ui'

jest.mock('../booking-ui', () => ({
  ...jest.requireActual('../booking-ui'),
  bookingRequest: jest.fn(),
}))

const detail = {
  appointmentVersion: 1, branchId: 'east', currency: 'KWD', quotedTotal: '8.000', canAgree: false,
  deposit: { version: 1, state: 'awaiting', agreedAmount: '2.000' },
  salonMobile: '+96512345678', methods: ['wamd', 'bank_transfer'], openings: [],
}

afterEach(() => jest.resetAllMocks())

it.each(['awaiting', 'link_pending'])('shows the server quote and requires receipt evidence before collection from %s', async state => {
  const fetchMock = jest.mocked(bookingRequest).mockImplementation(async path => {
    if (path.endsWith('/payment-link')) return { providers: [], attempt: null }
    if (path.endsWith('/collect')) return { state: 'held' }
    return { ...detail, deposit: { ...detail.deposit, state }, methods: state === 'link_pending' ? ['wamd'] : detail.methods }
  })
  render(<NextIntlClientProvider locale="en" messages={{ serviceAppointments: messages }}>
    <DepositCollection appointmentId="fixture" />
  </NextIntlClientProvider>)
  expect(await screen.findByText(/8.000/)).toBeVisible()
  const method = screen.getByRole('combobox', { name: 'Collection method' })
  act(() => method.focus())
  expect(method).toHaveFocus()
  fireEvent.keyDown(method, { key: 'ArrowDown' })
  fireEvent.click(await screen.findByRole('option', { name: 'Wamd' }))
  expect(screen.getByText('+96512345678')).toBeVisible()
  const collect = screen.getByRole('button', { name: 'Record collection' })
  expect(collect).toBeDisabled()
  fireEvent.input(screen.getByRole('textbox', { name: 'Transfer reference' }), { target: { value: 'proof-1' } })
  fireEvent.click(screen.getByRole('checkbox', { name: 'I verified the transfer' }))
  fireEvent.click(collect)
  expect(await screen.findByText('Deposit collected')).toBeVisible()
  expect(fetchMock.mock.calls.filter(([path]) => path.endsWith('/collect'))).toHaveLength(1)
})

it('hides Wamd when the tenant is not eligible', async () => {
  jest.mocked(bookingRequest).mockResolvedValue({
    ...detail, currency: 'SAR', salonMobile: null, methods: ['bank_transfer'],
  })
  render(<NextIntlClientProvider locale="en" messages={{ serviceAppointments: messages }}>
    <DepositCollection appointmentId="fixture" />
  </NextIntlClientProvider>)
  fireEvent.click(await screen.findByRole('combobox', { name: 'Collection method' }))
  expect(screen.queryByRole('option', { name: 'Wamd' })).not.toBeInTheDocument()
})

/**
 * Station 4.11 (Carbon round 4, finding 9): the card is a card of the deposit.
 * When there is no deposit and the person may not agree one, it has nothing to
 * say, and it renders nothing at all: a card that shows nothing is only noise
 * on the panel of the appointment.
 */
it('renders nothing when there is no deposit and the person may not agree one', async () => {
  jest.mocked(bookingRequest).mockResolvedValue({ ...detail, canAgree: false, deposit: null })
  render(<NextIntlClientProvider locale="en" messages={{ serviceAppointments: messages }}>
    <DepositCollection appointmentId="fixture" />
  </NextIntlClientProvider>)

  await waitFor(() => expect(screen.queryByText(messages.deposit.loading)).toBeNull())
  expect(screen.queryByRole('region', { name: messages.deposit.title })).toBeNull()
  expect(screen.queryByText(messages.deposit.agreed)).toBeNull()
})

/**
 * The card never takes the alert of the panel of the appointment: its own
 * failure is a polite line of the card, and the alert of the panel stays for
 * the actions of the appointment.
 */
it('keeps its own failure out of the alert of the panel', async () => {
  jest.mocked(bookingRequest).mockRejectedValue(new Error('the network is gone'))
  render(<NextIntlClientProvider locale="en" messages={{ serviceAppointments: messages }}>
    <DepositCollection appointmentId="fixture" />
  </NextIntlClientProvider>)

  expect(await screen.findByText(messages.deposit.loadFailed)).toBeInTheDocument()
  expect(screen.queryByRole('alert')).toBeNull()
})
