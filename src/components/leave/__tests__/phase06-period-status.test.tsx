import { act, fireEvent, screen, within } from '@testing-library/react'
import { branch, mount, reply } from '../../attendance/test-support'
import { Overtime } from '../Overtime'
import { PeriodFacts } from '../PeriodFacts'

jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompanyOptional: () => ({ dateFormat: 'YYYY-MM-DD', timeFormat: '24h', timezone: 'Asia/Kuwait' }),
}))
const originalFetch = global.fetch
afterEach(() => { global.fetch = originalFetch })
const selected = { id: 'target', fullName: 'Synthetic period employee' }
const old = { id: 'old', fullName: 'Synthetic control employee' }
const period = '2026-12-30'
const baseReport = {
  asOf: '2026-12-31T12:00:00Z', aggregateZone: 'Asia/Kuwait', unresolved: [],
  totals: { units: 1, possibleAbsences: 0, scheduledMinutes: 240, workedMinutes: 0, approvedMinutes: 0 },
}
const row = { id: 'single-unpaid', branchId: branch.id, workingDate: period, zone: 'Asia/Kuwait', disposition: 'covered',
  leave: { paid: false, state: 'approved' }, units: 1, scheduledMinutes: 240, workedMinutes: 0, visits: [], approvedMinutes: 0 }

it('S036 shows one approved unpaid work day for the selected employee after an older period read finishes', async () => {
  const older = Promise.withResolvers<Response>()
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method && init.method !== 'GET') throw new Error('Only period reads are allowed')
    const request = new URL(String(input), 'http://localhost')
    return request.searchParams.get('userId') === old.id ? older.promise : reply({ ...baseReport, rows: [row] })
  })
  mount(<PeriodFacts employees={[old, selected]} branches={[branch]} />)
  fireEvent.click(screen.getByRole('button', { name: selected.fullName }))
  const day = await screen.findByRole('article')
  expect(day).toHaveTextContent(period)
  expect(day).toHaveTextContent('Approved · Unpaid')
  await act(async () => {
    older.resolve(reply({ ...baseReport, rows: [{ ...row, id: 'old-day', workingDate: '2026-12-28', leave: { paid: true, state: 'approved' } }] }));
    await older.promise
  })
  expect(screen.getAllByRole('article')).toEqual([day])
  expect(day).not.toHaveTextContent('2026-12-28')
})

it('S034/S035 presents a protected overtime snapshot, and displays the newly returned state after a read-only refresh', async () => {
  const overtime = {
    id: 'overtime', occurrenceId: 'published-shift', sourceRevision: 'same-approved-fact', userId: selected.id,
    employeeName: selected.fullName, branchId: branch.id, workingDate: period, state: 'approved', corrected: false,
    protected: true, canDecide: false, decisionId: 'approved-decision', scheduledUs: '14400000000', workedUs: '15600000000',
    gapsUs: '0', proposedMinutes: 20, approvedMinutes: 20,
  }
  let protectedRead = true
  global.fetch = jest.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method && init.method !== 'GET') throw new Error('Only overtime reads are allowed')
    const report = { rows: [{ ...overtime, protected: protectedRead, canDecide: !protectedRead }], branches: [branch] }
    protectedRead = false
    return reply(report)
  })
  mount(<Overtime />)
  const locked = await screen.findByRole('article')
  expect(locked).toHaveTextContent(/whole month is protected/)
  expect(within(locked).queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument()
  expect(locked).toHaveTextContent(period)
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  const approve = await screen.findByRole('button', { name: 'Approve' })
  expect(approve).toBeDisabled()
  expect(screen.getByRole('article')).not.toHaveTextContent(/whole month is protected/)
  expect(screen.getByRole('article')).toHaveTextContent(period)
  expect(fetch).toHaveBeenCalledTimes(2)
})
