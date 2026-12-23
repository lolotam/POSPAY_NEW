import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import en from '../../../../messages/en/serviceAppointments.json'
import ar from '../../../../messages/ar/serviceAppointments.json'
import { BookingActions } from '../BookingActions'
import { ServiceBufferEditor } from '../ServiceBufferEditor'
import { reply } from '@/components/attendance/test-support'

jest.mock('@/hooks/useWebSocket', () => ({ useDataChange: jest.fn() }))
jest.mock('../DepositRefund', () => ({ DepositRefund: () => null }))
jest.mock('../DepositAuthority', () => ({ DepositAuthority: () => null }))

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

it.each([
  ['network loss', new TypeError('connection lost'), en.errors.uncertain],
  ['uncoded proxy error', reply({ error: 'Bad gateway' }, 502), en.errors.uncertain],
  ['coded server error', reply({ code: 'APPOINTMENT_CHANGED' }, 500), en.errors.uncertain],
  ['payroll closing', reply({ code: 'BOOKING_PAYROLL_CLOSING' }, 503), en.errors.BOOKING_PAYROLL_CLOSING],
  ['uncoded authorization error', reply({ error: 'Forbidden' }, 403), en.errors.FORBIDDEN],
  ['uncoded session error', reply({ error: 'Unauthorized' }, 401), en.errors.UNAUTHORIZED],
  ['uncoded client error', reply({ error: 'Bad request' }, 400), en.errors.uncertain],
])('retries a cancellation after %s with the original reason and key', async (_kind, failure, message) => {
  const refreshed = jest.fn()
  const calls = jest.fn().mockResolvedValueOnce(reply({ ...visit, actions: ['cancel'] }))
  if (failure instanceof Error) calls.mockRejectedValueOnce(failure)
  else calls.mockResolvedValueOnce(failure)
  calls.mockResolvedValueOnce(reply({ id: visit.id, version: 4, status: 'cancelled' }))
  global.fetch = calls
  render(<NextIntlClientProvider locale="en" messages={{ serviceAppointments: en }} timeZone="UTC">
    <BookingActions id={visit.id} branches={branches} refresh={0} close={jest.fn()} changed={refreshed} />
  </NextIntlClientProvider>)
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel appointment' }))
  const dialog = await screen.findByRole('dialog')
  fireEvent.change(within(dialog).getByLabelText('Cancellation reason'), { target: { value: 'Staff changed' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel appointment' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(message)
  fireEvent.click(await screen.findByRole('button', { name: 'Retry the same request' }))
  expect(calls.mock.calls[1]).toEqual(calls.mock.calls[2])
  expect(JSON.parse(calls.mock.calls[2][1].body)).toEqual({ action: 'cancel', expectedVersion: 3, reason: 'Staff changed' })
  expect(calls.mock.calls[2][1].headers['Idempotency-Key']).toEqual(expect.any(String))
  await waitFor(() => expect(refreshed).toHaveBeenCalledTimes(1))
})

/**
 * Station 4.11 (Carbon round 4, finding 9): the card of the deposit is a card
 * of its own. When it fails to read the deposit, it shows its failure as a
 * polite line of the card, and the alert of the panel stays for the actions
 * of the appointment.
 */
it('keeps the alert of the panel for the actions of the appointment when the card of the deposit fails', async () => {
  const calls = jest.fn().mockImplementation(async (url: string) =>
    String(url).includes('/deposit')
      ? reply({ error: 'Forbidden' }, 403)
      : reply({ ...visit, actions: ['cancel'], canSeeDeposit: true }))
  global.fetch = calls
  render(<NextIntlClientProvider locale="en" messages={{ serviceAppointments: en }} timeZone="UTC">
    <BookingActions id={visit.id} branches={branches} refresh={0} close={jest.fn()} changed={jest.fn()} />
  </NextIntlClientProvider>)

  // The card reads the deposit of the appointment and fails.
  expect(await screen.findByText(en.deposit.loadFailed)).toBeInTheDocument()
  // The failure of the card is not an alert: the alert of the panel belongs to
  // the actions of the appointment.
  expect(screen.queryByRole('alert')).toBeNull()
})

it('sends one cancellation on two rapid clicks and keeps the dialog open on a version conflict', async () => {
  let finish!: (response: Response) => void
  const waiting = new Promise<Response>(resolve => { finish = resolve })
  const calls = jest.fn().mockResolvedValueOnce(reply({ ...visit, actions: ['cancel'] })).mockReturnValue(waiting)
  global.fetch = calls
  render(<NextIntlClientProvider locale="en" messages={{ serviceAppointments: en }} timeZone="UTC">
    <BookingActions id={visit.id} branches={branches} refresh={0} close={jest.fn()} changed={jest.fn()} />
  </NextIntlClientProvider>)
  fireEvent.click(await screen.findByRole('button', { name: en.actions.cancel }))
  const dialog = within(await screen.findByRole('dialog'))
  fireEvent.change(dialog.getByLabelText(en.reason), { target: { value: 'Staff changed' } })
  const submit = dialog.getByRole('button', { name: en.cancelVisit })
  act(() => { fireEvent.click(submit); fireEvent.click(submit) })
  expect(calls).toHaveBeenCalledTimes(2)
  expect(submit).toBeDisabled()
  await act(async () => finish(reply({ code: 'APPOINTMENT_CHANGED' }, 409)))
  expect(dialog.getByRole('alert')).toHaveTextContent(en.errors.APPOINTMENT_CHANGED)
  expect(submit).toBeEnabled()
  expect(calls).toHaveBeenCalledTimes(2)
})

it('keeps a status conflict visible after a refresh unmounts the dialog', async () => {
  let finishWrite!: (response: Response) => void
  let finishRead!: (response: Response) => void
  const detail = { ...visit, actions: ['confirm'] }
  global.fetch = jest.fn().mockResolvedValueOnce(reply(detail))
    .mockReturnValueOnce(new Promise<Response>(resolve => { finishWrite = resolve }))
    .mockReturnValueOnce(new Promise<Response>(resolve => { finishRead = resolve }))
  const tree = (refresh: number) => <NextIntlClientProvider locale="en" messages={{ serviceAppointments: en }} timeZone="UTC">
    <BookingActions id={visit.id} branches={branches} refresh={refresh} close={jest.fn()} changed={jest.fn()} />
  </NextIntlClientProvider>
  const view = render(tree(0))
  fireEvent.click(await screen.findByRole('button', { name: en.actions.confirm }))
  const dialog = within(await screen.findByRole('dialog'))
  fireEvent.click(dialog.getByRole('button', { name: en.actions.confirm }))
  view.rerender(tree(1))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  await act(async () => finishWrite(reply({ code: 'APPOINTMENT_CHANGED' }, 409)))
  expect(screen.getByRole('alert')).toHaveTextContent(en.errors.APPOINTMENT_CHANGED)
  await act(async () => finishRead(reply({ ...detail, version: 4 })))
  expect(screen.getByRole('alert')).toHaveTextContent(en.errors.APPOINTMENT_CHANGED)
})

it('clears the previous status error when another action dialog opens', async () => {
  global.fetch = jest.fn().mockResolvedValueOnce(reply({ ...visit, actions: ['confirm', 'cancel'] }))
    .mockResolvedValueOnce(reply({ code: 'APPOINTMENT_CHANGED' }, 409))
  render(<NextIntlClientProvider locale="en" messages={{ serviceAppointments: en }} timeZone="UTC">
    <BookingActions id={visit.id} branches={branches} refresh={0} close={jest.fn()} changed={jest.fn()} />
  </NextIntlClientProvider>)
  fireEvent.click(await screen.findByRole('button', { name: en.actions.confirm }))
  const confirm = within(await screen.findByRole('dialog'))
  fireEvent.click(confirm.getByRole('button', { name: en.actions.confirm }))
  expect(await confirm.findByRole('alert')).toHaveTextContent(en.errors.APPOINTMENT_CHANGED)
  fireEvent.click(confirm.getByRole('button', { name: en.close }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: en.actions.cancel }))
  expect(within(await screen.findByRole('dialog')).queryByRole('alert')).not.toBeInTheDocument()
})

it('sends one buffer write on two rapid Save clicks', async () => {
  let finish!: (response: Response) => void
  const waiting = new Promise<Response>(resolve => { finish = resolve })
  const calls = jest.fn().mockResolvedValueOnce(reply({ itemId: 'service', version: 1, bufferMinutes: 20 })).mockReturnValue(waiting)
  global.fetch = calls
  render(<NextIntlClientProvider locale="en" messages={{ serviceAppointments: en }} timeZone="UTC">
    <ServiceBufferEditor itemId="service" />
  </NextIntlClientProvider>)
  fireEvent.click(screen.getByRole('button', { name: en.editBuffer }))
  fireEvent.change(await screen.findByLabelText(en.bufferMinutes), { target: { value: '25' } })
  const save = screen.getByRole('button', { name: en.save })
  act(() => { fireEvent.click(save); fireEvent.click(save) })
  expect(calls).toHaveBeenCalledTimes(2)
  expect(screen.getByRole('button', { name: en.retryWrite })).toBeDisabled()
  await act(async () => finish(reply({ version: 2 })))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(calls).toHaveBeenCalledTimes(2)
})

it('keeps the buffer request after a server error and clears it on a decisive version conflict', async () => {
  const calls = jest.fn().mockResolvedValueOnce(reply({ itemId: 'service', version: 1, bufferMinutes: 20 }))
    .mockResolvedValueOnce(reply({ code: 'BUFFER_CHANGED' }, 503))
    .mockResolvedValueOnce(reply({ code: 'BUFFER_CHANGED' }, 409))
  global.fetch = calls
  render(<NextIntlClientProvider locale="en" messages={{ serviceAppointments: en }} timeZone="UTC">
    <ServiceBufferEditor itemId="service" />
  </NextIntlClientProvider>)
  fireEvent.click(screen.getByRole('button', { name: en.editBuffer }))
  const minutes = await screen.findByLabelText(en.bufferMinutes)
  fireEvent.change(minutes, { target: { value: '25' } })
  fireEvent.click(screen.getByRole('button', { name: en.save }))
  const retry = await screen.findByRole('button', { name: en.retryWrite })
  expect(minutes).toBeDisabled()
  fireEvent.click(retry)
  await screen.findByText(en.errors.BUFFER_CHANGED)
  expect(calls.mock.calls[2]).toEqual(calls.mock.calls[1])
  expect(calls.mock.calls[2][1].headers['Idempotency-Key']).toEqual(expect.any(String))
  expect(screen.queryByRole('button', { name: en.retryWrite })).toBeNull()
})

it('restores a pending buffer write after remount and ends it on an unfamiliar coded 4xx', async () => {
  const calls = jest.fn().mockResolvedValueOnce(reply({ itemId: 'service', version: 1, bufferMinutes: 20 }))
    .mockResolvedValueOnce(reply({ error: 'Bad gateway' }, 502))
    .mockResolvedValueOnce(reply({ itemId: 'service', version: 1, bufferMinutes: 20 }))
    .mockResolvedValueOnce(reply({ code: 'NEW_REJECTION' }, 422))
    .mockResolvedValueOnce(reply({ version: 2 }))
  global.fetch = calls
  const tree = <NextIntlClientProvider locale="en" messages={{ serviceAppointments: en }} timeZone="UTC">
    <ServiceBufferEditor itemId="service" />
  </NextIntlClientProvider>
  const view = render(tree)
  fireEvent.click(screen.getByRole('button', { name: en.editBuffer }))
  await screen.findByLabelText(en.bufferMinutes)
  fireEvent.click(screen.getByRole('button', { name: en.save }))
  await screen.findByText(en.errors.uncertain)
  view.unmount()
  render(tree)
  fireEvent.click(screen.getByRole('button', { name: en.editBuffer }))
  fireEvent.click(await screen.findByRole('button', { name: en.retryWrite }))
  await screen.findByText(en.errors.generic)
  expect(calls.mock.calls[3]).toEqual(calls.mock.calls[1])
  expect(screen.queryByRole('button', { name: en.retryWrite })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.save }))
  expect(calls.mock.calls[4][1].headers['Idempotency-Key']).not.toBe(calls.mock.calls[3][1].headers['Idempotency-Key'])
})

