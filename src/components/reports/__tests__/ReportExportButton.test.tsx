import { fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'
import { ReportExportButton } from '@/components/reports/ReportExportButton'
import { exportToExcel, exportToCSV, exportToPrint, type ExportColumn } from '@/lib/reports/export'

jest.mock('@/lib/reports/export', () => ({
  exportToExcel: jest.fn(),
  exportToCSV: jest.fn(),
  exportToPrint: jest.fn(),
}))

const COLUMNS: ExportColumn[] = [
  { key: 'name', header: 'Account' },
  { key: 'balance', header: 'Balance', format: 'currency' },
]

const ROWS = [
  { name: 'Cash', balance: 150.25 },
  { name: 'Sales', balance: 420.5 },
]

describe('ReportExportButton', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(exportToExcel as jest.Mock).mockResolvedValue(undefined)
  })

  it('disables Export button when data is empty and does not open menu', async () => {
    const user = userEvent.setup({ delay: null })

    renderWithIntl(
      <ReportExportButton
        data={[]}
        columns={COLUMNS}
        reportName="trial-balance"
        printElementId="report-content"
      />,
    )

    const exportBtn = screen.getByRole('button', { name: 'Export' })
    expect(exportBtn).toBeDisabled()

    await user.click(exportBtn)
    expect(screen.queryByRole('button', { name: 'Excel (.xlsx)' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'CSV (.csv)' })).not.toBeInTheDocument()
  })

  it('opens dropdown options and only shows Print / PDF when printElementId is provided', async () => {
    const user = userEvent.setup({ delay: null })

    const { rerender } = renderWithIntl(
      <ReportExportButton
        data={ROWS}
        columns={COLUMNS}
        reportName="trial-balance"
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Export' }))
    expect(screen.getByRole('button', { name: 'Excel (.xlsx)' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'CSV (.csv)' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Print / PDF' })).not.toBeInTheDocument()

    rerender(
      <ReportExportButton
        data={ROWS}
        columns={COLUMNS}
        reportName="trial-balance"
        printElementId="report-content"
      />,
    )

    expect(screen.getByRole('button', { name: 'Print / PDF' })).toBeInTheDocument()
  })

  it('calls exportToExcel with data, columns, reportName, disables while exporting, then closes dropdown', async () => {
    const user = userEvent.setup({ delay: null })
    let resolveExcel!: () => void
    ;(exportToExcel as jest.Mock).mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveExcel = resolve
        }),
    )

    renderWithIntl(
      <ReportExportButton
        data={ROWS}
        columns={COLUMNS}
        reportName="trial-balance"
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Export' }))
    const excelBtn = screen.getByRole('button', { name: 'Excel (.xlsx)' })
    await user.click(excelBtn)

    expect(exportToExcel).toHaveBeenCalledTimes(1)
    expect(exportToExcel).toHaveBeenCalledWith(ROWS, COLUMNS, 'trial-balance')
    expect(excelBtn).toBeDisabled()

    resolveExcel()

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Excel (.xlsx)' })).not.toBeInTheDocument()
    })
  })

  it('calls exportToCSV with data, columns, and reportName and closes dropdown', async () => {
    const user = userEvent.setup({ delay: null })

    renderWithIntl(
      <ReportExportButton
        data={ROWS}
        columns={COLUMNS}
        reportName="aged-payables"
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Export' }))
    await user.click(screen.getByRole('button', { name: 'CSV (.csv)' }))

    expect(exportToCSV).toHaveBeenCalledTimes(1)
    expect(exportToCSV).toHaveBeenCalledWith(ROWS, COLUMNS, 'aged-payables')
    expect(screen.queryByRole('button', { name: 'CSV (.csv)' })).not.toBeInTheDocument()
  })

  it('calls exportToPrint with printElementId and closes dropdown', async () => {
    const user = userEvent.setup({ delay: null })

    renderWithIntl(
      <ReportExportButton
        data={ROWS}
        columns={COLUMNS}
        reportName="aged-payables"
        printElementId="report-content"
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Export' }))
    await user.click(screen.getByRole('button', { name: 'Print / PDF' }))

    expect(exportToPrint).toHaveBeenCalledTimes(1)
    expect(exportToPrint).toHaveBeenCalledWith('report-content')
    expect(screen.queryByRole('button', { name: 'Print / PDF' })).not.toBeInTheDocument()
  })

  it('closes dropdown when clicking outside', async () => {
    const user = userEvent.setup({ delay: null })

    renderWithIntl(
      <div>
        <span>Outside Area</span>
        <ReportExportButton
          data={ROWS}
          columns={COLUMNS}
          reportName="aged-payables"
        />
      </div>,
    )

    await user.click(screen.getByRole('button', { name: 'Export' }))
    expect(screen.getByRole('button', { name: 'CSV (.csv)' })).toBeInTheDocument()

    fireEvent.mouseDown(screen.getByText('Outside Area'))
    expect(screen.queryByRole('button', { name: 'CSV (.csv)' })).not.toBeInTheDocument()
  })
})
