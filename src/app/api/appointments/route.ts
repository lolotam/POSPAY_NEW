import { NextRequest, NextResponse } from 'next/server'
import { resolveUserIdRequired } from '@/lib/auth'
import { openServiceCenterSession } from '@/lib/appointments/guard'
import { withTenant, withTenantTransaction } from '@/lib/db'
import { appointments, customers, vehicles, serviceTypes, tenants } from '@/lib/db/schema'
import { eq, and, gte, lte, desc, sql } from 'drizzle-orm'
import { DEFAULT_TIMEZONE } from '@/lib/money/currencies'
import { generateActivityDescription } from '@/lib/utils/activity-log'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody } from '@/lib/validation/helpers'
import { createAppointmentSchema } from '@/lib/validation/schemas/work-orders'
import { branchOfDefault } from '@/lib/branches/writers'
import { appointmentInsert } from '@/lib/branches/inserts'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { branchFilter, requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import {
  assertReferencesAvailable,
  referenceErrorResponse,
  type TenantReference,
} from '@/lib/validation/tenant-references'

// A-C6: Helper to validate date/time is not in the past
// 8L: Uses configurable tenant timezone instead of hardcoded offset
function isDateTimeInPast(dateStr: string, timeStr: string, timezone: string): boolean {
  // Format: YYYY-MM-DD and HH:MM
  const [year, month, day] = dateStr.split('-').map(Number)
  const [hours, minutes] = timeStr.split(':').map(Number)

  // Use Intl.DateTimeFormat to get the UTC offset for the tenant's timezone
  // Create a date in the tenant's local time, then compare with current time
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false,
  })

  // Get current time in the tenant's timezone
  const nowParts = formatter.formatToParts(new Date())
  const nowInTz = new Date(
    parseInt(nowParts.find(p => p.type === 'year')!.value),
    parseInt(nowParts.find(p => p.type === 'month')!.value) - 1,
    parseInt(nowParts.find(p => p.type === 'day')!.value),
    parseInt(nowParts.find(p => p.type === 'hour')!.value),
    parseInt(nowParts.find(p => p.type === 'minute')!.value),
    parseInt(nowParts.find(p => p.type === 'second')!.value),
  )

  // Create the appointment date/time as comparable local value
  const appointmentInTz = new Date(year, month - 1, day, hours, minutes)

  // Allow 30 minutes grace period
  const graceMs = 30 * 60 * 1000

  return appointmentInTz.getTime() < (nowInTz.getTime() - graceMs)
}

