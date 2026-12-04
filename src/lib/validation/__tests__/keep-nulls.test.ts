/** @jest-environment node */
import { stripNullValues, validateBody } from '@/lib/validation/helpers'
import { updateVehicleImportSchema } from '@/lib/validation/schemas/vehicles'

function buildJsonRequest(body: Record<string, unknown>): Request {
  return new Request('http://localhost/api/vehicle-imports/11111111-1111-4111-8111-111111111111', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('stripNullValues and validateBody keepNulls option', () => {
  it('strips both null and empty string by default (K1)', () => {
    const input = { a: null, b: '', c: 0, d: { e: null, f: 'x' } }
    expect(stripNullValues(input)).toEqual({ c: 0, d: { f: 'x' } })
  })

  it('keeps null while still stripping empty string when keepNulls is true (K2)', () => {
    const input = { a: null, b: '', c: 0, d: { e: null, f: 'x' } }
    expect(stripNullValues(input, { keepNulls: true })).toEqual({
      a: null,
      c: 0,
      d: { e: null, f: 'x' },
    })
  })

  it('passes keepNulls down into objects inside arrays', () => {
    const input = { rows: [{ a: null, b: '', c: 1 }] }
    expect(stripNullValues(input, { keepNulls: true })).toEqual({ rows: [{ a: null, c: 1 }] })
    expect(stripNullValues(input)).toEqual({ rows: [{ c: 1 }] })
  })

  it('preserves explicit null fields in validateBody when keepNulls is true and drops them by default (K3)', async () => {
    const payload = {
      supplierId: null,
      engineCapacityCc: null,
      lcNo: null,
      fobValue: 100,
    }

    const withKeepNulls = await validateBody(
      buildJsonRequest(payload),
      updateVehicleImportSchema,
      { keepNulls: true },
    )
    expect(withKeepNulls.success).toBe(true)
    if (withKeepNulls.success) {
      expect(withKeepNulls.data.supplierId).toBeNull()
      expect(withKeepNulls.data.engineCapacityCc).toBeNull()
      expect(withKeepNulls.data.lcNo).toBeNull()
      expect(withKeepNulls.data.fobValue).toBe(100)
    }

    const withoutKeepNulls = await validateBody(
      buildJsonRequest(payload),
      updateVehicleImportSchema,
    )
    expect(withoutKeepNulls.success).toBe(true)
    if (withoutKeepNulls.success) {
      expect(withoutKeepNulls.data.supplierId).toBeUndefined()
      expect(withoutKeepNulls.data.engineCapacityCc).toBeUndefined()
      expect(withoutKeepNulls.data.lcNo).toBeUndefined()
      expect(withoutKeepNulls.data.fobValue).toBe(100)
    }
  })
})
