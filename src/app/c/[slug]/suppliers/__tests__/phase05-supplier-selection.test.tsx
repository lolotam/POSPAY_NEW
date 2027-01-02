import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import SuppliersPage from '../page'

jest.mock('next-intl', () => {
  const translate = (key: string) => key
  return { useTranslations: () => translate }
})
jest.mock('@/hooks', () => ({
  useCurrency: () => ({ currency: 'KWD' }),
  useRealtimeData: () => undefined,
  usePaginatedData: () => ({
    data: [
      { id: 'a', name: 'Supplier A', balance: '0', isActive: true },
      { id: 'b', name: 'Supplier B', balance: '0', isActive: true },
    ], pagination: { page: 1, pageSize: 25, total: 2, totalPages: 1 }, loading: false,
    search: '', setSearch: jest.fn(), setPage: jest.fn(), setPageSize: jest.fn(), refresh: jest.fn(),
  }),
}))
jest.mock('@/hooks/useFormatting', () => ({ useFormatting: () => ({
  formatMoney: (x: unknown) => String(x), formatDateTime: (x: unknown) => String(x), formatCount: (x: unknown) => String(x),
}) }))
jest.mock('@/hooks/useExport', () => ({ useExport: () => ({ showExportDialog: false, openExport: jest.fn(), closeExport: jest.fn() }) }))
jest.mock('@/hooks/useImport', () => ({ useImport: () => ({ showImportWizard: false, openImport: jest.fn(), closeImport: jest.fn() }) }))
jest.mock('@/components/modals', () => ({ SupplierFormModal: () => null }))
jest.mock('@/components/import-export/ExportDialog', () => ({ ExportDialog: () => null }))
jest.mock('@/components/import-export/ImportWizard', () => ({ ImportWizard: () => null }))
jest.mock('@/components/auth/PermissionGuard', () => ({ PermissionGuard: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
jest.mock('@/components/layout/ListPageLayout', () => ({ ListPageLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
jest.mock('@/components/ui', () => ({
  Pagination: () => null, Field: () => null, StatusBadge: () => null, ConfirmModal: () => null,
  FieldGrid: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SectionCard: ({ children }: { children: React.ReactNode }) => <section>{children}</section>,
  LabelBadge: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  EmptyState: () => null,
  Button: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => <button {...props}>{children}</button>,
}))

const initialFetch = global.fetch
const response = (value: unknown) => ({ ok: true, json: async () => value }) as Response
const pagination = { page: 1, pageSize: 10, total: 0, totalPages: 1 }
afterEach(() => { global.fetch = initialFetch })

it('S024 does not show supplier A purchase history under supplier B after a late response', async () => {
  let releaseA!: (value: Response) => void
  const oldHistory = new Promise<Response>((resolve) => { releaseA = resolve })
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.startsWith('/api/suppliers/a/balance-history')) return oldHistory
    if (url.startsWith('/api/suppliers/b/balance-history')) return response({ supplier: { id: 'b', name: 'Supplier B', currentBalance: '0' }, records: [], pagination })
    if (url.includes('/item-costs?')) return response({ data: [], pagination })
    throw new Error(`Unexpected request: ${url}`)
  }) as jest.Mock
  render(<SuppliersPage />)
  fireEvent.click(screen.getByText('Supplier A'))
  fireEvent.click(screen.getByText('Supplier B'))
  await waitFor(() => expect(screen.getByText('suppliers.noBalanceHistory')).toBeInTheDocument())
  await act(async () => {
    releaseA(response({ supplier: { id: 'a', name: 'Supplier A', currentBalance: '5' }, pagination: { ...pagination, total: 1 }, records: [{ id: 'r1', type: 'purchase', amount: '5', previousBalance: '0', newBalance: '5', createdAt: '2026-01-01', referenceDetails: { purchaseNo: 'PO-A' } }] }))
    await oldHistory
  })
  expect(screen.queryByText('PO-A')).not.toBeInTheDocument()
  expect(screen.getByText('suppliers.noBalanceHistory')).toBeInTheDocument()
})

it('S024 discards supplier A item costs after switching to supplier B', async () => {
  let releaseA!: (value: Response) => void
  const oldCosts = new Promise<Response>(resolve => { releaseA = resolve })
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.startsWith('/api/suppliers/a/item-costs')) return oldCosts
    if (url.startsWith('/api/suppliers/b/item-costs')) return response({ data: [], pagination })
    if (url.includes('/balance-history?')) return response({ records: [], pagination })
    throw new Error(`Unexpected request: ${url}`)
  }) as jest.Mock
  render(<SuppliersPage />)
  fireEvent.click(screen.getByText('Supplier A'))
  fireEvent.click(screen.getByText('Supplier B'))
  await screen.findByText('suppliers.noItemsPurchased')
  await act(async () => {
    releaseA(response({ data: [{ id: 'cost-a', itemName: 'A private item', lastCostPrice: '7', totalPurchasedQty: '1' }], pagination: { ...pagination, total: 1 } }))
    await oldCosts
  })
  expect(screen.queryByText('A private item')).not.toBeInTheDocument()
  expect(screen.getByText('suppliers.noItemsPurchased')).toBeInTheDocument()
})

