import { createAttachmentHandler } from '@/lib/api/attachment-handler'
import { supplierQuotations } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { requireCompanyScreen } from '@/lib/branches/scope'

// Station 1.9b, disposition C: the supplier quotation family has no branch
// link (OD-3, appendix A marks the rest of the family C*), so the screen is
// company-only and the refusal happens before the quotation is read.
const handler = createAttachmentHandler({
  entityType: 'supplier-quotation',
  broadcastEntityType: 'supplier-quotation',
  permission: 'managePurchases',
  hiddenParentOnRead: 'forbidden',
  // The screen has no branch dimension: the person is refused before the
  // request is read and before the storage quota is touched.
  companyOnly: true,
  validateEntity: async (db, id, scope) => {
    requireCompanyScreen(scope)
    const [record] = await db.select({ id: supplierQuotations.id })
      .from(supplierQuotations)
      .where(eq(supplierQuotations.id, id))
    return !!record
  },
})

export const GET = handler.GET
export const POST = handler.POST
export const DELETE = handler.DELETE
