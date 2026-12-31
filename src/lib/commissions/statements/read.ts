/**
 * Station 4.6: the authorized reads of the salon commission statement
 * (specs/003-salon-commission-statement/contracts/api.md sections 3, 4, 6 and 8).
 *
 * Every read runs inside the tenant transaction of its route and filters on
 * the tenant explicitly, on top of the row level security of the tables
 * (WSR-012). A statement of another company is answered like a statement that
 * does not exist.
 *
 * Amounts travel as decimal strings and dates as ISO text, so no value of the
 * answer depends on the parser of the driver.
 */

import { sql } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db/tenant-context'
import {
  absThousandths,
  addThousandths,
  classifyApprovalResult,
  fromThousandths,
  settlementOf,
  statementTotalsOf,
  sumThousandths,
  toThousandths,
} from './money'
import { rowsOf } from './repository'
import type { SalonStatementCsvSnapshot } from './csv'
import { recordedZonesOf, salonStatementMonthCutoff } from './cutoff'
import { salonStatementReviewDigest } from './review'
import { sampleOperationClock } from '@/lib/commissions/posting-rules'
import { roundMoney } from '@/lib/money/money'

/** The lifecycle of a statement, as the API speaks it. */
export type SalonStatementState = 'DRAFT' | 'APPROVED' | 'PAID'

const STATE_OF: Record<string, SalonStatementState> = {
  draft: 'DRAFT',
  approved: 'APPROVED',
  paid: 'PAID',
}

const STATUS_OF: Record<SalonStatementState, string> = {
  DRAFT: 'draft',
  APPROVED: 'approved',
  PAID: 'paid',
}

function stateOf(status: string): SalonStatementState {
  const state = STATE_OF[status]
  if (!state) throw new Error(`A salon statement carries an unexpected status: "${status}"`)
  return state
}

interface HeaderRow {
  id: string
  payout_no: string
  user_id: string
  employee_name: string
  currency: string
  period_start: string
  period_end: string
  edition: number
  status: string
  commissions_count: number
  total_amount: string
  disposition: string | null
  approved_by: string | null
  approved_at: string | null
  paid_by: string | null
  paid_at: string | null
  payment_method: string | null
  payment_reference: string | null
  settled_amount: string | null
  auto_posted: boolean | null
  posting_note: string | null
  created_by: string
  created_at: string
}

const HEADER_COLUMNS = sql`
  id, payout_no, user_id, employee_name, currency,
  period_start::text AS period_start, period_end::text AS period_end,
  edition, status, commissions_count, total_amount::text AS total_amount,
  disposition, approved_by,
  to_char(approved_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS approved_at,
  paid_by,
  to_char(paid_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS paid_at,
  payment_method, payment_reference, settled_amount::text AS settled_amount,
  auto_posted, posting_note, created_by,
  to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at
`

interface TotalsRow {
  payout_id: string
  net: string
  carry_in: string
}

/** The exact totals of the membership of a page of statements. */
async function totalsOf(db: TenantDb, tenantId: string, ids: string[]): Promise<Map<string, TotalsRow>> {
  const totals = new Map<string, TotalsRow>()
  if (ids.length === 0) return totals

  // One bound parameter per identifier: a driver that binds an array as one
  // text value cannot be read as a uuid[] by the server.
  const identifiers = sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  )

  const rows = await rowsOf<TotalsRow>(
    db,
    sql`
      SELECT l.payout_id,
             COALESCE(SUM(e.commission_amount), 0.000)::text AS net,
             COALESCE(SUM(c.total_amount), 0.000)::text AS carry_in
        FROM salon_statement_lines l
        LEFT JOIN salon_commission_entries e
          ON e.tenant_id = l.tenant_id AND e.id = l.event_id
        LEFT JOIN commission_payouts c
          ON c.tenant_id = l.tenant_id AND c.id = l.carry_from_id
       WHERE l.tenant_id = ${tenantId}
         AND l.payout_id IN (${identifiers})
       GROUP BY l.payout_id
    `,
  )

  for (const row of rows) totals.set(row.payout_id, row)
  return totals
}

export interface SalonStatementListItem {
  id: string
  number: string
  employeeId: string
  employeeName: string
  month: string
  edition: number
  currency: string
  state: SalonStatementState
  disposition: string | null
  eventCount: number
  net: string
  carryIn: string
  due: string
}

