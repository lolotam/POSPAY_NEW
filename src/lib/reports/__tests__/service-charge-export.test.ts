/** @jest-environment node */
import ExcelJS from 'exceljs'
import Papa from 'papaparse'
import { exportToCSV, exportToExcel, type ExportColumn } from '../export'

interface CapturedDownload {
  blob: Blob
  filename: string
  href: string
  appended: number
  clicked: number
  removed: number
  revokedUrls: string[]
}

const DAILY_SALES_COLUMNS: ExportColumn[] = [
  { key: 'date', header: 'Date', width: 15 },
  { key: 'totalSales', header: 'Total Sales', format: 'currency', width: 15 },
  { key: 'orderCount', header: 'Orders', format: 'number', width: 10 },
  { key: 'avgOrder', header: 'Avg Order', format: 'currency', width: 15 },
  { key: 'serviceGross', header: 'Service gross', format: 'currency', width: 15 },
  { key: 'serviceReversed', header: 'Service reversed', format: 'currency', width: 15 },
  { key: 'serviceNet', header: 'Service income', format: 'currency', width: 15 },
  { key: 'cash', header: 'Cash', format: 'currency', width: 15 },
]

const SALES_SUMMARY_COLUMNS: ExportColumn[] = [
  { key: 'group', header: 'Period', width: 20 },
  { key: 'totalSales', header: 'Total Sales', format: 'currency', width: 15 },
  { key: 'totalReturns', header: 'Returns', format: 'currency', width: 15 },
  { key: 'netSales', header: 'Net Sales', format: 'currency', width: 15 },
  { key: 'serviceGross', header: 'Service gross', format: 'currency', width: 15 },
  { key: 'serviceReversed', header: 'Service reversed', format: 'currency', width: 15 },
  { key: 'serviceNet', header: 'Service income', format: 'currency', width: 15 },
  { key: 'orderCount', header: 'Orders', format: 'number', width: 10 },
]

function withCurrency(columns: ExportColumn[], currencyCode: string): ExportColumn[] {
  return columns.map((col) => (col.format === 'currency' ? { ...col, currencyCode } : col))
}

interface ExportCase {
  label: string
  reportName: string
  columns: ExportColumn[]
  row: Record<string, unknown>
  expectedCsv: Record<string, string>
  expectedExcel: Record<string, number>
  expectedNumFmt: string
}

const CASES: ExportCase[] = [
  {
    label: 'daily-sales numeric KWD report row',
    reportName: 'Daily Sales',
    columns: withCurrency(DAILY_SALES_COLUMNS, 'KWD'),
    row: {
      date: '2026-12-20',
      totalSales: 10.601,
      orderCount: 1,
      avgOrder: 10.601,
      serviceGross: 1.001,
      serviceReversed: 0.4,
      serviceNet: 0.601,
      cash: 10.601,
    },
    expectedCsv: {
      'Service gross': '1.001',
      'Service reversed': '0.4',
      'Service income': '0.601',
    },
    expectedExcel: {
      'Service gross': 1.001,
      'Service reversed': 0.4,
      'Service income': 0.601,
    },
    expectedNumFmt: '#,##0.000',
  },
  {
    label: 'sales-summary numeric KWD report row',
    reportName: 'Sales Summary',
    columns: withCurrency(SALES_SUMMARY_COLUMNS, 'KWD'),
    row: {
      group: '2026-12-20',
      totalSales: 11.001,
      totalReturns: 4.4,
      netSales: 6.601,
      serviceGross: 1.001,
      serviceReversed: 0.4,
      serviceNet: 0.601,
      orderCount: 1,
    },
    expectedCsv: {
      'Service gross': '1.001',
      'Service reversed': '0.4',
      'Service income': '0.601',
    },
    expectedExcel: {
      'Service gross': 1.001,
      'Service reversed': 0.4,
      'Service income': 0.601,
    },
    expectedNumFmt: '#,##0.000',
  },
  {
    label: 'sales-summary 3-decimal KWD string values',
    reportName: 'Sales Summary',
    columns: withCurrency(SALES_SUMMARY_COLUMNS, 'KWD'),
    row: {
      group: '2026-12-20',
      totalSales: '11.001',
      totalReturns: '4.400',
      netSales: '6.601',
      serviceGross: '1.001',
      serviceReversed: '0.400',
      serviceNet: '0.601',
      orderCount: 1,
    },
    expectedCsv: {
      'Service gross': '1.001',
      'Service reversed': '0.400',
      'Service income': '0.601',
    },
    expectedExcel: {
      'Service gross': 1.001,
      'Service reversed': 0.4,
      'Service income': 0.601,
    },
    expectedNumFmt: '#,##0.000',
  },
  {
    label: 'sales-summary numeric AED report row',
    reportName: 'Sales Summary',
    columns: withCurrency(SALES_SUMMARY_COLUMNS, 'AED'),
    row: {
      group: '2026-12-20',
      totalSales: 11,
      totalReturns: 4.4,
      netSales: 6.6,
      serviceGross: 1,
      serviceReversed: 0.4,
      serviceNet: 0.6,
      orderCount: 1,
    },
    expectedCsv: {
      'Service gross': '1',
      'Service reversed': '0.4',
      'Service income': '0.6',
    },
    expectedExcel: {
      'Service gross': 1,
      'Service reversed': 0.4,
      'Service income': 0.6,
    },
    expectedNumFmt: '#,##0.00',
  },
  {
    label: 'sales-summary compatibility row without currencyCode',
    reportName: 'Sales Summary',
    columns: SALES_SUMMARY_COLUMNS,
    row: {
      group: '2026-12-20',
      totalSales: 11.001,
      totalReturns: 4.4,
      netSales: 6.601,
      serviceGross: 1.001,
      serviceReversed: 0.4,
      serviceNet: 0.601,
      orderCount: 1,
    },
    expectedCsv: {
      'Service gross': '1.001',
      'Service reversed': '0.4',
      'Service income': '0.601',
    },
    expectedExcel: {
      'Service gross': 1.001,
      'Service reversed': 0.4,
      'Service income': 0.601,
    },
    expectedNumFmt: '#,##0.00',
  },
]

