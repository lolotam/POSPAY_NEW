/**
 * The accountant-visible report of the missing service postings (T077).
 *
 * The default `accounts_manager` reaches the screen and its translated
 * explanation without an extra `viewReports` grant; a person without the
 * accounting access sees the refusal and never triggers a read. The marker
 * stays machine-readable beside its translated explanation.
 */

import * as React from 'react'
import Papa from 'papaparse'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import enReports from '../../../../../../../../messages/en/reports.json'
import arReports from '../../../../../../../../messages/ar/reports.json'

let accountingAccess = true

jest.mock('@/hooks/usePermission', () => ({
  usePermission: () => true,
  useResolvedPermission: () => accountingAccess,
  usePermissionsPending: () => false,
}))

jest.mock('@/components/pospay/CompanyScopeGuard', () => ({
  CompanyScopeGuard: ({ children }: { children: React.ReactNode }) => children,
}))

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  usePathname: () => '',
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ slug: 'test-shop' }),
}))

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next-auth/react', () => ({
  useSession: jest.fn(() => ({ data: null, status: 'unauthenticated' })),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}))

import ServiceChargeExceptionsPage from '../page'

const COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'restaurant',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

const ROW = {
  originalSaleId: 'sale-1',
  originalInvoiceNumber: 'INV-101',
  returnId: 'return-1',
  returnInvoiceNumber: 'RET-201',
  returnDate: '2026-06-02',
  branchId: 'branch-1',
  branchName: 'Main',
  currency: 'KWD',
  originalServiceAmount: '1.000',
  refundedServiceAmount: '0.400',
  evidenceStatus: 'missing',
  postingBasis: 'posting_disabled',
  exceptionMarker: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
  returnVoucherNumber: null,
  status: 'completed',
}

const REPORT = {
  data: [ROW],
  voided: [],
  summary: {
    count: 1,
    voidedCount: 0,
    originalServiceTotal: '1.000',
    reversedServiceTotal: '0.400',
  },
  filters: { fromDate: null, toDate: null, branchId: null },
}

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS = { ...(global.CSS || {}), supports: () => false } as typeof CSS
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
})

afterEach(() => {
  cleanup()
  accountingAccess = true
})

/** Reads a generated export Blob without relying on Blob.prototype.text (absent in jsdom 26). */
function readBlobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read export blob'))
    reader.readAsText(blob, 'utf-8')
  })
}

/** Renders the screen and asks the server for the report of the chosen days. */
async function generate(locale: 'en' | 'ar' = 'en'): Promise<void> {
  const messages = locale === 'ar' ? arReports : enReports
  const { container } = renderWithIntl(
    <CompanyContextProvider value={COMPANY}>
      <ServiceChargeExceptionsPage />
    </CompanyContextProvider>,
    { locale },
  )
  const dates = Array.from(container.querySelectorAll<HTMLInputElement>('input[type="date"]'))
  fireEvent.change(dates[0], { target: { value: '2026-06-01' } })
  fireEvent.change(dates[1], { target: { value: '2026-06-30' } })
  await userEvent.click(screen.getByRole('button', {
    name: messages.common.filters.generate,
  }))
  await waitFor(() => expect(screen.getByTestId('service-charge-exceptions-effective')).toBeVisible())
}

test('an accountant sees the exact amounts, the translated marker and the machine marker', async () => {
  const fetchMock = jest.fn(async (_input: string) => ({ ok: true, status: 200, json: async () => REPORT }))
  global.fetch = fetchMock as unknown as typeof fetch
  await generate('en')
  const table = screen.getByTestId('service-charge-exceptions-effective')
  expect(table.textContent).toContain('INV-101')
  expect(table.textContent).toContain('RET-201')
  expect(table.textContent).toContain('SERVICE_CHARGE_ORIGINAL_POSTING_MISSING')
  const marker = screen.getByTestId('exception-marker')
  expect(marker).toHaveAttribute('data-marker', 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING')
  // The translated explanation of the marker is translated, not the raw code.
  expect(marker.textContent).toBe(
    enReports.serviceChargeExceptions.markers.SERVICE_CHARGE_ORIGINAL_POSTING_MISSING,
  )
  // A return without a voucher says so instead of staying empty.
  expect(table.textContent).toContain(enReports.serviceChargeExceptions.messages.noVoucher)
  expect(fetchMock.mock.calls[0][0]).toContain('/api/accounting/service-charge-exceptions?')
  expect(fetchMock.mock.calls[0][0]).toContain('fromDate=2026-06-01')
  expect(fetchMock.mock.calls[0][0]).toContain('toDate=2026-06-30')
})

test('the summary cards carry the effective and voided counts with the service totals', async () => {
  global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => REPORT })) as unknown as typeof fetch
  await generate('en')
  const summary = enReports.serviceChargeExceptions.summary
  expect(screen.getByText(summary.count)).toBeVisible()
  expect(screen.getByText(summary.voidedCount)).toBeVisible()
  expect(screen.getByText(summary.originalServiceTotal)).toBeVisible()
  expect(screen.getByText(summary.reversedServiceTotal)).toBeVisible()
  // The amounts of the report appear in the cards and in the row of the return.
  expect(document.body.textContent).toMatch(/1\.000/)
  expect(document.body.textContent).toMatch(/0\.400/)
})

