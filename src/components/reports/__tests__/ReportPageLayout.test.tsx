import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { ReportPageLayout, SummaryCard } from '@/components/reports/ReportPageLayout'

jest.mock('next/server', () => ({
  NextResponse: {
    json: jest.fn(),
  },
}))

jest.mock('next-auth/react', () => ({
  useSession: jest.fn(() => ({ data: null, status: 'unauthenticated' })),
}))

const KWD_COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

function renderWithCompany(ui: React.ReactElement) {
  return renderWithIntl(
    <CompanyContextProvider value={KWD_COMPANY}>
      {ui}
    </CompanyContextProvider>,
  )
}

describe('ReportPageLayout', () => {
  it('renders title, default tenant breadcrumbs, and filterBar', () => {
    renderWithCompany(
      <ReportPageLayout
        title="Trial Balance"
        filterBar={<button type="button">Generate</button>}
        hasData={false}
      >
        <div>Table body</div>
      </ReportPageLayout>,
    )

    expect(screen.getByRole('heading', { level: 1, name: 'Trial Balance' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Generate' })).toBeInTheDocument()

    const links = screen.getAllByRole('link')
    expect(links[0]).toHaveAttribute('href', '/c/test-shop/dashboard')
    expect(screen.getByRole('link', { name: 'Accounting' })).toHaveAttribute('href', '/c/test-shop/accounting')
    expect(screen.getByText('Reports')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Reports' })).not.toBeInTheDocument()
  })

  it('renders custom breadcrumbs with optional links', () => {
    renderWithCompany(
      <ReportPageLayout
        title="Sales Summary"
        breadcrumbs={[
          { label: 'Sales', href: '/c/test-shop/sales' },
          { label: 'Analytics' },
        ]}
        filterBar={<div>Filters</div>}
        hasData={false}
      >
        <div>Content</div>
      </ReportPageLayout>,
    )

    expect(screen.getByRole('link', { name: 'Sales' })).toHaveAttribute('href', '/c/test-shop/sales')
    expect(screen.getByText('Analytics')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Analytics' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Accounting' })).not.toBeInTheDocument()
  })

  it('shows loading state and hides report content and empty state while loading', () => {
    renderWithCompany(
      <ReportPageLayout
        title="General Ledger"
        filterBar={<div>Filters</div>}
        summaryCards={<div>Summary Section</div>}
        chart={<div>Chart Section</div>}
        loading={true}
        hasData={true}
      >
        <div>Ledger Rows</div>
      </ReportPageLayout>,
    )

    expect(screen.getByText('Generating report...')).toBeInTheDocument()
    expect(screen.queryByText('Summary Section')).not.toBeInTheDocument()
    expect(screen.queryByText('Chart Section')).not.toBeInTheDocument()
    expect(screen.queryByText('Ledger Rows')).not.toBeInTheDocument()
    expect(screen.queryByText('Select filters and click Generate to view the report.')).not.toBeInTheDocument()
  })

  it('renders default or custom empty state when not loading and hasData is false', () => {
    const { rerender } = renderWithCompany(
      <ReportPageLayout
        title="Profit and Loss"
        filterBar={<div>Filters</div>}
        summaryCards={<div>Summary Section</div>}
        chart={<div>Chart Section</div>}
        loading={false}
        hasData={false}
      >
        <div>P&L Rows</div>
      </ReportPageLayout>,
    )

    expect(screen.getByText('Select filters and click Generate to view the report.')).toBeInTheDocument()
    expect(screen.queryByText('Summary Section')).not.toBeInTheDocument()
    expect(screen.queryByText('Chart Section')).not.toBeInTheDocument()
    expect(screen.queryByText('P&L Rows')).not.toBeInTheDocument()

    rerender(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ReportPageLayout
          title="Profit and Loss"
          filterBar={<div>Filters</div>}
          loading={false}
          hasData={false}
          emptyIcon={<span>EmptyIcon</span>}
          emptyMessage="No transactions in this period."
        >
          <div>P&L Rows</div>
        </ReportPageLayout>
      </CompanyContextProvider>,
    )

    expect(screen.getByText('EmptyIcon')).toBeInTheDocument()
    expect(screen.getByText('No transactions in this period.')).toBeInTheDocument()
  })

  it('renders summaryCards, chart, and children when hasData is true and not loading', () => {
    renderWithCompany(
      <ReportPageLayout
        title="Balance Sheet"
        filterBar={<div>Filters</div>}
        summaryCards={
          <>
            <SummaryCard label="Total Assets" value="د.ك 1,250.000" color="green" />
            <SummaryCard label="Accounts" value={14} />
          </>
        }
        chart={<div>Assets Chart</div>}
        loading={false}
        hasData={true}
      >
        <table>
          <tbody>
            <tr>
              <td>Cash in Hand</td>
            </tr>
          </tbody>
        </table>
      </ReportPageLayout>,
    )

    expect(screen.getByText('Total Assets')).toBeInTheDocument()
    expect(screen.getByText('د.ك 1,250.000')).toBeInTheDocument()
    expect(screen.getByText('Accounts')).toBeInTheDocument()
    expect(screen.getByText('14')).toBeInTheDocument()
    expect(screen.getByText('Assets Chart')).toBeInTheDocument()
    expect(screen.getByRole('cell', { name: 'Cash in Hand' })).toBeInTheDocument()
    expect(screen.queryByText('Select filters and click Generate to view the report.')).not.toBeInTheDocument()
  })

  it('gates Save button on reportType, currentFilters, and hasData, and Export button on export props', () => {
    const columns = [{ key: 'name', header: 'Name' }]
    const { rerender } = renderWithCompany(
      <ReportPageLayout
        title="Aged Receivables"
        filterBar={<div>Filters</div>}
        reportType="aged-receivables"
        currentFilters={{ asOfDate: '2026-12-04' }}
        exportData={[]}
        exportColumns={columns}
        exportName="aged-receivables"
        hasData={false}
      >
        <div>Rows</div>
      </ReportPageLayout>,
    )

    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export' })).toBeDisabled()

    rerender(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ReportPageLayout
          title="Aged Receivables"
          filterBar={<div>Filters</div>}
          reportType="aged-receivables"
          currentFilters={{ asOfDate: '2026-12-04' }}
          exportData={[{ name: 'Acme' }]}
          exportColumns={columns}
          exportName="aged-receivables"
          hasData={true}
        >
          <div>Rows</div>
        </ReportPageLayout>
      </CompanyContextProvider>,
    )

    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Export' })).toBeEnabled()
  })
})
