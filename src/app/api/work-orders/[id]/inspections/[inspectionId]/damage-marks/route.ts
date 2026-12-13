import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { vehicleInspections, inspectionDamageMarks, workOrders } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { requirePermission } from '@/lib/auth/roles'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { createDamageMarkSchema, updateDamageMarkSchema } from '@/lib/validation/schemas/work-orders'
import { z } from 'zod'
import { assertRowFoundInScope, scopeOf, visibleRow } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import {
  assertReferencesAvailable,
  referenceErrorResponse,
  type TenantReference,
} from '@/lib/validation/tenant-references'
import { attachmentsPrivateEnabled } from '@/lib/files/attachment-privacy'
import { hasForeignDamageMarkPhotos } from '@/lib/validation/ownership-checks'
import { serializeInspectionList } from '@/lib/files/attachment-serialize'

// GET damage marks for an inspection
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

      // Station 1.9, K9: the damage marks of a work order of another branch
      // are answered like the damage marks of a work order that does not exist.
      if (!visibleRow(scopeOf(session), workOrder)) {
        return NextResponse.json({ error: 'Work order not found' }, { status: 404 })
      }

      // Verify inspection belongs to this work order
      const inspection = await db.query.vehicleInspections.findFirst({
        where: and(
          eq(vehicleInspections.tenantId, session.user.tenantId),
          eq(vehicleInspections.id, inspectionId),
          eq(vehicleInspections.workOrderId, workOrderId)
        ),
      })

      if (!inspection) {
        return NextResponse.json({ error: 'Inspection not found' }, { status: 404 })
      }

      const damageMarks = await db.query.inspectionDamageMarks.findMany({
        where: and(eq(inspectionDamageMarks.inspectionId, inspectionId), eq(inspectionDamageMarks.tenantId, session.user.tenantId)),
        with: {
          diagramView: true,
          photos: true,
        },
        orderBy: (marks, { asc }) => [asc(marks.createdAt)],
      })

      // Station 1.9c.iv, R-A7: the photos of a damage mark are attachments
      // of a branch document, so they go through the one serializer of the
      // inspection answers.
      return NextResponse.json(
        serializeInspectionList(damageMarks, attachmentsPrivateEnabled(session.user.tenantSlug))
      )
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/work-orders/[id]/inspections/[inspectionId]/damage-marks', error)
    return NextResponse.json({ error: 'Failed to fetch damage marks' }, { status: 500 })
  }
}

// POST add damage mark
export async function POST(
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

    const quotaError = await requireQuota(session.user.tenantId, 'file')
    if (quotaError) return quotaError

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

      // Station 1.9, K9: the damage mark is a child of the work order, so the
      // branch of that work order has to be inside the scope of the person
      // before the damage mark is written.
      assertRowFoundInScope(scopeOf(session), workOrder)

      const parsed = await validateBody(request, createDamageMarkSchema)
      if (!parsed.success) return parsed.response
      const { diagramViewId, positionX, positionY, damageType, severity, description, isPreExisting } = parsed.data

      // Spec 007, T048: the path inspection is a relationship under the primary
      // work order; an unavailable one is the generic refusal and not a 404.
      await assertReferencesAvailable(db, session, [{ kind: 'inspection', id: inspectionId, workOrderId }])

      const inspection = await db.query.vehicleInspections.findFirst({
        where: and(
          eq(vehicleInspections.tenantId, session.user.tenantId),
          eq(vehicleInspections.id, inspectionId),
          eq(vehicleInspections.workOrderId, workOrderId)
        ),
        with: {
          vehicle: {
            with: {
              vehicleType: true,
            },
          },
        },
      })

      if (!inspection) {
        return NextResponse.json({ error: 'Inspection not found' }, { status: 404 })
      }

      // Spec 007, T048: the diagram view of a new mark has to belong to the
      // vehicle type of the inspected vehicle. A vehicle without a type has no
      // applicable view, so the reference is unavailable.
      if (diagramViewId) {
        const vehicle = Array.isArray(inspection.vehicle) ? inspection.vehicle[0] : inspection.vehicle
        const vehicleType = vehicle
          ? Array.isArray(vehicle.vehicleType)
            ? vehicle.vehicleType[0]
            : vehicle.vehicleType
          : null
        await assertReferencesAvailable(db, session, [
          { kind: 'diagramView', id: diagramViewId, vehicleTypeId: vehicleType?.id ?? '' },
        ])
      }

      if (inspection.status === 'completed') {
        return NextResponse.json({ error: 'Cannot modify completed inspection' }, { status: 400 })
      }

      const [newMark] = await db.insert(inspectionDamageMarks).values({
        tenantId: session.user.tenantId,
        inspectionId,
        diagramViewId: diagramViewId || null,
        positionX: String(positionX),
        positionY: String(positionY),
        damageType,
        severity,
        description: description || null,
        isPreExisting,
      }).returning()

      // Broadcast work order update for damage mark change
      logAndBroadcast(session.user.tenantId, 'work-order', 'updated', workOrderId, {
        branchIds: [workOrder.branchId],
      })

      return NextResponse.json(newMark)
    })
  } catch (error) {
    // Spec 007: an unavailable supplied reference is the one generic refusal.
    const referenceRefusal = referenceErrorResponse(request, error)
    if (referenceRefusal) return referenceRefusal

    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/work-orders/[id]/inspections/[inspectionId]/damage-marks', error)
    return NextResponse.json({ error: 'Failed to add damage mark' }, { status: 500 })
  }
}

