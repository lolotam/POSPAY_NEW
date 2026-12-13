import { withTenant, type TenantDb } from '@/lib/db'
import { isSystemTenant, tenantIdOf } from '@/lib/db/system-tenant'
import type { TenantContext } from '@/lib/db/tenant-context'
import { and, eq, isNotNull, isNull, or } from 'drizzle-orm'
import {
  tenants,
  customers,
  vehicles,
  workOrders,
  appointments,
  sales,
  insuranceEstimates,
  insuranceCompanies,
  warehouses,
  branches,
} from '@/lib/db/schema'
import { DEFAULT_CURRENCY_CODE, roundMoney } from '@/lib/money'
import { readSalePaymentAllocations, saleOutstanding } from '@/lib/sales/outstanding'
import { salePresentationTotal } from '@/lib/sales/presentation-total'
import { COMPANY_SCOPE, branchFilter, requireCompanyScreen, scopeOf, warehouseBranchFilter, type BranchScope } from '@/lib/branches/scope'
import { substituteTemplate } from './substitute'
import type { AppLocale } from '@/i18n/config'
import { appointmentVariables, currentVariables, notificationFormatting, notificationStatus } from './presentation'

/**
 * Template Renderer
 *
 * Replaces {{variable_name}} placeholders with actual values.
 */

export interface RenderContext {
  tenantId: string
  customerId?: string | null
  vehicleId?: string | null
  workOrderId?: string | null
  appointmentId?: string | null
  saleId?: string | null
  estimateId?: string | null
  // Direct values (override database lookups)
  variables?: Record<string, string>
  // The clock of the composition, for a message that is composed for a
  // fixed moment. The current date and time of the template come from it.
  now?: Date
  // The language of the recipient of the message. The content of the tenant
  // is never translated, but every fragment the product composes inside the
  // message is written in this language.
  locale?: AppLocale
  channel?: 'sms' | 'email'
  requireReferences?: boolean
  // True when the template is an HTML document: the values that are put into
  // it are escaped, so a name that carries tags stays a name. The values of
  // a text message are never escaped.
  escapeHtml?: boolean
}

/**
 * Render a template string with the given context
 *
 * Station 1.9b, B5: the reader takes the scope of the person and the rows it
 * reads are filtered by the branch they carry. Automatic delivery passes
 * COMPANY_SCOPE and the authorized job context explicitly.
 */
export async function renderTemplate(
  scope: BranchScope,
  template: string,
  context: RenderContext,
  tenantContext: TenantContext,
): Promise<string> {
  const render = await prepareTemplate(scope, context, tenantContext)
  return render(template, context.escapeHtml)
}

export class NotificationReferenceError extends Error {}

export async function prepareTemplate(
  scope: BranchScope,
  context: RenderContext,
  tenantContext: TenantContext,
) {
  if (context.tenantId !== tenantIdOf(tenantContext)) throw new NotificationReferenceError('Notification company does not match')
  const variables = await withTenant(tenantContext, tx => {
    if (!isSystemTenant(tenantContext)) requireCompanyScreen(scopeOf(tenantContext))
    return buildVariables(tx, scope, context)
  })

  // Replace all {{variable_name}} placeholders. The rule is the one of the
  // sample preview of the editor: a tag without a value keeps its tag. The
  // values of an HTML document are escaped; the values of a text message are
  // not.
  return (template: string, escapeHtml = false) => substituteTemplate(template, variables, { escapeHtml })
}

/**
 * Build variables object from context
 */
