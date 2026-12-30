import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import messages from '../../../../messages/en/serviceAppointments.json'
import { BookingActions } from '../BookingActions'
import { bookingRequest, bookingWrite } from '../booking-ui'

jest.mock('../booking-ui', () => ({
  ...jest.requireActual('../booking-ui'),
  bookingRequest: jest.fn(),
  bookingWrite: jest.fn(() => { throw new Error('Unexpected booking write') }),
}))
jest.mock('../DepositAuthority', () => ({ DepositAuthority: () => null }))
jest.mock('../DepositRefund', () => ({ DepositRefund: () => null }))
jest.mock('../DepositLink', () => ({ DepositLink: () => null }))
jest.mock('../BookingEditor', () => ({ BookingDialog: () => null }))
jest.mock('../pending-write', () => ({ usePendingBookingWrite: () => ({ pending: undefined }) }))
jest.mock('@/hooks/useFormatting', () => ({ useFormatting: () => ({ formatDateTime: (date: string) => date }) }))
jest.mock('next/navigation', () => ({ usePathname: () => '/c/fixture/appointments' }))

const id = 'view-fixture'
const path = `/api/service-appointments/${id}`
const labels = messages.deposit
const first = { id: 'east-1', profileId: 'register-east-1', name: 'East till one' }
const second = { id: 'east-2', profileId: 'register-east-2', name: 'East till two' }
type Opening = typeof first
const method = () => screen.getByRole('combobox', { name: labels.method })
const shift = () => screen.getByRole('combobox', { name: labels.shift })
const collect = () => screen.getByRole('button', { name: labels.collect })

function panel(refresh: number) {
  return <NextIntlClientProvider locale="en" timeZone="UTC" messages={{ serviceAppointments: messages }}>
    <BookingActions key={id} id={id} refresh={refresh} close={jest.fn()} changed={jest.fn()}
      branches={[{ id: 'east', name: 'East', timeZone: 'UTC', today: '2026-12-30' }]} />
  </NextIntlClientProvider>
}

async function start(initial: Opening[], methods: ('cash' | 'bank_transfer')[] = ['cash']) {
  let openings = initial
  let refresh = 0
  const request = jest.mocked(bookingRequest).mockImplementation(async (url, init) => {
    if (init?.method || init?.body) throw new Error('Only detail reads are allowed')
    if (url === path) return {
      id, version: 1, branchId: 'east', canCollect: true, blockedUntil: '2026-12-30T12:00:00Z',
      actions: [], lines: [], events: [], nextCursor: null, needsResolution: false,
    }
    if (url === `${path}/deposit`) return {
      appointmentVersion: 1, branchId: 'east', currency: 'KWD', quotedTotal: null,
      canAgree: false, salonMobile: null, methods, openings,
      deposit: { version: 1, state: 'awaiting', agreedAmount: '2.000', remaining: '2.000' },
    }
    throw new Error(`Unexpected request: ${url}`)
  })
  const { rerender } = render(panel(refresh))
  await screen.findByRole('region', { name: labels.title })
  return async (next: Opening[]) => {
    openings = next
    refresh += 1
    await act(async () => { rerender(panel(refresh)) })
    expect(request.mock.calls.filter(([url]) => url === `${path}/deposit`)).toHaveLength(refresh + 1)
  }
}

async function select(trigger: HTMLElement, name: string, removed?: string) {
  act(() => trigger.focus())
  fireEvent.keyDown(trigger, { key: 'ArrowDown' })
  const option = await screen.findByRole('option', { name })
  if (removed) expect(screen.queryByRole('option', { name: removed })).not.toBeInTheDocument()
  fireEvent.click(option)
  expect(within(trigger).getByText(name)).toBeVisible()
}

async function selectCash() {
  expect(collect()).toBeDisabled()
  await select(method(), labels.cash)
  expect(collect()).toBeDisabled()
  await select(shift(), first.name)
  expect(collect()).toBeEnabled()
}

afterEach(() => {
  try {
    expect(bookingWrite).not.toHaveBeenCalled()
  } finally {
    jest.clearAllMocks()
  }
})

it('CASE05 clears Cash and hides the shift when the last opening closes but bank transfer remains', async () => {
  const refresh = await start([first], ['cash', 'bank_transfer'])
  await selectCash()
  await refresh([])
  expect(collect()).toBeDisabled()
  expect(method()).not.toHaveTextContent(labels.cash)
  expect(within(method()).getByText(messages.choose)).toBeVisible()
  expect(screen.queryByRole('combobox', { name: labels.shift })).not.toBeInTheDocument()
  await select(method(), labels.bankTransfer, labels.cash)
  expect(collect()).toBeDisabled()
})

it('CASE06 retains Cash but requires explicit selection of a remaining opening', async () => {
  const refresh = await start([first, second])
  await selectCash()
  await refresh([second])
  expect(collect()).toBeDisabled()
  expect(within(method()).getByText(labels.cash)).toBeVisible()
  expect(shift()).not.toHaveTextContent(first.name)
  expect(within(shift()).getByText(messages.choose)).toBeVisible()
  await select(shift(), second.name, first.name)
  expect(collect()).toBeEnabled()
})

it('retains the selected method and opening by identity across an ordinary refresh', async () => {
  const refresh = await start([first, second])
  await selectCash()
  await refresh([{ ...second }, { ...first }])
  expect(within(method()).getByText(labels.cash)).toBeVisible()
  expect(within(shift()).getByText(first.name)).toBeVisible()
  expect(collect()).toBeEnabled()
})

it('offers newly eligible Cash without preselecting a method or opening', async () => {
  const refresh = await start([])
  expect(screen.getByText(labels.unavailable)).toBeVisible()
  expect(screen.queryByRole('button', { name: labels.collect })).not.toBeInTheDocument()
  await refresh([first])
  expect(within(method()).getByText(messages.choose)).toBeVisible()
  await selectCash()
})

