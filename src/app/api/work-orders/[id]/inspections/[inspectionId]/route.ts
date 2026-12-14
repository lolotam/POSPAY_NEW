import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { vehicleInspections, inspectionPhotos, workOrders, files } from '@/lib/db/schema'
import { unansweredRequiredItemIds } from '@/lib/vehicles/inspection-requirements'
import { errorResponse } from '@/lib/errors/response'
import { eq, and, inArray } from 'drizzle-orm'
import { deleteInspectionPhotoFiles } from '@/lib/utils/file-cleanup'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateInspectionSchema } from '@/lib/validation/schemas/work-orders'
import { z } from 'zod'
import { assertRowFoundInScope, assertRowInScope, requireCompanyScreen, scopeOf, visibleRow } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import {
  assertReferencesAvailable,
  referenceErrorResponse,
  type TenantReference,
} from '@/lib/validation/tenant-references'
import { hasForeignFileDependencies, hasForeignInspectionChildren } from '@/lib/validation/ownership-checks'
import { attachmentsPrivateEnabled } from '@/lib/files/attachment-privacy'
import { resolveAttachmentBranch } from '@/lib/files/attachment-access'
import { serializeInspectionAnswer } from '@/lib/files/attachment-serialize'

// GET single inspection
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; inspectionId: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const paramsParsed = validateParams(await params, z.object({ id: z.string().uuid(), inspectionId: z.string().uuid() }))
    if (!paramsParsed.success) return paramsParsed.response
    const { id: workOrderId, inspectionId } = paramsParsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Verify work order exists (RLS scopes to tenant)
      const workOrder = await db.query.workOrders.findFirst({
        where: and(eq(workOrders.id, workOrderId), eq(workOrders.tenantId, session.user.tenantId)),
      })

      // Station 1.9, K9: the inspection of a work order of another branch is
      // answered like the inspection of a work order that does not exist.
      if (!visibleRow(scopeOf(session), workOrder)) {
        return NextResponse.json({ error: 'Work order not found' }, { status: 404 })
      }

      const inspection = await db.query.vehicleInspections.findFirst({
        where: and(
          eq(vehicleInspections.tenantId, session.user.tenantId),
          eq(vehicleInspections.id, inspectionId),
          eq(vehicleInspections.workOrderId, workOrderId)
        ),
        with: {
          vehicle: {
            with: {
              vehicleType: {
                with: {
                  diagramViews: true,
                },
              },
            },
          },
          template: {
            with: {
              categories: {
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                orderBy: (cats: any, { asc }: any) => [asc(cats.sortOrder)],
                with: {
                  items: {
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    orderBy: (items: any, { asc }: any) => [asc(items.sortOrder)],
                  },
                },
              },
            },
          },
          inspectedByUser: { columns: { id: true, fullName: true, email: true, role: true } },
          responses: true,
          damageMarks: true,
          photos: true,
        },
      })

      if (!inspection) {
        return NextResponse.json({ error: 'Inspection not found' }, { status: 404 })
      }

      // Flatten the response to include diagramViews at the top level for easier frontend access
      const vehicle = Array.isArray(inspection.vehicle) ? inspection.vehicle[0] : inspection.vehicle
      const vehicleType = vehicle ? (Array.isArray(vehicle.vehicleType) ? vehicle.vehicleType[0] : vehicle.vehicleType) : null
      const diagramViews = vehicleType?.diagramViews || []
      // Station 1.9c.iv, R-A7: a photo of an inspection is an attachment of
      // a branch document, so it is read through the route that streams the
      // object. The raw `photoUrl` of the row is the URL of the object and
      // is not answered. The one serializer covers the photos of the
      // inspection, of its damage marks and of its responses.
      const response = serializeInspectionAnswer(
        {
          ...inspection,
          diagramViews: Array.isArray(diagramViews) ? diagramViews : [],
        },
        attachmentsPrivateEnabled(session.user.tenantSlug)
      )

      return NextResponse.json(response)
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/work-orders/[id]/inspections/[inspectionId]', error)
    return NextResponse.json({ error: 'Failed to fetch inspection' }, { status: 500 })
  }
}

