/**
 * The identity of a vehicle type (review round 1, P1-1).
 *
 * The name of a type is its identity: a row of the company and a row of the
 * system defaults that carry the same name are one type, and two rows of the
 * same company are two types, whatever their body type says. A company that
 * owns a "Compact SUV" and a "Full-size SUV" keeps both on the screen, and
 * the body type never merges them.
 */

import {
  canonicalVehicleTypeName,
  dedupeVehicleTypes,
  equivalentVehicleTypeIds,
  isSameVehicleType,
  normaliseVehicleTypeName,
  vehicleTypeIdentityKey,
  type VehicleTypeIdentity,
} from '@/lib/vehicles/vehicle-type-identity'

const TENANT = '0a000000-0000-4000-8000-000000000001'

function typeOf(overrides: Partial<VehicleTypeIdentity> & { id: string }): VehicleTypeIdentity {
  return {
    tenantId: null,
    name: 'Sedan',
    bodyType: 'sedan',
    isActive: true,
    ...overrides,
  }
}

describe('the identity of a vehicle type', () => {
  it('reads the name without its punctuation and its case', () => {
    expect(normaliseVehicleTypeName('Three-Wheeler')).toBe('threewheeler')
    expect(normaliseVehicleTypeName('Three Wheeler')).toBe('threewheeler')
    expect(normaliseVehicleTypeName('Station Wagon')).toBe('stationwagon')
  })

  it('knows the names the market writes in two ways', () => {
    expect(canonicalVehicleTypeName('Pickup Truck')).toBe('pickup')
    expect(canonicalVehicleTypeName('Pickup')).toBe('pickup')
    expect(canonicalVehicleTypeName('Station Wagon')).toBe('wagon')
    expect(canonicalVehicleTypeName('Wagon')).toBe('wagon')
    // A name the market does not write in two ways is only itself.
    expect(canonicalVehicleTypeName('Compact SUV')).toBe('compactsuv')
    expect(canonicalVehicleTypeName('Full-size SUV')).toBe('fullsizesuv')
  })

  it('reads the identity of a type from its name, never from its body type', () => {
    expect(vehicleTypeIdentityKey(typeOf({ id: 'a' }))).toBe('sedan')
    expect(
      vehicleTypeIdentityKey(typeOf({ id: 'b', bodyType: 'other', name: 'Classic' })),
    ).toBe('classic')
    // Two types of the same body type are two types.
    expect(
      vehicleTypeIdentityKey(typeOf({ id: 'c', bodyType: 'suv', name: 'Compact SUV' })),
    ).not.toBe(
      vehicleTypeIdentityKey(typeOf({ id: 'd', bodyType: 'suv', name: 'Full-size SUV' })),
    )
  })

  it('reads the copy of a company and the row of the system defaults as one type', () => {
    expect(
      isSameVehicleType(
        typeOf({ id: 'company', tenantId: TENANT, name: 'Sedan' }),
        typeOf({ id: 'system', name: 'Sedan' }),
      ),
    ).toBe(true)
    expect(
      isSameVehicleType(
        typeOf({ id: 'company', tenantId: TENANT, name: 'Pickup Truck', bodyType: 'pickup' }),
        typeOf({ id: 'system', name: 'Pickup', bodyType: 'pickup' }),
      ),
    ).toBe(true)
    expect(
      isSameVehicleType(
        typeOf({ id: 'company', tenantId: TENANT, name: 'Station Wagon', bodyType: 'wagon' }),
        typeOf({ id: 'system', name: 'Wagon', bodyType: 'wagon' }),
      ),
    ).toBe(true)
  })

  it('keeps two rows of the same company apart', () => {
    // Two types of the same company are two types, even when they carry the
    // same name and the same body type.
    expect(
      isSameVehicleType(
        typeOf({ id: 'a', tenantId: TENANT, name: 'Classic', bodyType: 'other' }),
        typeOf({ id: 'b', tenantId: TENANT, name: 'Classic', bodyType: 'other' }),
      ),
    ).toBe(false)
    // Two rows of the system defaults are two types as well.
    expect(
      isSameVehicleType(
        typeOf({ id: 'a', name: 'Sedan' }),
        typeOf({ id: 'b', name: 'Sedan' }),
      ),
    ).toBe(false)
  })

  it('never merges two types of a company because of their body type', () => {
    expect(
      isSameVehicleType(
        typeOf({ id: 'a', tenantId: TENANT, name: 'Compact SUV', bodyType: 'suv' }),
        typeOf({ id: 'b', tenantId: TENANT, name: 'Full-size SUV', bodyType: 'suv' }),
      ),
    ).toBe(false)
  })

  it('keeps two different types apart', () => {
    expect(
      isSameVehicleType(
        typeOf({ id: 'a', name: 'SUV', bodyType: 'suv' }),
        typeOf({ id: 'b', name: 'Van', bodyType: 'van' }),
      ),
    ).toBe(false)
    expect(
      isSameVehicleType(
        typeOf({ id: 'a', name: 'Classic', bodyType: 'other' }),
        typeOf({ id: 'b', name: 'Antique', bodyType: 'other' }),
      ),
    ).toBe(false)
  })
})

