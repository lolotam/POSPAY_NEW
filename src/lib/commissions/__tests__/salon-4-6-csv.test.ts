/** @jest-environment node */

/**
 * Station 4.6, T040: the serializer and the reconciliation of the CSV export of
 * the salon commission statement (contracts/csv.md, tasks.md T040).
 *
 * The suite drives the serializer of tasks.md T042 with complete snapshots and
 * reads the file back with a strict parser, so every assertion is about the
 * file a spreadsheet receives: the byte order mark, the record endings, the
 * column count, the protection of untrusted text, the exact financial
 * formatting, the deterministic order and the reconciliation invariants of
 * contracts/csv.md sections 4, 6 and 7.
 *
 * The serializer does not exist yet, so it is resolved at run time: the suite
 * fails with the name of the missing module until T042 lands, and the type
 * check of the repository stays green meanwhile.
 *
 * The contract this suite binds to:
 *
 *   src/lib/commissions/statements/csv.ts exports
 *
 *     SALON_STATEMENT_CSV_COLUMNS: readonly string[]
 *     serializeSalonStatementCsv(snapshot): string
 *     salonStatementCsvFilename(snapshot): string
 *
 *   The snapshot is the complete authorized evidence of one statement: the
 *   identity and the lifecycle of the header, the exact totals, every included
 *   event, every included carry source, the payment and the posting outcome.
 *   The serializer writes it, orders it and protects it; it never recomputes a
 *   total and never reads the database.
 *
 *   The file carries the payment evidence, the posting outcome and the voucher
 *   exactly once, whatever record type holds them: the suite looks a value up
 *   in the file and refuses a column that is filled on no record or on two.
 */

import {
  fromThousandths,
  statementTotalsOf,
  sumThousandths,
  toThousandths,
} from '@/lib/commissions/statements/money'

const CSV_MODULE: string = '@/lib/commissions/statements/csv'

const BOM = String.fromCharCode(0xfeff)
const CR = String.fromCharCode(13)
const LF = String.fromCharCode(10)
const CRLF = CR + LF
const QUOTE = String.fromCharCode(34)
const APOSTROPHE = String.fromCharCode(39)
const CONTROL = String.fromCharCode(7)
// The spaces a spreadsheet skips are not only the ASCII ones: the Unicode
// space separators are spaces too.
const NO_BREAK_SPACE = String.fromCharCode(0x00a0)
const EM_SPACE = String.fromCharCode(0x2003)
const THIN_SPACE = String.fromCharCode(0x2009)
const NARROW_NO_BREAK_SPACE = String.fromCharCode(0x202f)
const IDEOGRAPHIC_SPACE = String.fromCharCode(0x3000)
// The NEXT LINE is a control character of Unicode, not a space: a spreadsheet
// skips it before it reads the first effective character.
const NEXT_LINE = String.fromCharCode(0x0085)

/** The columns of contracts/csv.md section 2, in order. */
const COLUMNS = [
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
]

