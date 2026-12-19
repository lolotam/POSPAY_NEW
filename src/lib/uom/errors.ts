/**
 * Stable refusal contract of station 6.1 (specification: Stable refusal contract).
 *
 * The 62 status/code pairs are binding. Existing named protections keep their
 * established status; new UOM_* codes identify conversion failures.
 */

export const UOM_ERROR_MATRIX = [
  { code: 'UOM_AUTH_REQUIRED', status: 401 },
  { code: 'UOM_PERMISSION_DENIED', status: 403 },
  { code: 'UOM_REFERENCE_INVALID', status: 400 },
  { code: 'UOM_ITEM_MISMATCH', status: 400 },
  { code: 'UOM_UNIT_REQUIRED', status: 400 },
  { code: 'UOM_UNIT_INACTIVE', status: 400 },
  { code: 'UOM_CONTEXT_NOT_ALLOWED', status: 400 },
  { code: 'UOM_INCOMPATIBLE_UNIT', status: 400 },
  { code: 'UOM_DEFINITION_INVALID', status: 400 },
  { code: 'UOM_CODE_DUPLICATE', status: 409 },
  { code: 'UOM_MAPPING_DUPLICATE', status: 409 },
  { code: 'UOM_BASE_REQUIRED', status: 400 },
  { code: 'UOM_BASE_DUPLICATE', status: 409 },
  { code: 'UOM_BASE_FACTOR_INVALID', status: 400 },
  { code: 'UOM_BASE_LOCKED', status: 409 },
  { code: 'UOM_UNIT_IN_USE', status: 409 },
  { code: 'UOM_FACTOR_INVALID', status: 400 },
  { code: 'UOM_FACTOR_NOT_REPRESENTABLE', status: 400 },
  { code: 'UOM_CONVERSION_CHAIN', status: 400 },
  { code: 'UOM_INCREMENT_INVALID', status: 400 },
  { code: 'UOM_DEFAULT_DUPLICATE', status: 409 },
  { code: 'UOM_DEFAULT_INVALID', status: 400 },
  { code: 'UOM_PRICE_INVALID', status: 400 },
  { code: 'UOM_CONFIG_STALE', status: 409 },
  { code: 'UOM_QTY_INVALID', status: 400 },
  { code: 'UOM_QTY_INCREMENT', status: 400 },
  { code: 'UOM_QTY_NOT_REPRESENTABLE', status: 400 },
  { code: 'UOM_QTY_NOT_DIVISIBLE', status: 400 },
  { code: 'UOM_QTY_OVERFLOW', status: 400 },
  { code: 'UOM_FACTOR_MISMATCH', status: 400 },
  { code: 'UOM_BASE_QTY_MISMATCH', status: 400 },
  { code: 'UOM_SNAPSHOT_INVALID', status: 400 },
  { code: 'INSUFFICIENT_STOCK', status: 400 },
  { code: 'UOM_RECEIPT_OVER_QUANTITY', status: 400 },
  { code: 'UOM_RECEIPT_MISMATCH', status: 400 },
  { code: 'UOM_INVOICE_OVER_QUANTITY', status: 400 },
  { code: 'STOCK_ALREADY_UPDATED', status: 400 },
  { code: 'UOM_FULFILMENT_OVER_QUANTITY', status: 400 },
  { code: 'UOM_ORIGINAL_LINE_REQUIRED', status: 400 },
  { code: 'RETURN_LINE_NOT_IN_SALE', status: 400 },
  { code: 'UOM_RETURN_LINE_MISMATCH', status: 400 },
  { code: 'RETURN_ITEM_OVER_QUANTITY', status: 400 },
  { code: 'RETURN_ITEM_ALREADY_RETURNED', status: 400 },
  { code: 'SALE_FULLY_RETURNED', status: 400 },
  { code: 'UOM_SUPPLIER_RETURN_OVER_QUANTITY', status: 400 },
  { code: 'UOM_SERIAL_COUNT_MISMATCH', status: 400 },
  { code: 'UOM_SERIAL_INVALID', status: 400 },
  { code: 'SPLIT_SERIAL_UNAVAILABLE', status: 409 },
  { code: 'UOM_MEASUREMENT_INVALID', status: 400 },
  { code: 'UOM_NOT_WEIGHABLE', status: 400 },
  { code: 'UOM_OFFLINE_CONVERSION_CONFLICT', status: 409 },
  { code: 'UOM_TOTAL_MISMATCH', status: 400 },
  { code: 'RATE_CHANGE_NOT_ALLOWED', status: 403 },
  { code: 'DISCOUNT_NOT_ALLOWED', status: 403 },
  { code: 'MODIFIER_SELECTION_INVALID', status: 400 },
  { code: 'REFUND_SPLIT_OVER_CAP', status: 400 },
  { code: 'OPEN_SHIFT_REQUIRED', status: 400 },
  { code: 'SHIFT_NOT_OPEN', status: 409 },
  { code: 'GL_ACCOUNTS_MISSING', status: 400 },
  { code: 'UOM_BARCODE_DUPLICATE', status: 409 },
  { code: 'UOM_BARCODE_AMBIGUOUS', status: 409 },
  { code: 'UOM_BARCODE_NOT_FOUND', status: 404 },
] as const

