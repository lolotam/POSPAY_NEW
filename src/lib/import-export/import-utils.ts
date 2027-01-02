import type { EntityConfig } from './entity-config'
import { ENTITY_CONFIGS, getImportFields } from './entity-config'
import { generateTemplate, getXlsxTemplateInstruction, XLSX_TEMPLATE_INSTRUCTION_COLOR } from './export-utils'
import Papa from 'papaparse'
import type { CellValue, Worksheet } from 'exceljs'
import { checkDetectedFileType, detectFileType } from '@/lib/uploads/file-signature'

export interface ImportError {
  row: number
  column: string
  message: string
  value: unknown
}

export interface ImportWarning {
  row: number
  column: string
  message: string
}

export interface ParsedRow {
  rowIndex: number
  data: Record<string, unknown>
  errors: ImportError[]
  warnings: ImportWarning[]
}

export interface ValidationResult {
  validRows: ParsedRow[]
  invalidRows: ParsedRow[]
  errors: ImportError[]
  warnings: ImportWarning[]
  totalRows: number
  validCount: number
  errorCount: number
  columns: string[]
}

// Parse CSV string into raw rows using papaparse for robust parsing
export function parseCsv(csvString: string): Record<string, string>[] {
  const result = Papa.parse(csvString, {
    header: true,
    skipEmptyLines: true,
    transformHeader: (header: string) => header.trim(),
    transform: (value: string) => value.trim(),
    // Skip instruction/comment rows that may appear as first data row
    beforeFirstChunk: (chunk: string) => {
      const lines = chunk.split('\n')
      if (lines.length > 1) {
        const firstDataLine = lines[1]?.toLowerCase() || ''
        if (firstDataLine.includes('required') || firstDataLine.includes('string') || firstDataLine.includes('number')) {
          // Remove the instruction row
          return lines.slice(0, 1).concat(lines.slice(2)).join('\n')
        }
      }
      return chunk
    }
  })

  if (result.errors.length > 0) {
    console.warn('CSV parsing warnings:', result.errors)
  }

  return result.data as Record<string, string>[]
}

function getCustomerTemplateFields(headers: string[], businessType?: string) {
  if (headers.length < 2) return null

  const templateFields = new Map(getImportFields(ENTITY_CONFIGS.customers, businessType)
    .map(field => [field.label + (field.required ? ' *' : ''), field]))
  const fields = headers.map(header => templateFields.get(header))
  return fields.every(field => field !== undefined) && fields.some(field => field.required)
    ? fields
    : null
}

export async function parseCustomerCsv(csvString: string, businessType?: string): Promise<Record<string, string>[]> {
  const options = {
    header: true,
    skipEmptyLines: true,
    transformHeader: (header: string) => header.trim(),
    transform: (value: string) => value.trim(),
  }
  const parsed = Papa.parse<Record<string, string>>(csvString, options)
  if (parsed.errors.length) console.warn('CSV parsing warnings:', parsed.errors)

  const headers = parsed.meta.fields ?? []
  const first = parsed.data[0]
  if (!first || Object.keys(first).length !== headers.length) return parsed.data

  const fields = getCustomerTemplateFields(headers, businessType)
  if (!fields) return parsed.data

  const template = await generateTemplate(fields, 'csv', ENTITY_CONFIGS.customers.label, false)
  if (typeof template !== 'string') return parsed.data
  const instruction = Papa.parse<Record<string, string>>(template, options).data[0]
  return instruction && headers.every(header => first[header] === instruction[header])
    ? parsed.data.slice(1)
    : parsed.data
}

// Upload limits for spreadsheet/CSV imports
export const MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024 // 10 MB
export const MAX_IMPORT_ROWS = 50000

const LEGACY_XLS_MESSAGE =
  'Legacy .xls (or password-protected) spreadsheets are not supported. Re-save the file as .xlsx (without a password) or CSV and upload it again.'

// Error whose message is safe and meaningful to show to the end user
export class ImportFileError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ImportFileError'
  }
}

// The formats the import routes accept, as MIME types.
const IMPORT_FILE_TYPES = [
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv',
]

/**
 * The cheap checks that run before the bytes of an uploaded file are read: the size and a
 * legacy .xls file name. Returns an HTTP-style error or null when acceptable.
 */
export function checkImportUpload(
  file: { name: string; size: number }
): { status: number; error: string; code?: string } | null {
  if (file.size > MAX_IMPORT_FILE_BYTES) {
    return {
      status: 413,
      error: `File is too large. The maximum upload size is ${MAX_IMPORT_FILE_BYTES / (1024 * 1024)} MB.`,
    }
  }
  if (file.name.toLowerCase().endsWith('.xls')) {
    return { status: 400, error: LEGACY_XLS_MESSAGE }
  }
  return null
}