export interface SalonStatementListFilters {
  userId?: string
  month?: string
  currency?: string
  status?: SalonStatementState
  page: number
  pageSize: number
}

/** The salon statements of the company, newest month and edition first. */
export async function listSalonStatements(
  db: TenantDb,
  tenantId: string,
  filters: SalonStatementListFilters,
): Promise<{ items: SalonStatementListItem[]; page: number; pageSize: number; total: number }> {
  const conditions = [sql`tenant_id = ${tenantId}`, sql`origin = 'salon'`]
  if (filters.userId) conditions.push(sql`user_id = ${filters.userId}`)
  if (filters.month) conditions.push(sql`period_start = ${`${filters.month}-01`}::date`)
  if (filters.currency) conditions.push(sql`currency = ${filters.currency}`)
  if (filters.status) conditions.push(sql`status = ${STATUS_OF[filters.status]}`)
  const where = sql.join(conditions, sql` AND `)

  const [counted] = await rowsOf<{ total: number }>(
    db,
    sql`SELECT count(*)::int AS total FROM commission_payouts WHERE ${where}`,
  )
  const total = Number(counted?.total ?? 0)

  const headers = await rowsOf<HeaderRow>(
    db,
    sql`
      SELECT ${HEADER_COLUMNS}
        FROM commission_payouts
       WHERE ${where}
       ORDER BY period_start DESC, edition DESC, id
       LIMIT ${filters.pageSize} OFFSET ${(filters.page - 1) * filters.pageSize}
    `,
  )

  const totals = await totalsOf(db, tenantId, headers.map((header) => header.id))

  return {
    items: headers.map((header) => {
      const row = totals.get(header.id)
      const net = row?.net ?? '0.000'
      const carryIn = row?.carry_in ?? '0.000'
      return {
        id: header.id,
        number: header.payout_no,
        employeeId: header.user_id,
        employeeName: header.employee_name,
        month: header.period_start.slice(0, 7),
        edition: header.edition,
        currency: header.currency,
        state: stateOf(header.status),
        disposition: header.disposition,
        eventCount: header.commissions_count,
        net,
        carryIn,
        due: addThousandths(net, carryIn),
      }
    }),
    page: filters.page,
    pageSize: filters.pageSize,
    total,
  }
}

/** One event of the evidence of a statement (contracts/api.md section 6). */
export interface SalonStatementEvent {
  id: string
  kind: string
  postedAt: string
  businessDate: string
  postingZone: string
  earningBranchId: string
  eventBranchId: string
  sourceSaleId: string
  sourceLineId: string
  itemId: string
  shareBps: number
  commissionAmount: string
  parentId: string | null
  originalEarningDate: string | null
}

/** One incoming carried source of a statement. */
export interface SalonStatementCarrySource {
  id: string
  number: string
  month: string
  edition: number
  amount: string
  claimed: boolean
}

/** One approved destination that consumed the carry of this statement. */
export interface SalonStatementCarryDestination {
  id: string
  number: string
  month: string
  edition: number
}

/** One live payroll allocation that owns an approved payable statement. */
export interface SalonStatementPayrollAllocation {
  slipId: string
  slipNo: string
  runId: string | null
  runNo: string | null
  currency: string
  payable: string
  difference: string
  allocatedAt: string
}

export interface SalonStatementDetail {
  id: string
  number: string
  employee: { id: string; name: string }
  month: string
  edition: number
  currency: string
  status: SalonStatementState
  disposition: string | null
  eventCount: number
  totals: {
    gross: string
    deductions: string
    net: string
    carryIn: string
    due: string
    payable: string | null
    settled: string | null
    difference: string | null
  }
  carrySources: SalonStatementCarrySource[]
  carryDestinations: SalonStatementCarryDestination[]
  events: { items: SalonStatementEvent[]; page: number; pageSize: number; total: number }
  approvalEligible: boolean
  /**
   * The authoritative instant the month of a draft closes in every recorded
   * earning timezone, while it is still open (contracts/api.md section 6);
   * null once the month is closed, and for every other state.
   */
  earliestApprovalAt: string | null
  approval: { actorId: string; at: string } | null
  payment: {
    actorId: string
    at: string
    method: string | null
    reference: string | null
    settledAmount: string | null
    autoPosted: boolean | null
    postingNote: string | null
  } | null
  /** The live payroll allocation that owns this statement, when present. */
  payrollAllocation: SalonStatementPayrollAllocation | null
  createdBy: string
  createdAt: string
  reviewDigest: string
}

