import { randomUUID } from 'node:crypto'
import { Suspense, useState } from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { CompanyContextProvider } from '@/components/providers/CompanyContextProvider'
import { assertTouchTargets } from '@/components/attendance/test-support'
import type { MySalarySlipDetail } from '@/lib/payroll/payslip'
import MySalarySlipDetailPage from '@/app/c/[slug]/my/salary-slips/[id]/page'
import SalarySlipDetailPage from '@/app/c/[slug]/hr/salary-slips/[id]/page'
import enStaff from '../../../../messages/en/staff.json'
import arStaff from '../../../../messages/ar/staff.json'
import enUi from '../../../../messages/en/ui.json'
import arUi from '../../../../messages/ar/ui.json'

type Locale = 'en' | 'ar'
type SessionRole = 'owner' | 'manager' | 'cashier' | 'hr_manager'

let mockRole: SessionRole = 'cashier'
let mockViewPayroll: boolean | null = null

jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: {
      user: {
        id: 'user-1',
        tenantId: 'tenant-1',
        role: mockRole,
        businessType: 'salon',
        isOwner: mockRole === 'owner',
      },
    },
    status: 'authenticated',
  }),
}))

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string
    children: React.ReactNode
    [key: string]: unknown
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

jest.mock('@/hooks', () => ({
  useRealtimeDocument: (_resourceType: string, resourceId: string | null, fetchFn: () => void) => {
    const { useEffect, useRef } = jest.requireActual<typeof import('react')>('react')
    const fnRef = useRef(fetchFn)
    useEffect(() => {
      fnRef.current = fetchFn
    })
    useEffect(() => {
      if (resourceId) {
        fnRef.current()
      }
    }, [resourceId])
    return { isRealtime: false, otherUsers: [] }
  },
}))

jest.mock('@/hooks/useCurrency', () => ({
  useCurrency: () => ({ currency: 'KWD' }),
}))

jest.mock('@/hooks/usePermission', () => ({
  useResolvedPermission: (permission: string) => {
    if (permission === 'viewPayroll' && mockViewPayroll !== null) return mockViewPayroll
    if (mockRole === 'owner') return true
    if (permission === 'processPayroll') return mockRole === 'hr_manager'
    if (permission === 'viewPayroll') return mockRole === 'manager' || mockRole === 'hr_manager'
    return false
  },
}))

jest.mock('@/hooks/useMyScope', () => ({
  useMyScope: () => ({ scope: { mode: 'company' }, loading: false }),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: {
    error: jest.fn(),
    success: jest.fn(),
    info: jest.fn(),
    warning: jest.fn(),
  },
}))

jest.mock('@/components/ui/document-comments', () => ({
  DocumentCommentsAndActivity: () => null,
}))

jest.mock('@/components/modals', () => ({
  CancellationReasonModal: () => null,
}))

const SLIP_ID = 'slip-quickstart-1'
const LONG_EN_NAME =
  'Amina Al-Shammari Senior Executive Master Hair Stylist And Salon Creative Director International Branch'
const LONG_AR_NAME =
  'أمينة الشمري كبيرة مصففات الشعر التنفيذية والمديرة الإبداعية للصالون الدولي في فرع الكويت الرئيسي'
const LONG_COMPANY_AR =
  'شركة صالون النور والجمال للتجميل والعناية المتكاملة بالسيدات ذ.م.م فرع السالمية الرئيسي'

function getStaffMessages(locale: Locale) {
  return locale === 'ar' ? arStaff : enStaff
}

function getExpectedPdfCopy(locale: Locale) {
  return getStaffMessages(locale).payslipPdf
}

async function renderWithIntl(node: React.ReactNode, locale: Locale, role: SessionRole) {
  mockRole = role
  let rendered!: ReturnType<typeof render>
  await act(async () => {
    rendered = render(
      <NextIntlClientProvider
        locale={locale}
        messages={{
          staff: getStaffMessages(locale),
          ui: locale === 'ar' ? arUi : enUi,
        }}
        timeZone="UTC"
      >
        <CompanyContextProvider
          value={{
            userId: 'user-1',
            tenantId: 'tenant-1',
            tenantSlug: 'salon-a',
            tenantName: 'Al Noor Salon',
            businessType: 'salon',
            role,
            isOwner: role === 'owner',
            currency: 'KWD',
            dateFormat: 'YYYY-MM-DD',
            timeFormat: '24h',
            locale,
          }}
        >
          <div dir={locale === 'ar' ? 'rtl' : 'ltr'}>
            <Suspense fallback={null}>{node}</Suspense>
          </div>
        </CompanyContextProvider>
      </NextIntlClientProvider>,
    )
  })
  return rendered
}

