// KWD amounts of the Android demo sale travel as decimal strings with exactly
// three fractional digits (the mobile contract). Parsing and formatting happen
// on bigint mills (1 KWD = 1000 mills); no JS number ever holds an amount.

const KWD_PATTERN = /^(\d{1,9})\.(\d{3})$/

// numeric(14,3) holds at most 99999999999999.999; the accepted input range
// stays far below it, and the demo writer keeps every subtotal within it.
// BigInt(...) calls instead of literals keep the file inside the project's
// TypeScript target.
const MAX_KWD_MILLS = BigInt('999999999999')
const MILLS_PER_KWD = BigInt(1000)

/** Parses a contract KWD string ("12.500") into bigint mills, or null when the shape or range is wrong. */
export function parseKwdMills(text: string): bigint | null {
  const match = KWD_PATTERN.exec(text)
  if (!match) return null
  const mills = BigInt(match[1]) * MILLS_PER_KWD + BigInt(match[2])
  return mills > MAX_KWD_MILLS ? null : mills
}

/** Formats bigint mills back into the contract's exactly-three-fraction-digit KWD string, sign included. */
export function formatKwdMills(mills: bigint): string {
  const negative = mills < BigInt(0)
  const absolute = negative ? -mills : mills
  const whole = absolute / MILLS_PER_KWD
  const fraction = absolute % MILLS_PER_KWD
  return `${negative ? '-' : ''}${whole}.${fraction.toString().padStart(3, '0')}`
}
