/**
 * The request a vehicle inventory form sends, and the field errors it shows.
 *
 * The create route validates the body with `createVehicleInventorySchema`:
 * the make and the model travel as identifiers, and the year is a number. The
 * form keeps the chosen options as identifiers, so the body is built here from
 * what the person selected, and the same function is read by the tests that
 * post it through the schema.
 */

export interface VehicleFormState {
  stockNo: string
  makeId: string
  modelId: string
  year: string
  trim: string
  exteriorColor: string
  interiorColor: string
  vin: string
  mileage: string
  condition: string
  bodyType: string
  engine: string
  transmission: string
  fuelType: string
  drivetrain: string
  purchasePrice: string
  askingPrice: string
  minimumPrice: string
  location: string
  description: string
  status: string
}

/** The text of a field the form can refuse before it sends anything. */
export type VehicleFormField = 'makeId' | 'modelId' | 'year' | 'mileage'

export const VEHICLE_YEAR_MIN = 1900
export const VEHICLE_YEAR_MAX = 2100

const FIELD_MESSAGES: Record<string, string> = {
  makeId: 'Select a make.',
  modelId: 'Select a model.',
  year: `Enter a year between ${VEHICLE_YEAR_MIN} and ${VEHICLE_YEAR_MAX}.`,
  mileage: 'Enter the mileage as a whole number, zero or more.',
  purchasePrice: 'Enter the purchase price as a number, zero or more.',
  askingPrice: 'Enter the asking price as a number, zero or more.',
  minimumPrice: 'Enter the minimum price as a number, zero or more.',
  vin: 'The VIN is too long.',
  stockNo: 'The stock number is too long.',
}

/** The year as a whole number inside the range the route accepts, or null. */
export function parseVehicleYear(value: string): number | null {
  const trimmed = value.trim()
  if (!/^\d{4}$/.test(trimmed)) return null
  const year = Number(trimmed)
  return year >= VEHICLE_YEAR_MIN && year <= VEHICLE_YEAR_MAX ? year : null
}

/**
 * The fields the form refuses before it sends the request.
 *
 * A new vehicle needs a year (the create route requires it). An existing
 * vehicle may keep no year, because the update route accepts an omitted year;
 * a year that is typed must still be a valid one.
 */
export function validateVehicleForm(
  form: VehicleFormState,
  options: { isEdit?: boolean } = {},
): Partial<Record<VehicleFormField, string>> {
  const errors: Partial<Record<VehicleFormField, string>> = {}
  if (!form.makeId) errors.makeId = FIELD_MESSAGES.makeId
  if (!form.modelId) errors.modelId = FIELD_MESSAGES.modelId
  const yearText = form.year.trim()
  if (parseVehicleYear(form.year) === null && !(options.isEdit && yearText === '')) {
    errors.year = FIELD_MESSAGES.year
  }
  const mileageText = form.mileage.trim()
  if (mileageText !== '' && !/^\d+$/.test(mileageText)) errors.mileage = FIELD_MESSAGES.mileage
  return errors
}

/**
 * The body of the create and the update request.
 *
 * The make and the model go as identifiers; the names are not part of the
 * contract. An empty optional field goes as `null`, which the route reads as
 * absent.
 */
export function buildVehiclePayload(form: VehicleFormState): Record<string, unknown> {
  return {
    stockNo: form.stockNo || null,
    makeId: form.makeId || null,
    modelId: form.modelId || null,
    year: parseVehicleYear(form.year),
    trim: form.trim || null,
    exteriorColor: form.exteriorColor || null,
    interiorColor: form.interiorColor || null,
    vin: form.vin || null,
    mileage: form.mileage.trim() ? parseInt(form.mileage, 10) : null,
    condition: form.condition,
    bodyType: form.bodyType || null,
    engineType: form.engine || null,
    transmission: form.transmission || null,
    fuelType: form.fuelType || null,
    drivetrain: form.drivetrain || null,
    purchasePrice: form.purchasePrice ? parseFloat(form.purchasePrice) : null,
    askingPrice: form.askingPrice ? parseFloat(form.askingPrice) : null,
    minimumPrice: form.minimumPrice ? parseFloat(form.minimumPrice) : null,
    location: form.location || null,
    description: form.description || null,
    status: form.status,
  }
}

interface RefusedField {
  field?: unknown
  message?: unknown
}

/**
 * The field errors of a refused request.
 *
 * The route answers `{ error, details: [{ field, message }] }`. Each field is
 * shown next to its input with the message of the form, and a field the form
 * has no message for keeps the message of the route.
 */
export function vehicleFieldErrors(body: unknown): Record<string, string> {
  const details = (body as { details?: unknown } | null)?.details
  if (!Array.isArray(details)) return {}

  const errors: Record<string, string> = {}
  for (const item of details as RefusedField[]) {
    if (typeof item?.field !== 'string' || item.field === '') continue
    if (errors[item.field]) continue
    errors[item.field] =
      FIELD_MESSAGES[item.field] ??
      (typeof item.message === 'string' && item.message ? `${item.field}: ${item.message}` : item.field)
  }
  return errors
}
