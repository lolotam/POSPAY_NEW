import { act, fireEvent, screen, within } from '@testing-library/react'
import { createAgent } from '@ui-sdk/react/agent'
import { assertTouchTargets, mount, reply, branch } from '../../attendance/test-support'
import { LeaveDecisions } from '../LeaveDecisions'
jest.mock('@/components/providers/CompanyContextProvider', () => ({ useCompanyOptional: () => ({ dateFormat: 'YYYY-MM-DD' }) }))
const item = {
  id: 'r', employeeName: 'Noor', userId: 'u', decisionBranchId: branch.id, typeName: 'Annual', startDate: '2026-01-01',
  endDate: '2026-01-02', slices: [{ year: 2026, days: 2, available: 5, projected: 3 }], state: 'pending', version: 1
}
test('date edits supersede pending loads and only fully empty dates reopen the filter', async () => {
  const queue = { branches: [branch], requests: [item], total: 1 }
  let respondToOldLoad!: (response: Response) => void
  const pending = new Promise<Response>(resolve => { respondToOldLoad = resolve })
  const requests = jest.fn().mockResolvedValueOnce(reply(queue)).mockReturnValueOnce(pending).mockResolvedValue(reply(queue))
  global.fetch = requests
  mount(<LeaveDecisions />)
  await screen.findByText(/Annual/)
  const segments = within(screen.getByRole('group', { name: 'Start date' })).getAllByRole('spinbutton')
  const paste = (value: string) => fireEvent.paste(segments[0], { clipboardData: { getData: () => value } })
  paste('01/01/2026')
  expect(requests).toHaveBeenCalledTimes(2)
  for (const segment of segments) expect(segment).toBeEnabled()
  paste('01/02/2026')
  expect(requests.mock.calls[1][1].signal.aborted).toBe(true)
  await act(async () => { respondToOldLoad(reply({}, 400)); await pending })
  const result = screen.getByText(/Annual/)
  fireEvent.keyDown(segments[0], { key: 'Delete' })
  expect(segments[0]).toHaveValue('')
  expect(requests).toHaveBeenCalledTimes(3)
  expect(result).toBeVisible()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  fireEvent.keyDown(segments[1], { key: 'Delete' })
  expect(segments[1]).toHaveValue('')
  expect(requests).toHaveBeenCalledTimes(3)
  fireEvent.keyDown(segments[2], { key: 'Delete' })
  expect(segments[2]).toHaveValue('')
  expect(requests).toHaveBeenCalledTimes(4)
  expect(requests).toHaveBeenLastCalledWith(expect.stringContaining('from=0001-01-01'), expect.anything())
  await screen.findByText(/Annual/)
})

