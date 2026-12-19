import { render, screen, waitFor } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import en from '../../../../messages/en/serviceAppointments.json'
import { BookingActions } from '../BookingActions'
import { reply } from '@/components/attendance/test-support'

jest.mock('@/hooks/useWebSocket', () => ({ useDataChange: jest.fn() }))

// The deposit of the appointment is watched here: the screen decides whether
// the person may collect it, and which branch the money of the deposit waits
// for.
const mockDepositRefund = jest.fn()
const mockDepositCollection = jest.fn()

jest.mock('../DepositRefund', () => ({
  DepositRefund: (props: Record<string, unknown>) => { mockDepositRefund(props); return null },
}))
jest.mock('../DepositCollection', () => ({
  DepositCollection: (props: Record<string, unknown>) => { mockDepositCollection(props); return null },
}))
jest.mock('../DepositAuthority', () => ({ DepositAuthority: () => null }))

beforeAll(() => {
  if (typeof CSS.supports !== 'function') Object.defineProperty(CSS, 'supports', { value: () => false, configurable: true })
})

const visit = {
  id: 'appointment', version: 3, branchId: 'west', staffUserId: 'employee',
  startsAt: '2099-01-02T09:00:00Z', blockedUntil: '2099-01-02T09:40:00Z', scheduledDate: '2099-01-02',
  needsResolution: true, lines: [], nextCursor: null, actions: [] as string[],
  events: [1, 3].map(version => ({ version, status: 'scheduled', startsAt: '2099-01-02T09:00:00Z',
    blockedUntil: '2099-01-02T09:40:00Z', reason: null })),
}
const branches = [{ id: 'west', name: 'West', timeZone: 'UTC', today: '2099-01-02' }]

function renderActions(detail: Record<string, unknown>) {
  global.fetch = jest.fn().mockResolvedValue(reply({ ...visit, ...detail }))
  return render(<NextIntlClientProvider locale="en" messages={{ serviceAppointments: en }} timeZone="UTC">
    <BookingActions id={visit.id} branches={branches} refresh={0} close={jest.fn()} changed={jest.fn()} />
  </NextIntlClientProvider>)
}

beforeEach(() => {
  mockDepositRefund.mockClear()
  mockDepositCollection.mockClear()
})

it('offers the collection of the deposit to the person who may collect it (P1-8)', async () => {
  renderActions({ canCollect: true, collectingBranchId: 'salmiya' })
  await screen.findByText(/ordinary POS/i)

  await waitFor(() => expect(mockDepositCollection).toHaveBeenCalled())
  // Station 4.11 (Carbon round 4, finding 9): the card is given the counter of
  // the refresh, so it reads the deposit again when the appointment changes.
  expect(mockDepositCollection.mock.calls[0][0]).toEqual({ appointmentId: visit.id, refresh: 0 })
})

it('offers the card of the deposit to the person who may see it (finding 9)', async () => {
  renderActions({ canSeeDeposit: true })
  await screen.findByText(/ordinary POS/i)

  await waitFor(() => expect(mockDepositCollection).toHaveBeenCalled())
  expect(mockDepositCollection.mock.calls[0][0]).toEqual({ appointmentId: visit.id, refresh: 0 })
})

it('keeps the card of the deposit away from a person who may neither see nor collect it (finding 9)', async () => {
  renderActions({ canSeeDeposit: false, canCollect: false })
  await screen.findByText(/ordinary POS/i)

  expect(mockDepositCollection).not.toHaveBeenCalled()
})

it('offers no collection without the permission to collect (P1-8)', async () => {
  renderActions({ canCollect: false, collectingBranchId: 'salmiya' })
  await screen.findByText(/ordinary POS/i)

  expect(mockDepositCollection).not.toHaveBeenCalled()
})

it('asks for the refunds at the branch that collected the deposit (P1-8)', async () => {
  renderActions({ canCollect: true, collectingBranchId: 'salmiya' })
  await screen.findByText(/ordinary POS/i)

  await waitFor(() => expect(mockDepositRefund).toHaveBeenCalled())
  expect(mockDepositRefund.mock.calls[0][0]).toEqual({
    branchId: 'salmiya', appointmentId: visit.id, refresh: 0,
  })
})

it('falls back on the branch of the appointment when no deposit was collected (P1-8)', async () => {
  renderActions({ canCollect: false })
  await screen.findByText(/ordinary POS/i)

  await waitFor(() => expect(mockDepositRefund).toHaveBeenCalled())
  expect(mockDepositRefund.mock.calls[0][0]).toEqual({
    branchId: 'west', appointmentId: visit.id, refresh: 0,
  })
})
