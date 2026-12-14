import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { vehicleInspections, inspectionTemplates, inspectionResponses, workOrders, vehicles, vehicleTypes } from '@/lib/db/schema'
import { eq, and, or, isNull } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { requirePermission } from '@/lib/auth/roles'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { createInspectionSchema } from '@/lib/validation/schemas/work-orders'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { assertRowFoundInScope, scopeOf, visibleRow } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import {
  assertReferencesAvailable,
  referenceErrorResponse,
  type TenantReference,
} from '@/lib/validation/tenant-references'
import { attachmentsPrivateEnabled } from '@/lib/files/attachment-privacy'
import {
  equivalentVehicleTypeIdsFor,
  resolveDefaultInspectionTemplate,
} from '@/lib/vehicles/inspection-template-resolution'
import {
  serializeInspectionAnswer,
  serializeInspectionList,
} from '@/lib/files/attachment-serialize'

// GET inspections for a work order
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: workOrderId } = paramsParsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Verify work order exists (RLS scopes to tenant)
      const workOrder = await db.query.workOrders.findFirst({
        where: and(eq(workOrders.id, workOrderId), eq(workOrders.tenantId, session.user.tenantId)),
      })

      // Station 1.9, K9: the inspections of a work order of another branch are
      // answered like the inspections of a work order that does not exist.
      if (!visibleRow(scopeOf(session), workOrder)) {
        return NextResponse.json({ error: 'Work order not found' }, { status: 404 })
      }

      const inspections = await db.query.vehicleInspections.findMany({
        where: and(eq(vehicleInspections.workOrderId, workOrderId), eq(vehicleInspections.tenantId, session.user.tenantId)),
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
          responses: true,
          damageMarks: true,
          photos: true,
        },
        orderBy: (insp, { desc }) => [desc(insp.createdAt)],
      })

      // Station 1.9c.iv, R-A7: every answer of an inspection goes through
      // the one serializer, so the URL of the object of a photo never leaves
      // the server.
      return NextResponse.json(
        serializeInspectionList(inspections, attachmentsPrivateEnabled(session.user.tenantSlug))
      )
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/work-orders/[id]/inspections', error)
    return NextResponse.json({ error: 'Failed to fetch inspections' }, { status: 500 })
  }
}

