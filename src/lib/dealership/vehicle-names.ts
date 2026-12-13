/**
 * The names of a vehicle are not columns of the inventory.
 *
 * Since PR #182 the row of `vehicle_inventory` carries `make_id` and
 * `model_id`, and the names live in `vehicle_makes` and `vehicle_models`.
 * Every route that returns a vehicle joins the names and returns them twice:
 * under `makeName`/`modelName` (the joined columns) and under
 * `make`/`model` (the names the screens read). A name that is unknown is
 * null, never the string "undefined".
 */

export interface VehicleNameRow {
  make?: unknown
  model?: unknown
  makeName?: unknown
  modelName?: unknown
  vehicleMake?: unknown
  vehicleModel?: unknown
  vehicleMakeName?: unknown
  vehicleModelName?: unknown
}

export interface VehicleNames {
  make: string | null
  model: string | null
}

/** The first text of the values that is not empty. */
function firstText(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value !== 'string') continue
    const text = value.trim()
    if (text) return text
  }
  return null
}

/**
 * The make and the model of a vehicle, read from a row that carries the joined
 * names under any of the known keys. The name is null when it is unknown.
 */
export function resolveVehicleNames(row: VehicleNameRow): VehicleNames {
  return {
    make: firstText(row.make, row.makeName, row.vehicleMake, row.vehicleMakeName),
    model: firstText(row.model, row.modelName, row.vehicleModel, row.vehicleModelName),
  }
}

/**
 * The names of a vehicle as the routes return them: the joined columns
 * (`makeName`/`modelName`) and the names the screens read (`make`/`model`).
 */
export function vehicleNameFields(
  row: VehicleNameRow
): VehicleNames & { makeName: string | null; modelName: string | null } {
  const { make, model } = resolveVehicleNames(row)
  return { make, model, makeName: make, modelName: model }
}

/**
 * The names of a vehicle that was read together with its make and its model
 * (the relational query of the routes that embed a vehicle).
 */
export function vehicleNamesFromRelations(vehicle: {
  make?: { name?: string | null } | null
  model?: { name?: string | null } | null
}): VehicleNames & { makeName: string | null; modelName: string | null } {
  return vehicleNameFields({
    makeName: vehicle.make?.name ?? null,
    modelName: vehicle.model?.name ?? null,
  })
}

export interface VehicleLabelSource extends VehicleNameRow {
  year?: number | null
  stockNo?: string | null
}

/**
 * The name of a vehicle for a screen: the make and the model, or the stock
 * number, or the year. It is never empty and never "undefined".
 */
export function vehicleLabel(vehicle: VehicleLabelSource): string {
  const { make, model } = resolveVehicleNames(vehicle)
  const name = [make, model].filter(Boolean).join(' ')
  if (name) return name
  if (typeof vehicle.stockNo === 'string' && vehicle.stockNo.trim()) return vehicle.stockNo.trim()
  if (vehicle.year) return String(vehicle.year)
  return 'Vehicle'
}

/**
 * The title of a vehicle in a list: the make and the model, or the stock
 * number. It is empty when neither is known.
 */
export function vehicleTitle(vehicle: VehicleLabelSource): string {
  const { make, model } = resolveVehicleNames(vehicle)
  const name = [make, model].filter(Boolean).join(' ')
  if (name) return name
  if (typeof vehicle.stockNo === 'string' && vehicle.stockNo.trim()) return vehicle.stockNo.trim()
  return ''
}

/** The name of a vehicle in a list: the year, the make and the model. */
export function vehicleListLabel(vehicle: VehicleLabelSource): string {
  const { make, model } = resolveVehicleNames(vehicle)
  const parts: string[] = []
  if (vehicle.year) parts.push(String(vehicle.year))
  if (make) parts.push(make)
  if (model) parts.push(model)
  if (parts.length > 0) return parts.join(' ')
  return vehicleLabel(vehicle)
}
