import { NextRequest, NextResponse } from 'next/server'
import { resolveUserId } from '@/lib/auth/resolve-user'
import { openServiceCenterSession } from '@/lib/appointments/guard'
import { withTenant, withTenantTransaction } from '@/lib/db'
import { appointments, workOrders, workOrderServices, customers, vehicles, serviceTypes, warehouses, tenants } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { nextCounterNumber } from '@/lib/db/document-number'
import { DEFAULT_TIMEZONE } from '@/lib/money/currencies'
import { generateActivityDescription } from '@/lib/utils/activity-log'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { triggerNotification } from '@/lib/notifications/auto-trigger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateAppointmentSchema } from '@/lib/validation/schemas/work-orders'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { branchOfWarehouse, branchOfDefault, assertStampsAgree } from '@/lib/branches/writers'
import { workOrderInsert } from '@/lib/branches/inserts'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { assertRowFoundInScope, requireBranchAccess, scopeOf, visibleRow } from '@/lib/branches/scope'
import {
  assertReferencesAvailable,
  referenceErrorResponse,
  type TenantReference,
} from '@/lib/validation/tenant-references'

// A-C6: Helper to validate date/time is not in the past
// 8L: Uses configurable tenant timezone instead of hardcoded offset
function isDateTimeInPast(dateStr: string, timeStr: string, timezone: string): boolean {
  const [year, month, day] = dateStr.split('-').map(Number)
  const [hours, minutes] = timeStr.split(':').map(Number)

  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false,
  })

  const nowParts = formatter.formatToParts(new Date())
  const nowInTz = new Date(
    parseInt(nowParts.find(p => p.type === 'year')!.value),
    parseInt(nowParts.find(p => p.type === 'month')!.value) - 1,
    parseInt(nowParts.find(p => p.type === 'day')!.value),
    parseInt(nowParts.find(p => p.type === 'hour')!.value),
    parseInt(nowParts.find(p => p.type === 'minute')!.value),
    parseInt(nowParts.find(p => p.type === 'second')!.value),
  )

  const appointmentInTz = new Date(year, month - 1, day, hours, minutes)
  const graceMs = 30 * 60 * 1000

  return appointmentInTz.getTime() < (nowInTz.getTime() - graceMs)
}

// A8: Valid MANUAL status transitions (arrived is automatic via work order)
const validManualStatusTransitions: Record<string, string[]> = {
  scheduled: ['confirmed', 'cancelled', 'no_show'],
  confirmed: ['cancelled', 'no_show'],
  arrived: [], // Status changes after arrived must go through work order completion
  completed: [], // Terminal state
  cancelled: [], // Terminal state
  no_show: [], // Terminal state
}

// GET single appointment
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
  // The module of the service center belongs to the auto service and to the
  // dealership: a company of another business type gets 404, so the route does
  // not disclose that it exists.
  // The guard reads the session ONCE and hands that session to the
  // transaction below: a second read of the session is a second answer of
  // the server, and the business type of the company may have changed
  // between the two answers (no TOCTOU).
  const guard = await openServiceCenterSession()
  if (guard.refusal) return guard.refusal
  const session = guard.session!

  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

  const result = await withTenant(session, async (db) => {
    const appointment = await db.query.appointments.findFirst({
      where: and(eq(appointments.id, id), eq(appointments.tenantId, session.user.tenantId)),
      with: {
        customer: true,
        vehicle: true,
        serviceType: true,
        workOrder: true,
      },
    })

    // Station 1.9, K9: an appointment of another branch is answered like an
    // appointment that does not exist.
    const visible = visibleRow(scopeOf(session), appointment)
    if (!visible) {
      return { error: NextResponse.json({ error: 'Appointment not found' }, { status: 404 }) }
    }

    return { data: visible }
  })

  if ('error' in result) {
    return result.error
  }
  return NextResponse.json(result.data)
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    throw error
  }
}

