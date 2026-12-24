/**
 * Deterministic digest of the priced delivery basket (plan §8.5; T037/T039).
 *
 * The digest binds a quotation to the exact merchandise, quantities, prices,
 * modifiers, notes and authorized discounts so acceptance can refuse a basket
 * that changed between quotation and confirmation. It is computed from the
 * authoritative server-priced lines on both sides.
 */
import { toDbAmount } from '@/lib/money'
import { normalizeDeliveryAmount } from './calc'
import { deliveryQuoteFingerprint } from './decision'

export interface DeliveryBasketDigestLine {
  itemId: string | null
  quantity: number
  unitPrice: string
  modifierIds?: readonly string[]
  notes?: string | null
}

export interface DeliveryBasketDigestInput {
  currency: string
  lines: readonly DeliveryBasketDigestLine[]
  discountType: string | null
  discountValue: string | null
}

function canonicalAmount(value: string, currency: string, field: string): string {
  return toDbAmount(normalizeDeliveryAmount(value, currency, field), currency, {
    integerDigits: 11,
  })
}

function canonicalNotes(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

/** Stable fingerprint of the authoritative priced basket of a delivery. */
export function deliveryBasketDigest(input: DeliveryBasketDigestInput): string {
  const lines = input.lines
    .map((line) =>
      JSON.stringify({
        itemId: line.itemId ?? null,
        quantity: line.quantity,
        unitPrice: canonicalAmount(line.unitPrice, input.currency, 'unit price'),
        modifierIds: [...(line.modifierIds ?? [])].sort(),
        notes: canonicalNotes(line.notes),
      }),
    )
    .sort()
  const discountValue =
    input.discountValue === null || input.discountValue === undefined
      ? null
      : canonicalAmount(input.discountValue, input.currency, 'discount value')
  return deliveryQuoteFingerprint({
    schemaVersion: 1,
    currency: input.currency,
    lines,
    discountType: input.discountType ?? null,
    discountValue,
  })
}