function makeMyQuickstartSlip(locale: Locale): MySalarySlipDetail {
  return {
    id: SLIP_ID,
    slipNo: 'SAL-2026-11-001',
    companyName: locale === 'ar' ? LONG_COMPANY_AR : 'Al Noor Beauty Salon LLC',
    employeeName: locale === 'ar' ? LONG_AR_NAME : LONG_EN_NAME,
    payrollMonth: 11,
    payrollYear: 2026,
    startDate: '2026-11-01',
    endDate: '2026-11-30',
    currency: 'KWD',
    totalWorkingDays: '30.0',
    paymentDays: '28.0',
    baseSalary: '300.000',
    grossPay: '306.250',
    totalDeductions: '21.000',
    totalEmployerContributions: '3.000',
    netPay: '285.250',
    commissionAmount: '25.000',
    advanceDeduction: '15.000',
    advanceRemainingBalance: '25.000',
    adjustments: {
      absenceReduction: '10.000',
      unpaidReduction: '10.000',
      overtimePay: '1.250',
    },
    status: 'submitted' as const,
    paidAt: null,
    components: [
      {
        componentName: 'Basic Salary',
        componentType: 'earning',
        abbreviation: 'BASIC',
        amount: '300.000',
        isStatutory: false,
        doNotIncludeInTotal: false,
        isPayableByEmployer: false,
        sortOrder: 1,
      },
      {
        componentName: 'Social Security Employee',
        componentType: 'deduction',
        abbreviation: 'GOSI_EMP',
        amount: '6.000',
        isStatutory: true,
        doNotIncludeInTotal: false,
        isPayableByEmployer: false,
        sortOrder: 2,
      },
      {
        componentName: 'Social Security Employer',
        componentType: 'deduction',
        abbreviation: 'GOSI_ER',
        amount: '3.000',
        isStatutory: true,
        doNotIncludeInTotal: true,
        isPayableByEmployer: true,
        sortOrder: 3,
      },
      {
        componentName: 'Informational Bonus',
        componentType: 'earning',
        abbreviation: 'INFO_EARN',
        amount: '50.000',
        isStatutory: false,
        doNotIncludeInTotal: true,
        isPayableByEmployer: false,
        sortOrder: 4,
      },
      {
        componentName: 'Informational Deduction',
        componentType: 'deduction',
        abbreviation: 'INFO_DED',
        amount: '12.000',
        isStatutory: false,
        doNotIncludeInTotal: true,
        isPayableByEmployer: false,
        sortOrder: 5,
      },
    ],
  }
}

function makeHrSubmittedSalonSlip(locale: Locale) {
  return {
    id: SLIP_ID,
    slipNo: 'SAL-2026-11-001',
    employeeName: locale === 'ar' ? LONG_AR_NAME : LONG_EN_NAME,
    payrollMonth: 11,
    payrollYear: 2026,
    startDate: '2026-11-01',
    endDate: '2026-11-30',
    totalWorkingDays: '30.0',
    paymentDays: '28.0',
    baseSalary: '300.000',
    grossPay: '306.250',
    totalDeductions: '21.000',
    totalEmployerContributions: '3.000',
    netPay: '285.250',
    commissionAmount: '25.000',
    advanceDeduction: '15.000',
    salaryStructureName: 'Salon Standard',
    status: 'submitted' as const,
    cancellationReason: null,
    evidence: { version: 1, currency: 'KWD' },
    paidAt: null,
    paymentReference: null,
    paymentMethod: null,
    payrollRunId: 'run-1',
    payrollRun: {
      id: 'run-1',
      runNo: 'PR-2026-11-01',
      status: 'completed',
      reviewVersion: 2,
      totalEmployees: 1,
      posting: null,
    },
    components: [
      {
        id: 'comp-1',
        componentName: 'Basic Salary',
        componentType: 'earning' as const,
        abbreviation: 'BASIC',
        formulaUsed: 'base',
        amount: '300.000',
        isStatutory: false,
        doNotIncludeInTotal: false,
        isPayableByEmployer: false,
        sortOrder: 1,
      },
      {
        id: 'comp-2',
        componentName: 'Social Security Employee',
        componentType: 'deduction' as const,
        abbreviation: 'GOSI_EMP',
        formulaUsed: 'base * 0.02',
        amount: '6.000',
        isStatutory: true,
        doNotIncludeInTotal: false,
        isPayableByEmployer: false,
        sortOrder: 2,
      },
      {
        id: 'comp-3',
        componentName: 'Social Security Employer',
        componentType: 'deduction' as const,
        abbreviation: 'GOSI_ER',
        formulaUsed: 'base * 0.01',
        amount: '3.000',
        isStatutory: true,
        doNotIncludeInTotal: true,
        isPayableByEmployer: true,
        sortOrder: 3,
      },
    ],
  }
}

interface HrFixtureComponent {
  id: string
  componentName: string
  componentType: 'earning' | 'deduction'
  abbreviation: string
  formulaUsed: string | null
  amount: string
  isStatutory: boolean
  doNotIncludeInTotal: boolean
  isPayableByEmployer: boolean
  sortOrder: number
}

function hrComponent(
  overrides: Partial<HrFixtureComponent> &
    Pick<HrFixtureComponent, 'id' | 'componentName' | 'componentType' | 'abbreviation' | 'amount'>,
): HrFixtureComponent {
  return {
    formulaUsed: null,
    isStatutory: false,
    doNotIncludeInTotal: false,
    isPayableByEmployer: false,
    sortOrder: 1,
    ...overrides,
  }
}

function evidenceWith(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: 1,
    currency: 'KWD',
    absenceReduction: '10.000',
    unpaidReduction: '10.000',
    overtimePay: '1.250',
    ...overrides,
  }
}

function makeHrFixture(
  locale: Locale,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    ...makeHrSubmittedSalonSlip(locale),
    ...overrides,
  }
}

async function renderHrSlip(
  locale: Locale,
  slip: Record<string, unknown>,
  role: SessionRole = 'owner',
) {
  fetchMock.mockResolvedValueOnce(jsonResponse(slip))
  const rendered = await renderWithIntl(
    <SalarySlipDetailPage params={Promise.resolve({ slug: 'salon-a', id: SLIP_ID })} />,
    locale,
    role,
  )
  await waitFor(() =>
    expect(
      screen.getByRole('heading', { level: 1, name: String(slip.slipNo) }),
    ).toBeVisible(),
  )
  return rendered
}

