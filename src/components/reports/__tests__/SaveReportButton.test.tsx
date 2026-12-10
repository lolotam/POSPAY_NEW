import { fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'
import { SaveReportButton } from '@/components/reports/SaveReportButton'
import { toast } from '@/components/ui/toast'

jest.mock('@/components/ui/toast', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
  },
}))

describe('SaveReportButton', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = jest.fn()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('opens popover on click with submit disabled until a non-empty name is entered', async () => {
    const user = userEvent.setup({ delay: null })

    renderWithIntl(
      <SaveReportButton
        reportType="aged-payables"
        currentFilters={{ asOfDate: '2026-12-04' }}
      />,
    )

    expect(screen.queryByText('Save Report Filters')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(screen.getByText('Save Report Filters')).toBeInTheDocument()
    const nameInput = screen.getByPlaceholderText('Report name...')
    expect(nameInput).toHaveValue('')

    const saveButtons = screen.getAllByRole('button', { name: 'Save' })
    const submitBtn = saveButtons[1]
    expect(submitBtn).toBeDisabled()

    await user.type(nameInput, '   ')
    expect(submitBtn).toBeDisabled()

    await user.type(nameInput, 'Q4 Payables')
    expect(submitBtn).toBeEnabled()
  })

  it('submits trimmed name, reportType, and currentFilters to POST /api/saved-reports and resets on success', async () => {
    const user = userEvent.setup({ delay: null })
    ;(global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({ id: 'rep-1' }),
    })

    const filters = { asOfDate: '2026-12-04', supplierId: 'sup-1' }

    renderWithIntl(
      <SaveReportButton
        reportType="aged-payables"
        currentFilters={filters}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Save' }))
    const nameInput = screen.getByPlaceholderText('Report name...')
    await user.type(nameInput, '  December Payables  ')

    const submitBtn = screen.getAllByRole('button', { name: 'Save' })[1]
    await user.click(submitBtn)

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/saved-reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'December Payables',
          reportType: 'aged-payables',
          filters,
        }),
      })
    })

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('Report saved successfully')
      expect(screen.queryByText('Save Report Filters')).not.toBeInTheDocument()
    })

    // Reopen to verify input was cleared after successful save
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByPlaceholderText('Report name...')).toHaveValue('')
  })

  it('submits when pressing Enter in the name input and disables Save while request is in flight', async () => {
    const user = userEvent.setup({ delay: null })
    let resolveFetch!: (value: Response) => void
    ;(global.fetch as jest.Mock).mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve
        }),
    )

    renderWithIntl(
      <SaveReportButton
        reportType="trial-balance"
        currentFilters={{ period: '2026-12' }}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Save' }))
    const nameInput = screen.getByPlaceholderText('Report name...')
    await user.type(nameInput, 'Year End TB{Enter}')

    expect(global.fetch).toHaveBeenCalledTimes(1)
    const submitBtn = screen.getAllByRole('button', { name: 'Save' })[1]
    expect(submitBtn).toBeDisabled()
    // While saving: Cancel, the outer Save toggle and outside clicks cannot close it; Enter does not resend
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    expect(screen.getAllByRole('button', { name: 'Save' })[0]).toBeDisabled()
    await user.type(nameInput, '{Enter}')
    expect(global.fetch).toHaveBeenCalledTimes(1)
    fireEvent.mouseDown(document.body)
    expect(screen.getByText('Save Report Filters')).toBeInTheDocument()

    resolveFetch({ ok: true, status: 200, json: async () => ({}) } as Response)

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('Report saved successfully')
    })
  })

  it('shows error toast and keeps popover open on non-OK API response', async () => {
    const user = userEvent.setup({ delay: null })
    ;(global.fetch as jest.Mock).mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({ error: 'Server error' }),
    })

    renderWithIntl(
      <SaveReportButton
        reportType="profit-and-loss"
        currentFilters={{ startDate: '2026-01-01' }}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Save' }))
    await user.type(screen.getByPlaceholderText('Report name...'), 'Annual P&L')
    await user.click(screen.getAllByRole('button', { name: 'Save' })[1])

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Failed to save report')
    })

    expect(screen.getByText('Save Report Filters')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('Report name...')).toHaveValue('Annual P&L')
    expect(screen.getAllByRole('button', { name: 'Save' })[1]).toBeEnabled()
  })

  it('shows error toast on network failure and re-enables Save button', async () => {
    const user = userEvent.setup({ delay: null })
    ;(global.fetch as jest.Mock).mockRejectedValue(new Error('Network down'))

    renderWithIntl(
      <SaveReportButton
        reportType="balance-sheet"
        currentFilters={{ asOfDate: '2026-12-04' }}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Save' }))
    await user.type(screen.getByPlaceholderText('Report name...'), 'Snapshot BS')
    await user.click(screen.getAllByRole('button', { name: 'Save' })[1])

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Error saving report')
    })

    expect(screen.getByText('Save Report Filters')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Save' })[1]).toBeEnabled()
  })

  it('closes popover on Cancel or clicking outside without calling fetch', async () => {
    const user = userEvent.setup({ delay: null })

    renderWithIntl(
      <div>
        <span>Outside Area</span>
        <SaveReportButton
          reportType="balance-sheet"
          currentFilters={{}}
        />
      </div>,
    )

    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByText('Save Report Filters')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByText('Save Report Filters')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByText('Save Report Filters')).toBeInTheDocument()

    fireEvent.mouseDown(screen.getByText('Outside Area'))
    expect(screen.queryByText('Save Report Filters')).not.toBeInTheDocument()
    expect(global.fetch).not.toHaveBeenCalled()
  })
})
