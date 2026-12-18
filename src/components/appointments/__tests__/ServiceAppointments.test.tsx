import { createAgent } from '@ui-sdk/react/agent'
import { act, fireEvent, renderHook, screen, waitFor, within } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { render } from '@testing-library/react'
import serviceAppointments from '../../../../messages/en/serviceAppointments.json'
import { reply } from '@/components/attendance/test-support'
import { ServiceAppointments } from '../ServiceAppointments'
import { usePendingBookingWrite } from '../pending-write'
import { useDataChange } from '@/hooks/useWebSocket'

jest.mock('@/hooks/useWebSocket', () => ({ useDataChange: jest.fn() }))
jest.mock('../ServiceWaitlist', () => ({ ServiceWaitlist: () => null }))
jest.mock('../DepositRefund', () => ({ DepositRefund: () => null }))
jest.mock('../DepositAuthority', () => ({ DepositAuthority: () => null }))
jest.mock('../DepositCollection', () => ({ DepositCollection: () => null }))
const mockRefresh = jest.fn()
jest.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), usePathname: () => '/service-appointments',
  useRouter: () => ({ refresh: mockRefresh }) }))
jest.mock('../booking-ui', () => ({
  ...jest.requireActual('../booking-ui'),
  BookingDate: ({ label, value, setValue }: { label: string; value: string; setValue: (date: string) => void }) =>
    <label>{label}<input type="date" value={value} onChange={event => setValue(event.target.value)} /></label>,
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

test('keeps the original move key through revalidation and a remount', async () => {
  const east = { id: 'east', name: 'East', timeZone: 'UTC', today: '2030-01-01' }
  const west = { ...east, id: 'west', name: 'West' }
  const visit = { id: 'visit', branchId: east.id, scheduledDate: east.today, version: 1, status: 'scheduled',
    startsAt: '2030-01-01T09:00:00Z', serviceEndsAt: '2030-01-01T09:30:00Z', blockedUntil: '2030-01-01T09:40:00Z' }
  let finishMove!: (response: Response) => void
  const pendingMove = new Promise<Response>(resolve => { finishMove = resolve })
  const moves = jest.fn().mockReturnValueOnce(pendingMove).mockResolvedValueOnce(reply({ version: 2 }))
  let finishDetail!: (response: Response) => void
  const waiting = new Promise<Response>(resolve => { finishDetail = resolve })
  const detail = { ...visit, lines: [], events: [], actions: ['move'], destinations: [east, west] }
  const changedDetail = { ...detail, branchId: west.id, version: 2, actions: [], destinations: [] }
  const details = jest.fn().mockResolvedValueOnce(reply(detail)).mockReturnValueOnce(waiting).mockResolvedValue(reply(changedDetail))
  global.fetch = jest.fn((url, init) => {
    const path = String(url)
    if (path.endsWith('/move')) return moves(path, init)
    if (path.endsWith('/preview')) return Promise.resolve(reply({ ...visit, timeZone: 'UTC', branchTimeZone: 'UTC', previewRevision: 'r1' }))
    if (path.endsWith('/visit')) return details()
    if (path.includes('/options')) return Promise.resolve(reply({ rows: [{ id: 'staff', label: 'West employee' }] }))
    return Promise.resolve(reply({ rows: [visit], nextCursor: null, canCreate: false, timeZone: 'UTC' }))
  })
  const tree = <NextIntlClientProvider locale="en" timeZone="UTC" messages={{ serviceAppointments }}>
    <ServiceAppointments branches={[east]} />
  </NextIntlClientProvider>
  const view = render(tree)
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
  expect(dialog.getByRole('button', { name: serviceAppointments.retryWrite })).toBeDisabled()
  expect(dialog.queryByText(serviceAppointments.errors.uncertain)).not.toBeInTheDocument()
  await act(async () => finishMove(reply({ code: 'BOOKING_PAYROLL_CLOSING' }, 503)))
  expect(dialog.getByRole('alert')).toHaveTextContent(serviceAppointments.errors.BOOKING_PAYROLL_CLOSING)
  expect(dialog.queryByText(serviceAppointments.errors.uncertain)).not.toBeInTheDocument()
  expect(mockRefresh).not.toHaveBeenCalled()
  const onChange = jest.mocked(useDataChange).mock.lastCall![1]
  act(() => onChange({ type: 'service-appointment' } as Parameters<typeof onChange>[0]))
  expect(details).toHaveBeenCalledTimes(2)
  expect(dialog.getByRole('button', { name: serviceAppointments.retryWrite })).toBeInTheDocument()
  await act(async () => finishDetail(reply(changedDetail)))
  expect(dialog.getByRole('button', { name: serviceAppointments.retryWrite })).toBeInTheDocument()
  view.unmount()
  render(tree)
  fireEvent.click(await screen.findByRole('button', { name: serviceAppointments.details }))
  fireEvent.click(await screen.findByRole('button', { name: serviceAppointments.actions.move }))
  const restored = within(await screen.findByRole('dialog'))
  expect(restored.getByRole('status')).toHaveTextContent(serviceAppointments.errors.uncertain)
  expect(restored.getByRole('combobox', { name: serviceAppointments.branch })).toHaveTextContent('West')
  expect(restored.getByRole('combobox', { name: serviceAppointments.staff })).toHaveTextContent('West employee')
  expect(restored.getByLabelText(serviceAppointments.time)).toHaveValue('10:00')
  fireEvent.click(restored.getByRole('button', { name: serviceAppointments.retryWrite }))
  await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1))
  expect(moves.mock.calls[1]).toEqual(moves.mock.calls[0])
  expect(JSON.parse(moves.mock.calls[1][1].body)).toMatchObject({ branchId: west.id, staffUserId: 'staff' })
})

test('restores the create draft and key after reload fails and the user opens the destination agenda', async () => {
  const east = { id: 'east', name: 'East', timeZone: 'UTC', today: '2030-01-01' }
  const west = { ...east, id: 'west', name: 'West' }
  const targetDay = '2030-01-02'
  const agenda = jest.fn().mockResolvedValueOnce(reply({ rows: [], canCreate: true, timeZone: 'UTC' }))
    .mockResolvedValueOnce(reply({ code: 'BOOKING_DEPENDENCY_UNAVAILABLE' }, 503))
    .mockResolvedValue(reply({ rows: [], canCreate: true, timeZone: 'UTC' }))
  const writes = jest.fn().mockResolvedValueOnce(reply({ error: 'Bad gateway' }, 502)).mockResolvedValueOnce(reply({ id: 'created' }))
  global.fetch = jest.fn((url, init) => {
    const path = String(url)
    if (path.endsWith('/preview')) return Promise.resolve(reply({ previewRevision: 'r1', timeZone: 'UTC', branchTimeZone: 'UTC',
      startsAt: '2030-01-01T09:00:00Z', serviceEndsAt: '2030-01-01T09:30:00Z', blockedUntil: '2030-01-01T09:40:00Z' }))
    if (path.includes('/options')) {
      const kind = new URL(path, 'https://example.test').searchParams.get('kind')
      return Promise.resolve(reply({ rows: [{ id: kind, label: `${kind} option`, durationMinutes: 30, bufferMinutes: 10 }] }))
    }
    return init?.method === 'POST' ? writes(path, init) : agenda()
  })
  const tree = <NextIntlClientProvider locale="en" timeZone="UTC" messages={{ serviceAppointments }}>
    <ServiceAppointments branches={[east, west]} />
  </NextIntlClientProvider>
  render(tree)
  fireEvent.click(await screen.findByRole('button', { name: serviceAppointments.newBooking }))
  const dialog = within(await screen.findByRole('dialog'))
  fireEvent.click(dialog.getByRole('combobox', { name: serviceAppointments.branch }))
  fireEvent.click(await screen.findByRole('option', { name: 'West' }))
  fireEvent.change(dialog.getByLabelText(serviceAppointments.tenantDate), { target: { value: targetDay } })
  for (const kind of ['staff', 'customer', 'service'] as const) {
    fireEvent.click(dialog.getByRole('combobox', { name: serviceAppointments[kind] }))
    fireEvent.click(await screen.findByRole('option', { name: `${kind} option` }))
  }
  fireEvent.click(dialog.getByRole('button', { name: serviceAppointments.addService }))
  fireEvent.change(dialog.getByLabelText(serviceAppointments.time), { target: { value: '09:00' } })
  fireEvent.click(dialog.getByRole('button', { name: serviceAppointments.preview }))
  await dialog.findByText(serviceAppointments.previewAdvisory)
  fireEvent.click(dialog.getByRole('button', { name: serviceAppointments.save }))
  fireEvent.click(await dialog.findByRole('button', { name: serviceAppointments.reloadAgenda }))
  await screen.findByText(serviceAppointments.errors.BOOKING_DEPENDENCY_UNAVAILABLE)
  expect(dialog.getByRole('button', { name: serviceAppointments.retryWrite })).toBeInTheDocument()
  fireEvent.click(dialog.getByRole('button', { name: serviceAppointments.close }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  fireEvent.click(screen.getByRole('combobox', { name: serviceAppointments.branch }))
  fireEvent.click(await screen.findByRole('option', { name: 'West' }))
  fireEvent.change(screen.getByLabelText(serviceAppointments.day), { target: { value: targetDay } })
  await waitFor(() => expect(jest.mocked(fetch).mock.calls.some(([url]) =>
    String(url).includes(`branchId=west&day=${targetDay}`))).toBe(true))
  fireEvent.click(await screen.findByRole('button', { name: serviceAppointments.newBooking }))
  const restored = within(await screen.findByRole('dialog'))
  expect(restored.getByRole('combobox', { name: serviceAppointments.branch })).toHaveTextContent('West')
  expect(restored.getByLabelText(serviceAppointments.tenantDate)).toHaveValue(targetDay)
  expect(restored.getByLabelText(serviceAppointments.time)).toHaveValue('09:00')
  expect(restored.getByRole('combobox', { name: serviceAppointments.staff })).toHaveTextContent('staff option')
  expect(restored.getByRole('combobox', { name: serviceAppointments.customer })).toHaveTextContent('customer option')
  expect(restored.getByRole('listitem')).toHaveTextContent('service option')
  fireEvent.click(restored.getByRole('button', { name: serviceAppointments.retryWrite }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(writes.mock.calls[1]).toEqual(writes.mock.calls[0])
  expect(writes.mock.calls[1][1].headers['Idempotency-Key']).toEqual(expect.any(String))
  expect(JSON.parse(writes.mock.calls[1][1].body)).toMatchObject({ branchId: west.id, scheduledDate: targetDay })
})

test('evicts the oldest pending write at the storage limit', () => {
  const { result, rerender } = renderHook(slot => usePendingBookingWrite('cap-test', slot), { initialProps: '0' })
  for (let index = 0; index <= 64; index++) {
    rerender(String(index))
    act(() => { result.current.remember({ index }) })
  }
  expect(result.current.pending?.body).toEqual({ index: 64 })
  rerender('0')
  expect(result.current.pending).toBeUndefined()
  for (let index = 1; index <= 64; index++) {
    rerender(String(index))
    const attempt = result.current.pending
    expect(attempt?.body).toEqual({ index })
    act(() => { if (attempt) result.current.clear(attempt) })
  }
})