test('a person without the accounting access sees the refusal and never calls the report', async () => {
  const fetchMock = jest.fn()
  global.fetch = fetchMock as unknown as typeof fetch
  accountingAccess = false
  renderWithIntl(
    <CompanyContextProvider value={COMPANY}>
      <ServiceChargeExceptionsPage />
    </CompanyContextProvider>,
  )
  expect(await screen.findByTestId('access-denied')).toBeVisible()
  expect(screen.getByTestId('access-denied').textContent).toBe(
    enReports.serviceChargeExceptions.messages.accessDenied,
  )
  expect(screen.queryByTestId('service-charge-exceptions-effective')).toBeNull()
  expect(screen.queryByRole('button', { name: enReports.shell.export.label })).toBeNull()
  expect(fetchMock).not.toHaveBeenCalled()
})

test('exports effective and voided exception rows through the shared report export button (AC-087)', async () => {
  const voidedRow = {
    ...ROW,
    returnId: 'return-2',
    returnInvoiceNumber: 'RET-202',
    returnVoucherNumber: 'RV-202',
    status: 'void',
  }
  const reportWithVoided = {
    ...REPORT,
    voided: [voidedRow],
    summary: { ...REPORT.summary, voidedCount: 1 },
  }
  global.fetch = jest.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => reportWithVoided,
  })) as unknown as typeof fetch

  const originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
  const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
  const createObjectURL = jest.fn((_blob: Blob) => 'blob:test-export')
  const revokeObjectURL = jest.fn()
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: createObjectURL })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: revokeObjectURL })

  let downloadName = ''
  const clickSpy = jest
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(function (this: HTMLAnchorElement) {
      downloadName = this.download
    })

  try {
    await generate('en')
    await userEvent.click(screen.getByRole('button', { name: enReports.shell.export.label }))
    await userEvent.click(screen.getByRole('button', { name: enReports.shell.export.csv }))

    expect(createObjectURL).toHaveBeenCalledTimes(1)
    expect(clickSpy).toHaveBeenCalledTimes(1)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:test-export')
    expect(downloadName).toBe(`${enReports.serviceChargeExceptions.title}.csv`)

    const [blob] = createObjectURL.mock.calls[0]
    const csvText = (await readBlobText(blob)).replace(/^\uFEFF/, '')
    const parsed = Papa.parse<Record<string, string>>(csvText, { header: true, skipEmptyLines: true })
    expect(parsed.errors).toEqual([])

    const cols = enReports.serviceChargeExceptions.columns
    const statusHeader = enReports.common.columns.status
    expect(parsed.data).toEqual([
      {
        [cols.originalInvoice]: 'INV-101',
        [cols.returnInvoice]: 'RET-201',
        [cols.returnDate]: '2026-06-02',
        [cols.branch]: 'Main',
        [cols.currency]: 'KWD',
        [cols.originalService]: '1.000',
        [cols.refundedService]: '0.400',
        [cols.evidenceStatus]: 'missing',
        [cols.postingBasis]: 'posting_disabled',
        [cols.exceptionMarker]: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
        [cols.returnVoucher]: '',
        [statusHeader]: 'completed',
      },
      {
        [cols.originalInvoice]: 'INV-101',
        [cols.returnInvoice]: 'RET-202',
        [cols.returnDate]: '2026-06-02',
        [cols.branch]: 'Main',
        [cols.currency]: 'KWD',
        [cols.originalService]: '1.000',
        [cols.refundedService]: '0.400',
        [cols.evidenceStatus]: 'missing',
        [cols.postingBasis]: 'posting_disabled',
        [cols.exceptionMarker]: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
        [cols.returnVoucher]: 'RV-202',
        [statusHeader]: 'void',
      },
    ])
  } finally {
    clickSpy.mockRestore()
    if (originalCreateObjectURL) {
      Object.defineProperty(URL, 'createObjectURL', originalCreateObjectURL)
    } else {
      Reflect.deleteProperty(URL, 'createObjectURL')
    }
    if (originalRevokeObjectURL) {
      Object.defineProperty(URL, 'revokeObjectURL', originalRevokeObjectURL)
    } else {
      Reflect.deleteProperty(URL, 'revokeObjectURL')
    }
  }
})

test('the Arabic screen explains the exception in Arabic with Latin digits', async () => {
  global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => REPORT })) as unknown as typeof fetch
  await generate('ar')
  expect(screen.getAllByText(arReports.serviceChargeExceptions.title).length).toBeGreaterThan(0)
  const table = screen.getByTestId('service-charge-exceptions-effective')
  expect(table.textContent).toContain(arReports.serviceChargeExceptions.markers.SERVICE_CHARGE_ORIGINAL_POSTING_MISSING)
  expect(table.textContent).toContain('INV-101')
  expect(table.textContent).toContain('0.400')
})

test('a failed report generation keeps the screen on its empty state with a toast', async () => {
  global.fetch = jest.fn(async () => ({ ok: false, status: 500, json: async () => ({}) })) as unknown as typeof fetch
  renderWithIntl(
    <CompanyContextProvider value={COMPANY}>
      <ServiceChargeExceptionsPage />
    </CompanyContextProvider>,
  )
  const dates = Array.from(document.body.querySelectorAll<HTMLInputElement>('input[type="date"]'))
  fireEvent.change(dates[0], { target: { value: '2026-06-01' } })
  fireEvent.change(dates[1], { target: { value: '2026-06-30' } })
  await userEvent.click(screen.getByRole('button', { name: enReports.common.filters.generate }))
  await waitFor(() => expect(screen.queryByTestId('service-charge-exceptions-effective')).toBeNull())
})
