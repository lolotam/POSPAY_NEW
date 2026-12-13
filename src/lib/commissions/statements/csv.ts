/**
 * Station 4.6, T042: the CSV file of the salon commission statement
 * (specs/003-salon-commission-statement/contracts/csv.md).
 *
 * The module turns one complete authorized snapshot of a statement into the file
 * a spreadsheet receives. It writes, orders and protects: it never recomputes a
 * total and never reads the database, so the reconciliation of contracts/csv.md
 * section 7 is the reconciliation of the snapshot it was handed.
 *
 * Three rules decide every field:
 *
 *   - an exact amount is written at scale three through the bigint arithmetic of
 *     the station and an amount of the currency through the money module, so no
 *     value is ever read through a float;
 *   - a server-validated numeric field is never escaped as text;
 *   - an untrusted text is quoted when it holds a comma, a quotation mark or a
 *     line break, and is prefixed with an apostrophe when its first effective
 *     character could start a spreadsheet formula.
 */

import { roundMoney } from '@/lib/money/money'
import { fromThousandths, toThousandths } from './money'

const BOM = String.fromCharCode(0xfeff)
const CR = String.fromCharCode(13)
const LF = String.fromCharCode(10)
const CRLF = CR + LF
const QUOTE = String.fromCharCode(34)
const APOSTROPHE = String.fromCharCode(39)
const COMMA = String.fromCharCode(44)

/** The characters a spreadsheet reads as the start of a formula. */
const FORMULA_STARTERS = ['=', '+', '-', '@']

/** The columns of contracts/csv.md section 2, in order. */
export const SALON_STATEMENT_CSV_COLUMNS = [
  'record_type',
  'statement_id',
  'statement_number',
  'edition',
  'employee_id',
  'employee_name',
  'month',
  'currency',
  'status',
  'disposition',
  'event_id',
  'event_type',
  'event_time_utc',
  'business_date',
  'posting_timezone',
  'earning_branch_id',
  'event_branch_id',
  'source_sale_id',
  'source_line_id',
  'event_sale_id',
  'event_line_id',
  'item_id',
  'share_bps',
  'original_earning_id',
  'original_earning_date',
  'commission_amount',
  'carry_source_id',
  'carry_source_number',
  'carry_source_month',
  'carry_source_edition',
  'carry_amount',
  'event_count',
  'gross',
  'deductions',
  'net',
  'carry_in',
  'exact_due',
  'payable',
  'settled',
  'rounding_difference',
  'created_by',
  'created_at_utc',
  'approved_by',
  'approved_at_utc',
  'paid_by',
  'paid_at_utc',
  'payment_method',
  'payment_reference',
  'auto_posted',
  'posting_note',
  'voucher_type',
  'voucher_id',
] as const

/** One included event of the ledger, with the complete evidence of its row. */
export interface SalonStatementCsvEvent {
  id: string
  kind: string
  postedAt: string
  businessDate: string
  postingZone: string
  earningBranchId: string
  eventBranchId: string
  sourceSaleId: string
  sourceLineId: string
  eventSaleId: string
  eventLineId: string
  itemId: string
  shareBps: number
  parentId: string | null
  originalEarningDate: string | null
  commissionAmount: string
}

/** One incoming carried source of the statement, with its signed amount. */
export interface SalonStatementCsvCarrySource {
  id: string
  number: string
  month: string
  edition: number
  amount: string
}

/** The complete authorized evidence of one statement (contracts/csv.md section 5). */
export interface SalonStatementCsvSnapshot {
  id: string
  number: string
  edition: number
  employeeId: string
  employeeName: string
  month: string
  currency: string
  status: 'DRAFT' | 'APPROVED' | 'PAID'
  disposition: string | null
  eventCount: number
  gross: string
  deductions: string
  net: string
  carryIn: string
  due: string
  payable: string | null
  settled: string | null
  difference: string | null
  createdBy: string
  createdAt: string
  approvedBy: string | null
  approvedAt: string | null
  paidBy: string | null
  paidAt: string | null
  paymentMethod: string | null
  paymentReference: string | null
  autoPosted: boolean | null
  postingNote: string | null
  voucher: { type: string; id: string } | null
  events: SalonStatementCsvEvent[]
  carrySources: SalonStatementCsvCarrySource[]
}

/** One record of the file, by column name. */
type Row = Record<string, string>

function compareText(left: string, right: string): number {
  if (left === right) return 0
  return left < right ? -1 : 1
}