it('S024 distinguishes failed supplier reads from genuinely empty history and costs', async () => {
  global.fetch = jest.fn(async () => ({ ok: false, status: 503 })) as jest.Mock
  const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {})
  try {
    render(<SuppliersPage />)
    fireEvent.click(screen.getByText('Supplier A'))
    expect(await screen.findByText('suppliers.historyLoadFailed')).toBeInTheDocument()
    expect(await screen.findByText('suppliers.itemCostsLoadFailed')).toBeInTheDocument()
    expect(screen.queryByText('suppliers.noBalanceHistory')).not.toBeInTheDocument()
    expect(screen.queryByText('suppliers.noItemsPurchased')).not.toBeInTheDocument()
  } finally {
    consoleError.mockRestore()
  }
})

it('S024 ignores failed reads belonging to the previously selected supplier', async () => {
  let rejectOld!: (reason: Error) => void
  const oldHistory = new Promise<Response>((_resolve, reject) => { rejectOld = reject })
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.startsWith('/api/suppliers/a/balance-history')) return oldHistory
    if (url.includes('/balance-history?')) return response({ records: [], pagination })
    if (url.includes('/item-costs?')) return response({ data: [], pagination })
    throw new Error(`Unexpected request: ${url}`)
  }) as jest.Mock
  render(<SuppliersPage />)
  fireEvent.click(screen.getByText('Supplier A'))
  fireEvent.click(screen.getByText('Supplier B'))
  await screen.findByText('suppliers.noBalanceHistory')
  await act(async () => { rejectOld(new Error('Old request failed')); await oldHistory.catch(() => undefined) })
  expect(screen.queryByText('suppliers.historyLoadFailed')).not.toBeInTheDocument()
  expect(screen.getByText('suppliers.noBalanceHistory')).toBeInTheDocument()
})

it('S024 keeps the current supplier loading when previous supplier requests finish', async () => {
  let releaseOldHistory!: (value: Response) => void
  let releaseOldCosts!: (value: Response) => void
  let releaseCurrentHistory!: (value: Response) => void
  let releaseCurrentCosts!: (value: Response) => void
  const oldHistory = new Promise<Response>(resolve => { releaseOldHistory = resolve })
  const oldCosts = new Promise<Response>(resolve => { releaseOldCosts = resolve })
  const currentHistory = new Promise<Response>(resolve => { releaseCurrentHistory = resolve })
  const currentCosts = new Promise<Response>(resolve => { releaseCurrentCosts = resolve })
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.startsWith('/api/suppliers/a/balance-history')) return oldHistory
    if (url.startsWith('/api/suppliers/a/item-costs')) return oldCosts
    if (url.startsWith('/api/suppliers/b/balance-history')) return currentHistory
    if (url.startsWith('/api/suppliers/b/item-costs')) return currentCosts
    throw new Error(`Unexpected request: ${url}`)
  }) as jest.Mock
  render(<SuppliersPage />)
  fireEvent.click(screen.getByText('Supplier A'))
  fireEvent.click(screen.getByText('Supplier B'))
  await act(async () => {
    releaseOldHistory(response({ records: [], pagination }))
    releaseOldCosts(response({ data: [], pagination }))
    await Promise.all([oldHistory, oldCosts])
  })
  expect(screen.queryByText('suppliers.noBalanceHistory')).not.toBeInTheDocument()
  expect(screen.queryByText('suppliers.noItemsPurchased')).not.toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  await act(async () => {
    releaseCurrentHistory(response({ records: [], pagination }))
    releaseCurrentCosts(response({ data: [], pagination }))
    await Promise.all([currentHistory, currentCosts])
  })
  expect(await screen.findByText('suppliers.noBalanceHistory')).toBeInTheDocument()
  expect(await screen.findByText('suppliers.noItemsPurchased')).toBeInTheDocument()
})

it('S024 ignores old supplier data whose JSON parsing finishes after selection changes', async () => {
  let releaseJson!: (value: unknown) => void
  const oldJson = new Promise<unknown>(resolve => { releaseJson = resolve })
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.startsWith('/api/suppliers/a/item-costs')) return { ok: true, json: () => oldJson } as Response
    if (url.includes('/item-costs?')) return response({ data: [], pagination })
    if (url.includes('/balance-history?')) return response({ records: [], pagination })
    throw new Error(`Unexpected request: ${url}`)
  }) as jest.Mock
  render(<SuppliersPage />)
  fireEvent.click(screen.getByText('Supplier A'))
  await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining('/api/suppliers/a/item-costs')))
  fireEvent.click(screen.getByText('Supplier B'))
  await screen.findByText('suppliers.noItemsPurchased')
  await act(async () => {
    releaseJson({ data: [{ id: 'old', itemName: 'Old parsed result', lastCostPrice: '7', totalPurchasedQty: '1' }], pagination })
    await oldJson
  })
  expect(screen.queryByText('Old parsed result')).not.toBeInTheDocument()
  expect(screen.getByText('suppliers.noItemsPurchased')).toBeInTheDocument()
})
