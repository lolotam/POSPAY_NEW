import type { ErrorCode } from './catalogue'

/**
 * The public codes a refusal of the split of a bill can carry.
 *
 * The refusals of the split name themselves with a code of their own, and the
 * contract of the API only knows the codes of its catalogue. A refusal whose
 * code is in the catalogue keeps it, so the client can show the reason of the
 * refusal; any other refusal is a conflict of the bill, and the contract says
 * so with the generic code of a conflict.
 */
export const SPLIT_ISSUE_CODES = {
  SPLIT_DELIVERY_FEE: 'SPLIT_DELIVERY_FEE',
  SPLIT_GIFT_CARD: 'SPLIT_GIFT_CARD',
  SPLIT_SERIAL_UNAVAILABLE: 'SPLIT_SERIAL_UNAVAILABLE',
  SPLIT_SERIAL_WAREHOUSE: 'SPLIT_SERIAL_WAREHOUSE',
} as const satisfies Record<string, ErrorCode>

/** The name of a public code a refusal of the split can carry. */
export type SplitIssueCode = keyof typeof SPLIT_ISSUE_CODES

/** True when the value names a public code of a refusal of the split. */
export function isSplitIssueCode(value: string): value is SplitIssueCode {
  return Object.prototype.hasOwnProperty.call(SPLIT_ISSUE_CODES, value)
}

/**
 * The public code of a refusal of the split.
 *
 * The message of the refusal is the code of the split. A code the contract
 * knows is kept, and any other refusal is a conflict of the bill: the money
 * of the bill does not add up, and the caller has to look at the bill again.
 */
export function splitIssueCode(message: string): ErrorCode {
  return isSplitIssueCode(message) ? message : 'CONFLICT'
}