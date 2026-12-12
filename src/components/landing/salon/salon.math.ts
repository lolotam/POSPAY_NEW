/**
 * The arithmetic of the salon split.
 *
 * Every amount is an integer number of fils, one thousand of them to a
 * dinar, so no amount is ever computed with a floating point number. The rules
 * are the ones of the demo on the page: the commission of a stylist is a
 * percentage of her own share of the service, and a returned service reverses
 * both commissions while the product stays on the invoice.
 *
 * The functions here are pure, so a test can call them without a browser.
 */

/** The price of the care shampoo, in fils. */
export const SHAMPOO_FILS = 6000

/** The prices of the service the demo offers, in fils. */
export const SERVICE_PRICES_FILS = [20000, 30000, 50000] as const

/** The bounds of the share slider, in percent. */
export const SHARE_MIN = 5
export const SHARE_MAX = 95
export const SHARE_STEP = 5

/** The bounds of the commission rates, in percent. */
export const RATE_MIN = 5
export const RATE_MAX = 50
export const RATE_STEP = 5

export interface SalonSplitInput {
  /** The price of the service, in fils. */
  serviceFils: number
  /** The share of the first stylist, in percent. */
  salmaSharePercent: number
  /** The commission rate of the first stylist, in percent. */
  salmaRatePercent: number
  /** The commission rate of the second stylist, in percent. */
  nouraRatePercent: number
  /** Whether the care shampoo is on the invoice. */
  includeShampoo: boolean
  /** Whether the whole service was returned. */
  returnedFullService: boolean
}

/** What one stylist earned out of the service. */
export interface SalonStaffResult {
  /** The share of the stylist, in percent. */
  sharePercent: number
  /** The share of the stylist, in fils. */
  shareFils: number
  /** The commission rate of the stylist, in percent. */
  ratePercent: number
  /** The commission of the original sale, in fils. */
  originalCommissionFils: number
  /** The commission after the return, in fils. */
  commissionFils: number
}

export interface SalonSplitResult {
  /** The price of the service, in fils. */
  serviceFils: number
  /** The price of the product on the invoice, in fils. */
  productFils: number
  /** The invoice as it stands: the service, minus the return, plus the product. */
  invoiceFils: number
  /** The returned amount of the service, in fils. */
  reversalFils: number
  salma: SalonStaffResult
  noura: SalonStaffResult
  /** The commission of both stylists after the return, in fils. */
  totalCommissionFils: number
}

/**
 * A percentage of an amount, rounded to the nearest fils.
 *
 * The product and the sum stay integers, so the result never depends on how
 * a floating point number rounds.
 */
function percentOf(amount: number, percent: number): number {
  return Math.floor((amount * percent + 50) / 100)
}

/** The split of one service between two stylists, and what each of them earns. */
export function calculateSalonSplit(input: SalonSplitInput): SalonSplitResult {
  const salmaShareFils = percentOf(input.serviceFils, input.salmaSharePercent)
  const nouraShareFils = input.serviceFils - salmaShareFils

  const salmaOriginal = percentOf(salmaShareFils, input.salmaRatePercent)
  const nouraOriginal = percentOf(nouraShareFils, input.nouraRatePercent)

  const returned = input.returnedFullService
  const productFils = input.includeShampoo ? SHAMPOO_FILS : 0

  return {
    serviceFils: input.serviceFils,
    productFils,
    invoiceFils: (returned ? 0 : input.serviceFils) + productFils,
    reversalFils: returned ? input.serviceFils : 0,
    salma: {
      sharePercent: input.salmaSharePercent,
      shareFils: salmaShareFils,
      ratePercent: input.salmaRatePercent,
      originalCommissionFils: salmaOriginal,
      commissionFils: returned ? 0 : salmaOriginal,
    },
    noura: {
      sharePercent: 100 - input.salmaSharePercent,
      shareFils: nouraShareFils,
      ratePercent: input.nouraRatePercent,
      originalCommissionFils: nouraOriginal,
      commissionFils: returned ? 0 : nouraOriginal,
    },
    totalCommissionFils: (returned ? 0 : salmaOriginal) + (returned ? 0 : nouraOriginal),
  }
}

/**
 * The amount as the invoice writes it: three decimals of a dinar.
 *
 * The decimals are written from the whole part and the rest, so a number is
 * never turned into a float on its way to the screen.
 */
export function formatFils(fils: number): string {
  const sign = fils < 0 ? '-' : ''
  const absolute = Math.abs(fils)
  const dinars = Math.floor(absolute / 1000)
  const rest = absolute % 1000
  return sign + dinars + '.' + String(rest).padStart(3, '0')
}
