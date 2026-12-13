/**
 * The branch of the document an attachment belongs to (station 1.9c.iv, section 2.3).
 *
 * The serving route GET /api/attachments/[fileId] decides who may read an
 * object from the answer of this module:
 *
 * | attachedToType                                                  | Answer       |
 * | --------------------------------------------------------------- | ------------ |
 * | purchase, purchase-order, work_order, inspection, estimate       | branch       |
 * | purchase-requisition, supplier-quotation                         | company-only |
 * | vehicle-type (and the other master data of R-A6)                 | tenant-wide  |
 * | NULL, anything else                                              | company-only |
 *
 * The five branch-parented types read files.branch_id first (stamped on
 * upload, backfilled by the migration) and fall back to the parent row for the
 * rows written before the migration. A branch type whose branch cannot be
 * resolved answers company-only: an unknown branch is never a branch of the
 * scope (fail closed), and the answer is never a branch row without a branch.
 *
 * The parent reads run in the tenant transaction of the caller, so a scoped
 * person does not see a parent of another branch (branch RLS). Such a parent
 * answers company-only, and the route turns that into the 404 of a missing row
 * for a branch type (K4: the existence of the row must not leak).
 *
 * Deviation from the table of section 2.3, on purpose: the spec lists a NULL
 * attachedToType under tenant-wide master data. Item images, the company logo
 * and the account avatar are NOT rows of the files table (they are written to
 * the bucket directly), so a NULL type is a row of the files module, whose
 * routes are company-only (disposition C of the manifest). Answering
 * tenant-wide for them would open the company-only file manager to a
 * branch-limited person through the new route, so NULL answers company-only
 * here. The one line to change is TENANT_WIDE_ATTACHMENT_TYPES below.
 */

import { and, eq } from 'drizzle-orm'
import {
  insuranceEstimates,
  purchaseOrders,
  purchases,
  vehicleInspections,
  warehouses,
  workOrders,
} from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'

/** The attachment types whose parent is a document of one branch (OD-A5). */
export const BRANCH_PARENTED_ATTACHMENT_TYPES = [
  'purchase',
  'purchase-order',
  'work_order',
  'inspection',
  'estimate',
] as const

/** The attachment types of a company-only family (OD-3). */
export const COMPANY_ONLY_ATTACHMENT_TYPES = ['purchase-requisition', 'supplier-quotation'] as const

/**
 * The branch-parented types whose branch is read from the parent row and never
 * from the stamp of the row (review round 1, finding 3).
 *
 * An estimate reaches its branch through its stock location, and a stock
 * location may be moved to another branch (station 1.7). The stamp of an
 * attachment is written at upload time, so after such a move it names the
 * branch the estimate left. The access check has to follow the document, so
 * the resolver reads the current stock location of the estimate and ignores
 * the stamp. The move itself re-stamps the rows in the same transaction
 * (`branches/[id]/assignments`), so the stamp stays true for every other
 * reader.
 */
export const PARENT_RESOLVED_ATTACHMENT_TYPES = ['estimate'] as const

/**
 * The attachment types of master data every branch shares (R-A6).
 *
 * `vehicle-type` is the diagram of a vehicle type: a row of the files table
 * that every branch of the company reads. The other names are the master data
 * of R-A6 (item image, company logo, account avatar); they are not rows of the
 * files table today, and they stay public when they become one.
 */
export const TENANT_WIDE_ATTACHMENT_TYPES = [
  'vehicle-type',
  'item-image',
  'logo',
  'avatar',
] as const

/** What the resolver answers about an attachment. */
export type AttachmentBranchResolution =
  | { kind: 'branch'; branchId: string }
  | { kind: 'company-only' }
  | { kind: 'tenant-wide' }