async function buildVariables(db: TenantDb, scope: BranchScope, context: RenderContext): Promise<Record<string, string>> {
  const { tenantId } = context
  const now = context.now ?? new Date()
  const tenant = await loadTenant(db, tenantId)
  const currency = tenant?.currency || DEFAULT_CURRENCY_CODE
  const appointment = context.appointmentId ? await loadAppointment(db, scope, tenantId, context.appointmentId) : undefined
  const sale = context.saleId ? await loadSale(db, scope, tenantId, context.saleId) : undefined
  const workOrder = context.workOrderId ? await loadWorkOrder(db, scope, tenantId, context.workOrderId) : undefined
  const estimate = context.estimateId ? await loadEstimate(db, scope, tenantId, context.estimateId) : undefined
  const customer = context.customerId ? await loadCustomer(db, tenantId, context.customerId) : undefined
  const vehicle = context.vehicleId ? await loadVehicle(db, tenantId, context.vehicleId) : undefined

  if (context.requireReferences && (
    (context.appointmentId && !appointment) || (context.saleId && !sale) ||
    (context.workOrderId && !workOrder) || (context.estimateId && !estimate) ||
    (context.customerId && !customer) || (context.vehicleId && !vehicle)
  )) {
    throw new NotificationReferenceError('Notification reference is outside the authorized scope')
  }

  const branchId = appointment?.branchId ?? sale?.branchId ?? workOrder?.branchId ?? estimate?.branchId
  const branch = branchId ? await db.query.branches.findFirst({
    columns: { timezone: true },
    where: and(eq(branches.id, branchId), eq(branches.tenantId, tenantId), branchFilter(scope, branches.id)),
  }) : undefined
  const format = notificationFormatting(currency, now, {
    locale: context.locale,
    channel: context.channel,
    dateFormat: tenant?.dateFormat,
    timeFormat: tenant?.timeFormat,
    timeZone: tenant?.timezone,
    branchTimeZone: branch?.timezone,
  })
  const { locale } = format.context
  const money = (amount: string | null) => format.formatMoney(amount ?? '0', { symbol: true })
  const variables: Record<string, string> = currentVariables(format)

  if (tenant) {
    variables.business_name = tenant.name
    variables.business_phone = tenant.phone || ''
    variables.business_email = tenant.email || ''
    variables.business_address = tenant.address || ''
  }

  // Load customer info
  if (customer) {
    variables.customer_name = customer.name
    variables.customer_first_name = customer.name.split(' ')[0]
    variables.customer_phone = customer.phone || ''
    variables.customer_email = customer.email || ''
  }

  // Load vehicle info
  if (vehicle) {
    variables.vehicle_plate = vehicle.licensePlate || ''
    variables.vehicle_make = vehicle.make || ''
    variables.vehicle_model = vehicle.model || ''
    variables.vehicle_year = vehicle.year?.toString() || ''
    variables.vehicle_color = vehicle.color || ''
    variables.vehicle_vin = vehicle.vin || ''

    // If we don't have customer yet, get from vehicle
    if (!context.customerId && vehicle.customerId) {
      const customer = await loadCustomer(db, tenantId, vehicle.customerId)
      if (customer) {
        variables.customer_name = customer.name
        variables.customer_first_name = customer.name.split(' ')[0]
        variables.customer_phone = customer.phone || ''
        variables.customer_email = customer.email || ''
      }
    }
  }

  // Load work order info
  if (workOrder) {
    variables.work_order_no = workOrder.orderNo
    variables.work_order_status = notificationStatus(workOrder.status, locale)
    variables.work_order_total = money(workOrder.total)
    variables.work_order_date = workOrder.createdAt ? format.formatCivilDate(workOrder.createdAt) : ''
    variables.work_order_notes = workOrder.customerComplaint || ''

    // Get customer and vehicle from work order if not set
    if (!context.customerId && workOrder.customerId) {
      const customer = await loadCustomer(db, tenantId, workOrder.customerId)
      if (customer) {
        variables.customer_name = customer.name
        variables.customer_first_name = customer.name.split(' ')[0]
        variables.customer_phone = customer.phone || ''
        variables.customer_email = customer.email || ''
      }
    }
    if (!context.vehicleId && workOrder.vehicleId) {
      const vehicle = await loadVehicle(db, tenantId, workOrder.vehicleId)
      if (vehicle) {
        variables.vehicle_plate = vehicle.licensePlate || ''
        variables.vehicle_make = vehicle.make || ''
        variables.vehicle_model = vehicle.model || ''
        variables.vehicle_year = vehicle.year?.toString() || ''
      }
    }
  }

  // Load appointment info
  if (appointment) {
    Object.assign(variables, appointmentVariables(format, appointment.scheduledDate, appointment.scheduledTime))
    variables.appointment_type = appointment.serviceName || ''
    variables.appointment_notes = appointment.notes || ''

    // Get customer and vehicle from appointment if not set
    if (!context.customerId && appointment.customerId) {
      const customer = await loadCustomer(db, tenantId, appointment.customerId)
      if (customer) {
        variables.customer_name = customer.name
        variables.customer_first_name = customer.name.split(' ')[0]
        variables.customer_phone = customer.phone || ''
        variables.customer_email = customer.email || ''
      }
    }
    if (!context.vehicleId && appointment.vehicleId) {
      const vehicle = await loadVehicle(db, tenantId, appointment.vehicleId)
      if (vehicle) {
        variables.vehicle_plate = vehicle.licensePlate || ''
        variables.vehicle_make = vehicle.make || ''
        variables.vehicle_model = vehicle.model || ''
      }
    }
  }

  // Load sale info
  if (sale) {
    variables.invoice_no = sale.invoiceNo || ''
    variables.sale_total = money(salePresentationTotal(sale.total, sale.isReturn, currency))
    variables.sale_subtotal = money(sale.subtotal)
    variables.sale_tax = money(sale.taxAmount)
    variables.sale_discount = money(sale.discountAmount)
    variables.sale_date = sale.createdAt ? format.formatCivilDate(sale.createdAt) : ''
    variables.payment_method = sale.paymentMethod || ''
    // The sale was authorized above. Use the same all-branch payment and return
    // allocations as the sales API inside the tenant transaction.
    const allocations = await readSalePaymentAllocations(
      { elevated: true }, COMPANY_SCOPE, db, tenantId, sale.id, currency,
    )
    const { totalPaid, outstanding } = saleOutstanding(roundMoney(sale.total, currency), allocations, currency)
    variables.amount_paid = money(totalPaid)
    variables.balance_due = money(outstanding)

    // Get customer from sale if not set
    if (!context.customerId && sale.customerId) {
      const customer = await loadCustomer(db, tenantId, sale.customerId)
      if (customer) {
        variables.customer_name = customer.name
        variables.customer_first_name = customer.name.split(' ')[0]
        variables.customer_phone = customer.phone || ''
        variables.customer_email = customer.email || ''
      }
    }
  }

  // Load estimate info
  if (estimate) {
    variables.estimate_no = estimate.estimateNo
    variables.estimate_status = notificationStatus(estimate.status, locale)
    variables.estimate_total = money(estimate.originalTotal)
    variables.estimate_approved_amount = money(estimate.approvedTotal)
    variables.claim_no = estimate.claimNumber || ''

    if (estimate.insuranceCompanyId) {
      const company = await loadInsuranceCompany(db, tenantId, estimate.insuranceCompanyId)
      variables.insurance_company = company?.name || ''
    }

    // Get customer and vehicle from estimate if not set
    if (!context.customerId && estimate.customerId) {
      const customer = await loadCustomer(db, tenantId, estimate.customerId)
      if (customer) {
        variables.customer_name = customer.name
        variables.customer_first_name = customer.name.split(' ')[0]
        variables.customer_phone = customer.phone || ''
        variables.customer_email = customer.email || ''
      }
    }
    if (!context.vehicleId && estimate.vehicleId) {
      const vehicle = await loadVehicle(db, tenantId, estimate.vehicleId)
      if (vehicle) {
        variables.vehicle_plate = vehicle.licensePlate || ''
        variables.vehicle_make = vehicle.make || ''
        variables.vehicle_model = vehicle.model || ''
      }
    }
  }

  // Direct values are authored by the caller and retain their original text.
  for (const [key, value] of Object.entries(context.variables ?? {})) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue
    variables[key] = value
  }
  return variables
}

