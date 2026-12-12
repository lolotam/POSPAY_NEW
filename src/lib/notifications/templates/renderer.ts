import { db } from '@/lib/db'
import { and, eq } from 'drizzle-orm'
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
} from '@/lib/db/schema'
import { formatCurrencyWithSymbol } from '@/lib/utils/currency'
import { DEFAULT_CURRENCY_CODE } from '@/lib/money/currencies'
import { branchFilter, warehouseBranchFilter, type BranchScope } from '@/lib/branches/scope'
import { substituteTemplate } from './substitute'
import { DEFAULT_LOCALE, type AppLocale } from '@/i18n/config'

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
  // True when the template is an HTML document: the values that are put into
  // it are escaped, so a name that carries tags stays a name. The values of
  // a text message are never escaped.
  escapeHtml?: boolean
}

/**
 * Render a template string with the given context
 *
 * Station 1.9b, B5: the reader takes the scope of the person and the rows it
 * reads are filtered by the branch they carry. This module is a system path:
 * it runs for the company, so its callers pass COMPANY_SCOPE by name.
 */
export async function renderTemplate(scope: BranchScope, template: string, context: RenderContext): Promise<string> {
  // Build the variables object from context
  const variables = await buildVariables(scope, context)

  // Replace all {{variable_name}} placeholders. The rule is the one of the
  // sample preview of the editor: a tag without a value keeps its tag. The
  // values of an HTML document are escaped; the values of a text message are
  // not.
  return substituteTemplate(template, variables, { escapeHtml: context.escapeHtml === true })
}

/**
 * Build variables object from context
 */