/** The columns of the files row the resolver reads. */
export interface AttachmentBranchInput {
  attachedToType: string | null
  attachedToId: string | null
  branchId?: string | null
  /**
   * The row this one was linked from (review round 2, finding 3), or null for
   * a row that was uploaded directly on the document. It is a durable mark: it
   * carries no foreign key, so deleting the source never erases it (review
   * round 3, finding 2).
   */
  linkedFromFileId?: string | null
  /**
   * The branch scope of the source, written on the linked row when the link is
   * created (review round 3, finding 2). It outlives the source: after the
   * source is deleted, the linked row keeps the scope of the branch the source
   * stayed in and never follows the stock location of the estimate it was
   * linked to.
   */
  linkSourceBranchId?: string | null
}

/** The handle of the tenant transaction of the caller. */
export type AttachmentParentDb = Pick<TenantDb, 'select'>

/**
 * The lock the resolver takes on the row that decides the branch.
 *
 * `share` locks the parent row for share: it cannot be deleted, and its
 * branch cannot change, while the operation that reads it runs. The lock is
 * taken on the rows of the tenant of the caller only.
 */
export type AttachmentBranchLock = 'none' | 'share'

/**
 * The parent document of an attachment, locked by `lockAttachmentParent`.
 */
export interface LockedAttachmentParent {
  /** The type of the parent document. */
  type: string
  /** The identifier of the parent document. */
  id: string
  /**
   * The branch of the parent, or null when it reaches no branch: an estimate
   * without a stock location belongs to no branch (B1a, fail closed).
   */
  branchId: string | null
}

/** True when the parent of the attachment is a document of one branch. */
export function isBranchParentedAttachmentType(type: string | null | undefined): boolean {
  return (BRANCH_PARENTED_ATTACHMENT_TYPES as readonly string[]).includes(type ?? '')
}

/** True when the attachment belongs to a company-only family. */
export function isCompanyOnlyAttachmentType(type: string | null | undefined): boolean {
  return (COMPANY_ONLY_ATTACHMENT_TYPES as readonly string[]).includes(type ?? '')
}

/** True when the attachment is master data every branch shares. */
export function isTenantWideAttachmentType(type: string | null | undefined): boolean {
  return (TENANT_WIDE_ATTACHMENT_TYPES as readonly string[]).includes(type ?? '')
}

/**
 * The branch of the parent row, read in the transaction of the caller.
 *
 * null means the parent does not exist (or is hidden by the branch RLS of the
 * person), or that it reaches no branch: an estimate without a stock location
 * belongs to no branch (B1a, fail closed).
 */
async function parentBranchOf(
  db: AttachmentParentDb,
  type: string,
  id: string,
  tenantId?: string,
): Promise<string | null> {
  switch (type) {
    case 'purchase': {
      const [row] = await db
        .select({ branchId: purchases.branchId })
        .from(purchases)
        .where(and(eq(purchases.id, id), tenantId ? eq(purchases.tenantId, tenantId) : undefined))
        .limit(1)
      return row?.branchId ?? null
    }
    case 'purchase-order': {
      const [row] = await db
        .select({ branchId: purchaseOrders.branchId })
        .from(purchaseOrders)
        .where(and(eq(purchaseOrders.id, id), tenantId ? eq(purchaseOrders.tenantId, tenantId) : undefined))
        .limit(1)
      return row?.branchId ?? null
    }
    case 'work_order': {
      const [row] = await db
        .select({ branchId: workOrders.branchId })
        .from(workOrders)
        .where(and(eq(workOrders.id, id), tenantId ? eq(workOrders.tenantId, tenantId) : undefined))
        .limit(1)
      return row?.branchId ?? null
    }
    case 'inspection': {
      const [row] = await db
        .select({ branchId: workOrders.branchId })
        .from(vehicleInspections)
        .innerJoin(workOrders, eq(vehicleInspections.workOrderId, workOrders.id))
        .where(and(
          eq(vehicleInspections.id, id),
          tenantId ? eq(vehicleInspections.tenantId, tenantId) : undefined,
          tenantId ? eq(workOrders.tenantId, tenantId) : undefined,
        ))
        .limit(1)
      return row?.branchId ?? null
    }
    case 'estimate': {
      const [row] = await db
        .select({ branchId: warehouses.branchId })
        .from(insuranceEstimates)
        .innerJoin(warehouses, eq(insuranceEstimates.warehouseId, warehouses.id))
        .where(and(
          eq(insuranceEstimates.id, id),
          tenantId ? eq(insuranceEstimates.tenantId, tenantId) : undefined,
          tenantId ? eq(warehouses.tenantId, tenantId) : undefined,
        ))
        .limit(1)
      return row?.branchId ?? null
    }
    default:
      return null
  }
}