function sectionForHeading(name: string): HTMLElement {
  const heading = screen.getByRole('heading', { name })
  const section = heading.closest('div')?.parentElement
  expect(section).not.toBeNull()
  return section as HTMLElement
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => body,
    blob: async () => new Blob([JSON.stringify(body)], { type: 'application/json' }),
  } as Response
}

function pdfResponse(filename: string): Response {
  const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37])
  return {
    ok: true,
    status: 200,
    headers: new Headers({
      'content-type': 'application/pdf',
      'content-disposition': `attachment; filename="${filename}"`,
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    }),
    blob: async () => new Blob([bytes], { type: 'application/pdf' }),
    arrayBuffer: async () => bytes.buffer,
  } as Response
}

function expectBdiLtrIn(container: HTMLElement, text: string): void {
  const nodes = within(container).getAllByText((content) => content.includes(text))
  const match = nodes.find((node) => {
    const bdi = node.closest('bdi')
    return bdi !== null && bdi.getAttribute('dir') === 'ltr'
  })
  expect(match).toBeDefined()
}

function expectRowAmount(labelMatcher: string | RegExp, amount: string): void {
  const labelCell = screen.getByRole('cell', { name: labelMatcher })
  const row = labelCell.closest('tr')
  expect(row).not.toBeNull()
  expectBdiLtrIn(row as HTMLElement, amount)
}

function expectFieldValue(label: string, value: string): void {
  const labelEl = screen.getByText(label, { selector: 'dt, span' })
  const container = labelEl.parentElement
  expect(container).not.toBeNull()
  expectBdiLtrIn(container as HTMLElement, value)
}

let originalFetch: typeof global.fetch
let originalCreateObjectURL: typeof URL.createObjectURL | undefined
let originalRevokeObjectURL: typeof URL.revokeObjectURL | undefined
let originalPrint: typeof window.print
let fetchMock: jest.Mock<ReturnType<typeof fetch>, Parameters<typeof fetch>>
let createObjectUrlMock: jest.Mock<string, [Blob | MediaSource]>
let revokeObjectUrlMock: jest.Mock<void, [string]>
let printSpy: jest.SpyInstance
let anchorClickSpy: jest.SpyInstance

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
  mockViewPayroll = null
  originalFetch = global.fetch
  originalCreateObjectURL = URL.createObjectURL
  originalRevokeObjectURL = URL.revokeObjectURL
  originalPrint = window.print

  fetchMock = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
  global.fetch = fetchMock

  createObjectUrlMock = jest.fn<string, [Blob | MediaSource]>(() => 'blob:https://example.test/mock-pdf')
  revokeObjectUrlMock = jest.fn<void, [string]>()
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: createObjectUrlMock,
  })
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: revokeObjectUrlMock,
  })

  if (typeof window.print !== 'function') {
    Object.defineProperty(window, 'print', {
      configurable: true,
      writable: true,
      value: jest.fn(),
    })
  }
  printSpy = jest.spyOn(window, 'print').mockImplementation(() => undefined)
  anchorClickSpy = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
})

afterEach(() => {
  global.fetch = originalFetch
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: originalCreateObjectURL,
  })
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: originalRevokeObjectURL,
  })
  Object.defineProperty(window, 'print', {
    configurable: true,
    writable: true,
    value: originalPrint,
  })
  printSpy.mockRestore()
  anchorClickSpy.mockRestore()
  jest.clearAllMocks()
})

