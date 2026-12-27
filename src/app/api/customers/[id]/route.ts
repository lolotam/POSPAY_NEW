import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { customers, vehicles, workOrders, sales, layaways, appointments, posProfiles, restaurantOrders, posOfflineDevices, posOfflineCreditAllocations, salesOrders, customerTagLinks } from '@/lib/db/schema'
import { eq, and, ne, inArray, sql, asc, isNull, or } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { errorResponse } from '@/lib/errors/response'
import type { ErrorDependency } from '@/lib/errors/catalogue'
import { updateCustomerSchema } from '@/lib/validation/schemas/customers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { CustomerError, customerRefusal, policyActorId, refuseProfilePolicy, withNoStore } from '@/lib/customers/policy'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { serviceAppointments } from '@/lib/db/schema'
import { hasBookingConstraint } from '@/lib/appointments/booking/http'

// GET single customer
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const paramsParsed = validateParams(await params, idParamSchema, request)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      const customer = await db.query.customers.findFirst({
        where: and(eq(customers.tenantId, session.user.tenantId), eq(customers.id, id), isNull(customers.archivedAt)),
      })

      if (!customer) {
        return errorResponse(
          request,
          { error: 'Customer not found' },
          { status: 404, issue: { code: 'CUSTOMER_NOT_FOUND' } }
        )
      }

      return NextResponse.json(customer)
    })
  } catch (error) {
    logError('api/customers/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch customer' }, { status: 500 })
  }
}