/**
 * The branch the row of the file answers by itself.
 *
 * null means the parent document has to answer: the row carries no stamp of
 * its own that may be trusted, so the document it hangs on decides.
 */
function branchFromAttachmentRow(
  file: AttachmentBranchInput,
): AttachmentBranchResolution | null {
  const type = file.attachedToType ?? null

  if (!isBranchParentedAttachmentType(type)) {
    if (isTenantWideAttachmentType(type)) return { kind: 'tenant-wide' }
    // A company-only family, a NULL type and an unknown type: fail closed.
    return { kind: 'company-only' }
  }

  // A LINKED row answers the scope of its SOURCE, whatever happened to the
  // source since (review round 3, finding 2): the source may have been deleted
  // — the mark `linked_from_file_id` no longer names a row, and the foreign
  // key that used to erase it is gone — so the scope is read from the column
  // written on the linked row itself. The people of the branch the estimate
  // arrived in may never read a document of the branch the source stayed in.
  if (typeof file.linkSourceBranchId === 'string' && file.linkSourceBranchId.length > 0) {
    return { kind: 'branch', branchId: file.linkSourceBranchId }
  }

  // The stamp of the upload (R-A3) and of the backfill of the migration. The
  // types of PARENT_RESOLVED_ATTACHMENT_TYPES skip it: their parent may have
  // moved to another branch since the row was written.
  //
  // A LINKED row is the exception (review round 2, finding 3): the link route
  // refuses a source of another branch, so the stamp of a linked row names the
  // branch of the SOURCE. When the stock location of the estimate moves, the
  // content of the source must not follow it: the people of the branch the
  // estimate arrived in may not read a document of the branch the source
  // stayed in. A linked row is therefore read from its own stamp, exactly like
  // the other branch-parented types.
  const stampIsAuthoritative =
    typeof file.branchId === 'string' &&
    file.branchId.length > 0 &&
    (!(PARENT_RESOLVED_ATTACHMENT_TYPES as readonly string[]).includes(type ?? '') ||
      Boolean(file.linkedFromFileId))

  if (stampIsAuthoritative) {
    return { kind: 'branch', branchId: file.branchId as string }
  }

  // A row written before the migration: the parent row answers.
  return null
}

/**
 * The parent of an attachment, locked in the order of the project.
 *
 * The lock order of the project is: estimate, work order, inspection, the
 * rows under the inspection, the lines of the estimate, the files. The parent
 * of an attachment is locked BEFORE the row of the file, because the removal
 * of a document locks the document first and its files afterwards: the two
 * requests that met on these two rows took them in the opposite order, and
 * PostgreSQL answered one of them with 40P01.
 *
 * The locks inside the parent follow the same order: the work order of an
 * inspection is locked before the inspection, and the stock location of an
 * estimate after the estimate.
 *
 * null means there is no parent to lock: the row answers its own branch, or
 * it hangs on no document at all.
 */
export async function lockAttachmentParent(
  db: AttachmentParentDb,
  file: AttachmentBranchInput,
  tenantId?: string,
): Promise<LockedAttachmentParent | null> {
  const result = await lockAttachmentParentInternal(db, file, tenantId, 'wait')
  return result.kind === 'locked' ? result.parent : null
}

