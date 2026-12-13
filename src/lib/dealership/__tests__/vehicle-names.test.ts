/**
 * The names of a vehicle travel with every route that returns one.
 *
 * Since PR #182 the row of the inventory carries `make_id` and `model_id`, so
 * the names are joined columns: every route that returns a vehicle returns the
 * make and the model as well, and the screens never show a blank name.
 */
import {
  resolveVehicleNames,
  vehicleNameFields,
  vehicleNamesFromRelations,
  vehicleLabel,
  vehicleListLabel,
  vehicleTitle,
} from '@/lib/dealership/vehicle-names'

describe('the names of a vehicle', () => {
  it('reads the make and the model of a row that carries the joined names', () => {
    expect(resolveVehicleNames({ makeName: 'Toyota', modelName: 'Corolla' })).toEqual({
      make: 'Toyota',
      model: 'Corolla',
    })
  })

  it('reads the names of a row that carries them under the keys of a test drive', () => {
    expect(resolveVehicleNames({ vehicleMake: 'Toyota', vehicleModel: 'Corolla' })).toEqual({
      make: 'Toyota',
      model: 'Corolla',
    })
  })

  it('is null when the name is unknown', () => {
    expect(resolveVehicleNames({})).toEqual({ make: null, model: null })
    expect(resolveVehicleNames({ make: '', model: '   ' })).toEqual({ make: null, model: null })
  })

  it('returns the names twice: as the joined columns and as the names of the screen', () => {
    expect(vehicleNameFields({ makeName: 'Toyota', modelName: 'Corolla' })).toEqual({
      make: 'Toyota',
      model: 'Corolla',
      makeName: 'Toyota',
      modelName: 'Corolla',
    })
  })

  it('reads the names of a vehicle that was loaded with its make and its model', () => {
    expect(
      vehicleNamesFromRelations({ make: { name: 'Toyota' }, model: { name: 'Corolla' } })
    ).toEqual({
      make: 'Toyota',
      model: 'Corolla',
      makeName: 'Toyota',
      modelName: 'Corolla',
    })
  })

  it('never prints undefined', () => {
    expect(vehicleLabel({})).toBe('Vehicle')
    expect(vehicleLabel({ make: undefined, model: undefined })).toBe('Vehicle')
    expect(vehicleTitle({ make: null, model: null })).toBe('')
  })

  it('falls back to the stock number and the year', () => {
    expect(vehicleLabel({ stockNo: 'STK-000001' })).toBe('STK-000001')
    expect(vehicleLabel({ year: 2024 })).toBe('2024')
    expect(vehicleTitle({ stockNo: 'STK-000001' })).toBe('STK-000001')
  })

  it('builds the label of a list', () => {
    expect(vehicleListLabel({ make: 'Toyota', model: 'Corolla', year: 2024 })).toBe(
      '2024 Toyota Corolla'
    )
    expect(vehicleListLabel({ stockNo: 'STK-000001' })).toBe('STK-000001')
  })
})
