import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { createAgent } from '@ui-sdk/react/agent'
import { assertTouchTargets, branch, mount, reply } from '../test-support'
import { AttendanceRoster } from '../AttendanceRoster'
import Page from '@/app/c/[slug]/attendance/roster/page'

jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompany: () => ({ tenantId: 'shop', userId: 'employee' }),
  useCompanyOptional: () => ({ dateFormat: 'YYYY-MM-DD', timeFormat: '24h', timezone: 'Asia/Kuwait' }),
}))

const row = { id: 'one', branch, name: 'Night', workingDate: '2026-10-31', endDate: '2026-11-01',
  startTime: '20:00', endTime: '01:30', startOffsetMinutes: -240, endOffsetMinutes: -300,
  timeZone: 'America/New_York', graceMinutes: 5 }
const options = { employees: [{ id: 'one', fullName: 'Noor' }], definitions: [
  { id: 'night', name: 'Night', version: 2, startTime: '20:00', endTime: '01:30', retired: false }] }
async function click(name: string | RegExp) {
  const button = await screen.findByRole('button', { name })
  await act(async () => { fireEvent.click(button) })
}

test.each(['en', 'ar'] as const)('personal reads show both local dates and no management controls in %s', async locale => {
  global.fetch = jest.fn().mockResolvedValue(reply({ occurrences: [row] }))
  mount(<AttendanceRoster manager={false} />, locale)
  await screen.findByText('Night')
  expect(document.body.textContent).toMatch(/America\/New_York/)
  expect(document.body.textContent).toContain('31')
  expect(document.body.textContent).toContain('01')
  expect(screen.queryByRole('button', { name: /publish|cancel|نشر|إلغاء/i })).toBeNull()
  expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/^\/api\/my\/attendance\/roster\?from=/), expect.anything())
})

test('a rejected preview shows the employee cap in the selected language', async () => {
  global.fetch = jest.fn(async (url, init) => {
    if (init?.method === 'POST') return reply({ code: 'ROSTER_EMPLOYEE_LIMIT' }, 400)
    if (String(url).includes('manager-correction')) return reply({ branches: [branch] })
    return reply(String(url).includes('shifts') ? options : { occurrences: [] })
  })
  mount(<AttendanceRoster manager />)
  await click(/Shop/)
  await click(/^Night/)
  await click('Noor')
  await click('Preview')
  expect(await screen.findByText('Select at most 100 employees per batch.')).toBeTruthy()
})

test.each(['ar','en'] as const)('long LEAVE_COVERED list filters unknown staff and keeps controls usable %s', async locale => {
  const conflicts = Array.from({length:28},(_,i)=>({userId:'one',workingDate:'2026-12-'+String(i+1).padStart(2,'0')}))
  global.fetch=jest.fn(async(url,init)=>{
    if(init?.method==='POST') return reply({code:'LEAVE_COVERED',conflicts:[...conflicts,{userId:'unknown',workingDate:'2026-12-31'}]},409)
    if(String(url).includes('manager-correction')) return reply({branches:[branch]})
    return reply(String(url).includes('shifts')?options:{occurrences:[]})
  })
  mount(<AttendanceRoster manager/>,locale)
  for (const name of [/R1/,/^Night/,'Noor',locale==='ar'?/معاينة/:/Preview/]) await click(name)
  expect(await screen.findAllByRole('listitem')).toHaveLength(28)
  expect(document.body.textContent).not.toContain('unknown')
  assertTouchTargets()
})

test.each([true,false])('leave coverage refusal shows only scoped pairs (%s)',async visible=>{
  global.fetch=jest.fn(async(url,init)=>{
    if(init?.method==='POST') return reply({code:'LEAVE_COVERED',conflicts:visible?[{userId:'one',workingDate:'2026-12-29'}]:[]},409)
    if(String(url).includes('manager-correction')) return reply({branches:[branch]})
    return reply(String(url).includes('shifts')?options:{occurrences:[]})
  })
  mount(<AttendanceRoster manager/>)
  for(const name of [/Shop/,/^Night/,'Noor','Preview']) await click(name)
  await screen.findByText(/Resolve approved leave/)
  expect(document.body.textContent?.includes('Noor · 2026-12-29')).toBe(visible)
})