/**
 * The parent of an attachment, locked WITHOUT waiting.
 *
 * Spec 007, review round 5 (CB-R5-02): the reuse of the object of another
 * row is an OPTIMISATION. The upload stores its own copy of the bytes
 * whenever the source cannot be used, so the lock of the source never has
 * to wait: a parent another transaction holds is `contended`, and the
 * caller treats the candidate as unusable (the "source vanished" path).
 *
 * The lock is taken with `FOR SHARE SKIP LOCKED`, so the request passes
 * by a row another transaction holds instead of waiting for it. The read
 * without a lock tells the two cases apart: the row is gone, or the row is
 * held by another transaction.
 */
export async function lockAttachmentParentNoWait(
  db: AttachmentParentDb,
  file: AttachmentBranchInput,
  tenantId?: string,
): Promise<AttachmentParentLockResult> {
  return lockAttachmentParentInternal(db, file, tenantId, 'never')
}

/**
 * The mode of the lock of a parent document.
 *
 * `wait` waits for the lock of the parent, the way every writer of a
 * document does. `never` never waits: the lock is taken with
 * `FOR SHARE SKIP LOCKED`.
 */
type AttachmentParentLockMode = 'wait' | 'never'

/**
 * The outcome of the lock of one parent row.
 *
 * `missing` means the row is gone (or hidden from the person), and
 * `contended` means another transaction holds it and this request did not
 * wait for it.
 */
type AttachmentParentRow<T> =
  | { kind: 'locked'; row: T }
  | { kind: 'missing' }
  | { kind: 'contended' }

/**
 * The result of the lock of the parent of an attachment.
 *
 * `none` means there is no parent to lock: the row answers its own branch,
 * or it hangs on no document at all. `contended` means the parent is held
 * by another transaction and this request did not wait for it.
 */
export type AttachmentParentLockResult =
  | { kind: 'locked'; parent: LockedAttachmentParent }
  | { kind: 'none' }
  | { kind: 'contended' }

/**
 * Reads one row of a parent document, with the lock of the mode.
 *
 * The lock of the mode `never` never waits: it is taken with `FOR SHARE
 * SKIP LOCKED`, so a row another transaction holds is passed by. The read
 * without a lock tells the two cases apart: the row is gone, or the row is
 * held by another transaction.
 */
async function readParentRow<T>(
  mode: AttachmentParentLockMode,
  read: (lock: 'none' | 'share' | 'skip-locked') => Promise<readonly T[]>,
): Promise<AttachmentParentRow<T>> {
  if (mode === 'wait') {
    const rows = await read('share')
    return rows[0] ? { kind: 'locked', row: rows[0] } : { kind: 'missing' }
  }
  const rows = await read('skip-locked')
  if (rows[0]) return { kind: 'locked', row: rows[0] }
  const plain = await read('none')
  return plain[0] ? { kind: 'contended' } : { kind: 'missing' }
}

/**
 * The parent of an attachment, locked in the order of the project.
 *
 * The lock order of the project is: estimate, work order, inspection, the
 * rows under the inspection, the lines of the estimate, the files. The parent
 * of an attachment is locked BEFORE the row of the file, because the removal
 * of a document locks the document first and its files afterwards: the two
 * requests that met on these two rows took them in the opposite order, and
 * PostgreSQL answered one of them with 40P01.
 *
 * The locks inside the parent follow the same order: the work order of an
 * inspection is locked before the inspection, and the stock location of an
 * estimate after the estimate.
 */
