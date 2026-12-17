import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { assertTouchTargets, mount, reply } from '../../attendance/test-support'
jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompanyOptional: () => ({ dateFormat: 'YYYY-MM-DD', timezone: 'Asia/Kuwait' }),
}))
const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }))
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
import { Overtime } from '../Overtime'
const row = { id: 'r', occurrenceId: 'o', sourceRevision: 'rev', state: 'pending', canDecide: true, proposedMinutes: 20,
  scheduledUs: '28800000000', workedUs: '30000000000', gapsUs: '1800000000', employeeName: 'Kim', workingDate: '2026-12-28' }
function setup(patch = {}, code = 'SOURCE_CHANGED') {
  const writes: object[] = []
  global.fetch = jest.fn(async (_, init) => {
    if (init?.method === 'POST') { writes.push(JSON.parse(String(init.body))); return reply({ code }, 409) }
    return reply({ rows: [{ ...row, ...patch }], total: 1 })
  })
  mount(<Overtime />)
  return writes
}
test.each([['Approve','approve'],['Reduce','partial'],['Reject','reject']])('compare and %s then refresh', async (button, action) => {
  const writes = setup()
  await screen.findByText(/Kim/)
  assertTouchTargets()
  for (const label of ['Scheduled','Worked','Gaps','Proposed','Approved']) expect(screen.getAllByText(label)[0]).toBeVisible()
  if (action !== 'approve') change('Decision reason','Verified')
  if (action === 'partial') change('Minutes','12')
  await click(button)
  await screen.findByText(/Details changed/)
  expect(writes).toEqual([{ action, sourceRevision: 'rev', ...(action !== 'approve' && { reason: 'Verified' }),
    ...(action === 'partial' && { minutes: 12 }) }])
  expect(global.fetch).toHaveBeenCalledTimes(3)
})
test('reasoned replacement and payroll refusal', async () => {
  const writes = setup({ decisionId: 'd', state: 'approved', approvedMinutes: 20 }, 'PERIOD_PROTECTED')
  expect(await screen.findByRole('button', { name: 'Approve' })).toBeDisabled()
  change('Replacement reason', 'Recheck')
  await click('Approve')
  await waitFor(() => expect(writes[0]).toMatchObject({ supersedesId: 'd', replacementReason: 'Recheck' }))
  await screen.findByText(/payroll run/)
})
test('no shift is informational', async () => {
  setup({ occurrenceId: null, canDecide: false, state: 'without_shift', proposedMinutes: null })
  await screen.findByText(/retroactive shift/)
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
})

test('a partial date leaves the overtime queue visible until a complete range is entered', async () => {
  setup()
  const result = await screen.findByText(/Kim/)
  const [month] = within(screen.getByRole('group', { name: 'Start date' })).getAllByRole('spinbutton')
  fireEvent.keyDown(month, { key: 'Delete' })
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(result).toBeVisible()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  fireEvent.paste(month, { clipboardData: { getData: () => '01/01/2026' } })
  await screen.findByText(/Kim/)
  expect(fetch).toHaveBeenCalledTimes(2)
})

test('changing status with a partial date discards the previous overtime queue', async () => {
  setup()
  const result = await screen.findByText(/Kim/)
  const [month] = within(screen.getByRole('group', { name: 'Start date' })).getAllByRole('spinbutton')
  fireEvent.keyDown(month, { key: 'Delete' })
  expect(result).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Approved' }))
  expect(result).not.toBeInTheDocument()
  expect(fetch).toHaveBeenCalledTimes(1)
})

test('an overtime decision refreshes the last applied range while a date is partial', async () => {
  const requests = jest.fn()
    .mockResolvedValueOnce(reply({ rows: [row], total: 1 }))
    .mockResolvedValueOnce(reply({ state: 'approved' }))
    .mockResolvedValueOnce(reply({ rows: [{ ...row, state: 'approved', canDecide: false }], total: 1 }))
  global.fetch = requests
  mount(<Overtime />)
  const approve = await screen.findByRole('button', { name: 'Approve' })
  const [month] = within(screen.getByRole('group', { name: 'Start date' })).getAllByRole('spinbutton')
  fireEvent.keyDown(month, { key: 'Delete' })
  expect(requests).toHaveBeenCalledTimes(1)
  fireEvent.click(approve)
  await waitFor(() => {
    expect(screen.getByText(/Kim/)).toBeVisible()
    expect(approve).not.toBeInTheDocument()
  })
  expect(requests).toHaveBeenCalledTimes(3)
  expect(requests.mock.calls[2][0]).toBe(requests.mock.calls[0][0])
  expect(month).toHaveValue('')
})
