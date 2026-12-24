import { randomUUID } from 'node:crypto'
import { useState } from 'react'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { createAgent } from '@ui-sdk/react/agent'
import { assertTouchTargets, mount, reply } from '../../attendance/test-support'
import { PayrollPendingItems } from '../../leave/PayrollPendingItems'
import { SalonCreateRunDialog } from '../SalonCreateRunDialog'
import { SalonCreateSlipDialog } from '../SalonCreateSlipDialog'
import { SalonPayrollReviewPanel, type SalonReviewSlipItem } from '../SalonPayrollReviewPanel'

type Locale = 'en' | 'ar'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const replyCreated = (data: unknown) =>
  ({ ok: true, status: 201, json: async () => data }) as Response

const LOCALE_COPY = {
  en: {
    refresh: 'Refresh & Save Review',
    retryReview: 'Retry Review',
    reloadRun: 'Reload Run',
    reviewLost: 'The review response was lost. Retry the same request or reload the run.',
    updated: 'Updated',
    unchanged: 'Unchanged',
    oneUpdated: '1 salary slip updated',
    viewerOnly:
      'You can view the draft totals only. Confirming absences and saving a review requires payroll processing permission.',
    unconfirmedNote: 'Unconfirmed absences deduct zero automatically.',
    warningsNote: 'Review warnings are informational only and never deduct pay automatically.',
    exclusionExistingSlip:
      'Skipped because this employee already has a live salary slip for this period.',
    confirmLabel: (employee: string, date: string) => `Confirm absence for ${employee} on ${date}`,
    paidLeave: 'Paid leave',
    unpaidLeave: 'Unpaid leave',
    overtimeLabel: 'Approved minutes',
    flags: {
      pending: 'Pending leave or approval',
      conflict: 'Conflicting attendance evidence',
      worked_on_leave: 'Worked during approved leave',
      provisional: 'Provisional attendance',
      overtime_review: 'Overtime requires review',
      leave_paid_conflict: 'Paid and unpaid leave both claim this date',
      unresolved: 'Unresolved attendance visit',
    },
    reviewErrors: {
      PAYROLL_REVIEW_VERSION_MISMATCH:
        'The payroll run was reviewed by someone else. Refresh and try again.',
      CONFIRMATION_FACT_CHANGED: 'A confirmed attendance fact changed. Refresh and try again.',
      PAYROLL_ROSTER_CHANGED: 'The payroll roster changed. Refresh the run before trying again.',
      PAYROLL_RUN_NOT_DRAFT: 'Only draft payroll runs can be reviewed or processed.',
    },
    reviewNonRefreshErrors: {
      IDEMPOTENCY_CONFLICT: 'This request conflicts with an earlier request. Refresh and try again.',
      BASIC_INVALID: 'A salary structure value is invalid.',
      MONEY_OVERFLOW: 'A payroll amount exceeds the supported range.',
    },
    createRun: {
      month: 'Month',
      year: 'Year',
      branch: 'Branch',
      employmentTypes: 'Employment Types (Optional)',
      departments: 'Departments (Optional)',
      submit: 'Create Payroll Run',
      retry: 'Retry',
      optionsLoadFailed: 'Filter options could not be loaded.',
      retryOptions: 'Retry loading options',
      continueWithoutFilters: 'Continue without filters',
      lost: 'The response was lost. Retry the same request to confirm the payroll run was created.',
      noEligible: 'No eligible employees were found for this payroll run.',
      workingDaysRe: /working days/i,
      branchOption: 'Main Branch',
    },
    createSlip: {
      employee: 'Employee',
      month: 'Month',
      year: 'Year',
      submit: 'Create Salary Slip',
      retry: 'Retry',
      loadFailed: 'Employees could not be loaded.',
      retryEmployees: 'Retry loading employees',
      noEmployees: 'No active monthly employees are available.',
      forbidden: 'You do not have permission for this payroll action.',
      lost: 'The response was lost. Retry the same request to confirm the salary slip was created.',
      ineligible: 'This employee is not eligible for a salary slip in this period.',
      existingSlip: 'A live salary slip already exists for this employee and period.',
      workingDaysRe: /working days/i,
      paymentDaysRe: /payment days/i,
      commissionRe: /commission/i,
    },
    pendingItems: {
      guidance:
        'Only approved unpaid leave, confirmed absences, and approved overtime affect pay; pending items never deduct pay automatically.',
      staleGuidanceRe: /starting in 4\.12/i,
      unavailable: 'Pending counts unavailable. You can still proceed.',
      retry: 'Retry counts',
      confirm: 'Process',
      leave: (count: number) => `Pending leave: ${count}`,
      overtime: (count: number) => `Pending overtime: ${count}`,
    },
  },
  ar: {
    refresh: 'تحديث وحفظ المراجعة',
    retryReview: 'إعادة محاولة المراجعة',
    reloadRun: 'إعادة تحميل الدورة',
    reviewLost: 'فُقدت استجابة المراجعة. أعد المحاولة بالطلب نفسه أو أعد تحميل الدورة.',
    updated: 'محدّثة',
    unchanged: 'بدون تغيير',
    oneUpdated: 'تم تحديث قسيمة راتب واحدة',
    viewerOnly:
      'يمكنك عرض إجماليات المسودة فقط. تأكيد الغياب وحفظ المراجعة يتطلب صلاحية معالجة الرواتب.',
    unconfirmedNote: 'حالات الغياب غير المؤكّدة لا تخصم أي مبلغ تلقائياً.',
    warningsNote: 'تنبيهات المراجعة للعلم فقط ولا تخصم من الراتب تلقائياً.',
    exclusionExistingSlip: 'تم التخطي لأن هذا الموظف لديه قائمة راتب سارية لهذه الفترة.',
    confirmLabel: (employee: string, date: string) => `تأكيد غياب ${employee} بتاريخ ${date}`,
    paidLeave: 'إجازة مدفوعة',
    unpaidLeave: 'إجازة غير مدفوعة',
    overtimeLabel: 'الدقائق المعتمدة',
    flags: {
      pending: 'إجازة أو موافقة معلّقة',
      conflict: 'تعارض في أدلة الحضور',
      worked_on_leave: 'عمل خلال إجازة معتمدة',
      provisional: 'حضور مؤقت',
      overtime_review: 'العمل الإضافي يحتاج مراجعة',
      leave_paid_conflict: 'إجازة مدفوعة وغير مدفوعة تطالبان بالتاريخ نفسه',
      unresolved: 'زيارة حضور غير محلولة',
    },
    reviewErrors: {
      PAYROLL_REVIEW_VERSION_MISMATCH: 'راجع شخص آخر دورة الرواتب. حدّث ثم أعد المحاولة.',
      CONFIRMATION_FACT_CHANGED: 'تغيّرت حقيقة حضور مؤكّدة. حدّث ثم أعد المحاولة.',
      PAYROLL_ROSTER_CHANGED: 'تغيّرت قائمة موظفي الرواتب. حدّث الدورة قبل إعادة المحاولة.',
      PAYROLL_RUN_NOT_DRAFT: 'يمكن مراجعة أو تنفيذ دورات الرواتب المسودة فقط.',
    },
    reviewNonRefreshErrors: {
      IDEMPOTENCY_CONFLICT: 'يتعارض هذا الطلب مع طلب سابق. حدّث ثم أعد المحاولة.',
      BASIC_INVALID: 'إحدى قيم هيكل الراتب غير صالحة.',
      MONEY_OVERFLOW: 'يتجاوز أحد مبالغ الرواتب النطاق المدعوم.',
    },
    createRun: {
      month: 'الشهر',
      year: 'السنة',
      branch: 'الفرع',
      employmentTypes: 'أنواع التوظيف (اختياري)',
      departments: 'الأقسام (اختياري)',
      submit: 'إنشاء دورة الرواتب',
      retry: 'إعادة المحاولة',
      optionsLoadFailed: 'تعذّر تحميل خيارات التصفية.',
      retryOptions: 'إعادة محاولة تحميل الخيارات',
      continueWithoutFilters: 'المتابعة بدون تصفية',
      lost: 'فُقدت الاستجابة. أعد المحاولة بالطلب نفسه للتأكد من إنشاء دورة الرواتب.',
      noEligible: 'لم يُعثر على موظفين مؤهلين لدورة الرواتب هذه.',
      workingDaysRe: /أيام العمل/,
      branchOption: 'الفرع الرئيسي',
    },
    createSlip: {
      employee: 'الموظف',
      month: 'الشهر',
      year: 'السنة',
      submit: 'إنشاء قائمة الراتب',
      retry: 'إعادة المحاولة',
      loadFailed: 'تعذّر تحميل الموظفين.',
      retryEmployees: 'إعادة محاولة تحميل الموظفين',
      noEmployees: 'لا يوجد موظفون نشطون شهريون متاحون.',
      forbidden: 'ليست لديك صلاحية لهذا الإجراء في الرواتب.',
      lost: 'فُقدت الاستجابة. أعد المحاولة بالطلب نفسه للتأكد من إنشاء قائمة الراتب.',
      ineligible: 'هذا الموظف غير مؤهل لقائمة راتب في هذه الفترة.',
      existingSlip: 'توجد قائمة راتب سارية لهذا الموظف وهذه الفترة.',
      workingDaysRe: /أيام العمل/,
      paymentDaysRe: /أيام الدفع/,
      commissionRe: /عمولة|العمولة/,
    },
    pendingItems: {
      guidance:
        'تؤثر فقط الإجازة غير المدفوعة المعتمدة والغياب المؤكّد والعمل الإضافي المعتمد في الراتب؛ ولا تُخصم البنود المعلّقة تلقائياً.',
      staleGuidanceRe: /في 4\.12/,
      unavailable: 'تعذّر تحميل أعداد البنود المعلّقة. يمكنك المتابعة.',
      retry: 'إعادة تحميل الأعداد',
      confirm: 'تنفيذ',
      leave: (count: number) => `إجازات معلّقة: ${count}`,
      overtime: (count: number) => `عمل إضافي معلّق: ${count}`,
    },
  },
} as const

