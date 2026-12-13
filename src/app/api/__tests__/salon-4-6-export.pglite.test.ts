/** @jest-environment node */

/**
 * Station 4.6, T039: the CSV export contract and its authorization
 * (contracts/api.md sections 1, 10 and 11, contracts/csv.md, spec.md US4,
 * tasks.md T039).
 *
 * The suite runs the real tenant helpers on a migrated PGlite database and
 * calls the export route of the station, so every assertion is about the file
 * a person receives: the complete membership, the frozen evidence of an
 * approval, the evidence of every lifecycle outcome and the refusals that must
 * never disclose a record.
 *
 * `GET /api/salon-statements/{id}/export` does not exist yet (tasks.md T043), so
 * the route is resolved inside each test: a missing route fails the test that
 * needs it with the name of the module, and the type check of the repository
 * stays green meanwhile.
 *
 * What the suite binds to:
 *
 *   - The file is the one of contracts/csv.md: a UTF-8 byte order mark, CRLF
 *     record endings, the columns of section 2, the record types of section 2,
 *     the order of section 3, the precision of section 4 and the invariants of
 *     section 7.
 *   - The transport of contracts/csv.md section 1: `text/csv; charset=utf-8`,
 *     an attachment with a server-generated filename that carries no
 *     employee text, and `Cache-Control: private, no-store`.
 *   - The membership is complete: the pagination parameters of the screen
 *     cannot reduce it (contracts/api.md section 10).
 *   - An approved file does not incorporate the ledger activity that came
 *     after the approval.
 *   - The route requires company-wide `manageCommissions`: an accounting-only
 *     payer, an actor without the permission and a branch-limited actor are
 *     refused, and a foreign, unknown or legacy-origin statement is answered
 *     like a statement that does not exist.
 *
 * Every test owns its database: the fixture is created and closed inside the
 * test, so no row of one test can be observed by another one.
 */

import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  createSalon46Fixture,
  SALON_46_IDS,
  type Salon46Fixture,
  type Salon46Session,
} from '@/lib/commissions/__tests__/salon-4-6-fixture'
import { fromThousandths, sumThousandths, toThousandths } from '@/lib/commissions/statements/money'

const ids = SALON_46_IDS

jest.setTimeout(900_000)

type QueryConfig = string | { text: string; values?: unknown[]; rowMode?: 'array' }

let testPool: {
  connect: () => Promise<{
    query: (queryOrText: QueryConfig, values?: unknown[]) => Promise<unknown>
    release: () => void
  }>
  query: (queryOrText: QueryConfig, values?: unknown[]) => Promise<unknown>
}

function getTestPool() {
  if (!testPool) throw new Error('PGlite testPool is not initialized yet')
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  auth: jest.fn(),
  authWithCompany: jest.fn(),
  resolveUserId: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  adjustFileStorage: jest.fn(async () => {}),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))

jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

type RouteHandler = (
  request: NextRequest,
  context?: { params: Promise<{ id: string }> },
) => Promise<Response>

let fixture: Salon46Fixture

/** Resolves one route of the station; a route that does not exist fails the test that needs it. */
async function callRoute(
  specifier: string,
  handler: string,
  request: NextRequest,
  params?: { id: string },
): Promise<Response> {
  const routeModule = (await import(specifier)) as unknown as Record<string, unknown>
  const exported = routeModule[handler]
  if (typeof exported !== 'function') {
    throw new Error('The route ' + specifier + ' exports no ' + handler + ' (tasks.md T043)')
  }
  const call = exported as RouteHandler
  return params ? call(request, { params: Promise.resolve(params) }) : call(request)
}

function getRequest(path: string): NextRequest {
  return new NextRequest('http://localhost' + path, { method: 'GET' })
}