// PUT update appointment
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
  // The module of the service center belongs to the auto service and to the
  // dealership: a company of another business type gets 404, so the route does
  // not disclose that it exists.
  // The guard reads the session ONCE and hands that session to the
  // transaction below: a second read of the session is a second answer of
  // the server, and the business type of the company may have changed
  // between the two answers (no TOCTOU).
  const guard = await openServiceCenterSession()
  if (guard.refusal) return guard.refusal
  const session = guard.session!

  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

  const result = await withTenantTransaction(session, async (db) => {
    const userId = await resolveUserId(session)

    // Spec 007, review round 5, finding CB-R5-01: the work order is locked
    // BEFORE the appointment.
    //
    // The invoice of a work order locks the work order first and the
    // appointments of that work order afterwards. This update locked the
    // appointment first and the linked work order afterwards, so two requests
    // that shared the pair took the two rows in the opposite order and
    // PostgreSQL answered one of them with 40P01.
    //
    // The link of the appointment is therefore read WITHOUT a lock, the work
    // order it names is locked next, and the appointment is locked after it.
    // The link is verified again under that lock.
    const [appointmentPreview] = await db
      .select({
        id: appointments.id,
        workOrderId: appointments.workOrderId,
        branchId: appointments.branchId,
      })
      .from(appointments)
      .where(and(
        eq(appointments.id, id),
        eq(appointments.tenantId, session.user.tenantId),
      ))

    // Station 1.9b, B27: fail when RLS hides the appointment.
    assertRowFoundInScope(scopeOf(session), appointmentPreview)

    const parsed = await validateBody(request, updateAppointmentSchema)
    if (!parsed.success) return { error: parsed.response }
    const body = parsed.data

    const { customerId, vehicleId, serviceTypeId, scheduledDate, scheduledTime, durationMinutes, status, notes, createWorkOrder, warehouseId, workOrderId, cancellationReason, expectedUpdatedAt } = body

    // The work orders of this request are locked before the appointment.
    //
    // The linked work order is only read (its status decides whether the
    // details of the appointment may still be edited), so a share lock is
    // enough for it.
    const workOrderReferences: TenantReference[] = []
    if (appointmentPreview.workOrderId) {
      workOrderReferences.push({ kind: 'workOrder', id: appointmentPreview.workOrderId })
    }
    if (workOrderId) {
      // The work order the request supplies is written by this update (its
      // complaint is copied onto it), so it is locked for update. It is
      // written only when the appointment has no link yet and the request is
      // not a conversion: an appointment that has a link is refused before
      // anything is written, and a conversion creates a work order of its own.
      const writtenByThisUpdate = !appointmentPreview.workOrderId && !createWorkOrder
      workOrderReferences.push({
        kind: 'workOrder',
        id: workOrderId,
        lock: writtenByThisUpdate ? 'update' : 'share',
      })
    }
    await assertReferencesAvailable(db, session, workOrderReferences)

    // Lock appointment row
    const [currentAppointment] = await db
      .select()
      .from(appointments)
      .where(and(
        eq(appointments.id, id),
        eq(appointments.tenantId, session.user.tenantId),
      ))
      .for('update')

    // Station 1.9b, B27: fail when RLS hides the appointment.
    assertRowFoundInScope(scopeOf(session), currentAppointment)

    // The link is verified under the lock of the appointment: an appointment
    // whose link changed while this request waited for its work order names a
    // work order this request did not lock, so the update is refused with the
    // answer of the concurrent modification instead of writing against a
    // link that is stale.
    if ((currentAppointment.workOrderId ?? null) !== (appointmentPreview.workOrderId ?? null)) {
      return { error: NextResponse.json({
        error: 'Appointment was modified by another user. Please refresh and try again.',
        code: 'CONFLICT'
      }, { status: 409 }) }
    }

    if (createWorkOrder) {
      const lockedAppointment = currentAppointment
      const tx = db
      if (lockedAppointment.workOrderId) {
        return { error: NextResponse.json({ error: 'Work order already exists for this appointment' }, { status: 400 }) }
      }

      // Spec 007 (WSR-012): the relationships this conversion consumes — the
      // customer, the vehicle and the service type stored on the locked
      // appointment, and a stock location the request supplies — are checked
      // against the authenticated tenant and the effective scope before any
      // business read and before the first write. A refusal throws through
      // the transaction boundary, so the appointment keeps its source state.
      const consumed: TenantReference[] = []
      if (lockedAppointment.customerId) consumed.push({ kind: 'customer', id: lockedAppointment.customerId })
      if (lockedAppointment.vehicleId) consumed.push({ kind: 'vehicle', id: lockedAppointment.vehicleId })
      if (lockedAppointment.serviceTypeId) consumed.push({ kind: 'serviceType', id: lockedAppointment.serviceTypeId })
      if (warehouseId) consumed.push({ kind: 'warehouse', id: warehouseId })
      // The request may also carry the relationships of the appointment itself.
      // The conversion copies the stored ones, but a supplied relationship is
      // still a relationship of this request, so it is checked like every other
      // one instead of being ignored.
      if (customerId) consumed.push({ kind: 'customer', id: customerId })
      if (vehicleId) consumed.push({ kind: 'vehicle', id: vehicleId })
      if (serviceTypeId) consumed.push({ kind: 'serviceType', id: serviceTypeId })
      if (workOrderId) consumed.push({ kind: 'workOrder', id: workOrderId })
      await assertReferencesAvailable(tx, session, consumed)

      // Station 1.8 (K5): the work order of this appointment belongs to the
      // branch of the appointment itself, and the stock location it uses has
      // to sit on that branch too. The appointment keeps the site it was
      // stamped with.
      let appointmentBranchId: string | null = lockedAppointment.branchId
      // AEW-1: the stock location of the new work order.
      let effectiveWarehouseId: string | null = warehouseId ?? null
      try {
        if (!appointmentBranchId) {
          appointmentBranchId = await branchOfDefault(tx, session.user.tenantId)
        }

        // AEW-1: Validate warehouse - use provided or fall back to an active
        // stock location of the branch of this appointment.
        if (!effectiveWarehouseId) {
          // Issue #22: Fall back to the first active warehouse of the branch
          // of this appointment, not of the whole company.
          const defaultWarehouse = await tx.query.warehouses.findFirst({
            where: and(
              eq(warehouses.tenantId, session.user.tenantId),
              eq(warehouses.isActive, true),
              appointmentBranchId ? eq(warehouses.branchId, appointmentBranchId) : undefined
            ),
            orderBy: (warehouses, { asc }) => [asc(warehouses.createdAt)],
          })
          if (!defaultWarehouse) {
            return { error: NextResponse.json({ error: 'No active warehouses found. Please create a warehouse first.' }, { status: 400 }) }
          }
          effectiveWarehouseId = defaultWarehouse.id
        } else {
          const warehouse = await tx.query.warehouses.findFirst({
            where: and(eq(warehouses.id, effectiveWarehouseId), eq(warehouses.isActive, true), eq(warehouses.tenantId, session.user.tenantId)),
          })
          if (!warehouse) {
            return { error: NextResponse.json({ error: 'Invalid or inactive warehouse' }, { status: 400 }) }
          }

          // The stock location of the new work order has to sit on the
          // branch of this appointment.
          const warehouseBranchId = await branchOfWarehouse(
            tx,
            session.user.tenantId,
            effectiveWarehouseId
          )
          assertStampsAgree(
            appointmentBranchId,
            warehouseBranchId,
            'The stock location of this work order belongs to another branch than the appointment it comes from.'
          )
        }
      } catch (error) {
        const conflict = hierarchyErrorResponse(error)
        if (conflict) return { error: conflict }
        throw error
      }

      // AEW-2: Validate customer exists if specified
      if (lockedAppointment.customerId) {
        const customer = await tx.query.customers.findFirst({
          where: and(eq(customers.id, lockedAppointment.customerId), eq(customers.tenantId, session.user.tenantId)),
        })
        if (!customer) {
          return { error: NextResponse.json({ error: 'Customer no longer exists' }, { status: 400 }) }
        }
      }

      // AEW-2: Validate vehicle exists if specified
      if (lockedAppointment.vehicleId) {
        const vehicle = await tx.query.vehicles.findFirst({
          where: and(eq(vehicles.id, lockedAppointment.vehicleId), eq(vehicles.tenantId, session.user.tenantId)),
        })
        if (!vehicle) {
          return { error: NextResponse.json({ error: 'Vehicle no longer exists' }, { status: 400 }) }
        }
      }

      const validStatusesForWorkOrder = ['scheduled', 'confirmed', 'arrived']
      if (!validStatusesForWorkOrder.includes(lockedAppointment.status)) {
        return { error: NextResponse.json({
          error: `Cannot create work order for appointment with status '${lockedAppointment.status}'. Only scheduled, confirmed, or arrived appointments can be converted.`
        }, { status: 400 }) }
      }

      // Get service details if applicable
      let serviceToAdd = null
      if (lockedAppointment.serviceTypeId) {
        serviceToAdd = await tx.query.serviceTypes.findFirst({
          where: and(eq(serviceTypes.id, lockedAppointment.serviceTypeId), eq(serviceTypes.tenantId, session.user.tenantId)),
        })
      }

      const defaultHours = serviceToAdd?.defaultHours ? parseFloat(serviceToAdd.defaultHours) : 1
      const defaultRate = serviceToAdd?.defaultRate ? parseFloat(serviceToAdd.defaultRate) : 0
      const initialAmount = defaultHours * defaultRate

      const orderNo = await nextCounterNumber(tx, session.user.tenantId, 'WO')

      // Station 1.9, K6: the work order lands in the branch of the
      // appointment, so that branch has to be inside the scope of the person.
      requireBranchAccess(scopeOf(session), appointmentBranchId)

      // Spec 007: the stock location this conversion resolves is a
      // relationship it consumes. A supplied one is checked above; a derived
      // one is checked here, after the branch of the conversion is known to
      // be inside the scope of the person, so the branch refusal keeps its
      // own answer.
      if (!warehouseId && effectiveWarehouseId) {
        await assertReferencesAvailable(tx, session, [{ kind: 'warehouse', id: effectiveWarehouseId }])
      }

      // Create work order (AEW-1: now includes warehouseId)
      const [newWorkOrder] = await tx.insert(workOrders).values(workOrderInsert({
        tenantId: session.user.tenantId,
        orderNo,
        customerId: lockedAppointment.customerId,
        vehicleId: lockedAppointment.vehicleId,
        warehouseId: effectiveWarehouseId, // AEW-1: Required for inventory tracking
        // Station 1.8: the work order belongs to the branch of the
        // appointment it was converted from.
        branchId: appointmentBranchId,
        status: 'draft',
        priority: 'normal',
        createdBy: userId,
        customerComplaint: lockedAppointment.notes || null,
        subtotal: String(initialAmount),
        taxAmount: '0',
        total: String(initialAmount),
      })).returning()

      if (serviceToAdd && defaultRate > 0) {
        await tx.insert(workOrderServices).values({
          tenantId: session.user.tenantId,
          workOrderId: newWorkOrder.id,
          serviceTypeId: lockedAppointment.serviceTypeId,
          description: serviceToAdd.name,
          hours: String(defaultHours),
          rate: String(defaultRate),
          amount: String(initialAmount),
        })
      }

      const newStatus = ['scheduled', 'confirmed'].includes(lockedAppointment.status) ? 'arrived' : lockedAppointment.status
      await tx.update(appointments)
        .set({ workOrderId: newWorkOrder.id, status: newStatus, updatedAt: new Date() })
        .where(and(eq(appointments.id, id), eq(appointments.tenantId, session.user.tenantId)))

      logAndBroadcast(session.user.tenantId, 'appointment', 'updated', id, { branchIds: [appointmentBranchId] })
      logAndBroadcast(session.user.tenantId, 'work-order', 'created', newWorkOrder.id, { branchIds: [newWorkOrder.branchId] })

      return {
        data: {
          appointment: { ...lockedAppointment, workOrderId: newWorkOrder.id, status: newStatus },
          workOrder: newWorkOrder
        }
      }
    }

    // 8L: Fetch tenant timezone for past-date validation
    const tenant = await db.query.tenants.findFirst({
      where: eq(tenants.id, session.user.tenantId),
      columns: { timezone: true },
    })
    const timezone = tenant?.timezone || DEFAULT_TIMEZONE

    // Optimistic locking
    if (expectedUpdatedAt) {
      const clientUpdatedAt = new Date(expectedUpdatedAt).getTime()
      const serverUpdatedAt = currentAppointment.updatedAt ? new Date(currentAppointment.updatedAt).getTime() : 0
      if (serverUpdatedAt > clientUpdatedAt) {
        return { error: NextResponse.json({
          error: 'Appointment was modified by another user. Please refresh and try again.',
          code: 'CONFLICT'
        }, { status: 409 }) }
      }
    }

    // Spec 007 (WSR-012): every relationship this update supplies is checked
    // against the authenticated tenant and the effective scope before any
    // business comparison and before the first write. A refusal throws
    // through the transaction boundary, so the appointment keeps its stored
    // relationships.
    //
    // The work orders of this request are not part of this list: they are
    // locked and checked before the appointment, and a second lock of them
    // here would only upgrade a lock this transaction already holds.
    const supplied: TenantReference[] = []
    if (customerId) supplied.push({ kind: 'customer', id: customerId })
    if (vehicleId) supplied.push({ kind: 'vehicle', id: vehicleId })
    if (serviceTypeId) supplied.push({ kind: 'serviceType', id: serviceTypeId })
    // The schema of this update accepts a stock location. The ordinary update
    // does not write it, but the request still supplies it, so it is checked
    // like every other supplied relationship instead of being ignored.
    if (warehouseId) supplied.push({ kind: 'warehouse', id: warehouseId })
    // Spec 007, review round 1 (R1-12): the customer the notification of the
    // confirmation carries is the customer this update stores, and it is
    // checked when the notification fires. A customer the operation does not
    // use is not checked, so an unrelated edit of an appointment with an old
    // customer is not refused by it.
    const confirmationNotifies = status === 'confirmed' && status !== currentAppointment.status
    const notificationCustomerId =
      customerId !== undefined ? customerId || null : currentAppointment.customerId
    if (confirmationNotifies && notificationCustomerId) {
      supplied.push({ kind: 'customer', id: notificationCustomerId })
    }
    await assertReferencesAvailable(db, session, supplied)

    // Check if linked work order prevents editing
    if (currentAppointment.workOrderId) {
      const linkedWorkOrder = await db.query.workOrders.findFirst({
        where: and(eq(workOrders.id, currentAppointment.workOrderId), eq(workOrders.tenantId, session.user.tenantId)),
      })

      if (linkedWorkOrder && linkedWorkOrder.status !== 'cancelled') {
        const hasEditableFieldChanges =
          (customerId !== undefined && customerId !== currentAppointment.customerId) ||
          (vehicleId !== undefined && vehicleId !== currentAppointment.vehicleId) ||
          (serviceTypeId !== undefined && serviceTypeId !== currentAppointment.serviceTypeId) ||
          (scheduledDate !== undefined && scheduledDate !== currentAppointment.scheduledDate) ||
          (scheduledTime !== undefined && scheduledTime !== currentAppointment.scheduledTime) ||
          (durationMinutes !== undefined && durationMinutes !== currentAppointment.durationMinutes)

        if (hasEditableFieldChanges) {
          return { error: NextResponse.json({
            error: 'Cannot edit appointment details while linked to an active work order. Cancel the work order first to make changes.',
            code: 'CONVERTED_APPOINTMENT'
          }, { status: 400 }) }
        }
      }
    }

    // Validate status transitions
    const validStatuses = ['scheduled', 'confirmed', 'arrived', 'completed', 'cancelled', 'no_show']
    if (status && !validStatuses.includes(status)) {
      return { error: NextResponse.json({ error: 'Invalid status' }, { status: 400 }) }
    }

    if (status && status !== currentAppointment.status) {
      const allowedTransitions = validManualStatusTransitions[currentAppointment.status] || []
      if (!allowedTransitions.includes(status)) {
        if (status === 'arrived') {
          return { error: NextResponse.json({
            error: 'Appointment status changes to "Arrived" automatically when a work order is created. Use the "Create Work Order" button instead.'
          }, { status: 400 }) }
        }
        if (status === 'completed' && currentAppointment.status === 'arrived') {
          return { error: NextResponse.json({
            error: 'Appointment status changes to "Completed" when the linked work order is completed.'
          }, { status: 400 }) }
        }
        return { error: NextResponse.json({
          error: `Cannot change status from '${currentAppointment.status}' to '${status}'. Allowed: ${allowedTransitions.join(', ') || 'none (terminal state)'}`
        }, { status: 400 }) }
      }
    }

    // Validate date/time not in past
    if (scheduledDate && scheduledTime && isDateTimeInPast(scheduledDate, scheduledTime, timezone)) {
      return { error: NextResponse.json({ error: 'Cannot reschedule appointment to the past' }, { status: 400 }) }
    }
    if (scheduledDate && !scheduledTime && isDateTimeInPast(scheduledDate, currentAppointment.scheduledTime, timezone)) {
      return { error: NextResponse.json({ error: 'Cannot reschedule appointment to the past' }, { status: 400 }) }
    }
    if (!scheduledDate && scheduledTime && isDateTimeInPast(currentAppointment.scheduledDate, scheduledTime, timezone)) {
      return { error: NextResponse.json({ error: 'Cannot reschedule appointment to the past' }, { status: 400 }) }
    }

    // Validate foreign keys
    if (customerId) {
      const customer = await db.query.customers.findFirst({ where: and(eq(customers.id, customerId), eq(customers.tenantId, session.user.tenantId)) })
      if (!customer) return { error: NextResponse.json({ error: 'Invalid customer' }, { status: 400 }) }
    }
    if (vehicleId) {
      const vehicle = await db.query.vehicles.findFirst({ where: and(eq(vehicles.id, vehicleId), eq(vehicles.tenantId, session.user.tenantId)) })
      if (!vehicle) return { error: NextResponse.json({ error: 'Invalid vehicle' }, { status: 400 }) }
    }
    if (serviceTypeId) {
      const serviceType = await db.query.serviceTypes.findFirst({ where: and(eq(serviceTypes.id, serviceTypeId), eq(serviceTypes.tenantId, session.user.tenantId)) })
      if (!serviceType) return { error: NextResponse.json({ error: 'Invalid service type' }, { status: 400 }) }
    }

    // Handle linking to existing work order.
    //
    // Station 1.8 (K5): a work order id that is sent is ALWAYS validated
    // before it is written. The link is written only for an appointment that
    // has no work order yet and only in a status that allows the link; every
    // other case is refused instead of writing a link of another tenant or
    // of another branch.
    let autoStatus: string | undefined
    let linkedWorkOrderId: string | undefined
    if (workOrderId !== undefined && workOrderId !== null) {
      if (currentAppointment.workOrderId) {
        return { error: NextResponse.json({
          error: 'This appointment is already linked to a work order. The link cannot be changed.',
        }, { status: 409 }) }
      }
      if (!['scheduled', 'confirmed'].includes(currentAppointment.status)) {
        return { error: NextResponse.json({
          error: `Cannot link a work order to an appointment with status '${currentAppointment.status}'.`,
        }, { status: 409 }) }
      }

      const linkedWorkOrder = await db.query.workOrders.findFirst({
        where: and(
          eq(workOrders.id, workOrderId),
          eq(workOrders.tenantId, session.user.tenantId)
        ),
      })
      // Station 1.9b, B27: a linked work order hidden by RLS fails as missing.
      assertRowFoundInScope(scopeOf(session), linkedWorkOrder)

      // Station 1.8 (K5): the work order and the appointment have to belong
      // to the same branch. Two different branches are a conflict, not a
      // silent re-stamp of one of them.
      try {
        assertStampsAgree(
          currentAppointment.branchId,
          linkedWorkOrder.branchId,
          'This work order belongs to another branch than the appointment it is linked to.'
        )
      } catch (error) {
        const conflict = hierarchyErrorResponse(error)
        if (conflict) return { error: conflict }
        throw error
      }

      autoStatus = 'arrived'
      linkedWorkOrderId = workOrderId

      if (currentAppointment.notes) {
        let newComplaint = currentAppointment.notes
        if (linkedWorkOrder.customerComplaint) {
          newComplaint = `${linkedWorkOrder.customerComplaint}\n\n[From Appointment ${currentAppointment.scheduledDate}]\n${currentAppointment.notes}`
        }
        await db.update(workOrders)
          .set({ customerComplaint: newComplaint, updatedAt: new Date() })
          .where(and(
            eq(workOrders.id, workOrderId),
            eq(workOrders.tenantId, session.user.tenantId),
          ))
      }
    }

    const updateData: Record<string, unknown> = {
      customerId: customerId !== undefined ? (customerId || null) : undefined,
      vehicleId: vehicleId !== undefined ? (vehicleId || null) : undefined,
      serviceTypeId: serviceTypeId !== undefined ? (serviceTypeId || null) : undefined,
      scheduledDate: scheduledDate || undefined,
      scheduledTime: scheduledTime || undefined,
      durationMinutes: durationMinutes !== undefined ? durationMinutes : undefined,
      status: status || autoStatus || undefined,
      notes: notes !== undefined ? (notes || null) : undefined,
      // The link is written only through the validated path above; a
      // refused link never reaches the update.
      workOrderId: linkedWorkOrderId,
      updatedAt: new Date(),
    }

    if (status === 'cancelled') {
      updateData.cancellationReason = cancellationReason || null
      updateData.cancelledAt = new Date()
    }

    const [updated] = await db.update(appointments)
      .set(updateData)
      .where(and(
        eq(appointments.id, id),
        eq(appointments.tenantId, session.user.tenantId),
      ))
      .returning()

    if (!updated) {
      return { error: NextResponse.json({ error: 'Appointment not found' }, { status: 404 }) }
    }

    // Broadcast + log activity
    const appointmentLabel = `${updated.scheduledDate} at ${updated.scheduledTime}`
    let actionDescription = generateActivityDescription('update', 'appointment', appointmentLabel)
    if (status && status !== currentAppointment.status) {
      actionDescription = status === 'cancelled'
        ? `Cancelled appointment for ${appointmentLabel}`
        : `Changed appointment status to '${status}' for ${appointmentLabel}`
    } else {
      // Build field-level change descriptions when no status change
      const changes: string[] = []
      if (notes !== undefined && notes !== currentAppointment.notes) {
        changes.push('notes updated')
      }
      if (scheduledDate !== undefined && scheduledDate !== currentAppointment.scheduledDate) {
        changes.push(`date → ${scheduledDate}`)
      }
      if (scheduledTime !== undefined && scheduledTime !== currentAppointment.scheduledTime) {
        changes.push(`time → ${scheduledTime}`)
      }
      if (durationMinutes !== undefined && durationMinutes !== currentAppointment.durationMinutes) {
        changes.push(`duration → ${durationMinutes}min`)
      }
      if (changes.length > 0) {
        actionDescription = `${appointmentLabel}: ${changes.join('; ')}`
      }
    }

    logAndBroadcast(session.user.tenantId, 'appointment', 'updated', id, {
      branchIds: [updated.branchId],
      userId: userId || undefined,
      activityAction: status === 'cancelled' ? 'cancel' : 'update',
      entityName: appointmentLabel,
      description: actionDescription,
    })
    if (workOrderId && !currentAppointment.workOrderId && currentAppointment.notes) {
      logAndBroadcast(session.user.tenantId, 'work-order', 'updated', workOrderId, { branchIds: [currentAppointment.branchId] })
    }

    // Fire-and-forget notification triggers for status changes
    if (status === 'confirmed' && status !== currentAppointment.status) {
      triggerNotification(session.user.tenantId, 'appointment_confirmed', {
        tenantId: session.user.tenantId,
        customerId: updated.customerId,
        appointmentId: id,
      }).catch(() => {})
    }

    return { data: updated }
  })

  if ('error' in result) return result.error
  return NextResponse.json(result.data)
  } catch (error) {
    // Spec 007: an unavailable supplied reference is the generic 400 of the
    // reference contract, mapped before every other handler so it can never be
    // answered as a hierarchy conflict or as a server fault.
    const referenceRefusal = referenceErrorResponse(request, error)
    if (referenceRefusal) return referenceRefusal

    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    throw error
  }
}

