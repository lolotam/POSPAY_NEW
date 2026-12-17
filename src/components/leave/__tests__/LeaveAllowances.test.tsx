import { fireEvent, screen, waitFor } from '@testing-library/react'
import { assertTouchTargets, mount, reply } from '../../attendance/test-support'
jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompanyOptional: () => ({ dateFormat: 'YYYY-MM-DD', timezone: 'Asia/Kuwait' }),
}))
const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }))
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
import { LeaveAllowances } from '../LeaveAllowances'
const credit = { id: 'c', kind: 'credit', calendarYear: 2025, daysReturned: 2, balanceBefore: 3, balanceAfter: 5, recordedAt: '2026-01-14T00:00:00Z' }
function setup(locale: 'ar' | 'en') {
  const writes: object[] = []
  global.fetch = jest.fn(async (url, init) => {
    if (init?.method === 'POST') { writes.push(JSON.parse(String(init.body))); return reply({ id: 'new' }) }
    return reply(String(url).includes('/types') ? { types: [{ id: 't', name: 'Annual', paid: true }],
      employees: [{ id: 'e', name: 'Kim' }] } : { id: 'a', revision: 'r', available: 5, opening: 5, pending: 0,
      history: [credit, { id: 'm', kind: 'adjust', reason: 'Correction', deltaDays: 1 }] })
  })
  mount(<LeaveAllowances />, locale)
  return writes
}
test.each(['ar','en'] as const)('original-year credit in %s', async locale => {
  setup(locale)
  expect(await screen.findByText(/2025.*3.*5/)).toBeVisible()
})
test('create, filter employee movements, adjust with revision and retire', async () => {
  const writes = setup('en')
  await screen.findByText('Kim')
  assertTouchTargets()
  await click('Adjustments')
  expect(screen.queryByText(/2025.*3.*5/)).toBeNull()
  change('Change in days', '-1')
  change('Adjustment reason', 'Correction')
  await click('Adjust balance')
  await waitFor(() => expect(writes).toContainEqual({ expectedRevision: 'r', deltaDays: -1, reason: 'Correction' }))
  change('Type name', 'New')
  await click('Create type')
  await waitFor(() => expect(writes).toContainEqual({ name: 'New', paid: true }))
  await click('Retire type')
  await waitFor(() => expect(writes).toContainEqual({}))
})

test('enter a deliberate zero opening for the selected employee, type and year', async () => {
  const writes: object[] = []
  global.fetch = jest.fn(async (url, init) => {
    if (init?.method === 'POST') { writes.push(JSON.parse(String(init.body))); return reply({ id: 'a' }) }
    return reply(String(url).includes('/types') ? { types: [{ id: 't', name: 'Annual', paid: false }],
      employees: [{ id: 'e', name: 'Kim' }, { id: 'f', name: 'Sam' }] } : { id: null, available: null, history: [] })
  })
  mount(<LeaveAllowances />)
  await click('Sam')
  change('Year', '2027')
  const save = await screen.findByRole('button', { name: 'Set opening' })
  expect(save).toBeDisabled()
  change('Opening days including carryover', '0')
  fireEvent.click(save)
  await waitFor(() => expect(writes).toEqual([{ userId: 'f', typeId: 't', year: 2027, openingDays: 0 }]))
})
