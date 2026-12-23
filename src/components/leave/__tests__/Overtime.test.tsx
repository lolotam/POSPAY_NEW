import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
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

test.each([
  ['en', true],
  ['en', false],
  ['ar', true],
  ['ar', false],
] as const)('deduplicates periodProtected notice across 3 protected rows in %s (personal=%s)', async (locale, personal) => {
  const rows = [
    { ...row, id: 'r1', occurrenceId: 'o1', protected: true, canDecide: false },
    { ...row, id: 'r2', occurrenceId: 'o2', protected: true, canDecide: false },
    { ...row, id: 'r3', occurrenceId: 'o3', protected: true, canDecide: true },
  ]
  global.fetch = jest.fn(async () => reply({ rows, total: rows.length }))
  mount(<Overtime personal={personal} />, locale)
  await screen.findAllByText(/Kim/)
  const pattern = locale === 'en' ? /This employee has a slip/ : /لهذا الموظف قسيمة/
  expect(screen.getAllByText(pattern)).toHaveLength(1)
})

test.each(['en', 'ar'] as const)('renders periodProtected notice zero times when no row is protected in %s', async locale => {
  const rows = [
    { ...row, id: 'r1', occurrenceId: 'o1', protected: false },
    { ...row, id: 'r2', occurrenceId: 'o2', protected: false },
  ]
  global.fetch = jest.fn(async () => reply({ rows, total: rows.length }))
  mount(<Overtime />, locale)
  await screen.findAllByText(/Kim/)
  const pattern = locale === 'en' ? /This employee has a slip/ : /لهذا الموظف قسيمة/
  expect(screen.queryAllByText(pattern)).toHaveLength(0)
})

test.each(['en', 'ar'] as const)('renders periodProtected once per protected employee in manager queue in %s', async locale => {
  const rows = [
    { ...row, id: 'r1', occurrenceId: 'o1', employeeName: 'Kim', protected: true, canDecide: false },
    { ...row, id: 'r2', occurrenceId: 'o2', employeeName: 'Kim', protected: true, canDecide: false },
    { ...row, id: 'r3', occurrenceId: 'o3', employeeName: 'Sara', protected: true, canDecide: false },
    { ...row, id: 'r4', occurrenceId: 'o4', employeeName: 'Sara', protected: true, canDecide: true },
    { ...row, id: 'r5', occurrenceId: 'o5', employeeName: 'Noor', protected: false, canDecide: true },
  ]
  global.fetch = jest.fn(async () => reply({ rows, total: rows.length }))
  mount(<Overtime personal={false} />, locale)
  await screen.findByText(/Noor/)
  const pattern = locale === 'en' ? /This employee has a slip/ : /لهذا الموظف قسيمة/
  expect(screen.getAllByText(pattern)).toHaveLength(2)
  const articles = screen.getAllByRole('article')
  expect(articles).toHaveLength(5)
  expect(within(articles[0]).getAllByText(pattern)).toHaveLength(1)
  expect(within(articles[1]).queryAllByText(pattern)).toHaveLength(0)
  expect(within(articles[2]).getAllByText(pattern)).toHaveLength(1)
  expect(within(articles[3]).queryAllByText(pattern)).toHaveLength(0)
  expect(within(articles[4]).queryAllByText(pattern)).toHaveLength(0)
})

const DATE_ORDER_EN = 'End date must be on or after the start date.'
const DATE_ORDER_AR = 'يجب أن يكون تاريخ النهاية في تاريخ البداية أو بعده.'
const OLD_DATE_ORDER_AR = 'يجب ألا يسبق تاريخ البداية تاريخ النهاية.'

