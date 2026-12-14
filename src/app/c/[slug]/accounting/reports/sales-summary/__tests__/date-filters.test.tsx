import type { ReactNode } from 'react'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { CompanyContextProvider } from '@/components/providers/CompanyContextProvider'
import { renderWithIntl } from '@/test-utils/intl'
import SalesSummaryPage from '../page'

jest.mock('@/components/i18n/FormattingClockProvider', () => ({
  useFormattingClock: () => new Date('2026-12-13T20:05:00Z'),
}))

let mockBranchId = 'branch-1'
jest.mock('@/hooks/useSelectedBranch', () => ({
  useSelectedBranch: () => ({ branchId: mockBranchId }),
}))

jest.mock('@/components/reports/ReportPageLayout', () => ({
  ReportPageLayout: ({ filterBar, summaryCards }: { filterBar: ReactNode; summaryCards: ReactNode }) =>
    <>{filterBar}{summaryCards}</>,
  SummaryCard: ({ label, value }: { label: string; value: string }) => <p>{label}: {value}</p>,
}))

const originalFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = originalFetch
  mockBranchId = 'branch-1'
})

// The tenant writes its dates with the pattern of its own settings
// (DD/MM/YYYY here), in every language of the screen (2.7-gap item 1).
it.each([
  ['en', 'From Date', 'To Date', 'Generate', /^14\/12\/2026$/, '15/12/2026', /KWD 1,234\.500/],
  ['ar', 'من تاريخ', 'إلى تاريخ', 'توليد', /^14\/12\/2026$/, '15/12/2026', /د\.ك 1,234\.500/],
] as const)('formats dates and money for the tenant in %s', async (locale, from, to, generate, date, next, total) => {
  globalThis.fetch = jest.fn(async () => ({
    ok: true,
    json: async () => ({
      summary: { totalSales: 1234.5, totalReturns: 34.5, netSales: 1200, avgOrderValue: 120 },
      data: [],
    }),
  } as Response))
  renderWithIntl(
    <CompanyContextProvider value={{
      tenantId: 'tenant', tenantSlug: 'market', tenantName: 'Market', businessType: 'supermarket',
      role: 'owner', isOwner: true, currency: 'KWD', timezone: 'Asia/Dubai',
      dateFormat: 'DD/MM/YYYY', timeFormat: '24h',
    }}>
      <div dir={locale === 'ar' ? 'rtl' : 'ltr'}><SalesSummaryPage /></div>
    </CompanyContextProvider>,
    { locale },
  )
  const fromDate = screen.getByLabelText(from, { selector: 'input' }) as HTMLInputElement
  const toDate = screen.getByLabelText(to, { selector: 'input' }) as HTMLInputElement
  const withoutBidi = (input: HTMLInputElement) => input.value.replace(/\p{Bidi_Control}/gu, '')
  expect(withoutBidi(fromDate)).toMatch(date)
  expect(withoutBidi(toDate)).toMatch(date)
  fireEvent.click(screen.getByRole('button', { name: generate }))
  await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith(
    '/api/reports/sales-summary?fromDate=2026-12-14&toDate=2026-12-14&groupBy=day&branchId=branch-1',
  ))
  expect(await screen.findByText(total)).toBeVisible()
  fireEvent.focus(toDate)
  // The field reads the event of the input itself.
  fireEvent.input(toDate, { target: { value: next } })
  fireEvent.blur(toDate)
  fireEvent.click(screen.getByRole('button', { name: generate }))
  await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith(
    '/api/reports/sales-summary?fromDate=2026-12-14&toDate=2026-12-15&groupBy=day&branchId=branch-1',
  ))
})

// A field that holds a text which is not a day of the tenant stops the
// report: the old day is never sent while the text is there (2.7-gap review
// round 1).
it('does not generate the report while a field holds a day the calendar does not know', async () => {
  globalThis.fetch = jest.fn(async () => ({
    ok: true,
    json: async () => ({
      summary: { totalSales: 1234.5, totalReturns: 34.5, netSales: 1200, avgOrderValue: 120 },
      data: [],
    }),
  } as Response))
  renderWithIntl(
    <CompanyContextProvider value={{
      tenantId: 'tenant', tenantSlug: 'market', tenantName: 'Market', businessType: 'supermarket',
      role: 'owner', isOwner: true, currency: 'KWD', timezone: 'Asia/Dubai',
      dateFormat: 'DD/MM/YYYY', timeFormat: '24h',
    }}>
      <SalesSummaryPage />
    </CompanyContextProvider>,
    { locale: 'en' },
  )
  const fromDate = screen.getByLabelText('From Date', { selector: 'input' }) as HTMLInputElement
  fireEvent.focus(fromDate)
  fireEvent.input(fromDate, { target: { value: '31/02/2026' } })
  fireEvent.blur(fromDate)

  expect(screen.getByRole('alert')).toHaveTextContent('Enter a valid date')
  const generate = screen.getByRole('button', { name: 'Generate' })
  expect(generate).toBeDisabled()

  fireEvent.click(generate)
  expect(globalThis.fetch).not.toHaveBeenCalled()
})

// A day that cannot be read stops the report: when the branch changes, the
// numbers of the other branch leave the screen instead of staying under the
// new one (2.7-gap review round 2).
it('takes the numbers of the old branch off the screen when the branch changes under an unreadable day', async () => {
  globalThis.fetch = jest.fn(async () => ({
    ok: true,
    json: async () => ({
      summary: { totalSales: 1234.5, totalReturns: 34.5, netSales: 1200, avgOrderValue: 120 },
      data: [],
    }),
  } as Response))
  const company = {
    tenantId: 'tenant', tenantSlug: 'market', tenantName: 'Market', businessType: 'supermarket',
    role: 'owner', isOwner: true, currency: 'KWD', timezone: 'Asia/Dubai',
    dateFormat: 'DD/MM/YYYY', timeFormat: '24h',
  } as const
  const { rerender } = renderWithIntl(
    <CompanyContextProvider value={company}><SalesSummaryPage /></CompanyContextProvider>,
    { locale: 'en' },
  )
  fireEvent.click(screen.getByRole('button', { name: 'Generate' }))
  expect(await screen.findByText(/KWD 1,234\.500/)).toBeVisible()

  const fromDate = screen.getByLabelText('From Date', { selector: 'input' }) as HTMLInputElement
  fireEvent.focus(fromDate)
  fireEvent.input(fromDate, { target: { value: '31/02/2026' } })
  fireEvent.blur(fromDate)
  // The unreadable day alone leaves the numbers on the screen; the change of
  // branch is what takes them off.
  expect(screen.getByText(/KWD 1,234\.500/)).toBeVisible()

  mockBranchId = 'branch-2'
  rerender(<CompanyContextProvider value={company}><SalesSummaryPage /></CompanyContextProvider>)

  await waitFor(() => expect(screen.queryByText(/KWD 1,234\.500/)).not.toBeInTheDocument())
  expect(globalThis.fetch).toHaveBeenCalledTimes(1)
})