async function buildVariables(scope: BranchScope, context: RenderContext): Promise<Record<string, string>> {
  const variables: Record<string, string> = {}

  // The language of the fragments the product composes inside the message.
  const locale = context.locale ?? DEFAULT_LOCALE

  // Start with any directly provided variables. The copy is made one key at a
  // time, and the keys that name the prototype of the object are refused: a
  // variable named `__proto__` must never change the prototype of the map of
  // the variables.
  if (context.variables) {
    for (const [key, value] of Object.entries(context.variables)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue
      variables[key] = value
    }
  }

  // Add date/time variables
  const now = context.now ?? new Date()
  variables.current_date = formatDate(now, locale)
  variables.current_time = formatTime(now, locale)
  variables.current_year = now.getFullYear().toString()

  // Load tenant (business) info
  const tenant = await loadTenant(context.tenantId)
  const currency = tenant?.currency || DEFAULT_CURRENCY_CODE
  if (tenant) {
    variables.business_name = tenant.name
    variables.business_phone = tenant.phone || ''
    variables.business_email = tenant.email || ''
    variables.business_address = tenant.address || ''
  }

  // Load customer info
  if (context.customerId) {
    const customer = await loadCustomer(context.tenantId, context.customerId)
    if (customer) {
      variables.customer_name = customer.name
      variables.customer_first_name = customer.name.split(' ')[0]
      variables.customer_phone = customer.phone || ''
      variables.customer_email = customer.email || ''
    }
  }

  // Load vehicle info
  if (context.vehicleId) {
    const vehicle = await loadVehicle(context.tenantId, context.vehicleId)
    if (vehicle) {
      variables.vehicle_plate = vehicle.licensePlate || ''
      variables.vehicle_make = vehicle.make || ''
      variables.vehicle_model = vehicle.model || ''
      variables.vehicle_year = vehicle.year?.toString() || ''
      variables.vehicle_color = vehicle.color || ''
      variables.vehicle_vin = vehicle.vin || ''

      // If we don't have customer yet, get from vehicle
      if (!context.customerId && vehicle.customerId) {
        const customer = await loadCustomer(context.tenantId, vehicle.customerId)
        if (customer) {
          variables.customer_name = customer.name
          variables.customer_first_name = customer.name.split(' ')[0]
          variables.customer_phone = customer.phone || ''
          variables.customer_email = customer.email || ''
        }
      }
    }
  }

  // Load work order info
  if (context.workOrderId) {
    const workOrder = await loadWorkOrder(scope, context.tenantId, context.workOrderId)
    if (workOrder) {
      variables.work_order_no = workOrder.orderNo
      variables.work_order_status = formatStatus(workOrder.status, locale)
      variables.work_order_total = formatCurrencyWithSymbol(parseFloat(workOrder.total || '0'), currency)
      variables.work_order_date = workOrder.createdAt ? formatDate(workOrder.createdAt, locale) : ''
      variables.work_order_notes = workOrder.customerComplaint || ''

      // Get customer and vehicle from work order if not set
      if (!context.customerId && workOrder.customerId) {
        const customer = await loadCustomer(context.tenantId, workOrder.customerId)
        if (customer) {
          variables.customer_name = customer.name
          variables.customer_first_name = customer.name.split(' ')[0]
          variables.customer_phone = customer.phone || ''
          variables.customer_email = customer.email || ''
        }
      }
      if (!context.vehicleId && workOrder.vehicleId) {
        const vehicle = await loadVehicle(context.tenantId, workOrder.vehicleId)
        if (vehicle) {
          variables.vehicle_plate = vehicle.licensePlate || ''
          variables.vehicle_make = vehicle.make || ''
          variables.vehicle_model = vehicle.model || ''
          variables.vehicle_year = vehicle.year?.toString() || ''
        }
      }
    }
  }

  // Load appointment info
  if (context.appointmentId) {
    const appointment = await loadAppointment(scope, context.tenantId, context.appointmentId)
    if (appointment) {
      variables.appointment_date = appointment.scheduledDate ? formatDate(new Date(appointment.scheduledDate), locale) : ''
      variables.appointment_time = appointment.scheduledTime ? formatTime12h(appointment.scheduledTime, locale) : ''
      variables.appointment_datetime = appointment.scheduledDate && appointment.scheduledTime
        ? `${formatDate(new Date(appointment.scheduledDate), locale)} ${atWordOf(locale)} ${formatTime12h(appointment.scheduledTime, locale)}`
        : ''
      variables.appointment_type = appointment.serviceName || ''
      variables.appointment_notes = appointment.notes || ''

      // Get customer and vehicle from appointment if not set
      if (!context.customerId && appointment.customerId) {
        const customer = await loadCustomer(context.tenantId, appointment.customerId)
        if (customer) {
          variables.customer_name = customer.name
          variables.customer_first_name = customer.name.split(' ')[0]
          variables.customer_phone = customer.phone || ''
          variables.customer_email = customer.email || ''
        }
      }
      if (!context.vehicleId && appointment.vehicleId) {
        const vehicle = await loadVehicle(context.tenantId, appointment.vehicleId)
        if (vehicle) {
          variables.vehicle_plate = vehicle.licensePlate || ''
          variables.vehicle_make = vehicle.make || ''
          variables.vehicle_model = vehicle.model || ''
        }
      }
    }
  }

  // Load sale info
  if (context.saleId) {
    const sale = await loadSale(scope, context.tenantId, context.saleId)
    if (sale) {
      variables.invoice_no = sale.invoiceNo || ''
      variables.sale_total = formatCurrencyWithSymbol(parseFloat(sale.total || '0'), currency)
      variables.sale_subtotal = formatCurrencyWithSymbol(parseFloat(sale.subtotal || '0'), currency)
      variables.sale_tax = formatCurrencyWithSymbol(parseFloat(sale.taxAmount || '0'), currency)
      variables.sale_discount = formatCurrencyWithSymbol(parseFloat(sale.discountAmount || '0'), currency)
      variables.sale_date = sale.createdAt ? formatDate(sale.createdAt, locale) : ''
      variables.payment_method = sale.paymentMethod || ''
      variables.amount_paid = formatCurrencyWithSymbol(parseFloat(sale.paidAmount || '0'), currency)
      variables.balance_due = formatCurrencyWithSymbol(
        parseFloat(sale.total || '0') - parseFloat(sale.paidAmount || '0'),
        currency
      )

      // Get customer from sale if not set
      if (!context.customerId && sale.customerId) {
        const customer = await loadCustomer(context.tenantId, sale.customerId)
        if (customer) {
          variables.customer_name = customer.name
          variables.customer_first_name = customer.name.split(' ')[0]
          variables.customer_phone = customer.phone || ''
          variables.customer_email = customer.email || ''
        }
      }
    }
  }

  // Load estimate info
  if (context.estimateId) {
    const estimate = await loadEstimate(scope, context.tenantId, context.estimateId)
    if (estimate) {
      variables.estimate_no = estimate.estimateNo
      variables.estimate_status = formatStatus(estimate.status, locale)
      variables.estimate_total = formatCurrencyWithSymbol(parseFloat(estimate.originalTotal || '0'), currency)
      variables.estimate_approved_amount = formatCurrencyWithSymbol(parseFloat(estimate.approvedTotal || '0'), currency)
      variables.claim_no = estimate.claimNumber || ''

      if (estimate.insuranceCompanyId) {
        const company = await loadInsuranceCompany(context.tenantId, estimate.insuranceCompanyId)
        variables.insurance_company = company?.name || ''
      }

      // Get customer and vehicle from estimate if not set
      if (!context.customerId && estimate.customerId) {
        const customer = await loadCustomer(context.tenantId, estimate.customerId)
        if (customer) {
          variables.customer_name = customer.name
          variables.customer_first_name = customer.name.split(' ')[0]
          variables.customer_phone = customer.phone || ''
          variables.customer_email = customer.email || ''
        }
      }
      if (!context.vehicleId && estimate.vehicleId) {
        const vehicle = await loadVehicle(context.tenantId, estimate.vehicleId)
        if (vehicle) {
          variables.vehicle_plate = vehicle.licensePlate || ''
          variables.vehicle_make = vehicle.make || ''
          variables.vehicle_model = vehicle.model || ''
        }
      }
    }
  }

  return variables
}