interface CsvEvent {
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

interface CsvCarrySource {
  id: string
  number: string
  month: string
  edition: number
  amount: string
}

interface CsvSnapshot {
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
  events: CsvEvent[]
  carrySources: CsvCarrySource[]
}

interface CsvModule {
  SALON_STATEMENT_CSV_COLUMNS: readonly string[]
  serializeSalonStatementCsv(snapshot: CsvSnapshot): string
  salonStatementCsvFilename(snapshot: CsvSnapshot): string
}

/** The serializer of tasks.md T042; a module that does not exist fails the test that needs it. */
async function csvModule(): Promise<CsvModule> {
  let loaded: Record<string, unknown>
  try {
    loaded = (await import(CSV_MODULE)) as Record<string, unknown>
  } catch (error) {
    throw new Error(
      'The CSV serializer ' + CSV_MODULE + ' does not exist yet (tasks.md T042): ' + String(error),
    )
  }

  const columns = loaded.SALON_STATEMENT_CSV_COLUMNS
  const serialize = loaded.serializeSalonStatementCsv
  const filename = loaded.salonStatementCsvFilename
  if (!Array.isArray(columns)) {
    throw new Error(CSV_MODULE + ' exports no SALON_STATEMENT_CSV_COLUMNS (tasks.md T042)')
  }
  if (typeof serialize !== 'function') {
    throw new Error(CSV_MODULE + ' exports no serializeSalonStatementCsv (tasks.md T042)')
  }
  if (typeof filename !== 'function') {
    throw new Error(CSV_MODULE + ' exports no salonStatementCsvFilename (tasks.md T042)')
  }

  return {
    SALON_STATEMENT_CSV_COLUMNS: columns as readonly string[],
    serializeSalonStatementCsv: serialize as CsvModule['serializeSalonStatementCsv'],
    salonStatementCsvFilename: filename as CsvModule['salonStatementCsvFilename'],
  }
}

function eventOf(overrides: Partial<CsvEvent> = {}): CsvEvent {
  return {
    id: 'ec80e378-4e97-40d6-9b14-276b8007d6f0',
    kind: 'earn',
    postedAt: '2026-11-10T09:00:00.000Z',
    businessDate: '2026-11-10',
    postingZone: 'Asia/Kuwait',
    earningBranchId: '9e6fa83c-67cc-42f7-8195-248242b854b5',
    eventBranchId: '9e6fa83c-67cc-42f7-8195-248242b854b5',
    sourceSaleId: 'aa69902e-645f-430f-adcc-efdb4082ace0',
    sourceLineId: 'edae0f8a-573f-4851-bedd-35a9047f0028',
    eventSaleId: 'aa69902e-645f-430f-adcc-efdb4082ace0',
    eventLineId: 'edae0f8a-573f-4851-bedd-35a9047f0028',
    itemId: '9449aa24-9040-4b62-b3bd-59b4e0b14235',
    shareBps: 10000,
    parentId: null,
    originalEarningDate: null,
    commissionAmount: '12.500',
    ...overrides,
  }
}

function carryOf(overrides: Partial<CsvCarrySource> = {}): CsvCarrySource {
  return {
    id: '7c1c1111-1111-4111-8111-111111114601',
    number: 'PAY-000100',
    month: '2026-10',
    edition: 1,
    amount: '-2.500',
    ...overrides,
  }
}

/** A snapshot whose totals are the exact totals of its own membership. */
function snapshotOf(overrides: Partial<CsvSnapshot> = {}): CsvSnapshot {
  const events = overrides.events ?? [eventOf()]
  const carrySources = overrides.carrySources ?? []
  const totals = statementTotalsOf(
    events.map((event) => ({ kind: event.kind, amount: event.commissionAmount })),
    carrySources.map((source) => source.amount),
  )

  return {
    id: '3f73cf5f-e7d0-4413-b503-f209753cb14e',
    number: 'PAY-000123',
    edition: 1,
    employeeId: '1fd69cca-20de-4fe0-b8d7-e0fc646cd24d',
    employeeName: 'Employee A',
    month: '2026-11',
    currency: 'KWD',
    status: 'APPROVED',
    disposition: 'payable',
    eventCount: events.length,
    ...totals,
    payable: null,
    settled: null,
    difference: null,
    createdBy: 'cb99c6cb-b829-4769-a9b2-5d683abb3b32',
    createdAt: '2026-11-30T08:00:00.000Z',
    approvedBy: null,
    approvedAt: null,
    paidBy: null,
    paidAt: null,
    paymentMethod: null,
    paymentReference: null,
    autoPosted: null,
    postingNote: null,
    voucher: null,
    events,
    carrySources,
    ...overrides,
  }
}

/** The records of a CSV text; a record ends with CRLF and a quoted field may hold one. */
function parseRecords(text: string): string[][] {
  const records: string[][] = []
  let fields: string[] = []
  let field = ''
  let quoted = false
  let index = 0

  while (index < text.length) {
    const char = text[index]
    if (quoted) {
      if (char === QUOTE) {
        if (text[index + 1] === QUOTE) {
          field += QUOTE
          index += 2
          continue
        }
        quoted = false
        index += 1
        continue
      }
      field += char
      index += 1
      continue
    }
    if (char === QUOTE) {
      quoted = true
      index += 1
      continue
    }
    if (char === ',') {
      fields.push(field)
      field = ''
      index += 1
      continue
    }
    if (char === CR) {
      index += text[index + 1] === LF ? 2 : 1
      fields.push(field)
      field = ''
      records.push(fields)
      fields = []
      continue
    }
    field += char
    index += 1
  }

  if (field.length > 0 || fields.length > 0) {
    fields.push(field)
    records.push(fields)
  }
  return records
}

function recordsOf(text: string): string[][] {
  return parseRecords(text.startsWith(BOM) ? text.slice(1) : text)
}

function columnIndex(name: string): number {
  const index = COLUMNS.indexOf(name)
  if (index === -1) throw new Error('The column ' + name + ' is not one of the contract columns')
  return index
}

function cell(row: string[], column: string): string {
  return row[columnIndex(column)]
}

function rowsOfType(records: string[][], type: string): string[][] {
  return records.slice(1).filter((row) => cell(row, 'record_type') === type)
}

/** The one value of a column that the file carries on exactly one record. */
function valueOf(records: string[][], column: string): string {
  const filled = records.slice(1).filter((row) => cell(row, column) !== '')
  if (filled.length !== 1) {
    throw new Error(
      'The column ' + column + ' is filled on ' + filled.length + ' records; it must be on exactly one',
    )
  }
  return cell(filled[0], column)
}

async function serialize(snapshot: CsvSnapshot): Promise<string> {
  const serializer = await csvModule()
  return serializer.serializeSalonStatementCsv(snapshot)
}

/** A deterministic identifier of the thousand-event fixture. */
function uuidOf(index: number): string {
  return '00000000-0000-4000-8000-' + String(index).padStart(12, '0')
}

function instantOf(index: number): string {
  const day = String(1 + (index % 28)).padStart(2, '0')
  return '2026-11-' + day + 'T09:00:00.000Z'
}

describe('station 4.6 US4: the CSV serializer of the salon commission statement', () => {
  it('names the columns of contracts/csv.md section 2', async () => {
    const serializer = await csvModule()
    expect([...serializer.SALON_STATEMENT_CSV_COLUMNS]).toEqual([...COLUMNS])
  })

  it('writes a byte order mark, CRLF record endings and one header row', async () => {
    const text = await serialize(snapshotOf())

    expect(text.startsWith(BOM)).toBe(true)
    const body = text.slice(1)
    const headerEnd = body.indexOf(CRLF)
    expect(headerEnd).toBeGreaterThan(0)
    expect(body.slice(0, headerEnd).split(',')).toEqual([...COLUMNS])
    expect(body.endsWith(CRLF)).toBe(true)

    // One header row and the records of the statement; no other record type.
    const records = parseRecords(body)
    expect(records).toHaveLength(4)
    expect(records[0]).toEqual([...COLUMNS])
    const types = records.slice(1).map((row) => cell(row, 'record_type'))
    expect(types).toEqual(['STATEMENT', 'EVENT', 'TOTAL'])
  })

  it('gives every record the same column count', async () => {
    const text = await serialize(
      snapshotOf({
        events: [
          eventOf(),
          eventOf({ id: uuidOf(1), kind: 'return', commissionAmount: '-3.000' }),
        ],
        carrySources: [carryOf()],
      }),
    )

    const records = recordsOf(text)
    expect(records.length).toBe(6)
    for (const record of records) {
      expect(record).toHaveLength(COLUMNS.length)
    }
  })

  it('orders the statement, the events by posting instant and identifier, the carry sources and the total', async () => {
    const late = eventOf({ id: uuidOf(30), postedAt: '2026-11-20T09:00:00.000Z', commissionAmount: '1.000' })
    const earlyB = eventOf({ id: uuidOf(20), postedAt: '2026-11-05T09:00:00.000Z', commissionAmount: '2.000' })
    const earlyA = eventOf({ id: uuidOf(10), postedAt: '2026-11-05T09:00:00.000Z', commissionAmount: '3.000' })
    const carryLate = carryOf({ id: uuidOf(40), number: 'PAY-000200', month: '2026-10', edition: 2, amount: '-1.000' })
    const carryEarly = carryOf({ id: uuidOf(50), number: 'PAY-000100', month: '2026-09', edition: 1, amount: '-2.000' })

    const text = await serialize(
      snapshotOf({ events: [late, earlyB, earlyA], carrySources: [carryLate, carryEarly] }),
    )
    const records = recordsOf(text)

    expect(records.slice(1).map((row) => cell(row, 'record_type'))).toEqual([
      'STATEMENT',
      'EVENT',
      'EVENT',
      'EVENT',
      'CARRY',
      'CARRY',
      'TOTAL',
    ])
    expect(rowsOfType(records, 'EVENT').map((row) => cell(row, 'event_id'))).toEqual([
      earlyA.id,
      earlyB.id,
      late.id,
    ])
    expect(rowsOfType(records, 'CARRY').map((row) => cell(row, 'carry_source_id'))).toEqual([
      carryEarly.id,
      carryLate.id,
    ])
  })

  it('repeats the statement identity, the employee identity, the month, the currency, the state and the edition on every record', async () => {
    const snapshot = snapshotOf({
      carrySources: [carryOf()],
      events: [eventOf(), eventOf({ id: uuidOf(1), kind: 'return', commissionAmount: '-3.000' })],
    })
    const records = recordsOf(await serialize(snapshot))

    for (const row of records.slice(1)) {
      expect(cell(row, 'statement_id')).toBe(snapshot.id)
      expect(cell(row, 'statement_number')).toBe(snapshot.number)
      expect(cell(row, 'edition')).toBe(String(snapshot.edition))
      expect(cell(row, 'employee_id')).toBe(snapshot.employeeId)
      expect(cell(row, 'employee_name')).toBe(snapshot.employeeName)
      expect(cell(row, 'month')).toBe(snapshot.month)
      expect(cell(row, 'currency')).toBe(snapshot.currency)
      expect(cell(row, 'status')).toBe(snapshot.status)
      expect(cell(row, 'disposition')).toBe(snapshot.disposition ?? '')
    }
  })

  it('carries the complete immutable evidence of every event', async () => {
    const reversal = eventOf({
      id: uuidOf(1),
      kind: 'return',
      postedAt: '2026-11-20T09:00:00.000Z',
      businessDate: '2026-11-20',
      postingZone: 'Asia/Dubai',
      earningBranchId: 'bbbb1111-1111-4111-8111-111111114601',
      eventBranchId: 'bbbb2222-2222-4222-8222-111111114602',
      sourceSaleId: 'aa69902e-645f-430f-adcc-efdb4082ace0',
      sourceLineId: 'edae0f8a-573f-4851-bedd-35a9047f0028',
      eventSaleId: 'ff69902e-645f-430f-adcc-efdb4082ace1',
      eventLineId: 'fdae0f8a-573f-4851-bedd-35a9047f0029',
      itemId: '9449aa24-9040-4b62-b3bd-59b4e0b14235',
      shareBps: 6000,
      parentId: 'ec80e378-4e97-40d6-9b14-276b8007d6f0',
      originalEarningDate: '2026-11-10',
      commissionAmount: '-7.500',
    })
    const records = recordsOf(await serialize(snapshotOf({ events: [eventOf(), reversal] })))
    const [, row] = rowsOfType(records, 'EVENT')

    expect(cell(row, 'event_id')).toBe(reversal.id)
    expect(cell(row, 'event_type')).toBe('return')
    expect(cell(row, 'event_time_utc')).toBe('2026-11-20T09:00:00.000Z')
    expect(cell(row, 'business_date')).toBe('2026-11-20')
    expect(cell(row, 'posting_timezone')).toBe('Asia/Dubai')
    expect(cell(row, 'earning_branch_id')).toBe('bbbb1111-1111-4111-8111-111111114601')
    expect(cell(row, 'event_branch_id')).toBe('bbbb2222-2222-4222-8222-111111114602')
    expect(cell(row, 'source_sale_id')).toBe('aa69902e-645f-430f-adcc-efdb4082ace0')
    expect(cell(row, 'source_line_id')).toBe('edae0f8a-573f-4851-bedd-35a9047f0028')
    expect(cell(row, 'event_sale_id')).toBe('ff69902e-645f-430f-adcc-efdb4082ace1')
    expect(cell(row, 'event_line_id')).toBe('fdae0f8a-573f-4851-bedd-35a9047f0029')
    expect(cell(row, 'item_id')).toBe('9449aa24-9040-4b62-b3bd-59b4e0b14235')
    expect(cell(row, 'share_bps')).toBe('6000')
    expect(cell(row, 'original_earning_id')).toBe('ec80e378-4e97-40d6-9b14-276b8007d6f0')
    expect(cell(row, 'original_earning_date')).toBe('2026-11-10')
    expect(cell(row, 'commission_amount')).toBe('-7.500')

    // An earning names no parent and no original earning date.
    const [earn] = rowsOfType(records, 'EVENT')
    expect(cell(earn, 'original_earning_id')).toBe('')
    expect(cell(earn, 'original_earning_date')).toBe('')
  })

  it('quotes a field that holds a comma, a quotation mark or a line break and doubles the quotation marks', async () => {
    const name = 'Stylist, ' + QUOTE + 'A' + QUOTE + ' and B'
    const reference = 'BANK-' + LF + 'LINE-2'
    const snapshot = snapshotOf({
      employeeName: name,
      status: 'PAID',
      paidBy: '25ae5032-03ad-4588-81d8-3b5370aec6a6',
      paidAt: '2026-12-01T08:00:00.000Z',
      paymentMethod: 'bank_transfer',
      paymentReference: reference,
      autoPosted: false,
      postingNote: 'posting skipped: auto-post off',
    })
    const text = await serialize(snapshot)

    // The raw file carries the doubled quotation mark inside a quoted field.
    expect(text).toContain(QUOTE + QUOTE)
    expect(text).toContain(QUOTE + 'BANK-' + LF + 'LINE-2' + QUOTE)

    const records = recordsOf(text)
    expect(cell(rowsOfType(records, 'STATEMENT')[0], 'employee_name')).toBe(name)
    expect(valueOf(records, 'payment_reference')).toBe(reference)
  })

  it('protects untrusted text whose first effective character could start a formula', async () => {
    const names = [
      '=1+1',
      '+cmd|calc',
      '-2+3',
      '@SUM(A1)',
      '   =1+1',
      CONTROL + 'hello',
      ' ' + CONTROL + '=1',
    ]

    for (const name of names) {
      const records = recordsOf(await serialize(snapshotOf({ employeeName: name })))
      expect(cell(rowsOfType(records, 'STATEMENT')[0], 'employee_name')).toBe(APOSTROPHE + name)
    }

    // The bank reference is untrusted text as well.
    const reference = '=HYPERLINK(' + QUOTE + 'http://example.test' + QUOTE + ')'
    const protectedReference = recordsOf(
      await serialize(
        snapshotOf({
          status: 'PAID',
          paidBy: '25ae5032-03ad-4588-81d8-3b5370aec6a6',
          paidAt: '2026-12-01T08:00:00.000Z',
          paymentMethod: 'bank_transfer',
          paymentReference: reference,
          autoPosted: false,
          postingNote: 'posting skipped: auto-post off',
        }),
      ),
    )
    expect(valueOf(protectedReference, 'payment_reference')).toBe(APOSTROPHE + reference)

    // A text that starts with an ordinary character is never touched.
    const plain = recordsOf(await serialize(snapshotOf({ employeeName: 'Sara Al-Ali' })))
    expect(cell(rowsOfType(plain, 'STATEMENT')[0], 'employee_name')).toBe('Sara Al-Ali')
  })

  it('protects an untrusted text whose formula starter follows a Unicode space', async () => {
    // The spaces a spreadsheet skips are not only the ASCII ones: an EM SPACE
    // is a space, and a formula that follows one is a formula.
    const names = [
      EM_SPACE + '=1+1',
      EM_SPACE + '@SUM(A1)',
      THIN_SPACE + '+cmd|calc',
      NARROW_NO_BREAK_SPACE + '-2+3',
      IDEOGRAPHIC_SPACE + '=1+1',
      NO_BREAK_SPACE + '=1+1',
      CONTROL + '=1+1',
    ]

    for (const name of names) {
      const records = recordsOf(await serialize(snapshotOf({ employeeName: name })))
      expect(cell(rowsOfType(records, 'STATEMENT')[0], 'employee_name')).toBe(APOSTROPHE + name)
    }

    // The bank reference is untrusted text as well.
    const reference = EM_SPACE + '=1+1'
    const protectedReference = recordsOf(
      await serialize(
        snapshotOf({
          status: 'PAID',
          paidBy: '25ae5032-03ad-4588-81d8-3b5370aec6a6',
          paidAt: '2026-12-01T08:00:00.000Z',
          paymentMethod: 'bank_transfer',
          paymentReference: reference,
          autoPosted: false,
          postingNote: 'posting skipped: auto-post off',
        }),
      ),
    )
    expect(valueOf(protectedReference, 'payment_reference')).toBe(APOSTROPHE + reference)

    // The signed numeric fields are server-validated and stay as they are.
    const numeric = recordsOf(
      await serialize(
        snapshotOf({
          events: [eventOf({ commissionAmount: '-3.000' })],
          carrySources: [carryOf({ amount: '-2.500' })],
        }),
      ),
    )
    expect(cell(rowsOfType(numeric, 'EVENT')[0], 'commission_amount')).toBe('-3.000')
    expect(cell(rowsOfType(numeric, 'CARRY')[0], 'carry_amount')).toBe('-2.500')
    expect(cell(rowsOfType(numeric, 'TOTAL')[0], 'exact_due')).toBe('-5.500')
    for (const row of numeric.slice(1)) {
      for (const column of [
        'commission_amount',
        'carry_amount',
        'gross',
        'deductions',
        'net',
        'carry_in',
        'exact_due',
        'rounding_difference',
      ]) {
        const value = cell(row, column)
        if (value !== '') expect(value).not.toContain(APOSTROPHE)
      }
    }
  })

  it('protects an untrusted text whose first effective character follows a Unicode control character', async () => {
    // The NEXT LINE (U+0085) is a control character of Unicode: a spreadsheet
    // skips it before it reads the first effective character, so a formula
    // that follows one is a formula (P2-6 of the review of the station).
    const names = [NEXT_LINE + '=1+1', NEXT_LINE + '@SUM(A1)', NEXT_LINE + 'Sara Al-Ali']

    for (const name of names) {
      const records = recordsOf(await serialize(snapshotOf({ employeeName: name })))
      expect(cell(rowsOfType(records, 'STATEMENT')[0], 'employee_name')).toBe(APOSTROPHE + name)
    }

    // A control character that does not lead the text protects nothing.
    const trailing = recordsOf(await serialize(snapshotOf({ employeeName: 'Sara' + NEXT_LINE })))
    expect(cell(rowsOfType(trailing, 'STATEMENT')[0], 'employee_name')).toBe('Sara' + NEXT_LINE)
  })

  it('never protects a server-validated signed numeric field', async () => {
    const records = recordsOf(
      await serialize(
        snapshotOf({
          events: [
            // The file orders the events by posting instant and identifier, so the
            // signed amount is the one of the earlier posting.
            eventOf({
              commissionAmount: '-3.000',
              postedAt: '2026-11-09T09:00:00.000Z',
              businessDate: '2026-11-09',
            }),
            eventOf({ id: uuidOf(1), commissionAmount: '0.000' }),
          ],
          carrySources: [carryOf({ amount: '-2.500' })],
        }),
      ),
    )

    const [negative, zero] = rowsOfType(records, 'EVENT')
    expect(cell(negative, 'commission_amount')).toBe('-3.000')
    expect(cell(zero, 'commission_amount')).toBe('0.000')
    expect(cell(rowsOfType(records, 'CARRY')[0], 'carry_amount')).toBe('-2.500')

    const total = rowsOfType(records, 'TOTAL')[0]
    expect(cell(total, 'net')).toBe('-3.000')
    expect(cell(total, 'carry_in')).toBe('-2.500')
    expect(cell(total, 'exact_due')).toBe('-5.500')
    for (const row of records.slice(1)) {
      for (const column of ['commission_amount', 'carry_amount', 'gross', 'deductions', 'net', 'carry_in', 'exact_due', 'rounding_difference']) {
        const value = cell(row, column)
        if (value !== '') expect(value).not.toContain(APOSTROPHE)
      }
    }
  })

  it('preserves Arabic and mixed Arabic and English text', async () => {
    const arabic = 'سارة العلي'
    const mixed = 'Sara سارة'

    const records = recordsOf(await serialize(snapshotOf({ employeeName: arabic })))
    expect(cell(rowsOfType(records, 'STATEMENT')[0], 'employee_name')).toBe(arabic)

    const reference = recordsOf(
      await serialize(
        snapshotOf({
          employeeName: mixed,
          status: 'PAID',
          paidBy: '25ae5032-03ad-4588-81d8-3b5370aec6a6',
          paidAt: '2026-12-01T08:00:00.000Z',
          paymentMethod: 'bank_transfer',
          paymentReference: 'BANK-مرجع-1',
          autoPosted: false,
          postingNote: 'posting skipped: auto-post off',
        }),
      ),
    )
    expect(cell(rowsOfType(reference, 'STATEMENT')[0], 'employee_name')).toBe(mixed)
    expect(valueOf(reference, 'payment_reference')).toBe('BANK-مرجع-1')
  })

  it('writes the exact evidence with three decimals and the payable and settled amounts at the precision of the currency', async () => {
    // The example of contracts/csv.md section 4, in a two-decimal currency.
    const sar = snapshotOf({
      currency: 'SAR',
      events: [eventOf({ commissionAmount: '10.005' })],
      status: 'PAID',
      payable: '10.01',
      settled: '10.01',
      difference: '0.005',
      paidBy: '25ae5032-03ad-4588-81d8-3b5370aec6a6',
      paidAt: '2026-12-01T08:00:00.000Z',
      paymentMethod: 'bank_transfer',
      paymentReference: 'BANK-20261201-018',
      autoPosted: true,
      postingNote: null,
      voucher: { type: 'commission_payout', id: '3f73cf5f-e7d0-4413-b503-f209753cb14e' },
    })
    const sarTotal = rowsOfType(recordsOf(await serialize(sar)), 'TOTAL')[0]

    expect(cell(sarTotal, 'net')).toBe('10.005')
    expect(cell(sarTotal, 'carry_in')).toBe('0.000')
    expect(cell(sarTotal, 'exact_due')).toBe('10.005')
    expect(cell(sarTotal, 'payable')).toBe('10.01')
    expect(cell(sarTotal, 'settled')).toBe('10.01')
    expect(cell(sarTotal, 'rounding_difference')).toBe('0.005')
    for (const column of ['gross', 'deductions', 'net', 'carry_in', 'exact_due', 'rounding_difference']) {
      expect(cell(sarTotal, column)).toMatch(/^-?\d+\.\d{3}$/)
    }
    expect(cell(sarTotal, 'payable')).toMatch(/^-?\d+\.\d{2}$/)
    expect(cell(sarTotal, 'settled')).toMatch(/^-?\d+\.\d{2}$/)

    // The same evidence in a three-decimal currency.
    const kwd = snapshotOf({ currency: 'KWD', payable: '12.500' })
    const kwdTotal = rowsOfType(recordsOf(await serialize(kwd)), 'TOTAL')[0]
    expect(cell(kwdTotal, 'payable')).toBe('12.500')
    expect(cell(kwdTotal, 'payable')).toMatch(/^-?\d+\.\d{3}$/)

    // The integers are unformatted and no amount carries a separator or a symbol.
    expect(cell(sarTotal, 'event_count')).toBe('1')
    expect(cell(rowsOfType(recordsOf(await serialize(sar)), 'STATEMENT')[0], 'edition')).toBe('1')
    expect(cell(rowsOfType(recordsOf(await serialize(sar)), 'EVENT')[0], 'share_bps')).toBe('10000')
    for (const row of recordsOf(await serialize(sar)).slice(1)) {
      for (const column of ['commission_amount', 'carry_amount', 'event_count', 'gross', 'deductions', 'net', 'carry_in', 'exact_due', 'payable', 'settled', 'rounding_difference', 'share_bps', 'edition']) {
        const value = cell(row, column)
        if (value === '') continue
        expect(value).toMatch(/^-?\d+(\.\d+)?$/)
      }
    }
  })

  it('reconciles the events, the carry sources and the totals of the file', async () => {
    const snapshot = snapshotOf({
      events: [
        eventOf({ commissionAmount: '12.500' }),
        eventOf({ id: uuidOf(1), commissionAmount: '5.000' }),
        eventOf({ id: uuidOf(2), kind: 'return', commissionAmount: '-3.000' }),
      ],
      carrySources: [
        carryOf({ id: uuidOf(3), amount: '-2.500' }),
        carryOf({ id: uuidOf(4), number: 'PAY-000101', month: '2026-09', amount: '-1.000' }),
      ],
    })
    const records = recordsOf(await serialize(snapshot))
    const total = rowsOfType(records, 'TOTAL')[0]
    const events = rowsOfType(records, 'EVENT')
    const carries = rowsOfType(records, 'CARRY')

    expect(rowsOfType(records, 'TOTAL')).toHaveLength(1)
    expect(events).toHaveLength(snapshot.eventCount)
    expect(cell(total, 'event_count')).toBe(String(snapshot.eventCount))
    expect(sumThousandths(events.map((row) => cell(row, 'commission_amount')))).toBe(cell(total, 'net'))
    expect(sumThousandths(carries.map((row) => cell(row, 'carry_amount')))).toBe(cell(total, 'carry_in'))
    expect(
      fromThousandths(toThousandths(cell(total, 'gross')) - toThousandths(cell(total, 'deductions'))),
    ).toBe(cell(total, 'net'))
    expect(
      fromThousandths(toThousandths(cell(total, 'net')) + toThousandths(cell(total, 'carry_in'))),
    ).toBe(cell(total, 'exact_due'))
    expect(cell(total, 'gross')).toBe('17.500')
    expect(cell(total, 'deductions')).toBe('3.000')
    expect(cell(total, 'net')).toBe('14.500')
    expect(cell(total, 'carry_in')).toBe('-3.500')
    expect(cell(total, 'exact_due')).toBe('11.000')

    // No event and no carry source appears twice.
    expect(new Set(events.map((row) => cell(row, 'event_id'))).size).toBe(events.length)
    expect(new Set(carries.map((row) => cell(row, 'carry_source_id'))).size).toBe(carries.length)

    // A carry row names its source and nothing of an event. The file orders the
    // carry sources by source month, so the row is looked up by its identifier.
    const carry = carries.find((row) => cell(row, 'carry_source_id') === uuidOf(3)) ?? []
    expect(cell(carry, 'carry_source_number')).toBe('PAY-000100')
    expect(cell(carry, 'carry_source_month')).toBe('2026-10')
    expect(cell(carry, 'carry_source_edition')).toBe('1')
    expect(cell(carry, 'event_id')).toBe('')
    expect(cell(carry, 'commission_amount')).toBe('')
    expect(cell(events[0], 'carry_source_id')).toBe('')
    expect(cell(events[0], 'carry_amount')).toBe('')
  })

  it('reconciles a settled amount against the exact amount due', async () => {
    const snapshot = snapshotOf({
      currency: 'SAR',
      events: [eventOf({ commissionAmount: '10.005' })],
      status: 'PAID',
      payable: '10.01',
      settled: '10.01',
      difference: '0.005',
      paidBy: '25ae5032-03ad-4588-81d8-3b5370aec6a6',
      paidAt: '2026-12-01T08:00:00.000Z',
      paymentMethod: 'bank_transfer',
      paymentReference: 'BANK-20261201-018',
      autoPosted: false,
      postingNote: 'posting skipped: auto-post off',
    })
    const total = rowsOfType(recordsOf(await serialize(snapshot)), 'TOTAL')[0]

    expect(
      fromThousandths(toThousandths(cell(total, 'settled')) - toThousandths(cell(total, 'exact_due'))),
    ).toBe(cell(total, 'rounding_difference'))
  })

  it('exports one thousand events without losing one and still reconciles them', async () => {
    const events: CsvEvent[] = []
    for (let index = 0; index < 1000; index += 1) {
      const reversal = index % 10 === 0
      events.push(
        eventOf({
          id: uuidOf(index),
          postedAt: instantOf(index),
          businessDate: instantOf(index).slice(0, 10),
          kind: reversal ? 'return' : 'earn',
          commissionAmount: reversal ? '-1.000' : '1.000',
        }),
      )
    }

    const snapshot = snapshotOf({ events })
    const records = recordsOf(await serialize(snapshot))
    const rows = rowsOfType(records, 'EVENT')
    const total = rowsOfType(records, 'TOTAL')[0]

    expect(rows).toHaveLength(1000)
    expect(cell(total, 'event_count')).toBe('1000')
    expect(new Set(rows.map((row) => cell(row, 'event_id'))).size).toBe(1000)
    expect(sumThousandths(rows.map((row) => cell(row, 'commission_amount')))).toBe(cell(total, 'net'))
    expect(cell(total, 'net')).toBe('800.000')
    expect(cell(total, 'gross')).toBe('900.000')
    expect(cell(total, 'deductions')).toBe('100.000')
    expect(cell(total, 'exact_due')).toBe('800.000')
  })

  it('exports a draft with its creator evidence, its current membership and its totals', async () => {
    const snapshot = snapshotOf({ status: 'DRAFT', disposition: null })
    const records = recordsOf(await serialize(snapshot))

    expect(cell(rowsOfType(records, 'STATEMENT')[0], 'status')).toBe('DRAFT')
    expect(cell(rowsOfType(records, 'STATEMENT')[0], 'disposition')).toBe('')
    expect(valueOf(records, 'created_by')).toBe(snapshot.createdBy)
    expect(valueOf(records, 'created_at_utc')).toBe(snapshot.createdAt)
    for (const column of ['approved_by', 'approved_at_utc', 'paid_by', 'paid_at_utc', 'payment_method', 'payment_reference', 'auto_posted', 'posting_note', 'voucher_type', 'voucher_id', 'payable', 'settled', 'rounding_difference']) {
      expect(records.slice(1).every((row) => cell(row, column) === '')).toBe(true)
    }
    const total = rowsOfType(records, 'TOTAL')[0]
    expect(cell(total, 'net')).toBe('12.500')
    expect(cell(total, 'exact_due')).toBe('12.500')
  })

  it('exports an approved payable statement with its approver and the payable amount', async () => {
    const snapshot = snapshotOf({
      approvedBy: 'cb99c6cb-b829-4769-a9b2-5d683abb3b32',
      approvedAt: '2026-12-01T07:00:00.000Z',
      payable: '12.500',
    })
    const records = recordsOf(await serialize(snapshot))

    expect(valueOf(records, 'approved_by')).toBe('cb99c6cb-b829-4769-a9b2-5d683abb3b32')
    expect(valueOf(records, 'approved_at_utc')).toBe('2026-12-01T07:00:00.000Z')
    expect(valueOf(records, 'payable')).toBe('12.500')
    for (const column of ['paid_by', 'paid_at_utc', 'payment_method', 'payment_reference', 'auto_posted', 'posting_note', 'voucher_type', 'voucher_id', 'settled', 'rounding_difference']) {
      expect(records.slice(1).every((row) => cell(row, column) === '')).toBe(true)
    }
  })

  it('exports an approved closed-zero statement without payment or voucher evidence', async () => {
    const snapshot = snapshotOf({
      status: 'APPROVED',
      disposition: 'closed_zero',
      events: [eventOf({ commissionAmount: '3.000' }), eventOf({ id: uuidOf(1), kind: 'return', commissionAmount: '-3.000' })],
      approvedBy: 'cb99c6cb-b829-4769-a9b2-5d683abb3b32',
      approvedAt: '2026-12-01T07:00:00.000Z',
    })
    const records = recordsOf(await serialize(snapshot))
    const total = rowsOfType(records, 'TOTAL')[0]

    expect(cell(rowsOfType(records, 'STATEMENT')[0], 'disposition')).toBe('closed_zero')
    expect(cell(total, 'exact_due')).toBe('0.000')
    expect(cell(total, 'net')).toBe('0.000')
    for (const column of ['payable', 'settled', 'rounding_difference', 'paid_by', 'paid_at_utc', 'payment_method', 'payment_reference', 'auto_posted', 'posting_note', 'voucher_type', 'voucher_id']) {
      expect(records.slice(1).every((row) => cell(row, column) === '')).toBe(true)
    }
  })

  it('exports an approved carried statement with its signed exact amount and no payment evidence', async () => {
    const snapshot = snapshotOf({
      status: 'APPROVED',
      disposition: 'carry_forward',
      events: [eventOf({ kind: 'return', commissionAmount: '-3.000' })],
      approvedBy: 'cb99c6cb-b829-4769-a9b2-5d683abb3b32',
      approvedAt: '2026-12-01T07:00:00.000Z',
    })
    const records = recordsOf(await serialize(snapshot))
    const total = rowsOfType(records, 'TOTAL')[0]

    expect(cell(rowsOfType(records, 'STATEMENT')[0], 'disposition')).toBe('carry_forward')
    expect(cell(total, 'exact_due')).toBe('-3.000')
    expect(cell(total, 'net')).toBe('-3.000')
    for (const column of ['payable', 'settled', 'rounding_difference', 'paid_by', 'paid_at_utc', 'payment_method', 'payment_reference', 'auto_posted', 'posting_note', 'voucher_type', 'voucher_id']) {
      expect(records.slice(1).every((row) => cell(row, column) === '')).toBe(true)
    }
  })

  it('exports a settled statement with the transfer evidence, the true posting outcome and the voucher', async () => {
    const snapshot = snapshotOf({
      status: 'PAID',
      approvedBy: 'cb99c6cb-b829-4769-a9b2-5d683abb3b32',
      approvedAt: '2026-12-01T07:00:00.000Z',
      payable: '12.500',
      settled: '12.500',
      difference: '0.000',
      paidBy: '25ae5032-03ad-4588-81d8-3b5370aec6a6',
      paidAt: '2026-12-01T08:00:00.000Z',
      paymentMethod: 'bank_transfer',
      paymentReference: 'BANK-20261201-018',
      autoPosted: true,
      postingNote: null,
      voucher: { type: 'commission_payout', id: '3f73cf5f-e7d0-4413-b503-f209753cb14e' },
    })
    const records = recordsOf(await serialize(snapshot))

    expect(valueOf(records, 'paid_by')).toBe('25ae5032-03ad-4588-81d8-3b5370aec6a6')
    expect(valueOf(records, 'paid_at_utc')).toBe('2026-12-01T08:00:00.000Z')
    expect(valueOf(records, 'payment_method')).toBe('bank_transfer')
    expect(valueOf(records, 'payment_reference')).toBe('BANK-20261201-018')
    expect(valueOf(records, 'auto_posted')).toBe('true')
    // A posted voucher leaves no posting note: the column is empty on every record.
    expect(records.slice(1).every((row) => cell(row, 'posting_note') === '')).toBe(true)
    expect(valueOf(records, 'voucher_type')).toBe('commission_payout')
    expect(valueOf(records, 'voucher_id')).toBe('3f73cf5f-e7d0-4413-b503-f209753cb14e')
    expect(valueOf(records, 'settled')).toBe('12.500')
  })

  it('exports the durable evidence of a settlement that skipped the posting', async () => {
    const snapshot = snapshotOf({
      status: 'PAID',
      approvedBy: 'cb99c6cb-b829-4769-a9b2-5d683abb3b32',
      approvedAt: '2026-12-01T07:00:00.000Z',
      payable: '12.500',
      settled: '12.500',
      difference: '0.000',
      paidBy: '25ae5032-03ad-4588-81d8-3b5370aec6a6',
      paidAt: '2026-12-01T08:00:00.000Z',
      paymentMethod: 'bank_transfer',
      paymentReference: 'BANK-20261201-018',
      autoPosted: false,
      postingNote: 'posting skipped: auto-post off',
      voucher: null,
    })
    const records = recordsOf(await serialize(snapshot))

    expect(valueOf(records, 'auto_posted')).toBe('false')
    expect(valueOf(records, 'posting_note')).toBe('posting skipped: auto-post off')
    for (const column of ['voucher_type', 'voucher_id']) {
      expect(records.slice(1).every((row) => cell(row, column) === '')).toBe(true)
    }
  })

  it('leaves an inapplicable field empty and never manufactures a zero', async () => {
    const records = recordsOf(await serialize(snapshotOf({ status: 'DRAFT', disposition: null })))

    // A draft has no approval, no payment, no posting and no voucher.
    for (const column of ['approved_by', 'approved_at_utc', 'paid_by', 'paid_at_utc', 'payment_method', 'payment_reference', 'auto_posted', 'posting_note', 'voucher_type', 'voucher_id', 'payable', 'settled', 'rounding_difference', 'disposition']) {
      expect(records.slice(1).every((row) => cell(row, column) === '')).toBe(true)
    }

    // The statement row and the total row carry no event and no carry source.
    for (const row of [...rowsOfType(records, 'STATEMENT'), ...rowsOfType(records, 'TOTAL')]) {
      for (const column of ['event_id', 'event_type', 'event_time_utc', 'business_date', 'posting_timezone', 'earning_branch_id', 'event_branch_id', 'source_sale_id', 'source_line_id', 'event_sale_id', 'event_line_id', 'item_id', 'share_bps', 'original_earning_id', 'original_earning_date', 'commission_amount', 'carry_source_id', 'carry_source_number', 'carry_source_month', 'carry_source_edition', 'carry_amount']) {
        expect(cell(row, column)).toBe('')
      }
    }

    // A statement without carry source has no carry row and no invented amount.
    expect(rowsOfType(records, 'CARRY')).toHaveLength(0)
    expect(cell(rowsOfType(records, 'TOTAL')[0], 'carry_in')).toBe('0.000')
  })

  it('preserves a date as YYYY-MM-DD and an instant as an ISO 8601 UTC timestamp', async () => {
    const snapshot = snapshotOf({
      events: [
        eventOf({
          postedAt: '2026-11-10T09:00:00.000Z',
          businessDate: '2026-11-10',
          parentId: 'ec80e378-4e97-40d6-9b14-276b8007d6f0',
          originalEarningDate: '2026-10-02',
        }),
      ],
      createdAt: '2026-11-30T08:00:00.000Z',
      approvedBy: 'cb99c6cb-b829-4769-a9b2-5d683abb3b32',
      approvedAt: '2026-12-01T07:00:00.000Z',
    })
    const records = recordsOf(await serialize(snapshot))
    const [event] = rowsOfType(records, 'EVENT')

    expect(cell(event, 'business_date')).toBe('2026-11-10')
    expect(cell(event, 'event_time_utc')).toBe('2026-11-10T09:00:00.000Z')
    expect(cell(event, 'original_earning_date')).toBe('2026-10-02')
    expect(valueOf(records, 'created_at_utc')).toBe('2026-11-30T08:00:00.000Z')
    expect(valueOf(records, 'approved_at_utc')).toBe('2026-12-01T07:00:00.000Z')
    expect(cell(event, 'month')).toBe('2026-11')
  })

  it('names the file from the statement and never from employee text', async () => {
    const serializer = await csvModule()

    expect(serializer.salonStatementCsvFilename(snapshotOf())).toBe(
      'salon-commission-PAY-000123-2026-11-e1.csv',
    )

    const other = serializer.salonStatementCsvFilename(
      snapshotOf({ number: 'PAY-000456', month: '2026-12', edition: 2, employeeName: 'Sara Al-Ali' }),
    )
    expect(other).toBe('salon-commission-PAY-000456-2026-12-e2.csv')
    expect(other).not.toContain('Sara')
    expect(other).toMatch(/^salon-commission-[A-Za-z0-9-]+-\d{4}-\d{2}-e\d+\.csv$/)
  })
})