test.each(['en', 'ar'] as const)('renders exact localized BOOKING_PAYROLL_CLOSING error in %s', async locale => {
  const dict = locale === 'en' ? en : ar
  const id = `appointment-payroll-closing-${locale}`
  global.fetch = jest.fn()
    .mockResolvedValueOnce(reply({ ...visit, id, actions: ['cancel'] }))
    .mockResolvedValueOnce(reply({ code: 'BOOKING_PAYROLL_CLOSING' }, 503))
    .mockResolvedValueOnce(reply({ id, version: 4, status: 'cancelled' }))
  render(<NextIntlClientProvider locale={locale} messages={{ serviceAppointments: dict }} timeZone="UTC">
    <BookingActions id={id} branches={branches} refresh={0} close={jest.fn()} changed={jest.fn()} />
  </NextIntlClientProvider>)
  fireEvent.click(await screen.findByRole('button', { name: dict.actions.cancel }))
  const dialog = await screen.findByRole('dialog')
  fireEvent.change(within(dialog).getByLabelText(dict.reason), { target: { value: 'Staff changed' } })
  fireEvent.click(within(dialog).getByRole('button', { name: dict.cancelVisit }))
  expect((await screen.findByRole('alert')).textContent).toBe(
    locale === 'en' ? 'Payroll is closing. Try again.' : 'جارٍ إقفال الرواتب. جرّب مرة أخرى.',
  )
  fireEvent.click(await screen.findByRole('button', { name: dict.retryWrite }))
  await waitFor(() => expect(screen.queryByRole('button', { name: dict.retryWrite })).toBeNull())
})
