/**
 * The rules of the POS profile of the cashier (QA-014).
 *
 * The register carries the rules of the price and of the discount:
 * `allow_rate_change`, `allow_discount_change` and `max_discount_percent`.
 * The screen of the register hides the controls it has to hide, but the
 * screen is not the rule: the server is. A request that carries a price the
 * catalogue does not have, or a discount the register does not allow, is
 * refused here, whatever the client sent.
 *
 * The profile of the sale is the register the sale happens at: the register
 * of the shift the sale names, and otherwise the register the cashier works
 * at in the branch of the operation.
 *
 * Every amount is an exact decimal text at the decimals of the currency of
 * the company, and every operation is one of the operations of
 * `@/lib/money`.
 */

import { and, asc, desc, eq, inArray, type SQL } from 'drizzle-orm'
import {
  modifierGroupItems,
  modifierGroups,
  modifiers,
  posOpeningEntries,
  posProfileUsers,
  posProfiles,
} from '@/lib/db/schema'
import {
  addMoney,
  compareMoney,
  mulMoney,
  percentOf,
  roundMoney,
  subMoney,
  sumMoney,
} from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import { computeWeightedLinePrice } from '@/lib/pos/cart-money'
import { branchFilter, COMPANY_SCOPE, type BranchScope } from '@/lib/branches/scope'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbLike = any

/** The rules of the register that make a sale. */
export interface PosProfileRules {
  /** The id of the register. */
  profileId: string
  /** The name of the register, for the message of the refusal. */
  name: string
  /** Whether the cashier may sell another price than the one of the catalogue. */
  allowRateChange: boolean
  /** Whether the cashier may apply a discount. */
  allowDiscountChange: boolean
  /** The discount the cashier may give at most, in percent. */
  maxDiscountPercent: string
}

/**
 * The register of the sale: the register of the shift the sale names, and
 * otherwise the register the cashier works at (their default register, or
 * the first one they are assigned to) in the branch of the operation.
 *
 * A sale that names no register of the cashier has no rules: the request
 * comes from the back office, where there is no register to rule it.
 *
 * Station 1.9b (B2) and QA-014: only a register that is ACTIVE and that
 * belongs to the branch of the operation may rule the sale, and only when
 * the branch is inside the scope of the person. A register of another branch
 * (or a register that was deactivated) never rules a sale of this branch.
 */
export async function resolveSalePosProfileRules(
  db: DbLike,
  input: {
    tenantId: string
    userId: string
    /** The shift the sale names, if any. */
    posOpeningEntryId?: string | null
    /** The branch of the operation: the branch the sale happens at. */
    branchId?: string | null
    /** The scope of the person (station 1.9b). */
    scope?: BranchScope
  },
): Promise<PosProfileRules | null> {
  const scope = input.scope ?? COMPANY_SCOPE

  if (input.posOpeningEntryId) {
    const rows = await db
      .select({
        id: posProfiles.id,
        name: posProfiles.name,
        allowRateChange: posProfiles.allowRateChange,
        allowDiscountChange: posProfiles.allowDiscountChange,
        maxDiscountPercent: posProfiles.maxDiscountPercent,
      })
      .from(posOpeningEntries)
      .innerJoin(posProfiles, eq(posOpeningEntries.posProfileId, posProfiles.id))
      .where(and(
        eq(posOpeningEntries.id, input.posOpeningEntryId),
        eq(posOpeningEntries.tenantId, input.tenantId),
        eq(posProfiles.tenantId, input.tenantId),
        eq(posProfiles.branchId, posOpeningEntries.branchId),
        // Only an active register rules a sale.
        eq(posProfiles.status, 'active'),
        // The register of the shift is the register of the branch of the
        // operation.
        ...(input.branchId ? [eq(posOpeningEntries.branchId, input.branchId)] : []),
        ...(branchFilter(scope, posOpeningEntries.branchId)
          ? [branchFilter(scope, posOpeningEntries.branchId) as SQL]
          : []),
      ))
      .limit(1)
    if (rows.length > 0) return toRules(rows[0])
  }

  const conditions: SQL[] = [
    eq(posProfileUsers.userId, input.userId),
    eq(posProfileUsers.tenantId, input.tenantId),
    eq(posProfiles.tenantId, input.tenantId),
    // Only an active register rules a sale.
    eq(posProfiles.status, 'active'),
  ]
  // The register of the cashier is the register of the branch of the
  // operation: a register of another branch never rules this sale.
  if (input.branchId) conditions.push(eq(posProfiles.branchId, input.branchId))
  // Station 1.9b (B2): the register has to be inside the scope of the
  // person.
  const scoped = branchFilter(scope, posProfiles.branchId)
  if (scoped) conditions.push(scoped)

  const assignments = await db
    .select({
      id: posProfiles.id,
      name: posProfiles.name,
      allowRateChange: posProfiles.allowRateChange,
      allowDiscountChange: posProfiles.allowDiscountChange,
      maxDiscountPercent: posProfiles.maxDiscountPercent,
      isDefault: posProfileUsers.isDefault,
    })
    .from(posProfileUsers)
    .innerJoin(posProfiles, eq(posProfileUsers.posProfileId, posProfiles.id))
    .where(and(...conditions))
    // The default register of the cashier comes first, then the first one
    // they are assigned to. The order is fixed, so the same cashier always
    // gets the same register.
    .orderBy(desc(posProfileUsers.isDefault), asc(posProfiles.id))

  if (assignments.length === 0) return null
  return toRules(assignments[0])
}

