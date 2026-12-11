// The classified ownership of an invoice (station 4.5, section 1.8).
//
// Every invoice written on the live side carries the writer that wrote it and
// the owner of its commission. An original salon invoice is owned by the salon
// commission, even when it earns nothing; the other writers keep the legacy
// calculator. The ownership decides who may claim the commission of the
// invoice: the legacy calculator refuses an invoice the salon owns, and a salon
// invoice refuses a legacy entitlement that was already written for its work
// order.
//
// The checks take the transaction of the caller and lock the rows they read, so
// a legacy calculation and a salon checkout of the same work order serialize on
// the work order row: whichever commits first decides the outcome.

import { and, eq } from 'drizzle-orm'
import { commissions, sales, workOrders } from '@/lib/db/schema'
import { readSalonActivation } from '@/lib/commissions/activation'
import type { TenantDb } from '@/lib/db/tenant-context'

/** Who owns the commission of an invoice. */
export type SalonInvoiceOwner = 'salon_v1' | 'legacy' | 'outside'

/** The six writers that insert an invoice (the ratchet of station 1.10). */
export type SalonInvoiceWriter =
  | 'pos'
  | 'work_order_invoice'
  | 'layaway_completion'
  | 'sales_order_invoice'
  | 'restaurant_order'
  | 'vehicle_sale'

/** The writers the live classifier of the database accepts. */
export const SALON_INVOICE_WRITERS: readonly SalonInvoiceWriter[] = [
  'pos',
  'work_order_invoice',
  'layaway_completion',
  'sales_order_invoice',
  'restaurant_order',
  'vehicle_sale',
]

/** Why an ownership check refused. */
export type SalonOwnershipErrorCode =
  | 'COMMISSION_OWNED_BY_SALON'
  | 'COMMISSION_OWNERSHIP_MISMATCH'
  | 'COMMISSION_SALE_NOT_FOUND'
  | 'COMMISSION_WORK_ORDER_NOT_FOUND'
  | 'COMMISSION_OWNED_BY_LEGACY'

/** A refusal of an ownership check. */
export class SalonOwnershipError extends Error {
  readonly code: SalonOwnershipErrorCode

  constructor(code: SalonOwnershipErrorCode, message: string) {
    super(message)
    this.name = 'SalonOwnershipError'
    this.code = code
  }
}

/**
 * Refuses the legacy calculator an invoice the salon commission owns.
 *
 * Both identifier paths are checked, alone and together. A request that
 * carries both has to establish their relationship: the sale has to be the
 * invoice of that work order. The work order is locked before the ownership of
 * its invoice is read, so the two writers of a work order serialize.
 *
 * @param tx The transaction of the caller
 * @param request The company and the identifiers of the request
 * @throws {SalonOwnershipError} When the identifiers do not belong together or
 *   when the invoice is owned by the salon commission
 */
