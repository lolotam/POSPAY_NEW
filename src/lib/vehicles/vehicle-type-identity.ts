/**
 * The identity of a vehicle type.
 *
 * A company that seeded its own copy of the vehicle types owns two rows for
 * one type: the row of the system defaults (tenantId null) and the row of the
 * company (its own tenantId). The two rows describe one type, so the list a
 * user sees carries one entry for them, and the inspection template of the
 * system row still applies to a vehicle of the row of the company.
 *
 * Two rows of the same company are never one type: a company may own a
 * "Compact SUV" and a "Full-size SUV", and both stay on the screen.
 */

/** The fields that tell one vehicle type from another. */
export interface VehicleTypeIdentity {
  id: string
  tenantId: string | null
  name: string
  bodyType: string | null
  isActive?: boolean | null
}

/** The name of a vehicle type without its punctuation and its case. */
export function normaliseVehicleTypeName(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '')
}

/**
 * The names that mean one type, written the way the market writes them.
 *
 * The name is the identity of a type. The pairs below are the only names the
 * product merges: a name that is not in this table is only the same name.
 */
const VEHICLE_TYPE_NAME_ALIASES: Record<string, string> = {
  pickuptruck: 'pickup',
  stationwagon: 'wagon',
}

/** The name of a type in the one spelling the product knows. */
export function canonicalVehicleTypeName(name: string): string {
  const normalised = normaliseVehicleTypeName(name)
  return VEHICLE_TYPE_NAME_ALIASES[normalised] ?? normalised
}

/** The key of the name of a type: the one spelling the product knows. */
export function vehicleTypeIdentityKey(type: VehicleTypeIdentity): string {
  return canonicalVehicleTypeName(type.name)
}

/** True when the row is a row of the system defaults. */
export function isSystemVehicleType(type: VehicleTypeIdentity): boolean {
  return type.tenantId === null
}

/**
 * True when the two rows describe one vehicle type.
 *
 * Only a row of the company and a row of the system defaults can be one type:
 * two rows of the same company are two types, whatever their body type says.
 */
export function isSameVehicleType(a: VehicleTypeIdentity, b: VehicleTypeIdentity): boolean {
  if (isSystemVehicleType(a) === isSystemVehicleType(b)) return false
  return canonicalVehicleTypeName(a.name) === canonicalVehicleTypeName(b.name)
}

/** The rows in the order the list shows them. */
function byName(a: VehicleTypeIdentity, b: VehicleTypeIdentity): number {
  const name = a.name.localeCompare(b.name)
  if (name !== 0) return name
  return a.id.localeCompare(b.id)
}

/**
 * The vehicle types a user sees: one entry per type.
 *
 * The row of the company replaces the row of the system defaults it copies,
 * so the name the company chose is the name on the screen. A row of the
 * system defaults that no row of the company copies stays on the screen, and
 * two rows of the company never hide each other.
 */
export function dedupeVehicleTypes<T extends VehicleTypeIdentity>(
  types: readonly T[],
  tenantId: string,
): T[] {
  const company = types.filter((type) => type.tenantId === tenantId)
  const system = types.filter((type) => isSystemVehicleType(type))
  const others = types.filter(
    (type) => type.tenantId !== tenantId && !isSystemVehicleType(type),
  )

  const shadowed = new Set<string>()
  for (const companyType of company) {
    for (const systemType of system) {
      if (isSameVehicleType(companyType, systemType)) shadowed.add(systemType.id)
    }
  }

  return [
    ...company,
    ...system.filter((type) => !shadowed.has(type.id)),
    ...others,
  ].sort(byName)
}

/**
 * The vehicle types that describe the same type as the given one.
 *
 * The parent of a row of the company is the row of the system defaults that
 * carries the same name: a vehicle of the row of the company takes the
 * inspection template of that parent.
 */
export function equivalentVehicleTypeIds(
  type: VehicleTypeIdentity,
  candidates: readonly VehicleTypeIdentity[],
): string[] {
  return candidates
    .filter(
      (candidate) =>
        candidate.id !== type.id &&
        isSystemVehicleType(candidate) &&
        isSameVehicleType(candidate, type),
    )
    .map((candidate) => candidate.id)
}