// Database loaders (cached for single render)
//
// Every loader reads the row of the company that asked for the message and
// of no other: the id of a record of another company is not a record of this
// one, so it brings nothing into the message.
async function loadTenant(id: string) {
  const [result] = await db.select().from(tenants).where(eq(tenants.id, id))
  return result
}

async function loadCustomer(tenantId: string, id: string) {
  const [result] = await db.select().from(customers)
    .where(and(eq(customers.id, id), eq(customers.tenantId, tenantId)))
  return result
}

async function loadVehicle(tenantId: string, id: string) {
  const [result] = await db.select().from(vehicles)
    .where(and(eq(vehicles.id, id), eq(vehicles.tenantId, tenantId)))
  return result
}

async function loadWorkOrder(scope: BranchScope, tenantId: string, id: string) {
  const [result] = await db.select().from(workOrders)
    .where(and(
      eq(workOrders.id, id),
      eq(workOrders.tenantId, tenantId),
      branchFilter(scope, workOrders.branchId),
    ))
  return result
}

async function loadAppointment(scope: BranchScope, tenantId: string, id: string) {
  const [result] = await db.select().from(appointments)
    .where(and(
      eq(appointments.id, id),
      eq(appointments.tenantId, tenantId),
      branchFilter(scope, appointments.branchId),
    ))
  return result
}

async function loadSale(scope: BranchScope, tenantId: string, id: string) {
  const [result] = await db.select().from(sales)
    .where(and(
      eq(sales.id, id),
      eq(sales.tenantId, tenantId),
      branchFilter(scope, sales.branchId),
    ))
  return result
}