// DELETE appointment
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
  // The module of the service center belongs to the auto service and to the
  // dealership: a company of another business type gets 404, so the route does
  // not disclose that it exists.
  // The guard reads the session ONCE and hands that session to the
  // transaction below: a second read of the session is a second answer of
  // the server, and the business type of the company may have changed
  // between the two answers (no TOCTOU).
  const guard = await openServiceCenterSession()
  if (guard.refusal) return guard.refusal
  const session = guard.session!

  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

  const result = await withTenantTransaction(session, async (tx) => {
    const userId = await resolveUserId(session)

    // Check if appointment exists (RLS filters by tenant)
    const existingAppointment = await tx.query.appointments.findFirst({
      where: and(eq(appointments.id, id), eq(appointments.tenantId, session.user.tenantId)),
    })

    // Station 1.9b, B27: fail when RLS hides the appointment before child reads/writes.
    assertRowFoundInScope(scopeOf(session), existingAppointment)

    if (existingAppointment.status === 'arrived') {
      return { error: NextResponse.json({
        error: 'Cannot delete an appointment after customer has arrived. Cancel the appointment instead.',
        code: 'ARRIVED_APPOINTMENT'
      }, { status: 400 }) }
    }

    if (existingAppointment.status === 'completed') {
      return { error: NextResponse.json({
        error: 'Cannot delete a completed appointment.',
        code: 'COMPLETED_APPOINTMENT'
      }, { status: 400 }) }
    }

    // Spec 007: the linked work order of this appointment is a relationship
    // this delete consumes; it is checked before it is read.
    const consumed: TenantReference[] = []
    if (existingAppointment.workOrderId) consumed.push({ kind: 'workOrder', id: existingAppointment.workOrderId })
    await assertReferencesAvailable(tx, session, consumed)

    if (existingAppointment.workOrderId) {
      const linkedWorkOrder = await tx.query.workOrders.findFirst({
        where: and(
          eq(workOrders.id, existingAppointment.workOrderId),
          eq(workOrders.tenantId, session.user.tenantId)
        ),
      })

      if (linkedWorkOrder && linkedWorkOrder.status !== 'cancelled') {
        return { error: NextResponse.json({
          error: 'Cannot delete appointment while linked to an active work order. Cancel the work order first.',
          code: 'CONVERTED_APPOINTMENT'
        }, { status: 400 }) }
      }
    }

    // Check for child appointments
    const childAppointments = await tx.query.appointments.findMany({
      where: and(
        eq(appointments.parentAppointmentId, id),
        eq(appointments.tenantId, session.user.tenantId)
      ),
    })

    // Spec 007: the recurring children and the work orders they are linked to
    // are relationships this delete consumes. The children are reached only
    // through `parent_appointment_id` of this appointment and of this tenant;
    // their work orders are checked before they are read.
    const childConsumed: TenantReference[] = []
    for (const child of childAppointments) {
      // The recurring children are deleted by this request, so they are locked
      // for update at their first read.
      childConsumed.push({ kind: 'appointment', id: child.id, lock: 'update' })
      if (child.workOrderId) childConsumed.push({ kind: 'workOrder', id: child.workOrderId })
    }
    await assertReferencesAvailable(tx, session, childConsumed)

    // Check if any child has arrived/completed status or active work orders
    for (const child of childAppointments) {
      if (child.status === 'arrived') {
        return { error: NextResponse.json({
          error: `Cannot delete recurring series. A child appointment (${child.scheduledDate}) has customer arrived.`,
          code: 'CHILD_ARRIVED'
        }, { status: 400 }) }
      }
      if (child.status === 'completed') {
        return { error: NextResponse.json({
          error: `Cannot delete recurring series. A child appointment (${child.scheduledDate}) is completed.`,
          code: 'CHILD_COMPLETED'
        }, { status: 400 }) }
      }
      if (child.workOrderId) {
        const childWorkOrder = await tx.query.workOrders.findFirst({
          where: and(
            eq(workOrders.id, child.workOrderId),
            eq(workOrders.tenantId, session.user.tenantId)
          ),
        })
        if (childWorkOrder && childWorkOrder.status !== 'cancelled') {
          return { error: NextResponse.json({
            error: `Cannot delete recurring series. A child appointment (${child.scheduledDate}) has an active work order.`,
            code: 'CHILD_HAS_WORK_ORDER'
          }, { status: 400 }) }
        }
      }
    }

    // Delete all child appointments first
    if (childAppointments.length > 0) {
      await tx.delete(appointments)
        .where(and(
          eq(appointments.parentAppointmentId, id),
          eq(appointments.tenantId, session.user.tenantId),
        ))
    }

    // Delete the parent appointment
    const [deleted] = await tx.delete(appointments)
      .where(and(
        eq(appointments.id, id),
        eq(appointments.tenantId, session.user.tenantId),
      ))
      .returning()

    if (!deleted) {
      return { error: NextResponse.json({ error: 'Appointment not found' }, { status: 404 }) }
    }

    // Broadcast + log activity
    const appointmentLabel = `${existingAppointment.scheduledDate} at ${existingAppointment.scheduledTime}`
    logAndBroadcast(session.user.tenantId, 'appointment', 'deleted', id, {
      branchIds: [existingAppointment.branchId],
      userId: userId || undefined,
      entityName: appointmentLabel,
      description: childAppointments.length > 0
        ? `Deleted recurring appointment series (${childAppointments.length + 1} total) for ${appointmentLabel}`
        : generateActivityDescription('delete', 'appointment', appointmentLabel),
    })

    return { data: { success: true, childrenDeleted: childAppointments.length } }
  })

  if ('error' in result) return result.error
  return NextResponse.json(result.data)
  } catch (error) {
    // Spec 007: an unavailable supplied reference is the generic 400 of the
    // reference contract, mapped before every other handler so it can never be
    // answered as a hierarchy conflict or as a server fault.
    const referenceRefusal = referenceErrorResponse(request, error)
    if (referenceRefusal) return referenceRefusal

    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    throw error
  }
}