function toRules(row: {
  id: string
  name: string
  allowRateChange: boolean
  allowDiscountChange: boolean
  maxDiscountPercent: string
}): PosProfileRules {
  return {
    profileId: row.id,
    name: row.name,
    allowRateChange: row.allowRateChange !== false,
    allowDiscountChange: row.allowDiscountChange !== false,
    maxDiscountPercent: row.maxDiscountPercent,
  }
}

/** One line of the cart, as the rules of the register read it. */
export interface SaleRuleLine {
  /** Saved gross allocation for a bill part whose posting quantity differs from its priced share. */
  discountBase?: string
  /** The id of the item of the catalogue, when the line has one. */
  itemId?: string | null
  /** The name of the line, for the message of the refusal. */
  name: string
  /** The price the request carries, at the decimals of the currency. */
  unitPrice: string
  /** The discount of the line, at the decimals of the currency. */
  discount: string
  /** The quantity of the line. */
  quantity: number
  /**
   * The weight of a weighed line, in kilograms, when the request carries
   * one. It is honoured only for an item the catalogue says may be
   * weighed: a weight on an item that is not weighed changes nothing.
   */
  weight?: number | null
  /**
   * The price the line must carry when it carries modifiers: the price of
   * the item plus the price of its modifiers.
   *
   * It is the price the database holds, never the price the client sent.
   */
  cataloguePrice?: string | null
}

/** The answer of the rules: the sale is allowed, or it is refused. */
export type PosProfileRuleCheck =
  | { ok: true }
  | { ok: false; status: number; code: string; error: string }

/**
 * Checks the cart of a sale against the rules of the register.
 *
 * The rules:
 * - the price of a line is the price of the item in the catalogue, unless
 *   the register allows the cashier to change it (`RATE_CHANGE_NOT_ALLOWED`).
 *   A line that carries a weight is a weighed line: the price it must carry
 *   is the price of the item of the catalogue multiplied by the weight, and
 *   the weight counts only for an item the catalogue says may be weighed;
 * - a discount, on a line or on the whole sale, needs the register to allow
 *   it (`DISCOUNT_NOT_ALLOWED`);
 * - no discount goes over the maximum of the register
 *   (`DISCOUNT_OVER_LIMIT`).
 */