// Database loaders (cached for single render)
//
// Every loader reads the row of the company that asked for the message and
// of no other: the id of a record of another company is not a record of this
// one, so it brings nothing into the message.
async function loadTenant(db: TenantDb, id: string) {
  const [result] = await db.select().from(tenants).where(eq(tenants.id, id))
  return result
}

async function loadCustomer(db: TenantDb, tenantId: string, id: string) {
  const [result] = await db.select().from(customers)
    .where(and(eq(customers.id, id), eq(customers.tenantId, tenantId)))
  return result
}

async function loadVehicle(db: TenantDb, tenantId: string, id: string) {
  const [result] = await db.select().from(vehicles)
    .where(and(eq(vehicles.id, id), eq(vehicles.tenantId, tenantId)))
  return result
}

async function loadWorkOrder(db: TenantDb, scope: BranchScope, tenantId: string, id: string) {
  const [result] = await db.select().from(workOrders)
    .where(and(
      eq(workOrders.id, id),
      eq(workOrders.tenantId, tenantId),
      branchFilter(scope, workOrders.branchId),
    ))
  return result
}

async function loadAppointment(db: TenantDb, scope: BranchScope, tenantId: string, id: string) {
  const [result] = await db.select().from(appointments)
    .where(and(
      eq(appointments.id, id),
      eq(appointments.tenantId, tenantId),
      branchFilter(scope, appointments.branchId),
    ))
  return result
}