// PUT update damage mark
export async function PUT(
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

      if (!workOrder) {
        return NextResponse.json({ error: 'Work order not found' }, { status: 404 })
      }

      // Station 1.9, K9: the damage mark is a child of the work order, so the
      // branch of that work order has to be inside the scope of the person
      // before the damage mark is written.
      assertRowFoundInScope(scopeOf(session), workOrder)

      const parsed = await validateBody(request, updateDamageMarkSchema)
      if (!parsed.success) return parsed.response
      const { markId, damageType, severity, description, isPreExisting } = parsed.data

      // Spec 007, T048: the path inspection and the body markId are relationships
      // under the primary work order; an unavailable one is the generic refusal.
      // The mark is written by this request, and the inspection it hangs on is
      // locked with it: the parent first, so no two requests of the inspection
      // tree ever meet on a lock upgrade.
      const supplied: TenantReference[] = [
        { kind: 'inspection', id: inspectionId, workOrderId, lock: 'update' },
        { kind: 'damageMark', id: markId, inspectionId, lock: 'update' },
      ]
      await assertReferencesAvailable(db, session, supplied)

      const inspection = await db.query.vehicleInspections.findFirst({
        where: and(
          eq(vehicleInspections.tenantId, session.user.tenantId),
          eq(vehicleInspections.id, inspectionId),
          eq(vehicleInspections.workOrderId, workOrderId)
        ),
      })

      if (!inspection) {
        return NextResponse.json({ error: 'Inspection not found' }, { status: 404 })
      }

      if (inspection.status === 'completed') {
        return NextResponse.json({ error: 'Cannot modify completed inspection' }, { status: 400 })
      }

      const updateData: Record<string, unknown> = {}
      if (damageType !== undefined) updateData.damageType = damageType
      if (severity !== undefined) updateData.severity = severity
      if (description !== undefined) updateData.description = description
      if (isPreExisting !== undefined) updateData.isPreExisting = isPreExisting

      const [updated] = await db
        .update(inspectionDamageMarks)
        .set(updateData)
        .where(and(
          eq(inspectionDamageMarks.tenantId, session.user.tenantId),
          eq(inspectionDamageMarks.id, markId),
          eq(inspectionDamageMarks.inspectionId, inspectionId)
        ))
        .returning()

      if (!updated) {
        return NextResponse.json({ error: 'Damage mark not found' }, { status: 404 })
      }

      // Broadcast work order update for damage mark change
      logAndBroadcast(session.user.tenantId, 'work-order', 'updated', workOrderId, {
        branchIds: [workOrder.branchId],
      })

      return NextResponse.json(updated)
    })
  } catch (error) {
    // Spec 007: an unavailable supplied reference is the one generic refusal.
    const referenceRefusal = referenceErrorResponse(request, error)
    if (referenceRefusal) return referenceRefusal

    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/work-orders/[id]/inspections/[inspectionId]/damage-marks', error)
    return NextResponse.json({ error: 'Failed to update damage mark' }, { status: 500 })
  }
}