// GET all appointments for the tenant (with pagination)
export async function GET(request: NextRequest) {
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

  const { searchParams } = new URL(request.url)
  const startDate = searchParams.get('startDate')
  const endDate = searchParams.get('endDate')
  const status = searchParams.get('status')
  const workOrderId = searchParams.get('workOrderId')
  const search = searchParams.get('search') || ''
  const page = parseInt(searchParams.get('page') || '1')
  const pageSize = parseInt(searchParams.get('pageSize') || '25')
  const all = searchParams.get('all') === 'true'

  // Validate UUID format for optional ID params
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  if (workOrderId && !UUID_RE.test(workOrderId)) {
    return NextResponse.json({ error: 'Invalid workOrderId format' }, { status: 400 })
  }

  const result = await withTenant(session, async (db) => {
    // Build where conditions - RLS handles tenant filtering
    const conditions: ReturnType<typeof eq>[] = []

    // Station 1.9, K9: the appointments of the branches outside the scope of
    // the person are not read. A company-wide person sees every appointment.
    const scoped = branchFilter(scopeOf(session), appointments.branchId)
    if (scoped) conditions.push(scoped)
    if (workOrderId) {
      conditions.push(eq(appointments.workOrderId, workOrderId))
    }
    if (status) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      conditions.push(eq(appointments.status, status as any))
    }
    if (startDate) {
      conditions.push(gte(appointments.scheduledDate, startDate))
    }
    if (endDate) {
      conditions.push(lte(appointments.scheduledDate, endDate))
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined

    // Get total count for pagination
    const [{ count: totalCount }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(appointments)
      .where(whereClause)

    // Calculate pagination
    const limit = all ? 1000 : Math.min(pageSize, 100)
    const offset = all ? undefined : (page - 1) * pageSize

    // For search, we need to fetch more and filter (search includes customer/vehicle)
    const fetchLimit = search ? undefined : limit
    const fetchOffset = search ? undefined : offset

    let data = await db.query.appointments.findMany({
      where: whereClause,
      with: {
        customer: true,
        vehicle: true,
        serviceType: true,
        workOrder: true,
      },
      orderBy: [desc(appointments.scheduledDate)],
      limit: fetchLimit,
      offset: fetchOffset,
    })

    // Apply search filter if provided
    let filteredTotal = totalCount
    if (search) {
      const searchLower = search.toLowerCase()
      data = data.filter(apt => {
        const customer = Array.isArray(apt.customer) ? apt.customer[0] : apt.customer
        const vehicle = Array.isArray(apt.vehicle) ? apt.vehicle[0] : apt.vehicle
        const serviceType = Array.isArray(apt.serviceType) ? apt.serviceType[0] : apt.serviceType
        const customerMatch = customer?.name?.toLowerCase().includes(searchLower)
        const vehicleMatch = vehicle && (
          vehicle.licensePlate?.toLowerCase().includes(searchLower) ||
          vehicle.make?.toLowerCase().includes(searchLower) ||
          vehicle.model?.toLowerCase().includes(searchLower)
        )
        const serviceMatch = serviceType?.name?.toLowerCase().includes(searchLower)
        const notesMatch = apt.notes?.toLowerCase().includes(searchLower)
        return customerMatch || vehicleMatch || serviceMatch || notesMatch
      })
      filteredTotal = data.length
      if (!all) {
        data = data.slice(offset || 0, (offset || 0) + (limit || pageSize))
      }
    }

    if (all) {
      return { data, isAll: true }
    }

    return {
      data,
      pagination: {
        page,
        pageSize,
        total: search ? filteredTotal : totalCount,
        totalPages: Math.ceil((search ? filteredTotal : totalCount) / pageSize),
      }
    }
  })

  if ('isAll' in result && result.isAll) {
    return NextResponse.json(result.data)
  }

  return NextResponse.json({ data: result.data, pagination: result.pagination })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    throw error
  }
}

// A17: Helper to calculate next date based on recurrence pattern
function getNextDate(currentDate: Date, pattern: string): Date {
  const next = new Date(currentDate)
  switch (pattern) {
    case 'daily':
      next.setDate(next.getDate() + 1)
      break
    case 'weekly':
      next.setDate(next.getDate() + 7)
      break
    case 'biweekly':
      next.setDate(next.getDate() + 14)
      break
    case 'monthly':
      next.setMonth(next.getMonth() + 1)
      break
  }
  return next
}

// A17: Format date to YYYY-MM-DD
function formatDateToISO(date: Date): string {
  return date.toISOString().split('T')[0]
}