export type UomErrorCode = (typeof UOM_ERROR_MATRIX)[number]['code']
export type UomErrorStatus = (typeof UOM_ERROR_MATRIX)[number]['status']

export const UOM_ERROR_STATUS = Object.fromEntries(
  UOM_ERROR_MATRIX.map(({ code, status }) => [code, status]),
) as Readonly<Record<UomErrorCode, UomErrorStatus>>

const DEFAULT_MESSAGES: Record<UomErrorCode, string> = {
  UOM_AUTH_REQUIRED: 'Authentication is required for this unit operation',
  UOM_PERMISSION_DENIED: 'You do not have permission to perform this unit operation',
  UOM_REFERENCE_INVALID: 'A selected reference is unavailable or outside your scope',
  UOM_ITEM_MISMATCH: 'The selected unit mapping belongs to a different item',
  UOM_UNIT_REQUIRED: 'Select a unit for every line of this transaction',
  UOM_UNIT_INACTIVE: 'The selected unit is inactive',
  UOM_CONTEXT_NOT_ALLOWED: 'The selected unit is not allowed for this transaction context',
  UOM_INCOMPATIBLE_UNIT: 'The selected unit has no compatible conversion for this item',
  UOM_DEFINITION_INVALID: 'Required unit configuration information is missing or invalid',
  UOM_CODE_DUPLICATE: 'A unit with this code already exists',
  UOM_MAPPING_DUPLICATE: 'This item already has a mapping for the selected unit',
  UOM_BASE_REQUIRED: 'An item must keep one active base unit',
  UOM_BASE_DUPLICATE: 'An item can have only one active base unit',
  UOM_BASE_FACTOR_INVALID: 'A base unit must have a conversion factor of 1',
  UOM_BASE_LOCKED: 'The base unit cannot be replaced after stock or transaction history exists',
  UOM_UNIT_IN_USE: 'The unit or mapping is still referenced and cannot be deleted',
  UOM_FACTOR_INVALID: 'The conversion factor must be a positive number',
  UOM_FACTOR_NOT_REPRESENTABLE: 'The conversion factor cannot be represented exactly',
  UOM_CONVERSION_CHAIN: 'Conversions must resolve directly to the base unit',
  UOM_INCREMENT_INVALID: 'The quantity increment must be positive and within the supported precision',
  UOM_DEFAULT_DUPLICATE: 'Only one active default is allowed for this context',
  UOM_DEFAULT_INVALID: 'The default must be active and permitted for its context',
  UOM_PRICE_INVALID: 'The unit price is negative or invalid',
  UOM_CONFIG_STALE: 'The unit configuration changed; reload and try again',
  UOM_QTY_INVALID: 'The quantity is missing, non-numeric or not allowed',
  UOM_QTY_INCREMENT: 'The quantity is not a multiple of the permitted increment',
  UOM_QTY_NOT_REPRESENTABLE: 'The final quantity cannot be stored exactly; choose a smaller base unit',
  UOM_QTY_NOT_DIVISIBLE: 'The converted quantity is not a whole physical unit',
  UOM_QTY_OVERFLOW: 'The quantity exceeds the supported inventory range',
  UOM_FACTOR_MISMATCH: 'The supplied conversion factor conflicts with the authoritative conversion',
  UOM_BASE_QTY_MISMATCH: 'The supplied base quantity conflicts with the calculated base quantity',
  UOM_SNAPSHOT_INVALID: 'The conversion snapshot is missing, incomplete or inconsistent',
  INSUFFICIENT_STOCK: 'Available stock is not sufficient for this transaction',
  UOM_RECEIPT_OVER_QUANTITY: 'The receipt exceeds the remaining receivable quantity',
  UOM_RECEIPT_MISMATCH: 'Received, accepted and rejected quantities do not reconcile',
  UOM_INVOICE_OVER_QUANTITY: 'The invoice claims more than the remaining accepted quantity',
  STOCK_ALREADY_UPDATED: 'Stock was already increased for this receipt',
  UOM_FULFILMENT_OVER_QUANTITY: 'Fulfilment exceeds the remaining quantity of the order line',
  UOM_ORIGINAL_LINE_REQUIRED: 'A return line requires its original document line',
  RETURN_LINE_NOT_IN_SALE: 'The original line does not belong to the identified sale',
  UOM_RETURN_LINE_MISMATCH: 'The return line does not match its original document',
  RETURN_ITEM_OVER_QUANTITY: 'The return exceeds the remaining returnable quantity',
  RETURN_ITEM_ALREADY_RETURNED: 'This original line has already been returned in full',
  SALE_FULLY_RETURNED: 'The original sale has no remaining returnable quantity',
  UOM_SUPPLIER_RETURN_OVER_QUANTITY: 'The supplier return exceeds the original purchase quantity',
  UOM_SERIAL_COUNT_MISMATCH: 'The number of serials does not match the physical quantity',
  UOM_SERIAL_INVALID: 'A serial is duplicated, unavailable or not eligible for this item',
  SPLIT_SERIAL_UNAVAILABLE: 'The required physical devices are not available for this split',
  UOM_MEASUREMENT_INVALID: 'The scale measurement is missing or invalid',
  UOM_NOT_WEIGHABLE: 'Scale-based pricing or stock deduction requires a weighable item',
  UOM_OFFLINE_CONVERSION_CONFLICT: 'The offline conversion cannot be verified without changing the sale',
  UOM_TOTAL_MISMATCH: 'The submitted total disagrees with the server-calculated total',
  RATE_CHANGE_NOT_ALLOWED: 'You are not allowed to change the selling price',
  DISCOUNT_NOT_ALLOWED: 'Discounts are not allowed for this point of sale profile',
  MODIFIER_SELECTION_INVALID: 'The modifier selection violates the modifier rules',
  REFUND_SPLIT_OVER_CAP: 'The refund exceeds the remaining amount on the tender',
  OPEN_SHIFT_REQUIRED: 'An open shift is required for this cash operation',
  SHIFT_NOT_OPEN: 'The specified shift is no longer open',
  GL_ACCOUNTS_MISSING: 'Required accounting accounts are missing',
  UOM_BARCODE_DUPLICATE: 'The barcode or PLU is already assigned within this company',
  UOM_BARCODE_AMBIGUOUS: 'The barcode resolves to more than one eligible item or unit',
  UOM_BARCODE_NOT_FOUND: 'No visible item or unit matches this barcode',
}