// PUT update inspection (complete or update details)
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; inspectionId: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageWorkOrders')
    if (permError) return permError

    const paramsParsed = validateParams(await params, z.object({ id: z.string().uuid(), inspectionId: z.string().uuid() }))
    if (!paramsParsed.success) return paramsParsed.response
    const { id: workOrderId, inspectionId } = paramsParsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Verify work order exists (RLS scopes to tenant)
      const workOrder = await db.query.workOrders.findFirst({
        where: and(eq(workOrders.id, workOrderId), eq(workOrders.tenantId, session.user.tenantId)),
      })

      if (!workOrder) {
        return NextResponse.json({ error: 'Work order not found' }, { status: 404 })
      }

      // Station 1.9, K9: the inspection is a child of the work order, so the
      // branch of that work order has to be inside the scope of the person
      // before the inspection is written.
      assertRowFoundInScope(scopeOf(session), workOrder)

      // Verify inspection belongs to work order
      const existingInspection = await db.query.vehicleInspections.findFirst({
        where: and(
          eq(vehicleInspections.tenantId, session.user.tenantId),
          eq(vehicleInspections.id, inspectionId),
          eq(vehicleInspections.workOrderId, workOrderId)
        ),
      })

      if (!existingInspection) {
        return NextResponse.json({ error: 'Inspection not found' }, { status: 404 })
      }

      // Spec 007, T046: the pair above is the primary target and keeps its 404.
      // The inspection is consumed as a child of this work order.

      // Check if work order can be modified (not invoiced or cancelled)
      if (workOrder.status === 'invoiced') {
        return NextResponse.json({ error: 'Cannot modify inspections for invoiced work orders' }, { status: 400 })
      }
      if (workOrder.status === 'cancelled') {
        return NextResponse.json({ error: 'Cannot modify inspections for cancelled work orders' }, { status: 400 })
      }

      const parsed = await validateBody(request, updateInspectionSchema)
      if (!parsed.success) return parsed.response
      const { status, fuelLevel, odometerReading, customerSignature, notes } = parsed.data
      await assertReferencesAvailable(db, session, [
        { kind: 'inspection', id: inspectionId, workOrderId, lock: 'update' },
      ])

      const updateData: Record<string, unknown> = {
        updatedAt: new Date(),
      }

      if (fuelLevel !== undefined) updateData.fuelLevel = fuelLevel
      if (odometerReading !== undefined) updateData.odometerReading = odometerReading
      if (customerSignature !== undefined) updateData.customerSignature = customerSignature
      if (notes !== undefined) updateData.notes = notes

      // Handle status change to completed
      if (status === 'completed' && existingInspection.status !== 'completed') {
        // An inspection is completed when its checklist is complete: a required
        // item that is still unanswered keeps the inspection open.
        const unanswered = await unansweredRequiredItemIds(db, {
          inspectionId,
          templateId: existingInspection.templateId,
          tenantId: session.user.tenantId,
        })
        if (unanswered.length > 0) {
          return errorResponse(
            request,
            { error: 'Required checklist items are unanswered' },
            { status: 400, issue: { code: 'INSPECTION_REQUIRED_ITEMS_MISSING' } },
          )
        }
        updateData.status = 'completed'
        updateData.completedAt = new Date()
      }

      await db
        .update(vehicleInspections)
        .set(updateData)
        .where(and(eq(vehicleInspections.id, inspectionId), eq(vehicleInspections.workOrderId, workOrderId), eq(vehicleInspections.tenantId, session.user.tenantId)))
        .returning()

      // Fetch and return the complete inspection
      const updatedInspection = await db.query.vehicleInspections.findFirst({
        where: and(eq(vehicleInspections.id, inspectionId), eq(vehicleInspections.workOrderId, workOrderId), eq(vehicleInspections.tenantId, session.user.tenantId)),
        with: {
          vehicle: {
            with: {
              vehicleType: true,
            },
          },
          template: {
            with: {
              categories: {
                with: {
                  items: true,
                },
              },
            },
          },
          inspectedByUser: { columns: { id: true, fullName: true, email: true, role: true } },
          responses: { where: (row, { eq }) => eq(row.tenantId, session.user.tenantId) },
          damageMarks: { where: (row, { eq }) => eq(row.tenantId, session.user.tenantId) },
          photos: { where: (row, { eq }) => eq(row.tenantId, session.user.tenantId) },
        },
      })

      // Broadcast work order update for inspection change
      logAndBroadcast(session.user.tenantId, 'work-order', 'updated', workOrderId, {
        branchIds: [workOrder.branchId],
      })

      return NextResponse.json(
        serializeInspectionAnswer(updatedInspection, attachmentsPrivateEnabled(session.user.tenantSlug))
      )
    })
  } catch (error) {
    // Spec 007: an unavailable supplied reference is the one generic refusal.
    const referenceRefusal = referenceErrorResponse(request, error)
    if (referenceRefusal) return referenceRefusal

    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/work-orders/[id]/inspections/[inspectionId]', error)
    return NextResponse.json({ error: 'Failed to update inspection' }, { status: 500 })
  }
}

