import type { CartItem, Customer, Item } from '@/components/pos/types'
import type { BookingPosDraft } from '@/components/pos/BookingDraft'
import { createInitialSaleState, type SaleState } from '@/lib/pos/sale-state'
import { normalizeCartPrice } from '@/lib/pos/cart-money'
import { compareMoney, subMoney } from '@/lib/money'

export function bookingDepositAmounts(payable: string, available: string, currency: string) {
  const applied = compareMoney(payable, available, currency) < 0 ? payable : available
  return { applied, excess: subMoney(available, applied, currency), due: subMoney(payable, applied, currency) }
}

type DraftItem = Item & { isActive?: boolean }

function equalSaleValues(current: unknown, initial: unknown): boolean {
  if (Object.is(current, initial)) return true
  if (!current || !initial || typeof current !== 'object' || typeof initial !== 'object') return false
  if (Array.isArray(current) !== Array.isArray(initial)) return false
  const record = current as Record<string, unknown>
  const entries = Object.entries(initial)
  return Object.keys(record).length === entries.length &&
    entries.every(([key, value]) => Object.prototype.hasOwnProperty.call(record, key) && equalSaleValues(record[key], value))
}

export function canImportBookingDraft(
  sale: SaleState,
  profile: Parameters<typeof createInitialSaleState>[0],
  pendingAttempt: unknown,
) {
  return !pendingAttempt && equalSaleValues(sale, createInitialSaleState(profile))
}

export function prepareBookingImport({ draft, customers, catalogue, enableKitchenSend, currencyCode, itemLabel }: {
  draft: BookingPosDraft; customers: (Customer & { isActive?: boolean })[]; catalogue: DraftItem[]; enableKitchenSend: boolean;
  currencyCode: string; itemLabel: (item: Item) => string;
}): { kind: 'unavailable' } | { kind: 'ready'; rows: CartItem[]; customer: Customer } {
  if (enableKitchenSend) return { kind: 'unavailable' }
  const customer = customers.find(row => row.id === draft.customerId)
  if (!customer || customer.isActive === false || !draft.lines.length) return { kind: 'unavailable' }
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