describe('Slice 5: Payslip self-service & HR PDF UI (032 T037 / 033 T064)', () => {
  test.each(['en', 'ar'] as const)(
    'MySalarySlipDetailPage renders Quickstart breakdown, long frozen names, bdi ltr, scrollable tables, and touch targets in %s',
    async (locale: Locale) => {
      const slip = makeMyQuickstartSlip(locale)
      fetchMock.mockResolvedValueOnce(jsonResponse(slip))

      await renderWithIntl(
        <MySalarySlipDetailPage params={Promise.resolve({ slug: 'salon-a', id: SLIP_ID })} />,
        locale,
        'cashier',
      )

      await waitFor(() =>
        expect(
          screen.getByRole('heading', { level: 1, name: 'SAL-2026-11-001' }),
        ).toBeVisible(),
      )

      const detailCopy = getStaffMessages(locale).mySalarySlipDetail
      expect(slip.employeeName.length).toBeGreaterThan(80)
      expect(screen.getByText(slip.employeeName)).toBeVisible()
      expect(screen.getByText(slip.companyName)).toBeVisible()

      expectFieldValue(detailCopy.baseSalaryLabel, '300.000')
      expectFieldValue(detailCopy.absenceReduction, '10.000')
      expectFieldValue(detailCopy.unpaidReduction, '10.000')
      expectFieldValue(detailCopy.overtimePay, '1.250')
      expectFieldValue(detailCopy.netPay, '285.250')
      expectFieldValue(detailCopy.periodLabel, '2026-11-01')
      expectFieldValue(detailCopy.periodLabel, '2026-11-30')

      expectRowAmount('Basic Salary', '300.000')
      expectRowAmount(detailCopy.commission, '25.000')
      expectRowAmount(detailCopy.totalEarnings, '306.250')
      expectRowAmount(/Social Security Employee/, '6.000')
      expectRowAmount(detailCopy.advanceRecovery, '15.000')
      expectRowAmount(detailCopy.advanceRemaining, '25.000')
      expectRowAmount(detailCopy.totalDeductions, '21.000')
      expectRowAmount(/Social Security Employer/, '3.000')
      expectRowAmount(detailCopy.totalEmployerContributions, '3.000')

      expect(screen.queryByText('Informational Bonus')).toBeNull()
      expect(screen.queryByText('INFO_EARN')).toBeNull()
      expect(screen.queryByText('Informational Deduction')).toBeNull()
      expect(screen.queryByText('INFO_DED')).toBeNull()

      const tables = document.querySelectorAll('table')
      expect(tables.length).toBeGreaterThanOrEqual(3)
      for (const table of Array.from(tables)) {
        expect(table.closest('.overflow-x-auto')).not.toBeNull()
      }

      assertTouchTargets()
    },
  )

  test.each(['en', 'ar'] as const)(
    'MySalarySlipDetailPage downloads PDF with no-store, manages object URLs, and never calls window.print in %s',
    async (locale: Locale) => {
      const copy = getExpectedPdfCopy(locale)
      const slip = makeMyQuickstartSlip(locale)
      fetchMock
        .mockResolvedValueOnce(jsonResponse(slip))
        .mockResolvedValueOnce(pdfResponse(`payslip-${slip.slipNo}-${locale}.pdf`))

      await renderWithIntl(
        <MySalarySlipDetailPage params={Promise.resolve({ slug: 'salon-a', id: SLIP_ID })} />,
        locale,
        'cashier',
      )

      const button = await screen.findByRole('button', { name: copy.downloadPdf })
      fireEvent.click(button)

      await waitFor(() => expect(createObjectUrlMock).toHaveBeenCalledTimes(1))
      await waitFor(() => expect(revokeObjectUrlMock).toHaveBeenCalledTimes(1))
      expect(anchorClickSpy).toHaveBeenCalledTimes(1)
      expect(printSpy).not.toHaveBeenCalled()

      const pdfCall = fetchMock.mock.calls[1]
      expect(pdfCall[0]).toBe(`/api/my/salary-slips/${SLIP_ID}/pdf?locale=${locale}`)
      expect(pdfCall[1]?.cache).toBe('no-store')
    },
  )

  test.each(['en', 'ar'] as const)(
    'MySalarySlipDetailPage shows localized alert and retries after 500, 403, and network errors in %s',
    async (locale: Locale) => {
      const copy = getExpectedPdfCopy(locale)
      const slip = makeMyQuickstartSlip(locale)
      fetchMock
        .mockResolvedValueOnce(jsonResponse(slip))
        .mockResolvedValueOnce(jsonResponse({ error: 'Failed to generate salary slip PDF', code: 'PDF_GENERATION_FAILED' }, 500))
        .mockResolvedValueOnce(jsonResponse({ error: 'Forbidden' }, 403))
        .mockRejectedValueOnce(new TypeError('Network failed'))
        .mockResolvedValueOnce(pdfResponse(`payslip-${slip.slipNo}-${locale}.pdf`))

      await renderWithIntl(
        <MySalarySlipDetailPage params={Promise.resolve({ slug: 'salon-a', id: SLIP_ID })} />,
        locale,
        'cashier',
      )

      fireEvent.click(await screen.findByRole('button', { name: copy.downloadPdf }))

      // 500 failure
      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(copy.errors.generic))
      fireEvent.click(screen.getByRole('button', { name: copy.retryDownload }))

      // 403 failure
      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(copy.errors.forbidden))
      fireEvent.click(screen.getByRole('button', { name: copy.retryDownload }))

      // Network failure
      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(copy.errors.network))
      fireEvent.click(screen.getByRole('button', { name: copy.retryDownload }))

      // Retry succeeds
      await waitFor(() => expect(createObjectUrlMock).toHaveBeenCalledTimes(1))
      await waitFor(() => expect(revokeObjectUrlMock).toHaveBeenCalledTimes(1))
      expect(screen.queryByRole('alert')).toBeNull()
      expect(printSpy).not.toHaveBeenCalled()
    },
  )

  test.each(['en', 'ar'] as const)(
    'SalarySlipDetailPage replaces print with PDF download, handles 500/409 retry, and enforces touch targets in %s',
    async (locale: Locale) => {
      const copy = getExpectedPdfCopy(locale)
      const slip = makeHrSubmittedSalonSlip(locale)
      fetchMock
        .mockResolvedValueOnce(jsonResponse(slip))
        .mockResolvedValueOnce(jsonResponse({ error: 'Failed to generate salary slip PDF', code: 'PDF_GENERATION_FAILED' }, 500))
        .mockResolvedValueOnce(
          jsonResponse(
            {
              error: 'Only submitted salary slips can be downloaded as PDF',
              code: 'SALARY_SLIP_NOT_SUBMITTED',
            },
            409,
          ),
        )
        .mockResolvedValueOnce(pdfResponse(`payslip-${slip.slipNo}-${locale}.pdf`))

      await renderWithIntl(
        <SalarySlipDetailPage params={Promise.resolve({ slug: 'salon-a', id: SLIP_ID })} />,
        locale,
        'owner',
      )

      const downloadButton = await screen.findByRole('button', { name: copy.downloadPdf })
      expect(downloadButton).toBeVisible()
      assertTouchTargets()

      // First attempt -> 500
      fireEvent.click(downloadButton)
      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(copy.errors.generic))

      // Retry -> 409
      fireEvent.click(screen.getByRole('button', { name: copy.retryDownload }))
      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(copy.errors.notSubmitted))

      // Retry -> 200 PDF
      fireEvent.click(screen.getByRole('button', { name: copy.retryDownload }))
      await waitFor(() => expect(createObjectUrlMock).toHaveBeenCalledTimes(1))
      await waitFor(() => expect(revokeObjectUrlMock).toHaveBeenCalledTimes(1))
      expect(screen.queryByRole('alert')).toBeNull()
      expect(printSpy).not.toHaveBeenCalled()

      const firstPdfCall = fetchMock.mock.calls[1]
      expect(firstPdfCall[0]).toBe(`/api/salary-slips/${SLIP_ID}/pdf?locale=${locale}`)
      expect(firstPdfCall[1]?.cache).toBe('no-store')
    },
  )
})

