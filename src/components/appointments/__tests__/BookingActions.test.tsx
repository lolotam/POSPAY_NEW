import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import en from '../../../../messages/en/serviceAppointments.json'
import { BookingActions } from '../BookingActions'
import { reply } from '@/components/attendance/test-support'

jest.mock('@/hooks/useWebSocket', () => ({ useDataChange: jest.fn() }))

beforeAll(() => {
  if (typeof CSS.supports !== 'function') Object.defineProperty(CSS, 'supports', { value: () => false, configurable: true })
})

const visit = {
  id: 'appointment', version: 3, branchId: 'west', staffUserId: 'employee',
  startsAt: '2099-01-02T09:00:00Z', blockedUntil: '2099-01-02T09:40:00Z', scheduledDate: '2099-01-02',
  needsResolution: true, lines: [], nextCursor: null,
  events: [1, 3].map(version => ({ version, status: 'scheduled', startsAt: '2099-01-02T09:00:00Z', blockedUntil: '2099-01-02T09:40:00Z', reason: null })),
}
const branches = [{ id: 'west', name: 'West', timeZone: 'UTC', today: '2099-01-02' }]

it.each([true, false])('shows only server-permitted resolution actions, before start=%s', async beforeStart => {
  global.fetch = jest.fn().mockResolvedValue(reply({ ...visit, actions: beforeStart ? ['move', 'cancel'] : [] }))
  render(<NextIntlClientProvider locale="en" messages={{ serviceAppointments: en }} timeZone="UTC">
    <BookingActions id={visit.id} branches={branches} refresh={0} close={jest.fn()} changed={jest.fn()} />
  </NextIntlClientProvider>)
  await screen.findByText(/ordinary POS/i)
  expect(!!screen.queryByRole('button', { name: 'Move appointment' })).toBe(beforeStart)
  expect(!!screen.queryByRole('button', { name: 'Cancel appointment' })).toBe(beforeStart)
  expect(screen.queryByRole('button', { name: 'Mark arrived' })).toBeNull()
  expect(screen.getByText(/version 1/i)).toBeInTheDocument()
  expect(screen.getByText(/version 3/i)).toBeInTheDocument()
  expect(screen.queryByText(/version 2/i)).toBeNull()
  if (beforeStart) {
    fireEvent.click(screen.getByRole('button', { name: 'Cancel appointment' }))
    expect(await screen.findByLabelText('Cancellation reason')).toBeInTheDocument()
  }
})

it('retries an uncertain cancellation with the original reason and key', async () => {
  const refreshed = jest.fn()
  const calls = jest.fn().mockResolvedValueOnce(reply({ ...visit, actions: ['cancel'] }))
    .mockRejectedValueOnce(new TypeError('connection lost')).mockResolvedValueOnce(reply({ id: visit.id, version: 4, status: 'cancelled' }))
  global.fetch = calls
  render(<NextIntlClientProvider locale="en" messages={{ serviceAppointments: en }} timeZone="UTC">
    <BookingActions id={visit.id} branches={branches} refresh={0} close={jest.fn()} changed={refreshed} />
  </NextIntlClientProvider>)
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel appointment' }))
  const dialog = await screen.findByRole('dialog')
  fireEvent.change(within(dialog).getByLabelText('Cancellation reason'), { target: { value: 'Staff changed' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel appointment' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Retry the same request' }))
  expect(calls.mock.calls[1]).toEqual(calls.mock.calls[2])
  expect(JSON.parse(calls.mock.calls[2][1].body)).toEqual({ action: 'cancel', expectedVersion: 3, reason: 'Staff changed' })
  expect(calls.mock.calls[2][1].headers['Idempotency-Key']).toEqual(expect.any(String))
  await waitFor(() => expect(refreshed).toHaveBeenCalledTimes(1))
})
