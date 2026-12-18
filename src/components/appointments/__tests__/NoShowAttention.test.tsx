import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import messages from '../../../../messages/en/serviceAppointments.json'
import arabic from '../../../../messages/ar/serviceAppointments.json'
import { NoShowAttention } from '../NoShowAttention'
import { bookingRequest, BookingRequestError } from '../booking-ui'

jest.mock('../booking-ui', () => ({
  ...jest.requireActual('../booking-ui'), bookingRequest: jest.fn(),
}))

it.each([['en', messages], ['ar', arabic]] as const)('shows pending decisions and keeps manager-only actions unavailable when denied (%s)', async (locale, translations) => {
  jest.mocked(bookingRequest).mockResolvedValue({ count: 1, rows: [{
    id: 'visit', status: 'no_show', state: 'decision_due', amount: '2.000', currency: 'KWD',
    version: 2, depositVersion: 2, canDecide: false,
  }] })
  render(<NextIntlClientProvider locale={locale} messages={{ serviceAppointments: translations }}>
    <NoShowAttention />
  </NextIntlClientProvider>)
  expect(await screen.findByText(translations.noShow.pending)).toBeVisible()
  expect(screen.queryByRole('button', { name: translations.noShow.credit })).not.toBeInTheDocument()
})

it.each([['en', messages], ['ar', arabic]] as const)('dismisses a resolved notification after a manager chooses credit (%s)', async (locale, translations) => {
  jest.mocked(bookingRequest).mockResolvedValueOnce({ count: 1, rows: [{
    id: 'visit', status: 'no_show', state: 'decision_due', amount: '2.000', currency: 'KWD',
    version: 2, depositVersion: 2, canDecide: true,
  }] }).mockResolvedValueOnce({ state: 'settled' }).mockResolvedValue({ count: 1, rows: [] })
  render(<NextIntlClientProvider locale={locale} messages={{ serviceAppointments: translations }}>
    <NoShowAttention />
  </NextIntlClientProvider>)
  fireEvent.click(await screen.findByRole('button', { name: translations.noShow.credit }))
  await waitFor(() => expect(screen.queryByText(translations.noShow.pending)).not.toBeInTheDocument())
})
it.each([['en', messages], ['ar', arabic]] as const)('refreshes and removes a stale absence prompt (%s)', async (locale, translations) => {
  jest.mocked(bookingRequest).mockResolvedValueOnce({ count: 0, rows: [{
    id: 'visit', status: 'confirmed', state: 'held', amount: '2.000', currency: 'KWD',
    version: 1, depositVersion: 1, canDecide: true,
  }] }).mockRejectedValueOnce(new BookingRequestError(409, 'APPOINTMENT_CHANGED')).mockResolvedValue({ count: 0, rows: [] })
  render(<NextIntlClientProvider locale={locale} messages={{ serviceAppointments: translations }}>
    <NoShowAttention />
  </NextIntlClientProvider>)
  fireEvent.click(await screen.findByRole('button', { name: translations.noShow.mark }))
  await waitFor(() => expect(screen.queryByText(translations.noShow.overdue)).not.toBeInTheDocument())
})