/**
 * The snapshot of one statement: everything the answer of the screen needs,
 * read by ONE statement. The page of the evidence and the inputs of the
 * review digest therefore describe the same membership, whatever a concurrent
 * request of the company writes while the screen is read (P1-5 of the review
 * of the station).
 */
interface StatementSnapshot {
  header: HeaderRow
  gross: string
  deductions: string
  net: string
  eventCount: number
  /** The whole membership, in the order of the page. */
  digestEvents: Array<{ id: string; amount: string; postingZone: string }>
  carrySources: Array<{
    id: string
    number: string
    period_start: string
    edition: number
    amount: string
    claimed: boolean
  }>
  carryDestinations: Array<{
    id: string
    number: string
    period_start: string
    edition: number
  }>
  /** The page of the evidence the screen shows. */
  page: Array<{
    id: string
    kind: string
    amount: string
    posted_at: string
    business_date: string
    posting_zone: string
    earning_branch_id: string
    event_branch_id: string
    source_sale_id: string
    source_line_id: string
    item_id: string
    share_bps: number
    parent_id: string | null
    original_earning_date: string | null
  }>
  /** The live payroll allocation that owns the statement, when present. */
  payrollAllocation: {
    slip_id: string
    slip_no: string
    run_id: string | null
    run_no: string | null
    currency: string
    payable: string
    difference: string
    allocated_at: string
  } | null
}

/**
 * One statement of the company, with its exact totals, its paginated event
 * evidence, its carried sources and its deterministic review digest. Null when
 * the statement is not one of this company.
 */
