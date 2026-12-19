/**
 * Shared exact types for station 6.1 units of measure.
 *
 * Quantities and factors are exact rational/integer values; no floating point
 * determines a persisted quantity, price, cost or refund.
 */

export type ExactRatio = Readonly<{
  numerator: bigint
  denominator: bigint
}>

export type BaseQuantity = Readonly<{
  mills: bigint
}>

export type ConversionContext =
  | 'purchase'
  | 'sale'
  | 'consumption'
  | 'customer-return'
  | 'supplier-return'

export type ConversionDirection = 'in' | 'out'

export interface ExactDecimal {
  readonly coefficient: bigint
  readonly scale: number
}

export interface ConversionFactor {
  /** Integer coefficient at scale 9: numeric(20,9). */
  readonly scaled9: bigint
}

export interface QuantityIncrement {
  /** Integer coefficient at scale 4: numeric(12,4). */
  readonly scaled4: bigint
}

export interface StructuredUnitSnapshot {
  itemId?: string
  itemUnitId: string
  unitCode: string
  baseUnitCode: string
  conversionFactor: string
  quantityIncrement: string
  unitVersion: number
  baseQuantity: string
}