describe('the list of the vehicle types a user sees', () => {
  it('shows one entry for the copy of a company and the row of the system defaults', () => {
    const list = dedupeVehicleTypes(
      [
        typeOf({ id: 'system-sedan', name: 'Sedan' }),
        typeOf({ id: 'company-sedan', tenantId: TENANT, name: 'Sedan' }),
      ],
      TENANT,
    )

    expect(list).toHaveLength(1)
    expect(list[0].id).toBe('company-sedan')
    expect(list[0].name).toBe('Sedan')
  })

  it('shows one entry for a pickup of the company and a pickup of the system defaults', () => {
    const list = dedupeVehicleTypes(
      [
        typeOf({ id: 'system-pickup', name: 'Pickup', bodyType: 'pickup' }),
        typeOf({ id: 'company-pickup', tenantId: TENANT, name: 'Pickup Truck', bodyType: 'pickup' }),
      ],
      TENANT,
    )

    expect(list).toHaveLength(1)
    expect(list[0].id).toBe('company-pickup')
  })

  it('shows one entry for a wagon of the company and a wagon of the system defaults', () => {
    const list = dedupeVehicleTypes(
      [
        typeOf({ id: 'system-wagon', name: 'Wagon', bodyType: 'wagon' }),
        typeOf({ id: 'company-wagon', tenantId: TENANT, name: 'Station Wagon', bodyType: 'wagon' }),
      ],
      TENANT,
    )

    expect(list).toHaveLength(1)
    expect(list[0].id).toBe('company-wagon')
  })

  it('keeps the two types of a company that share a body type', () => {
    const list = dedupeVehicleTypes(
      [
        typeOf({ id: 'company-compact', tenantId: TENANT, name: 'Compact SUV', bodyType: 'suv' }),
        typeOf({ id: 'company-full', tenantId: TENANT, name: 'Full-size SUV', bodyType: 'suv' }),
      ],
      TENANT,
    )

    expect(list.map((entry) => entry.id)).toEqual(['company-compact', 'company-full'])
  })

  it('keeps the types that are not the same type', () => {
    const list = dedupeVehicleTypes(
      [
        typeOf({ id: 'system-sedan', name: 'Sedan' }),
        typeOf({ id: 'company-sedan', tenantId: TENANT, name: 'Sedan' }),
        typeOf({ id: 'company-suv', tenantId: TENANT, name: 'SUV', bodyType: 'suv' }),
        typeOf({ id: 'company-classic', tenantId: TENANT, name: 'Classic', bodyType: 'other' }),
      ],
      TENANT,
    )

    expect(list.map((entry) => entry.id)).toEqual(['company-classic', 'company-sedan', 'company-suv'])
  })

  it('keeps the row of the system defaults when the company has no copy of it', () => {
    const list = dedupeVehicleTypes([typeOf({ id: 'system-sedan', name: 'Sedan' })], TENANT)

    expect(list).toHaveLength(1)
    expect(list[0].id).toBe('system-sedan')
  })
})

describe('the parent of a vehicle type', () => {
  it('is the row of the system defaults that carries the same name', () => {
    const company = typeOf({ id: 'company', tenantId: TENANT, name: 'Pickup Truck', bodyType: 'pickup' })
    const system = typeOf({ id: 'system', name: 'Pickup', bodyType: 'pickup' })

    expect(equivalentVehicleTypeIds(company, [company, system])).toEqual(['system'])
  })

  it('is empty when no other row describes the same type', () => {
    const company = typeOf({ id: 'company', tenantId: TENANT, name: 'SUV', bodyType: 'suv' })
    const system = typeOf({ id: 'system', name: 'Sedan' })

    expect(equivalentVehicleTypeIds(company, [company, system])).toEqual([])
  })

  it('is empty when the system defaults carry another type of the same body type', () => {
    // The parent of a "Compact SUV" is never a "Full-size SUV": a vehicle of
    // the first type never takes the template of the second one.
    const company = typeOf({ id: 'company', tenantId: TENANT, name: 'Compact SUV', bodyType: 'suv' })
    const system = typeOf({ id: 'system', name: 'Full-size SUV', bodyType: 'suv' })

    expect(equivalentVehicleTypeIds(company, [company, system])).toEqual([])
  })

  it('is never another row of the company', () => {
    const company = typeOf({ id: 'company', tenantId: TENANT, name: 'SUV', bodyType: 'suv' })
    const other = typeOf({ id: 'other', tenantId: TENANT, name: 'SUV', bodyType: 'suv' })

    expect(equivalentVehicleTypeIds(company, [company, other])).toEqual([])
  })
})
