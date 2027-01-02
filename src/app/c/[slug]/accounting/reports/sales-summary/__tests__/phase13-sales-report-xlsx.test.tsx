import { act, fireEvent, renderHook, screen, waitFor } from '@testing-library/react'
import ExcelJS from 'exceljs'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider } from '@/components/providers/CompanyContextProvider'
import { reply } from '@/components/attendance/test-support'
import { useSelectedBranch } from '@/hooks/useSelectedBranch'
import Summary from '../page'
import Items from '../../sales-by-item/page'
import Customers from '../../sales-by-customer/page'
import Staff from '../../sales-by-staff/page'
import Daily from '../../daily-sales/page'
import Collections from '../../payment-collection/page'
import fixture from './phase13-sales-report-d1.json'

jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: null, status: 'unauthenticated' }) }))
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }), useParams: () => ({ slug: 'p13' }) }))
jest.mock('@/components/i18n/FormattingClockProvider', () => ({ useFormattingClock: () => new Date('2026-12-31T12:00:00Z') }))
jest.mock('@/components/workspace/charts/BarChart', () => () => null)
jest.mock('@/components/workspace/charts/PieChart', () => () => null)

const original = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
const create = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
const revoke = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
const files: Blob[] = []
beforeAll(() => {
  Element.prototype.getAnimations = () => []
  globalThis.CSS = { ...globalThis.CSS, supports: () => false } as typeof CSS
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: (file: Blob) => { files.push(file); return 'blob:report' } })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: jest.fn() })
})
afterEach(() => {
  files.length = 0
  jest.restoreAllMocks()
  if (original) Object.defineProperty(globalThis, 'fetch', original)
  else Reflect.deleteProperty(globalThis, 'fetch')
})
afterAll(() => {
  if (create) Object.defineProperty(URL, 'createObjectURL', create)
  else Reflect.deleteProperty(URL, 'createObjectURL')
  if (revoke) Object.defineProperty(URL, 'revokeObjectURL', revoke)
  else Reflect.deleteProperty(URL, 'revokeObjectURL')
})

const cases = [
  { name: 'sales-summary', Page: Summary, columns: [2, 3, 4], values: [[10, 2, 8]] },
  { name: 'sales-by-item', Page: Items, columns: [5, 6], values: [[8, 8], [2, 2]] },
  { name: 'sales-by-customer', Page: Customers, columns: [3, 4], values: [[10, 10]] },
  { name: 'sales-by-staff', Page: Staff, columns: [6, 7, 8], values: [[8, 0, 8], [2, -2, 0]] },
  { name: 'daily-sales', Page: Daily, columns: [2, 4, 8], values: [[10, 10, 10]] },
  { name: 'payment-collection', Page: Collections, columns: [2], values: [[10]] },
] as const

it.each(cases)('$name: the actual workbook preserves numeric cells and displays KWD to three places', async ({ name, Page, columns, values }) => {
  const id = `p13-workbook-${name}`
  const driver = renderHook(() => useSelectedBranch(id))
  act(() => driver.result.current.setBranchId(fixture.branch))
  globalThis.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new URL(String(input), window.location.origin)
    if ((init?.method ?? 'GET') !== 'GET' || request.pathname !== `/api/reports/${name}` ||
      request.searchParams.get('branchId') !== fixture.branch || request.searchParams.get('fromDate') !== fixture.date ||
      request.searchParams.get('toDate') !== fixture.date) throw new Error('Unexpected request')
    return reply(fixture.reports[name])
  })
  const clicked = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  const { container } = renderWithIntl(<CompanyContextProvider value={{ tenantId: id, tenantName: 'Test salon', tenantSlug: 'p13',
    currency: 'KWD', timezone: fixture.zone, dateFormat: 'DD/MM/YYYY', timeFormat: '24h', businessType: 'salon', role: 'owner', isOwner: true }}>
    <Page />
  </CompanyContextProvider>)
  for (const field of container.querySelectorAll('input[type=date]')) fireEvent.change(field, { target: { value: fixture.date } })
  fireEvent.click(screen.getByRole('button', { name: 'Generate' }))
  await screen.findByRole('table')
  fireEvent.click(screen.getByRole('button', { name: 'Export' }))
  fireEvent.click(screen.getByRole('button', { name: 'Excel (.xlsx)' }))
  await waitFor(() => expect(clicked).toHaveBeenCalledTimes(1), { timeout: 5000 })
  expect(files).toHaveLength(1)
  const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error)
    reader.onload = () => resolve(reader.result as ArrayBuffer)
    reader.readAsArrayBuffer(files[0])
  })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(bytes)
  const [sheet] = workbook.worksheets
  expect(sheet.rowCount).toBe(values.length + 1)
  const cells = values.map((_, i) => columns.map(col => sheet.getRow(i + 2).getCell(col)))
  expect(cells.map(row => row.map(cell => cell.value))).toEqual(values)
  expect([...new Set(cells.flat().map(cell => cell.numFmt))]).toEqual(['#,##0.000'])
}, 10000)