function readHeader(init: RequestInit | undefined, name: string): string | null {
  const headers = init?.headers
  if (!headers) return null
  if (headers instanceof Headers) return headers.get(name)
  if (Array.isArray(headers)) {
    const match = headers.find(([key]) => key.toLowerCase() === name.toLowerCase())
    return match ? match[1] : null
  }
  const record = headers as Record<string, string>
  const match = Object.keys(record).find((key) => key.toLowerCase() === name.toLowerCase())
  return match ? record[match] : null
}

function makeProcessorSlips(): SalonReviewSlipItem[] {
  return [
    {
      id: 'slip-1',
      slipNo: 'SS-2026-12-01',
      employeeName: 'Nadia',
      status: 'draft',
      baseSalary: '300.000',
      grossPay: '310.000',
      totalDeductions: '10.000',
      netPay: '300.000',
      advanceDeduction: '0.000',
      evidence: {
        version: 1,
        currency: 'KWD',
        calendarDays: 31,
        paymentDays: 30,
        baseSalary: '300.000',
        absenceReduction: '9.677',
        unpaidReduction: '0.000',
        overtimePay: '10.000',
        advanceDeduction: '0.000',
        netPay: '300.323',
        exclusions: ['EXISTING_LIVE_SLIP'],
        confirmableAbsenceIds: ['fact-abs-1', 'fact-abs-2'],
        confirmations: [{ factId: 'fact-abs-1', revision: 'rev-1' }],
        facts: [
          {
            id: 'fact-abs-1',
            revision: 'rev-1',
            branchId: 'branch-1',
            workingDate: '2026-12-03',
            zone: 'Asia/Kuwait',
            occurrenceId: 'occ-1',
            disposition: 'possible_absence',
            units: 1,
            leave: null,
            decisionId: null,
            approvedMinutes: null,
            overtimeStatus: null,
          },
          {
            id: 'fact-abs-2',
            revision: 'rev-2',
            branchId: 'branch-1',
            workingDate: '2026-12-04',
            zone: 'Asia/Kuwait',
            occurrenceId: 'occ-2',
            disposition: 'possible_absence',
            units: 1,
            leave: null,
            decisionId: null,
            approvedMinutes: null,
            overtimeStatus: null,
          },
          {
            id: 'fact-paid-leave',
            revision: 'rev-pl',
            branchId: 'branch-1',
            workingDate: '2026-12-06',
            zone: 'Asia/Kuwait',
            occurrenceId: null,
            disposition: 'covered',
            units: 1,
            leave: { dateId: 'ld-1', paid: true, state: 'approved' },
            decisionId: null,
            approvedMinutes: null,
            overtimeStatus: null,
          },
          {
            id: 'fact-unpaid-leave',
            revision: 'rev-ul',
            branchId: 'branch-1',
            workingDate: '2026-12-07',
            zone: 'Asia/Kuwait',
            occurrenceId: null,
            disposition: 'covered',
            units: 1,
            leave: { dateId: 'ld-2', paid: false, state: 'approved' },
            decisionId: null,
            approvedMinutes: null,
            overtimeStatus: null,
          },
          {
            id: 'fact-ot',
            revision: 'rev-ot',
            branchId: 'branch-1',
            workingDate: '2026-12-08',
            zone: 'Asia/Kuwait',
            occurrenceId: 'occ-ot',
            disposition: 'worked',
            units: 0,
            leave: null,
            decisionId: 'dec-ot',
            approvedMinutes: 45,
            overtimeStatus: 'approved',
          },
        ],
        reviewFlags: [
          { id: 'rf-1', workingDate: '2026-12-10', reason: 'pending' },
          { id: 'rf-2', workingDate: '2026-12-11', reason: 'conflict' },
          { id: 'rf-3', workingDate: '2026-12-12', reason: 'worked_on_leave' },
          { id: 'rf-4', workingDate: '2026-12-13', reason: 'provisional' },
          { id: 'rf-5', workingDate: '2026-12-14', reason: 'overtime_review' },
          { id: 'rf-6', workingDate: '2026-12-15', reason: 'leave_paid_conflict' },
        ],
        unresolvedFacts: [
          {
            id: 'uf-1',
            revision: 'rev-u1',
            branchId: 'branch-1',
            workingDate: '2026-12-16',
            zone: 'Asia/Kuwait',
            disposition: 'unresolved',
          },
        ],
      },
    },
    {
      id: 'slip-2',
      slipNo: 'SS-2026-12-02',
      employeeName: 'Salma',
      status: 'draft',
      baseSalary: '250.000',
      grossPay: '250.000',
      totalDeductions: '0.000',
      netPay: '250.000',
      advanceDeduction: '0.000',
      evidence: {
        version: 1,
        currency: 'KWD',
        calendarDays: 31,
        paymentDays: 31,
        baseSalary: '250.000',
        absenceReduction: '0.000',
        unpaidReduction: '0.000',
        overtimePay: '0.000',
        advanceDeduction: '0.000',
        netPay: '250.000',
        confirmableAbsenceIds: [],
        confirmations: [],
        facts: [],
      },
    },
  ]
}

function makeViewerSlips(): SalonReviewSlipItem[] {
  return [
    {
      id: 'slip-view-1',
      slipNo: 'SS-2026-12-09',
      employeeName: 'Huda',
      status: 'draft',
      grossPay: '280.000',
      totalDeductions: '0.000',
      netPay: '280.000',
      evidence: {
        version: 1,
        currency: 'KWD',
        calendarDays: 31,
        paymentDays: 31,
        baseSalary: '280.000',
        absenceReduction: '0.000',
        unpaidReduction: '0.000',
        overtimePay: '0.000',
        advanceDeduction: '0.000',
        netPay: '280.000',
      },
    },
  ]
}

function expectBdiLtr(text: string) {
  const bdi = screen.getByText(text).closest('bdi')
  expect(bdi).not.toBeNull()
  expect(bdi).toHaveAttribute('dir', 'ltr')
}

function lineOf(anchor: string, selector: string): HTMLElement {
  const line = screen.getByText(anchor).closest<HTMLElement>(selector)
  expect(line).not.toBeNull()
  return line as HTMLElement
}

let originalFetch: typeof global.fetch
let fetchMock: jest.Mock<ReturnType<typeof fetch>, Parameters<typeof fetch>>

beforeAll(() => {
  global.CSS = {
    ...(global.CSS || {}),
    supports: () => false,
  } as typeof CSS
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
  if (!globalThis.crypto) {
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      value: { randomUUID },
    })
  } else if (typeof globalThis.crypto.randomUUID !== 'function') {
    Object.defineProperty(globalThis.crypto, 'randomUUID', {
      configurable: true,
      value: randomUUID,
    })
  }
})

beforeEach(() => {
  originalFetch = global.fetch
  fetchMock = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
  global.fetch = fetchMock
})

afterEach(() => {
  global.fetch = originalFetch
  jest.clearAllMocks()
})

