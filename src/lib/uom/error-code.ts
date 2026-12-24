import { isUomError, UOM_ERROR_STATUS, type UomErrorCode } from './errors'
import { findPgError } from './pg-error'

/**
 * Extracts the stable UOM error code of a refusal, from a UomError or from a
 * PostgreSQL error descriptor (constraint or trigger message).
 */
export function uomErrorCodeOf(error: unknown): UomErrorCode | null {
  let current: unknown = error
  const seen = new Set<unknown>()
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current)
    if (isUomError(current)) return current.code
    const message = (current as { message?: unknown }).message
    if (typeof message === 'string') {
      const match = /\b(UOM_[A-Z_]+)\b/.exec(message)
      if (match && match[1] in UOM_ERROR_STATUS) return match[1] as UomErrorCode
    }
    current = (current as { cause?: unknown }).cause
  }
  const pg = findPgError(error)
  if (!pg) return null
  return uomCodeOfPgError(pg)
}

function uomCodeOfPgError(pg: { code?: string; constraint?: string; message?: string }): UomErrorCode | null {
  const constraint = pg.constraint ?? ''
  const message = pg.message ?? ''
  if (message.includes('UOM_BARCODE_DUPLICATE')) return 'UOM_BARCODE_DUPLICATE'
  if (message.includes('UOM_BARCODE_INACTIVE')) return 'UOM_UNIT_INACTIVE'
  if (message.includes('UOM_BARCODE_INVALID')) return 'UOM_DEFINITION_INVALID'
  if (message.includes('UOM_BASE_INTEGRITY') || message.includes('UOM_BASE_INACTIVE_UNIT')) return 'UOM_BASE_REQUIRED'
  if (message.includes('UOM_UNIT_CODE_IMMUTABLE') || message.includes('UOM_UNIT_IDENTITY_IMMUTABLE')
    || message.includes('UOM_MAPPING_IDENTITY_IMMUTABLE') || message.includes('UOM_MAPPING_VERSION_INVALID')) {
    return 'UOM_DEFINITION_INVALID'
  }
  if (pg.code === '23505') {
    if (constraint === 'units_of_measure_tenant_code_key') return 'UOM_CODE_DUPLICATE'
    if (constraint === 'item_units_tenant_item_unit_key') return 'UOM_MAPPING_DUPLICATE'
    if (constraint === 'item_units_active_base_key') return 'UOM_BASE_DUPLICATE'
    if (constraint === 'item_units_default_purchase_key' || constraint === 'item_units_default_sale_key') {
      return 'UOM_DEFAULT_DUPLICATE'
    }
    if (constraint === 'item_units_tenant_barcode_key' || constraint === 'items_tenant_barcode_unique') {
      return 'UOM_BARCODE_DUPLICATE'
    }
    return null
  }
  if (pg.code === '23514') {
    switch (constraint) {
      case 'item_units_base_rule':
        return 'UOM_BASE_REQUIRED'
      case 'item_units_price_rule':
        return 'UOM_PRICE_INVALID'
      case 'item_units_default_purchase_rule':
      case 'item_units_default_sale_rule':
        return 'UOM_DEFAULT_INVALID'
      case 'item_units_amounts_finite':
        return 'UOM_FACTOR_INVALID'
      case 'item_units_barcode_rule':
      case 'item_units_version_rule':
      case 'units_of_measure_code_nonblank':
      case 'units_of_measure_name_en_nonblank':
      case 'units_of_measure_name_ar_nonblank':
        return 'UOM_DEFINITION_INVALID'
      default:
        return null
    }
  }
  if (pg.code === '23503') {
    if (constraint.includes('item_unit_fk') || constraint.includes('item_units_unit_fk')) return 'UOM_UNIT_IN_USE'
    return 'UOM_REFERENCE_INVALID'
  }
  return null
}