test('a partial date typed into an open filter pauses automatic refresh', async () => {
  global.fetch = jest.fn().mockResolvedValue(reply({ branches: [branch], requests: [item], total: 1 }))
  mount(<LeaveDecisions />)
  const result = await screen.findByText(/Annual/)
  const start = screen.getByRole('group', { name: 'Start date' })
  const [month] = within(start).getAllByRole('spinbutton')
  expect(start).toHaveTextContent('/')
  await act(async () => { fireEvent.keyDown(month, { key: 'ArrowUp' }) })
  expect(month).not.toHaveValue('')
  await act(async () => { fireEvent.focus(window) })
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(result).toBeVisible()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('Details loads with a fresh signal and clears busy during a partial date edit', async () => {
  let finishDetails!: (response: Response) => void
  const pendingDetails = new Promise<Response>(resolve => { finishDetails = resolve })
  const requests = jest.fn(async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    if (String(input) === '/api/leave/requests/r') return pendingDetails
    return reply({ branches: [branch], requests: [item], total: 1 })
  })
  global.fetch = requests
  mount(<LeaveDecisions />)
  const details = await screen.findByRole('button', { name: 'Details' })
  const [month] = within(screen.getByRole('group', { name: 'Start date' })).getAllByRole('spinbutton')
  await act(async () => { fireEvent.keyDown(month, { key: 'ArrowUp' }) })
  expect(requests).toHaveBeenCalledTimes(1)
  expect(requests.mock.calls[0][1]?.signal?.aborted).toBe(true)
  fireEvent.click(details)
  expect(requests.mock.calls[1][1]?.signal?.aborted).toBe(false)
  expect(details).toBeDisabled()
  await act(async () => {
    finishDetails(reply({ dates: [], events: [{ state: 'pending', version: 1, reason: 'Detail loaded' }] }))
    await pendingDetails
  })
  expect(screen.getByText(/Detail loaded/)).toBeVisible()
  expect(details).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Refresh' })).toBeEnabled()
})

test('a leave decision refreshes the last applied range while a date is partial', async () => {
  const queue = { branches: [branch], requests: [item], total: 1 }
  let finishRefresh!: (response: Response) => void
  const refresh = new Promise<Response>(resolve => { finishRefresh = resolve })
  const requests = jest.fn().mockResolvedValueOnce(reply(queue))
    .mockResolvedValueOnce(reply(queue))
    .mockResolvedValueOnce(reply({ state: 'approved' }))
    .mockReturnValueOnce(refresh)
  global.fetch = requests
  mount(<LeaveDecisions />)
  await screen.findByRole('button', { name: 'Approve' })
  const [month] = within(screen.getByRole('group', { name: 'Start date' })).getAllByRole('spinbutton')
  fireEvent.paste(month, { clipboardData: { getData: () => '01/01/2026' } })
  expect(requests.mock.calls[1][0]).toContain('from=2026-01-01')
  const approve = await screen.findByRole('button', { name: 'Approve' })
  await act(async () => { fireEvent.keyDown(month, { key: 'Delete' }) })
  expect(requests).toHaveBeenCalledTimes(2)
  await act(async () => { fireEvent.click(approve) })
  expect(requests).toHaveBeenCalledTimes(4)
  expect(approve).not.toBeInTheDocument()
  await act(async () => { fireEvent.focus(window) })
  expect(requests.mock.calls[3][1].signal.aborted).toBe(false)
  await act(async () => {
    finishRefresh(reply({ branches: [branch], requests: [], total: 0 }))
    await refresh
  })
  await screen.findByText('No requests')
  expect(requests).toHaveBeenCalledTimes(4)
  expect(requests.mock.calls[3][0]).toBe(requests.mock.calls[1][0])
  expect(month).toHaveValue('')
})

test('transferred queue shows one item, requires rejection reason, clears on lost scope', async () => {
  global.fetch = jest.fn().mockResolvedValueOnce(reply({ branches: [branch], requests: [item], total: 1 })).mockResolvedValue(reply({}, 403))
  mount(<LeaveDecisions />)
  expect(await screen.findAllByText(/Annual/)).toHaveLength(1)
  expect(createAgent().snapshot().map(c => c.label)).toContain('Approve')
  assertTouchTargets()
  expect(screen.getByRole('button', { name: 'Reject' })).toBeDisabled()
  fireEvent.change(screen.getByLabelText('Decision reason'), { target: { value: 'review' } })
  expect(screen.getByRole('button', { name: 'Reject' })).toBeEnabled()
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  await screen.findByRole('alert')
  expect(document.body.textContent).not.toContain('Annual')
})

test('Arabic rejection sends the trimmed reason and current version', async () => {
  global.fetch = jest.fn().mockResolvedValueOnce(reply({ branches: [branch], requests: [item], total: 1 }))
    .mockResolvedValueOnce(reply({ state: 'rejected' })).mockResolvedValue(reply({ branches: [branch], requests: [], total: 0 }))
  mount(<LeaveDecisions />, 'ar')
  fireEvent.change(await screen.findByLabelText('سبب القرار'), { target: { value: ' reason ' } })
  fireEvent.click(screen.getByRole('button', { name: 'رفض' }))
  await screen.findByText('لا توجد طلبات')
  expect(fetch).toHaveBeenNthCalledWith(2, '/api/leave/requests/r/decision', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ action: 'reject', expectedVersion: 1, reason: 'reason' }),
  }))
})
test('cancellation warns about original year and requires a reason', async () => {
  global.fetch = jest.fn().mockResolvedValue(reply({ branches: [branch], requests: [{ ...item, state: 'approved', version: 2 }] }))
  mount(<LeaveDecisions />)
  expect(await screen.findByText(/original year/)).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Cancel leave' })).toBeDisabled()
  assertTouchTargets()
})