// DELETE remove damage mark
export async function DELETE(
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
    return await withTenant(session, async (db) => {
      // Spec 007, verify pass (R4V-03): the work order is locked FOR UPDATE at
      // its first read, the lock the guard of the mark takes on it, so two
      // removals on one work order never upgrade a shared lock in turns.
      const [workOrder] = await db.select().from(workOrders)
        .where(and(eq(workOrders.id, workOrderId), eq(workOrders.tenantId, session.user.tenantId)))
        .for('update')

      if (!workOrder) {
        return NextResponse.json({ error: 'Work order not found' }, { status: 404 })
      }

      // Station 1.9, K9: the damage mark is a child of the work order, so the
      // branch of that work order has to be inside the scope of the person
      // before the damage mark is deleted.
      assertRowFoundInScope(scopeOf(session), workOrder)

      const { searchParams } = new URL(request.url)
      const markId = searchParams.get('markId')

      if (!markId) {
        return NextResponse.json({ error: 'Mark ID is required' }, { status: 400 })
      }

      // Execute with RLS tenant context

      // Spec 007, T048: the path inspection and the query markId are relationships
      // under the primary work order; an unavailable one is the generic refusal.
      // The mark is written by this request, and the inspection it hangs on is
      // locked with it: the parent first, so no two requests of the inspection
      // tree ever meet on a lock upgrade.
      const supplied: TenantReference[] = [
        { kind: 'inspection', id: inspectionId, workOrderId, lock: 'update' },
        { kind: 'damageMark', id: markId, inspectionId, lock: 'update' },
      ]
      await assertReferencesAvailable(db, session, supplied)

      const inspection = await db.query.vehicleInspections.findFirst({
        where: and(
          eq(vehicleInspections.tenantId, session.user.tenantId),
          eq(vehicleInspections.id, inspectionId),
          eq(vehicleInspections.workOrderId, workOrderId)
        ),
      })

      if (!inspection) {
        return NextResponse.json({ error: 'Inspection not found' }, { status: 404 })
      }

      if (inspection.status === 'completed') {
        return NextResponse.json({ error: 'Cannot modify completed inspection' }, { status: 400 })
      }

      // Spec 007, review round 3 (CB-R3-01): the delete of a mark sets the
      // damage_mark_id of the photos that point at it to NULL. That
      // referential action runs as the owner of the table, so it crosses the
      // row level security of the table and clears the link of a photo of
      // ANOTHER company. The guard locks the work order, the inspection and
      // the mark of the caller, and the delete is refused while a photo of
      // another company points at the mark.
      if (await hasForeignDamageMarkPhotos(db, workOrderId, inspectionId, markId)) {
        return NextResponse.json(
          { error: 'This damage mark cannot be deleted because a photo of another company points at it.' },
          { status: 409 },
        )
      }

      // Verify mark belongs to this inspection and delete (cascades to photos)
      const deleted = await db
        .delete(inspectionDamageMarks)
        .where(and(
          eq(inspectionDamageMarks.tenantId, session.user.tenantId),
          eq(inspectionDamageMarks.id, markId),
          eq(inspectionDamageMarks.inspectionId, inspectionId)
        ))
        .returning()

      if (deleted.length === 0) {
        return NextResponse.json({ error: 'Damage mark not found' }, { status: 404 })
      }

      // Broadcast work order update for damage mark deletion
      logAndBroadcast(session.user.tenantId, 'work-order', 'updated', workOrderId, {
        branchIds: [workOrder.branchId],
      })

      return NextResponse.json({ success: true })
    })
  } catch (error) {
    // Spec 007: an unavailable supplied reference is the one generic refusal.
    const referenceRefusal = referenceErrorResponse(request, error)
    if (referenceRefusal) return referenceRefusal

    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/work-orders/[id]/inspections/[inspectionId]/damage-marks', error)
    return NextResponse.json({ error: 'Failed to delete damage mark' }, { status: 500 })
  }
}