describe('SalonPayrollReviewPanel', () => {
  test.each(['en', 'ar'] as const)(
    'review panel renders dated evidence, ltr bdi, flags, exclusions, touch targets, and agent labels in %s',
    (locale: Locale) => {
      const copy = LOCALE_COPY[locale]
      mount(
        <SalonPayrollReviewPanel
          runId="run-1"
          runNo="PR-2026-12"
          status="draft"
          reviewVersion={3}
          currency="KWD"
          slips={makeProcessorSlips()}
          exclusionCodes={['EXISTING_LIVE_SLIP']}
          onReviewed={jest.fn()}
        />,
        locale,
      )

      expectBdiLtr('PR-2026-12')
      expectBdiLtr('v3')
      expectBdiLtr('SS-2026-12-01')
      expectBdiLtr('2026-12-03')
      expectBdiLtr('2026-12-04')
      expectBdiLtr('2026-12-06')
      expectBdiLtr('2026-12-07')
      expectBdiLtr('2026-12-08')
      expectBdiLtr('45')

      expect(lineOf('2026-12-06', 'p')).toHaveTextContent(`${copy.paidLeave} · 2026-12-06`)
      expect(lineOf('2026-12-07', 'p')).toHaveTextContent(`${copy.unpaidLeave} · 2026-12-07`)
      expect(lineOf('45', 'li')).toHaveTextContent(`2026-12-08 · ${copy.overtimeLabel} 45`)
      expect(screen.getByText(copy.exclusionExistingSlip)).toBeVisible()
      expect(screen.getAllByText(copy.unconfirmedNote)).toHaveLength(2)
      expect(screen.getByText(copy.warningsNote)).toBeVisible()

      const flagDates = {
        pending: '2026-12-10',
        conflict: '2026-12-11',
        worked_on_leave: '2026-12-12',
        provisional: '2026-12-13',
        overtime_review: '2026-12-14',
        leave_paid_conflict: '2026-12-15',
        unresolved: '2026-12-16',
      } as const
      for (const [key, date] of Object.entries(flagDates) as Array<
        [keyof typeof flagDates, string]
      >) {
        expect(screen.getByText(copy.flags[key])).toBeVisible()
        expectBdiLtr(date)
      }

      const seededChecked = screen.getByRole('checkbox', {
        name: copy.confirmLabel('Nadia', '2026-12-03'),
      })
      const seededUnchecked = screen.getByRole('checkbox', {
        name: copy.confirmLabel('Nadia', '2026-12-04'),
      })
      expect(seededChecked).toBeChecked()
      expect(seededUnchecked).not.toBeChecked()

      assertTouchTargets()

      const labels = createAgent().snapshot().map((control) => control.label)
      expect(labels).toContain(copy.refresh)
      expect(labels).toContain(copy.confirmLabel('Nadia', '2026-12-03'))
    },
  )

  test.each(['en', 'ar'] as const)(
    'review panel posts toggled confirmations, displays change badges and summary, and calls onReviewed in %s',
    async (locale: Locale) => {
      const copy = LOCALE_COPY[locale]
      const onReviewed = jest.fn<Promise<void>, []>(async () => {})
      fetchMock.mockResolvedValueOnce(
        reply({
          id: 'run-1',
          reviewVersion: 2,
          slipChanges: [
            { slipId: 'slip-1', changed: true },
            { slipId: 'slip-2', changed: false },
          ],
        }),
      )

      mount(
        <SalonPayrollReviewPanel
          runId="run-1"
          runNo="PR-2026-12"
          status="draft"
          reviewVersion={1}
          currency="KWD"
          slips={makeProcessorSlips()}
          onReviewed={onReviewed}
        />,
        locale,
      )

      const firstBox = screen.getByRole('checkbox', {
        name: copy.confirmLabel('Nadia', '2026-12-03'),
      })
      const secondBox = screen.getByRole('checkbox', {
        name: copy.confirmLabel('Nadia', '2026-12-04'),
      })
      await waitFor(() => expect(firstBox).toBeChecked())
      fireEvent.click(firstBox)
      fireEvent.click(secondBox)
      expect(firstBox).not.toBeChecked()
      expect(secondBox).toBeChecked()

      fireEvent.click(screen.getByRole('button', { name: copy.refresh }))

      await waitFor(() => expect(onReviewed).toHaveBeenCalledTimes(1))
      expect(fetchMock).toHaveBeenCalledTimes(1)
      const [url, init] = fetchMock.mock.calls[0]
      expect(url).toBe('/api/payroll-runs/run-1/review')
      expect(init?.method).toBe('POST')
      expect(init?.cache).toBe('no-store')
      expect(readHeader(init, 'Content-Type')).toBe('application/json')
      expect(readHeader(init, 'Idempotency-Key')).toMatch(UUID_RE)
      expect(JSON.parse(String(init?.body))).toEqual({
        reviewVersion: 1,
        confirmations: [{ slipId: 'slip-1', factId: 'fact-abs-2', revision: 'rev-2' }],
      })

      expect(screen.getByText(copy.updated)).toBeVisible()
      expect(screen.getByText(copy.unchanged)).toBeVisible()
      const status = screen.getByRole('status')
      expect(status).toHaveTextContent(copy.oneUpdated)
      expect(status).toHaveTextContent('v2')
    },
  )

  test.each(['en', 'ar'] as const)(
    'review panel sends empty confirmations cleanly when all absences are unchecked in %s',
    async (locale: Locale) => {
      const copy = LOCALE_COPY[locale]
      const onReviewed = jest.fn<Promise<void>, []>(async () => {})
      fetchMock.mockResolvedValueOnce(
        reply({
          id: 'run-1',
          reviewVersion: 2,
          slipChanges: [{ slipId: 'slip-1', changed: false }],
        }),
      )

      mount(
        <SalonPayrollReviewPanel
          runId="run-1"
          runNo="PR-2026-12"
          status="draft"
          reviewVersion={1}
          currency="KWD"
          slips={makeProcessorSlips()}
          onReviewed={onReviewed}
        />,
        locale,
      )

      const firstBox = screen.getByRole('checkbox', {
        name: copy.confirmLabel('Nadia', '2026-12-03'),
      })
      await waitFor(() => expect(firstBox).toBeChecked())
      fireEvent.click(firstBox)
      expect(firstBox).not.toBeChecked()

      fireEvent.click(screen.getByRole('button', { name: copy.refresh }))

      await waitFor(() => expect(onReviewed).toHaveBeenCalledTimes(1))
      const [, init] = fetchMock.mock.calls[0]
      expect(JSON.parse(String(init?.body))).toEqual({
        reviewVersion: 1,
        confirmations: [],
      })
    },
  )

  test.each(['en', 'ar'] as const)(
    'review panel hides checkboxes and review actions for viewer-only redacted evidence in %s',
    (locale: Locale) => {
      const copy = LOCALE_COPY[locale]
      mount(
        <SalonPayrollReviewPanel
          runId="run-view"
          runNo="PR-2026-12"
          status="draft"
          reviewVersion={1}
          currency="KWD"
          slips={makeViewerSlips()}
          onReviewed={jest.fn()}
        />,
        locale,
      )

      expect(screen.getByText(copy.viewerOnly)).toBeVisible()
      expect(screen.queryAllByRole('checkbox')).toHaveLength(0)
      expect(screen.queryByRole('button', { name: copy.refresh })).toBeNull()
      expect(screen.queryByRole('button', { name: copy.retryReview })).toBeNull()
      expect(screen.queryByRole('button', { name: copy.reloadRun })).toBeNull()
    },
  )

  test.each(['en', 'ar'] as const)(
    'review panel shows viewer-only notice alongside processor checkbox and review button for mixed slips in %s',
    (locale: Locale) => {
      const copy = LOCALE_COPY[locale]
      mount(
        <SalonPayrollReviewPanel
          runId="run-mixed"
          runNo="PR-2026-12"
          status="draft"
          reviewVersion={1}
          currency="KWD"
          slips={[makeProcessorSlips()[0], makeViewerSlips()[0]]}
          onReviewed={jest.fn()}
        />,
        locale,
      )

      expect(screen.getByText(copy.viewerOnly)).toBeVisible()
      expect(
        screen.getByRole('checkbox', { name: copy.confirmLabel('Nadia', '2026-12-03') }),
      ).toBeVisible()
      expect(screen.getByRole('button', { name: copy.refresh })).toBeEnabled()
    },
  )

  test.each(['en', 'ar'] as const)(
    'review panel filters out leave facts blocked by review flags, includes partial overtime, and excludes overtime with overtimeStatus null in %s',
    (locale: Locale) => {
      const copy = LOCALE_COPY[locale]
      const slips: SalonReviewSlipItem[] = [
        {
          id: 'slip-filter',
          slipNo: 'SS-2026-12-03',
          employeeName: 'Nadia',
          status: 'draft',
          grossPay: '300.000',
          totalDeductions: '0.000',
          netPay: '300.000',
          evidence: {
            version: 1,
            currency: 'KWD',
            calendarDays: 31,
            paymentDays: 31,
            facts: [
              {
                id: 'fact-paid-clean',
                revision: 'rev-pc',
                branchId: 'branch-1',
                workingDate: '2026-12-06',
                zone: 'Asia/Kuwait',
                occurrenceId: null,
                disposition: 'covered',
                units: 1,
                leave: { dateId: 'ld-clean', paid: true, state: 'approved' },
                decisionId: null,
                approvedMinutes: null,
                overtimeStatus: null,
              },
              {
                id: 'fact-paid-blocked',
                revision: 'rev-pb',
                branchId: 'branch-1',
                workingDate: '2026-12-12',
                zone: 'Asia/Kuwait',
                occurrenceId: null,
                disposition: 'covered',
                units: 1,
                leave: { dateId: 'ld-blocked-1', paid: true, state: 'approved' },
                decisionId: null,
                approvedMinutes: null,
                overtimeStatus: null,
              },
              {
                id: 'fact-unpaid-blocked',
                revision: 'rev-ub',
                branchId: 'branch-1',
                workingDate: '2026-12-15',
                zone: 'Asia/Kuwait',
                occurrenceId: null,
                disposition: 'covered',
                units: 1,
                leave: { dateId: 'ld-blocked-2', paid: false, state: 'approved' },
                decisionId: null,
                approvedMinutes: null,
                overtimeStatus: null,
              },
              {
                id: 'fact-ot-partial',
                revision: 'rev-otp',
                branchId: 'branch-1',
                workingDate: '2026-12-08',
                zone: 'Asia/Kuwait',
                occurrenceId: 'occ-otp',
                disposition: 'worked',
                units: 0,
                leave: null,
                decisionId: 'dec-otp',
                approvedMinutes: 45,
                overtimeStatus: 'partial',
              },
              {
                id: 'fact-ot-null',
                revision: 'rev-otn',
                branchId: 'branch-1',
                workingDate: '2026-12-18',
                zone: 'Asia/Kuwait',
                occurrenceId: 'occ-otn',
                disposition: 'worked',
                units: 0,
                leave: null,
                decisionId: 'dec-otn',
                approvedMinutes: 30,
                overtimeStatus: null,
              },
            ],
            reviewFlags: [
              { id: 'rf-wl', workingDate: '2026-12-12', reason: 'worked_on_leave' },
              { id: 'rf-lpc', workingDate: '2026-12-15', reason: 'leave_paid_conflict' },
            ],
            confirmableAbsenceIds: [],
            confirmations: [],
          },
        },
      ]

      mount(
        <SalonPayrollReviewPanel
          runId="run-filter"
          runNo="PR-2026-12"
          status="draft"
          reviewVersion={1}
          currency="KWD"
          slips={slips}
          onReviewed={jest.fn()}
        />,
        locale,
      )

      const paidLine = lineOf('2026-12-06', 'p')
      const leaveSection = paidLine.closest('section')
      expect(leaveSection).not.toBeNull()
      expect(paidLine).toHaveTextContent(`${copy.paidLeave} · 2026-12-06`)
      expect(within(leaveSection as HTMLElement).queryByText('2026-12-12')).toBeNull()
      expect(within(leaveSection as HTMLElement).queryByText('2026-12-15')).toBeNull()
      expect(
        within(leaveSection as HTMLElement).queryByText(new RegExp(copy.unpaidLeave, 'i')),
      ).toBeNull()

      expect(lineOf('45', 'li')).toHaveTextContent(`2026-12-08 · ${copy.overtimeLabel} 45`)
      expect(screen.queryByText('30')).toBeNull()
      expect(screen.queryByText('2026-12-18')).toBeNull()
    },
  )

  test.each(['en', 'ar'] as const)(
    'review panel preserves unsaved checkbox selection on cloned slips at the same reviewVersion and re-syncs when reviewVersion advances in %s',
    async (locale: Locale) => {
      const copy = LOCALE_COPY[locale]
      function SyncHarness() {
        const [state, setState] = useState<{
          reviewVersion: number
          slips: SalonReviewSlipItem[]
        }>(() => ({
          reviewVersion: 3,
          slips: makeProcessorSlips(),
        }))
        return (
          <>
            <SalonPayrollReviewPanel
              runId="run-sync"
              runNo="PR-2026-12"
              status="draft"
              reviewVersion={state.reviewVersion}
              currency="KWD"
              slips={state.slips}
              onReviewed={jest.fn()}
            />
            <button
              type="button"
              data-testid="sync-same-version"
              onClick={() =>
                setState({
                  reviewVersion: 3,
                  slips: JSON.parse(JSON.stringify(makeProcessorSlips())) as SalonReviewSlipItem[],
                })
              }
            >
              same
            </button>
            <button
              type="button"
              data-testid="sync-next-version"
              onClick={() =>
                setState({
                  reviewVersion: 4,
                  slips: JSON.parse(JSON.stringify(makeProcessorSlips())) as SalonReviewSlipItem[],
                })
              }
            >
              next
            </button>
          </>
        )
      }

      mount(<SyncHarness />, locale)

      const uncheckedBox = screen.getByRole('checkbox', {
        name: copy.confirmLabel('Nadia', '2026-12-04'),
      })
      await waitFor(() => expect(uncheckedBox).not.toBeChecked())
      fireEvent.click(uncheckedBox)
      expect(uncheckedBox).toBeChecked()

      fireEvent.click(screen.getByTestId('sync-same-version'))
      expect(
        screen.getByRole('checkbox', {
          name: copy.confirmLabel('Nadia', '2026-12-04'),
        }),
      ).toBeChecked()

      fireEvent.click(screen.getByTestId('sync-next-version'))
      await waitFor(() =>
        expect(
          screen.getByRole('checkbox', {
            name: copy.confirmLabel('Nadia', '2026-12-04'),
          }),
        ).not.toBeChecked(),
      )
    },
  )

  test.each(['en', 'ar'] as const)(
    'review panel excludes provisional-flagged overtime fact from approved overtime list while keeping it in warnings in %s',
    (locale: Locale) => {
      const copy = LOCALE_COPY[locale]
      const slips: SalonReviewSlipItem[] = [
        {
          id: 'slip-ot-prov',
          slipNo: 'SS-2026-12-05',
          employeeName: 'Nadia',
          status: 'draft',
          grossPay: '300.000',
          totalDeductions: '0.000',
          netPay: '300.000',
          evidence: {
            version: 1,
            currency: 'KWD',
            calendarDays: 31,
            paymentDays: 31,
            confirmableAbsenceIds: [],
            confirmations: [],
            facts: [
              {
                id: 'fact-ot-clean',
                revision: 'rev-ot-clean',
                branchId: 'branch-1',
                workingDate: '2026-12-08',
                zone: 'Asia/Kuwait',
                occurrenceId: 'occ-clean',
                disposition: 'worked',
                units: 0,
                leave: null,
                decisionId: 'dec-clean',
                approvedMinutes: 45,
                overtimeStatus: 'approved',
              },
              {
                id: 'fact-ot-prov',
                revision: 'rev-ot-prov',
                branchId: 'branch-1',
                workingDate: '2026-12-09',
                zone: 'Asia/Kuwait',
                occurrenceId: 'occ-prov',
                disposition: 'worked',
                units: 0,
                leave: null,
                decisionId: 'dec-prov',
                approvedMinutes: 60,
                overtimeStatus: 'approved',
              },
            ],
            reviewFlags: [
              { id: 'fact-ot-prov', workingDate: '2026-12-09', reason: 'provisional' },
            ],
          },
        },
      ]

      mount(
        <SalonPayrollReviewPanel
          runId="run-ot-prov"
          runNo="PR-2026-12"
          status="draft"
          reviewVersion={1}
          currency="KWD"
          slips={slips}
          onReviewed={jest.fn()}
        />,
        locale,
      )

      const overtimeList = lineOf('45', 'ul')
      expect(overtimeList).toHaveTextContent(`2026-12-08 · ${copy.overtimeLabel} 45`)
      expect(within(overtimeList).queryByText('2026-12-09')).toBeNull()
      expect(within(overtimeList).queryByText('60')).toBeNull()
      expect(screen.queryByText('60')).toBeNull()

      const warningItem = lineOf(copy.flags.provisional, 'li')
      expect(warningItem).toHaveTextContent(copy.flags.provisional)
      expect(warningItem).toHaveTextContent('2026-12-09')
      expectBdiLtr('2026-12-09')
    },
  )

  test.each(['en', 'ar'] as const)(
    'review panel groups two confirmable absence facts on the same workingDate into one checkbox and submits both in %s',
    async (locale: Locale) => {
      const copy = LOCALE_COPY[locale]
      const onReviewed = jest.fn<Promise<void>, []>(async () => {})
      fetchMock.mockResolvedValueOnce(
        reply({
          id: 'run-group',
          reviewVersion: 2,
          slipChanges: [{ slipId: 'slip-1', changed: true }],
        }),
      )

      const slips: SalonReviewSlipItem[] = [
        {
          id: 'slip-1',
          slipNo: 'SS-2026-12-04',
          employeeName: 'Nadia',
          status: 'draft',
          grossPay: '300.000',
          totalDeductions: '0.000',
          netPay: '300.000',
          evidence: {
            version: 1,
            currency: 'KWD',
            calendarDays: 31,
            paymentDays: 31,
            confirmableAbsenceIds: ['fact-same-1', 'fact-same-2'],
            confirmations: [],
            facts: [
              {
                id: 'fact-same-1',
                revision: 'rev-a',
                branchId: 'branch-1',
                workingDate: '2026-12-05',
                zone: 'Asia/Kuwait',
                occurrenceId: 'occ-a',
                disposition: 'possible_absence',
                units: 1,
                leave: null,
                decisionId: null,
                approvedMinutes: null,
                overtimeStatus: null,
              },
              {
                id: 'fact-same-2',
                revision: 'rev-b',
                branchId: 'branch-2',
                workingDate: '2026-12-05',
                zone: 'Asia/Kuwait',
                occurrenceId: 'occ-b',
                disposition: 'possible_absence',
                units: 1,
                leave: null,
                decisionId: null,
                approvedMinutes: null,
                overtimeStatus: null,
              },
            ],
          },
        },
      ]

      mount(
        <SalonPayrollReviewPanel
          runId="run-group"
          runNo="PR-2026-12"
          status="draft"
          reviewVersion={1}
          currency="KWD"
          slips={slips}
          onReviewed={onReviewed}
        />,
        locale,
      )

      const checkboxes = screen.getAllByRole('checkbox', {
        name: copy.confirmLabel('Nadia', '2026-12-05'),
      })
      expect(checkboxes).toHaveLength(1)
      expect(screen.getAllByRole('checkbox')).toHaveLength(1)

      fireEvent.click(checkboxes[0])
      expect(checkboxes[0]).toBeChecked()
      fireEvent.click(screen.getByRole('button', { name: copy.refresh }))

      await waitFor(() => expect(onReviewed).toHaveBeenCalledTimes(1))
      const [, init] = fetchMock.mock.calls[0]
      expect(JSON.parse(String(init?.body))).toEqual({
        reviewVersion: 1,
        confirmations: [
          { slipId: 'slip-1', factId: 'fact-same-1', revision: 'rev-a' },
          { slipId: 'slip-1', factId: 'fact-same-2', revision: 'rev-b' },
        ],
      })
    },
  )

  test.each([
    ['en', 'network'],
    ['en', '503'],
    ['ar', 'network'],
    ['ar', '503'],
  ] as const)(
    'review panel retains key and body on %s/%s error, disables editing, retries identically, and reloads cleanly',
    async (locale: Locale, failure: 'network' | '503') => {
      const copy = LOCALE_COPY[locale]
      const onReviewed = jest.fn<Promise<void>, []>(async () => {})
      if (failure === 'network') {
        fetchMock.mockRejectedValueOnce(new Error('offline'))
      } else {
        fetchMock.mockResolvedValueOnce(reply({ code: 'IN_PROGRESS' }, 503))
      }
      fetchMock.mockResolvedValueOnce(
        reply({
          id: 'run-1',
          reviewVersion: 2,
          slipChanges: [{ slipId: 'slip-1', changed: true }],
        }),
      )

      mount(
        <SalonPayrollReviewPanel
          runId="run-1"
          runNo="PR-2026-12"
          status="draft"
          reviewVersion={1}
          currency="KWD"
          slips={makeProcessorSlips()}
          onReviewed={onReviewed}
        />,
        locale,
      )

      fireEvent.click(screen.getByRole('button', { name: copy.refresh }))

      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(copy.reviewLost)
      expect(
        screen.getByRole('checkbox', { name: copy.confirmLabel('Nadia', '2026-12-03') }),
      ).toBeDisabled()
      expect(screen.getByRole('button', { name: copy.refresh })).toBeDisabled()

      const firstInit = fetchMock.mock.calls[0][1]
      const firstKey = readHeader(firstInit, 'Idempotency-Key')
      expect(firstKey).toMatch(UUID_RE)

      fireEvent.click(screen.getByRole('button', { name: copy.retryReview }))
      await waitFor(() => expect(onReviewed).toHaveBeenCalledTimes(1))
      expect(fetchMock).toHaveBeenCalledTimes(2)
      const secondInit = fetchMock.mock.calls[1][1]
      expect(readHeader(secondInit, 'Idempotency-Key')).toBe(firstKey)
      expect(secondInit?.body).toBe(firstInit?.body)

      // Trigger another lost response to verify Reload Run clears pending retry and invokes onReviewed.
      fetchMock.mockRejectedValueOnce(new Error('offline again'))
      fireEvent.click(screen.getByRole('button', { name: copy.refresh }))
      await screen.findByRole('button', { name: copy.reloadRun })
      fireEvent.click(screen.getByRole('button', { name: copy.reloadRun }))
      await waitFor(() => expect(onReviewed).toHaveBeenCalledTimes(2))
      expect(fetchMock).toHaveBeenCalledTimes(3)
      expect(screen.queryByRole('button', { name: copy.retryReview })).toBeNull()
      expect(screen.queryByRole('button', { name: copy.reloadRun })).toBeNull()
      expect(screen.getByRole('button', { name: copy.refresh })).toBeEnabled()
    },
  )

  test.each([
    ['en', 'PAYROLL_REVIEW_VERSION_MISMATCH'],
    ['en', 'CONFIRMATION_FACT_CHANGED'],
    ['en', 'PAYROLL_ROSTER_CHANGED'],
    ['en', 'PAYROLL_RUN_NOT_DRAFT'],
    ['ar', 'PAYROLL_REVIEW_VERSION_MISMATCH'],
    ['ar', 'CONFIRMATION_FACT_CHANGED'],
    ['ar', 'PAYROLL_ROSTER_CHANGED'],
    ['ar', 'PAYROLL_RUN_NOT_DRAFT'],
  ] as const)(
    'review panel shows localized alert and refreshes run on 409 %s/%s',
    async (locale: Locale, code: keyof typeof LOCALE_COPY.en.reviewErrors) => {
      const copy = LOCALE_COPY[locale]
      const onReviewed = jest.fn<Promise<void>, []>(async () => {})
      fetchMock.mockResolvedValueOnce(reply({ code }, 409))

      mount(
        <SalonPayrollReviewPanel
          runId="run-1"
          runNo="PR-2026-12"
          status="draft"
          reviewVersion={1}
          currency="KWD"
          slips={makeProcessorSlips()}
          onReviewed={onReviewed}
        />,
        locale,
      )

      fireEvent.click(screen.getByRole('button', { name: copy.refresh }))

      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(copy.reviewErrors[code])
      await waitFor(() => expect(onReviewed).toHaveBeenCalledTimes(1))
    },
  )

  test.each([
    ['en', 422, 'IDEMPOTENCY_CONFLICT'],
    ['en', 400, 'BASIC_INVALID'],
    ['en', 400, 'MONEY_OVERFLOW'],
    ['ar', 422, 'IDEMPOTENCY_CONFLICT'],
    ['ar', 400, 'BASIC_INVALID'],
    ['ar', 400, 'MONEY_OVERFLOW'],
  ] as const)(
    'review panel shows localized alert without calling onReviewed and re-enables submit on %s %i %s',
    async (
      locale: Locale,
      status: 422 | 400,
      code: keyof typeof LOCALE_COPY.en.reviewNonRefreshErrors,
    ) => {
      const copy = LOCALE_COPY[locale]
      const onReviewed = jest.fn<Promise<void>, []>(async () => {})
      fetchMock.mockResolvedValueOnce(reply({ code }, status))

      mount(
        <SalonPayrollReviewPanel
          runId="run-1"
          runNo="PR-2026-12"
          status="draft"
          reviewVersion={1}
          currency="KWD"
          slips={makeProcessorSlips()}
          onReviewed={onReviewed}
        />,
        locale,
      )

      fireEvent.click(screen.getByRole('button', { name: copy.refresh }))

      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(copy.reviewNonRefreshErrors[code])
      expect(onReviewed).not.toHaveBeenCalled()
      expect(screen.queryByRole('button', { name: copy.retryReview })).toBeNull()
      expect(screen.queryByRole('button', { name: copy.reloadRun })).toBeNull()
      expect(screen.getByRole('button', { name: copy.refresh })).toBeEnabled()
    },
  )
})

