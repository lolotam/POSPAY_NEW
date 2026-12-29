import { z } from 'zod'

// Request bodies of the PosPayServices v1 bridge contract (037-E2 T034/T035;
// e2e/tests/mobile/services-vehicles-fixture.ts). The plugin posts
// { action, input } where input carries every method argument except the
// bridge version; state posts {}.
//
// The refusal codes of the fixture are part of the contract, so several fields
// stay unknown here and are judged in the service: a wrong expectedVersion, a
// wrong expectedUpdatedAt, a wrong status or a wrong appointment action is the
// 409 of the concurrency or transition rule (APPOINTMENT_CHANGED,
// WORK_ORDER_CHANGED, VEHICLE_CHANGED, INVALID_STATE), never the 400 of a
// failed body parse. A money amount of the wrong shape is INVALID_REQUEST.
// Record references are plain strings: an unmatched reference is NOT_FOUND or
// INVALID_REQUEST exactly as the bridge answers it.

/** The contract money shape: up to six integer digits with exactly three fractional digits (KWD). */
export const MOBILE_SERVICES_MONEY = /^\d{1,6}\.\d{3}$/

export const mobileServicesActionNames = [
  'state',
  'appointmentCreate', 'appointmentUpdate', 'appointmentStatus',
  'serviceInvoice', 'productSale',
  'workOrderCreate', 'workOrderUpdate', 'workOrderInvoice',
  'vehicleCreate', 'vehicleUpdate', 'vehicleSale',
] as const

export type MobileServicesAction = (typeof mobileServicesActionNames)[number]

export const mobileServicesBodySchema = z.strictObject({
  action: z.enum(mobileServicesActionNames),
  input: z.unknown(),
})

export const mobileServicesStateInputSchema = z.strictObject({})

export const mobileServicesAppointmentCreateInputSchema = z.strictObject({
  customerId: z.string().max(100),
  staffUserId: z.string().max(100),
  serviceItemIds: z.array(z.string().max(100)).min(1).max(50),
  scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  scheduledTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
})

export const mobileServicesAppointmentUpdateInputSchema = z.strictObject({
  appointmentId: z.string().max(100),
  // Judged in the service: a version that is not the stored one is
  // APPOINTMENT_CHANGED, not a bad request.
  expectedVersion: z.unknown(),
  staffUserId: z.string().max(100).optional(),
  serviceItemIds: z.array(z.string().max(100)).min(1).max(50).optional(),
  scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  scheduledTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
})

export const mobileServicesAppointmentStatusInputSchema = z.strictObject({
  appointmentId: z.string().max(100),
  expectedVersion: z.unknown(),
  // Judged in the service: a step outside the lifecycle is APPOINTMENT_CHANGED.
  action: z.unknown(),
})

export const mobileServicesServiceInvoiceInputSchema = z.strictObject({
  appointmentId: z.string().max(100),
  lines: z.array(z.strictObject({
    itemId: z.string().max(100),
    quantity: z.number().int().min(1).max(999),
    performers: z.array(z.strictObject({
      userId: z.string().max(100),
      shareBps: z.unknown(),
    })).max(10).optional(),
  })).min(1).max(50),
})

export const mobileServicesProductSaleInputSchema = z.strictObject({
  lines: z.array(z.strictObject({
    itemId: z.string().max(100),
    quantity: z.number().int().min(1).max(999),
  })).min(1).max(50),
  customerId: z.string().max(100).optional(),
})

export const mobileServicesWorkOrderCreateInputSchema = z.strictObject({
  customerId: z.string().max(100),
  vehicleId: z.string().max(100),
  odometerIn: z.unknown(),
  complaint: z.string().max(2000).optional(),
  services: z.array(z.strictObject({
    description: z.string().max(500),
    // Judged in the service: hours must be a positive number and the rate a
    // money string of the currency.
    hours: z.unknown(),
    rate: z.unknown(),
  })).max(50).optional(),
  parts: z.array(z.strictObject({
    itemId: z.string().max(100),
    quantity: z.unknown(),
    unitPrice: z.unknown(),
  })).max(50).optional(),
})

export const mobileServicesWorkOrderUpdateInputSchema = z.strictObject({
  workOrderId: z.string().max(100),
  expectedUpdatedAt: z.unknown(),
  // Judged in the service: a status outside the transition map is INVALID_STATE.
  status: z.unknown(),
})

export const mobileServicesWorkOrderInvoiceInputSchema = z.strictObject({
  workOrderId: z.string().max(100),
  expectedUpdatedAt: z.unknown(),
})

export const mobileServicesVehicleCreateInputSchema = z.strictObject({
  customerId: z.string().max(100),
  make: z.string().max(100),
  model: z.string().max(100),
  year: z.unknown(),
  vin: z.string().max(50).optional(),
  licensePlate: z.string().max(20).optional(),
})

export const mobileServicesVehicleUpdateInputSchema = z.strictObject({
  vehicleId: z.string().max(100),
  expectedUpdatedAt: z.unknown(),
  make: z.string().max(100).optional(),
  model: z.string().max(100).optional(),
  year: z.unknown().optional(),
  vin: z.string().max(50).optional(),
  licensePlate: z.string().max(20).optional(),
})

export const mobileServicesVehicleSaleInputSchema = z.strictObject({
  vehicleInventoryId: z.string().max(100),
  customerId: z.string().max(100),
  askingPrice: z.unknown(),
  attemptId: z.unknown(),
})

export const MOBILE_SERVICES_INPUT_SCHEMAS = {
  state: mobileServicesStateInputSchema,
  appointmentCreate: mobileServicesAppointmentCreateInputSchema,
  appointmentUpdate: mobileServicesAppointmentUpdateInputSchema,
  appointmentStatus: mobileServicesAppointmentStatusInputSchema,
  serviceInvoice: mobileServicesServiceInvoiceInputSchema,
  productSale: mobileServicesProductSaleInputSchema,
  workOrderCreate: mobileServicesWorkOrderCreateInputSchema,
  workOrderUpdate: mobileServicesWorkOrderUpdateInputSchema,
  workOrderInvoice: mobileServicesWorkOrderInvoiceInputSchema,
  vehicleCreate: mobileServicesVehicleCreateInputSchema,
  vehicleUpdate: mobileServicesVehicleUpdateInputSchema,
  vehicleSale: mobileServicesVehicleSaleInputSchema,
} as const satisfies Record<MobileServicesAction, z.ZodTypeAny>

export type MobileServicesInputMap = {
  [Action in MobileServicesAction]: z.output<(typeof MOBILE_SERVICES_INPUT_SCHEMAS)[Action]>
}
