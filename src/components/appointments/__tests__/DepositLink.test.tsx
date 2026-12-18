import { fireEvent, render, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import messages from '../../../../messages/en/serviceAppointments.json'
import { DepositLink } from '../DepositLink'

it('offers SMS, email and a device-only WhatsApp draft without a payout action', async () => {
  const originalFetch = global.fetch
  const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({
    state: 'link_pending', providers: ['tap'], attempt: { id: 'attempt', url: 'https://example.test/checkout',
      phone: '+96512345678', expiresAt: '2099-01-01T00:00:00Z' },
  }) })
  global.fetch = fetchMock
  try {
    render(<NextIntlClientProvider locale="en" messages={{ serviceAppointments: messages }}>
      <DepositLink appointmentId="booking" branchId="branch" appointmentVersion={1} depositVersion={1} />
    </NextIntlClientProvider>)
    expect(await screen.findByRole('button', { name: 'Send SMS' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Send email' })).toBeEnabled()
    expect(screen.getByRole('link', { name: 'Open WhatsApp draft' })).toHaveAttribute('href',
      'https://wa.me/96512345678?text=https%3A%2F%2Fexample.test%2Fcheckout')
    expect(screen.queryByRole('button', { name: /refund/i })).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  } finally {
    global.fetch = originalFetch
  }
})

it('refreshes a stale send attempt and removes its delivery actions', async () => {
  const originalFetch = global.fetch
  const open = { state: 'link_pending', providers: ['tap'], attempt: { id: 'stale',
    url: 'https://example.test/checkout', phone: '+96512345678', expiresAt: '2099-01-01T00:00:00Z' } }
  const fetchMock = jest.fn()
    .mockResolvedValueOnce({ ok: true, json: async () => open })
    .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ code: 'DEPOSIT_LINK_CHANGED' }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ ...open, state: 'awaiting', attempt: null }) })
  global.fetch = fetchMock
  try {
    render(<NextIntlClientProvider locale="en" messages={{ serviceAppointments: messages }}>
      <DepositLink appointmentId="stale-booking" branchId="branch" appointmentVersion={1} depositVersion={1} />
    </NextIntlClientProvider>)
    fireEvent.click(await screen.findByRole('button', { name: 'Send email' }))
    expect(await screen.findByRole('button', { name: 'Create payment link' })).toBeEnabled()
    expect(screen.queryByRole('link', { name: 'Open WhatsApp draft' })).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(3)
  } finally {
    global.fetch = originalFetch
  }
})