/**
 * The type check for an uploaded import file, from its magic bytes.
 *
 * The real type has to agree with the file name extension the route parses by: a renamed
 * spreadsheet or a binary file with a .csv name is refused before anything is parsed or
 * written.
 */
export function checkImportFileType(
  file: { name: string; type?: string },
  buffer: Uint8Array
): { status: number; error: string; code?: string } | null {
  const detected = detectFileType(buffer)

  // A legacy .xls (or an encrypted workbook) keeps its own message instead of a type error.
  if (
    detected &&
    (detected.mime === 'application/vnd.ms-excel' || detected.mime === 'application/x-encrypted-ooxml')
  ) {
    return { status: 400, error: LEGACY_XLS_MESSAGE }
  }

  const typeCheck = checkDetectedFileType(
    detected,
    { name: file.name, type: file.type ?? '', buffer },
    IMPORT_FILE_TYPES,
    // The import routes pick the parser by the file name extension, so the extension has to
    // agree with the bytes.
    { requireExtensionMatch: true }
  )
  if (!typeCheck.valid) {
    return { status: 400, error: typeCheck.error, code: typeCheck.code }
  }
  return null
}

// Convert an ExcelJS cell value into a trimmed string (rich text -> plain text,
// formula -> cached result, hyperlink -> display text, Date -> YYYY-MM-DD, error/empty -> '')
function cellToString(value: CellValue | undefined): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return value.toISOString().split('T')[0]
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if ('richText' in value) return value.richText.map(part => part.text).join('').trim()
  if ('hyperlink' in value) {
    const text = value.text as unknown
    return typeof text === 'string' ? text.trim() : cellToString(text as CellValue)
  }
  if ('formula' in value || 'sharedFormula' in value) return cellToString(value.result as CellValue | undefined)
  return '' // error values such as #N/A
}

// Read the first worksheet into trimmed string rows, skipping blank rows and dropping
// leading empty columns (so rows start at the first used column, like a sheet's used range)
function readFirstSheetRows(worksheet: Worksheet) {
  const rows: string[][] = []
  let secondRowHasInstructionStyle = false

  worksheet.eachRow({ includeEmpty: false }, row => {
    const values = Array.isArray(row.values) ? row.values : []
    const cells: string[] = []
    for (let col = 1; col < values.length; col++) {
      cells.push(cellToString(values[col]))
    }
    if (!cells.some(cell => cell !== '')) return

    rows.push(cells)
    if (rows.length === 2) {
      secondRowHasInstructionStyle =
        row.font?.italic === true && row.font.color?.argb === XLSX_TEMPLATE_INSTRUCTION_COLOR
    }
    // header row + optional instruction row + data rows
    if (rows.length > MAX_IMPORT_ROWS + 2) {
      throw new ImportFileError(`File contains more than ${MAX_IMPORT_ROWS.toLocaleString('en-US')} rows. Split it into smaller files and try again.`)
    }
  })

  const firstUsedCol = rows.reduce((min, cells) => {
    const idx = cells.findIndex(cell => cell !== '')
    return idx === -1 ? min : Math.min(min, idx)
  }, Number.POSITIVE_INFINITY)

  return {
    rows: firstUsedCol > 0 && Number.isFinite(firstUsedCol) ? rows.map(cells => cells.slice(firstUsedCol)) : rows,
    secondRowHasInstructionStyle,
  }
}

function isCustomerXlsxInstructionRow(
  headers: string[],
  row: string[],
  hasInstructionStyle: boolean,
  businessType?: string
): boolean {
  if (headers.length !== row.length) return false

  const mapping = mapColumns(headers, ENTITY_CONFIGS.customers, businessType)
  const fieldsByKey = new Map(getImportFields(ENTITY_CONFIGS.customers, businessType).map(field => [field.key, field]))
  const fields = headers.map(header => fieldsByKey.get(mapping[header]))
  if (!fields.every(field => field !== undefined) || new Set(fields).size !== fields.length) return false

  const hasTemplateHeader = fields.length > 1 && fields.some((field, index) => field.required && headers[index].endsWith('*'))
  if (!(hasInstructionStyle || hasTemplateHeader) || !fields.some(field => field.required)) return false

  return fields.every((field, index) => getXlsxTemplateInstruction(field) === row[index])
}