function postRequest(
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): NextRequest {
  return new NextRequest('http://localhost' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

async function actAs(userId: string, tenantId: string): Promise<Salon46Session> {
  const session = await fixture.session(userId, tenantId)
  mockAuthWithCompany.mockResolvedValue(session)
  mockResolveUserIdRequired.mockResolvedValue(userId)
  return session
}

async function actAsNobody(): Promise<void> {
  mockAuthWithCompany.mockResolvedValue(null)
  mockResolveUserIdRequired.mockResolvedValue(null)
}

const EXPORT_ROUTE = '@/app/api/salon-statements/[id]/export/route'
const PAY_ROUTE = '@/app/api/salon-statements/[id]/pay/route'

async function exportCsv(id: string, search = ''): Promise<Response> {
  return callRoute(
    EXPORT_ROUTE,
    'GET',
    getRequest('/api/salon-statements/' + id + '/export' + search),
    { id },
  )
}

async function pay(id: string, body: unknown): Promise<Response> {
  return callRoute(PAY_ROUTE, 'POST', postRequest('/api/salon-statements/' + id + '/pay', body), { id })
}

const TRANSFER = { paymentMethod: 'bank_transfer', paymentReference: 'BANK-20261201-018' }

const BOM = String.fromCharCode(0xfeff)
const CR = String.fromCharCode(13)
const LF = String.fromCharCode(10)
const CRLF = CR + LF
const QUOTE = String.fromCharCode(34)
const APOSTROPHE = String.fromCharCode(39)

/** The bytes of a file answer and its text, byte order mark included. */
async function fileOf(response: Response): Promise<{ bytes: Uint8Array; text: string }> {
  const bytes = new Uint8Array(await response.arrayBuffer())
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)
  return { bytes, text }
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

function cell(row: string[], column: string): string {
  const index = COLUMNS.indexOf(column)
  if (index === -1) throw new Error('The column ' + column + ' is not one of the contract columns')
  return row[index]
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

async function earn(
  userId: string,
  branchId: string,
  amount: string,
): Promise<{ saleId: string; lineId: string }> {
  return fixture.postEarn({
    tenantId: ids.tenantA,
    branchId,
    performers: [{ userId, shareBps: 10000 }],
    amount,
  })
}

interface EntryRow {
  id: string
  kind: string
  amount: string
}

async function entriesOf(userId: string, tenantId: string = ids.tenantA): Promise<EntryRow[]> {
  return fixture.query<EntryRow>(
    'SELECT id, kind, commission_amount::text AS amount FROM public.salon_commission_entries' +
      ' WHERE tenant_id = $1 AND user_id = $2 ORDER BY posted_at, id',
    [tenantId, userId],
  )
}

interface SeedInput {
  payoutNo: string
  status: 'draft' | 'approved' | 'paid'
  disposition?: 'payable' | 'closed_zero' | 'carry_forward'
  totalAmount?: string
  currency?: string
  periodStart?: string
  periodEnd?: string
  userId?: string
  tenantId?: string
  employeeName?: string
  createdBy?: string
  approvedBy?: string
  approvedAt?: string
  paidBy?: string
  paidAt?: string
  paymentReference?: string
  settledAmount?: string
  autoPosted?: boolean
  postingNote?: string | null
  edition?: number
  /**
   * The membership of the statement: the events it reports and the carried
   * sources it consumes.
   *
   * The membership is written while the statement is a DRAFT: a line is
   * inserted only into a draft, and the claim of an approved statement is
   * written by the approval.
   */
  eventIds?: readonly string[]
  carrySourceIds?: readonly string[]
  /** Whether the lines of the membership are claimed. */
  claimed?: boolean
}

/** A salon statement written with the columns of data-model.md section 2. */
async function seedStatement(input: SeedInput): Promise<string> {
  const id = randomUUID()
  const approved = input.status !== 'draft'
  const paid = input.status === 'paid'
  // The lifecycle of the station: a salon statement is CREATED as a draft,
  // APPROVED afterwards and PAID last (P2-4 of the third review).
  await fixture.query(
    'INSERT INTO public.commission_payouts (id, tenant_id, origin, payout_no, user_id, employee_name,' +
      ' currency, period_start, period_end, edition, status, commissions_count, total_amount,' +
      ' created_by, created_at)' +
      ' VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, $9::date, $10, \'draft\', 1, $11, $12,' +
      ' $13::timestamptz)',
    [
      id,
      input.tenantId ?? ids.tenantA,
      'salon',
      input.payoutNo,
      input.userId ?? ids.stylistA,
      input.employeeName ?? 'Stylist One',
      input.currency ?? 'KWD',
      input.periodStart ?? '2026-11-01',
      input.periodEnd ?? '2026-11-30',
      input.edition ?? 1,
      input.totalAmount ?? '0.000',
      input.createdBy ?? ids.managerA,
      '2026-11-01T08:00:00.000Z',
    ],
  )
  // The membership of the statement is written while it is a DRAFT: a line
  // is inserted only into a draft, and the claim of an approved statement is
  // written by the approval.
  const tenantId = input.tenantId ?? ids.tenantA
  const claimed = input.claimed ?? false
  for (const eventId of input.eventIds ?? []) {
    await fixture.query(
      'INSERT INTO public.salon_statement_lines (tenant_id, payout_id, event_id, claimed)' +
        ' VALUES ($1, $2, $3, $4)',
      [tenantId, id, eventId, claimed],
    )
  }
  for (const sourceId of input.carrySourceIds ?? []) {
    await fixture.query(
      'INSERT INTO public.salon_statement_lines (tenant_id, payout_id, carry_from_id, claimed)' +
        ' VALUES ($1, $2, $3, $4)',
      [tenantId, id, sourceId, claimed],
    )
  }

  if (approved) {
    await fixture.query(
      "UPDATE public.commission_payouts SET status = 'approved', approved_by = $2," +
        " approved_at = $3::timestamptz, disposition = $4 WHERE id = $1",
      [
        id,
        input.approvedBy ?? ids.managerA,
        input.approvedAt ?? '2026-12-01T07:00:00.000Z',
        input.disposition ?? 'payable',
      ],
    )
  }
  if (paid) {
    const autoPosted = input.autoPosted ?? false
    await fixture.query(
      "UPDATE public.commission_payouts SET status = 'paid', paid_by = $2," +
        " paid_at = $3::timestamptz, payment_method = 'bank_transfer', payment_reference = $4," +
        ' settled_amount = $5, auto_posted = $6, posting_note = $7 WHERE id = $1',
      [
        id,
        input.paidBy ?? ids.payerA,
        input.paidAt ?? '2026-12-01T08:00:00.000Z',
        input.paymentReference ?? 'BANK-20261101-001',
        input.settledAmount ?? input.totalAmount ?? '0.000',
        autoPosted,
        input.postingNote ?? (autoPosted ? null : 'posting skipped: auto-post off'),
      ],
    )
  }
  return id
}

const ACCOUNTING = {
  fiscalYear: '77777777-1111-4111-8111-111111114601',
  expense: '77777777-1111-4111-8111-111111114602',
  bank: '77777777-1111-4111-8111-111111114603',
  cash: '77777777-1111-4111-8111-111111114604',
}

/** An accounting configuration a settlement may post into. */
async function seedAccounting(options: { autoPost: boolean }): Promise<void> {
  await fixture.query(
    'INSERT INTO public.fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)' +
      ' VALUES ($1, $2, $3, $4, $5, false)',
    [ACCOUNTING.fiscalYear, ids.tenantA, '2026', '2026-01-01', '2026-12-31'],
  )
  await fixture.query(
    'INSERT INTO public.chart_of_accounts (id, tenant_id, name, account_number, root_type, account_type,' +
      ' is_group, currency, balance, is_active) VALUES' +
      " ($1, $4, 'Commission expense', '5101', 'expense', 'expense_account', false, $5, '0.000', true)," +
      " ($2, $4, 'Bank account', '1102', 'asset', 'bank', false, $5, '0.000', true)," +
      " ($3, $4, 'Cash account', '1101', 'asset', 'cash', false, $5, '0.000', true)",
    [ACCOUNTING.expense, ACCOUNTING.bank, ACCOUNTING.cash, ids.tenantA, 'KWD'],
  )
  await fixture.query(
    'UPDATE public.accounting_settings SET auto_post_sales = $1, current_fiscal_year_id = $2,' +
      ' default_expense_account_id = $3, default_cogs_account_id = $3,' +
      ' default_salary_expense_account_id = $3, default_bank_account_id = $4,' +
      ' default_cash_account_id = $5 WHERE tenant_id = $6',
    [
      options.autoPost,
      ACCOUNTING.fiscalYear,
      ACCOUNTING.expense,
      ACCOUNTING.bank,
      ACCOUNTING.cash,
      ids.tenantA,
    ],
  )
  await fixture.query(
    'INSERT INTO public.modes_of_payment (id, tenant_id, name, type, method_key, default_account_id,' +
      ' is_enabled) VALUES ($1, $2, $3, $4, $5, $6, true)',
    [randomUUID(), ids.tenantA, 'Bank transfer', 'bank', 'bank_transfer', ACCOUNTING.bank],
  )
  await fixture.query(
    'INSERT INTO public.bank_accounts (id, tenant_id, account_name, bank_name, account_id, is_default,' +
      ' is_active) VALUES ($1, $2, $3, $4, $5, true, true)',
    [randomUUID(), ids.tenantA, 'Main bank', 'Test bank', ACCOUNTING.bank],
  )
}

/** An approved payable statement with real ledger evidence, ready to be settled. */
async function seedPayable(amounts: readonly string[]): Promise<string> {
  for (const amount of amounts) await earn(ids.stylistA, ids.branchKuwait, amount)
  const entries = await entriesOf(ids.stylistA)
  const id = await seedStatement({
    payoutNo: 'PAY-000901',
    status: 'approved',
    disposition: 'payable',
    totalAmount: sumThousandths(entries.map((entry) => entry.amount)),
      eventIds: entries.map((entry) => entry.id),
      claimed: true,
  })
  return id
}

describe('station 4.6 US4: the CSV export contract and its authorization (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(() => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()
  })

  afterAll(() => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    fixture = await createSalon46Fixture({ migrations: 'all' })
    const basePool = pgliteAsPool(fixture.pglite)
    testPool = {
      connect: () => basePool.connect(),
      async query(queryOrText: QueryConfig, values?: unknown[]) {
        const client = await basePool.connect()
        try {
          return await client.query(queryOrText, values)
        } finally {
          client.release()
        }
      },
    }
  })

  afterEach(async () => {
    if (fixture) await fixture.close()
  })

  it('exports the complete membership of a statement whatever the pagination of the screen asks', async () => {
    await actAs(ids.managerA, ids.tenantA)

    await earn(ids.stylistA, ids.branchKuwait, '100.000')
    await earn(ids.stylistA, ids.branchKuwait, '50.000')
    await earn(ids.stylistA, ids.branchDubai, '25.000')
    const entries = await entriesOf(ids.stylistA)
    expect(entries).toHaveLength(3)

    const id = await seedStatement({
      payoutNo: 'PAY-000901',
      status: 'approved',
      disposition: 'payable',
      totalAmount: sumThousandths(entries.map((entry) => entry.amount)),
      eventIds: entries.map((entry) => entry.id),
      claimed: true,
    })

    const response = await exportCsv(id, '?page=1&pageSize=1')
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/csv; charset=utf-8')
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    const disposition = response.headers.get('content-disposition') ?? ''
    expect(disposition).toContain('attachment')
    expect(disposition).toContain('filename=' + QUOTE + 'salon-commission-PAY-000901-2026-11-e1.csv' + QUOTE)

    const { bytes, text } = await fileOf(response)
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf])
    expect(text.startsWith(BOM)).toBe(true)
    expect(text.slice(1)).toContain(CRLF)

    const records = recordsOf(text)
    expect(records[0]).toEqual([...COLUMNS])
    expect(records.slice(1).map((row) => cell(row, 'record_type'))).toEqual([
      'STATEMENT',
      'EVENT',
      'EVENT',
      'EVENT',
      'TOTAL',
    ])

    const total = rowsOfType(records, 'TOTAL')[0]
    const events = rowsOfType(records, 'EVENT')
    expect(cell(total, 'event_count')).toBe('3')
    expect(sumThousandths(events.map((row) => cell(row, 'commission_amount')))).toBe(cell(total, 'net'))
    expect(cell(total, 'exact_due')).toBe(
      fromThousandths(toThousandths(cell(total, 'net')) + toThousandths(cell(total, 'carry_in'))),
    )
    expect(new Set(events.map((row) => cell(row, 'event_id'))).size).toBe(3)
    expect(events.map((row) => cell(row, 'event_id')).sort()).toEqual(
      entries.map((entry) => entry.id).sort(),
    )

    // The event evidence of contracts/csv.md section 2.
    for (const row of events) {
      for (const column of [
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
      ]) {
        expect(cell(row, column)).not.toBe('')
      }
      expect(cell(row, 'event_time_utc')).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
      expect(cell(row, 'business_date')).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    }
  })

  it('exports a frozen approved statement without the ledger activity that came later', async () => {
    await actAs(ids.managerA, ids.tenantA)

    await earn(ids.stylistA, ids.branchKuwait, '100.000')
    await earn(ids.stylistA, ids.branchKuwait, '50.000')
    const frozen = await entriesOf(ids.stylistA)
    expect(frozen).toHaveLength(2)

    const id = await seedStatement({
      payoutNo: 'PAY-000902',
      status: 'approved',
      disposition: 'payable',
      totalAmount: sumThousandths(frozen.map((entry) => entry.amount)),
      eventIds: frozen.map((entry) => entry.id),
      claimed: true,
    })

    // The ledger moves on after the approval.
    fixture.setOperationInstant('2026-11-20T09:00:00.000Z')
    await earn(ids.stylistA, ids.branchKuwait, '70.000')
    const after = await entriesOf(ids.stylistA)
    expect(after).toHaveLength(3)
    const late = after.filter((entry) => !frozen.some((frozenEntry) => frozenEntry.id === entry.id))
    expect(late).toHaveLength(1)

    const { text } = await fileOf(await exportCsv(id))
    const records = recordsOf(text)
    const exported = rowsOfType(records, 'EVENT').map((row) => cell(row, 'event_id'))

    expect(exported).toHaveLength(2)
    expect(exported.sort()).toEqual(frozen.map((entry) => entry.id).sort())
    expect(exported).not.toContain(late[0].id)
    expect(cell(rowsOfType(records, 'TOTAL')[0], 'event_count')).toBe('2')
  })

  it('exports a draft with its creator evidence and its current draft membership', async () => {
    await actAs(ids.managerA, ids.tenantA)

    await earn(ids.stylistA, ids.branchKuwait, '100.000')
    const entries = await entriesOf(ids.stylistA)
    const id = await seedStatement({
      payoutNo: 'PAY-000903',
      status: 'draft',
      totalAmount: sumThousandths(entries.map((entry) => entry.amount)),
      eventIds: entries.map((entry) => entry.id),
      claimed: false,
    })

    const { text } = await fileOf(await exportCsv(id))
    const records = recordsOf(text)
    const statement = rowsOfType(records, 'STATEMENT')[0]

    expect(cell(statement, 'status')).toBe('DRAFT')
    expect(cell(statement, 'disposition')).toBe('')
    expect(valueOf(records, 'created_by')).toBe(ids.managerA)
    expect(valueOf(records, 'created_at_utc')).toBe('2026-11-01T08:00:00.000Z')
    expect(rowsOfType(records, 'EVENT')).toHaveLength(1)
    for (const column of [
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
      'payable',
      'settled',
      'rounding_difference',
    ]) {
      expect(records.slice(1).every((row) => cell(row, column) === '')).toBe(true)
    }
  })

  it('exports an approved statement of a closed month without payment or voucher evidence', async () => {
    await actAs(ids.managerA, ids.tenantA)

    const id = await seedStatement({
      payoutNo: 'PAY-000904',
      status: 'approved',
      disposition: 'closed_zero',
      totalAmount: '0.000',
    })

    const { text } = await fileOf(await exportCsv(id))
    const records = recordsOf(text)
    const total = rowsOfType(records, 'TOTAL')[0]

    expect(cell(rowsOfType(records, 'STATEMENT')[0], 'disposition')).toBe('closed_zero')
    expect(cell(total, 'exact_due')).toBe('0.000')
    expect(cell(total, 'event_count')).toBe('0')
    expect(rowsOfType(records, 'EVENT')).toHaveLength(0)
    expect(valueOf(records, 'approved_by')).toBe(ids.managerA)
    for (const column of [
      'payable',
      'settled',
      'rounding_difference',
      'paid_by',
      'paid_at_utc',
      'payment_method',
      'payment_reference',
      'auto_posted',
      'posting_note',
      'voucher_type',
      'voucher_id',
    ]) {
      expect(records.slice(1).every((row) => cell(row, column) === '')).toBe(true)
    }
  })

  it('exports the carried sources of a statement as their own rows', async () => {
    await actAs(ids.managerA, ids.tenantA)

    const source = await seedStatement({
      payoutNo: 'PAY-000800',
      status: 'approved',
      disposition: 'carry_forward',
      totalAmount: '-3.000',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
    })
    const second = await seedStatement({
      payoutNo: 'PAY-000801',
      status: 'approved',
      disposition: 'carry_forward',
      totalAmount: '-1.500',
      periodStart: '2026-09-01',
      periodEnd: '2026-09-30',
    })

    await earn(ids.stylistA, ids.branchKuwait, '100.000')
    const entries = await entriesOf(ids.stylistA)
    const id = await seedStatement({
      payoutNo: 'PAY-000905',
      status: 'approved',
      disposition: 'payable',
      totalAmount: '5.500',
      carrySourceIds: [source, second],
      eventIds: entries.map((entry) => entry.id),
      claimed: true,
    })

    const { text } = await fileOf(await exportCsv(id))
    const records = recordsOf(text)
    const carries = rowsOfType(records, 'CARRY')
    const total = rowsOfType(records, 'TOTAL')[0]

    expect(carries).toHaveLength(2)
    // Ordered by source month, then source edition, then source identifier.
    expect(carries.map((row) => cell(row, 'carry_source_number'))).toEqual([
      'PAY-000801',
      'PAY-000800',
    ])
    expect(carries.map((row) => cell(row, 'carry_source_month'))).toEqual(['2026-09', '2026-10'])
    expect(carries.map((row) => cell(row, 'carry_source_edition'))).toEqual(['1', '1'])
    expect(carries.map((row) => cell(row, 'carry_amount'))).toEqual(['-1.500', '-3.000'])
    expect(sumThousandths(carries.map((row) => cell(row, 'carry_amount')))).toBe(cell(total, 'carry_in'))
    expect(cell(total, 'carry_in')).toBe('-4.500')
    expect(cell(total, 'exact_due')).toBe(
      fromThousandths(toThousandths(cell(total, 'net')) + toThousandths(cell(total, 'carry_in'))),
    )
  })

  it('exports the transfer evidence, the posting outcome and the voucher of a settled statement', async () => {
    await seedAccounting({ autoPost: true })
    const id = await seedPayable(['100.000'])

    await actAs(ids.payerA, ids.tenantA)
    const paid = await pay(id, TRANSFER)
    expect(paid.status).toBe(200)

    await actAs(ids.managerA, ids.tenantA)
    const { text } = await fileOf(await exportCsv(id))
    const records = recordsOf(text)
    const total = rowsOfType(records, 'TOTAL')[0]

    expect(cell(rowsOfType(records, 'STATEMENT')[0], 'status')).toBe('PAID')
    expect(valueOf(records, 'paid_by')).toBe(ids.payerA)
    expect(valueOf(records, 'payment_method')).toBe('bank_transfer')
    expect(valueOf(records, 'payment_reference')).toBe('BANK-20261201-018')
    expect(valueOf(records, 'auto_posted')).toBe('true')
    // A posted voucher leaves no posting note: the column is empty on every record.
    expect(records.slice(1).every((row) => cell(row, 'posting_note') === '')).toBe(true)
    expect(valueOf(records, 'voucher_type')).toBe('commission_payout')
    expect(valueOf(records, 'voucher_id')).toBe(id)
    expect(valueOf(records, 'settled')).toBe(cell(total, 'exact_due'))
    expect(
      fromThousandths(toThousandths(cell(total, 'settled')) - toThousandths(cell(total, 'exact_due'))),
    ).toBe(cell(total, 'rounding_difference'))
  })

  it('exports the durable evidence of a settlement that skipped the posting', async () => {
    await seedAccounting({ autoPost: false })
    const id = await seedPayable(['100.000'])

    await actAs(ids.payerA, ids.tenantA)
    const paid = await pay(id, TRANSFER)
    expect(paid.status).toBe(200)

    await actAs(ids.managerA, ids.tenantA)
    const { text } = await fileOf(await exportCsv(id))
    const records = recordsOf(text)

    expect(valueOf(records, 'auto_posted')).toBe('false')
    expect(valueOf(records, 'posting_note')).toBe('posting skipped: auto-post off')
    expect(valueOf(records, 'payment_reference')).toBe('BANK-20261201-018')
    for (const column of ['voucher_type', 'voucher_id']) {
      expect(records.slice(1).every((row) => cell(row, column) === '')).toBe(true)
    }
  })

  it('exports Arabic names and protects a name that could start a formula', async () => {
    await actAs(ids.managerA, ids.tenantA)

    const arabic = await seedStatement({
      payoutNo: 'PAY-000906',
      status: 'approved',
      disposition: 'payable',
      totalAmount: '1.000',
      employeeName: 'سارة العلي',
    })
    const formula = await seedStatement({
      payoutNo: 'PAY-000907',
      // A second edition of the same month and employee would break the unique
      // edition index; the second name is the statement of another employee.
      userId: ids.stylistA2,
      status: 'approved',
      disposition: 'payable',
      totalAmount: '1.000',
      employeeName: '=CMD()',
    })

    const arabicFile = recordsOf((await fileOf(await exportCsv(arabic))).text)
    expect(cell(rowsOfType(arabicFile, 'STATEMENT')[0], 'employee_name')).toBe('سارة العلي')

    const formulaFile = recordsOf((await fileOf(await exportCsv(formula))).text)
    expect(cell(rowsOfType(formulaFile, 'STATEMENT')[0], 'employee_name')).toBe(APOSTROPHE + '=CMD()')

    // The filename never carries the name of the employee.
    const response = await exportCsv(formula)
    const disposition = response.headers.get('content-disposition') ?? ''
    expect(disposition).not.toContain('CMD')
    expect(disposition).toContain('salon-commission-PAY-000907-2026-11-e1.csv')
  })

  it('refuses a request without a company session', async () => {
    await actAsNobody()
    const id = await seedStatement({ payoutNo: 'PAY-000908', status: 'approved', disposition: 'payable' })

    const response = await exportCsv(id)
    expect(response.status).toBe(401)
    expect(await response.text()).not.toContain('record_type')
  })

  it('refuses an actor without manageCommissions', async () => {
    const id = await seedStatement({ payoutNo: 'PAY-000909', status: 'approved', disposition: 'payable' })

    await actAs(ids.nobodyA, ids.tenantA)
    expect((await exportCsv(id)).status).toBe(403)

    // The settlement payer holds manageAccounting and not manageCommissions.
    await actAs(ids.payerA, ids.tenantA)
    const refused = await exportCsv(id)
    expect(refused.status).toBe(403)
    expect(await refused.text()).not.toContain('record_type')
  })

  it('refuses a branch-limited actor before any evidence is read', async () => {
    await actAs(ids.scopedA, ids.tenantA)
    const id = await seedStatement({ payoutNo: 'PAY-000910', status: 'approved', disposition: 'payable' })

    const response = await exportCsv(id)
    expect(response.status).toBe(403)
    const body = (await response.json()) as Record<string, unknown>
    expect(String(body.code ?? body.reason ?? '')).toBe('COMPANY_SCOPE_REQUIRED')
    expect(body).not.toHaveProperty('data')
  })

  it('answers a foreign, unknown or legacy-origin statement like a statement that does not exist', async () => {
    await actAs(ids.managerA, ids.tenantA)

    const foreign = await seedStatement({
      payoutNo: 'PAY-000911',
      status: 'approved',
      disposition: 'payable',
      tenantId: ids.tenantB,
      userId: ids.stylistB,
      employeeName: 'Stylist B',
    })
    const legacy = await fixture.seedLegacyPayout({
      tenantId: ids.tenantA,
      payoutNo: 'PAY-000912',
      userId: ids.stylistA,
      totalAmount: '5.000',
      commissionsCount: 1,
      status: 'approved',
    })

    for (const id of [foreign, legacy, randomUUID()]) {
      const response = await exportCsv(id)
      expect(response.status).toBe(404)
      const body = (await response.json()) as Record<string, unknown>
      expect(String(body.code ?? '')).toBe('STATEMENT_NOT_FOUND')
      expect(JSON.stringify(body)).not.toContain('Stylist B')
    }
  })

  it('exports nothing of a statement of another company through the file of this company', async () => {
    await actAs(ids.managerA, ids.tenantA)

    await earn(ids.stylistA, ids.branchKuwait, '100.000')
    const entries = await entriesOf(ids.stylistA)
    const mine = await seedStatement({
      payoutNo: 'PAY-000913',
      status: 'approved',
      disposition: 'payable',
      totalAmount: sumThousandths(entries.map((entry) => entry.amount)),
      eventIds: entries.map((entry) => entry.id),
      claimed: true,
    })

    const foreign = await seedStatement({
      payoutNo: 'PAY-000914',
      status: 'approved',
      disposition: 'payable',
      tenantId: ids.tenantB,
      userId: ids.stylistB,
      employeeName: 'Stylist B',
    })

    const { text } = await fileOf(await exportCsv(mine))
    expect(text).not.toContain('Stylist B')
    expect(text).not.toContain(foreign)
    expect(text).toContain('PAY-000913')
  })
})
