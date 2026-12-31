import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { TextDecoder, TextEncoder } from 'node:util'
import { setImmediate, clearImmediate } from 'node:timers'
import type { ReactNode } from 'react'

let mockCurrency = 'KWD'
jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
jest.mock('@/components/pospay/CompanyScopeGuard', () => ({
  CompanyScopeGuard: ({ children }: { children: ReactNode }) => children,
}))
jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompany: () => ({ tenantSlug: 'ex1', currency: mockCurrency }),
}))
jest.mock('@/hooks', () => ({ useCurrency: () => ({ currency: mockCurrency }) }))
jest.mock('@/hooks/useMoneyLocale', () => ({ useMoneyLocale: () => 'en-US' }))
jest.mock('@/hooks/useFormatting', () => ({ useFormatting: () => ({}) }))
jest.mock('@/components/ui/toast', () => ({ toast: { error: jest.fn() } }))

const originalFetch = globalThis.fetch
const createUrl = jest.fn((_blob: Blob) => 'blob:ex1-xlsx')
const revokeUrl = jest.fn()

beforeAll(() => {
  Object.assign(globalThis, { TextDecoder, TextEncoder, setImmediate, clearImmediate })
  Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: revokeUrl })
})
afterEach(() => {
  globalThis.fetch = originalFetch
  jest.restoreAllMocks()
  jest.clearAllMocks()
})

async function workbookFor(name: string, value: number) {
  const ExcelJS = await import('exceljs')
  const trial = name === 'Trial Balance'
  const Page = trial
    ? (await import('@/app/c/[slug]/accounting/reports/trial-balance/page')).default
    : (await import('@/app/c/[slug]/accounting/reports/profit-and-loss/page')).default
  const account = { accountName: 'Sales', accountNumber: '4100' }
  const totals = { openingDebit: 0, openingCredit: 0, periodDebit: value, periodCredit: value, closingDebit: value, closingCredit: value }
  const report = trial ? {
    rows: [
      { accountName: 'Cash', accountNumber: '1100', ...totals, periodCredit: 0, closingCredit: 0 },
      { ...account, ...totals, periodDebit: 0, closingDebit: 0 },
    ], totals,
  } : {
    income: [{ ...account, amount: value }], expenses: [], totalIncome: value, totalExpenses: 0, netProfitLoss: value,
  }
  globalThis.fetch = jest.fn(async input => ({
    ok: true, json: async () => String(input).includes('cost-centers') ? [] : report,
  } as Response))
  const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  const { container } = render(<Page />)
  const dates = container.querySelectorAll('input[type="date"]')
  fireEvent.change(dates[0], { target: { value: '2026-12-01' } })
  fireEvent.change(dates[1], { target: { value: '2026-12-31' } })
  fireEvent.click(screen.getByRole('button', { name: 'filters.generate' }))
  fireEvent.click(await screen.findByRole('button', { name: 'export.label' }))
  fireEvent.click(screen.getByRole('button', { name: 'export.excel' }))
  await waitFor(() => expect(click).toHaveBeenCalledTimes(1), { timeout: 10000 })
  expect(revokeUrl).toHaveBeenCalledWith('blob:ex1-xlsx')
  const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as ArrayBuffer)
    reader.onerror = () => reject(reader.error)
    reader.readAsArrayBuffer(createUrl.mock.calls[0][0])
  })
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(bytes)
  const sheet = book.getWorksheet(name)
  if (!sheet) throw new Error(`Missing sheet ${name}`)
  return sheet
}

describe.each(['Trial Balance', 'Profit and Loss'])('EX1 %s via ReportExportButton', name => {
  it.each([
    { currency: 'KWD', value: 1.235, format: '#,##0.000' },
    { currency: 'SAR', value: 1.23, format: '#,##0.00' },
  ])('retains the numeric amount and displays $currency precision in the downloaded XLSX', async ({ currency, value, format }) => {
    mockCurrency = currency
    const sheet = await workbookFor(name, value)
    const trial = name === 'Trial Balance'
    const addresses = trial ? ['C2', 'D3', 'E2', 'F3', 'G2', 'H3'] : ['D2', 'D3', 'D5']
    const cells = addresses.map(address => sheet.getCell(address))
    expect(cells.map(cell => cell.value)).toEqual(trial ? [0, 0, value, value, value, value] : [value, value, value])
    expect(cells.map(cell => cell.numFmt)).toEqual(addresses.map(() => format))
  }, 30000)
})
