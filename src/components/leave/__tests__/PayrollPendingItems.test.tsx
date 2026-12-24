import { screen, fireEvent, waitFor } from '@testing-library/react'
import { mount, reply, assertTouchTargets } from '../../attendance/test-support'
import { PayrollPendingItems } from '../PayrollPendingItems'

beforeAll(() => { Object.assign(CSS, { supports: () => false }) })

test.each(['en', 'ar'] as const)('shows counts before explicit confirmation in %s', async locale => {
  const process = jest.fn()
  global.fetch = jest.fn().mockResolvedValue(reply({ pendingLeaveCount: 2, pendingOvertimeCount: 3 }))
  mount(<PayrollPendingItems run={{ id: 'id', runNo: 'R', totalEmployees: 1 }} onConfirm={process} onClose={jest.fn()} />, locale)
  await screen.findByText(
    locale === 'en'
      ? 'Only approved unpaid leave, confirmed absences, and approved overtime affect pay; pending items never deduct pay automatically.'
      : 'تؤثر فقط الإجازة غير المدفوعة المعتمدة والغياب المؤكّد والعمل الإضافي المعتمد في الراتب؛ ولا تُخصم البنود المعلّقة تلقائياً.',
  )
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

const makeDraftSlips = (count: number) => Array.from({ length: count }, () => ({ status: 'draft' }))

function dialogDescriptionText(dialog: HTMLElement): string {
  const describedBy = dialog.getAttribute('aria-describedby')
  expect(describedBy).toBeTruthy()
  const ids = (describedBy ?? '').split(/\s+/).filter(Boolean)
  expect(ids.length).toBeGreaterThan(0)
  return ids.map(id => document.getElementById(id)?.textContent ?? '').join(' ')
}

function expectedConfirmMessage(locale: 'en' | 'ar', runNo: string, count: number): string {
  if (locale === 'en') {
    if (count === 0) return `Process ${runNo}? This will submit no draft salary slips.`
    if (count === 1) return `Process ${runNo}? This will submit 1 draft salary slip.`
    return `Process ${runNo}? This will submit all ${count} draft salary slips.`
  }
  const arBody: Record<number, string> = {
    0: 'لا توجد قسائم رواتب مسودة لإرسالها.',
    1: 'سيؤدي هذا إلى إرسال قسيمة راتب مسودة واحدة.',
    2: 'سيؤدي هذا إلى إرسال قسيمتي راتب مسودتين.',
    3: 'سيؤدي هذا إلى إرسال 3 قسائم رواتب مسودة.',
    11: 'سيؤدي هذا إلى إرسال 11 قسيمة راتب مسودة.',
    100: 'سيؤدي هذا إلى إرسال 100 قسيمة راتب مسودة.',
  }
  return `تنفيذ ${runNo}؟ ${arBody[count]}`
}

test.each(['en', 'ar'] as const)('true zero-slip run avoids broken wording and keeps confirm enabled in %s', async locale => {
  const process = jest.fn()
  global.fetch = jest.fn().mockResolvedValue(reply({ pendingLeaveCount: 2, pendingOvertimeCount: 3 }))
  mount(
    <PayrollPendingItems
      run={{ id: 'id', runNo: 'R-0', totalEmployees: 0, salarySlips: [] }}
      onConfirm={process}
      onClose={jest.fn()}
    />,
    locale,
  )
  const dialog = await screen.findByRole('dialog')
  expect(await screen.findByText(/: 3$/)).toBeVisible()
  expect(screen.getByText(/: 2$/)).toBeVisible()
  expect(dialogDescriptionText(dialog)).toBe(expectedConfirmMessage(locale, 'R-0', 0))
  expect(screen.getByRole('button', { name: locale === 'en' ? 'Process' : 'تنفيذ' })).toBeEnabled()
})

test.each([
  ['en', 0, makeDraftSlips(3), 3],
  ['ar', 0, makeDraftSlips(3), 3],
  ['en', 3, [{ status: 'draft' }, { status: 'draft' }, { status: 'submitted' }], 2],
  ['ar', 3, [{ status: 'draft' }, { status: 'draft' }, { status: 'submitted' }], 2],
] as const)('derives draft slip count from run.salarySlips in %s (totalEmployees=%i -> %i draft)', async (locale, totalEmployees, salarySlips, expectedDraft) => {
  global.fetch = jest.fn().mockResolvedValue(reply({ pendingLeaveCount: 0, pendingOvertimeCount: 0 }))
  mount(
    <PayrollPendingItems
      run={{ id: 'id', runNo: 'R-MIX', totalEmployees, salarySlips: [...salarySlips] }}
      onConfirm={jest.fn()}
      onClose={jest.fn()}
    />,
    locale,
  )
  const dialog = await screen.findByRole('dialog')
  await screen.findByText(locale === 'en' ? /Pending leave: 0/ : /إجازات معلّقة: 0/)
  expect(dialogDescriptionText(dialog)).toBe(expectedConfirmMessage(locale, 'R-MIX', expectedDraft))
})

test.each([
  ['en', 1],
  ['en', 2],
  ['en', 3],
  ['en', 11],
  ['en', 100],
  ['ar', 1],
  ['ar', 2],
  ['ar', 3],
  ['ar', 11],
  ['ar', 100],
] as const)('renders plural draft slip wording cleanly in %s for count %i', async (locale, count) => {
  global.fetch = jest.fn().mockResolvedValue(reply({ pendingLeaveCount: 0, pendingOvertimeCount: 0 }))
  mount(
    <PayrollPendingItems
      run={{ id: 'id', runNo: `R-${count}`, totalEmployees: count, salarySlips: makeDraftSlips(count) }}
      onConfirm={jest.fn()}
      onClose={jest.fn()}
    />,
    locale,
  )
  const dialog = await screen.findByRole('dialog')
  await screen.findByText(locale === 'en' ? /Pending leave: 0/ : /إجازات معلّقة: 0/)
  expect(dialogDescriptionText(dialog)).toBe(expectedConfirmMessage(locale, `R-${count}`, count))
})

test.each(['en', 'ar'] as const)('retries unavailable counts after 503 and recovers leave and overtime totals in %s', async locale => {
  const process = jest.fn()
  global.fetch = jest.fn()
    .mockResolvedValueOnce(reply({}, 503))
    .mockResolvedValueOnce(reply({ pendingLeaveCount: 2, pendingOvertimeCount: 3 }))
  mount(<PayrollPendingItems run={{ id: 'id', runNo: 'R', totalEmployees: 1 }} onConfirm={process} onClose={jest.fn()} />, locale)
  expect(await screen.findByText(locale === 'en' ? 'Pending counts unavailable. You can still proceed.' : 'تعذّر تحميل أعداد البنود المعلّقة. يمكنك المتابعة.')).toBeVisible()
  expect(screen.getByRole('button', { name: locale === 'en' ? 'Process' : 'تنفيذ' })).toBeEnabled()
  fireEvent.click(screen.getByRole('button', { name: locale === 'en' ? 'Retry counts' : 'إعادة تحميل الأعداد' }))
  expect(await screen.findByText(locale === 'en' ? 'Pending leave: 2' : 'إجازات معلّقة: 2')).toBeVisible()
  expect(screen.getByText(locale === 'en' ? 'Pending overtime: 3' : 'عمل إضافي معلّق: 3')).toBeVisible()
  expect(global.fetch).toHaveBeenCalledTimes(2)
  expect(global.fetch).toHaveBeenLastCalledWith('/api/payroll-runs/id/pending-items', expect.objectContaining({ cache: 'no-store' }))
  expect(process).not.toHaveBeenCalled()
})