// Parse XLSX buffer into raw rows using ExcelJS (.xlsx only; legacy .xls is not supported)
export async function parseXlsx(
  buffer: ArrayBuffer,
  customerTemplate?: { businessType?: string }
): Promise<Record<string, string>[]> {
  // OLE2 container signature: legacy .xls (BIFF) or an encrypted/password-protected .xlsx
  const signature = new Uint8Array(buffer.slice(0, 4))
  if (signature[0] === 0xd0 && signature[1] === 0xcf && signature[2] === 0x11 && signature[3] === 0xe0) {
    throw new ImportFileError(LEGACY_XLS_MESSAGE)
  }

  const excelModule = await import('exceljs')
  // CJS interop: the constructor lives on `default` outside bundlers
  const ExcelJS = excelModule.default ?? excelModule
  const workbook = new ExcelJS.Workbook()
  // exceljs types declare Buffer, but JSZip accepts an ArrayBuffer in both Node and browsers
  await workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0])

  // We only process the first worksheet
  const worksheet = workbook.worksheets[0]
  if (!worksheet) return []

  const { rows: sheetRows, secondRowHasInstructionStyle } = readFirstSheetRows(worksheet)
  if (sheetRows.length === 0) return []

  const rows: Record<string, string>[] = []
  let headers: string[] = []

  // Process rows
  for (let i = 0; i < sheetRows.length; i++) {
    const row = sheetRows[i]
    const rowIndex = i + 1

    // First row contains headers
    if (rowIndex === 1) {
      // Remove required marker
      headers = row.map(val => val.replace(/\s*\*$/, ''))
      continue
    }

    // Skip instruction rows (row 2 in templates)
    if (rowIndex === 2) {
      if (customerTemplate) {
        if (isCustomerXlsxInstructionRow(sheetRows[0], row, secondRowHasInstructionStyle, customerTemplate.businessType)) {
          continue
        }
      } else {
        const firstCell = (row[0] || '').toLowerCase()
        if (firstCell.includes('required') || firstCell.includes('string') ||
          firstCell.includes('number') || firstCell.includes(',')) {
          continue
        }
      }
    }

    // Build record from row values (extra cells beyond the headers are ignored)
    const record: Record<string, string> = {}
    headers.forEach((header, colIndex) => {
      if (header) {
        record[header] = row[colIndex] ?? ''
      }
    })

    rows.push(record)
  }

  if (rows.length > MAX_IMPORT_ROWS) {
    throw new ImportFileError(`File contains more than ${MAX_IMPORT_ROWS.toLocaleString('en-US')} rows. Split it into smaller files and try again.`)
  }

  return rows
}

// Map column headers (label) to field keys
export function mapColumns(
  rawHeaders: string[],
  config: EntityConfig,
  businessType?: string
): Record<string, string> {
  const importFields = getImportFields(config, businessType)
  const mapping: Record<string, string> = {}

  for (const header of rawHeaders) {
    const normalized = header.trim().replace(/\s*\*$/, '') // Remove required marker

    // Try exact label match
    const exactMatch = importFields.find(f =>
      f.label.toLowerCase() === normalized.toLowerCase()
    )
    if (exactMatch) {
      mapping[header] = exactMatch.key
      continue
    }

    // Try key match
    const keyMatch = importFields.find(f =>
      f.key.toLowerCase() === normalized.toLowerCase()
    )
    if (keyMatch) {
      mapping[header] = keyMatch.key
      continue
    }

    // Fuzzy: remove spaces, dashes, underscores
    const clean = normalized.toLowerCase().replace(/[\s\-_]/g, '')
    const fuzzyMatch = importFields.find(f => {
      const cleanLabel = f.label.toLowerCase().replace(/[\s\-_]/g, '')
      const cleanKey = f.key.toLowerCase().replace(/[\s\-_]/g, '')
      return cleanLabel === clean || cleanKey === clean
    })
    if (fuzzyMatch) {
      mapping[header] = fuzzyMatch.key
    }
  }

  return mapping
}