type AdjustmentField = 'absenceReduction' | 'unpaidReduction' | 'overtimePay'

const adjustmentScenarios: Array<{
  name: string
  evidence: unknown
  expected: Partial<Record<AdjustmentField, string>>
}> = [
  {
    name: 'shows non-zero rows and hides a zero adjustment',
    evidence: evidenceWith({
      absenceReduction: '10.000',
      unpaidReduction: '0.000',
      overtimePay: '1.250',
    }),
    expected: { absenceReduction: '10.000', overtimePay: '1.250' },
  },
  {
    name: 'hides the whole block when all three adjustments are zero',
    evidence: evidenceWith({
      absenceReduction: '0.000',
      unpaidReduction: '0.000',
      overtimePay: '0.000',
    }),
    expected: {},
  },
  {
    name: 'hides the block for legacy evidence null',
    evidence: null,
    expected: {},
  },
  {
    name: 'hides the block for malformed and numeric adjustment values',
    evidence: {
      absenceReduction: 'abc',
      unpaidReduction: 12.5,
      overtimePay: null,
    },
    expected: {},
  },
]

describe.each(['en', 'ar'] as const)('HR salary slip corrections (%s)', (locale) => {
  test('filters informational and employer rows while preserving frozen totals, statutory badge and zero COMM/ADV gates', async () => {
    const slip = makeHrFixture(locale, {
      baseSalary: '325.000',
      grossPay: '325.000',
      totalDeductions: '6.000',
      totalEmployerContributions: '3.000',
      netPay: '319.000',
      commissionAmount: '0.000',
      advanceDeduction: '0.000',
      evidence: evidenceWith({
        absenceReduction: '0.000',
        unpaidReduction: '0.000',
        overtimePay: '0.000',
      }),
      components: [
        hrComponent({
          id: 'basic',
          componentName: 'Basic Salary',
          componentType: 'earning',
          abbreviation: 'BASIC',
          formulaUsed: 'base',
          amount: '325.000',
          sortOrder: 1,
        }),
        hrComponent({
          id: 'info-earn',
          componentName: 'Informational Bonus',
          componentType: 'earning',
          abbreviation: 'INFO_EARN',
          amount: '50.000',
          doNotIncludeInTotal: true,
          sortOrder: 2,
        }),
        hrComponent({
          id: 'employer-earn',
          componentName: 'Employer Earning',
          componentType: 'earning',
          abbreviation: 'EMP_EARN',
          amount: '3.000',
          isPayableByEmployer: true,
          sortOrder: 3,
        }),
        hrComponent({
          id: 'gosi',
          componentName: 'Social Security Employee',
          componentType: 'deduction',
          abbreviation: 'GOSI_EMP',
          formulaUsed: 'base * 0.02',
          amount: '6.000',
          isStatutory: true,
          sortOrder: 4,
        }),
        hrComponent({
          id: 'info-ded',
          componentName: 'Informational Deduction',
          componentType: 'deduction',
          abbreviation: 'INFO_DED',
          amount: '12.000',
          doNotIncludeInTotal: true,
          sortOrder: 5,
        }),
      ],
    })

    await renderHrSlip(locale, slip)
    const copy = getStaffMessages(locale).salarySlipDetail
    const detail = getStaffMessages(locale).mySalarySlipDetail
    const earnings = sectionForHeading(copy.earnings)
    const deductions = sectionForHeading(copy.deductions)
    const employer = sectionForHeading(copy.employerContributions)

    expectRowAmount('Basic Salary', '325.000')
    expect(within(earnings).queryByText('Informational Bonus')).toBeNull()
    expect(within(earnings).queryByText('INFO_EARN')).toBeNull()
    expect(within(earnings).queryByText('Employer Earning')).toBeNull()
    expect(within(earnings).queryByText('EMP_EARN')).toBeNull()

    expect(within(deductions).queryByText('Informational Deduction')).toBeNull()
    expect(within(deductions).queryByText('INFO_DED')).toBeNull()
    expect(within(deductions).queryByText('Employer Earning')).toBeNull()
    const statutoryRow = within(deductions).getByText('Social Security Employee').closest('tr')
    expect(statutoryRow).not.toBeNull()
    expect(within(statutoryRow as HTMLElement).getByText(copy.statutory)).toBeVisible()
    expectBdiLtrIn(statutoryRow as HTMLElement, '6.000')

    expect(screen.getAllByText('Employer Earning')).toHaveLength(1)
    expect(within(employer).getByText('Employer Earning')).toBeVisible()
    expect(within(employer).getByText('EMP_EARN')).toBeVisible()
    expect(within(employer).queryByText('Informational Bonus')).toBeNull()

    expectRowAmount(copy.totalEarnings, '325.000')
    expectRowAmount(copy.totalDeductions, '6.000')
    expectRowAmount(copy.totalEmployerContributions, '3.000')
    expectBdiLtrIn(document.body, '319.000')
    expect(screen.queryByText('COMM')).toBeNull()
    expect(screen.queryByText('ADV')).toBeNull()
    expect(screen.queryByText(detail.absenceReduction)).toBeNull()
    expect(screen.queryByText(detail.unpaidReduction)).toBeNull()
    expect(screen.queryByText(detail.overtimePay)).toBeNull()
  })

  test('renders full-load structure-ful salon slip identities with COMM and ADV rows and adjustments', async () => {
    const slip = makeHrFixture(locale, {
      evidence: evidenceWith({
        absenceReduction: '10.000',
        unpaidReduction: '10.000',
        overtimePay: '1.250',
      }),
    })

    await renderHrSlip(locale, slip)
    const copy = getStaffMessages(locale).salarySlipDetail
    const detail = getStaffMessages(locale).mySalarySlipDetail

    // 300.000 basic + 25.000 commission - 10.000 absence - 10.000 unpaid + 1.250 overtime = 306.250 gross.
    expectRowAmount('Basic Salary', '300.000')
    expectRowAmount(copy.commission, '25.000')
    expectRowAmount(/Social Security Employee/, '6.000')
    expectRowAmount(copy.advanceRecovery, '15.000')
    expectRowAmount(copy.totalEarnings, '306.250')
    // 6.000 employee deduction + 15.000 advance = 21.000 total deductions; 306.250 - 21.000 = 285.250 net.
    expectRowAmount(copy.totalDeductions, '21.000')
    expectRowAmount(copy.totalEmployerContributions, '3.000')
    expectBdiLtrIn(document.body, '285.250')

    expectFieldValue(detail.absenceReduction, '10.000')
    expectFieldValue(detail.unpaidReduction, '10.000')
    expectFieldValue(detail.overtimePay, '1.250')
    expect(screen.getByText(copy.statutory)).toBeVisible()
  })

  test('shows the worked numeric adjustments example and frozen net 306.250 on HR detail', async () => {
    const slip = makeHrFixture(locale, {
      baseSalary: '325.000',
      grossPay: '306.250',
      totalDeductions: '0.000',
      totalEmployerContributions: '0.000',
      netPay: '306.250',
      commissionAmount: '0.000',
      advanceDeduction: '0.000',
      evidence: evidenceWith({
        absenceReduction: '10.000',
        unpaidReduction: '10.000',
        overtimePay: '1.250',
      }),
      components: [
        hrComponent({
          id: 'basic',
          componentName: 'Basic Salary',
          componentType: 'earning',
          abbreviation: 'BASIC',
          formulaUsed: 'base',
          amount: '325.000',
          sortOrder: 1,
        }),
      ],
    })

    await renderHrSlip(locale, slip)
    const copy = getStaffMessages(locale).salarySlipDetail
    const detail = getStaffMessages(locale).mySalarySlipDetail

    expectFieldValue(detail.absenceReduction, '10.000')
    expectFieldValue(detail.unpaidReduction, '10.000')
    expectFieldValue(detail.overtimePay, '1.250')
    expectBdiLtrIn(document.body, '306.250')
    expectRowAmount(copy.totalEarnings, '306.250')
    expectRowAmount(copy.totalDeductions, '0.000')
    expect(screen.queryByText(copy.employerContributions)).toBeNull()
    expect(screen.queryByText('COMM')).toBeNull()
    expect(screen.queryByText('ADV')).toBeNull()
  })

  test.each(adjustmentScenarios)(
    'adjustment gating: $name',
    async ({ evidence, expected }) => {
      const slip = makeHrFixture(locale, { evidence })
      await renderHrSlip(locale, slip)
      const detail = getStaffMessages(locale).mySalarySlipDetail

      for (const field of ['absenceReduction', 'unpaidReduction', 'overtimePay'] as const) {
        if (expected[field] !== undefined) {
          expectFieldValue(detail[field], expected[field] as string)
        } else {
          expect(screen.queryByText(detail[field])).toBeNull()
        }
      }
    },
  )

  test('renders numeric adjustments from viewer-only redacted evidence for a viewPayroll-only manager', async () => {
    const redactedEvidence = {
      version: 1,
      currency: 'KWD',
      absenceReduction: '10.000',
      unpaidReduction: '10.000',
      overtimePay: '1.250',
      advances: [],
      commissions: { totalPayable: '0.000', totalApprovedDue: '0.000', totalDifference: '0.000', excluded: [] },
    }
    const slip = makeHrFixture(locale, {
      baseSalary: '325.000',
      grossPay: '306.250',
      totalDeductions: '0.000',
      totalEmployerContributions: '0.000',
      netPay: '306.250',
      commissionAmount: '0.000',
      advanceDeduction: '0.000',
      evidence: redactedEvidence,
      components: [
        hrComponent({
          id: 'basic',
          componentName: 'Basic Salary',
          componentType: 'earning',
          abbreviation: 'BASIC',
          amount: '325.000',
          sortOrder: 1,
        }),
      ],
    })

    const managerView = await renderHrSlip(locale, slip, 'manager')
    const detail = getStaffMessages(locale).mySalarySlipDetail
    const copy = getStaffMessages(locale).salarySlipDetail
    const pdfCopy = getStaffMessages(locale).payslipPdf
    expectFieldValue(detail.absenceReduction, '10.000')
    expectFieldValue(detail.unpaidReduction, '10.000')
    expectFieldValue(detail.overtimePay, '1.250')
    expectBdiLtrIn(document.body, '306.250')

    // Submitted single-member salon slip: a viewPayroll-only manager gets the
    // read-only PDF action, while the owner also gets the Cancel mutation.
    expect(screen.queryByRole('button', { name: copy.actions.cancel })).toBeNull()
    expect(screen.queryByRole('button', { name: copy.actions.submit })).toBeNull()
    expect(screen.getByRole('button', { name: pdfCopy.downloadPdf })).toBeVisible()
    managerView.unmount()

    await renderHrSlip(locale, slip, 'owner')
    expect(screen.getByRole('button', { name: copy.actions.cancel })).toBeVisible()
    expect(screen.queryByRole('button', { name: copy.actions.submit })).toBeNull()
    expect(screen.getByRole('button', { name: pdfCopy.downloadPdf })).toBeVisible()
  })

  test('documents the accepted legacy employer-flagged stored-total deviation without duplicating employer rows', async () => {
    const slip = makeHrFixture(locale, {
      baseSalary: '300.000',
      grossPay: '303.000',
      totalDeductions: '8.000',
      totalEmployerContributions: '5.000',
      netPay: '295.000',
      commissionAmount: '0.000',
      advanceDeduction: '0.000',
      salaryStructureName: null,
      payrollRunId: null,
      payrollRun: null,
      evidence: null,
      components: [
        hrComponent({
          id: 'legacy-basic',
          componentName: 'Basic Salary',
          componentType: 'earning',
          abbreviation: 'BASIC',
          formulaUsed: 'base',
          amount: '300.000',
          sortOrder: 1,
        }),
        hrComponent({
          id: 'legacy-employer-earn',
          componentName: 'Employer Earning',
          componentType: 'earning',
          abbreviation: 'EMP_EARN',
          amount: '3.000',
          isPayableByEmployer: true,
          sortOrder: 2,
        }),
        hrComponent({
          id: 'legacy-tax',
          componentName: 'Employee Tax',
          componentType: 'deduction',
          abbreviation: 'TAX',
          amount: '6.000',
          isStatutory: true,
          sortOrder: 3,
        }),
        hrComponent({
          id: 'legacy-employer-ded',
          componentName: 'Employer Deduction',
          componentType: 'deduction',
          abbreviation: 'EMP_DED',
          amount: '2.000',
          isPayableByEmployer: true,
          sortOrder: 4,
        }),
      ],
    })

    await renderHrSlip(locale, slip)
    const copy = getStaffMessages(locale).salarySlipDetail
    const detail = getStaffMessages(locale).mySalarySlipDetail
    const earnings = sectionForHeading(copy.earnings)
    const deductions = sectionForHeading(copy.deductions)
    const employer = sectionForHeading(copy.employerContributions)

    // The legacy engine stored employer-flagged amounts inside the frozen totals.
    // C1 renders those rows once, in employer contributions; the row-sum vs
    // stored-total difference is an accepted historical deviation, not equality.
    expect(within(earnings).getByText('Basic Salary')).toBeVisible()
    expect(within(earnings).queryByText('Employer Earning')).toBeNull()
    expect(within(deductions).getByText('Employee Tax')).toBeVisible()
    expect(within(deductions).queryByText('Employer Deduction')).toBeNull()
    expect(screen.getAllByText('Employer Earning')).toHaveLength(1)
    expect(screen.getAllByText('Employer Deduction')).toHaveLength(1)
    expect(within(employer).getByText('Employer Earning')).toBeVisible()
    expect(within(employer).getByText('Employer Deduction')).toBeVisible()

    expectRowAmount(copy.totalEarnings, '303.000')
    expectRowAmount(copy.totalDeductions, '8.000')
    expectRowAmount(copy.totalEmployerContributions, '5.000')
    expectBdiLtrIn(document.body, '295.000')
    expect(screen.queryByText(detail.absenceReduction)).toBeNull()
    expect(screen.queryByText(detail.unpaidReduction)).toBeNull()
    expect(screen.queryByText(detail.overtimePay)).toBeNull()
  })

  test('renders a structure-less zero-component slip as zero rows with stored totals on HR and self views', async () => {
    const zeroComponentHrSlip = makeHrFixture(locale, {
      baseSalary: '325.000',
      grossPay: '306.250',
      totalDeductions: '0.000',
      totalEmployerContributions: '0.000',
      netPay: '306.250',
      commissionAmount: '0.000',
      advanceDeduction: '0.000',
      salaryStructureName: null,
      evidence: evidenceWith({
        absenceReduction: '10.000',
        unpaidReduction: '10.000',
        overtimePay: '1.250',
      }),
      components: [],
    })

    const hrView = await renderHrSlip(locale, zeroComponentHrSlip)
    const copy = getStaffMessages(locale).salarySlipDetail
    const detail = getStaffMessages(locale).mySalarySlipDetail
    const hrEarnings = sectionForHeading(copy.earnings)
    const hrDeductions = sectionForHeading(copy.deductions)

    expect(hrEarnings.querySelectorAll('tbody tr')).toHaveLength(0)
    expect(hrDeductions.querySelectorAll('tbody tr')).toHaveLength(0)
    expect(within(hrEarnings).queryByText('Basic Salary')).toBeNull()
    expect(screen.queryByText('COMM')).toBeNull()
    expect(screen.queryByText('ADV')).toBeNull()
    expect(screen.queryByText(copy.employerContributions)).toBeNull()
    expectRowAmount(copy.totalEarnings, '306.250')
    expectRowAmount(copy.totalDeductions, '0.000')
    expectFieldValue(detail.absenceReduction, '10.000')
    expectFieldValue(detail.unpaidReduction, '10.000')
    expectFieldValue(detail.overtimePay, '1.250')
    expectBdiLtrIn(document.body, '306.250')
    hrView.unmount()

    const zeroComponentMySlip: MySalarySlipDetail = {
      ...makeMyQuickstartSlip(locale),
      baseSalary: '325.000',
      grossPay: '306.250',
      totalDeductions: '0.000',
      totalEmployerContributions: '0.000',
      netPay: '306.250',
      commissionAmount: '0.000',
      advanceDeduction: '0.000',
      advanceRemainingBalance: null,
      adjustments: {
        absenceReduction: '10.000',
        unpaidReduction: '10.000',
        overtimePay: '1.250',
      },
      components: [],
    }
    fetchMock.mockResolvedValueOnce(jsonResponse(zeroComponentMySlip))
    await renderWithIntl(
      <MySalarySlipDetailPage params={Promise.resolve({ slug: 'salon-a', id: SLIP_ID })} />,
      locale,
      'cashier',
    )
    await waitFor(() =>
      expect(
        screen.getByRole('heading', { level: 1, name: zeroComponentMySlip.slipNo }),
      ).toBeVisible(),
    )
    const myCopy = getStaffMessages(locale).mySalarySlipDetail
    const myEarnings = sectionForHeading(myCopy.earnings)
    const myDeductions = sectionForHeading(myCopy.deductions)

    expect(myEarnings.querySelectorAll('tbody tr')).toHaveLength(0)
    expect(myDeductions.querySelectorAll('tbody tr')).toHaveLength(0)
    expect(within(myEarnings).queryByText('Basic Salary')).toBeNull()
    expect(screen.queryByText('COMM')).toBeNull()
    expect(screen.queryByText('ADV')).toBeNull()
    expect(screen.queryByText(myCopy.advanceRemaining)).toBeNull()
    expectRowAmount(myCopy.totalEarnings, '306.250')
    expectRowAmount(myCopy.totalDeductions, '0.000')
    expectFieldValue(myCopy.absenceReduction, '10.000')
    expectFieldValue(myCopy.unpaidReduction, '10.000')
    expectFieldValue(myCopy.overtimePay, '1.250')
    expectBdiLtrIn(document.body, '306.250')
  })
})


