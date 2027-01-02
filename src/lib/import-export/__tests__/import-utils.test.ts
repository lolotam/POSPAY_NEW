/** @jest-environment node */

import ExcelJS from 'exceljs'
import {
  checkImportFileType,
  checkImportUpload,
  ImportFileError,
  mapColumns,
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_ROWS,
  parseXlsx,
  validateRows,
} from '../import-utils'
import { ENTITY_CONFIGS, getEntityConfig, getImportFields } from '../entity-config'
import { generateTemplate, XLSX_TEMPLATE_INSTRUCTION_COLOR } from '../export-utils'
import { oleWithStreams } from '@/test-utils/file-fixtures'

async function workbookToArrayBuffer(workbook: ExcelJS.Workbook): Promise<ArrayBuffer> {
  const raw = await workbook.xlsx.writeBuffer()
  if (raw instanceof ArrayBuffer) {
    return raw
  }
  const view = new Uint8Array(raw)
  return view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength)
}

describe('import-utils', () => {
  describe('checkImportUpload', () => {
    test.each<{
      label: string
      file: { name: string; size: number }
      expectedStatus: number | null
      expectedErrorSubstring?: string
    }>([
      {
        label: 'oversized file returns 413',
        file: { name: 'a.xlsx', size: MAX_IMPORT_FILE_BYTES + 1 },
        expectedStatus: 413,
      },
      {
        label: 'exact max-size xlsx returns null',
        file: { name: 'a.xlsx', size: MAX_IMPORT_FILE_BYTES },
        expectedStatus: null,
      },
      {
        label: 'uppercase .XLS file returns 400 mentioning .xls',
        file: { name: 'OLD.XLS', size: 1024 },
        expectedStatus: 400,
        expectedErrorSubstring: '.xls',
      },
      {
        label: 'small .csv file returns null',
        file: { name: 'a.csv', size: 256 },
        expectedStatus: null,
      },
    ])('$label', ({ file, expectedStatus, expectedErrorSubstring }) => {
      const result = checkImportUpload(file)
      if (expectedStatus === null) {
        expect(result).toBeNull()
      } else {
        expect(result).not.toBeNull()
        expect(result?.status).toBe(expectedStatus)
        if (expectedErrorSubstring) {
          expect(result?.error.toLowerCase()).toContain(expectedErrorSubstring)
        }
      }
    })
  })

  describe('checkImportFileType', () => {
    it('accepts a real CSV', () => {
      const csv = new TextEncoder().encode('name,sku\nWidget,W-1\n')
      const result = checkImportFileType({ name: 'items.csv', type: 'text/csv' }, csv)
      expect(result).toBeNull()
    })

    test.each(['items.csv', '.csv'])(
      'refuses an XLSX spreadsheet named "%s"',
      async (fileName) => {
        const workbook = new ExcelJS.Workbook()
        workbook.addWorksheet('Sheet1').addRow(['name', 'sku'])
        const buffer = await workbookToArrayBuffer(workbook)

        const result = checkImportFileType(
          { name: fileName, type: 'text/csv' },
          new Uint8Array(buffer)
        )
        expect(result?.status).toBe(400)
        expect(result?.code).toBe('FILE_TYPE_MISMATCH')
      }
    )

    it('keeps the legacy message for a legacy .xls workbook', () => {
      const result = checkImportFileType(
        { name: 'items.xlsx', type: '' },
        oleWithStreams(['Workbook'])
      )
      expect(result?.status).toBe(400)
      expect(result?.error).toContain('.xls')
    })

    it('keeps the legacy message for a password-protected workbook', () => {
      const result = checkImportFileType(
        { name: 'items.xlsx', type: '' },
        oleWithStreams(['EncryptedPackage', 'EncryptionInfo'])
      )
      expect(result?.status).toBe(400)
      expect(result?.error).toContain('.xls')
    })

    it('gives the generic type error for an OLE2 storage it cannot read', () => {
      const result = checkImportFileType(
        { name: 'items.xlsx', type: '' },
        oleWithStreams(['SomeOtherStream'])
      )
      expect(result?.status).toBe(400)
      expect(result?.code).toBe('INVALID_FILE_TYPE')
    })
  })

  describe('parseXlsx', () => {
    test('legacy OLE2 file signature rejects with ImportFileError', async () => {
      const ole2Header = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
      await expect(parseXlsx(ole2Header.buffer)).rejects.toBeInstanceOf(ImportFileError)
    })

    test('real workbook normalizes headers, skips instruction and blank rows, shifts column offset, and formats cell types', async () => {
      const workbook = new ExcelJS.Workbook()
      const sheet = workbook.addWorksheet('Sheet1')

      // Column A is empty in every row; data starts in column B
      sheet.addRow([null, 'Name *', 'Joined', 'Total', 'BrokenFormula', 'Notes'])
      // Row 2 instruction row ("required" in first used cell)
      sheet.addRow([null, 'required (text)', 'YYYY-MM-DD', 'number', 'formula', 'text'])
      // Fully blank row (whitespace only)
      sheet.addRow([null, '   ', '', null, undefined, ''])
      // Data row with Date, cached formula, formula error, and rich text
      sheet.addRow([
        null,
        '  Widget A  ',
        new Date('2026-03-15T00:00:00.000Z'),
        { formula: '10+5', result: 15 },
        { formula: 'VLOOKUP(1,A1:B2,2,FALSE)', result: { error: '#N/A' } },
        { richText: [{ text: 'First ' }, { text: 'Second', font: { bold: true } }] },
      ])

      const buffer = await workbookToArrayBuffer(workbook)
      const rows = await parseXlsx(buffer)

      expect(rows).toEqual([
        {
          Name: 'Widget A',
          Joined: '2026-03-15',
          Total: '15',
          BrokenFormula: '',
          Notes: 'First Second',
        },
      ])
    })

    test('preserves the first XLSX customer when the name contains Number', async () => {
      const workbook = new ExcelJS.Workbook()
      const sheet = workbook.addWorksheet('Customers')
      sheet.addRow(['Name', 'Phone'])
      sheet.addRow(['Number One Studio', '00124001'])
      sheet.addRow(['Second Customer', '00124002'])

      const rows = await parseXlsx(await workbookToArrayBuffer(workbook), {})

      expect(rows).toEqual([
        { Name: 'Number One Studio', Phone: '00124001' },
        { Name: 'Second Customer', Phone: '00124002' },
      ])
    })

    test('skips the instruction row in a generated customer XLSX template', async () => {
      const fields = getImportFields(ENTITY_CONFIGS.customers)
        .filter(field => field.key === 'name' || field.key === 'phone')
      const template = await generateTemplate(fields, 'xlsx', 'Customers')
      if (typeof template === 'string') throw new Error('Expected an XLSX template')

      const rows = await parseXlsx(Uint8Array.from(template).buffer, {})

      expect(rows).toHaveLength(1)
      expect(rows[0].Name).not.toBe('Required')
    })

    test.each([
      ['name *', false],
      ['name', true],
    ] as const)('skips instructions after editing the XLSX header to %s', async (nameHeader, styled) => {
      const workbook = new ExcelJS.Workbook()
      const sheet = workbook.addWorksheet('Customers')
      sheet.addRow([nameHeader, 'phone'])
      const instructions = sheet.addRow(['Required', 'Unique'])
      if (styled) instructions.font = { italic: true, color: { argb: XLSX_TEMPLATE_INSTRUCTION_COLOR } }
      sheet.addRow(['Number One Studio', '00124001'])

      const rows = await parseXlsx(await workbookToArrayBuffer(workbook), {})

      expect(rows).toEqual([{ name: 'Number One Studio', phone: '00124001' }])
    })

    test.each([true, false])('uses XLSX template styling for a one-column instruction row (styled: %s)', async styled => {
      const workbook = new ExcelJS.Workbook()
      const sheet = workbook.addWorksheet('Customers')
      sheet.addRow(['Name *'])
      const firstRow = sheet.addRow(['Required'])
      if (styled) firstRow.font = { italic: true, color: { argb: XLSX_TEMPLATE_INSTRUCTION_COLOR } }
      sheet.addRow(['Number One Studio'])

      const rows = await parseXlsx(await workbookToArrayBuffer(workbook), {})

      expect(rows).toEqual(styled
        ? [{ Name: 'Number One Studio' }]
        : [{ Name: 'Required' }, { Name: 'Number One Studio' }])
    })

    test(
      'exceeding MAX_IMPORT_ROWS rejects with ImportFileError',
      async () => {
        const workbook = new ExcelJS.Workbook()
        const sheet = workbook.addWorksheet('Overflow')

        sheet.addRow(['Name'])
        for (let i = 0; i < MAX_IMPORT_ROWS + 1; i++) {
          sheet.addRow([`Row ${i}`])
        }

        const buffer = await workbookToArrayBuffer(workbook)
        await expect(parseXlsx(buffer)).rejects.toBeInstanceOf(ImportFileError)
      },
      120000
    )
  })

  describe('validateRows update-mode defaults', () => {
    it('applies field.defaultValue for non-item entities (customers) when a cell is empty in update mode', () => {
      const customersConfig = getEntityConfig('customers')!
      const mapping = mapColumns(['Email', 'Tax Exempt'], customersConfig)
      const validation = validateRows(
        [{ Email: 'a@example.com', 'Tax Exempt': '' }],
        customersConfig,
        mapping,
        'update'
      )

      expect(validation.errorCount).toBe(0)
      expect(validation.validRows).toHaveLength(1)
      expect(validation.validRows[0].data.taxExempt).toBe('false')
      expect(validation.validRows[0].data.businessType).toBe('individual')
      expect(validation.validRows[0].data.customerType).toBe('retail')
    })

    it('does not apply field.defaultValue for items when a cell is empty in update mode', () => {
      const itemsConfig = getEntityConfig('items')!
      const mapping = mapColumns(['SKU', 'Selling Price', 'Track Stock'], itemsConfig, 'salon')
      const validation = validateRows(
        [{ SKU: 'SRV-1', 'Selling Price': '20', 'Track Stock': '' }],
        itemsConfig,
        mapping,
        'update',
        'salon'
      )

      expect(validation.errorCount).toBe(0)
      expect(validation.validRows).toHaveLength(1)
      expect(validation.validRows[0].data.trackStock).toBe('')
      expect(validation.validRows[0].data.costPrice).toBeUndefined()
      expect(validation.validRows[0].data.unit).toBeUndefined()
      expect(validation.validRows[0].data.isActive).toBeUndefined()
    })
  })
})