// PUT update customer
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageCustomers')
    if (permError) return permError

    // Execute with RLS tenant context
    return await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))

      const paramsParsed = validateParams(await params, idParamSchema, request)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data
      const forbidden = await refuseProfilePolicy(request)
      if (forbidden) return forbidden
      const parsed = await validateBody(request, updateCustomerSchema)
      if (!parsed.success) return parsed.response
      const {
        name, firstName, lastName, companyName, email, phone, mobilePhone, alternatePhone,
        addressLine1, addressLine2, city, state, postalCode, country,
        useSameBillingAddress, billingAddressLine1, billingAddressLine2, billingCity, billingState, billingPostalCode, billingCountry,
        taxId, taxExempt, businessType, paymentTerms, defaultPaymentMethod,
        customerType, referralSource, marketingOptIn, birthday, notes, specialInstructions, driverLicenseNumber,
        paymentTermsTemplateId, expectedUpdatedAt
      } = parsed.data

      // Use transaction with FOR UPDATE to prevent race conditions
      const result = await db.transaction(async (tx) => {
        // Lock and get current customer (RLS scopes the query)
        const [currentCustomer] = await tx
          .select()
          .from(customers)
          .where(and(eq(customers.tenantId, session!.user.tenantId), eq(customers.id, id), isNull(customers.archivedAt)))
          .for('update')

        if (!currentCustomer) {
          throw new Error('NOT_FOUND')
        }

        // Optimistic locking - check if record was modified since client fetched it
        if (expectedUpdatedAt) {
          const clientUpdatedAt = new Date(expectedUpdatedAt).getTime()
          const serverUpdatedAt = currentCustomer.updatedAt ? new Date(currentCustomer.updatedAt).getTime() : 0
          if (serverUpdatedAt > clientUpdatedAt) {
            throw new Error('CONFLICT')
          }
        }

        // Check for duplicate phone number (excluding current customer) - RLS scopes
        if (phone) {
          const normalizedPhone = phone.replace(/\s+/g, '').trim()
          const existingPhone = await tx.query.customers.findFirst({
            where: and(
              eq(customers.tenantId, session!.user.tenantId),
              isNull(customers.archivedAt),
              eq(customers.phone, normalizedPhone),
              ne(customers.id, id)
            ),
          })
          if (existingPhone) {
            throw new Error('DUPLICATE_PHONE')
          }
        }

        const [updated] = await tx.update(customers)
          .set({
            name,
            firstName: firstName || null,
            lastName: lastName || null,
            companyName: companyName || null,
            email: email || null,
            phone: phone ? phone.replace(/\s+/g, '').trim() : null,
            mobilePhone: mobilePhone ? mobilePhone.replace(/\s+/g, '').trim() : null,
            alternatePhone: alternatePhone ? alternatePhone.replace(/\s+/g, '').trim() : null,
            addressLine1: addressLine1 || null,
            addressLine2: addressLine2 || null,
            city: city || null,
            state: state || null,
            postalCode: postalCode || null,
            country: country || null,
            useSameBillingAddress: useSameBillingAddress ?? true,
            billingAddressLine1: billingAddressLine1 || null,
            billingAddressLine2: billingAddressLine2 || null,
            billingCity: billingCity || null,
            billingState: billingState || null,
            billingPostalCode: billingPostalCode || null,
            billingCountry: billingCountry || null,
            taxId: taxId || null,
            taxExempt: taxExempt || false,
            businessType: businessType || 'individual',
            paymentTerms: paymentTerms || null,
            defaultPaymentMethod: defaultPaymentMethod || null,
            customerType: customerType || 'retail',
            referralSource: referralSource || null,
            marketingOptIn: marketingOptIn || false,
            birthday: birthday || null,
            notes: notes || null,
            specialInstructions: specialInstructions || null,
            driverLicenseNumber: driverLicenseNumber || null,
            paymentTermsTemplateId: paymentTermsTemplateId || null,
            updatedAt: new Date(),
          })
          .where(and(eq(customers.tenantId, session!.user.tenantId), eq(customers.id, id), isNull(customers.archivedAt)))
          .returning()

        return updated
      })

      // Broadcast the change to connected clients
      logAndBroadcast(session!.user.tenantId, 'customer', 'updated', id)

      return NextResponse.json(result)
    })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/customers/[id]', error)
    const message = error instanceof Error ? error.message : ''

    if (message === 'NOT_FOUND') {
      return errorResponse(
        request,
        { error: 'Customer not found' },
        { status: 404, issue: { code: 'CUSTOMER_NOT_FOUND' } }
      )
    }
    if (message === 'CONFLICT') {
      return NextResponse.json({
        error: 'This customer was modified by another user. Please refresh and try again.',
        code: 'CONFLICT'
      }, { status: 409 })
    }
    if (message === 'DUPLICATE_PHONE') {
      return NextResponse.json({ error: 'A customer with this phone number already exists' }, { status: 400 })
    }

    return NextResponse.json({ error: 'Failed to update customer' }, { status: 500 })
  }
}

