import { fireEvent, screen } from '@testing-library/react'
import { createAgent } from '@ui-sdk/react/agent'
import { assertTouchTargets, mount, reply, branch } from '../../attendance/test-support'
import { LeaveDecisions } from '../LeaveDecisions'
jest.mock('@/components/providers/CompanyContextProvider', () => ({ useCompanyOptional: () => ({ dateFormat: 'YYYY-MM-DD' }) }))
const item = {
  id: 'r', employeeName: 'Noor', userId: 'u', decisionBranchId: branch.id, typeName: 'Annual', startDate: '2026-01-01',
  endDate: '2026-01-02', slices: [{ year: 2026, days: 2, available: 5, projected: 3 }], state: 'pending', version: 1
}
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
  for (const el of document.querySelectorAll('button,input')) expect(el).toHaveClass('min-h-[44px]', 'min-w-[44px]')
})
