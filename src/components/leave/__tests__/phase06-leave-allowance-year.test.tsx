import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { branch, mount, reply } from '../../attendance/test-support'
import { LeaveAllowances } from '../LeaveAllowances'
import { MyLeave } from '../MyLeave'

jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompanyOptional: () => ({ dateFormat: 'YYYY-MM-DD', timeFormat: '24h', timezone: 'Asia/Kuwait' }),
}))
const originalFetch = global.fetch
afterEach(() => { global.fetch = originalFetch })
const type = { id: 'unpaid-fixture', name: 'Synthetic unpaid category', paid: false, retired: false }
const catalogue = { employees: [{ id: 'user', name: 'Synthetic employee' }], types: [type] }

it('S032 keeps a newer allowance year and depicts the original one-day unpaid debit only once', async () => {
  const delayed = Promise.withResolvers<Response>()
  const currentYear = new Date().getUTCFullYear()
  const oldYear = String(currentYear + 1)
  const latestYear = String(currentYear + 2)
  const summary = { id: 'allowance', available: 4, opening: 5, revision: 'original', pending: 0, history: [
    { id: 'debit-one', kind: 'debit', deltaDays: -1, calendarYear: currentYear, recordedAt: `${currentYear}-01-01`, reason: 'One synthetic unpaid day' },
  ] }
  let staleSignal: AbortSignal | undefined
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method && init.method !== 'GET') throw new Error('Only allowance reads are allowed')
    const request = new URL(String(input), 'http://localhost')
    if (request.pathname === '/api/leave/types') return reply(catalogue)
    const year = request.searchParams.get('year')
    if (year === oldYear) { staleSignal = init?.signal ?? undefined; return delayed.promise }
    if (year === latestYear) return reply({ ...summary, id: 'latest', available: 5, history: [] })
    return reply(summary)
  })
  mount(<LeaveAllowances />)
  expect(await screen.findByText('Available · 4')).toBeInTheDocument()
  expect(screen.getAllByText(/One synthetic unpaid day/)).toHaveLength(1)
  const year = screen.getByRole('spinbutton', { name: 'Year' })
  fireEvent.change(year, { target: { value: oldYear } })
  await waitFor(() => expect(staleSignal).toBeDefined())
  fireEvent.change(year, { target: { value: latestYear } })
  expect(await screen.findByText('Available · 5')).toBeInTheDocument()
  expect(staleSignal?.aborted).toBe(true)
  await act(async () => { delayed.resolve(reply({ ...summary, available: 1 })); await delayed.promise })
  expect(screen.getByText('Available · 5')).toBeInTheDocument()
  expect(screen.queryByText('Available · 1')).not.toBeInTheDocument()
  expect(screen.queryByText(/One synthetic unpaid day/)).not.toBeInTheDocument()
})

it('S033 clears the displayed personal leave and allowance after a subsequent read is forbidden', async () => {
  let denied = false
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method && init.method !== 'GET') throw new Error('Only personal leave reads are allowed')
    if (denied) return reply({ code: 'LEAVE_FORBIDDEN' }, 403)
    if (String(input).startsWith('/api/my/leave/balances')) return reply({ balances: [{ type, available: 4, opening: 5, pending: 0 }] })
    return reply({ branches: [branch], types: [type], requests: [{ id: 'one', typeName: type.name, paid: false, state: 'approved',
      startDate: '2026-12-30', endDate: '2026-12-30', requestReason: 'Synthetic personal marker' }] })
  })
  mount(<MyLeave />)
  expect(await screen.findByText('Synthetic personal marker')).toBeInTheDocument()
  expect(screen.getByText('Available · 4')).toBeInTheDocument()
  denied = true
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(await screen.findByRole('alert')).toBeInTheDocument()
  expect(screen.queryByText('Synthetic personal marker')).not.toBeInTheDocument()
  expect(screen.queryByText('Available · 4')).not.toBeInTheDocument()
})