// POST create new inspection
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageWorkOrders')
    if (permError) return permError

    const quotaError = await requireQuota(session.user.tenantId, 'standard')
    if (quotaError) return quotaError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: workOrderId } = paramsParsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Spec 007, R1-08 and verify pass R4V-04: the work order is read once,
      // locked FOR SHARE, so the vehicle, the branch and the odometer of the
      // new inspection all come from the row after any concurrent change.
      const [workOrder] = await db.select().from(workOrders)
        .where(and(eq(workOrders.id, workOrderId), eq(workOrders.tenantId, session.user.tenantId)))
        .for('share')

      if (!workOrder) {
        return NextResponse.json({ error: 'Work order not found' }, { status: 404 })
      }

      // Station 1.9, K9: the inspection is a child of the work order, so the
      // branch of that work order has to be inside the scope of the person
      // before the inspection is written.
      assertRowFoundInScope(scopeOf(session), workOrder)

      const parsed = await validateBody(request, createInspectionSchema)
      if (!parsed.success) return parsed.response
      const { inspectionType, templateId, fuelLevel, odometerReading, notes } = parsed.data

      if (!workOrder.vehicleId) {
        return NextResponse.json({ error: 'Work order has no vehicle assigned' }, { status: 400 })
      }

      // Get the template (either specified or default for vehicle type)
      let selectedTemplateId = templateId
      // Spec 007, review round 1 (R1-08): the vehicle is locked before its
      // type is read. A concurrent change of the type of the vehicle cannot
      // slip between the read of the type and the write of the inspection,
      // so the checklist that is copied is the checklist of the type the
      // vehicle has.
      const [lockedVehicle] = workOrder.vehicleId
        ? await db
            .select({ id: vehicles.id, vehicleTypeId: vehicles.vehicleTypeId })
            .from(vehicles)
            .where(and(
              eq(vehicles.id, workOrder.vehicleId),
              eq(vehicles.tenantId, session.user.tenantId),
            ))
            .for('share')
            .limit(1)
        : []
      // The type of the vehicle is read with the scope of the company: the
      // row of the system defaults (tenantId null) and the row of the company
      // are both types this company may use.
      const vehicleType = lockedVehicle?.vehicleTypeId
        ? ((await db.query.vehicleTypes.findFirst({
            where: and(
              eq(vehicleTypes.id, lockedVehicle.vehicleTypeId),
              or(
                isNull(vehicleTypes.tenantId),
                eq(vehicleTypes.tenantId, session.user.tenantId)
              )
            ),
          })) ?? null)
        : null

      // The parents of the type of the vehicle: the rows of the system
      // defaults that carry the same name. A template of a parent applies to
      // the vehicle, so it may be picked by hand as well.
      const equivalentTypeIds = await equivalentVehicleTypeIdsFor(
        db,
        vehicleType,
        session.user.tenantId,
      )

      // The default template of the vehicle. A vehicle of the copy of a
      // company takes the template of the parent of its type, and a vehicle
      // that carries no type at all takes the template that names no type: the
      // checklist of the vehicle is never empty because of a duplicate type.
      const defaultTemplate = await resolveDefaultInspectionTemplate(db, {
        vehicleType,
        equivalentVehicleTypeIds: equivalentTypeIds,
        inspectionType: (inspectionType || 'check_in') as 'check_in' | 'check_out',
        tenantId: session.user.tenantId,
      })

      if (!selectedTemplateId && defaultTemplate) {
        selectedTemplateId = defaultTemplate.id
      }

      // Spec 007, T045: the template and the checklist it copies are resolved
      // before anything is written, so the whole expansion is validated first.
      let selectedTemplate: { categories: unknown } | null = null
      if (selectedTemplateId) {
        selectedTemplate =
          (await db.query.inspectionTemplates.findFirst({
          where: and(eq(inspectionTemplates.id, selectedTemplateId), or(isNull(inspectionTemplates.tenantId), eq(inspectionTemplates.tenantId, session.user.tenantId))),
          with: {
            categories: {
              with: {
                items: true,
              },
            },
          },
        })) ?? null
      }

      const templateCategories: Array<{ items: Array<{ id: string }> }> =
        selectedTemplate && Array.isArray(selectedTemplate.categories)
          ? (selectedTemplate.categories as Array<{ items: Array<{ id: string }> }>)
          : []
      const templateItems = templateCategories.flatMap((category) =>
        Array.isArray(category.items) ? category.items : [],
      )

      const supplied: TenantReference[] = [{ kind: 'vehicle', id: workOrder.vehicleId }]
      if (vehicleType?.id) supplied.push({ kind: 'vehicleType', id: vehicleType.id })
      if (selectedTemplateId) {
        supplied.push({ kind: 'inspectionTemplate', id: selectedTemplateId })
        // Review round 1, R1-08: a template has to apply to the vehicle of
        // the inspection. A template that names no vehicle type applies to
        // every vehicle; a template of another vehicle type does not.
        supplied.push({
          kind: 'inspectionTemplateForVehicle',
          id: selectedTemplateId,
          vehicleTypeId: vehicleType?.id ?? null,
          // The copy of the company and the row of the system defaults are
          // one type, so a template of the parent applies to the vehicle.
          vehicleTypeIds: equivalentTypeIds,
        })
        for (const item of templateItems) {
          supplied.push({ kind: 'checklistItem', id: item.id, templateId: selectedTemplateId })
        }
      }
      await assertReferencesAvailable(db, session, supplied)

      // Check if inspection of this type already exists
      const existingInspection = await db.query.vehicleInspections.findFirst({
        where: and(
          eq(vehicleInspections.tenantId, session.user.tenantId),
          eq(vehicleInspections.workOrderId, workOrderId),
          eq(vehicleInspections.inspectionType, inspectionType || 'check_in')
        ),
      })

      if (existingInspection) {
        return NextResponse.json(
          { error: `A ${inspectionType || 'check_in'} inspection already exists for this work order` },
          { status: 400 }
        )
      }

      // Create the inspection
      const [newInspection] = await db.insert(vehicleInspections).values({
        tenantId: session.user.tenantId,
        workOrderId,
        vehicleId: workOrder.vehicleId,
        templateId: selectedTemplateId || null,
        inspectionType: inspectionType || 'check_in',
        status: 'draft',
        fuelLevel: fuelLevel ?? null,
        odometerReading: odometerReading ?? workOrder.odometerIn ?? null,
        inspectedBy: session.user.id,
        startedAt: new Date(),
        notes: notes || null,
      }).returning()

      // Pre-populate responses with null values (batch insert) from the
      // checklist that was validated above.
      if (templateItems.length > 0) {
        await db.insert(inspectionResponses).values(
          templateItems.map((item) => ({
            tenantId: session.user.tenantId,
            inspectionId: newInspection.id,
            checklistItemId: item.id,
            response: null,
            value: null,
            notes: null,
          })),
        )
      }

      // Fetch and return the complete inspection
      const createdInspection = await db.query.vehicleInspections.findFirst({
        where: and(
          eq(vehicleInspections.id, newInspection.id),
          eq(vehicleInspections.workOrderId, workOrderId),
          eq(vehicleInspections.tenantId, session.user.tenantId),
        ),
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
        serializeInspectionAnswer(createdInspection, attachmentsPrivateEnabled(session.user.tenantSlug))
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

    logError('api/work-orders/[id]/inspections', error)
    return NextResponse.json({ error: 'Failed to create inspection' }, { status: 500 })
  }
}
