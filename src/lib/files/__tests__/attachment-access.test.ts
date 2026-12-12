/** @jest-environment node */

/**
 * Station 1.9c.iv (section 2.3): the resolver of the branch of an attachment.
 *
 * The table of the spec:
 *
 * | attachedToType                                              | Answer       |
 * | ----------------------------------------------------------- | ------------ |
 * | purchase, purchase-order, work_order, inspection, estimate   | branch       |
 * | purchase-requisition, supplier-quotation                    | company-only |
 * | vehicle-type (the other master data of R-A6)                | tenant-wide  |
 * | NULL, anything else                                         | company-only |
 *
 * The stamp of `files.branch_id` wins for the types whose parent cannot move,
 * and a row without a stamp falls back to the parent row. An estimate is the
 * exception (review round 1, finding 3): its stock location may be moved to
 * another branch, so its branch is read from the CURRENT stock location and
 * the stamp is ignored. A parent that cannot be resolved answers company-only:
 * an unknown branch is never a branch of the scope (fail closed).
 */

import {
  insuranceEstimates,
  purchaseOrders,
  purchases,
  vehicleInspections,
  warehouses,
  workOrders,
} from '@/lib/db/schema'
import {
  isBranchParentedAttachmentType,
  isCompanyOnlyAttachmentType,
  isTenantWideAttachmentType,
  resolveAttachmentBranch,
  type AttachmentParentDb,
} from '@/lib/files/attachment-access'

/** The name of every table the resolver reads. */
const TABLE_NAMES = new Map<unknown, string>([
  [purchases, 'purchases'],
  [purchaseOrders, 'purchase_orders'],
  [workOrders, 'work_orders'],
  [vehicleInspections, 'vehicle_inspections'],
  [insuranceEstimates, 'insurance_estimates'],
  [warehouses, 'warehouses'],
])

interface FakeRow {
  branchId: string | null
  warehouseId?: string | null
}

/**
 * A fake of the tenant transaction of the caller.
 *
 * The resolver only reads the parent rows, so the fake answers one list per
 * table. The inner join of the estimate drops a row without a stock location
 * (B1a), and the fake models that drop.
 */
function fakeDb(rows: Record<string, FakeRow[]>): AttachmentParentDb {
  let current = 'unknown'

  const builder = {
    from(table: unknown) {
      current = TABLE_NAMES.get(table) ?? 'unknown'
      return builder
    },
    innerJoin() {
      return builder
    },
    where() {
      return builder
    },
    limit() {
      let list = rows[current] ?? []
      if (current === 'insurance_estimates') {
        list = list.filter((row) => row.warehouseId !== null)
      }
      return Promise.resolve(list)
    },
  }

  // The fake answers one list per table; the real builder is a drizzle
  // select, so the handle is cast once here.
  return { select: () => builder } as unknown as AttachmentParentDb
}

const BRANCH_A = 'aaaaaaaa-0000-4000-8000-000000000001'
const BRANCH_B = 'bbbbbbbb-0000-4000-8000-000000000002'

