/**
 * The business type of a company, as the screens and the routes read it.
 *
 * The value is the one of the column `tenants.business_type` of the company,
 * and it decides which parts of the product the company has. A feature that
 * belongs to one business type is offered to that business type only: the
 * sidebar hides it, the page answers "not found" and the route answers "not
 * found", so a company of another type never learns that the feature exists.
 */

/** The business type of a salon. */
export const SALON_BUSINESS_TYPE = 'salon'

/**
 * True when the company is a salon.
 *
 * An absent or an unknown value is not a salon: the features of a salon are
 * closed by default, and a company opens them by choosing the salon as its
 * business type.
 */
export function isSalonBusinessType(businessType?: string | null): boolean {
  return businessType === SALON_BUSINESS_TYPE
}

/**
 * The business types that own the module of the service center: the work
 * orders, the appointments, the service types and the vehicles.
 *
 * A company of another business type does not own the module, so the screens
 * of the module answer "not found" and the routes of the module answer "not
 * found": the salon, the retail store and the restaurant never learn that the
 * module exists.
 */
export const SERVICE_BUSINESS_TYPES = ['auto_service', 'dealership'] as const

/**
 * True when the company owns the module of the service center.
 *
 * An absent or an unknown value is not a service company: the module is
 * closed by default, and a company opens it by choosing the auto service or
 * the dealership as its business type.
 */
export function isServiceCapableBusinessType(businessType?: string | null): boolean {
  return SERVICE_BUSINESS_TYPES.includes(
    businessType as (typeof SERVICE_BUSINESS_TYPES)[number],
  )
}
