import { createAttachmentHandler } from '@/lib/api/attachment-handler'
import { purchaseOrders } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { assertRowInScope } from '@/lib/branches/scope'

// Station 1.9b, disposition P: the attachment reaches a branch through the
// purchase order it is attached to, so the order is read with its branch
// stamp and checked against the scope of the person.
const handler = createAttachmentHandler({
  entityType: 'purchase-order',
  broadcastEntityType: 'purchase-order',
  permission: 'managePurchases',
  hiddenParentOnRead: 'not-found',
  validateEntity: async (db, id, scope) => {
    const [record] = await db.select({ id: purchaseOrders.id, branchId: purchaseOrders.branchId })
      .from(purchaseOrders)
      .where(eq(purchaseOrders.id, id))
    if (!record) return false
    assertRowInScope(scope, record)
    return { exists: true, branchId: record.branchId }
  },
})

export const GET = handler.GET
export const POST = handler.POST
export const DELETE = handler.DELETE