// DELETE inspection (only draft inspections)
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; inspectionId: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError2 = requirePermission(session, 'manageWorkOrders')
    if (permError2) return permError2

    const paramsParsed = validateParams(await params, z.object({ id: z.string().uuid(), inspectionId: z.string().uuid() }))
    if (!paramsParsed.success) return paramsParsed.response
    const { id: workOrderId, inspectionId } = paramsParsed.data

    // Spec 007, review round 1, finding R1-02: the objects of the photos are
    // removed AFTER the transaction that removed the rows has committed, and
    // only when a scan of the whole tenant proved that no row names their
    // key any more.
    const removal = await withTenant(session, async (db) => {
      // Verify work order exists (RLS scopes to tenant)
      const [workOrder] = await db.select().from(workOrders)
        .where(and(eq(workOrders.id, workOrderId), eq(workOrders.tenantId, session.user.tenantId)))
        .for('update')

      if (!workOrder) {
        return { response: NextResponse.json({ error: 'Work order not found' }, { status: 404 }), photos: [] as Array<{ photoUrl: string }> }
      }

      // Station 1.9, K9: the inspection is a child of the work order, so the
      // branch of that work order has to be inside the scope of the person
      // before the inspection is deleted.
      assertRowFoundInScope(scopeOf(session), workOrder)

      const [existingInspection] = await db.select().from(vehicleInspections)
        .where(and(
          eq(vehicleInspections.tenantId, session.user.tenantId),
          eq(vehicleInspections.id, inspectionId),
          eq(vehicleInspections.workOrderId, workOrderId)
        ))
        .for('update')

      if (!existingInspection) {
        return { response: NextResponse.json({ error: 'Inspection not found' }, { status: 404 }), photos: [] as Array<{ photoUrl: string }> }
      }

      if (workOrder.status === 'invoiced') {
        return { response: NextResponse.json({ error: 'Cannot delete inspections for invoiced work orders' }, { status: 400 }), photos: [] as Array<{ photoUrl: string }> }
      }
      if (workOrder.status === 'cancelled') {
        return { response: NextResponse.json({ error: 'Cannot delete inspections for cancelled work orders' }, { status: 400 }), photos: [] as Array<{ photoUrl: string }> }
      }

      if (existingInspection.status === 'completed') {
        return { response: NextResponse.json({ error: 'Cannot delete completed inspections' }, { status: 400 }), photos: [] as Array<{ photoUrl: string }> }
      }

      if (await hasForeignInspectionChildren(db, workOrderId, inspectionId)) {
        return { response: NextResponse.json({ error: 'This inspection cannot be deleted because it contains records owned by another company.' }, { status: 409 }), photos: [] as Array<{ photoUrl: string }> }
      }

      // Fetch photos before deletion (for file cleanup)
      const photosToDelete = await db.query.inspectionPhotos.findMany({
        where: and(eq(inspectionPhotos.inspectionId, inspectionId), eq(inspectionPhotos.tenantId, session.user.tenantId)),
        columns: { id: true, photoUrl: true, privatePhotoUrl: true, fileId: true },
      })

      // Spec 007, T046: the inspection and the photos it deletes are consumed
      // relationships; their membership is validated before the dependent rows
      // change and before any object is removed.
      // The inspection and every photo the cascade removes are written by
      // this request, so each of them is locked for update at its first read,
      // the inspection before its photos.
      const consumed: TenantReference[] = [{ kind: 'inspection', id: inspectionId, workOrderId, lock: 'update' }]
      for (const photo of photosToDelete) {
        consumed.push({ kind: 'inspectionPhoto', id: photo.id, inspectionId, lock: 'update' })
      }
      await assertReferencesAvailable(db, session, consumed)

      // Spec 007, review round 1, finding R1-02: the rows of the files table
      // of the photos of this inspection belong to this inspection. Their
      // ownership is verified before they are removed, so the object of a
      // photo is released together with the row that named it, and a row of
      // another document is never removed by the removal of this inspection.
      const photoFileIds = photosToDelete
        .map((photo) => photo.fileId)
        .filter((fileId): fileId is string => typeof fileId === 'string' && fileId.length > 0)

      const ownedFiles = photoFileIds.length > 0
        ? await db.query.files.findMany({
            where: and(
              eq(files.tenantId, session.user.tenantId),
              inArray(files.id, photoFileIds),
              eq(files.attachedToType, 'inspection'),
              eq(files.attachedToId, inspectionId),
            ),
          })
        : []

      if (ownedFiles.length > 0) {
        // Spec 007, review round 1 (R1-02): the scope of the source of every
        // file row is checked before the row is removed, exactly like the
        // removal of a single photo does it. A row that stays in a branch
        // outside the scope of the person is never removed by the removal
        // of the inspection, and its object is never removed either.
        for (const row of ownedFiles) {
          const fileScope = await resolveAttachmentBranch(db, row, session.user.tenantId)
          if (fileScope.kind === 'branch') {
            assertRowInScope(scopeOf(session), { branchId: fileScope.branchId })
          } else if (fileScope.kind === 'company-only') {
            requireCompanyScreen(scopeOf(session))
          }
        }
        // Spec 007, verify pass (R4V-01): the delete of a file row crosses the
        // row level security of the tables that point at it, so a reference of
        // another company refuses the whole removal before the first write.
        for (const row of [...ownedFiles].sort((a, b) => a.id.localeCompare(b.id))) {
          if (await hasForeignFileDependencies(db, row.id)) {
            return { response: NextResponse.json({ error: 'This inspection cannot be deleted because a record of another company points at one of its files.' }, { status: 409 }), photos: [] as Array<{ photoUrl: string }> }
          }
        }
      }

      // Delete will cascade to responses, damage marks, and photos
      await db.delete(vehicleInspections).where(and(eq(vehicleInspections.id, inspectionId), eq(vehicleInspections.workOrderId, workOrderId), eq(vehicleInspections.tenantId, session.user.tenantId)))

      if (ownedFiles.length > 0) {
        await db.delete(files).where(and(
          eq(files.tenantId, session.user.tenantId),
          inArray(files.id, ownedFiles.map((row) => row.id)),
        ))
      }

      // Broadcast work order update for inspection deletion
      logAndBroadcast(session.user.tenantId, 'work-order', 'updated', workOrderId, {
        branchIds: [workOrder.branchId],
      })

      return {
        response: NextResponse.json({ success: true }),
        // Spec 007, review round 3, finding CB-R3-07: the private copy of
        // the object of the photo is released with the public one.
        photos: photosToDelete.map((photo) => ({
          photoUrl: photo.photoUrl,
          privatePhotoUrl: photo.privatePhotoUrl,
        })),
      }
    })

    // Clean up photo files after successful DB deletion AND after the commit
    // of the transaction above.
    // Note: Files may not exist in ephemeral storage environments (e.g., after redeploy)
    if (removal.photos.length > 0) {
      await deleteInspectionPhotoFiles(
        session.user.tenantId,
        removal.photos,
        session.user.tenantSlug,
        'inspections.delete',
      )
    }

    return removal.response
  } catch (error) {
    // Spec 007: an unavailable supplied reference is the one generic refusal.
    const referenceRefusal = referenceErrorResponse(request, error)
    if (referenceRefusal) return referenceRefusal

    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/work-orders/[id]/inspections/[inspectionId]', error)
    return NextResponse.json({ error: 'Failed to delete inspection' }, { status: 500 })
  }
}
