import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { createAgent } from '@ui-sdk/react/agent'
import { assertTouchTargets, mount, reply, branch } from '../../attendance/test-support'
import { MyLeave } from '../MyLeave'

jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompanyOptional: () => ({ dateFormat: 'YYYY-MM-DD', timezone: 'Asia/Kuwait' }),
}))
const list = {
  branches: [branch], types: [{ id: 'annual', name: 'Annual', paid: true }], requests: [
    { id: 'r', typeName: 'Other', state: 'pending', version: 1, startDate: '2026-01-02', endDate: '2026-01-02', canWithdraw: true },
  ]
}
const dates = [{ day: '2026-01-01' }, { day: '2026-01-02' }]
const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }))
test('personal options, all dates, private intent and same-key recovery after refresh', async () => {
  const writes: RequestInit[] = []
  global.fetch = jest.fn(async (url, init) => {
    if (String(url).endsWith('/preview')) return reply({ dates, timeZone: 'UTC', slices: [{ year: 2026, available: 5, days: 2, projected: 3 }], previewRevision: 'v' })
    if (init?.method === 'POST') {
      writes.push(init)
      if (writes.length === 1) throw Error('lost')
      return reply({ state: writes.length === 2 ? 'pending' : 'withdrawn' })
    }
    return reply({ ...list, balances: [] })
  })
  mount(<MyLeave />)
  await screen.findByRole('button', { name: /Annual/ })
  for (const [name, date] of [['Start date', '01/01/2026'], ['End date', '01/02/2026']]) {
    const [first] = within(screen.getByRole('group', { name })).getAllByRole('spinbutton')
    fireEvent.paste(first, { clipboardData: { getData: () => date } })
  }
  fireEvent.change(screen.getByLabelText('Private reason'), { target: { value: 'private' } })
  expect(createAgent().snapshot().map(c => c.label)).toContain('Preview')
  await click('Preview')
  expect(await screen.findByText(/Projected.*3/)).toBeTruthy()
  assertTouchTargets()
  for (const { day } of dates) expect(document.body.textContent).toContain(day)
  await click('Submit request')
  await click('Retry same request')
  await waitFor(() => expect(writes).toHaveLength(2))
  expect(writes[1]).toEqual(writes[0])
  expect(JSON.parse(String(writes[0].body))).toMatchObject({
    startDate: '2026-01-01', endDate: '2026-01-02', reason: 'private',
  })
  expect(new Headers(writes[0].headers).get('Idempotency-Key')).toBeTruthy()
  await click('Withdraw')
  await screen.findByText('Withdrawn')
  expect(writes).toHaveLength(3)
  assertTouchTargets()
})
test.each([null, 0, 1])('cannot submit against %s days', async available => {
  global.fetch = jest.fn(async url => String(url).endsWith('/preview') ? reply({ dates, slices: [{ year: 2026, available, days: 2, projected: available === null ? null : available - 2 }] }) : reply({ ...list, balances: [] }))
  mount(<MyLeave />)
  await screen.findByRole('button', { name: /Annual/ })
  await click('Preview')
  await screen.findByText(available === null ? /Not set/ : /Insufficient/)
  expect(screen.queryByRole('button', { name: 'Submit request' })).toBeNull()
})

test('Arabic preview explains payroll protection for the employee', async () => {
  global.fetch = jest.fn(async url => String(url).endsWith('/preview') ?
    reply({ code: 'PERIOD_PROTECTED' }, 409) : reply({ ...list, balances: [] }))
  mount(<MyLeave />, 'ar')
  await screen.findByRole('button', { name: /Annual/ })
  await click('معاينة')
  expect(await screen.findByRole('alert')).toHaveTextContent('الشهر بالكامل محمي لهذا الموظف')
})

test.each(['en','ar'] as const)('original year credit in %s', async locale => {
  global.fetch = jest.fn(async () => reply({ ...list, balances: [{ type: list.types[0], available: 5, opening: 5, pending: 0,
    history: [{ id: 'c', kind: 'credit', calendarYear: 2025, daysReturned: 2, balanceBefore: 3, balanceAfter: 5,
      recordedAt: '2026-01-14T00:00:00Z' }] }] }))
  mount(<MyLeave />, locale)
  expect(await screen.findByText(/2025.*3.*5/)).toBeVisible()
})