it('requires a new choice when the previously selected opening returns', async () => {
  const refresh = await start([first, second])
  await selectCash()
  await refresh([second])
  expect(collect()).toBeDisabled()
  expect(within(shift()).getByText(messages.choose)).toBeVisible()
  await refresh([first, second])
  expect(collect()).toBeDisabled()
  expect(within(shift()).getByText(messages.choose)).toBeVisible()
  await select(shift(), first.name)
  expect(collect()).toBeEnabled()
})

it('does not restore a choice made from the previous list as the refresh resolves', async () => {
  const remaining = { id: 'east-3', profileId: 'register-east-3', name: 'East till three' }
  const refresh = await start([first, second, remaining])
  await selectCash()

  const request = jest.mocked(bookingRequest)
  const read = request.getMockImplementation()
  if (!read) throw new Error('Missing fixture reader')
  const gate = Promise.withResolvers<void>()
  let response: Promise<unknown> | undefined
  request.mockImplementation((url, init) => {
    const result = read(url, init)
    if (url !== `${path}/deposit`) return result
    response = gate.promise.then(() => result)
    return response
  })
  await refresh([remaining])
  request.mockImplementation(read)
  expect(response).toBeDefined()

  const trigger = shift()
  act(() => trigger.focus())
  fireEvent.keyDown(trigger, { key: 'ArrowDown' })
  await screen.findByRole('option', { name: second.name })
  await act(async () => {
    // The card subscribed first, so its detail update is queued before the click.
    gate.resolve()
    await response
    const option = screen.getByRole('option', { name: second.name })
    expect(option).toBeVisible()
    expect(option).toBeEnabled()
    expect(option).not.toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(option)
  })
  expect(collect()).toBeDisabled()
  await refresh([second, remaining])
  expect(collect()).toBeDisabled()
  expect(within(shift()).getByText(messages.choose)).toBeVisible()
  await select(shift(), second.name)
  expect(collect()).toBeEnabled()
})

it('starts the deposit amount empty and accepts an edit without saving', async () => {
  jest.mocked(bookingRequest).mockImplementation(async (url, init) => {
    if (init?.method || init?.body) throw new Error('Only detail reads are allowed')
    if (url === path) return {
      id, version: 1, branchId: 'east', canSeeDeposit: true, blockedUntil: '2026-12-30T12:00:00Z',
      actions: [], lines: [], events: [], nextCursor: null, needsResolution: false,
    }
    if (url === `${path}/deposit`) return {
      appointmentVersion: 1, branchId: 'east', currency: 'KWD', quotedTotal: '8.000',
      canAgree: true, deposit: null, salonMobile: null, methods: [], openings: [],
    }
    throw new Error(`Unexpected request: ${url}`)
  })
  render(panel(0))
  const amount = await screen.findByRole('textbox', { name: labels.amount })
  expect(amount).toHaveValue('')
  fireEvent.input(amount, { target: { value: '2.000' } })
  expect(amount).toHaveValue('2.000')
  expect(bookingWrite).not.toHaveBeenCalled()
})

const reference = () => screen.getByRole<HTMLInputElement>('textbox', { name: labels.reference })
const confirmation = () => screen.getByRole('checkbox', { name: labels.verified })
const draftReference = 'fixture-reference'

async function startBankDraft() {
  const refresh = await start([first], ['cash', 'bank_transfer'])
  await select(method(), labels.bankTransfer)
  fireEvent.input(reference(), { target: { value: draftReference } })
  fireEvent.click(confirmation())
  expect(reference()).toHaveValue(draftReference)
  expect(confirmation()).toBeChecked()
  expect(collect()).toBeEnabled()
  return refresh
}

it('keeps the bank draft when a queued refresh rejects a stale Cash choice', async () => {
  const refresh = await startBankDraft()
  const request = jest.mocked(bookingRequest)
  const read = request.getMockImplementation()
  if (!read) throw new Error('Missing fixture reader')
  const gate = Promise.withResolvers<void>()
  let response: Promise<unknown> | undefined
  request.mockImplementation((url, init) => {
    const result = read(url, init)
    if (url !== `${path}/deposit`) return result
    response = gate.promise.then(() => result)
    return response
  })
  await refresh([])
  request.mockImplementation(read)
  expect(response).toBeDefined()

  const trigger = method()
  act(() => trigger.focus())
  fireEvent.keyDown(trigger, { key: 'ArrowDown' })
  await screen.findByRole('option', { name: labels.cash })
  await act(async () => {
    gate.resolve()
    await response
    const option = screen.getByRole('option', { name: labels.cash })
    expect(option).toBeVisible()
    expect(option).toBeEnabled()
    expect(option).not.toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(option)
  })

  expect(within(method()).getByText(labels.bankTransfer)).toBeVisible()
  expect({
    reference: reference().value,
    confirmed: confirmation().matches(':checked, [aria-checked="true"]'),
    disabled: collect().matches(':disabled, [aria-disabled="true"]'),
  }).toEqual({ reference: draftReference, confirmed: true, disabled: false })
})

it('clears the bank draft after an accepted change to Cash and back', async () => {
  const refresh = await startBankDraft()
  await refresh([{ ...first }])
  expect(reference()).toHaveValue(draftReference)
  expect(confirmation()).toBeChecked()
  expect(collect()).toBeEnabled()
  await select(method(), labels.cash)
  expect(within(shift()).getByText(messages.choose)).toBeVisible()
  await select(method(), labels.bankTransfer)
  expect(reference()).toHaveValue('')
  expect(confirmation()).not.toBeChecked()
  expect(collect()).toBeDisabled()
})