export async function readSalonStatement(
  db: TenantDb,
  tenantId: string,
  id: string,
  pagination: { page: number; pageSize: number },
): Promise<SalonStatementDetail | null> {
  // ONE snapshot for the whole answer: the header, the page of the evidence,
  // the totals and the inputs of the review digest are read by ONE statement,
  // so a draft that is refreshed while the screen is read can never make the
  // page describe one membership while the digest covers another one (P1-5 of
  // the review of the station).
  const [row] = await rowsOf<{ snapshot: StatementSnapshot | null }>(
    db,
    sql`
      WITH membership AS (
        SELECT e.id AS id, e.kind AS kind, e.commission_amount::text AS amount,
               e.posted_at AS posted_at_sort,
               to_char(e.posted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS posted_at,
               e.business_date::text AS business_date, e.posting_zone AS posting_zone,
               e.earning_branch_id AS earning_branch_id, e.branch_id AS event_branch_id,
               e.source_sale_id AS source_sale_id, e.source_line_id AS source_line_id,
               e.item_id AS item_id, e.share_bps AS share_bps, e.parent_id AS parent_id,
               p.business_date::text AS original_earning_date
          FROM salon_statement_lines l
          JOIN salon_commission_entries e
            ON e.tenant_id = l.tenant_id AND e.id = l.event_id
          LEFT JOIN salon_commission_entries p
            ON p.tenant_id = e.tenant_id AND p.id = e.parent_id
         WHERE l.tenant_id = ${tenantId} AND l.payout_id = ${id}
      ),
      carry AS (
        SELECT l.carry_from_id AS id, p.payout_no AS number, p.period_start::text AS period_start,
               p.edition AS edition, p.total_amount::text AS amount, l.claimed AS claimed
          FROM salon_statement_lines l
          JOIN commission_payouts p
            ON p.tenant_id = l.tenant_id AND p.id = l.carry_from_id
         WHERE l.tenant_id = ${tenantId} AND l.payout_id = ${id}
      ),
      destinations AS (
        SELECT l.payout_id AS id, p.payout_no AS number, p.period_start::text AS period_start,
               p.edition AS edition
          FROM salon_statement_lines l
          JOIN commission_payouts p
            ON p.tenant_id = l.tenant_id AND p.id = l.payout_id
         WHERE l.tenant_id = ${tenantId} AND l.carry_from_id = ${id} AND l.claimed
      ),
      payroll_alloc AS (
        SELECT spa.slip_id AS slip_id, s.slip_no AS slip_no,
               s.payroll_run_id AS run_id, r.run_no AS run_no,
               spa.currency AS currency,
               spa.payable::text AS payable,
               spa.difference::text AS difference,
               to_char(spa.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS allocated_at
          FROM salon_payroll_allocations spa
          JOIN salary_slips s
            ON s.tenant_id = spa.tenant_id AND s.id = spa.slip_id
          LEFT JOIN payroll_runs r
            ON r.tenant_id = s.tenant_id AND r.id = s.payroll_run_id
         WHERE spa.tenant_id = ${tenantId}
           AND spa.payout_id = ${id}
           AND spa.released_at IS NULL
         LIMIT 1
      )
      SELECT json_build_object(
        'header', (SELECT to_jsonb(h) FROM (
            SELECT ${HEADER_COLUMNS}
              FROM commission_payouts
             WHERE tenant_id = ${tenantId} AND origin = 'salon' AND id = ${id}
             LIMIT 1) h),
        'gross', (SELECT COALESCE(SUM(CASE WHEN kind = 'earn' THEN amount::numeric END), 0.000)::text FROM membership),
        'deductions', (SELECT COALESCE(SUM(CASE WHEN kind <> 'earn' THEN amount::numeric END), 0)::text FROM membership),
        'net', (SELECT COALESCE(SUM(amount::numeric), 0.000)::text FROM membership),
        'eventCount', (SELECT count(*)::int FROM membership),
        'digestEvents', (SELECT COALESCE(json_agg(json_build_object('id', id, 'amount', amount, 'postingZone', posting_zone) ORDER BY posted_at_sort, id), '[]'::json) FROM membership),
        'carrySources', (SELECT COALESCE(json_agg(to_jsonb(c) ORDER BY c.period_start, c.edition, c.id), '[]'::json) FROM carry c),
        'carryDestinations', (SELECT COALESCE(json_agg(to_jsonb(d) ORDER BY d.period_start, d.edition, d.id), '[]'::json) FROM destinations d),
        'page', (SELECT COALESCE(json_agg(to_jsonb(m) ORDER BY m.posted_at_sort, m.id), '[]'::json)
                   FROM (SELECT * FROM membership
                          ORDER BY posted_at_sort, id
                          LIMIT ${pagination.pageSize} OFFSET ${(pagination.page - 1) * pagination.pageSize}) m),
        'payrollAllocation', (SELECT to_jsonb(pa) FROM payroll_alloc pa)
      ) AS snapshot
    `,
  )
  const snapshot = row?.snapshot ?? null
  if (!snapshot || !snapshot.header) return null

  const header: HeaderRow = snapshot.header
  const aggregates = {
    gross: snapshot.gross,
    deductions: snapshot.deductions,
    net: snapshot.net,
    events: snapshot.eventCount,
  }

  const carrySources = snapshot.carrySources

  // Only an approved destination consumed the carry; a draft preview consumes
  // nothing and is never named here.
  const carryDestinations = snapshot.carryDestinations

  // The page of the evidence, and the whole membership that feeds the digest:
  // the page of the answer is a view of the evidence, the digest covers all
  // of it.
  const events = snapshot.page
  const reviewed = snapshot.digestEvents

  const state = stateOf(header.status)

  // The cutoff of the month, read the way the approval decides it: a draft of a
  // month that is still open in one recorded earning timezone carries the
  // instant the approval becomes possible.
  let earliestApprovalAt: string | null = null
  if (state === 'DRAFT' && reviewed.length > 0) {
    const cutoff = await salonStatementMonthCutoff(
      db,
      header.period_start,
      recordedZonesOf(reviewed.map((event) => ({ postingZone: event.postingZone }))),
      await sampleOperationClock(db),
    )
    earliestApprovalAt = cutoff.closed ? null : cutoff.earliestApprovalAt
  }

  const gross = aggregates?.gross ?? '0.000'
  const deductions = absThousandths(aggregates?.deductions ?? '0.000')
  const net = aggregates?.net ?? '0.000'
  const carryIn = sumThousandths(carrySources.map((source) => source.amount))
  const due = addThousandths(net, carryIn)

  const payable =
    state === 'APPROVED' && header.disposition === 'payable'
      ? classifyApprovalResult(due, header.currency).payable
      : null
  const rawSettled = header.settled_amount
  const settled = rawSettled !== null ? roundMoney(rawSettled, header.currency) : null
  const difference =
    state === 'PAID' && rawSettled !== null
      ? fromThousandths(toThousandths(rawSettled) - toThousandths(due))
      : null

  const reviewDigest = salonStatementReviewDigest({
    tenantId,
    statementId: header.id,
    employeeId: header.user_id,
    employeeName: header.employee_name,
    currency: header.currency,
    periodStart: header.period_start,
    periodEnd: header.period_end,
    edition: header.edition,
    events: reviewed.map((event) => ({
      id: event.id,
      amount: event.amount,
      postingZone: event.postingZone,
    })),
    carrySources: carrySources.map((source) => ({ id: source.id, amount: source.amount })),
    totals: { gross, deductions, net, carryIn, due },
  })

  return {
    id: header.id,
    number: header.payout_no,
    employee: { id: header.user_id, name: header.employee_name },
    month: header.period_start.slice(0, 7),
    edition: header.edition,
    currency: header.currency,
    status: state,
    disposition: header.disposition,
    eventCount: Number(aggregates?.events ?? 0),
    totals: { gross, deductions, net, carryIn, due, payable, settled, difference },
    carrySources: carrySources.map((source) => ({
      id: source.id,
      number: source.number,
      month: source.period_start.slice(0, 7),
      edition: source.edition,
      amount: source.amount,
      claimed: source.claimed,
    })),
    carryDestinations: carryDestinations.map((destination) => ({
      id: destination.id,
      number: destination.number,
      month: destination.period_start.slice(0, 7),
      edition: destination.edition,
    })),
    events: {
      items: events.map((event) => ({
        id: event.id,
        kind: event.kind,
        postedAt: event.posted_at,
        businessDate: event.business_date,
        postingZone: event.posting_zone,
        earningBranchId: event.earning_branch_id,
        eventBranchId: event.event_branch_id,
        sourceSaleId: event.source_sale_id,
        sourceLineId: event.source_line_id,
        itemId: event.item_id,
        shareBps: event.share_bps,
        commissionAmount: event.amount,
        parentId: event.parent_id,
        originalEarningDate: event.original_earning_date,
      })),
      page: pagination.page,
      pageSize: pagination.pageSize,
      total: Number(aggregates?.events ?? 0),
    },
    approvalEligible: state === 'DRAFT',
    earliestApprovalAt,
    approval:
      header.approved_by && header.approved_at
        ? { actorId: header.approved_by, at: header.approved_at }
        : null,
    payment:
      header.paid_by && header.paid_at
        ? {
            actorId: header.paid_by,
            at: header.paid_at,
            method: header.payment_method,
            reference: header.payment_reference,
            settledAmount: settled,
            autoPosted: header.auto_posted,
            postingNote: header.posting_note,
          }
        : null,
    payrollAllocation: snapshot.payrollAllocation
      ? {
          slipId: snapshot.payrollAllocation.slip_id,
          slipNo: snapshot.payrollAllocation.slip_no,
          runId: snapshot.payrollAllocation.run_id,
          runNo: snapshot.payrollAllocation.run_no,
          currency: snapshot.payrollAllocation.currency,
          payable: snapshot.payrollAllocation.payable,
          difference: snapshot.payrollAllocation.difference,
          allocatedAt: snapshot.payrollAllocation.allocated_at,
        }
      : null,
    createdBy: header.created_by,
    createdAt: header.created_at,
    reviewDigest,
  }
}

