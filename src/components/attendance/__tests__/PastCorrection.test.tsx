import { act, fireEvent, screen } from '@testing-library/react'
import { createAgent } from '@ui-sdk/react/agent'
import { branch, mount, reply } from '../test-support'
import Page from '@/app/c/[slug]/attendance/past-corrections/page'

jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompany: () => ({ tenantId: 'tenant', userId: 'recorder' }),
  useCompanyOptional: () => ({ dateFormat: 'YYYY-MM-DD', timeFormat: '24h', timezone: 'Asia/Kuwait' }),
}))

const details = { employees: [{ id: 'staff', fullName: 'Noor' }], businessDate: '2026-12-12',
  earliestDate: '2026-12-05', timeZone: 'Asia/Kuwait', expectedAttendanceId: 'open', history: [] }
const changed = { workingDate: '2026-12-11', state: 'without_shift', workedMinutes: 60, id: 'one' }

async function click(name: string | RegExp) {
  const button = await screen.findByRole('button', { name })
  await act(async () => { fireEvent.click(button) })
}

test('no candidate or history request when only manageEmployees is granted', async () => {
  global.fetch = jest.fn().mockResolvedValue(reply({ management: true, past: false }))
  mount(<Page />, 'ar')
  await screen.findByText('غير مصرح لك بتسجيل الحضور. تواصل مع مديرك.')
  expect(fetch).toHaveBeenCalledTimes(1)
})

test('blocks a visit before confirmation with payroll guidance and no retry', async () => {
  const send = jest.fn().mockResolvedValue(reply({ code: 'PERIOD_PROTECTED' }, 409))
  global.fetch = jest.fn(async (url, init) => {
    if (init?.method === 'POST') return send(JSON.parse(String(init.body)))
    if (String(url).includes('navigation')) return reply({ past: true })
    return reply(String(url).includes('?') ? details : { branches: [branch] })
  })
  mount(<Page />)
  await click(/Shop/)
  await click('Noor')
  await click('Missing visit')
  fireEvent.input(screen.getByLabelText('Start'), { target: { value: '2026-12-11T11:00' } })
  fireEvent.input(screen.getByLabelText('End'), { target: { value: '2026-12-11T12:00' } })
  fireEvent.input(screen.getByLabelText('Reason'), { target: { value: 'Missing' } })
  await click('Preview')
  expect(await screen.findByText(/Request a payroll review/)).toBeTruthy()
  expect(send).toHaveBeenCalledWith({ kind: 'visit', branchId: 'shop', userId: 'staff', reason: 'Missing',
    startAt: '2026-12-11T11:00:00+03:00', endAt: '2026-12-11T12:00:00+03:00' })
  expect(screen.queryByRole('button', { name: /confirm/i })).toBeNull()
})

test('shows bounds, previews a missing exit, refreshes on lost response and retries only that intent', async () => {
  const writes = jest.fn().mockResolvedValueOnce(reply({ previewRevision: 'digest', beforeResults: [], afterResults: [changed] }))
    .mockRejectedValueOnce(new Error('lost')).mockResolvedValueOnce(reply({ id: 'saved' }))
  let reads = 0
  global.fetch = jest.fn(async (url, init) => {
    if (init?.method === 'POST') return writes(url, JSON.parse(String(init.body)), init.headers)
    if (String(url).includes('navigation')) return reply({ past: true })
    if (!String(url).includes('?')) return reply({ branches: [branch] })
    if (!String(url).includes('userId')) return reply(details)
    reads++
    return reply({ ...details, history: [{ id: 'previous', kind: 'clock_out', reason: 'Restricted reason',
      recordedAt: '2026-12-12T12:00:00Z', effectiveDate: '2026-12-10',
      effectiveTime: '18:30:00', effectiveZone: 'Asia/Kuwait' }] })
  })
  mount(<Page />)
  await click(/Shop/)
  await click('Noor')
  await screen.findByText(/Restricted reason/)
  expect(document.body.textContent).toContain('2026-12-05')
  expect(document.body.textContent).toContain('18:30')
  await click('Missing clock out')
  fireEvent.input(screen.getByLabelText('Effective time'), { target: { value: '2026-12-11T15:00' } })
  fireEvent.input(screen.getByLabelText('Reason'), { target: { value: '  Missed exit  ' } })
  expect(createAgent().snapshot().map(c => c.label)).toContain('Preview')
  await click('Preview')
  expect(writes.mock.calls[0][1]).toEqual({ userId: 'staff', branchId: 'shop', kind: 'clock_out',
    reason: 'Missed exit', expectedAttendanceId: 'open', occurredAt: '2026-12-11T15:00:00+03:00' })
  expect(document.body.textContent).toContain('60')
  await click('Confirm correction')
  await click('Retry confirmation')
  expect(reads).toBeGreaterThan(1)
  expect(writes.mock.calls[1][1]).toEqual({ ...writes.mock.calls[0][1], previewRevision: 'digest' })
  expect(writes.mock.calls[1][2]).toMatchObject({ 'Idempotency-Key': expect.any(String) })
  expect(writes.mock.calls[2]).toEqual(writes.mock.calls[1])
  expect(screen.queryByRole('button', { name: 'Confirm correction' })).toBeNull()
})
