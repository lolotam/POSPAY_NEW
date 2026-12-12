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

import { sql, type SQL } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db/tenant-context'
import { absThousandths, addThousandths, sumThousandths } from './money'

/** The rows a raw statement returns. */
async function rowsOf<T>(db: TenantDb, query: SQL): Promise<T[]> {
  const result = await db.execute(query)
  return ((result as { rows?: unknown[] }).rows ?? []) as T[]
}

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

  const rows = await rowsOf<TotalsRow>(
    db,
    sql`
      SELECT l.payout_id,
             COALESCE(SUM(e.commission_amount), 0)::text AS net,
             COALESCE(SUM(c.total_amount), 0)::text AS carry_in
        FROM salon_statement_lines l
        LEFT JOIN salon_commission_entries e
          ON e.tenant_id = l.tenant_id AND e.id = l.event_id
        LEFT JOIN commission_payouts c
          ON c.tenant_id = l.tenant_id AND c.id = l.carry_from_id
       WHERE l.tenant_id = ${tenantId}
         AND l.payout_id = ANY(${ids}::uuid[])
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

interface EventEvidenceRow {
  id: string
  kind: string
  commission_amount: string
  statement_month: string
  posted_at: string
  business_date: string
  branch_id: string
  earning_branch_id: string
  source_sale_id: string
  source_line_id: string
  event_sale_id: string
  event_line_id: string
  item_id: string
  share_bps: number
  claimed: boolean
}

interface CarryEvidenceRow {
  id: string
  number: string
  month: string
  edition: number
  amount: string
  claimed: boolean
}

export interface SalonStatementDetail {
  id: string
  number: string
  state: SalonStatementState
  edition: number
  month: string
  periodStart: string
  periodEnd: string
  currency: string
  employeeId: string
  employeeName: string
  eventCount: number
  gross: string
  deductions: string
  net: string
  carryIn: string
  due: string
  headerTotal: string
  disposition: string | null
  approvalEligible: boolean
  approvedBy: string | null
  approvedAt: string | null
  paidBy: string | null
  paidAt: string | null
  paymentMethod: string | null
  paymentReference: string | null
  settledAmount: string | null
  autoPosted: boolean | null
  postingNote: string | null
  createdBy: string
  createdAt: string
  events: { items: EventEvidenceRow[]; page: number; pageSize: number; total: number }
  carry: CarryEvidenceRow[]
}

/**
 * One statement of the company, with its exact totals, its paginated event
 * evidence and its carried sources. Null when the statement is not one of this
 * company.
 */
export async function readSalonStatement(
  db: TenantDb,
  tenantId: string,
  id: string,
  pagination: { page: number; pageSize: number },
): Promise<SalonStatementDetail | null> {
  const [header] = await rowsOf<HeaderRow>(
    db,
    sql`
      SELECT ${HEADER_COLUMNS}
        FROM commission_payouts
       WHERE tenant_id = ${tenantId} AND origin = 'salon' AND id = ${id}
       LIMIT 1
    `,
  )
  if (!header) return null

  const [eventTotals] = await rowsOf<{ gross: string; deductions: string; net: string; events: number }>(
    db,
    sql`
      SELECT COALESCE(SUM(CASE WHEN e.kind = 'earn' THEN e.commission_amount ELSE 0 END), 0)::text AS gross,
             COALESCE(SUM(CASE WHEN e.kind <> 'earn' THEN e.commission_amount ELSE 0 END), 0)::text AS deductions,
             COALESCE(SUM(e.commission_amount), 0)::text AS net,
             count(*)::int AS events
        FROM salon_statement_lines l
        JOIN salon_commission_entries e
          ON e.tenant_id = l.tenant_id AND e.id = l.event_id
       WHERE l.tenant_id = ${tenantId} AND l.payout_id = ${id}
    `,
  )

  const carry = await rowsOf<CarryEvidenceRow>(
    db,
    sql`
      SELECT l.carry_from_id AS id, p.payout_no AS number, p.period_start::text AS month,
             p.edition, p.total_amount::text AS amount, l.claimed
        FROM salon_statement_lines l
        JOIN commission_payouts p
          ON p.tenant_id = l.tenant_id AND p.id = l.carry_from_id
       WHERE l.tenant_id = ${tenantId} AND l.payout_id = ${id}
       ORDER BY p.period_start, p.edition, p.id
    `,
  )

  const events = await rowsOf<EventEvidenceRow>(
    db,
    sql`
      SELECT l.event_id AS id, e.kind, e.commission_amount::text AS commission_amount,
             e.statement_month::text AS statement_month,
             to_char(e.posted_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS posted_at,
             e.business_date::text AS business_date,
             e.branch_id, e.earning_branch_id, e.source_sale_id, e.source_line_id,
             e.event_sale_id, e.event_line_id, e.item_id, e.share_bps, l.claimed
        FROM salon_statement_lines l
        JOIN salon_commission_entries e
          ON e.tenant_id = l.tenant_id AND e.id = l.event_id
       WHERE l.tenant_id = ${tenantId} AND l.payout_id = ${id}
       ORDER BY e.posted_at, e.id
       LIMIT ${pagination.pageSize} OFFSET ${(pagination.page - 1) * pagination.pageSize}
    `,
  )

  const net = eventTotals?.net ?? '0.000'
  const carryIn = sumThousandths(carry.map((source) => source.amount))

  return {
    id: header.id,
    number: header.payout_no,
    state: stateOf(header.status),
    edition: header.edition,
    month: header.period_start.slice(0, 7),
    periodStart: header.period_start,
    periodEnd: header.period_end,
    currency: header.currency,
    employeeId: header.user_id,
    employeeName: header.employee_name,
    eventCount: Number(eventTotals?.events ?? 0),
    gross: eventTotals?.gross ?? '0.000',
    deductions: absThousandths(eventTotals?.deductions ?? '0.000'),
    net,
    carryIn,
    due: addThousandths(net, carryIn),
    headerTotal: header.total_amount,
    disposition: header.disposition,
    approvalEligible: header.status === 'draft',
    approvedBy: header.approved_by,
    approvedAt: header.approved_at,
    paidBy: header.paid_by,
    paidAt: header.paid_at,
    paymentMethod: header.payment_method,
    paymentReference: header.payment_reference,
    settledAmount: header.settled_amount,
    autoPosted: header.auto_posted,
    postingNote: header.posting_note,
    createdBy: header.created_by,
    createdAt: header.created_at,
    events: {
      items: events,
      page: pagination.page,
      pageSize: pagination.pageSize,
      total: Number(eventTotals?.events ?? 0),
    },
    carry,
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

export interface PayableSalonStatementItem {
  id: string
  number: string
  employeeId: string
  employeeName: string
  month: string
  edition: number
  currency: string
  amountDue: string
  approvedAt: string | null
}

/**
 * The settlement queue of the accounting payer: the approved statements that
 * are payable, with the minimum a settlement needs and nothing else
 * (contracts/api.md section 8).
 */
export async function listPayableSalonStatements(
  db: TenantDb,
  tenantId: string,
  pagination: { page: number; pageSize: number },
): Promise<{ items: PayableSalonStatementItem[]; page: number; pageSize: number; total: number }> {
  const where = sql`
    tenant_id = ${tenantId}
    AND origin = 'salon'
    AND status = 'approved'
    AND disposition = 'payable'
  `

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
    approved_at: string | null
  }>(
    db,
    sql`
      SELECT id, payout_no, user_id, employee_name, period_start::text AS period_start,
             edition, currency, total_amount::text AS total_amount,
             to_char(approved_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS approved_at
        FROM commission_payouts
       WHERE ${where}
       ORDER BY period_start, edition, id
       LIMIT ${pagination.pageSize} OFFSET ${(pagination.page - 1) * pagination.pageSize}
    `,
  )

  return {
    items: rows.map((row) => ({
      id: row.id,
      number: row.payout_no,
      employeeId: row.user_id,
      employeeName: row.employee_name,
      month: row.period_start.slice(0, 7),
      edition: row.edition,
      currency: row.currency,
      amountDue: row.total_amount,
      approvedAt: row.approved_at,
    })),
    page: pagination.page,
    pageSize: pagination.pageSize,
    total: Number(counted?.total ?? 0),
  }
}