export interface SalonStatementStaffItem {
  id: string
  name: string
  active: boolean
  currencies: string[]
}

/**
 * The employees a statement may be prepared for: the people of the company that
 * hold salon commission evidence or a salon statement, a deactivated person
 * included (contracts/api.md section 3). The picker carries no amount.
 */
export async function listSalonStatementStaff(
  db: TenantDb,
  tenantId: string,
  filters: { search: string; page: number; pageSize: number },
): Promise<{ items: SalonStatementStaffItem[]; page: number; pageSize: number; total: number }> {
  const search = filters.search.trim()
  const eligible = sql`
    tenant_id = ${tenantId}
    AND (
      EXISTS (
        SELECT 1 FROM salon_commission_entries e
         WHERE e.tenant_id = users.tenant_id AND e.user_id = users.id
      )
      OR EXISTS (
        SELECT 1 FROM commission_payouts p
         WHERE p.tenant_id = users.tenant_id AND p.user_id = users.id AND p.origin = 'salon'
      )
    )
    AND (${search} = '' OR users.full_name ILIKE ${'%' + search + '%'})
  `

  const [counted] = await rowsOf<{ total: number }>(
    db,
    sql`SELECT count(*)::int AS total FROM users WHERE ${eligible}`,
  )

  const rows = await rowsOf<{ id: string; full_name: string; is_active: boolean; currencies: string[] }>(
    db,
    sql`
      SELECT id, full_name, is_active,
             ARRAY(
               SELECT DISTINCT e.currency FROM salon_commission_entries e
                WHERE e.tenant_id = users.tenant_id AND e.user_id = users.id
                ORDER BY e.currency
             ) AS currencies
        FROM users
       WHERE ${eligible}
       ORDER BY full_name, id
       LIMIT ${filters.pageSize} OFFSET ${(filters.page - 1) * filters.pageSize}
    `,
  )

  return {
    items: rows.map((row) => ({
      id: row.id,
      name: row.full_name,
      active: row.is_active,
      currencies: row.currencies ?? [],
    })),
    page: filters.page,
    pageSize: filters.pageSize,
    total: Number(counted?.total ?? 0),
  }
}