test.each(['en', 'ar'] as const)('manual refresh with reversed dates shows dedicated dateOrder message in %s', async locale => {
  const requests = jest.fn(async () => reply({ rows: [row], total: 1 }))
  global.fetch = requests
  mount(<Overtime />, locale)
  await screen.findByText(/Kim/)
  const startLabel = locale === 'en' ? 'Start date' : 'تاريخ البداية'
  const endLabel = locale === 'en' ? 'End date' : 'تاريخ النهاية'
  const [startSegment] = within(screen.getByRole('group', { name: startLabel })).getAllByRole('spinbutton')
  const [endSegment] = within(screen.getByRole('group', { name: endLabel })).getAllByRole('spinbutton')
  // 01/10/2026 > 01/05/2026 under both MM/DD/YYYY (en) and DD/MM/YYYY (ar).
  fireEvent.paste(startSegment, { clipboardData: { getData: () => '01/10/2026' } })
  fireEvent.paste(endSegment, { clipboardData: { getData: () => '01/05/2026' } })
  requests.mockClear()
  await click(locale === 'en' ? 'Refresh' : 'تحديث')
  const alert = await screen.findByRole('alert')
  const text = alert.textContent ?? ''
  expect(requests).not.toHaveBeenCalled()
  expect(text).not.toMatch(/[{}]/)
  if (locale === 'en') {
    expect(text).not.toMatch(/Check dates and inputs/i)
    expect(text).toBe(DATE_ORDER_EN)
  } else {
    expect(text).not.toContain('راجع التواريخ والبيانات')
    expect(text).not.toContain(OLD_DATE_ORDER_AR)
    expect(text).toBe(DATE_ORDER_AR)
  }
})

test.each(['en', 'ar'] as const)('renders periodProtected once per distinct userId even when employeeName matches in %s', async locale => {
  const rows = [
    { ...row, id: 'r1', occurrenceId: 'o1', userId: 'u1', employeeName: 'Kim', protected: true, canDecide: false },
    { ...row, id: 'r2', occurrenceId: 'o2', userId: 'u1', employeeName: 'Kim', protected: true, canDecide: false },
    { ...row, id: 'r3', occurrenceId: 'o3', userId: 'u2', employeeName: 'Kim', protected: true, canDecide: false },
  ]
  global.fetch = jest.fn(async () => reply({ rows, total: rows.length }))
  mount(<Overtime personal={false} />, locale)
  await screen.findAllByText(/Kim/)
  const pattern = locale === 'en' ? /This employee has a slip/ : /لهذا الموظف قسيمة/
  expect(screen.getAllByText(pattern)).toHaveLength(2)
  const articles = screen.getAllByRole('article')
  expect(articles).toHaveLength(3)
  expect(within(articles[0]).getAllByText(pattern)).toHaveLength(1)
  expect(within(articles[1]).queryAllByText(pattern)).toHaveLength(0)
  expect(within(articles[2]).getAllByText(pattern)).toHaveLength(1)
})

test.each(['en', 'ar'] as const)('does not show noOvertime empty state while queue is undefined in %s', async locale => {
  const noOvertime = locale === 'en' ? 'No overtime for these dates.' : 'لا يوجد عمل إضافي لهذه الفترة.'
  const startLabel = locale === 'en' ? 'Start date' : 'تاريخ البداية'
  const approvedLabel = locale === 'en' ? 'Approved' : 'تمت الموافقة'
  let resolveInitial!: (response: Response) => void
  const initial = new Promise<Response>(resolve => { resolveInitial = resolve })
  global.fetch = jest.fn().mockReturnValueOnce(initial)
  mount(<Overtime personal={false} />, locale)
  expect(screen.queryByText(noOvertime)).not.toBeInTheDocument()
  await act(async () => resolveInitial(reply({ rows: [row], total: 1 })))
  const result = await screen.findByText(/Kim/)
  const [startSegment] = within(screen.getByRole('group', { name: startLabel })).getAllByRole('spinbutton')
  fireEvent.keyDown(startSegment, { key: 'Delete' })
  expect(result).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: approvedLabel }))
  expect(result).not.toBeInTheDocument()
  expect(screen.queryByText(noOvertime)).not.toBeInTheDocument()
})