describe('SalonCreateRunDialog', () => {
  test.each(['en', 'ar'] as const)(
    'create run dialog skips fetching while closed in %s',
    (locale: Locale) => {
      mount(<SalonCreateRunDialog open={false} onClose={jest.fn()} onCreated={jest.fn()} />, locale)
      expect(fetchMock).not.toHaveBeenCalled()
    },
  )

  test.each(['en', 'ar'] as const)(
    'create run dialog omits working days, loads options no-store, posts strict body with filters, and forwards 201 receipt with exclusionCodes to onCreated in %s',
    async (locale: Locale) => {
      const copy = LOCALE_COPY[locale].createRun
      const onCreated = jest.fn<Promise<void>, [unknown]>(async () => {})
      const onClose = jest.fn()
      const receipt = {
        id: 'run-new',
        status: 'draft',
        reviewVersion: 1,
        totalEmployees: 2,
        exclusionCodes: ['EXISTING_LIVE_SLIP'],
      }

      fetchMock.mockImplementation(async (input, init) => {
        const url = String(input)
        if (init?.method === 'POST' && url === '/api/payroll-runs') {
          return replyCreated(receipt)
        }
        if (url === '/api/branches/options') {
          return reply([{ id: 'branch-1', name: 'Main Branch', nameAr: 'الفرع الرئيسي' }])
        }
        if (url === '/api/salary-slips/options') {
          return reply([
            { employmentType: 'full_time', department: 'Stylists' },
            { employmentType: 'part_time', department: 'Reception' },
          ])
        }
        return reply({}, 404)
      })

      mount(<SalonCreateRunDialog open onClose={onClose} onCreated={onCreated} />, locale)

      await screen.findByRole('option', { name: copy.branchOption })
      await screen.findByRole('group', { name: copy.employmentTypes })
      await screen.findByRole('group', { name: copy.departments })
      await waitFor(() => expect(screen.getByRole('button', { name: copy.submit })).toBeEnabled())
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/branches/options',
        expect.objectContaining({ cache: 'no-store' }),
      )
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/salary-slips/options',
        expect.objectContaining({ cache: 'no-store' }),
      )
      expect(screen.queryByLabelText(copy.workingDaysRe)).toBeNull()

      fireEvent.change(screen.getByLabelText(copy.month), { target: { value: '12' } })
      fireEvent.input(screen.getByLabelText(copy.year), { target: { value: '2026' } })
      fireEvent.change(screen.getByLabelText(copy.branch), { target: { value: 'branch-1' } })
      fireEvent.click(
        screen.getByRole('checkbox', {
          name: `${copy.employmentTypes}: full time (full_time)`,
        }),
      )
      fireEvent.click(
        screen.getByRole('checkbox', {
          name: `${copy.departments}: Stylists`,
        }),
      )

      assertTouchTargets()

      fireEvent.click(screen.getByRole('button', { name: copy.submit }))

      await waitFor(() => expect(onCreated).toHaveBeenCalledWith(receipt))
      expect(onClose).toHaveBeenCalledTimes(1)

      const postCall = fetchMock.mock.calls.find(
        ([input, init]) => String(input) === '/api/payroll-runs' && init?.method === 'POST',
      )
      expect(postCall).toBeDefined()
      const postInit = postCall?.[1]
      expect(postInit?.cache).toBe('no-store')
      expect(readHeader(postInit, 'Content-Type')).toBe('application/json')
      expect(readHeader(postInit, 'Idempotency-Key')).toMatch(UUID_RE)
      const parsed = JSON.parse(String(postInit?.body)) as Record<string, unknown>
      expect(parsed).toEqual({
        payrollMonth: 12,
        payrollYear: 2026,
        branchId: 'branch-1',
        employmentTypes: ['full_time'],
        departments: ['Stylists'],
      })
      expect(Object.hasOwn(parsed, 'totalWorkingDays')).toBe(false)
    },
  )

  test.each(['en', 'ar'] as const)(
    'create run dialog hides branch filter when branches endpoint returns 403 in %s',
    async (locale: Locale) => {
      const copy = LOCALE_COPY[locale].createRun
      fetchMock.mockImplementation(async (input) => {
        const url = String(input)
        if (url === '/api/branches/options') return reply({ code: 'FORBIDDEN' }, 403)
        if (url === '/api/salary-slips/options') {
          return reply([{ employmentType: 'full_time', department: 'Hair' }])
        }
        return reply({}, 404)
      })

      mount(<SalonCreateRunDialog open onClose={jest.fn()} onCreated={jest.fn()} />, locale)

      await screen.findByRole('checkbox', {
        name: `${copy.employmentTypes}: full time (full_time)`,
      })
      await waitFor(() => expect(screen.getByRole('button', { name: copy.submit })).toBeEnabled())
      expect(screen.queryByLabelText(copy.branch)).toBeNull()
    },
  )

  test.each(['en', 'ar'] as const)(
    'create run dialog shows optionsLoadFailed on profiles 500, keeps submit disabled, and recovers via retryOptions in %s',
    async (locale: Locale) => {
      const copy = LOCALE_COPY[locale].createRun
      let profileCalls = 0
      fetchMock.mockImplementation(async (input) => {
        const url = String(input)
        if (url === '/api/branches/options') return reply([])
        if (url === '/api/salary-slips/options') {
          profileCalls += 1
          if (profileCalls === 1) return reply({ code: 'INTERNAL' }, 500)
          return reply([{ employmentType: 'full_time', department: 'Stylists' }])
        }
        return reply({}, 404)
      })

      mount(<SalonCreateRunDialog open onClose={jest.fn()} onCreated={jest.fn()} />, locale)

      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(copy.optionsLoadFailed)
      expect(screen.getByRole('button', { name: copy.submit })).toBeDisabled()

      fireEvent.click(screen.getByRole('button', { name: copy.retryOptions }))

      await screen.findByRole('checkbox', {
        name: `${copy.employmentTypes}: full time (full_time)`,
      })
      await waitFor(() => expect(screen.getByRole('button', { name: copy.submit })).toBeEnabled())
      expect(screen.queryByRole('alert')).toBeNull()
    },
  )

  test.each(['en', 'ar'] as const)(
    'create run dialog allows continuing without filters after profiles 500 and posts unfiltered run in %s',
    async (locale: Locale) => {
      const copy = LOCALE_COPY[locale].createRun
      const onCreated = jest.fn<Promise<void>, [unknown]>(async () => {})
      const receipt = {
        id: 'run-unfiltered',
        status: 'draft',
        reviewVersion: 1,
        totalEmployees: 1,
        exclusionCodes: [],
      }

      fetchMock.mockImplementation(async (input, init) => {
        const url = String(input)
        if (init?.method === 'POST' && url === '/api/payroll-runs') {
          return replyCreated(receipt)
        }
        if (url === '/api/branches/options') return reply([])
        if (url === '/api/salary-slips/options') return reply({ code: 'INTERNAL' }, 500)
        return reply({}, 404)
      })

      mount(<SalonCreateRunDialog open onClose={jest.fn()} onCreated={onCreated} />, locale)

      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(copy.optionsLoadFailed)
      expect(screen.getByRole('button', { name: copy.submit })).toBeDisabled()

      fireEvent.click(screen.getByRole('button', { name: copy.continueWithoutFilters }))
      await waitFor(() => expect(screen.getByRole('button', { name: copy.submit })).toBeEnabled())

      fireEvent.change(screen.getByLabelText(copy.month), { target: { value: '12' } })
      fireEvent.input(screen.getByLabelText(copy.year), { target: { value: '2026' } })
      fireEvent.click(screen.getByRole('button', { name: copy.submit }))

      await waitFor(() => expect(onCreated).toHaveBeenCalledWith(receipt))
      const postCall = fetchMock.mock.calls.find(
        ([input, init]) => String(input) === '/api/payroll-runs' && init?.method === 'POST',
      )
      expect(postCall).toBeDefined()
      expect(JSON.parse(String(postCall?.[1]?.body))).toEqual({
        payrollMonth: 12,
        payrollYear: 2026,
      })
    },
  )

  test.each(['en', 'ar'] as const)(
    'create run dialog clears selected department when closed and reopened with options 500 before continuing without filters in %s',
    async (locale: Locale) => {
      const copy = LOCALE_COPY[locale].createRun
      const onCreated = jest.fn<Promise<void>, [unknown]>(async () => {})
      const receipt = {
        id: 'run-clean-reopen',
        status: 'draft',
        reviewVersion: 1,
        totalEmployees: 1,
        exclusionCodes: [],
      }
      let failProfiles = false

      fetchMock.mockImplementation(async (input, init) => {
        const url = String(input)
        if (init?.method === 'POST' && url === '/api/payroll-runs') {
          return replyCreated(receipt)
        }
        if (url === '/api/branches/options') return reply([])
        if (url === '/api/salary-slips/options') {
          if (failProfiles) return reply({ code: 'INTERNAL' }, 500)
          return reply([{ employmentType: 'full_time', department: 'Stylists' }])
        }
        return reply({}, 404)
      })

      function ReopenHarness() {
        const [isOpen, setIsOpen] = useState(true)
        return (
          <>
            <SalonCreateRunDialog
              open={isOpen}
              onClose={() => setIsOpen(false)}
              onCreated={onCreated}
            />
            <button type="button" data-testid="close-dialog" onClick={() => setIsOpen(false)}>
              close
            </button>
            <button type="button" data-testid="open-dialog" onClick={() => setIsOpen(true)}>
              open
            </button>
          </>
        )
      }

      mount(<ReopenHarness />, locale)

      const deptCheckbox = await screen.findByRole('checkbox', {
        name: `${copy.departments}: Stylists`,
      })
      await waitFor(() => expect(screen.getByRole('button', { name: copy.submit })).toBeEnabled())
      fireEvent.click(deptCheckbox)
      expect(deptCheckbox).toBeChecked()

      fireEvent.click(screen.getByTestId('close-dialog'))
      failProfiles = true
      fireEvent.click(screen.getByTestId('open-dialog'))

      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(copy.optionsLoadFailed)
      expect(screen.getByRole('button', { name: copy.submit })).toBeDisabled()

      fireEvent.click(screen.getByRole('button', { name: copy.continueWithoutFilters }))
      await waitFor(() => expect(screen.getByRole('button', { name: copy.submit })).toBeEnabled())

      fireEvent.change(screen.getByLabelText(copy.month), { target: { value: '12' } })
      fireEvent.input(screen.getByLabelText(copy.year), { target: { value: '2026' } })
      fireEvent.click(screen.getByRole('button', { name: copy.submit }))

      await waitFor(() => expect(onCreated).toHaveBeenCalledWith(receipt))
      const postCall = fetchMock.mock.calls.find(
        ([input, init]) => String(input) === '/api/payroll-runs' && init?.method === 'POST',
      )
      expect(postCall).toBeDefined()
      const body = JSON.parse(String(postCall?.[1]?.body)) as Record<string, unknown>
      expect(body).toEqual({
        payrollMonth: 12,
        payrollYear: 2026,
      })
      expect(Object.hasOwn(body, 'departments')).toBe(false)
      expect(Object.hasOwn(body, 'branchId')).toBe(false)
    },
  )

  test.each([
    ['en', 'network'],
    ['en', '503'],
    ['ar', 'network'],
    ['ar', '503'],
  ] as const)(
    'create run dialog retries with exact same key and body after %s/%s failure',
    async (locale: Locale, failure: 'network' | '503') => {
      const copy = LOCALE_COPY[locale].createRun
      const onCreated = jest.fn<Promise<void>, [unknown]>(async () => {})
      const onClose = jest.fn()
      const receipt = {
        id: 'run-retry',
        status: 'draft',
        reviewVersion: 1,
        totalEmployees: 1,
        exclusionCodes: [],
      }
      let postAttempts = 0

      fetchMock.mockImplementation(async (input, init) => {
        const url = String(input)
        if (init?.method === 'POST' && url === '/api/payroll-runs') {
          postAttempts += 1
          if (postAttempts === 1) {
            if (failure === 'network') throw new Error('network down')
            return reply({ code: 'IN_PROGRESS' }, 503)
          }
          return replyCreated(receipt)
        }
        if (url === '/api/branches/options') return reply([])
        if (url === '/api/salary-slips/options') return reply([])
        return reply({}, 404)
      })

      mount(<SalonCreateRunDialog open onClose={onClose} onCreated={onCreated} />, locale)
      await waitFor(() => expect(screen.getByRole('button', { name: copy.submit })).toBeEnabled())

      fireEvent.change(screen.getByLabelText(copy.month), { target: { value: '12' } })
      fireEvent.input(screen.getByLabelText(copy.year), { target: { value: '2026' } })
      fireEvent.click(screen.getByRole('button', { name: copy.submit }))

      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(copy.lost)

      const postCallsBefore = fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')
      expect(postCallsBefore).toHaveLength(1)
      const firstInit = postCallsBefore[0][1]
      const firstKey = readHeader(firstInit, 'Idempotency-Key')
      expect(firstKey).toMatch(UUID_RE)
      expect(JSON.parse(String(firstInit?.body))).toEqual({ payrollMonth: 12, payrollYear: 2026 })

      fireEvent.click(screen.getByRole('button', { name: copy.retry }))
      await waitFor(() => expect(onCreated).toHaveBeenCalledWith(receipt))
      expect(onClose).toHaveBeenCalledTimes(1)

      const postCallsAfter = fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')
      expect(postCallsAfter).toHaveLength(2)
      expect(readHeader(postCallsAfter[1][1], 'Idempotency-Key')).toBe(firstKey)
      expect(postCallsAfter[1][1]?.body).toBe(firstInit?.body)
    },
  )

  test.each(['en', 'ar'] as const)(
    'create run dialog displays localized alert on 409 NO_ELIGIBLE_EMPLOYEES without closing in %s',
    async (locale: Locale) => {
      const copy = LOCALE_COPY[locale].createRun
      const onClose = jest.fn()
      fetchMock.mockImplementation(async (input, init) => {
        const url = String(input)
        if (init?.method === 'POST' && url === '/api/payroll-runs') {
          return reply({ code: 'NO_ELIGIBLE_EMPLOYEES' }, 409)
        }
        return reply([])
      })

      mount(<SalonCreateRunDialog open onClose={onClose} onCreated={jest.fn()} />, locale)
      await waitFor(() => expect(screen.getByRole('button', { name: copy.submit })).toBeEnabled())

      fireEvent.change(screen.getByLabelText(copy.month), { target: { value: '12' } })
      fireEvent.input(screen.getByLabelText(copy.year), { target: { value: '2026' } })
      fireEvent.click(screen.getByRole('button', { name: copy.submit }))

      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(copy.noEligible)
      expect(onClose).not.toHaveBeenCalled()
    },
  )
})