// DELETE customer
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    // R1: every DELETE response is financial-surface traffic (retained
    // evidence, exposure, archival state) and is marked private, no-store.
    const permError = requirePermission(session, 'manageCustomers')
    if (permError) return withNoStore(permError)

    const tenantId = session!.user.tenantId

    // Execute with RLS tenant context
    return await withTenant(session!, async (db) => {
      // Station 1.9b, disposition C (B11): the check for the dependencies of
      // the customer spans the work orders, the layaways, the appointments and
      // the sales of every branch. A scoped person cannot see the references
      // of the other branches, so it must not delete the customer at all.
      requireCompanyScreen(scopeOf(session!))
      const actorId = await policyActorId(db, session!)
      if (session!.user.accountId) {
        const decision = await requireFreshPermission(db, {
          userId: actorId,
          accountId: session!.user.accountId,
          permission: 'manageCustomers',
        })
        if (decision.kind !== 'granted') throw new CustomerError('CUSTOMER_CREDIT_FORBIDDEN')
      }
      const paramsParsed = validateParams(await params, idParamSchema, request)
      if (!paramsParsed.success) return withNoStore(paramsParsed.response)
      const { id } = paramsParsed.data

      // Lock the affected enrollments before the customer. Recheck the set
      // under the customer lock so a concurrent assignment cannot invert it.
      // Every dependency count and every Station 6.8 guard runs AFTER the
      // customer FOR UPDATE: an absent or archived row answers 404 before
      // anything else is read or removed.
      const allocations = posOfflineCreditAllocations
      const owned = and(eq(allocations.tenantId, tenantId), eq(allocations.customerId, id))
      const active = and(owned, eq(allocations.state, 'active'))
      const devices = await db.select({ id: posOfflineDevices.id }).from(posOfflineDevices)
        .where(and(eq(posOfflineDevices.tenantId, tenantId), inArray(posOfflineDevices.id,
          db.select({ id: allocations.deviceId }).from(allocations).where(active))))
        .orderBy(asc(posOfflineDevices.id)).for('no key update')
      const customer = and(eq(customers.tenantId, tenantId), eq(customers.id, id), isNull(customers.archivedAt))
      const [current] = await db.select({ id: customers.id, blockStatus: customers.blockStatus })
        .from(customers).where(customer).for('update')
      if (!current) {
        // An absent or archived row is answered before any dependency read and
        // before any link removal: a retry after an archive keeps the existing
        // 404 CUSTOMER_NOT_FOUND and never touches the retained evidence.
        return withNoStore(errorResponse(
          request,
          { error: 'Customer not found' },
          { status: 404, issue: { code: 'CUSTOMER_NOT_FOUND' } }
        ))
      }
      // Station 6.8 (031 T018): a blocked customer refuses the deletion at
      // any debt level, ahead of the dependency counts and every commitment
      // check — the cheapest refusal never reads the five count tables.
      if (current.blockStatus && current.blockStatus !== 'active') {
        return errorResponse(request,
          { code: 'CUSTOMER_POLICY_ACTIVE', error: 'Lift the customer credit block before deleting this customer.' },
          { status: 409, issue: { code: 'CUSTOMER_POLICY_ACTIVE' },
            headers: { 'Cache-Control': 'private, no-store' } })
      }
      // Station 1.9b dependency counts, now under the customer FOR UPDATE so
      // the refusal evidence and the archive decision read one stable row.
      const dependencies: string[] = []
      // The kinds and the counts of the dependent records, so the display side
      // can render them without reading the English sentences of the body.
      const dependencyKinds: ErrorDependency[] = []

      // Check for active work orders (draft status)
      const [activeWorkOrders] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(workOrders)
        .where(and(
          eq(workOrders.tenantId, tenantId),
          eq(workOrders.customerId, id),
          eq(workOrders.status, 'draft')
        ))
      if (activeWorkOrders?.count > 0) {
        dependencies.push(`${activeWorkOrders.count} active work order(s)`)
        dependencyKinds.push({ kind: 'workOrder', count: activeWorkOrders.count })
      }

      // Check for vehicles owned by this customer
      const [ownedVehicles] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(vehicles)
        .where(and(eq(vehicles.tenantId, tenantId), eq(vehicles.customerId, id)))
      if (ownedVehicles?.count > 0) {
        dependencies.push(`${ownedVehicles.count} vehicle(s)`)
        dependencyKinds.push({ kind: 'vehicle', count: ownedVehicles.count })
      }

      // Check for active layaways
      const [activeLayaways] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(layaways)
        .where(and(
          eq(layaways.tenantId, tenantId),
          eq(layaways.customerId, id),
          ne(layaways.status, 'completed'),
          ne(layaways.status, 'cancelled')
        ))
      if (activeLayaways?.count > 0) {
        dependencies.push(`${activeLayaways.count} active layaway(s)`)
        dependencyKinds.push({ kind: 'layaway', count: activeLayaways.count })
      }

      // Check for upcoming appointments
      const [upcomingAppointments] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(appointments)
        .where(and(
          eq(appointments.tenantId, tenantId),
          eq(appointments.customerId, id),
          inArray(appointments.status, ['scheduled', 'confirmed'])
        ))
      if (upcomingAppointments?.count > 0) {
        dependencies.push(`${upcomingAppointments.count} upcoming appointment(s)`)
        dependencyKinds.push({ kind: 'appointment', count: upcomingAppointments.count })
      }

      // Check for sales (historical data)
      const [customerSales] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(sales)
        .where(and(eq(sales.tenantId, tenantId), eq(sales.customerId, id)))
      if (customerSales?.count > 0) {
        dependencies.push(`${customerSales.count} sale record(s)`)
        dependencyKinds.push({ kind: 'sale', count: customerSales.count })
      }
      const [openOrder] = await db.select({ id: salesOrders.id }).from(salesOrders)
        .where(and(eq(salesOrders.tenantId, tenantId), eq(salesOrders.customerId, id),
          or(inArray(salesOrders.status, ['confirmed', 'partially_fulfilled']),
            sql`${salesOrders.creditHeld} > 0`)))
        .limit(1)
      const [openWork] = await db.select({ id: workOrders.id }).from(workOrders)
        .where(and(eq(workOrders.tenantId, tenantId), eq(workOrders.customerId, id),
          or(inArray(workOrders.status, ['confirmed', 'in_progress']),
            sql`${workOrders.creditHeld} > 0`,
            and(eq(workOrders.status, 'completed'), isNull(workOrders.saleId)))))
        .limit(1)
      if (openOrder || openWork) {
        return errorResponse(request,
          { code: 'CUSTOMER_OPEN_ORDER', error: 'Complete or cancel the open commitments before deleting this customer.' },
          { status: 409, issue: { code: 'CUSTOMER_OPEN_ORDER' },
            headers: { 'Cache-Control': 'private, no-store' } })
      }
      const [liveAllocation] = await db.select({ id: posOfflineCreditAllocations.id })
        .from(posOfflineCreditAllocations)
        .where(and(eq(posOfflineCreditAllocations.tenantId, tenantId),
          eq(posOfflineCreditAllocations.customerId, id),
          eq(posOfflineCreditAllocations.state, 'active')))
        .limit(1)
      const [bookings] = await db.select({ count: sql<number>`count(*)::int` }).from(serviceAppointments)
        .where(and(eq(serviceAppointments.tenantId, tenantId), eq(serviceAppointments.customerId, id)))
      if (bookings.count) {
        dependencies.push(`${bookings.count} service appointment(s)`)
        const appointment = dependencyKinds.find(dependency => dependency.kind === 'appointment')
        if (appointment) appointment.count += bookings.count
        else dependencyKinds.push({ kind: 'appointment', count: bookings.count })
      }
      // Retained evidence extends the archival eligibility beyond the offline
      // allocations: policy events and tag links also forbid a physical delete
      // (critique finding 19 — the event foreign keys have no cascade), and the
      // tag links are removed atomically on archive.
      const [retained] = await db.select({
        events: sql<number>`(select count(*)::int from customer_policy_events
          where tenant_id = ${tenantId} and customer_id = ${id})`,
        links: sql<number>`(select count(*)::int from customer_tag_links
          where tenant_id = ${tenantId} and customer_id = ${id})`,
      }).from(customers)
        .where(and(eq(customers.tenantId, tenantId), eq(customers.id, id)))
        .limit(1)
      const [history] = await db.select({ id: allocations.id }).from(allocations).where(owned).limit(1)
      const hasRetained = Boolean(history) ||
        (retained?.events ?? 0) > 0 || (retained?.links ?? 0) > 0
      const unlinkTags = () => db.delete(customerTagLinks)
        .where(and(eq(customerTagLinks.tenantId, tenantId), eq(customerTagLinks.customerId, id)))
      if (hasRetained) {
        // Company scope covers every branch. Read dependencies without taking
        // order locks after the customer (order writers take the opposite path).
        const [profile] = await db.select({ id: posProfiles.id }).from(posProfiles)
          .where(and(eq(posProfiles.tenantId, tenantId), eq(posProfiles.defaultCustomerId, id))).limit(1)
        if (profile) {
          return withNoStore(errorResponse(request,
            { code: 'CUSTOMER_POS_DEFAULT', error: 'Change the default customer on the POS profile before archiving this customer.' },
            { status: 409, issue: { code: 'CUSTOMER_POS_DEFAULT' } }))
        }
        const [order] = await db.select({ id: restaurantOrders.id }).from(restaurantOrders)
          .where(and(eq(restaurantOrders.tenantId, tenantId), eq(restaurantOrders.customerId, id),
            inArray(restaurantOrders.status, ['open', 'closed']))).limit(1)
        if (order) {
          return withNoStore(errorResponse(request,
            { code: 'CUSTOMER_OPEN_ORDER', error: 'Complete or cancel the restaurant order before archiving this customer.' },
            { status: 409, issue: { code: 'CUSTOMER_OPEN_ORDER' } }))
        }
      }

      // Station 6.8 (031 T018, plan §3 file 10 precedence): the live offline
      // allocation exposure refuses BEFORE the generic dependency refusal, so
      // an allocation-only customer answers 409 CUSTOMER_OPEN_ORDER while the
      // specific POS-default / restaurant conflicts above keep winning over it.
      if (liveAllocation) {
        return errorResponse(request,
          { code: 'CUSTOMER_OPEN_ORDER', error: 'Reconcile or release the offline credit allocation before deleting this customer.' },
          { status: 409, issue: { code: 'CUSTOMER_OPEN_ORDER' },
            headers: { 'Cache-Control': 'private, no-store' } })
      }

      // If there are dependencies, prevent deletion
      if (dependencies.length > 0) {
        return withNoStore(errorResponse(
          request,
          {
            error: `Cannot delete customer. Customer has: ${dependencies.join(', ')}. Please reassign or remove these records first.`,
            dependencies
          },
          {
            status: 400,
            issue: { code: 'CUSTOMER_HAS_DEPENDENCIES', params: { dependencies: dependencyKinds } }
          }
        ))
      }

      if (hasRetained) {
        const locked = new Set(devices.map(device => device.id))
        const live = await db.select({ id: allocations.deviceId }).from(allocations).where(active)
        if (live.some(device => !locked.has(device.id))) {
          return withNoStore(NextResponse.json({ error: 'CREDIT_ASSIGNMENT_CHANGED' }, { status: 409 }))
        }
        // Tag links are evidence on the customer, not on the vocabulary: they
        // are removed atomically here while the tag rows themselves survive.
        await unlinkTags()
        await db.update(customers).set({ archivedAt: new Date(), archivedBy: actorId }).where(customer)
        logAndBroadcast(tenantId, 'customer', 'deleted', id)
        return withNoStore(NextResponse.json({ success: true, archived: true }))
      }
      const [deleted] = await db.delete(customers).where(customer).returning({ id: customers.id })
      if (!deleted) {
        return withNoStore(errorResponse(request, { error: 'Customer not found' }, {
          status: 404, issue: { code: 'CUSTOMER_NOT_FOUND' },
        }))
      }

      // Broadcast the change to connected clients
      logAndBroadcast(tenantId, 'customer', 'deleted', id)

      return withNoStore(NextResponse.json({ success: true }))
    })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const denied = customerRefusal(request, error)
    if (denied) return denied
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return withNoStore(refusal)
    if (hasBookingConstraint(error, '23503', ['service_appointments_customer_fk'])) {
      return withNoStore(errorResponse(request, { error: 'Customer has booking dependencies' }, {
        status: 409, issue: { code: 'CUSTOMER_HAS_DEPENDENCIES' },
      }))
    }
    logError('api/customers/[id]', error)
    return withNoStore(NextResponse.json({ error: 'Failed to delete customer' }, { status: 500 }))
  }
}