export function checkPosProfileRules(input: {
  rules: PosProfileRules | null
  lines: readonly SaleRuleLine[]
  /** The price of the item in the catalogue, by id of the item. */
  cataloguePrices: ReadonlyMap<string, string>
  /**
   * The ids of the items of the catalogue that may be weighed
   * (`items.is_weighable`), read from the database by the caller. It is
   * never taken from the request: a client may not decide that an item is
   * weighed to sell it at a price the catalogue does not have.
   */
  weighableItemIds?: ReadonlySet<string>
  /** The discount of the whole sale. */
  headerDiscount: string
  /** The subtotal the discount of the whole sale is measured against. */
  subtotal: string
  currency: string
}): PosProfileRuleCheck {
  const rules = input.rules
  if (!rules) return { ok: true }
  const { currency } = input
  const zero = roundMoney('0', currency)

  // The price of a line is the price of the item in the catalogue.
  if (!rules.allowRateChange) {
    for (const line of input.lines) {
      if (!line.itemId) continue
      const cataloguePrice =
        line.cataloguePrice ?? input.cataloguePrices.get(line.itemId)
      if (cataloguePrice === undefined) continue
      const expectedPrice = expectedLinePrice(
        line,
        cataloguePrice,
        currency,
        input.weighableItemIds,
      )
      if (compareMoney(line.unitPrice, expectedPrice, currency) !== 0) {
        return {
          ok: false,
          status: 403,
          code: 'RATE_CHANGE_NOT_ALLOWED',
          error: `The price of "${line.name}" may not be changed at this register`,
        }
      }
    }
  }

  const discountedLines = input.lines.filter(
    (line) => compareMoney(line.discount, zero, currency) > 0,
  )
  const headerDiscount = input.headerDiscount
  const hasHeaderDiscount = compareMoney(headerDiscount, zero, currency) > 0

  // A discount needs the register to allow it.
  if (!rules.allowDiscountChange && (discountedLines.length > 0 || hasHeaderDiscount)) {
    return {
      ok: false,
      status: 403,
      code: 'DISCOUNT_NOT_ALLOWED',
      error: 'A discount may not be applied at this register',
    }
  }

  // No discount goes over the maximum of the register.
  //
  // The maximum is a share of the money of the line, and the comparison is
  // between money amounts: a discount of 15% on 1.050 KWD is 0.158, and
  // 0.158 is what the cashier may give. Comparing the reverse percentage
  // (0.158 of 1.050 is 15.048%) refused a discount that was inside the
  // limit, and it rounded a percentage at the decimals of the money.
  //
  // The cap of the cart is rounded ONCE and shared by the parts of the
  // cart: every line that carries a discount is measured against its own
  // share of the cap (rounded at the line), and the discount of the sale
  // has only the room that the lines left in the cap. Two lines that are
  // each at their own limit are inside the cap: the thousandth that the
  // rounding of the cap adds is the rounding of the cap, not a discount
  // over the limit, and it refuses nothing. A discount of the sale stacked
  // on top of the discounts of the lines is over the cap, and it is
  // refused.
  const maxPercent = rules.maxDiscountPercent
  const discountBase = (line: SaleRuleLine) =>
    line.discountBase ?? mulMoney(line.unitPrice, String(Math.abs(line.quantity)), currency)
  const cartBase = sumMoney(input.lines.map(discountBase), currency)
  const cartCap = percentOf(cartBase, maxPercent, currency)

  let totalLineDiscount = zero
  for (const line of discountedLines) {
    const lineBase = discountBase(line)
    const allowed = percentOf(lineBase, maxPercent, currency)
    if (compareMoney(line.discount, allowed, currency) > 0) {
      return {
        ok: false,
        status: 400,
        code: 'DISCOUNT_OVER_LIMIT',
        error: `The discount of "${line.name}" is over the maximum of ${maxPercent}%`,
      }
    }
    totalLineDiscount = addMoney(totalLineDiscount, line.discount, currency)
  }

  if (hasHeaderDiscount) {
    // The room the discount of the sale has: the share of the cap that the
    // subtotal gives, and the room the lines left in the cap. The smaller
    // of the two is the room.
    const saleShare = percentOf(input.subtotal, maxPercent, currency)
    const roomLeft = subMoney(cartCap, totalLineDiscount, currency)
    const room = compareMoney(roomLeft, zero, currency) > 0 ? roomLeft : zero
    const allowed =
      compareMoney(room, saleShare, currency) <= 0 ? room : saleShare
    if (compareMoney(headerDiscount, allowed, currency) > 0) {
      return {
        ok: false,
        status: 400,
        code: 'DISCOUNT_OVER_LIMIT',
        error: `The discount of the sale is over the maximum of ${maxPercent}%`,
      }
    }
  }

  return { ok: true }
}

/**
 * The price a line of the cart must carry when the register forbids a price
 * change.
 *
 * A line that carries a weight is a weighed line: the POS sells it as one
 * unit whose price is the price of the item of the catalogue multiplied by
 * the weight. The price the line must carry is computed with the very helper
 * the POS uses (`computeWeightedLinePrice`), so the rounding of the line is
 * the same on both sides and a weighed line is never refused for a rounding
 * of a thousandth.
 *
 * The weight is honoured only when the catalogue row of the item says the
 * item may be weighed (`items.is_weighable`, read from the database by the
 * caller). A weight on an item that is not weighed changes nothing: the line
 * is compared with the price of the catalogue, exactly as a line without a
 * weight. A line that carries modifiers is not a weighed line either: its
 * price is the price of the item plus the price of its modifiers, and the
 * comparison stays the normal one.
 */
function expectedLinePrice(
  line: SaleRuleLine,
  cataloguePrice: string,
  currency: string,
  weighableItemIds: ReadonlySet<string> | undefined,
): string {
  const weight = line.weight
  if (weight === null || weight === undefined) return cataloguePrice
  if (!line.itemId || !weighableItemIds?.has(line.itemId)) return cataloguePrice
  if (line.cataloguePrice !== null && line.cataloguePrice !== undefined) {
    return cataloguePrice
  }
  if (!Number.isFinite(weight) || weight <= 0) return cataloguePrice
  return computeWeightedLinePrice(cataloguePrice, weight, currency)
}

/**
 * The price of a cart line that carries modifiers.
 *
 * A line that carries modifiers is worth the price of the item plus the
 * price of its modifiers. The price of a modifier is the price of the
 * database: the client may not send a price of its own (QA-014).
 */