/**
 * The reason a settlement is unavailable, named by a code.
 *
 * The answer of the API keeps the sentence it always answered, and it names
 * the reason in a code beside it: the screen reads the sentence of the
 * catalog of its reader, and the code is the same in every language.
 */
export type PayableUnavailableReasonCode = 'CURRENCY_MISMATCH' | 'NOT_PAYABLE'

export interface PayableSalonStatementItem {
  id: string
  number: string
  employeeId: string
  employeeName: string
  month: string
  edition: number
  currency: string
  /** The exact approved amount due, at scale three. */
  amountDue: string
  /** The amount the bank transfer settles, at the precision of the currency. */
  payableAmount: string | null
  approval: { actorId: string; at: string } | null
  /** Whether the company may settle this statement right now. */
  settlementEligible: boolean
  /** The actionable reason a settlement is unavailable, or null. */
  unavailableReason: string | null
  /**
   * The code of the reason, beside the sentence of the server. The answer of
   * the API stays the one it was: a client that knows only the sentence
   * keeps reading it (the contract of the answer is backward compatible).
   */
  unavailableReasonCode: PayableUnavailableReasonCode | null
}

/** The filters of the settlement queue (contracts/api.md section 8). */
export interface PayableSalonStatementFilters {
  page: number
  pageSize: number
  month?: string
  currency?: string
}

/**
 * The settlement queue of the accounting payer: the approved statements that
 * are payable, with the minimum a settlement needs and nothing else
 * (contracts/api.md section 8). The answer carries no event, no source
 * invoice, no carry chain and no commission-plan evidence, and an
 * accounting-only payer cannot reach a draft through it.
 */