test('a late salary slip response stays hidden after the payroll grant is revoked', async () => {
  let resolveResponse!: (response: Response) => void
  mockViewPayroll = true
  fetchMock.mockImplementationOnce(() => new Promise(resolve => { resolveResponse = resolve }))
  const params = Promise.resolve({ slug: 'salon-a', id: SLIP_ID })
  function Screen() {
    const [, update] = useState(0)
    return <>
      <button onClick={() => { mockViewPayroll = false; update(n => n + 1) }}>Revoke</button>
      <SalarySlipDetailPage params={params} />
    </>
  }
  await renderWithIntl(<Screen />, 'en', 'manager')
  await waitFor(() => expect(fetchMock).toHaveBeenCalled())
  fireEvent.click(screen.getByRole('button', { name: 'Revoke' }))
  await act(async () => resolveResponse(jsonResponse(makeHrSubmittedSalonSlip('en'))))
  expect(screen.queryAllByText('SAL-2026-11-001')).toHaveLength(0)
  expect(screen.queryByText(LONG_EN_NAME)).not.toBeInTheDocument()
})

test('a viewer without the resolved payroll grant cannot start a slip read', async () => {
  mockViewPayroll = false
  await renderWithIntl(
    <SalarySlipDetailPage params={Promise.resolve({ slug: 'salon-a', id: SLIP_ID })} />,
    'en',
    'manager',
  )
  expect(screen.getByRole('alert')).toHaveTextContent(enStaff.salarySlipDetail.accessDenied)
  expect(fetchMock).not.toHaveBeenCalled()
})

