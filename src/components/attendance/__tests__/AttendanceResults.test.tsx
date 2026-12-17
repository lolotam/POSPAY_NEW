import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { createAgent } from '@ui-sdk/react/agent'
import Page from '@/app/c/[slug]/attendance/results/page'
import { assertTouchTargets, branch, mount, reply } from '../test-support'
import { AttendanceResults } from '../AttendanceResults'

jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompany: () => ({ tenantId: 'shop', userId: 'employee' }),
  useCompanyOptional: () => ({ dateFormat: 'YYYY-MM-DD', timeFormat: '24h', timezone: 'Asia/Kuwait' }),
}))

const start = { localDate: '2026-12-31', localTime: '22:00:00', timeZone: 'Asia/Dubai', offsetMinutes: 240 }
const end = { ...start, localDate: '2027-01-01', localTime: '06:00:00' }
const firstIn = { ...start, check: 'checked' }
const lastOut = { ...end, localTime: '05:52:00', check: 'manual' }
const row = { id: 'one', branch, branchId: branch.id, employeeName: 'Noor', workingDate: start.localDate,
  name: 'Night', zone: start.timeZone, start, end, graceMinutes: 5, firstIn, lastOut,
  visits: [{ id: 'record', kind: 'interval', start: firstIn, end: lastOut, reason: 'private', recordedBy: 'recorder' }],
  corrected: true, state: 'complete', workedMinutes: 472, lateMinutes: 0, earlyMinutes: 3 }
const data = { rows: [row], branches: [branch], employees: [{ id: 'staff', fullName: 'Noor' }],
  aggregateZone: 'Asia/Kuwait', asOf: '2027-01-01T06:00:00Z' }

test('clearing a date during the first load hides the loading status', () => {
  global.fetch = jest.fn(() => new Promise<Response>(() => {}))
  mount(<AttendanceResults manager={false} />)
  expect(screen.getByRole('status')).toBeVisible()
  const [month] = within(screen.getByRole('group', { name: 'From' })).getAllByRole('spinbutton')
  fireEvent.keyDown(month, { key: 'Delete' })
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
})

test('changing employee with a partial date discards the previous attendance results', async () => {
  global.fetch = jest.fn().mockResolvedValue(reply(data))
  mount(<AttendanceResults manager />)
  const result = await screen.findByText('Night')
  const [month] = within(screen.getByRole('group', { name: 'From' })).getAllByRole('spinbutton')
  fireEvent.keyDown(month, { key: 'Delete' })
  expect(result).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Noor' }))
  expect(result).not.toBeInTheDocument()
  expect(fetch).toHaveBeenCalledTimes(1)
})

test('incomplete and reversed ranges keep the report until both dates are valid', async () => {
  global.fetch = jest.fn().mockResolvedValue(reply(data))
  mount(<AttendanceResults manager={false} />)
  const result = await screen.findByText('Night')
  const [month] = within(screen.getByRole('group', { name: 'From' })).getAllByRole('spinbutton')
  fireEvent.keyDown(month, { key: 'Delete' })
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(result).toBeVisible()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Refresh results' }))
  expect(screen.getByRole('alert')).toHaveTextContent('Check the start and end dates.')
  fireEvent.paste(month, { clipboardData: { getData: () => '12/31/2099' } })
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(result).toBeVisible()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  fireEvent.paste(month, { clipboardData: { getData: () => '01/01/2026' } })
  await screen.findByText('Night')
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(fetch).toHaveBeenLastCalledWith(expect.stringContaining('from=2026-01-01'), expect.anything())
})

test.each(['en', 'ar'] as const)('personal page preserves local times, states and privacy in %s', async locale => {
  global.fetch = jest.fn().mockResolvedValueOnce(reply({ personalRoster: true }))
    .mockResolvedValueOnce(reply(data))
  mount(<Page />, locale)
  await screen.findByText('Night')
  expect(fetch).toHaveBeenLastCalledWith(expect.stringMatching(/^\/api\/my\/attendance\/results\?from=/), expect.anything())
  const text = document.body.textContent
  for (const value of ['31', '2027', '05:52', 'Asia/Dubai', '472', 'UTC+04:00',
    ...(locale === 'ar' ? ['تصحيح', 'يدوي', 'الموقع'] : ['Corrected', 'Manual', 'Location checked'])]) {
    expect(text).toContain(value)
  }
  expect(text).not.toMatch(/private|recorder|Noor/)
})

