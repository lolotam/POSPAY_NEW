import {
  createVehicleInventorySchema,
  updateVehicleInventorySchema,
} from '@/lib/validation/schemas/vehicles'
import {
  buildVehiclePayload,
  parseVehicleYear,
  validateVehicleForm,
  vehicleFieldErrors,
  type VehicleFormState,
} from '../vehicle-inventory-payload'

const MAKE_ID = '11111111-1111-4111-8111-111111111111'
const MODEL_ID = '22222222-2222-4222-8222-222222222222'

function form(overrides: Partial<VehicleFormState> = {}): VehicleFormState {
  return {
    stockNo: '',
    makeId: MAKE_ID,
    modelId: MODEL_ID,
    year: '2024',
    trim: '',
    exteriorColor: '',
    interiorColor: '',
    vin: '',
    mileage: '',
    condition: 'used',
    bodyType: '',
    engine: '',
    transmission: '',
    fuelType: '',
    drivetrain: '',
    purchasePrice: '',
    askingPrice: '',
    minimumPrice: '',
    location: '',
    description: '',
    status: 'available',
    ...overrides,
  }
}

// Same preprocessing the route applies before the schema: null and empty values are dropped.
function asRouteBody(payload: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(payload).filter(([, v]) => v !== null && v !== ''))
}

describe('vehicle inventory form payload (QA: "Add Vehicle" always failed validation)', () => {
  it('a make, a model and a year selected in the form pass the create schema', () => {
    const result = createVehicleInventorySchema.safeParse(asRouteBody(buildVehiclePayload(form())))
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.makeId).toBe(MAKE_ID)
      expect(result.data.modelId).toBe(MODEL_ID)
      expect(result.data.year).toBe(2024)
    }
  })

  it('the same payload passes the update schema used by the edit path', () => {
    const result = updateVehicleInventorySchema.safeParse(
      asRouteBody(buildVehiclePayload(form({ engine: 'V6 3.5L', mileage: '1200', askingPrice: '5500.5' }))),
    )
    expect(result.success).toBe(true)
    if (result.success) expect(result.data.engineType).toBe('V6 3.5L')
  })

  it('the payload carries identifiers, not the names of the make and the model', () => {
    const payload = buildVehiclePayload(form())
    expect(payload).not.toHaveProperty('make')
    expect(payload).not.toHaveProperty('model')
    expect(payload).not.toHaveProperty('engine')
  })

  it('the old payload shape (names, no identifiers, null year) is refused by the schema', () => {
    const old = { make: 'Toyota', model: 'Camry', year: null, condition: 'used', status: 'available' }
    const result = createVehicleInventorySchema.safeParse(asRouteBody(old))
    expect(result.success).toBe(false)
  })

  it.each([
    ['', null],
    ['abc', null],
    ['24', null],
    ['1899', null],
    ['2101', null],
    ['1900', 1900],
    ['2100', 2100],
    [' 2024 ', 2024],
  ])('year %j parses to %j', (input, expected) => {
    expect(parseVehicleYear(input)).toBe(expected)
  })

  it('the form refuses a missing make, model and year before it sends anything', () => {
    expect(validateVehicleForm(form({ makeId: '', modelId: '', year: '' }))).toEqual({
      makeId: 'Select a make.',
      modelId: 'Select a model.',
      year: 'Enter a year between 1900 and 2100.',
    })
    expect(validateVehicleForm(form())).toEqual({})
  })

  it('a new vehicle needs a year, an existing one may keep none (the update route accepts an omitted year)', () => {
    expect(validateVehicleForm(form({ year: '' }), { isEdit: false })).toEqual({ year: 'Enter a year between 1900 and 2100.' })
    expect(validateVehicleForm(form({ year: '' }), { isEdit: true })).toEqual({})
    expect(validateVehicleForm(form({ year: '19' }), { isEdit: true })).toEqual({ year: 'Enter a year between 1900 and 2100.' })
  })

  it.each(['1200.5', '-3', 'abc', '1e3'])('mileage %j is refused instead of being truncated', (mileage) => {
    expect(validateVehicleForm(form({ mileage }))).toEqual({ mileage: 'Enter the mileage as a whole number, zero or more.' })
  })

  it('whole mileage and an empty mileage are accepted', () => {
    expect(validateVehicleForm(form({ mileage: '35000' }))).toEqual({})
    expect(validateVehicleForm(form({ mileage: '' }))).toEqual({})
  })

  it('the refusal of the route becomes one message per field', () => {
    const body = {
      error: 'Validation failed',
      details: [
        { field: 'makeId', message: 'expected string, received undefined' },
        { field: 'year', message: 'expected number, received undefined' },
        { field: 'features.0', message: 'bad' },
        { field: 'makeId', message: 'second' },
      ],
    }
    expect(vehicleFieldErrors(body)).toEqual({
      makeId: 'Select a make.',
      year: 'Enter a year between 1900 and 2100.',
      'features.0': 'features.0: bad',
    })
    expect(vehicleFieldErrors({ error: 'x' })).toEqual({})
    expect(vehicleFieldErrors(null)).toEqual({})
  })
})