const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
const originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')

let captured: CapturedDownload | null = null

beforeEach(() => {
  captured = null
  const state: Omit<CapturedDownload, 'blob'> = {
    filename: '',
    href: '',
    appended: 0,
    clicked: 0,
    removed: 0,
    revokedUrls: [],
  }
  const fakeLink = {
    href: '',
    download: '',
    click() {
      state.clicked += 1
      state.href = this.href
      state.filename = this.download
    },
  }
  const fakeDocument = {
    createElement(tag: string) {
      if (tag !== 'a') throw new Error('Unexpected element: ' + tag)
      return fakeLink
    },
    body: {
      appendChild() {
        state.appended += 1
      },
      removeChild() {
        state.removed += 1
      },
    },
  }
  Object.defineProperty(globalThis, 'document', {
    value: fakeDocument,
    configurable: true,
    writable: true,
  })
  Object.defineProperty(URL, 'createObjectURL', {
    value: (blob: Blob) => {
      captured = { ...state, blob }
      return 'blob:memory-capture'
    },
    configurable: true,
    writable: true,
  })
  Object.defineProperty(URL, 'revokeObjectURL', {
    value: (url: string) => {
      state.revokedUrls.push(url)
      if (captured) captured.revokedUrls = state.revokedUrls
    },
    configurable: true,
    writable: true,
  })
  // Mirror anchor counters onto the captured record after createObjectURL.
  fakeLink.click = function () {
    state.clicked += 1
    state.href = this.href
    state.filename = this.download
    if (captured) {
      captured.clicked = state.clicked
      captured.href = state.href
      captured.filename = state.filename
    }
  }
  fakeDocument.body.appendChild = () => {
    state.appended += 1
    if (captured) captured.appended = state.appended
  }
  fakeDocument.body.removeChild = () => {
    state.removed += 1
    if (captured) captured.removed = state.removed
  }
})

afterEach(() => {
  if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument)
  else Reflect.deleteProperty(globalThis, 'document')
  if (originalCreateObjectURL) Object.defineProperty(URL, 'createObjectURL', originalCreateObjectURL)
  else Reflect.deleteProperty(URL, 'createObjectURL')
  if (originalRevokeObjectURL) Object.defineProperty(URL, 'revokeObjectURL', originalRevokeObjectURL)
  else Reflect.deleteProperty(URL, 'revokeObjectURL')
})

function requireDownload(expectedFilename: string): CapturedDownload {
  if (!captured) throw new Error('No export blob was captured')
  expect(captured.filename).toBe(expectedFilename)
  expect(captured.href).toBe('blob:memory-capture')
  expect(captured.appended).toBe(1)
  expect(captured.clicked).toBe(1)
  expect(captured.removed).toBe(1)
  expect(captured.revokedUrls).toEqual(['blob:memory-capture'])
  return captured
}

describe('service charge report export precision (AC-043/FR-028)', () => {
  it.each(CASES)('preserves service charge amounts in CSV for $label', async ({ reportName, columns, row, expectedCsv }) => {
    exportToCSV([row], columns, reportName)
    const download = requireDownload(`${reportName}.csv`)
    expect(download.blob.type).toBe('text/csv;charset=utf-8;')

    const bytes = new Uint8Array(await download.blob.arrayBuffer())
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf])

    const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(3))
    expect(content.startsWith('\uFEFF')).toBe(false)
    const parsed = Papa.parse<Record<string, string>>(content, { header: true })
    expect(parsed.errors).toEqual([])
    expect(parsed.meta.fields).toEqual(columns.map((col) => col.header))
    expect(parsed.data).toHaveLength(1)
    for (const [header, expectedText] of Object.entries(expectedCsv)) {
      expect(parsed.data[0][header]).toBe(expectedText)
      expect(Number(parsed.data[0][header])).toBe(Number(expectedText))
    }
  })

  it.each(CASES)('preserves numeric service amounts in XLSX with expected display format $expectedNumFmt for $label', async ({
    reportName,
    columns,
    row,
    expectedExcel,
    expectedNumFmt,
  }) => {
    await exportToExcel([row], columns, reportName)
    const download = requireDownload(`${reportName}.xlsx`)
    expect(download.blob.type).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )

    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(await download.blob.arrayBuffer())
    const sheet = workbook.getWorksheet(reportName)
    if (!sheet) throw new Error(`Missing worksheet: ${reportName}`)

    const columnIndexByHeader = new Map<string, number>()
    sheet.getRow(1).eachCell((cell, colNumber) => {
      columnIndexByHeader.set(String(cell.value ?? ''), colNumber)
    })

    for (const [header, expectedValue] of Object.entries(expectedExcel)) {
      const colIndex = columnIndexByHeader.get(header)
      if (!colIndex) throw new Error(`Missing column header: ${header}`)
      const cell = sheet.getRow(2).getCell(colIndex)
      expect(typeof cell.value).toBe('number')
      expect(cell.value).toBe(expectedValue)
      expect(cell.numFmt ?? sheet.getColumn(colIndex).numFmt).toBe(expectedNumFmt)
    }
  })
})
