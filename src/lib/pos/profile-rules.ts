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
 * at.
 *
 * Every amount is an exact decimal text at the decimals of the currency of
 * the company, and every operation is one of the operations of
 * `@/lib/money`.
 */

import { and, eq } from 'drizzle-orm'
import { posOpeningEntries, posProfileUsers, posProfiles } from '@/lib/db/schema'
import { compareMoney, mulDivMoney, mulMoney, roundMoney, subMoney } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'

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
 * the first one they are assigned to).
 *
 * A sale that names no register of the cashier has no rules: the request
 * comes from the back office, where there is no register to rule it.
 */
export async function resolveSalePosProfileRules(
  db: DbLike,
  input: {
    tenantId: string
    userId: string
    /** The shift the sale names, if any. */
    posOpeningEntryId?: string | null
  },
): Promise<PosProfileRules | null> {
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
      ))
      .limit(1)
    if (rows.length > 0) return toRules(rows[0])
  }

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
    .where(and(
      eq(posProfileUsers.userId, input.userId),
      eq(posProfileUsers.tenantId, input.tenantId),
    ))

  if (assignments.length === 0) return null
  // The default register of the cashier comes first, then the first one they
  // are assigned to.
  const chosen = assignments.find((row: { isDefault: boolean }) => row.isDefault) ?? assignments[0]
  return toRules(chosen)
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
  /** The quantity of the line. */
  quantity: number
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
 *   the register allows the cashier to change it (`RATE_CHANGE_NOT_ALLOWED`);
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
      const cataloguePrice = input.cataloguePrices.get(line.itemId)
      if (cataloguePrice === undefined) continue
      if (compareMoney(line.unitPrice, cataloguePrice, currency) !== 0) {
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
  const maxPercent = rules.maxDiscountPercent
  for (const line of discountedLines) {
    const lineBase = mulMoney(line.unitPrice, String(Math.abs(line.quantity)), currency)
    const percent = percentOf(line.discount, lineBase, currency)
    if (compareMoney(percent, maxPercent, currency) > 0) {
      return {
        ok: false,
        status: 400,
        code: 'DISCOUNT_OVER_LIMIT',
        error: `The discount of "${line.name}" is over the maximum of ${maxPercent}%`,
      }
    }
  }
  if (hasHeaderDiscount) {
    const percent = percentOf(headerDiscount, input.subtotal, currency)
    if (compareMoney(percent, maxPercent, currency) > 0) {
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
 * The share of a base an amount is, in percent.
 *
 * The percentage is a number, not money: it is computed with the money
 * module at the decimals of the currency, so the comparison with the
 * maximum of the register is exact.
 */
function percentOf(amount: string, base: string, currency: string): string {
  const zero = roundMoney('0', currency)
  if (compareMoney(base, zero, currency) <= 0) return zero
  const percent = mulDivMoney(amount, '100', base, currency)
  return compareMoney(percent, zero, currency) < 0 ? zero : percent
}
