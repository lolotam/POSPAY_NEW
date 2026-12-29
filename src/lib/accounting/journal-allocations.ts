import { sql, type SQL } from 'drizzle-orm'
import { paymentEntryReferences } from '@/lib/db/schema'

/**
 * A payment entry reference is active only when it is positive, belongs to the
 * tenant, and its funding source is still submitted: either a payment entry or
 * the journal item that funds it. Draft and cancelled funding sources do not
 * reserve or consume a balance.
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
