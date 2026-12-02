/** @jest-environment node */

import ExcelJS from 'exceljs'
import {
  checkImportUpload,
  ImportFileError,
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_ROWS,
  parseXlsx,
} from '../import-utils'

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
})