test('restoring the payroll grant starts a fresh read instead of showing the old slip', async () => {
  mockViewPayroll = true
  fetchMock.mockResolvedValueOnce(jsonResponse(makeHrSubmittedSalonSlip('en')))
  let resolveFresh!: (response: Response) => void
  fetchMock.mockImplementationOnce(() => new Promise(resolve => { resolveFresh = resolve }))
  const params = Promise.resolve({ slug: 'salon-a', id: SLIP_ID })
  function Screen() {
    const [, update] = useState(0)
    return <>
      <button onClick={() => { mockViewPayroll = !mockViewPayroll; update(n => n + 1) }}>Toggle grant</button>
      <SalarySlipDetailPage params={params} />
    </>
  }
  await renderWithIntl(<Screen />, 'en', 'manager')
  await screen.findByRole('heading', { name: 'SAL-2026-11-001' })
  fireEvent.click(screen.getByRole('button', { name: 'Toggle grant' }))
  expect(screen.queryAllByText('SAL-2026-11-001')).toHaveLength(0)
  fireEvent.click(screen.getByRole('button', { name: 'Toggle grant' }))
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
  expect(screen.queryAllByText('SAL-2026-11-001')).toHaveLength(0)
  await act(async () => resolveFresh(jsonResponse(makeHrSubmittedSalonSlip('en'))))
  expect(await screen.findByRole('heading', { name: 'SAL-2026-11-001' })).toBeVisible()
})