// POST create new appointment
export async function POST(request: NextRequest) {
  try {
  // The module of the service center belongs to the auto service and to the
  // dealership: a company of another business type gets 404, so the route does
  // not disclose that it exists.
  //
  // The guard reads the session ONCE and hands that session to the
  // transaction below: a second read of the session is a second answer of the
  // server, and the business type of the company may have changed between the
  // two answers (no TOCTOU).
  const guard = await openServiceCenterSession()
  if (guard.refusal) return guard.refusal
  const session = guard.session!

  const result = await withTenantTransaction(session, async (tx) => {
    // Station 1.8: an appointment has no stock location of its own, so it
    // takes the default branch of the company. The recurring children copy
    // the stamp of the parent in this same transaction.
    //
    // Station 1.9, K6: the appointment lands in this branch, so the branch
    // has to be inside the scope of the person. The refusal of the scope
    // (403) comes before the body of the request (400) and before any
    // conflict (409), so a person who may not write in the default branch
    // is refused with 403 and not with 400.
    //
    // The READINESS of the hierarchy is a question of its own: a company
    // whose default branch is missing or inactive is not ready to receive an
    // appointment, and that answer (409) comes after the body of the
    // request is read (400). The two refusals are therefore split: the
    // branch is resolved for the scope of the person, and the readiness of
    // the hierarchy is answered only when the body of the request is valid.
    let resolvedBranchId: string | null = null
    let readinessConflict: NextResponse | null = null
    try {
      resolvedBranchId = await branchOfDefault(
        tx,
        session.user.tenantId
      )
    } catch (error) {
      const conflict = hierarchyErrorResponse(error)
      if (!conflict) throw error
      // The hierarchy is not ready. The answer waits for the body of the
      // request: a request with a broken body is answered with the broken
      // body and not with the state of the hierarchy.
      readinessConflict = conflict
    }
    if (resolvedBranchId !== null) {
      requireBranchAccess(scopeOf(session), resolvedBranchId)
    }

    // The body of the request is read after the refusals of the person.
    const parsed = await validateBody(request, createAppointmentSchema)
    if (!parsed.success) return { error: parsed.response }

    // The hierarchy is not ready: the appointment has no branch to land in.
    if (resolvedBranchId === null) {
      return {
        error:
          readinessConflict ??
          NextResponse.json(
            { error: 'The company has no default branch.' },
            { status: 409 },
          ),
      }
    }
    const appointmentBranchId = resolvedBranchId

    const {
      customerId, vehicleId, serviceTypeId, scheduledDate, scheduledTime, durationMinutes: duration, notes,
      recurrencePattern: pattern, recurrenceEndDate,
      confirmCustomerMismatch
    } = parsed.data

    // Spec 007 (WSR-012): every client-supplied relationship of this
    // operation is checked against the authenticated tenant and the effective
    // scope before any business read, any mismatch disclosure and any insert.
    // A refusal throws through the transaction boundary, so nothing of the
    // operation is written.
    const supplied: TenantReference[] = [
      { kind: 'customer', id: customerId },
      { kind: 'vehicle', id: vehicleId },
      { kind: 'serviceType', id: serviceTypeId },
    ]
    // WORKORDER-BOOKING-LOCK-INVERSION: the actor is resolved BEFORE the
    // references are locked. `resolveUserIdRequired` opens a transaction of
    // its own and may write the row of the actor (autoCreateUserFromAccount),
    // so a call that ran after the locks could wait for a users row that a
    // work-order cancel holds while that cancel waits for the customer this
    // request holds. PostgreSQL does not see that cycle across two
    // connections, so the two requests would wait for each other for ever.
    const userId = await resolveUserIdRequired(session)
    await assertReferencesAvailable(tx, session, supplied)

    // 8L: Fetch tenant timezone for past-date validation
    const tenant = await tx.query.tenants.findFirst({
      where: eq(tenants.id, session.user.tenantId),
      columns: { timezone: true },
    })
    const timezone = tenant?.timezone || DEFAULT_TIMEZONE

    // Issue #23: Notes are optional - validate date not in the past
    if (isDateTimeInPast(scheduledDate, scheduledTime, timezone)) {
      return { error: NextResponse.json({ error: 'Cannot schedule appointments in the past' }, { status: 400 }) }
    }

    // Verify foreign keys (RLS filters by tenant)
    const customer = await tx.query.customers.findFirst({
      where: and(eq(customers.id, customerId), eq(customers.tenantId, session.user.tenantId)),
    })
    if (!customer) {
      return { error: NextResponse.json({ error: 'Invalid customer' }, { status: 400 }) }
    }

    const vehicle = await tx.query.vehicles.findFirst({
      where: and(eq(vehicles.id, vehicleId), eq(vehicles.tenantId, session.user.tenantId)),
    })
    if (!vehicle) {
      return { error: NextResponse.json({ error: 'Invalid vehicle' }, { status: 400 }) }
    }

    // Check if vehicle belongs to the specified customer
    if (vehicle.customerId && vehicle.customerId !== customerId && !confirmCustomerMismatch) {
      // Spec 007: the stored owner of the vehicle is a relationship this
      // operation consumes, and the mismatch answer names it. It is therefore
      // checked before it is used, so the answer can never disclose a record
      // of another tenant or of another branch.
      await assertReferencesAvailable(tx, session, [{ kind: 'customer', id: vehicle.customerId }])

      const vehicleOwner = await tx.query.customers.findFirst({
        where: and(eq(customers.id, vehicle.customerId), eq(customers.tenantId, session.user.tenantId)),
      })
      return { error: NextResponse.json({
        error: 'CUSTOMER_VEHICLE_MISMATCH',
        message: `This vehicle belongs to "${vehicleOwner?.name || 'another customer'}". Do you want to proceed?`,
        vehicleOwnerName: vehicleOwner?.name || 'another customer',
        vehicleOwnerId: vehicle.customerId,
      }, { status: 409 }) }
    }

    const serviceType = await tx.query.serviceTypes.findFirst({
      where: and(eq(serviceTypes.id, serviceTypeId), eq(serviceTypes.tenantId, session.user.tenantId)),
    })
    if (!serviceType) {
      return { error: NextResponse.json({ error: 'Invalid service type' }, { status: 400 }) }
    }

    // The quota of the company is asked AFTER every refusal of the
    // request: the refusal of the scope of the person (403), the body of the
    // request (400), the readiness of the hierarchy (409), the references
    // that do not exist (400) and the mismatch of the vehicle (409). A
    // request that is refused for a reason of its own never reaches the
    // quota of the plan, and the quota is asked before the first write, so
    // a refused request writes nothing.
    const quotaError = await requireQuota(session.user.tenantId, 'standard', undefined, tx)
    if (quotaError) return { error: quotaError }

    // Create the first (parent) appointment
    const [parent] = await tx.insert(appointments).values(appointmentInsert({
      tenantId: session.user.tenantId,
      customerId: customerId || null,
      vehicleId: vehicleId || null,
      serviceTypeId: serviceTypeId || null,
      scheduledDate,
      scheduledTime,
      durationMinutes: duration,
      status: 'scheduled',
      notes: notes || null,
      recurrencePattern: pattern,
      recurrenceEndDate: pattern !== 'none' ? recurrenceEndDate : null,
      parentAppointmentId: null,
      // Station 1.8: the branch of this appointment.
      branchId: appointmentBranchId,
    })).returning()

    const created = [parent]

    // Create recurring appointments if pattern is set
    if (pattern !== 'none' && recurrenceEndDate) {
      const endDate = new Date(recurrenceEndDate + 'T23:59:59')
      let currentDate = new Date(scheduledDate + 'T00:00:00')
      const maxOccurrences = 52

      let count = 0
      while (count < maxOccurrences) {
        currentDate = getNextDate(currentDate, pattern)
        if (currentDate > endDate) break

        const [recurring] = await tx.insert(appointments).values(appointmentInsert({
          tenantId: session.user.tenantId,
          customerId: customerId || null,
          vehicleId: vehicleId || null,
          serviceTypeId: serviceTypeId || null,
          scheduledDate: formatDateToISO(currentDate),
          scheduledTime,
          durationMinutes: duration,
          status: 'scheduled',
          notes: notes || null,
          recurrencePattern: pattern,
          recurrenceEndDate: recurrenceEndDate,
          parentAppointmentId: parent.id,
          // Station 1.8: the recurring child inherits the stamp of the
          // parent, in this same transaction.
          branchId: parent.branchId ?? appointmentBranchId,
        })).returning()

        created.push(recurring)
        count++
      }
    }

    // Broadcast + log activity
    const appointmentLabel = `${scheduledDate} at ${scheduledTime}`
    logAndBroadcast(session.user.tenantId, 'appointment', 'created', parent.id, {
      branchIds: [parent.branchId],
      userId,
      entityName: appointmentLabel,
      description: generateActivityDescription('create', 'appointment', appointmentLabel),
      metadata: pattern !== 'none' ? { totalCreated: created.length, isRecurring: true } : undefined,
    })

    return {
      data: {
        appointment: parent,
        totalCreated: created.length,
        isRecurring: pattern !== 'none',
      }
    }
  })

  if ('error' in result) {
    return result.error
  }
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

    const message = error instanceof Error ? error.message : ''
    if (message === 'USER_NOT_FOUND') {
      return NextResponse.json({ error: 'User not found for this tenant. Please log out and log in again.' }, { status: 400 })
    }
    logError('api/appointments', error)
    return NextResponse.json({ error: 'Failed to create appointment' }, { status: 500 })
  }
}