export class UomError extends Error {
  readonly code: UomErrorCode
  readonly status: UomErrorStatus

  constructor(code: UomErrorCode, message?: string) {
    super(message && message.trim().length > 0 ? message : DEFAULT_MESSAGES[code])
    this.name = 'UomError'
    this.code = code
    this.status = UOM_ERROR_STATUS[code]
  }
}

export function uomError(code: UomErrorCode, message?: string): UomError {
  return new UomError(code, message)
}

export function isUomError(value: unknown): value is UomError {
  return value instanceof UomError
    || (typeof value === 'object' && value !== null && (value as { name?: unknown }).name === 'UomError'
      && typeof (value as { code?: unknown }).code === 'string'
      && (value as { code: string }).code in UOM_ERROR_STATUS)
}

export function isUomErrorCode(value: unknown): value is UomErrorCode {
  return typeof value === 'string' && value in UOM_ERROR_STATUS
}

export function defaultMessageOf(code: UomErrorCode): string {
  return DEFAULT_MESSAGES[code]
}

/** The status and usable body of a refusal, shared by routes and tests. */
export function refusalOf(
  code: UomErrorCode,
  message?: string,
): { status: UomErrorStatus; body: { code: UomErrorCode; error: string } } {
  const error = new UomError(code, message)
  return { status: error.status, body: { code, error: error.message } }
}
