import type { CartItem, Customer, Item } from '@/components/pos/types'
import type { BookingPosDraft } from '@/components/pos/BookingDraft'
import { normalizeCartPrice } from '@/lib/pos/cart-money'

type DraftItem = Item & { isActive?: boolean }

export type BookingSaleState = {
  lineCount: number; discount: number; discountReason: string; loyaltyRedeem: string; tip: number;
  tenderCount: number; amountPaid: string; credit: string; giftCardNumber: string; giftCard: unknown;
  checkoutIntent: unknown; vehicle: unknown; customer: unknown; otherSaleActivity: boolean;
}

export function hasBookingSaleState(sale: BookingSaleState) {
  return Object.values(sale).some(Boolean)
}

export function prepareBookingImport({ draft, customers, catalogue, enableKitchenSend, sale, currencyCode, itemLabel }: {
  draft: BookingPosDraft; customers: Customer[]; catalogue: DraftItem[]; enableKitchenSend: boolean; sale: BookingSaleState;
  currencyCode: string; itemLabel: (item: Item) => string;
}): { kind: 'dirty' | 'unavailable' } | { kind: 'ready'; rows: CartItem[]; customer: Customer } {
  if (enableKitchenSend) return { kind: 'unavailable' }
  if (hasBookingSaleState(sale)) return { kind: 'dirty' }
  const customer = customers.find(row => row.id === draft.customerId)
  if (!customer || !draft.lines.length) return { kind: 'unavailable' }
  const byId = new Map(catalogue.map(item => [item.id, item]))
  const rows: CartItem[] = []
  for (const line of draft.lines) {
    const item = byId.get(line.itemId)
    if (!item || item.kind !== 'service' || item.isActive === false) return { kind: 'unavailable' }
    const unitPrice = normalizeCartPrice(item.sellingPrice, currencyCode)
    rows.push({ cartLineId: crypto.randomUUID(), itemId: item.id, name: itemLabel(item), quantity: 1,
      unitPrice, total: unitPrice, taxTemplateId: item.taxTemplateId ?? null, itemKind: item.kind, performers: line.performers })
  }
  return { kind: 'ready', rows, customer }
}