test.each(['ar','en'] as const)('approved leave replaces missing and flags work without hiding punches %s',async locale=>{
  global.fetch=jest.fn().mockResolvedValue(reply({...data,rows:[
    {...row,state:'missing',visits:[],leaveCovered:true},{...row,id:'two',leaveCovered:true,workedOnLeave:true}]}))
  mount(<AttendanceResults manager={false}/>,locale)
  expect(await screen.findAllByText(locale === 'en' ? 'Approved leave' : 'إجازة معتمدة')).toHaveLength(2)
  assertTouchTargets()
  expect(screen.queryByText(locale === 'en' ? 'Missing attendance' : 'لا يوجد تسجيل حضور')).toBeNull()
  expect(screen.getByText(locale === 'en' ? 'Worked during leave' : 'عمل أثناء الإجازة')).toBeTruthy()
  expect(document.body.textContent).toContain('05:52')
})

test.each([
  ['ar', 'التأخير يُحسب نهائيًا بعد انتهاء الوردية'],
  ['en', 'Lateness is final after the shift ends'],
] as const)('only in-progress shifts explain when lateness is final in %s', async (locale, hint) => {
  global.fetch = jest.fn().mockResolvedValue(reply({ ...data, rows: [
    row, { ...row, id: 'two', state: 'in_progress', lateMinutes: null },
  ] }))
  mount(<AttendanceResults manager={false} />, locale)
  const [complete, inProgress] = await screen.findAllByRole('article')
  expect(complete).not.toHaveTextContent(hint)
  expect(inProgress).toHaveTextContent(hint)
})

test('the results screen explains the day limit in Arabic', async () => {
  global.fetch = jest.fn().mockResolvedValue(reply({ code: 'ROSTER_DAY_LIMIT' }, 400))
  mount(<AttendanceResults manager={false} />, 'ar')
  expect(await screen.findByRole('alert')).toHaveTextContent('اختر فترة لا تتجاوز 366 يومًا.')
})

test('manager sees the aggregate zone, provisional and review states, paging and denial clear previous results', async () => {
  const states = ['incomplete', 'in_progress', 'upcoming', 'missing', 'review', 'without_shift']
  global.fetch = jest.fn().mockResolvedValueOnce(reply({ ...data, nextCursor: 'page2',
    rows: states.map(state => ({ ...row, id: state, state, workedMinutes: null, earlyMinutes: null, lateMinutes: null })) }))
    .mockResolvedValueOnce(reply({}, 403))
  mount(<AttendanceResults manager />)
  await screen.findByText(/Asia\/Kuwait/)
  for (const label of ['Noor', 'Incomplete', 'In progress', 'Upcoming', 'Missing attendance', 'Needs review', 'Without shift']) {
    expect(document.body.textContent).toContain(label)
  }
  expect(createAgent().snapshot().map(part => part.label)).toContain('Next page')
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
  await waitFor(() => expect(document.body.textContent).not.toContain('Noor'))
  expect(fetch).toHaveBeenLastCalledWith(expect.stringContaining('cursor=page2'), expect.anything())
  expect(await screen.findByRole('alert')).toBeTruthy()
})

test('manager narrows by branch and employee, then switches to an unfiltered personal view', async () => {
  global.fetch = jest.fn().mockResolvedValueOnce(reply({ management: true, personalRoster: true }))
    .mockImplementation(async () => reply(data))
  mount(<Page />)
  fireEvent.click(await screen.findByRole('button', { name: /Shop/ }))
  fireEvent.click(await screen.findByRole('button', { name: 'Noor' }))
  await waitFor(() => expect(fetch).toHaveBeenLastCalledWith(
    expect.stringMatching(/^\/api\/attendance\/results\?.*branchId=shop&userId=staff$/), expect.anything()))
  fireEvent.click(screen.getByRole('button', { name: 'My attendance results' }))
  await screen.findByText('Night')
  expect(fetch).toHaveBeenLastCalledWith(expect.stringMatching(/^\/api\/my\/attendance\/results\?from=[\d-]+&to=[\d-]+$/),
    expect.anything())
  expect(document.body.textContent).not.toContain('Noor')
})