describe('SalonCreateSlipDialog', () => {
  const sampleProfiles = [
    { id: 'emp-active', fullName: 'Nadia Ali', employmentStatus: 'active', salaryFrequency: 'monthly' },
    { id: 'emp-susp', fullName: 'Suspended User', employmentStatus: 'suspended', salaryFrequency: 'monthly' },
    { id: 'emp-inact', fullName: 'Inactive User', employmentStatus: 'inactive', salaryFrequency: 'monthly' },
    { id: 'emp-week', fullName: 'Weekly User', employmentStatus: 'active', salaryFrequency: 'weekly' },
    { id: 'emp-daily', fullName: 'Daily User', employmentStatus: 'active', salaryFrequency: 'daily' },
  ]

  test.each(['en', 'ar'] as const)(
    'create slip dialog filters active monthly employees, omits legacy fields, posts strict body, and passes touch targets in %s',
    async (locale: Locale) => {
      const copy = LOCALE_COPY[locale].createSlip
      const onCreated = jest.fn<Promise<void>, [unknown]>(async () => {})
      const onClose = jest.fn()
      const receipt = { id: 'slip-new', payrollRunId: 'run-new', status: 'draft', reviewVersion: 1 }

      fetchMock.mockImplementation(async (input, init) => {
        if (init?.method === 'POST' && String(input) === '/api/salary-slips') {
          return replyCreated(receipt)
        }
        return reply(sampleProfiles)
      })

      mount(<SalonCreateSlipDialog open onClose={onClose} onCreated={onCreated} />, locale)

      await screen.findByRole('option', { name: 'Nadia Ali' })
      await waitFor(() => expect(screen.getByRole('button', { name: copy.submit })).toBeEnabled())
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/salary-slips/options',
        expect.objectContaining({ cache: 'no-store' }),
      )
      expect(screen.queryByRole('option', { name: 'Suspended User' })).toBeNull()
      expect(screen.queryByRole('option', { name: 'Inactive User' })).toBeNull()
      expect(screen.queryByRole('option', { name: 'Weekly User' })).toBeNull()
      expect(screen.queryByRole('option', { name: 'Daily User' })).toBeNull()

      expect(screen.queryByLabelText(copy.workingDaysRe)).toBeNull()
      expect(screen.queryByLabelText(copy.paymentDaysRe)).toBeNull()
      expect(screen.queryByLabelText(copy.commissionRe)).toBeNull()

      fireEvent.change(screen.getByLabelText(copy.employee), { target: { value: 'emp-active' } })
      fireEvent.change(screen.getByLabelText(copy.month), { target: { value: '12' } })
      fireEvent.input(screen.getByLabelText(copy.year), { target: { value: '2026' } })

      assertTouchTargets()

      fireEvent.click(screen.getByRole('button', { name: copy.submit }))
      await waitFor(() => expect(onCreated).toHaveBeenCalledWith(receipt))
      expect(onClose).toHaveBeenCalledTimes(1)

      const postCall = fetchMock.mock.calls.find(
        ([input, init]) => String(input) === '/api/salary-slips' && init?.method === 'POST',
      )
      expect(postCall).toBeDefined()
      const postInit = postCall?.[1]
      expect(postInit?.cache).toBe('no-store')
      expect(readHeader(postInit, 'Content-Type')).toBe('application/json')
      expect(readHeader(postInit, 'Idempotency-Key')).toMatch(UUID_RE)
      const parsed = JSON.parse(String(postInit?.body)) as Record<string, unknown>
      expect(parsed).toEqual({
        employeeProfileId: 'emp-active',
        payrollMonth: 12,
        payrollYear: 2026,
      })
      expect(Object.hasOwn(parsed, 'totalWorkingDays')).toBe(false)
      expect(Object.hasOwn(parsed, 'paymentDays')).toBe(false)
      expect(Object.hasOwn(parsed, 'commissionAmount')).toBe(false)
    },
  )

  test.each([
    ['en', 'network'],
    ['en', '503'],
    ['ar', 'network'],
    ['ar', '503'],
  ] as const)(
    'create slip dialog retries with exact same key and body after %s/%s failure',
    async (locale: Locale, failure: 'network' | '503') => {
      const copy = LOCALE_COPY[locale].createSlip
      const onCreated = jest.fn<Promise<void>, [unknown]>(async () => {})
      const receipt = { id: 'slip-r', payrollRunId: 'run-r', status: 'draft', reviewVersion: 1 }
      let postAttempts = 0

      fetchMock.mockImplementation(async (input, init) => {
        if (init?.method === 'POST' && String(input) === '/api/salary-slips') {
          postAttempts += 1
          if (postAttempts === 1) {
            if (failure === 'network') throw new Error('lost')
            return reply({ code: 'IN_PROGRESS' }, 503)
          }
          return replyCreated(receipt)
        }
        return reply(sampleProfiles)
      })

      mount(<SalonCreateSlipDialog open onClose={jest.fn()} onCreated={onCreated} />, locale)
      await screen.findByRole('option', { name: 'Nadia Ali' })
      await waitFor(() => expect(screen.getByRole('button', { name: copy.submit })).toBeEnabled())

      fireEvent.change(screen.getByLabelText(copy.employee), { target: { value: 'emp-active' } })
      fireEvent.change(screen.getByLabelText(copy.month), { target: { value: '12' } })
      fireEvent.input(screen.getByLabelText(copy.year), { target: { value: '2026' } })
      fireEvent.click(screen.getByRole('button', { name: copy.submit }))

      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(copy.lost)

      const firstPost = fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')[0][1]
      const firstKey = readHeader(firstPost, 'Idempotency-Key')
      expect(firstKey).toMatch(UUID_RE)

      fireEvent.click(screen.getByRole('button', { name: copy.retry }))
      await waitFor(() => expect(onCreated).toHaveBeenCalledWith(receipt))

      const posts = fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')
      expect(posts).toHaveLength(2)
      expect(readHeader(posts[1][1], 'Idempotency-Key')).toBe(firstKey)
      expect(posts[1][1]?.body).toBe(firstPost?.body)
    },
  )

  test.each([
    ['en', 400, 'EMPLOYEE_INELIGIBLE'],
    ['en', 409, 'EXISTING_LIVE_SLIP'],
    ['ar', 400, 'EMPLOYEE_INELIGIBLE'],
    ['ar', 409, 'EXISTING_LIVE_SLIP'],
  ] as const)(
    'create slip dialog shows localized alert for %s %i %s',
    async (
      locale: Locale,
      status: 400 | 409,
      code: 'EMPLOYEE_INELIGIBLE' | 'EXISTING_LIVE_SLIP',
    ) => {
      const copy = LOCALE_COPY[locale].createSlip
      const onClose = jest.fn()
      fetchMock.mockImplementation(async (input, init) => {
        if (init?.method === 'POST' && String(input) === '/api/salary-slips') {
          return reply({ code }, status)
        }
        return reply(sampleProfiles)
      })

      mount(<SalonCreateSlipDialog open onClose={onClose} onCreated={jest.fn()} />, locale)
      await screen.findByRole('option', { name: 'Nadia Ali' })
      await waitFor(() => expect(screen.getByRole('button', { name: copy.submit })).toBeEnabled())

      fireEvent.change(screen.getByLabelText(copy.employee), { target: { value: 'emp-active' } })
      fireEvent.change(screen.getByLabelText(copy.month), { target: { value: '12' } })
      fireEvent.input(screen.getByLabelText(copy.year), { target: { value: '2026' } })
      fireEvent.click(screen.getByRole('button', { name: copy.submit }))

      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(
        code === 'EMPLOYEE_INELIGIBLE' ? copy.ineligible : copy.existingSlip,
      )
      expect(onClose).not.toHaveBeenCalled()
    },
  )

  test.each(['en', 'ar'] as const)(
    'create slip dialog shows loadFailed on employees 500 without noEmployees, disables submit, and recovers via retryEmployees in %s',
    async (locale: Locale) => {
      const copy = LOCALE_COPY[locale].createSlip
      let profileCalls = 0
      fetchMock.mockImplementation(async (input) => {
        if (String(input) === '/api/salary-slips/options') {
          profileCalls += 1
          if (profileCalls === 1) return reply({ code: 'INTERNAL' }, 500)
          return reply(sampleProfiles)
        }
        return reply({}, 404)
      })

      mount(<SalonCreateSlipDialog open onClose={jest.fn()} onCreated={jest.fn()} />, locale)

      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(copy.loadFailed)
      expect(screen.queryByText(copy.noEmployees)).toBeNull()
      expect(screen.getByRole('button', { name: copy.submit })).toBeDisabled()

      fireEvent.click(screen.getByRole('button', { name: copy.retryEmployees }))

      await screen.findByRole('option', { name: 'Nadia Ali' })
      await waitFor(() => expect(screen.getByRole('button', { name: copy.submit })).toBeEnabled())
      expect(screen.queryByRole('alert')).toBeNull()
    },
  )

  test.each(['en', 'ar'] as const)(
    'create slip dialog shows FORBIDDEN alert on employees 403 without noEmployees and disables submit in %s',
    async (locale: Locale) => {
      const copy = LOCALE_COPY[locale].createSlip
      fetchMock.mockImplementation(async (input) => {
        if (String(input) === '/api/salary-slips/options') {
          return reply({ code: 'FORBIDDEN' }, 403)
        }
        return reply({}, 404)
      })

      mount(<SalonCreateSlipDialog open onClose={jest.fn()} onCreated={jest.fn()} />, locale)

      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(copy.forbidden)
      expect(screen.queryByText(copy.noEmployees)).toBeNull()
      expect(screen.getByRole('button', { name: copy.submit })).toBeDisabled()
    },
  )
})