async function lockAttachmentParentInternal(
  db: AttachmentParentDb,
  file: AttachmentBranchInput,
  tenantId: string | undefined,
  mode: AttachmentParentLockMode,
): Promise<AttachmentParentLockResult> {
  const type = file.attachedToType ?? null
  if (!type || !isBranchParentedAttachmentType(type)) return { kind: 'none' }
  // The row answers its own branch: there is no parent to lock.
  if (branchFromAttachmentRow(file) !== null) return { kind: 'none' }
  if (!file.attachedToId) return { kind: 'none' }
  const id = file.attachedToId

  switch (type) {
    case 'estimate': {
      // The estimate reaches its branch through its stock location: the
      // estimate is locked first, the stock location afterwards.
      const estimate = await readParentRow(
        mode,
        async (lock): Promise<Array<{ warehouseId: string | null }>> => {
          const query = db
            .select({ warehouseId: insuranceEstimates.warehouseId })
            .from(insuranceEstimates)
            .where(and(
              eq(insuranceEstimates.id, id),
              tenantId ? eq(insuranceEstimates.tenantId, tenantId) : undefined,
            ))
          if (lock === 'none') return query.limit(1)
          if (lock === 'share') return query.for('share').limit(1)
          return query.for('share', { skipLocked: true }).limit(1)
        },
      )
      if (estimate.kind === 'contended') return { kind: 'contended' }
      const warehouseId = estimate.kind === 'locked' ? estimate.row.warehouseId : null
      if (!warehouseId) return { kind: 'locked', parent: { type, id, branchId: null } }
      const warehouse = await readParentRow(
        mode,
        async (lock): Promise<Array<{ branchId: string }>> => {
          const query = db
            .select({ branchId: warehouses.branchId })
            .from(warehouses)
            .where(and(
              eq(warehouses.id, warehouseId),
              tenantId ? eq(warehouses.tenantId, tenantId) : undefined,
            ))
          if (lock === 'none') return query.limit(1)
          if (lock === 'share') return query.for('share').limit(1)
          return query.for('share', { skipLocked: true }).limit(1)
        },
      )
      if (warehouse.kind === 'contended') return { kind: 'contended' }
      const branchId = warehouse.kind === 'locked' ? warehouse.row.branchId : null
      return { kind: 'locked', parent: { type, id, branchId } }
    }
    case 'work_order': {
      const order = await readParentRow(
        mode,
        async (lock): Promise<Array<{ branchId: string }>> => {
          const query = db
            .select({ branchId: workOrders.branchId })
            .from(workOrders)
            .where(and(
              eq(workOrders.id, id),
              tenantId ? eq(workOrders.tenantId, tenantId) : undefined,
            ))
          if (lock === 'none') return query.limit(1)
          if (lock === 'share') return query.for('share').limit(1)
          return query.for('share', { skipLocked: true }).limit(1)
        },
      )
      if (order.kind === 'contended') return { kind: 'contended' }
      const branchId = order.kind === 'locked' ? order.row.branchId : null
      return { kind: 'locked', parent: { type, id, branchId } }
    }
    case 'inspection': {
      // The work order is the parent of the inspection: it is locked BEFORE
      // the inspection.
      const [inspection] = await db
        .select({ workOrderId: vehicleInspections.workOrderId })
        .from(vehicleInspections)
        .where(and(
          eq(vehicleInspections.id, id),
          tenantId ? eq(vehicleInspections.tenantId, tenantId) : undefined,
        ))
        .limit(1)
      if (!inspection?.workOrderId) return { kind: 'locked', parent: { type, id, branchId: null } }
      const order = await readParentRow(
        mode,
        async (lock): Promise<Array<{ branchId: string }>> => {
          const query = db
            .select({ branchId: workOrders.branchId })
            .from(workOrders)
            .where(and(
              eq(workOrders.id, inspection.workOrderId),
              tenantId ? eq(workOrders.tenantId, tenantId) : undefined,
            ))
          if (lock === 'none') return query.limit(1)
          if (lock === 'share') return query.for('share').limit(1)
          return query.for('share', { skipLocked: true }).limit(1)
        },
      )
      if (order.kind === 'contended') return { kind: 'contended' }
      const lockedInspection = await readParentRow(
        mode,
        async (lock): Promise<Array<{ id: string }>> => {
          const query = db
            .select({ id: vehicleInspections.id })
            .from(vehicleInspections)
            .where(and(
              eq(vehicleInspections.id, id),
              tenantId ? eq(vehicleInspections.tenantId, tenantId) : undefined,
            ))
          if (lock === 'none') return query.limit(1)
          if (lock === 'share') return query.for('share').limit(1)
          return query.for('share', { skipLocked: true }).limit(1)
        },
      )
      if (lockedInspection.kind === 'contended') return { kind: 'contended' }
      const branchId = order.kind === 'locked' ? order.row.branchId : null
      return { kind: 'locked', parent: { type, id, branchId } }
    }
    case 'purchase': {
      const purchase = await readParentRow(
        mode,
        async (lock): Promise<Array<{ branchId: string }>> => {
          const query = db
            .select({ branchId: purchases.branchId })
            .from(purchases)
            .where(and(
              eq(purchases.id, id),
              tenantId ? eq(purchases.tenantId, tenantId) : undefined,
            ))
          if (lock === 'none') return query.limit(1)
          if (lock === 'share') return query.for('share').limit(1)
          return query.for('share', { skipLocked: true }).limit(1)
        },
      )
      if (purchase.kind === 'contended') return { kind: 'contended' }
      const branchId = purchase.kind === 'locked' ? purchase.row.branchId : null
      return { kind: 'locked', parent: { type, id, branchId } }
    }
    case 'purchase-order': {
      const order = await readParentRow(
        mode,
        async (lock): Promise<Array<{ branchId: string }>> => {
          const query = db
            .select({ branchId: purchaseOrders.branchId })
            .from(purchaseOrders)
            .where(and(
              eq(purchaseOrders.id, id),
              tenantId ? eq(purchaseOrders.tenantId, tenantId) : undefined,
            ))
          if (lock === 'none') return query.limit(1)
          if (lock === 'share') return query.for('share').limit(1)
          return query.for('share', { skipLocked: true }).limit(1)
        },
      )
      if (order.kind === 'contended') return { kind: 'contended' }
      const branchId = order.kind === 'locked' ? order.row.branchId : null
      return { kind: 'locked', parent: { type, id, branchId } }
    }
    default:
      return { kind: 'none' }
  }
}

