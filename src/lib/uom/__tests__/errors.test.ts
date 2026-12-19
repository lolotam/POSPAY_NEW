import {
  UOM_ERROR_STATUS,
  UOM_ERROR_MATRIX,
  UomError,
  uomError,
  isUomError,
  refusalOf,
  type UomErrorCode,
} from '../errors'

const EXPECTED: ReadonlyArray<readonly [UomErrorCode, number]> = [
  ['UOM_AUTH_REQUIRED', 401], ['UOM_PERMISSION_DENIED', 403], ['UOM_REFERENCE_INVALID', 400],
  ['UOM_ITEM_MISMATCH', 400], ['UOM_UNIT_REQUIRED', 400], ['UOM_UNIT_INACTIVE', 400],
  ['UOM_CONTEXT_NOT_ALLOWED', 400], ['UOM_INCOMPATIBLE_UNIT', 400], ['UOM_DEFINITION_INVALID', 400],
  ['UOM_CODE_DUPLICATE', 409], ['UOM_MAPPING_DUPLICATE', 409], ['UOM_BASE_REQUIRED', 400],
  ['UOM_BASE_DUPLICATE', 409], ['UOM_BASE_FACTOR_INVALID', 400], ['UOM_BASE_LOCKED', 409],
  ['UOM_UNIT_IN_USE', 409], ['UOM_FACTOR_INVALID', 400], ['UOM_FACTOR_NOT_REPRESENTABLE', 400],
  ['UOM_CONVERSION_CHAIN', 400], ['UOM_INCREMENT_INVALID', 400], ['UOM_DEFAULT_DUPLICATE', 409],
  ['UOM_DEFAULT_INVALID', 400], ['UOM_PRICE_INVALID', 400], ['UOM_CONFIG_STALE', 409],
  ['UOM_QTY_INVALID', 400], ['UOM_QTY_INCREMENT', 400], ['UOM_QTY_NOT_REPRESENTABLE', 400],
  ['UOM_QTY_NOT_DIVISIBLE', 400], ['UOM_QTY_OVERFLOW', 400], ['UOM_FACTOR_MISMATCH', 400],
  ['UOM_BASE_QTY_MISMATCH', 400], ['UOM_SNAPSHOT_INVALID', 400], ['INSUFFICIENT_STOCK', 400],
  ['UOM_RECEIPT_OVER_QUANTITY', 400], ['UOM_RECEIPT_MISMATCH', 400], ['UOM_INVOICE_OVER_QUANTITY', 400],
  ['STOCK_ALREADY_UPDATED', 400], ['UOM_FULFILMENT_OVER_QUANTITY', 400], ['UOM_ORIGINAL_LINE_REQUIRED', 400],
  ['RETURN_LINE_NOT_IN_SALE', 400], ['UOM_RETURN_LINE_MISMATCH', 400], ['RETURN_ITEM_OVER_QUANTITY', 400],
  ['RETURN_ITEM_ALREADY_RETURNED', 400], ['SALE_FULLY_RETURNED', 400],
  ['UOM_SUPPLIER_RETURN_OVER_QUANTITY', 400], ['UOM_SERIAL_COUNT_MISMATCH', 400], ['UOM_SERIAL_INVALID', 400],
  ['SPLIT_SERIAL_UNAVAILABLE', 409], ['UOM_MEASUREMENT_INVALID', 400], ['UOM_NOT_WEIGHABLE', 400],
  ['UOM_OFFLINE_CONVERSION_CONFLICT', 409], ['UOM_TOTAL_MISMATCH', 400], ['RATE_CHANGE_NOT_ALLOWED', 403],
  ['DISCOUNT_NOT_ALLOWED', 403], ['MODIFIER_SELECTION_INVALID', 400], ['REFUND_SPLIT_OVER_CAP', 400],
  ['OPEN_SHIFT_REQUIRED', 400], ['SHIFT_NOT_OPEN', 409], ['GL_ACCOUNTS_MISSING', 400],
  ['UOM_BARCODE_DUPLICATE', 409], ['UOM_BARCODE_AMBIGUOUS', 409], ['UOM_BARCODE_NOT_FOUND', 404],
]

describe('US1 FR-067/FR-068 complete stable refusal contract', () => {
  it('defines exactly the 62 status/code pairs of the specification', () => {
    expect(Object.keys(UOM_ERROR_STATUS)).toHaveLength(62)
    expect(EXPECTED).toHaveLength(62)
    for (const [code, status] of EXPECTED) {
      expect({ code, status: UOM_ERROR_STATUS[code] }).toEqual({ code, status })
    }
    expect(UOM_ERROR_MATRIX).toEqual(EXPECTED.map(([code, status]) => ({ code, status })))
  })

  it('produces a typed refusal with a usable error body for every code', () => {
    for (const [code, status] of EXPECTED) {
      const error = uomError(code)
      expect(error).toBeInstanceOf(UomError)
      expect(isUomError(error)).toBe(true)
      expect(error.code).toBe(code)
      expect(error.status).toBe(status)
      expect(error.message.length).toBeGreaterThan(3)
      expect(refusalOf(code)).toEqual({ status, body: { code, error: error.message } })
    }
  })

  it('preserves existing named protections with their established codes', () => {
    for (const [code, status] of EXPECTED.filter(([c]) => !c.startsWith('UOM_'))) {
      const refusal = refusalOf(code as never, 'protected failure')
      expect(refusal).toEqual({ status, body: { code, error: 'protected failure' } })
    }
    expect(isUomError(new Error('other'))).toBe(false)
  })
})
