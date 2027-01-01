import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { PastCorrection } from '../PastCorrection'
import { branch, mount, reply } from '../test-support'

jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompanyOptional: () => ({ dateFormat: 'YYYY-MM-DD', timeFormat: '24h', timezone: 'Asia/Kuwait' }),
}))

const employees = [{ id: 'old', fullName: 'Synthetic prior employee' }, { id: 'current', fullName: 'Synthetic selected employee' }]
const options = { employees, timeZone: 'Asia/Kuwait', earliestDate: '2026-12-10', businessDate: '2026-12-31' }
const correction = (id: string, reason: string) => ({
  id, kind: 'visit', effectiveZone: 'Asia/Kuwait', effectiveDate: '2026-12-30', effectiveTime: '22:13:00',
  endDate: '2026-12-31', endTime: '02:00:00', recordedAt: '2026-12-31T04:30:00Z', reason,
})
const originalFetch = global.fetch
afterEach(() => { global.fetch = originalFetch })

it('S042 reads the selected employee’s cross-midnight correction and ignores a retired history request without writing', async () => {
  const retired = Promise.withResolvers<Response>()
  let retiredSignal: AbortSignal | undefined
  const read = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method && init.method !== 'GET') throw new Error('Correction writes are not part of this test')
    const params = new URL(String(input), 'http://localhost').searchParams
    if (!params.has('branchId')) return reply({ branches: [branch] })
    if (params.get('userId') === 'old') { retiredSignal = init?.signal ?? undefined; return retired.promise }
    if (params.get('userId') === 'current') return reply({ ...options, history: [correction('current-audit', 'Synthetic configured correction')] })
    return reply({ ...options, history: [] })
  })
  global.fetch = read
  mount(<PastCorrection />)
  const branchButton = await screen.findByRole('button', { name: /Shop/ })
  fireEvent.click(branchButton)
  fireEvent.click(await screen.findByRole('button', { name: 'Synthetic prior employee' }))
  await waitFor(() => expect(retiredSignal).toBeDefined())
  fireEvent.click(branchButton)
  fireEvent.click(await screen.findByRole('button', { name: 'Synthetic selected employee' }))
  const history = await screen.findByRole('article')
  expect(within(history).getByText('Synthetic configured correction')).toBeInTheDocument()
  expect(history).toHaveTextContent('2026-12-30')
  expect(history).toHaveTextContent('2026-12-31')
  expect(history).toHaveTextContent('Recorded at')
  expect(retiredSignal?.aborted).toBe(true)
  await act(async () => {
    retired.resolve(reply({ ...options, history: [correction('wrong-audit', 'Retired fixture correction')] }));
    await retired.promise
  })
  expect(screen.queryByText('Retired fixture correction')).not.toBeInTheDocument()
  expect(screen.getAllByRole('article')).toHaveLength(1)
})