export async function listPayableSalonStatements(
  db: TenantDb,
  tenantId: string,
  filters: PayableSalonStatementFilters,
): Promise<{ items: PayableSalonStatementItem[]; page: number; pageSize: number; total: number }> {
  const conditions = [
    sql`tenant_id = ${tenantId}`,
    sql`origin = 'salon'`,
    sql`status = 'approved'`,
    sql`disposition = 'payable'`,
    sql`NOT EXISTS (SELECT 1 FROM salon_payroll_allocations spa WHERE spa.tenant_id = commission_payouts.tenant_id AND spa.payout_id = commission_payouts.id AND spa.released_at IS NULL)`,
  ]
  if (filters.month) conditions.push(sql`period_start = ${`${filters.month}-01`}::date`)
  if (filters.currency) conditions.push(sql`currency = ${filters.currency}`)
  const where = sql.join(conditions, sql` AND `)

  const [counted] = await rowsOf<{ total: number }>(
    db,
    sql`SELECT count(*)::int AS total FROM commission_payouts WHERE ${where}`,
  )

  const rows = await rowsOf<{
    id: string
    payout_no: string
    user_id: string
    employee_name: string
    period_start: string
    edition: number
    currency: string
    total_amount: string
    approved_by: string | null
    approved_at: string | null
  }>(
    db,
    sql`
      SELECT id, payout_no, user_id, employee_name, period_start::text AS period_start,
             edition, currency, total_amount::text AS total_amount, approved_by,
             to_char(approved_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS approved_at
        FROM commission_payouts
       WHERE ${where}
       ORDER BY period_start, edition, id
       LIMIT ${filters.pageSize} OFFSET ${(filters.page - 1) * filters.pageSize}
    `,
  )

  // The company settles in its own currency (FR-022).
  const [company] = await rowsOf<{ currency: string | null }>(
    db,
    sql`SELECT currency FROM tenants WHERE id = ${tenantId} LIMIT 1`,
  )
  const companyCurrency = company?.currency ?? null

  return {
    items: rows.map((row) => {
      // The rounded settlement is always the evidence of the statement, in the
      // currency of the statement: the eligibility of the company is a second,
      // separate question.
      let payableAmount: string | null = null
      let unavailableReason: string | null = null
      let unavailableReasonCode: PayableUnavailableReasonCode | null = null

      try {
        payableAmount = settlementOf(row.total_amount, row.currency).payable
      } catch {
        payableAmount = null
      }

      if (companyCurrency !== row.currency) {
        unavailableReasonCode = 'CURRENCY_MISMATCH'
        unavailableReason = `The company currency cannot settle ${row.currency}.`
      } else if (payableAmount === null) {
        unavailableReasonCode = 'NOT_PAYABLE'
        unavailableReason = 'The approved amount does not settle to a payable amount.'
      }

      return {
        id: row.id,
        number: row.payout_no,
        employeeId: row.user_id,
        employeeName: row.employee_name,
        month: row.period_start.slice(0, 7),
        edition: row.edition,
        currency: row.currency,
        amountDue: row.total_amount,
        payableAmount,
        approval:
          row.approved_by && row.approved_at
            ? { actorId: row.approved_by, at: row.approved_at }
            : null,
        settlementEligible: unavailableReason === null,
        unavailableReason,
        unavailableReasonCode,
      }
    }),
    page: filters.page,
    pageSize: filters.pageSize,
    total: Number(counted?.total ?? 0),
  }
}

/** One event of the CSV snapshot, as the single statement returns it. */
interface CsvSnapshotEventRow {
  id: string
  kind: string
  commission_amount: string
  posted_at: string
  business_date: string
  posting_zone: string
  earning_branch_id: string
  event_branch_id: string
  source_sale_id: string
  source_line_id: string
  event_sale_id: string
  event_line_id: string
  item_id: string
  share_bps: number
  parent_id: string | null
  original_earning_date: string | null
}

/** One carried source of the CSV snapshot. */
interface CsvSnapshotCarryRow {
  id: string
  number: string
  period_start: string
  edition: number
  amount: string
}

interface CsvSnapshotRow {
  header: HeaderRow | null
  events: CsvSnapshotEventRow[] | null
  carries: CsvSnapshotCarryRow[] | null
  voucher: { voucher_type: string; voucher_id: string } | null
}

/**
 * The complete authorized evidence of one statement, read in ONE statement, so
 * the header, the membership, the carried sources and the voucher of the file
 * come from the same database snapshot (contracts/api.md section 10).
 *
 * The totals are the exact totals of the membership, the payable amount is the
 * one the approval decided, and the settled amount is the one the transfer
 * recorded. Null when the statement is not one of this company.
 */
