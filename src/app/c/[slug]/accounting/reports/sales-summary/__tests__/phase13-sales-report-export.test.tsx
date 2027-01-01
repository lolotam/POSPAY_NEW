import { act, fireEvent, renderHook, screen, waitFor } from '@testing-library/react'
import Papa from 'papaparse'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider } from '@/components/providers/CompanyContextProvider'
import { reply } from '@/components/attendance/test-support'
import { useSelectedBranch } from '@/hooks/useSelectedBranch'
import reportsEn from '../../../../../../../../messages/en/reports.json'
import reportsAr from '../../../../../../../../messages/ar/reports.json'
import salesEn from '../../../../../../../../messages/en/sales.json'
import salesAr from '../../../../../../../../messages/ar/sales.json'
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
const pages = { 'sales-summary': Summary, 'sales-by-item': Items, 'sales-by-customer': Customers,
  'sales-by-staff': Staff, 'daily-sales': Daily, 'payment-collection': Collections }
const empty = { 'sales-summary': { groupLabel: 'Date', summary: { totalSales: 0, totalReturns: 0, netSales: 0, avgOrderValue: 0 }, data: [] },
  'sales-by-item': [], 'sales-by-customer': [], 'sales-by-staff': { data: [] }, 'daily-sales': [], 'payment-collection': { data: [], grandTotal: 0 } }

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

async function csv(blob: Blob) {
  const text = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error)
    reader.onload = () => resolve(String(reader.result))
    reader.readAsText(blob)
  })
  const parsed = Papa.parse<string[]>(text.replace(/^\uFEFF/, ''), { skipEmptyLines: true })
  expect(parsed.errors).toEqual([])
  return parsed.data
}

describe.each([['en', reportsEn, salesEn], ['ar', reportsAr, salesAr]] as const)('S073–078 %s D1 cash-return presentation', (locale, t, sales) => {
  it.each(Object.keys(pages) as (keyof typeof pages)[])('%s: exports the scoped visible rows, then retires them on an empty day', async name => {
    const id = `p13-${name}-${locale}`
    const Page = pages[name]
    const driver = renderHook(() => useSelectedBranch(id))
    act(() => driver.result.current.setBranchId(fixture.branch))
    const calls: string[] = []
    const emptyDay = '2027-01-01'
    globalThis.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new URL(String(input), window.location.origin)
      calls.push(request.pathname + request.search)
      if ((init?.method ?? 'GET') !== 'GET' || request.pathname !== `/api/reports/${name}`) throw new Error('Unexpected request')
      return reply(request.searchParams.get('fromDate') === emptyDay ? empty[name] : fixture.reports[name])
    })
    const clicked = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const { container } = renderWithIntl(<CompanyContextProvider value={{ tenantId: id, tenantName: 'Test salon', tenantSlug: 'p13',
      currency: 'KWD', timezone: fixture.zone, dateFormat: 'DD/MM/YYYY', timeFormat: '24h', businessType: 'salon', role: 'owner', isOwner: true }}>
      <div dir={locale === 'ar' ? 'rtl' : 'ltr'}><Page /></div>
    </CompanyContextProvider>, { locale })
    const generate = async (date: string) => {
      if (name === 'sales-summary') {
        if (date === emptyDay) for (const label of [t.common.filters.toDate, t.common.filters.fromDate]) {
          const field = screen.getByLabelText(label, { selector: 'input' })
          fireEvent.focus(field)
          fireEvent.input(field, { target: { value: '01/01/2027' } })
          fireEvent.blur(field)
        }
      } else {
        const fields = container.querySelectorAll('input[type=date]')
        expect(fields).toHaveLength(2)
        for (const field of fields) fireEvent.change(field, { target: { value: date } })
      }
      const label = name === 'sales-by-staff' ? sales.salesByStaff.generate : t.common.filters.generate
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: label })) })
      const group = name === 'sales-summary' ? '&groupBy=day' : ''
      expect(calls.at(-1)).toBe(`/api/reports/${name}?fromDate=${date}&toDate=${date}${group}&branchId=east`)
    }
    await generate(fixture.date)
    const table = await screen.findByRole('table')
    const visible = Array.from(table.querySelectorAll('tbody tr'), row => Array.from(row.querySelectorAll('td'), cell =>
      cell.textContent?.replace(/\p{Bidi_Control}/gu, '').trim() ?? ''))
    const exportButton = () => screen.queryByRole('button', { name: t.shell.export.label })
    fireEvent.click(exportButton()!)
    fireEvent.click(screen.getByRole('button', { name: t.shell.export.csv }))
    expect(clicked).toHaveBeenCalledTimes(1)
    expect(files).toHaveLength(1)
    const [headers, ...rows] = await csv(files[0])
    expect(rows).toHaveLength(visible.length)
    expect(headers).toHaveLength(visible[0].length)
    switch (name) {
      case 'sales-summary':
        expect(visible[0].slice(1, 4)).toEqual(['10.000', '2.000', '8.000'].map(value => expect.stringContaining(value)))
        expect(rows).toEqual([[fixture.date, '10', '2', '8', '0', '0', '0', '1']])
        break
      case 'sales-by-item':
        expect(visible.map(row => [row[0], row[2], row[3]])).toEqual([['Service', '1', '-'], ['Shampoo', '1', '-1']])
        expect(visible[0][4]).toContain('8.000')
        expect(rows.map(row => [row[0], row[2], row[3]])).toEqual([['Service', '1', '0'], ['Shampoo', '1', '-1']])
        expect(rows[0][4]).toBe('8')
        break
      case 'sales-by-customer':
        expect(visible[0][0]).toBe('Customer')
        expect(visible[0][2]).toContain('10.000')
        expect(rows).toEqual([['Customer', '1', '10', '10', fixture.reports[name][0].lastOrderDate]])
        break
      case 'sales-by-staff':
        expect(visible.map(row => row[0])).toEqual(['Performer', sales.salesByStaff.notAssigned])
        expect(visible[0][7]).toContain('8.000')
        expect(visible[1][7]).toContain('0.000')
        expect(rows).toEqual([['Performer', '1', '0', '1', '0', '8.000', '0.000', '8.000'],
          [sales.salesByStaff.notAssigned, '1', '1', '1', '-1', '2.000', '-2.000', '0.000']])
        break
      case 'daily-sales':
        expect(visible[0][0]).toBe(fixture.date)
        expect(visible[0][3]).toContain('10.000')
        expect(headers.at(-1)).toBe(t.common.paymentMethods.cash)
        expect(rows).toEqual([[fixture.date, '10', '1', '10', '0', '0', '0', '10']])
        break
      case 'payment-collection':
        expect(visible[0][0]).toBe(t.common.paymentMethods.cash)
        expect(visible[0][1]).toContain('10.000')
        expect(rows).toEqual([[t.common.paymentMethods.cash, '10', '1', '100.00%']])
        break
    }
    await generate(emptyDay)
    await waitFor(() => expect(container.querySelectorAll('tbody tr')).toHaveLength(0))
    expect(exportButton()?.matches(':enabled') ?? false).toBe(false)
    expect(calls).toHaveLength(2)
    expect(files).toHaveLength(1)
  })
})