/**
 * The control characters of Unicode: the ASCII ones and the others, the NEXT
 * LINE (U+0085) among them. A spreadsheet skips them before it reads the
 * first effective character, so a formula that follows one is a formula.
 *
 * The properties of Unicode are the source of the list, not a hand-written
 * one: a character that joins the control characters of a later version of
 * Unicode is covered the day the property covers it (P2-6 of the review of
 * the station).
 */
const CONTROL_CHARACTER = /\p{Cc}/u

/**
 * The spaces of Unicode: the space separators, the line and the paragraph
 * separators and the ASCII spaces. A spreadsheet skips them before it reads
 * the first effective character, so a formula that follows one is a formula
 * (P2-4 of the review of the station).
 */
const SKIPPED_SPACE = /[\p{Zs}\p{Zl}\p{Zp}\s]/u

/**
 * The format characters of Unicode: the zero width space and the byte order
 * mark among them. They are invisible, and a spreadsheet skips them as well.
 */
const SKIPPED_FORMAT = /\p{Cf}/u

function isControlCharacter(char: string): boolean {
  return CONTROL_CHARACTER.test(char)
}

function isSkippedSpace(char: string): boolean {
  return SKIPPED_SPACE.test(char) || SKIPPED_FORMAT.test(char)
}

/**
 * An untrusted text a spreadsheet could read as a formula gets an apostrophe:
 * the leading whitespace and the leading control characters are inspected
 * before the first effective character is read (contracts/csv.md section 6).
 */
function protectedText(value: string): string {
  let index = 0
  let leadingControl = false
  while (index < value.length) {
    const char = value[index]
    if (isControlCharacter(char)) {
      leadingControl = true
      index += 1
      continue
    }
    if (isSkippedSpace(char)) {
      index += 1
      continue
    }
    break
  }

  const first = index < value.length ? value[index] : ''
  if (leadingControl || FORMULA_STARTERS.indexOf(first) >= 0) return APOSTROPHE + value
  return value
}

/** A field that holds a comma, a quotation mark or a line break is quoted. */
function quoted(value: string): string {
  if (
    value.indexOf(COMMA) >= 0 ||
    value.indexOf(QUOTE) >= 0 ||
    value.indexOf(CR) >= 0 ||
    value.indexOf(LF) >= 0
  ) {
    return QUOTE + value.split(QUOTE).join(QUOTE + QUOTE) + QUOTE
  }
  return value
}

/** An exact amount of the station, at three decimals, through its bigint arithmetic. */
function exactAmount(value: string): string {
  return fromThousandths(toThousandths(value))
}

/** An amount of the currency, at the precision of that currency. */
function currencyAmount(value: string, currency: string): string {
  return roundMoney(value, currency)
}

/** An integer, without a separator and without a decimal point. */
function integerOf(value: number): string {
  const number = Number(value)
  return Number.isFinite(number) ? String(Math.trunc(number)) : '0'
}

/** The identity every record repeats (contracts/csv.md section 2). */
function identityOf(snapshot: SalonStatementCsvSnapshot): Row {
  return {
    statement_id: snapshot.id,
    statement_number: snapshot.number,
    edition: integerOf(snapshot.edition),
    employee_id: snapshot.employeeId,
    employee_name: protectedText(snapshot.employeeName),
    month: snapshot.month,
    currency: snapshot.currency,
    status: snapshot.status,
    disposition: snapshot.disposition ?? '',
  }
}

function statementRow(snapshot: SalonStatementCsvSnapshot): Row {
  return {
    ...identityOf(snapshot),
    record_type: 'STATEMENT',
    created_by: snapshot.createdBy,
    created_at_utc: snapshot.createdAt,
    approved_by: snapshot.approvedBy ?? '',
    approved_at_utc: snapshot.approvedAt ?? '',
  }
}

function eventRows(snapshot: SalonStatementCsvSnapshot): Row[] {
  return [...snapshot.events]
    .sort(
      (left, right) =>
        compareText(left.postedAt, right.postedAt) || compareText(left.id, right.id),
    )
    .map((event) => ({
      ...identityOf(snapshot),
      record_type: 'EVENT',
      event_id: event.id,
      event_type: event.kind,
      event_time_utc: event.postedAt,
      business_date: event.businessDate,
      posting_timezone: event.postingZone,
      earning_branch_id: event.earningBranchId,
      event_branch_id: event.eventBranchId,
      source_sale_id: event.sourceSaleId,
      source_line_id: event.sourceLineId,
      event_sale_id: event.eventSaleId,
      event_line_id: event.eventLineId,
      item_id: event.itemId,
      share_bps: integerOf(event.shareBps),
      original_earning_id: event.parentId ?? '',
      original_earning_date: event.originalEarningDate ?? '',
      commission_amount: exactAmount(event.commissionAmount),
    }))
}