export async function readSalonStatementCsvSnapshot(
  db: TenantDb,
  tenantId: string,
  id: string,
): Promise<SalonStatementCsvSnapshot | null> {
  const [row] = await rowsOf<CsvSnapshotRow>(
    db,
    sql`
      WITH header AS (
        SELECT ${HEADER_COLUMNS}
          FROM commission_payouts
         WHERE tenant_id = ${tenantId} AND origin = 'salon' AND id = ${id}
         LIMIT 1
      ),
      events AS (
        SELECT e.id, e.kind, e.commission_amount::text AS commission_amount,
               to_char(e.posted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS posted_at,
               e.business_date::text AS business_date,
               e.posting_zone, e.earning_branch_id, e.branch_id AS event_branch_id,
               e.source_sale_id, e.source_line_id, e.event_sale_id, e.event_line_id,
               e.item_id, e.share_bps, e.parent_id,
               p.business_date::text AS original_earning_date
          FROM salon_statement_lines l
          JOIN salon_commission_entries e
            ON e.tenant_id = l.tenant_id AND e.id = l.event_id
          LEFT JOIN salon_commission_entries p
            ON p.tenant_id = e.tenant_id AND p.id = e.parent_id
         WHERE l.tenant_id = ${tenantId} AND l.payout_id = ${id}
         ORDER BY e.posted_at, e.id
      ),
      carries AS (
        SELECT l.carry_from_id AS id, p.payout_no AS number,
               p.period_start::text AS period_start, p.edition,
               p.total_amount::text AS amount
          FROM salon_statement_lines l
          JOIN commission_payouts p
            ON p.tenant_id = l.tenant_id AND p.id = l.carry_from_id
         WHERE l.tenant_id = ${tenantId} AND l.payout_id = ${id}
         ORDER BY p.period_start, p.edition, p.id
      ),
      voucher AS (
        SELECT DISTINCT g.voucher_type, g.voucher_id
          FROM gl_entries g
         WHERE g.tenant_id = ${tenantId}
           AND g.voucher_type = 'commission_payout'
           AND g.voucher_id = ${id}
         LIMIT 1
      )
      SELECT (SELECT row_to_json(h) FROM header h) AS header,
             COALESCE((SELECT json_agg(row_to_json(e)) FROM events e), '[]'::json) AS events,
             COALESCE((SELECT json_agg(row_to_json(c)) FROM carries c), '[]'::json) AS carries,
             (SELECT row_to_json(v) FROM voucher v) AS voucher
    `,
  )
  if (!row || !row.header) return null

  const header = row.header
  const events = row.events ?? []
  const carries = row.carries ?? []
  const totals = statementTotalsOf(
    events.map((event) => ({ kind: event.kind, amount: event.commission_amount })),
    carries.map((carry) => carry.amount),
  )
  const state = stateOf(header.status)

  const payable =
    state === 'APPROVED' && header.disposition === 'payable'
      ? classifyApprovalResult(totals.due, header.currency).payable
      : null
  const settled = header.settled_amount
  const difference =
    state === 'PAID' && settled !== null
      ? fromThousandths(toThousandths(settled) - toThousandths(totals.due))
      : null

  return {
    id: header.id,
    number: header.payout_no,
    edition: Number(header.edition),
    employeeId: header.user_id,
    employeeName: header.employee_name,
    month: header.period_start.slice(0, 7),
    currency: header.currency,
    status: state,
    disposition: header.disposition,
    eventCount: events.length,
    gross: totals.gross,
    deductions: totals.deductions,
    net: totals.net,
    carryIn: totals.carryIn,
    due: totals.due,
    payable,
    settled,
    difference,
    createdBy: header.created_by ?? '',
    createdAt: header.created_at,
    approvedBy: header.approved_by,
    approvedAt: header.approved_at,
    paidBy: header.paid_by,
    paidAt: header.paid_at,
    paymentMethod: header.payment_method,
    paymentReference: header.payment_reference,
    autoPosted: header.auto_posted,
    postingNote: header.posting_note,
    voucher: row.voucher
      ? { type: row.voucher.voucher_type, id: row.voucher.voucher_id }
      : null,
    events: events.map((event) => ({
      id: event.id,
      kind: event.kind,
      postedAt: event.posted_at,
      businessDate: event.business_date,
      postingZone: event.posting_zone,
      earningBranchId: event.earning_branch_id,
      eventBranchId: event.event_branch_id,
      sourceSaleId: event.source_sale_id,
      sourceLineId: event.source_line_id,
      eventSaleId: event.event_sale_id,
      eventLineId: event.event_line_id,
      itemId: event.item_id,
      shareBps: Number(event.share_bps),
      parentId: event.parent_id,
      originalEarningDate: event.original_earning_date,
      commissionAmount: event.commission_amount,
    })),
    carrySources: carries.map((carry) => ({
      id: carry.id,
      number: carry.number,
      month: carry.period_start.slice(0, 7),
      edition: Number(carry.edition),
      amount: carry.amount,
    })),
  }
}