export interface CartLinePrice {
  /** The price the line must carry. */
  price: string
  /** Why the line may not be sold at all. */
  error?: string
}

/**
 * The prices of the cart lines that carry modifiers, by the index of the
 * line in the cart.
 *
 * Only the lines that carry modifiers are in the answer: a line without
 * modifiers carries the price of the catalogue.
 */
export async function resolveCartLinePrices(input: {
  db: DbLike
  tenantId: string
  currency: string
  /** The price of the items of the catalogue, by id of the item. */
  cataloguePrices: ReadonlyMap<string, string>
  /** The lines of the cart, with the modifiers the client sent. */
  lines: readonly {
    cartIndex: number
    itemId: string | null
    /** The name of the line, for the message of the refusal. */
    name?: string | null
    modifiers?: readonly { id: string }[] | undefined
  }[]
}): Promise<Map<number, CartLinePrice>> {
  const result = new Map<number, CartLinePrice>()
  const { currency } = input
  const modifierIds = [
    ...new Set(
      input.lines.flatMap((line) => (line.modifiers ?? []).map((modifier) => modifier.id)),
    ),
  ]
  if (modifierIds.length === 0) return result

  // The price of every modifier of the company, with the items its group
  // applies to. The price and the groups are read from the database: the
  // client sends the id of the modifier and nothing else.
  //
  // The modifiers that are not active are read as well: a modifier that is
  // not active is not a modifier the cashier may choose, and the line that
  // chooses it has to be refused.
  const rows = await input.db
    .select({
      id: modifiers.id,
      price: modifiers.price,
      groupId: modifiers.groupId,
      isActive: modifiers.isActive,
      groupIsActive: modifierGroups.isActive,
      maxSelections: modifierGroups.maxSelections,
      itemId: modifierGroupItems.itemId,
    })
    .from(modifiers)
    .innerJoin(modifierGroups, eq(modifiers.groupId, modifierGroups.id))
    .innerJoin(
      modifierGroupItems,
      eq(modifierGroupItems.modifierGroupId, modifierGroups.id),
    )
    .where(
      and(
        eq(modifiers.tenantId, input.tenantId),
        eq(modifierGroups.tenantId, input.tenantId),
        eq(modifierGroupItems.tenantId, input.tenantId),
        inArray(modifiers.id, modifierIds),
      ),
    )

  for (const line of input.lines) {
    const selected = line.modifiers ?? []
    if (selected.length === 0) continue
    const base = line.itemId ? input.cataloguePrices.get(line.itemId) : undefined
    if (base === undefined) continue
    const lineName = line.name ?? ''

    // A modifier counts only when it belongs to the line: it has to exist,
    // it has to be active, and its group has to apply to the item of the
    // line. A modifier that does not belong to the line refuses the line:
    // it is dropped silently otherwise, and the line is sold without it.
    // A modifier that was sent twice counts once.
    const chosen = new Map<string, { price: string; groupId: string; maxSelections: number | null }>()
    let invalid: string | null = null
    for (const modifier of selected) {
      const candidates = rows.filter(
        (candidate: { id: string; itemId: string | null }) =>
          candidate.id === modifier.id,
      )
      const row = candidates.find(
        (candidate: { id: string; itemId: string | null }) =>
          candidate.itemId === line.itemId,
      )
      if (!row || !row.isActive || !row.groupIsActive) {
        invalid = `The modifier "${modifier.id}" is not available for "${lineName}"`
        break
      }
      if (chosen.has(modifier.id)) continue
      chosen.set(modifier.id, {
        price: moneyText(row.price, currency),
        groupId: row.groupId,
        maxSelections: row.maxSelections ?? null,
      })
    }
    if (invalid) {
      result.set(line.cartIndex, { price: base, error: invalid })
      continue
    }

    // The group of a modifier may allow only a few of them. The refusal
    // keeps the line: it is never replaced by the price of the line.
    const perGroup = new Map<string, number>()
    for (const entry of chosen.values()) {
      perGroup.set(entry.groupId, (perGroup.get(entry.groupId) ?? 0) + 1)
    }
    const tooMany = [...perGroup.entries()].some(([groupId, count]) => {
      const maxSelections = [...chosen.values()].find(
        (entry) => entry.groupId === groupId,
      )?.maxSelections
      return (
        maxSelections !== null &&
        maxSelections !== undefined &&
        count > maxSelections
      )
    })
    if (tooMany) {
      result.set(line.cartIndex, {
        price: base,
        error: `Too many modifiers of the same group on "${lineName}"`,
      })
      continue
    }

    const total = sumMoney(
      [...chosen.values()].map((entry) => entry.price),
      currency,
    )
    result.set(line.cartIndex, { price: addMoney(base, total, currency) })
  }

  return result
}
