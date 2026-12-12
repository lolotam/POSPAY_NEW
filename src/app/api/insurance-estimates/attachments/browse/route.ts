import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { files, insuranceEstimates, warehouses } from '@/lib/db/schema'
import { eq, and, ne, desc, inArray } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { validateSearchParams } from '@/lib/validation/helpers'
import { browseAttachmentsSchema } from '@/lib/validation/schemas/insurance'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { scopeOf, warehouseBranchFilter } from '@/lib/branches/scope'
import { attachmentsPrivateEnabled } from '@/lib/files/attachment-privacy'
import { serializeAttachmentRow } from '@/lib/files/attachment-serialize'

interface GroupedResult {
  estimateId: string
  estimateNo: string
  customerName: string | null
  vehicleInfo: string | null
  attachments: Array<Record<string, unknown>>
}

// GET all attachments for tenant, grouped by estimate
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageInsuranceEstimates')
    if (permError) return permError

    const parsed = validateSearchParams(request, browseAttachmentsSchema)
    if (!parsed.success) return parsed.response
    const { excludeEstimateId } = parsed.data

    return await withTenant(session, async (db) => {
      // Get all estimate attachment files
      const conditions = [eq(files.attachedToType, 'estimate')]
      if (excludeEstimateId) {
        conditions.push(ne(files.attachedToId, excludeEstimateId))
      }

      // Station 1.9b: the attachments of an estimate belong to the branch of
      // the stock location of that estimate. A scoped person browses only the
      // estimates of the stock locations of their own branches.
      const scoped = warehouseBranchFilter(scopeOf(session), warehouses.branchId)
      if (scoped) {
        conditions.push(inArray(
          files.attachedToId,
          db.select({ id: insuranceEstimates.id })
            .from(insuranceEstimates)
            .leftJoin(warehouses, eq(insuranceEstimates.warehouseId, warehouses.id))
            .where(scoped)
        ))
      }

      const attachmentFiles = await db.query.files.findMany({
        where: and(...conditions),
        orderBy: [desc(files.createdAt)],
      })

      // Get unique estimate IDs
      const estimateIds = [...new Set(attachmentFiles.map(f => f.attachedToId).filter(Boolean))] as string[]

      if (estimateIds.length === 0) {
        return NextResponse.json([])
      }

      // Fetch estimate details
      const estimates = await db.query.insuranceEstimates.findMany({
        where: (est, { inArray }) => inArray(est.id, estimateIds),
        with: {
          customer: { columns: { name: true } },
          vehicle: { columns: { make: true, model: true, licensePlate: true } },
        },
        columns: { id: true, estimateNo: true },
      })

      const estimateMap = new Map(estimates.map(e => [e.id, e]))

      // Group by estimate
      const grouped = new Map<string, GroupedResult>()
      const privateMode = attachmentsPrivateEnabled(session.user.tenantSlug)

      for (const f of attachmentFiles) {
        const estimateId = f.attachedToId
        if (!estimateId) continue

        const est = estimateMap.get(estimateId)
        if (!est) continue

        if (!grouped.has(estimateId)) {
          const vehicle = Array.isArray(est.vehicle) ? est.vehicle[0] : est.vehicle
          const customer = Array.isArray(est.customer) ? est.customer[0] : est.customer
          const vehicleInfo = vehicle
            ? `${vehicle.make} ${vehicle.model}${vehicle.licensePlate ? ` (${vehicle.licensePlate})` : ''}`
            : null

          grouped.set(estimateId, {
            estimateId,
            estimateNo: est.estimateNo,
            customerName: customer?.name || null,
            vehicleInfo,
            attachments: [],
          })
        }

        // Station 1.9c.iv, R-A1: the list answers the route that streams
        // the object, never the public URL of the object. The one serializer
        // answers the legacy field while the private mode is off (the
        // rollback of section 2.6).
        grouped.get(estimateId)!.attachments.push(serializeAttachmentRow({
          id: f.id,
          fileName: f.fileName,
          fileType: f.fileType,
          fileSize: f.fileSize,
          fileUrl: f.fileUrl,
          fileHash: f.contentHash,
          category: f.category,
          createdAt: f.createdAt,
        }, privateMode))
      }

      const result = Array.from(grouped.values()).sort((a, b) =>
        b.estimateNo.localeCompare(a.estimateNo)
      )

      return NextResponse.json(result)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    logError('api/insurance-estimates/attachments/browse', error)
    return NextResponse.json({ error: 'Failed to browse attachments' }, { status: 500 })
  }
}
