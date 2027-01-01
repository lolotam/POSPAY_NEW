import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { reply } from '@/components/attendance/test-support'
import en from '../../../../messages/en/serviceAppointments.json'
import ar from '../../../../messages/ar/serviceAppointments.json'
import { BookingActions } from '../BookingActions'
import { NoShowAttention } from '../NoShowAttention'

jest.mock('../DepositLink', () => ({ DepositLink: () => null }))
jest.mock('../DepositAuthority', () => ({ DepositAuthority: () => null }))
jest.mock('@/hooks/useWebSocket', () => ({ useDataChange: jest.fn() }))
jest.mock('next/navigation', () => ({ usePathname: () => '/c/p07/service-appointments' }))
const original = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
beforeAll(() => {
  globalThis.CSS = { ...globalThis.CSS, supports: () => false } as typeof CSS
  Element.prototype.getAnimations = () => []
  HTMLElement.prototype.checkVisibility = function () { return !this.closest('[hidden]') && getComputedStyle(this).display !== 'none' }
})
afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'fetch', original)
  else Reflect.deleteProperty(globalThis, 'fetch')
})

const api = '/api/service-appointments'
const branches = [{ id: 'east', name: 'East', timeZone: 'UTC', today: '2027-01-02' }]
const visit = { id: 'funded', branchId: 'east', staffUserId: 'staff', status: 'confirmed', version: 2, collectingBranchId: 'east',
  startsAt: '2027-01-02T09:00:00Z', blockedUntil: '2027-01-02T09:40:00Z', scheduledDate: '2027-01-02', canSeeDeposit: true,
  events: [], nextCursor: null, lines: [{ position: 1, serviceName: 'Cut', durationMinutes: 30, bufferMinutes: 10 }] }