describe('Station 1.9c.iv: the resolver of the branch of an attachment (section 2.3)', () => {
  it('answers the branch of the four stamped types from the stamp', async () => {
    for (const type of ['purchase', 'purchase-order', 'work_order', 'inspection']) {
      const resolution = await resolveAttachmentBranch(fakeDb({}), {
        attachedToType: type,
        attachedToId: '11111111-1111-4111-8111-111111111111',
        branchId: BRANCH_A,
      })
      expect(resolution).toEqual({ kind: 'branch', branchId: BRANCH_A })
      expect(isBranchParentedAttachmentType(type)).toBe(true)
    }
  })

  it('answers the branch of an estimate from its current stock location, never from the stamp', async () => {
    // Review round 1, finding 3: the stamp of an estimate attachment is
    // written when the row is written, and the stock location of the estimate
    // may have moved to another branch since. The access check follows the
    // document.
    const db = fakeDb({ insurance_estimates: [{ branchId: BRANCH_B, warehouseId: 'wh-1' }] })

    expect(isBranchParentedAttachmentType('estimate')).toBe(true)

    // A stale stamp names the branch the estimate left: it does not decide.
    await expect(
      resolveAttachmentBranch(db, {
        attachedToType: 'estimate',
        attachedToId: 'e1',
        branchId: BRANCH_A,
      })
    ).resolves.toEqual({ kind: 'branch', branchId: BRANCH_B })

    // And a row without a stamp answers the same branch.
    await expect(
      resolveAttachmentBranch(db, { attachedToType: 'estimate', attachedToId: 'e1' })
    ).resolves.toEqual({ kind: 'branch', branchId: BRANCH_B })
  })

  it('keeps the scope of the source of a link after the source was deleted', async () => {
    // Review round 3, finding 2: the stock location of the estimate moved to
    // branch B and the source of the link stayed in branch A. The source was
    // deleted since, so the mark `linked_from_file_id` no longer names a row:
    // the scope is read from the column written on the linked row itself, and
    // the people of the branch the estimate arrived in may not read it.
    const db = fakeDb({ insurance_estimates: [{ branchId: BRANCH_B, warehouseId: 'wh-1' }] })
    const linked = {
      attachedToType: 'estimate',
      attachedToId: 'e1',
      branchId: BRANCH_A,
      linkedFromFileId: null,
      linkSourceBranchId: BRANCH_A,
    }

    await expect(resolveAttachmentBranch(db, linked)).resolves.toEqual({
      kind: 'branch',
      branchId: BRANCH_A,
    })

    // And the scope of the source wins over the stamp of the row as well.
    await expect(
      resolveAttachmentBranch(db, { ...linked, branchId: BRANCH_B })
    ).resolves.toEqual({ kind: 'branch', branchId: BRANCH_A })
  })

  it('falls back to the parent row for a row written before the migration', async () => {
    const db = fakeDb({
      purchases: [{ branchId: BRANCH_A }],
      purchase_orders: [{ branchId: BRANCH_B }],
      work_orders: [{ branchId: BRANCH_A }],
      vehicle_inspections: [{ branchId: BRANCH_B }],
      insurance_estimates: [{ branchId: BRANCH_A, warehouseId: 'wh-1' }],
    })

    await expect(
      resolveAttachmentBranch(db, { attachedToType: 'purchase', attachedToId: 'p1' })
    ).resolves.toEqual({ kind: 'branch', branchId: BRANCH_A })

    await expect(
      resolveAttachmentBranch(db, { attachedToType: 'purchase-order', attachedToId: 'po1' })
    ).resolves.toEqual({ kind: 'branch', branchId: BRANCH_B })

    await expect(
      resolveAttachmentBranch(db, { attachedToType: 'work_order', attachedToId: 'wo1' })
    ).resolves.toEqual({ kind: 'branch', branchId: BRANCH_A })

    // The inspection reaches its branch through the work order.
    await expect(
      resolveAttachmentBranch(db, { attachedToType: 'inspection', attachedToId: 'i1' })
    ).resolves.toEqual({ kind: 'branch', branchId: BRANCH_B })

    // The estimate reaches its branch through its stock location.
    await expect(
      resolveAttachmentBranch(db, { attachedToType: 'estimate', attachedToId: 'e1' })
    ).resolves.toEqual({ kind: 'branch', branchId: BRANCH_A })
  })

  it('answers company-only for a parent that cannot be resolved', async () => {
    const db = fakeDb({
      purchases: [],
      insurance_estimates: [{ branchId: BRANCH_A, warehouseId: null }],
    })

    // A parent that does not exist (or that the branch RLS hides).
    await expect(
      resolveAttachmentBranch(db, { attachedToType: 'purchase', attachedToId: 'missing' })
    ).resolves.toEqual({ kind: 'company-only' })

    // An estimate without a stock location belongs to no branch (B1a).
    await expect(
      resolveAttachmentBranch(db, { attachedToType: 'estimate', attachedToId: 'e1' })
    ).resolves.toEqual({ kind: 'company-only' })

    // A row without a parent id at all.
    await expect(
      resolveAttachmentBranch(db, { attachedToType: 'work_order', attachedToId: null })
    ).resolves.toEqual({ kind: 'company-only' })
  })

  it('answers company-only for the two company-only families', async () => {
    for (const type of ['purchase-requisition', 'supplier-quotation']) {
      await expect(
        resolveAttachmentBranch(fakeDb({}), {
          attachedToType: type,
          attachedToId: '11111111-1111-4111-8111-111111111111',
        })
      ).resolves.toEqual({ kind: 'company-only' })
      expect(isCompanyOnlyAttachmentType(type)).toBe(true)
    }
  })

  it('answers tenant-wide for the master data every branch shares', async () => {
    for (const type of ['vehicle-type', 'item-image', 'logo', 'avatar']) {
      await expect(
        resolveAttachmentBranch(fakeDb({}), {
          attachedToType: type,
          attachedToId: '11111111-1111-4111-8111-111111111111',
        })
      ).resolves.toEqual({ kind: 'tenant-wide' })
      expect(isTenantWideAttachmentType(type)).toBe(true)
    }
  })

  it('answers company-only for an unknown type and for a row without a type', async () => {
    await expect(
      resolveAttachmentBranch(fakeDb({}), {
        attachedToType: 'something-nobody-knows',
        attachedToId: '11111111-1111-4111-8111-111111111111',
      })
    ).resolves.toEqual({ kind: 'company-only' })

    // A row of the files module carries no type: the file manager is a
    // company-only screen, so the row is company-only and never tenant-wide.
    await expect(
      resolveAttachmentBranch(fakeDb({}), {
        attachedToType: null,
        attachedToId: null,
      })
    ).resolves.toEqual({ kind: 'company-only' })
  })
})
