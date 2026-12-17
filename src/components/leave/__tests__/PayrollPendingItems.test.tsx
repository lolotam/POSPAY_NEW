import { screen, fireEvent, waitFor } from '@testing-library/react'
import { mount, reply, assertTouchTargets } from '../../attendance/test-support'
import { PayrollPendingItems } from '../PayrollPendingItems'

beforeAll(() => { Object.assign(CSS, { supports: () => false }) })

test.each(['en', 'ar'] as const)('shows counts before explicit confirmation in %s', async locale => {
  const process = jest.fn()
  global.fetch = jest.fn().mockResolvedValue(reply({ pendingLeaveCount: 2, pendingOvertimeCount: 3 }))
  mount(<PayrollPendingItems run={{ id: 'id', runNo: 'R', totalEmployees: 1 }} onConfirm={process} onClose={jest.fn()} />, locale)
  await screen.findByText(locale === 'en' ? 'Leave and overtime affect pay starting in 4.12.' : 'يبدأ تأثير الإجازات والعمل الإضافي على الراتب في 4.12.')
  expect(await screen.findByText(/: 3$/)).toBeVisible()
  expect(screen.getByText(/: 2$/)).toBeVisible()
  expect(screen.getByRole('alert')).toBeVisible()
  expect(process).not.toHaveBeenCalled()
  assertTouchTargets()
  fireEvent.click(screen.getByRole('button', { name: locale === 'en' ? 'Process' : 'تنفيذ' }))
  await waitFor(() => expect(process).toHaveBeenCalledTimes(1))
  expect(global.fetch).toHaveBeenCalledTimes(1)
  expect(global.fetch).toHaveBeenCalledWith('/api/payroll-runs/id/pending-items', expect.objectContaining({ cache: 'no-store' }))
})
test.each([true, false])('unavailable differs from zero, proceeding stays optional %s', async failed => {
  global.fetch = jest.fn().mockResolvedValue(failed ? reply({}, 503) : reply({ pendingLeaveCount: 0, pendingOvertimeCount: 0 }))
  const process = jest.fn()
  mount(<PayrollPendingItems run={{ id: 'id', runNo: 'R', totalEmployees: 1 }} onConfirm={process} onClose={jest.fn()} />)
  await screen.findByText(failed ? /unavailable/ : /Pending leave: 0/)
  expect(screen.queryByText(/Pending overtime: 0/) !== null).toBe(!failed)
  expect(screen.getByRole('button', { name: 'Process' })).toBeEnabled()
  expect(process).not.toHaveBeenCalled()
})
