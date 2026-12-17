import { createAgent } from '@ui-sdk/react/agent'
import { act, fireEvent, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { render } from '@testing-library/react'
import serviceAppointments from '../../../../messages/en/serviceAppointments.json'
import { reply } from '@/components/attendance/test-support'
import { ServiceAppointments } from '../ServiceAppointments'

jest.mock('@/hooks/useWebSocket', () => ({ useDataChange: jest.fn() }))
jest.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), usePathname: () => '/service-appointments' }))

test('keeps incomplete agenda visible when loading the next page fails and retries the same cursor', async () => {
  const fetcher = jest.fn()
    .mockResolvedValueOnce(reply({ rows: [] }))
    .mockResolvedValueOnce(reply({ rows: [], nextCursor: 'page2', canCreate: false, timeZone: 'UTC' }))
    .mockResolvedValueOnce(reply({ code: 'BOOKING_DEPENDENCY_UNAVAILABLE' }, 503))
    .mockResolvedValueOnce(reply({ rows: [], nextCursor: null, canCreate: false, timeZone: 'UTC' }))
  global.fetch = fetcher
  render(<NextIntlClientProvider locale='en' timeZone='UTC' messages={{ serviceAppointments }}><ServiceAppointments branches={[{ id: 'east', name: 'East', timeZone: 'UTC', today: '2030-01-01' }]} /></NextIntlClientProvider>)
  await screen.findByText(/agenda is incomplete/i)
  expect(createAgent().snapshot().map(control => control.label)).toContain('Load more')
  fireEvent.click(screen.getByRole('button', { name: /load more/i }))
  await screen.findByRole('alert')
  expect(screen.getByText(/agenda is incomplete/i)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /load more/i }))
  await screen.findByText(/no appointments/i)
  expect(fetcher.mock.calls.filter(([url]) => String(url).includes('cursor=page2'))).toHaveLength(2)
})

test('drops an agenda response after changing branches', async () => {
  let resolveEast!: (response: Response) => void
  const waiting = new Promise<Response>(resolve => { resolveEast = resolve })
  const response = (customerName: string) => reply({ rows: [{ id: 'appointment', status: 'scheduled', customerName,
    startsAt: '2030-01-01T09:00:00Z', serviceEndsAt: '2030-01-01T09:30:00Z', blockedUntil: '2030-01-01T09:40:00Z' }],
  canCreate: true, nextCursor: null, timeZone: 'UTC' })
  global.fetch = jest.fn((url: Parameters<typeof fetch>[0]) => String(url).includes('/options') ? Promise.resolve(reply({ rows: [] }))
    : String(url).includes('branchId=west') ? Promise.resolve(response('West customer')) : waiting)
  render(<NextIntlClientProvider locale="en" timeZone="UTC" messages={{ serviceAppointments }}>
    <ServiceAppointments branches={['east', 'west'].map(id => ({ id, name: id, timeZone: 'UTC', today: '2030-01-01' }))} />
  </NextIntlClientProvider>)
  fireEvent.click(screen.getByRole('combobox', { name: 'Branch' }))
  fireEvent.click(await screen.findByRole('option', { name: 'west' }))
  await screen.findByText('West customer')
  await act(async () => resolveEast(response('East customer')))
  expect(screen.queryByText('East customer')).toBeNull()
  expect(screen.getByText('West customer')).toBeInTheDocument()
})