async function loadSale(db: TenantDb, scope: BranchScope, tenantId: string, id: string) {
  const [result] = await db.select().from(sales)
    .where(and(
      eq(sales.id, id),
      eq(sales.tenantId, tenantId),
      branchFilter(scope, sales.branchId),
    ))
  return result
}

async function loadEstimate(db: TenantDb, scope: BranchScope, tenantId: string, id: string) {
  // An estimate carries no branch of its own: it belongs to the branch of its
  // stock location, so the stock locations are joined and filtered.
  const [result] = await db
    .select({
      id: insuranceEstimates.id,
      branchId: warehouses.branchId,
      estimateNo: insuranceEstimates.estimateNo,
      status: insuranceEstimates.status,
      originalTotal: insuranceEstimates.originalTotal,
      approvedTotal: insuranceEstimates.approvedTotal,
      claimNumber: insuranceEstimates.claimNumber,
      insuranceCompanyId: insuranceEstimates.insuranceCompanyId,
      customerId: insuranceEstimates.customerId,
      vehicleId: insuranceEstimates.vehicleId,
    })
    .from(insuranceEstimates)
    // The stock location is joined on the company as well as on the id: a
    // location of another company is not a location of this one, so it must
    // never widen the scope of the reader.
    .leftJoin(
      warehouses,
      and(
        eq(insuranceEstimates.warehouseId, warehouses.id),
        eq(warehouses.tenantId, tenantId),
      ),
    )
    .where(and(
      eq(insuranceEstimates.id, id),
      eq(insuranceEstimates.tenantId, tenantId),
      or(isNull(insuranceEstimates.warehouseId), isNotNull(warehouses.id)),
      warehouseBranchFilter(scope, warehouses.branchId),
    ))
  return result
}

async function loadInsuranceCompany(db: TenantDb, tenantId: string, id: string) {
  const [result] = await db.select().from(insuranceCompanies)
    .where(and(eq(insuranceCompanies.id, id), eq(insuranceCompanies.tenantId, tenantId)))
  return result
}

// Note: previewTemplate has been moved to ./preview.ts for client-side usage
// Import from '@/lib/notifications/templates/preview' for client components