export async function assertLegacyCommissionOwnership(
  tx: TenantDb,
  request: {
    readonly tenantId: string
    readonly saleId?: string | null
    readonly workOrderId?: string | null
  },
): Promise<void> {
  const { tenantId } = request
  const saleId = request.saleId ?? null
  const workOrderId = request.workOrderId ?? null

  if (saleId === null && workOrderId === null) return

  let linkedSaleId: string | null = null

  if (workOrderId !== null) {
    const [order] = await tx
      .select({ id: workOrders.id, saleId: workOrders.saleId })
      .from(workOrders)
      .where(and(eq(workOrders.tenantId, tenantId), eq(workOrders.id, workOrderId)))
      .for('update')

    if (order === undefined) {
      throw new SalonOwnershipError(
        'COMMISSION_WORK_ORDER_NOT_FOUND',
        'The work order of the request does not exist in this company',
      )
    }
    linkedSaleId = order.saleId ?? null
  }

  if (saleId !== null) {
    const [sale] = await tx
      .select({
        id: sales.id,
        workOrderId: sales.workOrderId,
        owner: sales.salonCommissionOwner,
      })
      .from(sales)
      .where(and(eq(sales.tenantId, tenantId), eq(sales.id, saleId)))
      .for('update')

    if (sale === undefined) {
      throw new SalonOwnershipError(
        'COMMISSION_SALE_NOT_FOUND',
        'The sale of the request does not exist in this company',
      )
    }

    if (workOrderId !== null && sale.workOrderId !== workOrderId) {
      throw new SalonOwnershipError(
        'COMMISSION_OWNERSHIP_MISMATCH',
        'The sale of the request is not the invoice of the work order of the request',
      )
    }

    if (sale.owner === 'salon_v1') {
      throw new SalonOwnershipError(
        'COMMISSION_OWNED_BY_SALON',
        'The commission of this invoice belongs to the salon commission',
      )
    }
    return
  }

  if (linkedSaleId !== null) {
    const [linked] = await tx
      .select({ owner: sales.salonCommissionOwner })
      .from(sales)
      .where(and(eq(sales.tenantId, tenantId), eq(sales.id, linkedSaleId)))
      .for('update')

    if (linked?.owner === 'salon_v1') {
      throw new SalonOwnershipError(
        'COMMISSION_OWNED_BY_SALON',
        'The commission of the invoice of this work order belongs to the salon commission',
      )
    }
    return
  }

  // A historical work order carries no link: every invoice that names it is
  // read, and one owned by the salon refuses the legacy claim.
  const owned = await tx
    .select({ id: sales.id })
    .from(sales)
    .where(
      and(
        eq(sales.tenantId, tenantId),
        eq(sales.workOrderId, workOrderId as string),
        eq(sales.salonCommissionOwner, 'salon_v1'),
      ),
    )
    .limit(1)

  if (owned.length > 0) {
    throw new SalonOwnershipError(
      'COMMISSION_OWNED_BY_SALON',
      'An invoice of this work order belongs to the salon commission',
    )
  }
}

/**
 * Refuses a salon invoice of a work order that already carries a legacy
 * entitlement.
 *
 * The work order is locked first, so a legacy calculation that committed first
 * is seen here and the salon invoice is refused instead of stamping an
 * ownership that contradicts it.
 *
 * @param tx The transaction of the caller
 * @param request The company and the work order
 * @throws {SalonOwnershipError} When the work order already carries a legacy commission
 */
export async function assertWorkOrderHasNoLegacyCommission(
  tx: TenantDb,
  request: { readonly tenantId: string; readonly workOrderId: string },
): Promise<void> {
  const { tenantId, workOrderId } = request

  await tx
    .select({ id: workOrders.id })
    .from(workOrders)
    .where(and(eq(workOrders.tenantId, tenantId), eq(workOrders.id, workOrderId)))
    .for('update')

  const existing = await tx
    .select({ id: commissions.id })
    .from(commissions)
    .where(and(eq(commissions.tenantId, tenantId), eq(commissions.workOrderId, workOrderId)))
    .limit(1)

  if (existing.length > 0) {
    throw new SalonOwnershipError(
      'COMMISSION_OWNED_BY_LEGACY',
      'This work order already carries a commission of the legacy calculator',
    )
  }
}

/**
 * The marks an invoice writer stamps on the invoice it inserts.
 *
 * A company that carries an activation record is on the live side: the writer
 * stamps epoch 1, its own identity and the classified owner. A company without
 * a record is on the historical side and the invoice keeps epoch 0, which is
 * what the classifier of the database expects of it.
 *
 * @param tx The transaction of the caller
 * @param request The company, the writer and the owner of the invoice
 * @returns The three marks to insert with the invoice
 */
export async function invoiceMarksFor(
  tx: TenantDb,
  request: {
    readonly tenantId: string
    readonly writer: SalonInvoiceWriter
    readonly owner: SalonInvoiceOwner
  },
): Promise<{
  salonPostingEpoch: number
  salonPostingWriter: string | null
  salonCommissionOwner: string | null
}> {
  const activation = await readSalonActivation(tx, request.tenantId)
  if (activation === null) {
    return { salonPostingEpoch: 0, salonPostingWriter: null, salonCommissionOwner: null }
  }
  return {
    salonPostingEpoch: 1,
    salonPostingWriter: request.writer,
    salonCommissionOwner: request.owner,
  }
}
