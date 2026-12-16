import { fireEvent, screen, act } from '@testing-library/react'
import { createAgent } from '@ui-sdk/react/agent'
import { branch, mount, reply } from '../test-support'
import Page from '@/app/c/[slug]/attendance/manager-correction/page'
import { wallInstants } from '../AttendanceManagerCorrection'

const people = { employees: [{ id: 'person', fullName: 'Alex' }] }
const choices = { branches: [branch, { ...branch, id: 'b', name: 'Second', nameAr: 'الثاني', code: 'R2' }] }
const selected = { businessDate: '2026-12-12', timeZone: 'Asia/Dubai', serverNow: '2026-12-12T19:00:00Z',
  allowedActions: ['clock_out'], expectedAttendanceId: 'open' }
async function click(name: RegExp) {
  const button = await screen.findByRole('button', { name })
  await act(async () => { fireEvent.click(button) })
}
async function choose(locale: 'en' | 'ar' = 'en') {
  global.fetch = jest.fn().mockResolvedValueOnce(reply(choices)).mockResolvedValueOnce(reply(people)).mockResolvedValueOnce(reply(selected))
  mount(<Page />, locale)
  await click(locale === 'ar' ? /متجر/ : /Shop/)
  await click(/Alex/)
  await screen.findByText(/Asia\/Dubai/)
  await click(locale === 'ar' ? /^تسجيل الانصراف$/ : /^Clock out$/)
}

test.each(['en', 'ar'] as const)('a protected period shows the payroll review message in %s', async locale => {
  await choose(locale)
  const reason = screen.getByRole('textbox', { name: locale === 'ar' ? /السبب/ : /Reason/ })
  await act(async () => { fireEvent.input(reason, { target: { value: 'Missed scan' } }) })
  jest.mocked(fetch).mockResolvedValueOnce(reply({ code: 'PERIOD_PROTECTED' }, 409)).mockResolvedValueOnce(reply(selected))
  await click(locale === 'ar' ? /تأكيد التصحيح/ : /Confirm correction/)
  expect(await screen.findByRole('alert')).toHaveTextContent(locale === 'ar'
    ? 'الفترة محمية في الرواتب. اطلب مراجعة الرواتب.'
    : 'Payroll protects this period. Request a payroll review.')
})

test('DST gap is invalid, repeated wall time has two explicit instants', () => {
  expect(wallInstants('2026-03-08', '02:30', 'America/New_York')).toEqual([])
  expect(wallInstants('2026-11-01', '01:30', 'America/New_York')).toEqual(['2026-11-01T05:30:00.000Z', '2026-11-01T06:30:00.000Z'])
})

test('Arabic confirmation requires choosing an explicit offset during the autumn fold', async () => {
  global.fetch = jest.fn().mockResolvedValueOnce(reply(choices)).mockResolvedValueOnce(reply(people))
    .mockResolvedValueOnce(reply({ ...selected, timeZone: 'America/New_York', businessDate: '2026-11-01' }))
  mount(<Page />, 'ar')
  await click(/متجر/)
  await click(/Alex/)
  await click(/^تسجيل الانصراف$/)
  const field = screen.getByRole('textbox', { name: /السبب/ })
  await act(async () => { fireEvent.input(field, { target: { value: 'تعذّر المسح' } }) })
  await click(/تحديد وقت سابق/)
  await act(async () => { fireEvent.input(screen.getByLabelText(/الوقت المحلي/), { target: { value: '01:30' } }) })
  const confirm = screen.getByRole('button', { name: 'تأكيد التصحيح' })
  expect(confirm).toBeDisabled()
  await click(/GMT-05:00/)
  expect(confirm).toBeEnabled()
  expect(fetch).toHaveBeenCalledTimes(3)
})

test('backdating uses the displayed day in the selected branch and shows both timestamps', async () => {
  await choose()
  await act(async () => { fireEvent.input(screen.getByRole('textbox', { name: /Reason/ }), { target: { value: 'Late entry' } }) })
  await click(/earlier time/)
  await act(async () => { fireEvent.input(screen.getByLabelText(/Local time/), { target: { value: '00:01' } }) })
  jest.mocked(fetch).mockResolvedValueOnce(reply({ action: 'clock_out', timeZone: 'Asia/Dubai',
    occurredAt: '2026-12-11T20:01:00Z', recordedAt: selected.serverNow })).mockResolvedValueOnce(reply(selected))
  await click(/Confirm correction/)
  await screen.findByText(/Effective time/)
  expect(screen.getByText(/Recorded at/)).toBeTruthy()
  expect(JSON.parse(String(jest.mocked(fetch).mock.calls[3][1]?.body))).toMatchObject({ occurredAt: '2026-12-11T20:01:00.000Z' })
})

test('reason, confirmation, offline prevention, server now, bound interval and identical retry', async () => {
  await choose()
  expect(createAgent().snapshot().some(c => c.label?.includes('Reason'))).toBe(true)
  const reason = screen.getByRole('textbox', { name: /Reason/ })
  await act(async () => { fireEvent.input(reason, { target: { value: '  ' } }) })
  expect(screen.getByRole('button', { name: /Confirm correction/ })).toBeDisabled()
  await act(async () => { fireEvent.input(reason, { target: { value: '  Camera  ' } }) })
  expect(screen.getByRole('button', { name: /Confirm correction/ })).toBeEnabled()
  expect(fetch).toHaveBeenCalledTimes(3)
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
  await click(/Confirm correction/)
  expect(fetch).toHaveBeenCalledTimes(3)
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
  jest.mocked(fetch).mockRejectedValueOnce(new Error()).mockResolvedValueOnce(reply({ code: 'CORRECTION_OUTSIDE_BUSINESS_DAY' }, 422))
    .mockResolvedValueOnce(reply({ ...selected, businessDate: '2026-12-13', timeZone: 'Asia/Kuwait' }))
  await click(/Confirm correction/)
  await click(/Retry same/)
  await screen.findByText(/Asia\/Kuwait/)
  const calls = jest.mocked(fetch).mock.calls
  expect(JSON.parse(String(calls[3][1]?.body))).toEqual({ action: 'clock_out', reason: 'Camera', branchId: 'shop', employeeUserId: 'person', expectedAttendanceId: 'open' })
  expect(calls[4][1]?.body).toBe(calls[3][1]?.body)
  expect(calls[4][1]?.headers).toEqual(calls[3][1]?.headers)
  expect(calls[5][0]).toContain('employeeUserId=person')
})

test('branch change cancels stale selection and clears interval', async () => {
  let resolve!: (r: Response) => void
  global.fetch = jest.fn().mockResolvedValueOnce(reply(choices)).mockResolvedValueOnce(reply(people))
    .mockImplementationOnce(() => new Promise(r => { resolve = r })).mockResolvedValueOnce(reply({ employees: [] }))
  mount(<Page />)
  await click(/Shop/)
  await click(/Alex/)
  await click(/Second/)
  await act(async () => resolve(reply(selected)))
  expect(screen.queryByText(/Asia\/Dubai|Alex|Clock out/)).toBeNull()
})