function carryRows(snapshot: SalonStatementCsvSnapshot): Row[] {
  return [...snapshot.carrySources]
    .sort(
      (left, right) =>
        compareText(left.month, right.month) ||
        left.edition - right.edition ||
        compareText(left.id, right.id),
    )
    .map((source) => ({
      ...identityOf(snapshot),
      record_type: 'CARRY',
      carry_source_id: source.id,
      carry_source_number: source.number,
      carry_source_month: source.month,
      carry_source_edition: integerOf(source.edition),
      carry_amount: exactAmount(source.amount),
    }))
}

function totalRow(snapshot: SalonStatementCsvSnapshot): Row {
  return {
    ...identityOf(snapshot),
    record_type: 'TOTAL',
    event_count: integerOf(snapshot.eventCount),
    gross: exactAmount(snapshot.gross),
    deductions: exactAmount(snapshot.deductions),
    net: exactAmount(snapshot.net),
    carry_in: exactAmount(snapshot.carryIn),
    exact_due: exactAmount(snapshot.due),
    payable: snapshot.payable === null ? '' : currencyAmount(snapshot.payable, snapshot.currency),
    settled: snapshot.settled === null ? '' : currencyAmount(snapshot.settled, snapshot.currency),
    rounding_difference: snapshot.difference === null ? '' : exactAmount(snapshot.difference),
    paid_by: snapshot.paidBy ?? '',
    paid_at_utc: snapshot.paidAt ?? '',
    payment_method: snapshot.paymentMethod ?? '',
    payment_reference:
      snapshot.paymentReference === null ? '' : protectedText(snapshot.paymentReference),
    auto_posted: snapshot.autoPosted === null ? '' : String(snapshot.autoPosted),
    posting_note: snapshot.postingNote === null ? '' : protectedText(snapshot.postingNote),
    voucher_type: snapshot.voucher === null ? '' : snapshot.voucher.type,
    voucher_id: snapshot.voucher === null ? '' : snapshot.voucher.id,
  }
}

/**
 * The file of one statement: a byte order mark, the header row and the records
 * of contracts/csv.md section 3, every record with the same column count and a
 * CRLF ending.
 */
export function serializeSalonStatementCsv(snapshot: SalonStatementCsvSnapshot): string {
  const records = [
    statementRow(snapshot),
    ...eventRows(snapshot),
    ...carryRows(snapshot),
    totalRow(snapshot),
  ]

  const lines = [SALON_STATEMENT_CSV_COLUMNS.join(COMMA)]
  for (const record of records) {
    lines.push(
      SALON_STATEMENT_CSV_COLUMNS.map((column) => quoted(record[column] ?? '')).join(COMMA),
    )
  }

  return BOM + lines.join(CRLF) + CRLF
}

function isTokenCharacter(char: string): boolean {
  const code = char.charCodeAt(0)
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 45
  )
}

/** The safe token of a server text: letters, digits and hyphens only. */
function tokenOf(value: string): string {
  let token = ''
  for (const char of String(value)) token += isTokenCharacter(char) ? char : '-'
  return token.length > 0 ? token : 'statement'
}

/** The attribution month of a file name, always YYYY-MM. */
function monthTokenOf(month: string): string {
  const token = tokenOf(month)
  return token.length > 7 ? token.slice(0, 7) : token
}

function editionTokenOf(edition: number): string {
  const number = Number(edition)
  if (!Number.isFinite(number)) return '1'
  const whole = Math.trunc(number)
  return String(whole < 0 ? 0 : whole)
}

/**
 * The name of the file of one statement: the statement number, the attribution
 * month and the edition. It never carries employee text.
 */
export function salonStatementCsvFilename(snapshot: SalonStatementCsvSnapshot): string {
  return (
    'salon-commission-' +
    tokenOf(snapshot.number) +
    '-' +
    monthTokenOf(snapshot.month) +
    '-e' +
    editionTokenOf(snapshot.edition) +
    '.csv'
  )
}