describe.each([['en', en], ['ar', ar]] as const)('S013 CASE-10–18 %s', (locale, t) => {
  it('keeps focus on a rejected cancellation and removes it at the start without claiming the deposit', async () => {
    const user = userEvent.setup()
    const changed = jest.fn()
    let actions = ['move', 'cancel', 'arrive']
    const writes: RequestInit[] = []
    globalThis.fetch = jest.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (url === `${api}/funded`) return reply({ ...visit, actions })
      if (url === `${api}/funded/deposit`) return reply({ appointmentVersion: 2, branchId: 'east', quotedTotal: '8.000', currency: 'KWD',
        canAgree: false, methods: [], openings: [], deposit: { version: 2, state: 'held', agreedAmount: '2.000', remaining: '2.000' } })
      if (url === `${api}/deposit-refunds?branchId=east&appointmentId=funded`) return reply({ rows: [], openings: [] })
      if (url === `${api}/funded/status` && init?.method === 'POST') {
        writes.push(init)
        return reply({ code: 'APPOINTMENT_CHANGED' }, 409)
      }
      throw new Error('Unexpected request')
    })
    const panel = (refresh: number) => <BookingActions id="funded" branches={branches} refresh={refresh} close={jest.fn()} changed={changed} />
    const view = renderWithIntl(panel(0), { locale })
    expect(await screen.findByText(t.deposit.collected)).toBeVisible()
    expect(screen.getByRole('heading', { name: t.details })).toHaveFocus()
    const trigger = screen.getByRole('button', { name: t.actions.cancel })
    act(() => trigger.focus())
    await user.keyboard('{Enter}')
    const modal = within(await screen.findByRole('dialog', { name: t.actions.cancel }))
    const submit = modal.getByRole('button', { name: t.cancelVisit })
    expect(submit).toBeDisabled()
    const reason = modal.getByLabelText(t.reason)
    fireEvent.change(reason, { target: { value: '  Timing  ' } })
    await user.click(submit)
    const error = await modal.findByRole('alert')
    expect(error).toHaveTextContent(t.errors.APPOINTMENT_CHANGED)
    await waitFor(() => expect(error).toHaveFocus())
    expect(reason).toHaveValue('  Timing  ')
    expect(JSON.parse(String(writes[0].body))).toEqual({ action: 'cancel', reason: 'Timing', expectedVersion: 2 })
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    actions = ['arrive']
    await act(async () => { view.rerender(panel(1)) })
    expect(screen.queryByRole('button', { name: t.actions.cancel })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: t.actions.no_show })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: t.actions.arrive })).toBeEnabled()
    actions = ['arrive', 'no_show']
    await act(async () => { view.rerender(panel(2)) })
    expect(screen.getByRole('button', { name: t.actions.no_show })).toBeEnabled()
    expect(screen.getByRole('button', { name: t.actions.arrive })).toBeEnabled()
    expect(screen.getByText(t.deposit.collected)).toBeVisible()
    expect(writes).toHaveLength(1)
    expect(changed).not.toHaveBeenCalled()
  })

  it.each(['credit', 'refund'] as const)('requires a separate %s decision and locks both choices until the outcome is known', async method => {
    const id = `visit-${locale}-${method}`
    const row = { id, branchId: 'east', version: 2, depositVersion: 2, status: 'confirmed', state: 'held',
      amount: '2.000', currency: 'KWD', startsAt: visit.startsAt, canDecide: true }
    let phase: 'late' | 'missed' | 'resolved' = 'late'
    const writes: RequestInit[] = []
    let finish!: (value: Response) => void
    const pending = new Promise<Response>(resolve => { finish = resolve })
    globalThis.fetch = jest.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (url === `${api}/attention`) {
        if (phase === 'late') return reply({ count: 0, rows: [row] })
        const missed = { ...row, status: 'no_show', state: 'decision_due', version: 3, depositVersion: 3 }
        if (phase === 'missed') return reply({ count: 1, rows: [missed] })
        return reply({ count: 1, rows: method === 'credit' ? [] : [{ ...missed, depositVersion: 4, state: 'refund_due' }] })
      }
      if (init?.method !== 'POST') throw new Error('Unexpected read')
      writes.push(init)
      if (url === `${api}/${id}/status`) {
        phase = 'missed'
        return reply({ id, status: 'no_show', version: 3 })
      }
      if (url === `${api}/${id}/deposit/disposition`) return pending
      throw new Error('Unexpected write')
    })
    const user = userEvent.setup()
    renderWithIntl(<NoShowAttention />, { locale })
    await screen.findByText(t.noShow.overdue)
    expect(screen.queryByText(t.noShow.credit)).not.toBeInTheDocument()
    expect(screen.getByRole('link')).toHaveAttribute('href', `./service-appointments?appointment=${id}`)
    await user.click(screen.getByRole('button', { name: t.noShow.mark }))
    expect(await screen.findByText(t.noShow.pending)).toBeVisible()
    expect(screen.getByText('2.000 KWD')).toBeVisible()
    expect(writes).toHaveLength(1)
    expect(JSON.parse(String(writes[0].body))).toEqual({ action: 'no_show', expectedVersion: 2 })
    await user.dblClick(screen.getByRole('button', { name: t.noShow[method] }))
    expect(screen.getByRole('button', { name: t.noShow.credit })).toBeDisabled()
    expect(screen.getByRole('button', { name: t.noShow.refund })).toBeDisabled()
    expect(writes).toHaveLength(2)
    expect(JSON.parse(String(writes[1].body))).toEqual({ method, amount: '2.000', expectedAppointmentVersion: 3, expectedDepositVersion: 3 })
    phase = 'resolved'
    await act(async () => { finish(reply({ id: 'deposit', state: method === 'credit' ? 'settled' : 'refund_due' })) })
    expect(screen.queryByText(t.noShow.credit)).not.toBeInTheDocument()
    expect(screen.queryByText(t.noShow.refund)).not.toBeInTheDocument()
    if (method === 'refund') expect(screen.getByText(t.noShow.refundDue)).toBeVisible()
    else expect(screen.queryByText(t.noShow.title)).not.toBeInTheDocument()
    expect(writes).toHaveLength(2)
  })
})
