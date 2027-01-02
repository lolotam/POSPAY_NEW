import { act, fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import en from '../../../../messages/en/serviceAppointments.json'
import ar from '../../../../messages/ar/serviceAppointments.json'
import { DepositCollection } from '../DepositCollection'

jest.mock('../DepositLink', () => ({ DepositLink: () => null }))
const original = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'fetch', original)
  else Reflect.deleteProperty(globalThis, 'fetch')
})

const opening = { id: 'east-am', name: 'East till', profileId: 'counter' }
const detail = { appointmentVersion: 4, branchId: 'east', currency: 'KWD', quotedTotal: '10.000', canAgree: false,
  openings: [opening], methods: ['cash'], deposit: { id: 'deposit-a', state: 'awaiting', agreedAmount: '3.000', remaining: '0.000', version: 1 } }
const held = { id: 'deposit-a', eventId: 'receipt-a', state: 'held', version: 2, amount: '3.000' }
const reply = (value: unknown) => ({ status: 200, ok: true, json: async () => value }) as Response

async function select(label: string, value: string) {
  const trigger = await screen.findByRole('combobox', { name: label })
  act(() => trigger.focus())
  fireEvent.keyDown(trigger, { key: 'ArrowDown' })
  fireEvent.click(await screen.findByRole('option', { name: value }))
}

it.each([['ar', ar], ['en', en]] as const)('S013 %s: an interrupted cash collection survives switching visits with only the original request available', async (locale, t) => {
  const path = `/api/service-appointments/first-${locale}/deposit`
  const writes: RequestInit[] = []
  let interrupt!: (reason: Error) => void
  const first = new Promise<Response>((_, reject) => { interrupt = reject })
  globalThis.fetch = jest.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (url === path) return reply(detail)
    if (url === `${path}/collect` && init?.method === 'POST') {
      writes.push(init)
      return writes.length === 1 ? first : reply(held)
    }
    if (url === '/api/service-appointments/second/deposit') return reply({ ...detail, quotedTotal: '8.000', methods: [],
      deposit: { id: 'deposit-b', version: 1, state: 'zero', agreedAmount: '0.000', remaining: '0.000' } })
    throw new Error('Unexpected request')
  })
  const card = (id: string) => <DepositCollection appointmentId={id} />
  const view = renderWithIntl(card(`first-${locale}`), { locale })
  await select(t.deposit.method, t.deposit.cash)
  await select(t.deposit.shift, opening.name)
  const submit = screen.getByRole('button', { name: t.deposit.collect })
  await userEvent.setup().dblClick(submit)
  expect(writes).toHaveLength(1)
  expect(writes[0].headers).toMatchObject({ 'Idempotency-Key': expect.any(String) })
  expect(JSON.parse(String(writes[0].body))).toEqual({ method: 'cash', amount: '3.00', branchId: 'east',
    openingId: opening.id, profileId: opening.profileId, expectedDepositVersion: 1, expectedAppointmentVersion: 4 })
  expect(submit).toBeDisabled()
  view.rerender(card('second'))
  expect(await screen.findByText(t.deposit.zero)).toBeVisible()
  await act(async () => { interrupt(new TypeError('Response lost')) })
  expect(screen.queryByText(t.errors.uncertain)).not.toBeInTheDocument()
  expect(screen.queryByText(t.deposit.collected)).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: t.retryWrite })).not.toBeInTheDocument()
  view.rerender(card(`first-${locale}`))
  const retry = await screen.findByRole('button', { name: t.retryWrite })
  expect(screen.queryByRole('button', { name: t.deposit.collect })).not.toBeInTheDocument()
  expect(screen.queryByText(t.deposit.collected)).not.toBeInTheDocument()
  expect(writes).toHaveLength(1)
  fireEvent.click(retry)
  expect(await screen.findByText(t.deposit.collected)).toBeVisible()
  expect(writes).toEqual([writes[0], writes[0]])
  expect(screen.queryByRole('button', { name: t.retryWrite })).not.toBeInTheDocument()
})

it('S013: an unrecognizable 200 response is not a collection receipt', async () => {
  const path = '/api/service-appointments/no-receipt/deposit'
  globalThis.fetch = jest.fn(async (url: RequestInfo | URL) => {
    if (url === path) return reply(detail)
    if (url === `${path}/collect`) return reply({})
    throw new Error('Unexpected request')
  })
  renderWithIntl(<DepositCollection appointmentId="no-receipt" />)
  await select(en.deposit.method, en.deposit.cash)
  await select(en.deposit.shift, opening.name)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.deposit.collect })) })
  expect(screen.queryByText(en.deposit.collected)).not.toBeInTheDocument()
  expect(screen.getByRole('status')).toHaveTextContent(en.errors.uncertain)
  expect(screen.getByRole('button', { name: en.retryWrite })).toBeEnabled()
  expect(screen.queryByRole('button', { name: en.deposit.collect })).not.toBeInTheDocument()
})