// Validate all rows against entity config
export function validateRows(
  rawRows: Record<string, string>[],
  config: EntityConfig,
  columnMapping: Record<string, string>,
  mode: 'insert' | 'update',
  businessType?: string
): ValidationResult {
  const importFields = getImportFields(config, businessType)
  const _fieldsByKey = new Map(importFields.map(f => [f.key, f]))

  // Salon station 4.2: the items are the only entity that leaves an empty
  // cell alone in an update, so the rules of the kind and the duration can
  // read the state of the stored row. Every other entity keeps the
  // default handling of `pospay/main`.
  const keepsTheStoredValueInUpdate = config.name === 'items'

  const validRows: ParsedRow[] = []
  const invalidRows: ParsedRow[] = []
  const allErrors: ImportError[] = []
  const allWarnings: ImportWarning[] = []
  const columns = Object.values(columnMapping)

  const MAX_ROWS = 30000
  const rowsToProcess = rawRows.slice(0, MAX_ROWS)

  if (rawRows.length > MAX_ROWS) {
    allWarnings.push({
      row: 0,
      column: '',
      message: `File contains ${rawRows.length} rows. Only the first ${MAX_ROWS} will be processed.`,
    })
  }

  for (let i = 0; i < rowsToProcess.length; i++) {
    const rawRow = rowsToProcess[i]
    const rowIndex = i + 1 // 1-indexed for user display
    const errors: ImportError[] = []
    const warnings: ImportWarning[] = []
    const data: Record<string, unknown> = {}

    // Map raw data using column mapping
    for (const [header, value] of Object.entries(rawRow)) {
      const fieldKey = columnMapping[header]
      if (fieldKey) {
        data[fieldKey] = value
      }
    }

    // Validate each field
    for (const field of importFields) {
      const value = data[field.key]
      const strValue = value !== undefined && value !== null ? String(value).trim() : ''

      // Apply transforms
      let transformedValue: string = strValue
      if (field.transform === 'lowercase') transformedValue = strValue.toLowerCase()
      if (field.transform === 'uppercase') transformedValue = strValue.toUpperCase()
      if (field.transform === 'trim') transformedValue = strValue.trim()

      // Required check
      if (field.required && !transformedValue) {
        // In update mode, only ID/unique match field is required
        if (mode === 'update') {
          const isMatchField = config.uniqueMatchFields?.includes(field.key) || field.key === 'id'
          if (isMatchField) {
            errors.push({ row: rowIndex, column: field.label, message: `${field.label} is required for update mode`, value: strValue })
          }
        } else {
          errors.push({ row: rowIndex, column: field.label, message: `${field.label} is required`, value: strValue })
        }
        continue
      }

      if (!transformedValue) {
        // Apply the default value if the cell is empty. Every entity but
        // the items writes the default in an update too, the way
        // `pospay/main` does.
        if (field.defaultValue && (mode === 'insert' || !keepsTheStoredValueInUpdate)) {
          data[field.key] = field.defaultValue
        }
        continue
      }

      // Type-specific validation
      switch (field.type) {
        case 'number': {
          const num = parseInt(transformedValue, 10)
          if (isNaN(num)) {
            errors.push({ row: rowIndex, column: field.label, message: `Must be a whole number`, value: strValue })
          } else {
            data[field.key] = num
          }
          break
        }
        case 'decimal': {
          const num = parseFloat(transformedValue)
          if (isNaN(num)) {
            errors.push({ row: rowIndex, column: field.label, message: `Must be a number`, value: strValue })
          } else {
            data[field.key] = String(num)
          }
          break
        }
        case 'boolean': {
          const lower = transformedValue.toLowerCase()
          if (['yes', 'true', '1', 'y'].includes(lower)) {
            data[field.key] = true
          } else if (['no', 'false', '0', 'n'].includes(lower)) {
            data[field.key] = false
          } else {
            errors.push({ row: rowIndex, column: field.label, message: `Must be Yes or No`, value: strValue })
          }
          break
        }
        case 'date': {
          const dateRegex = /^\d{4}-\d{2}-\d{2}$/
          if (!dateRegex.test(transformedValue)) {
            errors.push({ row: rowIndex, column: field.label, message: `Must be in YYYY-MM-DD format`, value: strValue })
          } else {
            const d = new Date(transformedValue)
            if (isNaN(d.getTime())) {
              errors.push({ row: rowIndex, column: field.label, message: `Invalid date`, value: strValue })
            } else {
              data[field.key] = transformedValue
            }
          }
          break
        }
        case 'enum': {
          // A field with aliases accepts the labels of the two languages and
          // stores the value of the database.
          const alias = field.enumAliases?.[transformedValue.toLowerCase()]
          if (alias) {
            data[field.key] = alias
          } else if (field.enumValues && !field.enumValues.includes(transformedValue)) {
            errors.push({
              row: rowIndex,
              column: field.label,
              message: `Must be one of: ${field.enumValues.join(', ')}`,
              value: strValue,
            })
          } else {
            data[field.key] = transformedValue
          }
          break
        }
        case 'lookup': {
          // Lookup values are resolved server-side, just store the raw value
          data[field.key] = transformedValue
          break
        }
        default:
          data[field.key] = transformedValue
      }
    }

    const parsed: ParsedRow = { rowIndex, data, errors, warnings }

    if (errors.length > 0) {
      invalidRows.push(parsed)
      allErrors.push(...errors)
    } else {
      validRows.push(parsed)
    }
    allWarnings.push(...warnings)
  }

  return {
    validRows,
    invalidRows,
    errors: allErrors,
    warnings: allWarnings,
    totalRows: rowsToProcess.length,
    validCount: validRows.length,
    errorCount: invalidRows.length,
    columns,
  }
}