test('the roster page uses the current capabilities and never loads manager data for employees', async () => {
  global.fetch = jest.fn().mockResolvedValueOnce(reply({ personalRoster: true, management: false }))
    .mockResolvedValueOnce(reply({ occurrences: [row] }))
  mount(<Page />)
  await screen.findByText('Night')
  expect(jest.mocked(fetch).mock.calls.map(([url]) => url)).toEqual([
    '/api/my/attendance/navigation', expect.stringMatching(/^\/api\/my\/attendance\/roster\?/),
  ])
  expect(screen.queryByText('Manage shifts')).toBeNull()
})

test('requires a fold choice, previews local hours, then handles a competing publication', async () => {
  const send = jest.fn().mockResolvedValueOnce(reply({ choices: [{ date: row.workingDate, endpoint: 'end', offsets: [-240, -300] }] }))
    .mockResolvedValueOnce(reply({ occurrences: [{ ...row, userId: 'one' }], previewRevision: 'digest' }))
    .mockResolvedValueOnce(reply({ code: 'ROSTER_CONFLICT' }, 409))
  global.fetch = jest.fn(async (url, init) => {
    if (init?.method === 'POST') return send(JSON.parse(String(init.body)), init.headers)
    if (String(url).includes('manager-correction')) return reply({ branches: [branch] })
    return reply(String(url).includes('shifts') ? options : { occurrences: [] })
  })
  mount(<AttendanceRoster manager />)
  await click(/Shop/)
  await click(/^Night/)
  await click('Noor')
  fireEvent.input(screen.getByLabelText('Working date'), { target: { value: row.workingDate } })
  expect(createAgent().snapshot().map(c => c.label)).toContain('Preview')
  await click('Preview')
  await click(/UTC-05:00/)
  await click('Preview')
  await screen.findByText(/America\/New_York/)
  expect(send.mock.calls[1][0]).toMatchObject({ action: 'publish', userIds: ['one'], definitionVersion: 2,
    offsets: [{ date: row.workingDate, endpoint: 'end', offsetMinutes: -300 }] })
  await click('Publish')
  await screen.findByText(/scheduling conflict/i)
  expect(send.mock.calls[2][0]).toEqual({ ...send.mock.calls[1][0], previewRevision: 'digest' })
  expect(send.mock.calls[2][1]).toMatchObject({ 'Idempotency-Key': expect.any(String) })
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull())
})

test('an uncertain cancellation refreshes the roster and retries only the confirmed request', async () => {
  const send = jest.fn().mockResolvedValueOnce(reply({ cancellation: row, occurrences: [], previewRevision: 'rev' }))
    .mockRejectedValueOnce(new Error('Lost response')).mockResolvedValueOnce(reply({ occurrenceIds: [row.id] }))
  let reads = 0
  global.fetch = jest.fn(async (url, init) => {
    if (init?.method === 'POST') return send(url, init)
    if (String(url).includes('manager-correction')) return reply({ branches: [branch] })
    if (String(url).includes('shifts')) return reply(options)
    return reply({ occurrences: reads++ ? [] : [row] })
  })
  mount(<AttendanceRoster manager />)
  await click(/Shop/)
  await click('Cancel assignment')
  await click('Confirm cancellation')
  expect(await screen.findByText(/No shifts in this range/)).toBeTruthy()
  await click('Retry same request')
  await screen.findByText('Changes saved.')
  expect(send.mock.calls[2]).toEqual(send.mock.calls[1])
  expect(JSON.parse(send.mock.calls[1][1].body)).toEqual({
    action: 'cancel', branchId: branch.id, occurrenceId: row.id, previewRevision: 'rev',
  })
})
