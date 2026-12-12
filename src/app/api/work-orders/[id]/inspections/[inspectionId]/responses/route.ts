import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant, withTenantTransaction } from '@/lib/db'
import { vehicleInspections, inspectionResponses, workOrders } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { requirePermission } from '@/lib/auth/roles'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { upsertInspectionResponseSchema } from '@/lib/validation/schemas/work-orders'
import { z } from 'zod'
import { assertRowFoundInScope, scopeOf, visibleRow } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import {
  assertReferencesAvailable,
  referenceErrorResponse,
  type TenantReference,
} from '@/lib/validation/tenant-references'
import { attachmentsPrivateEnabled } from '@/lib/files/attachment-privacy'
import { serializeInspectionList } from '@/lib/files/attachment-serialize'

// GET responses for an inspection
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

      // Station 1.9, K9: the responses of a work order of another branch are
      // answered like the responses of a work order that does not exist.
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

      const responses = await db.query.inspectionResponses.findMany({
        where: and(eq(inspectionResponses.inspectionId, inspectionId), eq(inspectionResponses.tenantId, session.user.tenantId)),
        with: {
          checklistItem: true,
          photos: true,
        },
      })

      // Station 1.9c.iv, R-A7: the photos of a response are attachments of
      // a branch document, so they go through the one serializer of the
      // inspection answers.
      return NextResponse.json(
        serializeInspectionList(responses, attachmentsPrivateEnabled(session.user.tenantSlug))
      )
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/work-orders/[id]/inspections/[inspectionId]/responses', error)
    return NextResponse.json({ error: 'Failed to fetch responses' }, { status: 500 })
  }
}

// POST/PUT update responses (upsert)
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

    const quotaError = await requireQuota(session.user.tenantId, 'standard')
    if (quotaError) return quotaError

    const paramsParsed = validateParams(await params, z.object({ id: z.string().uuid(), inspectionId: z.string().uuid() }))
    if (!paramsParsed.success) return paramsParsed.response
    const { id: workOrderId, inspectionId } = paramsParsed.data

    // Execute with RLS tenant context + transaction for atomicity of bulk updates
    return await withTenantTransaction(session, async (db) => {
      // Verify access and that inspection is not completed (RLS scopes to tenant)
      const workOrder = await db.query.workOrders.findFirst({
        where: and(eq(workOrders.id, workOrderId), eq(workOrders.tenantId, session.user.tenantId)),
      })

      if (!workOrder) {
        return NextResponse.json({ error: 'Work order not found' }, { status: 404 })
      }

      // Station 1.9, K9: the response is a child of the work order, so the
      // branch of that work order has to be inside the scope of the person
      // before the response is written.
      assertRowFoundInScope(scopeOf(session), workOrder)

      const parsed = await validateBody(request, upsertInspectionResponseSchema)
      if (!parsed.success) return parsed.response
      const body = parsed.data

      // Spec 007, T047: the path inspection is a relationship under the primary
      // work order, so an unavailable one is the generic refusal and not a 404.
      // The responses of this inspection are written by this request, so the
      // inspection they hang on is locked for update at its first read.
      await assertReferencesAvailable(db, session, [
        { kind: 'inspection', id: inspectionId, workOrderId, lock: 'update' },
      ])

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

      // Spec 007, T047: every checklist item of the request has to belong to the
      // template of this inspection, through its category. The complete batch is
      // validated before the first upsert. An inspection without a template has
      // no applicable template, so its items are unavailable.
      const applicableTemplateId = inspection.templateId ?? ''
      const supplied: TenantReference[] = []
      if ('checklistItemId' in body && !('responses' in body)) {
        supplied.push({ kind: 'checklistItem', id: body.checklistItemId, templateId: applicableTemplateId })
      } else if ('responses' in body && Array.isArray(body.responses)) {
        for (const item of body.responses) {
          supplied.push({ kind: 'checklistItem', id: item.checklistItemId, templateId: applicableTemplateId })
        }
      }
      await assertReferencesAvailable(db, session, supplied)

      // Handle single response update
      if ('checklistItemId' in body && !('responses' in body)) {
        const { checklistItemId, response, value, notes } = body

        // Check if response already exists
        const existingResponse = await db.query.inspectionResponses.findFirst({
          where: and(
            eq(inspectionResponses.tenantId, session.user.tenantId),
            eq(inspectionResponses.inspectionId, inspectionId),
            eq(inspectionResponses.checklistItemId, checklistItemId)
          ),
        })

        if (existingResponse) {
          // Update existing
          const [updated] = await db
            .update(inspectionResponses)
            .set({
              response: response ?? existingResponse.response,
              value: value !== undefined ? value : existingResponse.value,
              notes: notes !== undefined ? notes : existingResponse.notes,
            })
            .where(and(eq(inspectionResponses.id, existingResponse.id), eq(inspectionResponses.tenantId, session.user.tenantId)))
            .returning()

          // Broadcast work order update for inspection response change
          logAndBroadcast(session.user.tenantId, 'work-order', 'updated', workOrderId, {
        branchIds: [workOrder.branchId],
      })

          return NextResponse.json(updated)
        } else {
          // Create new
          const [created] = await db.insert(inspectionResponses).values({
            tenantId: session.user.tenantId,
            inspectionId,
            checklistItemId,
            response: response || null,
            value: value || null,
            notes: notes || null,
          }).returning()

          // Broadcast work order update for inspection response change
          logAndBroadcast(session.user.tenantId, 'work-order', 'updated', workOrderId, {
        branchIds: [workOrder.branchId],
      })

          return NextResponse.json(created)
        }
      }

      // Handle bulk update
      if ('responses' in body && Array.isArray(body.responses)) {
        for (const resp of body.responses) {
          const existingResponse = await db.query.inspectionResponses.findFirst({
            where: and(
              eq(inspectionResponses.tenantId, session.user.tenantId),
              eq(inspectionResponses.inspectionId, inspectionId),
              eq(inspectionResponses.checklistItemId, resp.checklistItemId)
            ),
          })

          if (existingResponse) {
            await db
              .update(inspectionResponses)
              .set({
                response: resp.response ?? existingResponse.response,
                value: resp.value !== undefined ? resp.value : existingResponse.value,
                notes: resp.notes !== undefined ? resp.notes : existingResponse.notes,
              })
              .where(and(eq(inspectionResponses.id, existingResponse.id), eq(inspectionResponses.tenantId, session.user.tenantId)))
          } else {
            await db.insert(inspectionResponses).values({
              tenantId: session.user.tenantId,
              inspectionId,
              checklistItemId: resp.checklistItemId,
              response: resp.response || null,
              value: resp.value || null,
              notes: resp.notes || null,
            })
          }
        }

        // Broadcast work order update for bulk inspection response change
        logAndBroadcast(session.user.tenantId, 'work-order', 'updated', workOrderId, {
        branchIds: [workOrder.branchId],
      })

        return NextResponse.json({ success: true })
      }

      // This should not be reachable since Zod validates the union type
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
    })
  } catch (error) {
    // Spec 007: an unavailable supplied reference is the one generic refusal.
    const referenceRefusal = referenceErrorResponse(request, error)
    if (referenceRefusal) return referenceRefusal

    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/work-orders/[id]/inspections/[inspectionId]/responses', error)
    return NextResponse.json({ error: 'Failed to update responses' }, { status: 500 })
  }
}
