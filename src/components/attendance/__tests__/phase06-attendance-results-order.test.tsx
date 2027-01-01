import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import en from '../../../../messages/en/staff.json'
import ar from '../../../../messages/ar/staff.json'
import { AttendanceResults } from '../AttendanceResults'
import { branch, mount, reply } from '../test-support'

jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompanyOptional: () => ({ dateFormat: 'YYYY-MM-DD', timeFormat: '24h', timezone: 'Asia/Kuwait' }),
}))

const scheduledStart = { localDate: '2026-12-30', localTime: '22:00:00', timeZone: 'Asia/Kuwait', offsetMinutes: 180 }
const scheduledEnd = { ...scheduledStart, localDate: '2026-12-31', localTime: '02:00:00' }
const correctedNight = {
  id: 'phase06-night', branch, branchId: branch.id, employeeName: 'Synthetic latest employee', workingDate: scheduledStart.localDate,
  name: 'Synthetic overnight fixture', zone: scheduledStart.timeZone, start: scheduledStart, end: scheduledEnd,
  visits: [{ id: 'approved-correction', kind: 'visit', start: { ...scheduledStart, localTime: '22:13:00', check: 'manual' },
    end: { ...scheduledEnd, check: 'manual' } }], graceMinutes: 5, lateMinutes: 8, earlyMinutes: 0, workedMinutes: 227,
  corrected: true, state: 'complete', leaveCovered: false, workedOnLeave: false,
}
const report = (rows: object[]) => ({ rows, branches: [branch], employees: [{ id: 'older', fullName: 'Synthetic filtered employee' }],
  aggregateZone: 'Asia/Kuwait', asOf: '2026-12-31T02:00:00Z' })
const originalFetch = global.fetch
afterEach(() => { global.fetch = originalFetch })

it.each(['en', 'ar'] as const)('S037/S038 keeps the corrected overnight work day and final late value through a delayed employee filter (%s)', async locale => {
  const terms = (locale === 'ar' ? ar : en).attendance.results
  const delayed = Promise.withResolvers<Response>()
  let initial = true
  let outdatedSignal: AbortSignal | undefined
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const user = new URL(String(input), 'http://localhost').searchParams.get('userId')
    if (user === 'older') {
      outdatedSignal = init?.signal ?? undefined
      return delayed.promise
    }
    if (initial) { initial = false; return reply(report([])) }
    return reply(report([correctedNight]))
  })
  mount(<AttendanceResults manager />, locale)
  fireEvent.click(await screen.findByRole('button', { name: 'Synthetic filtered employee' }))
  await waitFor(() => expect(outdatedSignal).toBeDefined())
  fireEvent.click(screen.getByRole('button', { name: terms.allEmployees }))
  const row = await screen.findByRole('article')
  expect(outdatedSignal?.aborted).toBe(true)
  expect(within(row).getByRole('heading', { level: 2 })).toHaveTextContent('2026-12-30')
  expect(row).toHaveTextContent('2026-12-31')
  expect(row).toHaveTextContent('22:13:00')
  expect(row).toHaveTextContent(terms.corrected)
  expect(within(row).getByText(terms.late).nextElementSibling).toHaveTextContent(/^8$/)
  expect(within(row).getByText(terms.grace).nextElementSibling).toHaveTextContent(/^5$/)
  expect(within(row).getByText(terms.worked).nextElementSibling).toHaveTextContent(/^227$/)
  await act(async () => {
    delayed.resolve(reply(report([{ ...correctedNight, id: 'older-result', employeeName: 'Superseded employee row' }])));
    await delayed.promise
  })
  expect(screen.queryByText(/Superseded employee row/)).not.toBeInTheDocument()
  expect(screen.getAllByRole('article')).toHaveLength(1)
})
