import {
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

  it('reads the type of a vehicle type from its body type', () => {
    expect(vehicleTypeIdentityKey(typeOf({ id: 'a' }))).toBe('body:sedan')
    expect(vehicleTypeIdentityKey(typeOf({ id: 'b', bodyType: 'other', name: 'Classic' }))).toBe('name:classic')
  })

  it('reads the copy of a company and the row of the system defaults as one type', () => {
    expect(
      isSameVehicleType(
        typeOf({ id: 'company', tenantId: TENANT, name: 'Sedan' }),
        typeOf({ id: 'system', name: 'System Sedan' }),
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
        typeOf({ id: 'b', name: 'Classic', bodyType: 'other' }),
      ),
    ).toBe(true)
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
        typeOf({ id: 'system-sedan', name: 'System Sedan' }),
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

  it('keeps the types that are not the same type', () => {
    const list = dedupeVehicleTypes(
      [
        typeOf({ id: 'system-sedan', name: 'System Sedan' }),
        typeOf({ id: 'company-sedan', tenantId: TENANT, name: 'Sedan' }),
        typeOf({ id: 'company-suv', tenantId: TENANT, name: 'SUV', bodyType: 'suv' }),
        typeOf({ id: 'company-classic', tenantId: TENANT, name: 'Classic', bodyType: 'other' }),
      ],
      TENANT,
    )

    expect(list.map((entry) => entry.id)).toEqual(['company-classic', 'company-sedan', 'company-suv'])
  })

  it('keeps the row of the system defaults when the company has no copy of it', () => {
    const list = dedupeVehicleTypes([typeOf({ id: 'system-sedan', name: 'System Sedan' })], TENANT)

    expect(list).toHaveLength(1)
    expect(list[0].id).toBe('system-sedan')
  })
})

describe('the parent of a vehicle type', () => {
  it('is the row of the system defaults that describes the same type', () => {
    const company = typeOf({ id: 'company', tenantId: TENANT, name: 'Pickup Truck', bodyType: 'pickup' })
    const system = typeOf({ id: 'system', name: 'Pickup', bodyType: 'pickup' })

    expect(equivalentVehicleTypeIds(company, [company, system])).toEqual(['system'])
  })

  it('is empty when no other row describes the same type', () => {
    const company = typeOf({ id: 'company', tenantId: TENANT, name: 'SUV', bodyType: 'suv' })
    const system = typeOf({ id: 'system', name: 'Sedan' })

    expect(equivalentVehicleTypeIds(company, [company, system])).toEqual([])
  })
})
