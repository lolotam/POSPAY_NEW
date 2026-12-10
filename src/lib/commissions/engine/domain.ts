/**
 * The money primitives the engine needs, copied from the shared domain package of the
 * previous monorepo so the engine stays a pure module with no runtime dependency.
 *
 * A money value is an exact decimal: an integer bigint of minor units, where
 * one currency unit is 1000 minor units. Nothing is ever carried as a JS float.
 */

/** A money amount in minor units. */
export type Money = bigint;

/** The number of minor units in one currency unit — the Gulf currencies have three decimals. */
export const MINOR_PER_UNIT: Money = BigInt(1000);

/**
 * The largest amount that fits a Postgres numeric(14,3) column
 * (11 integer digits + 3 decimals). Anything larger is rejected here with a
 * clear message instead of being rejected by the database.
 */
export const MONEY_MAX: Money = BigInt(99_999_999_999_999);

/** The smallest negative amount allowed — the same limit as MONEY_MAX, negated. */
export const MONEY_MIN: Money = -MONEY_MAX;

const MONEY_TEXT = /^(-?)(\d+)(?:\.(\d{1,3}))?$/;

/**
 * Checks that a value is a valid money amount: a bigint inside the numeric(14,3)
 * range. The runtime type check is deliberate — a value arriving from JSON can be a
 * number, and the type checker cannot see that.
 *
 * @param value The amount in minor units
 * @returns The same value as a Money when it is valid
 */
export function assertMoney(value: bigint): Money {
  if (typeof value !== 'bigint') {
    throw new TypeError(`Money must be a bigint of minor units, got ${typeof value}`);
  }
  if (value > MONEY_MAX || value < MONEY_MIN) {
    throw new RangeError(`Money ${value} minor units is outside numeric(14,3)`);
  }
  return value;
}

/**
 * Parses a decimal money text (like "12.5", "-0.125" or a numeric coming back from
 * Postgres) into Money. More than three decimals is rejected and never rounded:
 * rounding is a calculation decision that belongs to roundMills, not to reading data.
 *
 * @param text The amount as decimal text, without spaces or a currency sign
 * @returns The amount in minor units
 */
export function parseMoney(text: string): Money {
  const match = MONEY_TEXT.exec(text);
  if (match === null) {
    throw new TypeError(`Invalid money string: "${text}"`);
  }
  const [, sign, whole = '0', fraction = ''] = match;
  const minorUnits = BigInt(whole) * MINOR_PER_UNIT + BigInt(fraction.padEnd(3, '0'));
  return assertMoney(sign === '-' ? -minorUnits : minorUnits);
}

/**
 * Rounds a fractional money amount (numerator / denominator) to the nearest minor unit —
 * half away from zero at the line level. The exact text rounds away from zero in
 * both directions (1.0005 becomes 1.001 and -1.0005 becomes -1.001), so a refund
 * stays the mirror image of the sale and the two net to exactly zero.
 * The fraction travels as a numerator and a denominator so no intermediate value
 * ever passes through a number.
 *
 * @param numerator The numerator in minor units — it may be negative
 * @param denominator The denominator — it must be positive
 * @returns The amount rounded to the nearest minor unit
 */
export function roundMills(numerator: bigint, denominator: bigint): Money {
  if (denominator <= BigInt(0)) {
    throw new RangeError(`roundMills denominator must be positive, got ${denominator}`);
  }
  const zero = BigInt(0);
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  const absRemainder = remainder < zero ? -remainder : remainder;
  if (absRemainder * BigInt(2) < denominator) {
    return assertMoney(quotient);
  }
  return assertMoney(numerator < zero ? quotient - BigInt(1) : quotient + BigInt(1));
}
