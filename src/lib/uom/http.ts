import { NextResponse } from 'next/server'
import { UomError, isUomError, refusalOf, uomError, type UomErrorCode } from './errors'
import { findPgError } from './pg-error'

function refusalResponse(code: UomErrorCode, message?: string): NextResponse {
  const refusal = refusalOf(code, message)
  return NextResponse.json(refusal.body, { status: refusal.status })
}

export function uomUnauthorizedResponse(): NextResponse {
  return refusalResponse('UOM_AUTH_REQUIRED')
}

/** Maps the NextResponse of requirePermission to the stable UOM refusal contract. */
export function uomPermissionError(permResponse: NextResponse | null): NextResponse | null {
  if (!permResponse) return null
  if (permResponse.status === 401) return refusalResponse('UOM_AUTH_REQUIRED')
  if (permResponse.status === 403) return refusalResponse('UOM_PERMISSION_DENIED')
  return permResponse
}

function findUomError(error: unknown): UomError | null {
  let current: unknown = error
  const seen = new Set<unknown>()
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current)
    if (isUomError(current)) return current
    current = (current as { cause?: unknown }).cause
  }
  return null
}

function translateConstraint(error: unknown): UomError | null {
  const pg = findPgError(error)
  if (!pg) return null
  const constraint = pg.constraint ?? ''
  const message = pg.message ?? ''
  if (pg.code === '23505') {
    if (message.includes('UOM_BARCODE_DUPLICATE')) return uomError('UOM_BARCODE_DUPLICATE')
    if (constraint === 'units_of_measure_tenant_code_key') return uomError('UOM_CODE_DUPLICATE')
    if (constraint === 'item_units_tenant_item_unit_key') return uomError('UOM_MAPPING_DUPLICATE')
    if (constraint === 'item_units_active_base_key') return uomError('UOM_BASE_DUPLICATE')
    if (constraint === 'item_units_default_purchase_key' || constraint === 'item_units_default_sale_key') {
      return uomError('UOM_DEFAULT_DUPLICATE')
    }
    if (constraint === 'item_units_tenant_barcode_key' || constraint === 'items_tenant_barcode_unique') {
      return uomError('UOM_BARCODE_DUPLICATE')
    }
    return null
  }
  if (pg.code === '23514') {
    if (message.includes('UOM_BASE_INTEGRITY') || message.includes('UOM_BASE_INACTIVE_UNIT')) {
      return uomError('UOM_BASE_REQUIRED')
    }
    if (message.includes('UOM_BARCODE_INACTIVE')) return uomError('UOM_UNIT_INACTIVE')
    if (message.includes('UOM_BARCODE_INVALID') || message.includes('UOM_MAPPING_IDENTITY_IMMUTABLE')
      || message.includes('UOM_MAPPING_VERSION_INVALID') || message.includes('UOM_UNIT_IDENTITY_IMMUTABLE')
      || message.includes('UOM_UNIT_CODE_IMMUTABLE')) {
      return uomError('UOM_DEFINITION_INVALID')
    }
    switch (constraint) {
      case 'item_units_base_rule':
        return uomError('UOM_BASE_REQUIRED')
      case 'item_units_price_rule':
        return uomError('UOM_PRICE_INVALID')
      case 'item_units_default_purchase_rule':
      case 'item_units_default_sale_rule':
        return uomError('UOM_DEFAULT_INVALID')
      case 'item_units_amounts_finite':
        return uomError('UOM_FACTOR_INVALID')
      case 'item_units_barcode_rule':
      case 'item_units_version_rule':
      case 'units_of_measure_code_nonblank':
      case 'units_of_measure_name_en_nonblank':
      case 'units_of_measure_name_ar_nonblank':
        return uomError('UOM_DEFINITION_INVALID')
      default:
        return null
    }
  }
  if (pg.code === '23503') {
    if (constraint.includes('item_unit_fk') || constraint.includes('item_units_unit_fk')) {
      return uomError('UOM_UNIT_IN_USE')
    }
    return uomError('UOM_REFERENCE_INVALID')
  }
  return null
}

/** Translates UOM errors and database constraint failures to the stable refusal contract. */
export function uomErrorResponse(error: unknown): NextResponse | null {
  const uom = findUomError(error)
  if (uom) return refusalResponse(uom.code, uom.message)
  const translated = translateConstraint(error)
  if (translated) return refusalResponse(translated.code, translated.message)
  return null
}
