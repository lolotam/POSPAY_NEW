/**
 * The identity of a vehicle type.
 *
 * A company that seeded its own copy of the vehicle types owns two rows for
 * one type: the row of the system defaults (tenantId null) and the row of the
 * company (its own tenantId). The two rows describe one type, so the list a
 * user sees carries one entry for them, and the inspection template of the
 * system row still applies to a vehicle of the row of the company.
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
 * The key of the type a vehicle type belongs to.
 *
 * The body type is the type: a "Pickup Truck" and a "Pickup" are one type.
 * A row without a body type of its own ("other") is only the same type as
 * the row that carries the same name.
 */
export function vehicleTypeIdentityKey(type: VehicleTypeIdentity): string {
  const bodyType = type.bodyType
  if (bodyType && bodyType !== 'other') return 'body:' + bodyType
  return 'name:' + normaliseVehicleTypeName(type.name)
}

/** True when the two rows describe one vehicle type. */
export function isSameVehicleType(a: VehicleTypeIdentity, b: VehicleTypeIdentity): boolean {
  return vehicleTypeIdentityKey(a) === vehicleTypeIdentityKey(b)
}

/**
 * The vehicle types a user sees: one entry per type.
 *
 * The row of the company wins over the row of the system defaults, so the
 * name the company chose is the name on the screen. The row of the system
 * defaults stays reachable as the parent of the row of the company.
 */
export function dedupeVehicleTypes<T extends VehicleTypeIdentity>(
  types: readonly T[],
  tenantId: string,
): T[] {
  const groups = new Map<string, T[]>()
  for (const type of types) {
    const key = vehicleTypeIdentityKey(type)
    const group = groups.get(key)
    if (group) group.push(type)
    else groups.set(key, [type])
  }

  const result: T[] = []
  for (const group of groups.values()) {
    const sorted = [...group].sort((a, b) => {
      const own = Number(a.tenantId !== tenantId) - Number(b.tenantId !== tenantId)
      if (own !== 0) return own
      const active = Number(a.isActive === false) - Number(b.isActive === false)
      if (active !== 0) return active
      const name = a.name.localeCompare(b.name)
      if (name !== 0) return name
      return a.id.localeCompare(b.id)
    })
    result.push(sorted[0])
  }

  return result.sort((a, b) => {
    const name = a.name.localeCompare(b.name)
    if (name !== 0) return name
    return a.id.localeCompare(b.id)
  })
}

/**
 * The vehicle types that describe the same type as the given one.
 *
 * The row of the system defaults is the parent of the row of a company: a
 * vehicle of the row of the company takes the inspection template of the
 * parent. The parent comes first.
 */
export function equivalentVehicleTypeIds(
  type: VehicleTypeIdentity,
  candidates: readonly VehicleTypeIdentity[],
): string[] {
  return candidates
    .filter((candidate) => candidate.id !== type.id && isSameVehicleType(candidate, type))
    .sort((a, b) => {
      const system = Number(a.tenantId !== null) - Number(b.tenantId !== null)
      if (system !== 0) return system
      const name = a.name.localeCompare(b.name)
      if (name !== 0) return name
      return a.id.localeCompare(b.id)
    })
    .map((candidate) => candidate.id)
}