describe('PayrollPendingItems', () => {
  test.each(['en', 'ar'] as const)(
    'pending items shows updated guidance without 4.12 wording, retries after 503, and passes touch targets in %s',
    async (locale: Locale) => {
      const copy = LOCALE_COPY[locale].pendingItems
      fetchMock
        .mockResolvedValueOnce(reply({}, 503))
        .mockResolvedValueOnce(reply({ pendingLeaveCount: 2, pendingOvertimeCount: 3 }))

      mount(
        <PayrollPendingItems
          run={{ id: 'run-p', runNo: 'PR-2026-12', totalEmployees: 1 }}
          onConfirm={jest.fn(async () => {})}
          onClose={jest.fn()}
        />,
        locale,
      )

      expect(await screen.findByText(copy.unavailable)).toBeVisible()
      expect(screen.getByText(copy.guidance)).toBeVisible()
      expect(document.body.textContent).not.toMatch(copy.staleGuidanceRe)
      expect(screen.getByRole('button', { name: copy.confirm })).toBeEnabled()
      assertTouchTargets()

      fireEvent.click(screen.getByRole('button', { name: copy.retry }))

      expect(await screen.findByText(copy.leave(2))).toBeVisible()
      expect(screen.getByText(copy.overtime(3))).toBeVisible()
      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(fetchMock).toHaveBeenLastCalledWith(
        '/api/payroll-runs/run-p/pending-items',
        expect.objectContaining({ cache: 'no-store' }),
      )
    },
  )
})
