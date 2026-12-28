/**
 * Persisted evidence of gift-card issuance on a sale.
 *
 * A gift-card line is non-returnable even after its catalogue item is
 * reclassified: the issued gift_cards rows that point at the sale are the
 * evidence of which line was an issuance line, together with the catalogue
 * classification the sale was priced with when it is still present.
 */

import { and, eq, inArray } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db/tenant-context'
import { giftCards, items } from '@/lib/db/schema'
import { moneyText } from '@/lib/utils/money-values'

export interface GiftIssuanceEvidenceLine {
  id?: string | null
  itemId?: string | null
  lineKind?: string | null
  unitPrice: string | number | null
  quantity: string | number | null
  lineCogs?: string | number | null
}

export interface IssuedGiftEvidence {
  /** Item ids of the sale lines that issued gift cards. */
  itemIds: Set<string>
  /** Sale line ids that issued gift cards, when the lines carry ids. */
  lineIds: Set<string>
}

function isZeroText(value: string | number | null | undefined): boolean {
  return /^0(?:\.0+)?$/.test(String(value ?? '').trim())
}

/**
 * Resolves the gift-card issuance lines of one sale from the persisted
 * issuance rows and the catalogue classification.
 */
export async function resolveIssuedGiftEvidence(
  db: TenantDb,
  tenantId: string,
  saleId: string,
  lines: readonly GiftIssuanceEvidenceLine[],
  currency: string,
): Promise<IssuedGiftEvidence> {
  const itemIds = new Set<string>()
  const lineIds = new Set<string>()
  if (lines.length === 0) return { itemIds, lineIds }

  const uniqueItemIds = [...new Set(lines.map((line) => line.itemId).filter((id): id is string => !!id))]
  const cards = await db
    .select({ initialBalance: giftCards.initialBalance })
    .from(giftCards)
    .where(and(
      eq(giftCards.tenantId, tenantId),
      eq(giftCards.purchaseSaleId, saleId),
    ))
  const currentItems = uniqueItemIds.length > 0
    ? await db
        .select({ id: items.id, isGiftCard: items.isGiftCard })
        .from(items)
        .where(and(eq(items.tenantId, tenantId), inArray(items.id, uniqueItemIds)))
    : []

  const currentGiftItemIds = new Set(
    currentItems.filter((item) => item.isGiftCard === true).map((item) => item.id),
  )
  for (const itemId of currentGiftItemIds) itemIds.add(itemId)
  for (const line of lines) {
    if (line.itemId && currentGiftItemIds.has(line.itemId)) {
      if (line.id) lineIds.add(line.id)
      itemIds.add(line.itemId)
    }
  }

  const cardCounts = new Map<string, number>()
  for (const card of cards) {
    const key = moneyText(card.initialBalance, currency)
    cardCounts.set(key, (cardCounts.get(key) ?? 0) + 1)
  }

  const candidates = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => line.itemId && line.lineKind !== 'service_charge')
  const prioritized = [
    ...candidates.filter(({ line }) => currentGiftItemIds.has(line.itemId as string)),
    ...candidates.filter(({ line }) =>
      !currentGiftItemIds.has(line.itemId as string) && isZeroText(line.lineCogs)),
    ...candidates.filter(({ line }) =>
      !currentGiftItemIds.has(line.itemId as string) && !isZeroText(line.lineCogs)),
  ]

  for (const { line } of prioritized) {
    if (!line.itemId) continue
    const quantity = Math.abs(Number(line.quantity))
    if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isInteger(quantity)) continue
    const key = moneyText(line.unitPrice ?? '0', currency)
    const available = cardCounts.get(key) ?? 0
    if (available < quantity) continue
    cardCounts.set(key, available - quantity)
    itemIds.add(line.itemId)
    if (line.id) lineIds.add(line.id)
  }

  return { itemIds, lineIds }
}
