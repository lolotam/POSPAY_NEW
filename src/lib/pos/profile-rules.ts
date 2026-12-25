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
  absMoney,
  compareMoney,
  fromMinor,
  mulMoney,
  percentOf,
  roundMoney,
  subMoney,
  sumMoney,
  toMinor,
} from '@/lib/money'
import { displayAmount, moneyText } from '@/lib/utils/money-values'
import {
  computeMeasuredLineCharge,
  computeUnitLineTotal,
  computeWeightedLinePrice,
} from '@/lib/pos/cart-money'
import { parseConversionFactor, pow10 } from '@/lib/uom/decimal'
import { roundHalfUpRatio } from '@/lib/uom/money'
import { parseQuantity } from '@/lib/uom/quantity'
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
  /** The id of the item of the catalogue, when the line has one. */
  itemId?: string | null
  /** The name of the line, for the message of the refusal. */
  name: string
  /** The price the request carries, at the decimals of the currency. */
  unitPrice: string
  /** The discount of the line, at the decimals of the currency. */
  discount: string
  /**
   * The quantity of the line: a number, as the legacy register sends it, or
   * exact decimal text (a unit-aware line may carry four decimals).
   */
  quantity: number | string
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
  /**
   * The price of the unit the line is sold in (station 6.1): the explicit
   * price of the unit when it has one, an authorised zero included. Without
   * it the price of the unit is the base price times the conversion factor.
   */
  selectedUnitPrice?: string | null
  /** The price of one base unit of the item, when the caller resolved it. */
  baseUnitPrice?: string | null
  /** Base units per selected unit ('24' = 24 pieces a carton, '0.001' = a gram of a kilogram). */
  conversionFactor?: string | null
  /** The reading of the scale of a measured line. It is honoured only for an item the catalogue says may be weighed. */
  measuredQuantity?: string | number | null
  measurementUnitCode?: string | null
  /**
   * The price of the modifiers of ONE unit of the line. When it is not said
   * and `cataloguePrice` is, the share the catalogue price holds over the
   * price of the item is the price of the modifiers, on a line that carries
   * no unit evidence only: there the catalogue price of the line is the price
   * of its unit, and nothing is read into it.
   */
  modifiersPrice?: string | null
  /**
   * The total the request carries for the line: its gross subtotal before
   * any discount and before any tax (the charge of its quantity plus its
   * modifiers), never the net total the discount or the tax left. When it is
   * there, the line is checked against its exact total too.
   */
  lineTotal?: string | null
  /**
   * The price of the unit the server authorised for this very line (the line
   * of a held sale, an accepted document). It is compared as it is: nothing
   * recomputes it.
   */
  authorisedUnitPrice?: string | null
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
 * - a line that names its unit (station 6.1) is checked against the price of
 *   that unit: the price the server authorised for the line, or the charge of
 *   its reading of the scale, or the exact rate of the unit it selected. When
 *   the request carries the total of the line, that total is checked against
 *   the exact total of the line too, so a rate that was rounded too early is
 *   refused (`RATE_CHANGE_NOT_ALLOWED`). A line that carries the price it must
 *   have is checked even when the catalogue holds no price for its item;
 * - a discount, on a line or on the whole sale, needs the register to allow
 *   it (`DISCOUNT_NOT_ALLOWED`);
 * - no discount goes over the maximum of the register
 *   (`DISCOUNT_OVER_LIMIT`). The maximum is a share of the money of the line:
 *   the exact total the server computes for a line whose price it verified,
 *   and otherwise its unit price times its quantity. The total the request
 *   carries for a line is that money only when it is the total the server
 *   computes: a total nobody verified never raises the maximum.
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

  // The price of a line is the price of the item in the catalogue. A line that
  // names its unit (station 6.1) is checked against the price of that unit,
  // computed from the exact rate; a line of the legacy register against the
  // price of the catalogue.
  if (!rules.allowRateChange) {
    for (const line of input.lines) {
      if (!line.itemId) continue
      const cataloguePrice =
        line.cataloguePrice ?? input.cataloguePrices.get(line.itemId)
      // A line the catalogue does not price is left alone, as it always was. A
      // line that names the price it must carry (station 6.1) is checked without
      // the catalogue: the price the server authorised for it, the price of its
      // base unit and the price of its unit need no catalogue price.
      if (cataloguePrice === undefined && !lineNamesItsOwnPrice(line)) continue
      if (!lineCarriesCataloguePrice(line, cataloguePrice, currency, input)) {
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
  const cartBase = sumMoney(
    input.lines.map((line) => computeRuleLineBase(line, currency, input)),
    currency,
  )
  const cartCap = percentOf(cartBase, maxPercent, currency)

  let totalLineDiscount = zero
  for (const line of discountedLines) {
    const lineBase = computeRuleLineBase(line, currency, input)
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

// ==================== Lines that name their unit (station 6.1, 018 T088) ====================

const ZERO_MINOR = BigInt(0)

/** What the rules of the register need beside the line they read. */
interface RuleCheckContext {
  rules: PosProfileRules | null
  /** The price of the item in the catalogue, by id of the item. */
  cataloguePrices: ReadonlyMap<string, string>
  weighableItemIds?: ReadonlySet<string>
}

/**
 * The magnitude of the quantity of a line, as exact decimal text.
 *
 * A decimal text is handed over without its sign. A number is written as the
 * decimal it stands for: the text the runtime gives it or, when a product of
 * floats left the noise of its binary form beyond the twelfth decimal
 * (0.1 + 0.2), that noise dropped. A quantity a sale accepts has at most three
 * decimals, so its text here is the text it always had.
 */
function absDecimalQuantity(quantity: number | string): string {
  if (typeof quantity === 'string') {
    const text = quantity.trim()
    return text.startsWith('-') ? text.slice(1) : text
  }
  return String(displayAmount(Math.abs(quantity)))
}

/** True when the value is a positive exact decimal, as the reading of a scale must be. */
function isPositiveDecimal(value: string | number | null | undefined): boolean {
  if (value === null || value === undefined) return false
  try {
    return parseQuantity(value, { allowNegative: false, allowZero: false }).coefficient > ZERO_MINOR
  } catch {
    return false
  }
}

function hasText(value: string | null | undefined): value is string {
  return value !== null && value !== undefined && value.trim() !== ''
}

/** The price of a unit with the price of the modifiers of one unit added. */
function addModifiers(unitPrice: string, modifiers: string | null, currency: string): string {
  return modifiers === null ? unitPrice : addMoney(unitPrice, modifiers, currency)
}

/**
 * True when the line itself says what price it must carry: the price the server
 * authorised for it, or the price of its base unit, or the price of its unit.
 * Such a line is checked even when the catalogue holds no price for its item.
 */
function lineNamesItsOwnPrice(line: SaleRuleLine): boolean {
  return line.authorisedUnitPrice != null
    || line.baseUnitPrice != null
    || line.selectedUnitPrice != null
}

/** True when the conversion factor of a line is absent or is exactly 1. A factor that cannot be read is never taken for 1. */
function isUnitConversionFactor(conversionFactor: string | null | undefined): boolean {
  if (!hasText(conversionFactor)) return true
  try {
    return parseConversionFactor(conversionFactor).scaled9 === pow10(9)
  } catch {
    return false
  }
}

/**
 * True when the line carries the unit evidence of station 6.1: a price the
 * server authorised for it, the price of its unit or of its base unit, a
 * reading of the scale, or a conversion factor that is not 1.
 *
 * On such a line the catalogue price is the price of the UNIT the line is sold
 * in. What it holds over the price of the item in the catalogue is then a
 * difference of units (a carton of 24 over one piece), never the price of
 * modifiers.
 */
function lineCarriesUnitEvidence(line: SaleRuleLine): boolean {
  return line.authorisedUnitPrice != null
    || line.selectedUnitPrice != null
    || line.baseUnitPrice != null
    || line.measuredQuantity != null
    || !isUnitConversionFactor(line.conversionFactor)
}

/**
 * The price of the modifiers of ONE unit of the line.
 *
 * It is `modifiersPrice` when the caller says it. A caller of the shape the
 * route always had says it another way: it passes, as the catalogue price of
 * the line, the price of the item WITH its modifiers (`resolveCartLinePrices`),
 * and what that price holds over the price of the item in the catalogue is the
 * price of the modifiers. That is read on a line that carries no unit
 * evidence only (`lineCarriesUnitEvidence`): there the catalogue price of the
 * line is the price of its unit, and the difference is not modifiers. Without
 * either, the line carries no modifiers here.
 */
function modifiersPriceOf(
  line: SaleRuleLine,
  currency: string,
  input: RuleCheckContext,
): string | null {
  if (hasText(line.modifiersPrice)) return roundMoney(line.modifiersPrice, currency)
  if (lineCarriesUnitEvidence(line)) return null
  if (hasText(line.cataloguePrice) && line.itemId) {
    const itemPrice = input.cataloguePrices.get(line.itemId)
    if (itemPrice !== undefined) {
      const share = subMoney(line.cataloguePrice, roundMoney(itemPrice, currency), currency)
      if (compareMoney(share, '0', currency) > 0) return share
    }
  }
  return null
}

type LinePriceVerdict =
  /** A line of the legacy register: it names no unit, and the catalogue prices it. */
  | { kind: 'legacy' }
  /** The price the line must carry: its unit price, and the total of the line in minor units. */
  | { kind: 'authorised'; unitPrice: string; totalMinor: bigint }
  /** A unit price that cannot be computed exactly is never a price the catalogue authorised. */
  | { kind: 'unverifiable' }

function isWeighable(line: SaleRuleLine, input: RuleCheckContext): boolean {
  return line.itemId ? input.weighableItemIds?.has(line.itemId) === true : false
}

/** The price the line must carry, in the order the server trusts its sources. */
function computeAuthorisedLine(
  line: SaleRuleLine,
  cataloguePrice: string | undefined,
  currency: string,
  input: RuleCheckContext,
): LinePriceVerdict {
  const modifiers = modifiersPriceOf(line, currency, input)
  const quantityText = absDecimalQuantity(line.quantity)

  // 1. The price the server authorised for this very line: it is compared as
  //    it is, and nothing recomputes it.
  if (line.authorisedUnitPrice != null) {
    const unitPrice = addModifiers(line.authorisedUnitPrice, modifiers, currency)
    return {
      kind: 'authorised',
      unitPrice,
      totalMinor: toMinor(mulMoney(unitPrice, quantityText, currency), currency),
    }
  }

  // The explicit price of the unit, and the base price its rate is computed
  // from when the unit has none.
  const explicitUnitPrice = line.selectedUnitPrice ?? undefined
  const baseUnitPrice = line.baseUnitPrice
    ?? (line.itemId ? input.cataloguePrices.get(line.itemId) : undefined)
    ?? cataloguePrice
  // The explicit price wins over the base price, which is not read then: where
  // there is no base price it stands in its place. Without either there is no
  // rate the catalogue authorised.
  let priceBase: string
  if (baseUnitPrice !== undefined) {
    priceBase = baseUnitPrice
  } else if (explicitUnitPrice !== undefined) {
    priceBase = explicitUnitPrice
  } else {
    return { kind: 'unverifiable' }
  }

  // 2. A measured line: ONE commercial unit, charged by its reading from the
  //    exact rate. The reading counts for a weighable item and a positive
  //    decimal only; any other reading is left alone and the unit is priced
  //    from what else the line names.
  if (line.measuredQuantity != null && isWeighable(line, input) && isPositiveDecimal(line.measuredQuantity)) {
    const charge = computeMeasuredLineCharge({
      baseUnitPrice: priceBase,
      explicitUnitPrice,
      conversionFactor: line.conversionFactor ?? '1',
      measuredQuantity: line.measuredQuantity,
      currency,
    })
    return {
      kind: 'authorised',
      unitPrice: addModifiers(charge.charge, modifiers, currency),
      totalMinor: charge.chargeMinor + (modifiers === null ? ZERO_MINOR : toMinor(modifiers, currency)),
    }
  }

  // 3. A line sold in a selected unit. The unit price the line shows is the
  //    exact rate rounded once; the total of the line is rounded once from the
  //    exact rate too, never from the price it shows. So 350 g at 2.400 KWD/kg
  //    are shown at 0.002 a gram and total 0.840: a total of 0.700 is refused.
  const unit = computeUnitLineTotal({
    unitPrice: explicitUnitPrice,
    baseUnitPrice,
    conversionFactor: line.conversionFactor,
    quantity: quantityText,
    currency,
  })
  return {
    kind: 'authorised',
    unitPrice: addModifiers(
      fromMinor(roundHalfUpRatio(unit.rate.numerator, unit.rate.denominator), currency),
      modifiers,
      currency,
    ),
    totalMinor: unit.totalMinor
      + (modifiers === null ? ZERO_MINOR : toMinor(mulMoney(modifiers, quantityText, currency), currency)),
  }
}

/**
 * Resolves the price a line must carry when the register forbids a price
 * change, by what names the unit of the line:
 *
 * - a line that names no unit is a line of the legacy register (`legacy`);
 * - a line with only a reading of the scale is a measured line when the
 *   catalogue says the item may be weighed and the reading is a positive
 *   decimal; otherwise the reading changes nothing and the line is legacy;
 * - any other line is priced from its unit: the price the server authorised
 *   for it, else its measurement, else the unit it selected.
 *
 * A unit price that cannot be computed exactly (a factor or a price that is
 * not an exact decimal) is `unverifiable`: it is refused, never accepted.
 */
function authorisedLineVerdict(
  line: SaleRuleLine,
  cataloguePrice: string | undefined,
  currency: string,
  input: RuleCheckContext,
): LinePriceVerdict {
  const namesUnit = line.authorisedUnitPrice != null
    || line.selectedUnitPrice != null
    || line.conversionFactor != null
    || line.baseUnitPrice != null
  if (!namesUnit && (!isWeighable(line, input) || !isPositiveDecimal(line.measuredQuantity))) {
    return { kind: 'legacy' }
  }
  try {
    return computeAuthorisedLine(line, cataloguePrice, currency, input)
  } catch {
    return { kind: 'unverifiable' }
  }
}

/**
 * Whether the unit price of a line is the price the catalogue holds for it.
 *
 * A legacy line is compared with the price of the catalogue (times its weight
 * for a weighed line). A line that names its unit is compared with the price
 * of that unit, and, when the request carries the total of the line, the total
 * is compared with the exact total of the line as well: a unit price can be
 * the rounded display price of a rate and still hide a total computed from a
 * rate that was rounded too early.
 */
function lineCarriesCataloguePrice(
  line: SaleRuleLine,
  cataloguePrice: string | undefined,
  currency: string,
  input: RuleCheckContext,
): boolean {
  const verdict = authorisedLineVerdict(line, cataloguePrice, currency, input)
  if (verdict.kind === 'legacy') {
    // A line of the legacy register is read with the price of the catalogue;
    // the caller leaves alone the line the catalogue does not price.
    return cataloguePrice !== undefined && compareMoney(
      line.unitPrice,
      expectedLinePrice(line, cataloguePrice, currency, input.weighableItemIds),
      currency,
    ) === 0
  }
  if (verdict.kind === 'unverifiable') return false
  if (compareMoney(line.unitPrice, verdict.unitPrice, currency) !== 0) return false
  if (!hasText(line.lineTotal)) return true
  return compareMoney(
    absMoney(line.lineTotal, currency),
    fromMinor(verdict.totalMinor, currency),
    currency,
  ) === 0
}

/**
 * The money of one line that its discount is measured against.
 *
 * - When the register forbids a price change and the line names its unit, it
 *   is the exact total the server computes for the line (its charge and the
 *   modifiers of every unit): the price of the line was verified against that
 *   one, so it is the money of the line.
 * - When the register allows a price change, the total the request carries
 *   counts only when it is the total the server computes for a line sold at
 *   the price the server computes: 350 g at 2.400 KWD/kg are 0.840, and never
 *   0.700, the product of the price the line shows. Any other total is left
 *   alone: a total nobody verified would raise the maximum of the register.
 * - Every other line is its unit price times its quantity, which is what it
 *   always was: for a line of the legacy register nothing changes.
 *
 * The price and the quantity are read without their sign, so a negative price
 * never makes a negative base.
 */
function computeRuleLineBase(
  line: SaleRuleLine,
  currency: string,
  input: RuleCheckContext,
): string {
  const absUnitPrice = absMoney(line.unitPrice, currency)
  const submittedBase = mulMoney(absUnitPrice, absDecimalQuantity(line.quantity), currency)
  const rules = input.rules
  if (!rules) return submittedBase

  const cataloguePrice = line.cataloguePrice
    ?? (line.itemId ? input.cataloguePrices.get(line.itemId) : undefined)
  const verdict = authorisedLineVerdict(line, cataloguePrice, currency, input)
  if (verdict.kind !== 'authorised') return submittedBase
  const authorisedUnitPrice = verdict.unitPrice
  const authorisedLineTotal = fromMinor(verdict.totalMinor, currency)

  // The register forbids a price change: the price of the line is known to be
  // the one the server computed, and so is its total.
  if (!rules.allowRateChange) return authorisedLineTotal

  // The register allows a price change: the total of the request is taken
  // only when it is the total of the price the server computed.
  if (!hasText(line.lineTotal)) return submittedBase
  const lineTotal = absMoney(line.lineTotal, currency)
  return compareMoney(absUnitPrice, authorisedUnitPrice, currency) === 0
    && compareMoney(lineTotal, authorisedLineTotal, currency) === 0
    ? lineTotal
    : submittedBase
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
  /** The price of the modifiers of the line: the price above less the price of the unit. Not there on a refusal. */
  modifiersTotal?: string
}

/**
 * The prices of the cart lines that carry modifiers, by the index of the
 * line in the cart.
 *
 * Only the lines that carry modifiers are in the answer: a line without
 * modifiers carries the price of the catalogue.
 *
 * The price of a line is the price of its unit plus the price of its
 * modifiers. The price of the unit is the one the caller resolved
 * (`basePrice`: the price of the selected unit, station 6.1) and otherwise
 * the price of the item in the catalogue.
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
    /** The price of the unit the line is sold in, before the modifiers; the catalogue price of the item when it is not said. */
    basePrice?: string | null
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
    const base = hasText(line.basePrice)
      ? line.basePrice
      : line.itemId ? input.cataloguePrices.get(line.itemId) : undefined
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
    result.set(line.cartIndex, { price: addMoney(base, total, currency), modifiersTotal: total })
  }

  return result
}
