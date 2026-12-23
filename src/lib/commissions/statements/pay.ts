/**
 * Station 4.6, T036: the atomic settlement of a salon commission statement
 * (specs/003-salon-commission-statement/contracts/api.md section 9,
 * data-model.md sections 2.3 and 5, research.md R07 and R08).
 *
 * The settlement is the single write that turns an approved payable statement
 * into the recorded evidence of a completed bank transfer. It runs inside the
 * tenant transaction of its route and does, in this order:
 *
 *   1. lock the header of the statement, so the state it reads is the state it
 *      writes, and refuse anything but an approved payable statement;
 *   2. refuse a recorded currency the company cannot settle;
 *   3. reconcile the exact approved amount into the settled amount and the
 *      signed rounding difference, once, at the settlement boundary;
 *   4. sample the operation clock after the locks, in a statement of its own;
 *   5. lock the accounting settings of the company and take the shared
 *      conditional posting decision from that snapshot;
 *   6. write the bank legs of the voucher when the decision is ON, so a
 *      posting that cannot be written rolls the whole settlement back;
 *   7. record the guarded transition of the header, with the durable posting
 *      outcome of the decision that was taken.
 *
 * A settlement never initiates an external transfer, never creates a customer
 * receipt and never touches a sale, a sale line or a commission event.
 */

import { sql } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db/tenant-context'
import { sampleOperationClock } from '@/lib/commissions/posting-rules'
import { toDbAmount } from '@/lib/money/money'
import { postIfEnabled } from '@/lib/accounting/post-if-enabled'
import {
  AccountingConfigurationError,
  AccountingPeriodClosedError,
  postSalonSettlementVoucher,
  readLockedSalonAccountingSnapshot,
  type SalonSettlementVoucher,
} from '@/lib/accounting/commission-statement'
import { settlementOf } from './money'
import { rowsOf } from './repository'

/** The note a settlement records when auto-post was off (data-model.md section 2.3). */
export const POSTING_SKIPPED_NOTE = 'posting skipped: auto-post off'

/** A required voucher that could not be written; the settlement rolls back. */
export class SettlementPostingError extends Error {
  constructor(message: string, readonly reason: unknown) {
    super(message)
    this.name = 'SettlementPostingError'
  }
}

/** The answer of a settled statement (contracts/api.md section 9). */
export interface SalonStatementPaymentBody {
  id: string
  status: 'PAID'
  currency: string
  due: string
  settled: string
  difference: string
  paymentMethod: 'bank_transfer'
  paymentReference: string
  paidBy: string
  paidAt: string
  autoPosted: boolean
  postingNote: string | null
  voucher: SalonSettlementVoucher | null
}

export type PaySalonStatementResult =
  | { kind: 'paid'; body: SalonStatementPaymentBody }
  | { kind: 'not_found' }
  | { kind: 'invalid_transition' }
  | { kind: 'not_payable' }
  | { kind: 'currency_mismatch' }
  | { kind: 'allocated_to_payroll'; allocation: SalonStatementPayrollReference }

/** The live payroll allocation that owns an approved statement, when present. */
export interface SalonStatementPayrollReference {
  slipId: string
  slipNo: string
  runId: string | null
  runNo: string | null
  allocatedAt: string
}

export interface PaySalonStatementInput {
  tenantId: string
  /** The tenant user of the actor; the payer the header records. */
  actorId: string
  statementId: string
  /** The transfer reference, already trimmed by the route. */
  paymentReference: string
}

interface HeaderRow {
  id: string
  payout_no: string
  currency: string
  status: string
  disposition: string | null
  total_amount: string
}

/**
 * Settles one approved payable statement of the company, inside the tenant
 * transaction of its route.
 */
