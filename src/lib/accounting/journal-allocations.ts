import { sql, type SQL } from 'drizzle-orm'
import { paymentEntryReferences } from '@/lib/db/schema'

export function isEligibleAllocationPaymentEntry(entry: {
  paymentType: string
  partyType: string | null
  partyId: string | null
}): boolean {
  if (!entry.partyId) return false
  return (
    (entry.paymentType === 'receive' && entry.partyType === 'customer') ||
    (entry.paymentType === 'pay' && entry.partyType === 'supplier')
  )
}

/**
 * A payment entry reference is active only when it is positive, belongs to the
 * tenant, and its funding source is still submitted: either a payment entry or
 * the journal item that funds it. Draft and cancelled funding sources do not
 * reserve or consume a balance. Payment-entry funding must be an identified
 * customer receipt or supplier payment, never an internal transfer.
 *
 * The correlated subqueries use private aliases so they never shadow the outer
 * reference row or an outer journal target.
 */
export function activeAllocationReferenceCondition(tenantId: string): SQL {
  return sql`(
    ${paymentEntryReferences.tenantId} = ${tenantId}
    AND CAST(${paymentEntryReferences.allocatedAmount} AS numeric) > 0
    AND (
      EXISTS (
        SELECT 1
        FROM payment_entries pe_fund
        WHERE pe_fund.tenant_id = ${tenantId}
          AND pe_fund.id = ${paymentEntryReferences.paymentEntryId}
          AND pe_fund.status = 'submitted'
          AND pe_fund.party_id IS NOT NULL
          AND (
            (pe_fund.payment_type = 'receive' AND pe_fund.party_type = 'customer')
            OR (pe_fund.payment_type = 'pay' AND pe_fund.party_type = 'supplier')
          )
      )
      OR EXISTS (
        SELECT 1
        FROM journal_entry_items sji_fund
        INNER JOIN journal_entries sje_fund
          ON sje_fund.tenant_id = ${tenantId}
         AND sje_fund.id = sji_fund.journal_entry_id
        WHERE sji_fund.tenant_id = ${tenantId}
          AND sji_fund.id = ${paymentEntryReferences.sourceJeItemId}
          AND sje_fund.status = 'submitted'
      )
    )
  )`
}
