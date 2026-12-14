/**
 * The insurers of the Gulf that a new company starts with.
 *
 * The list is the Kuwait-first list of the product: the insurers a garage in
 * Kuwait meets first. The number of a claim is a placeholder, so a company
 * never carries the number of a market that is not its own.
 */

export interface DefaultGccInsurer {
  name: string
  shortName: string
  claimHotline: string
}

/** The placeholder of a claim number of the Gulf. */
export const GCC_CLAIM_HOTLINE_PLACEHOLDER = '+965 XXXX XXXX'

export const defaultGccInsurers: DefaultGccInsurer[] = [
  { name: 'Gulf Insurance Group', shortName: 'GIG', claimHotline: GCC_CLAIM_HOTLINE_PLACEHOLDER },
  { name: 'Warba Insurance', shortName: 'Warba', claimHotline: GCC_CLAIM_HOTLINE_PLACEHOLDER },
  { name: 'Kuwait Insurance Company', shortName: 'KIC', claimHotline: GCC_CLAIM_HOTLINE_PLACEHOLDER },
  { name: 'Al Ahleia Insurance Group', shortName: 'Al Ahleia', claimHotline: GCC_CLAIM_HOTLINE_PLACEHOLDER },
  { name: 'Burgan Takaful Insurance', shortName: 'Burgan Takaful', claimHotline: GCC_CLAIM_HOTLINE_PLACEHOLDER },
  { name: 'Qatar Insurance Company', shortName: 'QIC', claimHotline: GCC_CLAIM_HOTLINE_PLACEHOLDER },
  { name: 'Bahrain Kuwait Insurance', shortName: 'BKI', claimHotline: GCC_CLAIM_HOTLINE_PLACEHOLDER },
  { name: 'Kuwait Finance House Takaful', shortName: 'KFH', claimHotline: GCC_CLAIM_HOTLINE_PLACEHOLDER },
  { name: 'Orient Insurance', shortName: 'Orient', claimHotline: GCC_CLAIM_HOTLINE_PLACEHOLDER },
  { name: 'Dubai Insurance', shortName: 'DIC', claimHotline: GCC_CLAIM_HOTLINE_PLACEHOLDER },
]