export async function paySalonStatement(
  db: TenantDb,
  input: PaySalonStatementInput,
): Promise<PaySalonStatementResult> {
  const { tenantId, actorId, statementId } = input
  const reference = input.paymentReference.trim()

  // The header is read and locked before it is written: the state this
  // settlement decides on is the state it leaves behind.
  const [header] = await rowsOf<HeaderRow>(
    db,
    sql`
      SELECT id, payout_no, currency, status, disposition, total_amount::text AS total_amount
        FROM commission_payouts
       WHERE tenant_id = ${tenantId} AND origin = 'salon' AND id = ${statementId}
         FOR UPDATE
    `,
  )
  if (!header) return { kind: 'not_found' }

  // Only an approved statement may be settled; a draft and a paid statement
  // are terminal for this operation.
  if (header.status !== 'approved') return { kind: 'invalid_transition' }
  if (header.disposition !== 'payable') return { kind: 'not_payable' }

  // A statement allocated to a live salary slip belongs to payroll: bank
  // transfer settlement is refused before sampling the clock or touching the
  // accounting settings.
  const [allocation] = await rowsOf<{
    slip_id: string
    slip_no: string
    run_id: string | null
    run_no: string | null
    allocated_at: string
  }>(
    db,
    sql`
      SELECT spa.slip_id, s.slip_no, s.payroll_run_id AS run_id, r.run_no,
             to_char(spa.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS allocated_at
        FROM salon_payroll_allocations spa
        JOIN salary_slips s ON s.tenant_id = spa.tenant_id AND s.id = spa.slip_id
        LEFT JOIN payroll_runs r ON r.tenant_id = s.tenant_id AND r.id = s.payroll_run_id
       WHERE spa.tenant_id = ${tenantId} AND spa.payout_id = ${statementId} AND spa.released_at IS NULL
       LIMIT 1
    `,
  )
  if (allocation) {
    return {
      kind: 'allocated_to_payroll',
      allocation: {
        slipId: allocation.slip_id,
        slipNo: allocation.slip_no,
        runId: allocation.run_id,
        runNo: allocation.run_no,
        allocatedAt: allocation.allocated_at,
      },
    }
  }

  // The company settles in its own currency (FR-022).
  const [company] = await rowsOf<{ currency: string | null }>(
    db,
    sql`SELECT currency FROM tenants WHERE id = ${tenantId} LIMIT 1`,
  )
  if (!company || company.currency !== header.currency) return { kind: 'currency_mismatch' }

  // One rounding, at the settlement boundary: the exact approved amount stays
  // in the header and the bank transfer carries the settled amount.
  const settlement = settlementOf(header.total_amount, header.currency)
  if (settlement.payable === null || settlement.difference === null) {
    return { kind: 'not_payable' }
  }
  const settledAmount = toDbAmount(settlement.payable, header.currency, { integerDigits: 11 })

  // The instant of the operation, sampled once, after the locks.
  const instant = await sampleOperationClock(db)
  const [day] = await rowsOf<{ day: string }>(
    db,
    sql`
      SELECT to_char(${instant}::timestamptz AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day
    `,
  )
  const postingDate = day?.day ?? instant.slice(0, 10)

  // The accounting snapshot of the company, locked before a single entry is
  // written; a read that fails aborts the whole settlement.
  const snapshot = await readLockedSalonAccountingSnapshot(db, tenantId)
  // The callback only runs when the decision is ON, so it always reads a real
  // snapshot; an absent settings row never reaches it.
  const settings = snapshot ?? {
    autoPostSales: false,
    fiscalYearId: null,
    expenseAccountId: null,
    cogsAccountId: null,
    salaryExpenseAccountId: null,
    bankAccountId: null,
  }

  const posting = await postIfEnabled(snapshot, async () => {
    try {
      return await postSalonSettlementVoucher(db, {
        tenantId,
        statementId: header.id,
        voucherNumber: header.payout_no,
        currency: header.currency,
        amount: settlement.payable as string,
        postingDate,
        snapshot: settings,
      })
    } catch (error) {
      if (error instanceof AccountingConfigurationError) throw error
      if (error instanceof AccountingPeriodClosedError) throw error
      throw new SettlementPostingError('The voucher of the settlement could not be written', error)
    }
  })

  const autoPosted = posting.autoPostSales
  const postingNote = autoPosted ? null : POSTING_SKIPPED_NOTE

  const [paid] = await rowsOf<{ paid_at: string }>(
    db,
    sql`
      UPDATE commission_payouts
         SET status = 'paid',
             paid_by = ${actorId},
             paid_at = (${instant}::timestamptz AT TIME ZONE 'UTC'),
             payment_method = 'bank_transfer',
             payment_reference = ${reference},
             settled_amount = ${settledAmount}::numeric(14,3),
             auto_posted = ${autoPosted}::boolean,
             posting_note = ${postingNote}::text
       WHERE tenant_id = ${tenantId} AND id = ${statementId} AND origin = 'salon'
         AND status = 'approved' AND disposition = 'payable'
      RETURNING to_char(paid_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS paid_at
    `,
  )
  if (!paid) return { kind: 'invalid_transition' }

  return {
    kind: 'paid',
    body: {
      id: header.id,
      status: 'PAID',
      currency: header.currency,
      due: header.total_amount,
      settled: settlement.payable,
      difference: settlement.difference,
      paymentMethod: 'bank_transfer',
      paymentReference: reference,
      paidBy: actorId,
      paidAt: paid.paid_at,
      autoPosted,
      postingNote,
      voucher: autoPosted ? posting.result : null,
    },
  }
}
