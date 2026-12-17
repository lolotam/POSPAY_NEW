import { createAgent } from '@ui-sdk/react/agent'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { render } from '@testing-library/react'
import serviceAppointments from '../../../../messages/en/serviceAppointments.json'
import { reply } from '@/components/attendance/test-support'
import { ServiceAppointments } from '../ServiceAppointments'

jest.mock('@/hooks/useWebSocket', () => ({ useDataChange: jest.fn() }))
const mockRefresh = jest.fn()
jest.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), usePathname: () => '/service-appointments',
  useRouter: () => ({ refresh: mockRefresh }) }))
jest.mock('../booking-ui', () => ({
  ...jest.requireActual('../booking-ui'),
  BookingTime: ({ label, value, setValue }: { label: string; value: string; setValue: (time: string) => void }) =>
    <label>{label}<input value={value} onChange={event => setValue(event.target.value)} /></label>,
}))

beforeAll(() => {
  if (typeof CSS.supports !== 'function') Object.defineProperty(CSS, 'supports', { value: () => false, configurable: true })
})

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

test('retries a move with the original key and refreshes the branch list after it succeeds', async () => {
  const east = { id: 'east', name: 'East', timeZone: 'UTC', today: '2030-01-01' }
  const west = { ...east, id: 'west', name: 'West' }
  const visit = { id: 'visit', branchId: east.id, scheduledDate: east.today, version: 1, status: 'scheduled',
    startsAt: '2030-01-01T09:00:00Z', serviceEndsAt: '2030-01-01T09:30:00Z', blockedUntil: '2030-01-01T09:40:00Z' }
  const moves = jest.fn().mockResolvedValueOnce(reply({ error: 'Bad gateway' }, 502)).mockResolvedValueOnce(reply({ version: 2 }))
  global.fetch = jest.fn((url, init) => {
    const path = String(url)
    if (path.endsWith('/move')) return moves(path, init)
    if (path.endsWith('/preview')) return Promise.resolve(reply({ ...visit, timeZone: 'UTC', branchTimeZone: 'UTC', previewRevision: 'r1' }))
    if (path.endsWith('/visit')) return Promise.resolve(reply({ ...visit, lines: [], events: [], actions: ['move'], destinations: [east, west] }))
    if (path.includes('/options')) return Promise.resolve(reply({ rows: [{ id: 'staff', label: 'West employee' }] }))
    return Promise.resolve(reply({ rows: [visit], nextCursor: null, canCreate: false, timeZone: 'UTC' }))
  })
  render(<NextIntlClientProvider locale="en" timeZone="UTC" messages={{ serviceAppointments }}>
    <ServiceAppointments branches={[east]} />
  </NextIntlClientProvider>)
  fireEvent.click(await screen.findByRole('button', { name: serviceAppointments.details }))
  fireEvent.click(await screen.findByRole('button', { name: serviceAppointments.actions.move }))
  const dialog = within(await screen.findByRole('dialog'))
  fireEvent.click(dialog.getByRole('combobox', { name: serviceAppointments.branch }))
  fireEvent.click(await screen.findByRole('option', { name: 'West' }))
  fireEvent.click(dialog.getByRole('combobox', { name: serviceAppointments.staff }))
  fireEvent.click(await screen.findByRole('option', { name: 'West employee' }))
  fireEvent.change(dialog.getByLabelText(serviceAppointments.time), { target: { value: '10:00' } })
  fireEvent.click(dialog.getByRole('button', { name: serviceAppointments.preview }))
  await dialog.findByText(serviceAppointments.previewAdvisory)
  fireEvent.click(dialog.getByRole('button', { name: serviceAppointments.save }))
  const retry = await dialog.findByRole('button', { name: serviceAppointments.retryWrite })
  expect(mockRefresh).not.toHaveBeenCalled()
  fireEvent.click(retry)
  await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1))
  expect(moves.mock.calls[1]).toEqual(moves.mock.calls[0])
  expect(JSON.parse(moves.mock.calls[1][1].body)).toMatchObject({ branchId: west.id, staffUserId: 'staff' })
})