/**
 * The branch of the document the attachment belongs to, with the parent that
 * was locked already.
 *
 * The caller locked the parent, so the answer cannot change while the caller
 * writes.
 */
export function resolveAttachmentBranchFromParent(
  file: AttachmentBranchInput,
  parentBranchId: string | null | undefined,
): AttachmentBranchResolution {
  const own = branchFromAttachmentRow(file)
  if (own) return own
  if (!file.attachedToId) return { kind: 'company-only' }
  if (!parentBranchId) return { kind: 'company-only' }
  return { kind: 'branch', branchId: parentBranchId }
}

/**
 * The branch of the document the attachment belongs to.
 *
 * @param db - The tenant transaction of the caller
 * @param file - The files row: its type, its parent id and its stamped branch
 */
export async function resolveAttachmentBranch(
  db: AttachmentParentDb,
  file: AttachmentBranchInput,
  tenantId?: string,
  lock: AttachmentBranchLock = 'none',
): Promise<AttachmentBranchResolution> {
  const own = branchFromAttachmentRow(file)
  if (own) return own

  // A row written before the migration: the parent row answers.
  if (!file.attachedToId) return { kind: 'company-only' }

  if (lock === 'share') {
    // The parent is locked in the order of the project, before the row of the
    // file that asks for it.
    const parent = await lockAttachmentParent(db, file, tenantId)
    return resolveAttachmentBranchFromParent(file, parent?.branchId)
  }

  const branchId = await parentBranchOf(db, file.attachedToType as string, file.attachedToId, tenantId)
  if (!branchId) return { kind: 'company-only' }
  return { kind: 'branch', branchId }
}