async function loadEstimate(scope: BranchScope, tenantId: string, id: string) {
  // An estimate carries no branch of its own: it belongs to the branch of its
  // stock location, so the stock locations are joined and filtered.
  const [result] = await db
    .select({
      id: insuranceEstimates.id,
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
      warehouseBranchFilter(scope, warehouses.branchId),
    ))
  return result
}

async function loadInsuranceCompany(tenantId: string, id: string) {
  const [result] = await db.select().from(insuranceCompanies)
    .where(and(eq(insuranceCompanies.id, id), eq(insuranceCompanies.tenantId, tenantId)))
  return result
}

// Formatters
//
// The fragments the product composes inside a message are written in the
// language of the recipient. The English formats are the ones the messages
// always used; the Arabic ones are the formats of the Arabic language, with
// Latin digits, as the product decided.
const DATE_TAGS: Record<AppLocale, string> = {
  ar: 'ar-KW-u-nu-latn',
  en: 'en-GB',
}

const TIME_TAGS: Record<AppLocale, string> = {
  ar: 'ar-KW-u-nu-latn',
  en: 'en-US',
}

function formatDate(date: Date, locale: AppLocale): string {
  return date.toLocaleDateString(DATE_TAGS[locale], {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

function formatTime(date: Date, locale: AppLocale): string {
  return date.toLocaleTimeString(TIME_TAGS[locale], {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })
}

function formatTime12h(time: string, locale: AppLocale): string {
  // Convert HH:mm to 12h format
  const [hours, minutes] = time.split(':').map(Number)
  if (locale === 'ar') {
    const period = hours >= 12 ? 'م' : 'ص'
    const hour12 = hours % 12 || 12
    return `${hour12}:${minutes.toString().padStart(2, '0')} ${period}`
  }
  const period = hours >= 12 ? 'PM' : 'AM'
  const hour12 = hours % 12 || 12
  return `${hour12}:${minutes.toString().padStart(2, '0')} ${period}`
}

/** The word that joins a date and a time. */
function atWordOf(locale: AppLocale): string {
  return locale === 'ar' ? 'الساعة' : 'at'
}

/**
 * The caption of a state, in the language of the recipient.
 *
 * The states the product knows have their own caption in both languages. A
 * state the product does not know keeps the words of the record, so nothing
 * is guessed.
 */
const STATUS_LABELS: Record<AppLocale, Record<string, string>> = {
  ar: {
    draft: 'مسودة',
    confirmed: 'مؤكد',
    in_progress: 'قيد التنفيذ',
    completed: 'مكتمل',
    invoiced: 'تم الفوترة',
    cancelled: 'ملغى',
    submitted: 'مُرسل',
    under_review: 'قيد المراجعة',
    approved: 'معتمد',
    partially_approved: 'معتمد جزئيًا',
    rejected: 'مرفوض',
    work_order_created: 'تم إنشاء أمر عمل',
    scheduled: 'مجدول',
    arrived: 'وصل',
    no_show: 'لم يحضر',
    pending: 'قيد الانتظار',
    sent: 'أُرسل',
    delivered: 'تم التسليم',
    failed: 'فشل',
  },
  en: {
    draft: 'Draft',
    confirmed: 'Confirmed',
    in_progress: 'In Progress',
    completed: 'Completed',
    invoiced: 'Invoiced',
    cancelled: 'Cancelled',
    submitted: 'Submitted',
    under_review: 'Under Review',
    approved: 'Approved',
    partially_approved: 'Partially Approved',
    rejected: 'Rejected',
    work_order_created: 'Work Order Created',
    scheduled: 'Scheduled',
    arrived: 'Arrived',
    no_show: 'No Show',
    pending: 'Pending',
    sent: 'Sent',
    delivered: 'Delivered',
    failed: 'Failed',
  },
}

function formatStatus(status: string, locale: AppLocale): string {
  const known = STATUS_LABELS[locale][status]
  if (known) return known

  return status
    .split('_')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}

// Note: previewTemplate has been moved to ./preview.ts for client-side usage
// Import from '@/lib/notifications/templates/preview' for client components
