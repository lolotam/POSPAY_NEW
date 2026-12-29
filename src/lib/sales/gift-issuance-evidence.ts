/**
 * Persisted evidence of gift-card issuance on a sale.
 *
 * A gift-card line is non-returnable even after its catalogue item is
 * reclassified: the issued gift_cards rows that point at the sale are the
 * evidence of which line was an issuance line, together with the catalogue
 * classification the sale was priced with when it is still present.
 */

import { and, eq, inArray } from 'drizzle-orm'
import { compareMoney } from '@/lib/money'
import type { TenantDb } from '@/lib/db/tenant-context'
import { giftCards, items } from '@/lib/db/schema'
import { moneyText } from '@/lib/utils/money-values'

export interface GiftIssuanceEvidenceLine {
  id?: string | null
  itemId?: string | null
  lineKind?: string | null
  unitPrice: string | number | null
  quantity: string | number | null
  discount?: string | number | null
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

function isZeroCogs(value: string | number | null | undefined): boolean {
  return value === null || value === undefined || isZeroText(value)
}

function lineQuantity(line: GiftIssuanceEvidenceLine): number | null {
  const quantity = Math.abs(Number(line.quantity))
  if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isInteger(quantity)) return null
  return quantity
}

function markLine(
  line: GiftIssuanceEvidenceLine,
  itemIds: Set<string>,
  lineIds: Set<string>,
): void {
  if (line.itemId) itemIds.add(line.itemId)
  if (line.id) lineIds.add(line.id)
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
  const cardCounts = new Map<string, number>()
  for (const card of cards) {
    const key = moneyText(card.initialBalance, currency)
    cardCounts.set(key, (cardCounts.get(key) ?? 0) + 1)
  }

  // 1. The catalogue-classified gift lines are certain. Mark them and consume
  // their issued cards before the fallback matches lines the catalogue no
  // longer calls a gift card.
  for (const line of lines) {
    if (!line.itemId || !currentGiftItemIds.has(line.itemId)) continue
    markLine(line, itemIds, lineIds)
    const key = moneyText(line.unitPrice ?? '0', currency)
    const available = cardCounts.get(key) ?? 0
    const quantity = lineQuantity(line)
    if (available > 0 && quantity !== null) {
      cardCounts.set(key, Math.max(0, available - quantity))
    }
  }

  const candidatesByTier: Array<Array<{ line: GiftIssuanceEvidenceLine; quantity: number; key: string }>> = [
    [],
    [],
  ]
  for (const line of lines) {
    if (!line.itemId || currentGiftItemIds.has(line.itemId) || line.lineKind === 'service_charge') continue
    if (compareMoney(line.discount ?? '0', '0', currency) > 0) continue
    const quantity = lineQuantity(line)
    if (quantity === null) continue
    const tier = isZeroCogs(line.lineCogs) ? 0 : 1
    candidatesByTier[tier].push({
      line,
      quantity,
      key: moneyText(line.unitPrice ?? '0', currency),
    })
  }

  // 2. Match the remaining persisted evidence by tier (zero-COGS first, which
  // covers restaurant sale lines stored with line_cogs NULL) and by the exact
  // face value. When the candidate units in one tied tier exceed the cards
  // issued at that face, the evidence is ambiguous: mark every candidate in
  // the tied tier as non-returnable rather than letting an ordinary same-price
  // line absorb the evidence and leave the issued gift refundable.
  for (const tier of candidatesByTier) {
    const groups = new Map<string, Array<{ line: GiftIssuanceEvidenceLine; quantity: number }>>()
    for (const candidate of tier) {
      const group = groups.get(candidate.key) ?? []
      group.push({ line: candidate.line, quantity: candidate.quantity })
      groups.set(candidate.key, group)
    }
    for (const [key, group] of groups) {
      const available = cardCounts.get(key) ?? 0
      if (available <= 0) continue
      const candidateUnits = group.reduce((sum, candidate) => sum + candidate.quantity, 0)
      for (const candidate of group) {
        markLine(candidate.line, itemIds, lineIds)
      }
      cardCounts.set(key, candidateUnits > available ? 0 : available - candidateUnits)
    }
  }

  return { itemIds, lineIds }
}
