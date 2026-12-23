/**
 * Test-support-only controls for `NEG-RETURN-SHARE` (016 T032 / station 4.11).
 *
 * Strictly outside production code: zero runtime switches, zero production hooks.
 * Defines the two independent return-share mutations (`posted` and `unposted`)
 * that substitute the whole return amount for an individual receipt's share.
 */

import type { DepositReturnAllocation } from '../deposits/return'
import { fromMinor, toMinor } from '@/lib/money/money'

export const RETURN_SHARE_RECEIPT_TYPES = ['posted', 'unposted'] as const
export type ReturnShareReceiptType = (typeof RETURN_SHARE_RECEIPT_TYPES)[number]

export type ReturnShareMutationManifestEntry = {
  id: `NEG-RETURN-SHARE:${ReturnShareReceiptType}`
  controlId: 'NEG-RETURN-SHARE'
  receiptType: ReturnShareReceiptType
  description: string
}

export const RETURN_SHARE_MUTATION_MANIFEST: readonly ReturnShareMutationManifestEntry[] = [
  {
    id: 'NEG-RETURN-SHARE:posted',
    controlId: 'NEG-RETURN-SHARE',
    receiptType: 'posted',
    description: 'Substitutes the whole return total for the share allocated to a posted receipt leg.',
  },
  {
    id: 'NEG-RETURN-SHARE:unposted',
    controlId: 'NEG-RETURN-SHARE',
    receiptType: 'unposted',
    description: 'Substitutes the whole return total for the share allocated to an unposted receipt leg.',
  },
] as const

const ZERO = BigInt(0)
let activeReturnShareMutation: ReturnShareReceiptType | null = null

export function setActiveReturnShareMutation(receiptType: ReturnShareReceiptType | null): void {
  activeReturnShareMutation = receiptType
}

export function getActiveReturnShareMutation(): ReturnShareReceiptType | null {
  return activeReturnShareMutation
}

export function resetReturnShareControls(): void {
  activeReturnShareMutation = null
}

export async function withReturnShareMutation<T>(
  receiptType: ReturnShareReceiptType,
  run: (entry: ReturnShareMutationManifestEntry) => Promise<T>,
): Promise<T> {
  const previous = activeReturnShareMutation
  setActiveReturnShareMutation(receiptType)
  try {
    const entry = RETURN_SHARE_MUTATION_MANIFEST.find(item => item.receiptType === receiptType)!
    return await run(entry)
  } finally {
    setActiveReturnShareMutation(previous)
  }
}

export function applyReturnShareMutation(
  allocations: readonly DepositReturnAllocation[],
  returnTotalMinor: bigint,
  mutation: ReturnShareReceiptType | null = activeReturnShareMutation,
): DepositReturnAllocation[] {
  return allocations.map(part => {
    const isPosted = part.receipt.postingState === 'posted'
    const shouldMutate =
      (mutation === 'posted' && isPosted) ||
      (mutation === 'unposted' && !isPosted)
    return {
      ...part,
      amount: shouldMutate ? returnTotalMinor : part.amount,
    }
  })
}

export class ReturnShareControlError extends Error {
  constructor(
    public readonly code: 'NEG_RETURN_SHARE_DETECTED',
    public readonly receiptType: ReturnShareReceiptType | 'mixed',
    public readonly detail: string,
  ) {
    super(`${code} (${receiptType}): ${detail}`)
    this.name = 'ReturnShareControlError'
  }
}

/**
 * Pre-write invariant check rejecting any allocation split where a receipt leg
 * substitutes the whole return for its share or exceeds its applied principal.
 */
export function assertReturnShareSplitInvariant(input: {
  allocations: readonly DepositReturnAllocation[]
  expectedShareMinor: bigint
  returnTotalMinor: bigint
  currency: string
  mutation?: ReturnShareReceiptType | null
}): void {
  const totalAllocated = input.allocations.reduce((sum, part) => sum + part.amount, ZERO)
  for (const part of input.allocations) {
    const appliedAmount = toMinor(part.apply.amount, input.currency)
    const legType: ReturnShareReceiptType = part.receipt.postingState === 'posted' ? 'posted' : 'unposted'
    if (part.amount > appliedAmount) {
      throw new ReturnShareControlError(
        'NEG_RETURN_SHARE_DETECTED',
        input.mutation ?? legType,
        `Leg ${fromMinor(part.amount, input.currency)} exceeds applied amount ${fromMinor(appliedAmount, input.currency)}`,
      )
    }
    if (part.amount > input.returnTotalMinor) {
      throw new ReturnShareControlError(
        'NEG_RETURN_SHARE_DETECTED',
        input.mutation ?? legType,
        `Leg ${fromMinor(part.amount, input.currency)} exceeds return total ${fromMinor(input.returnTotalMinor, input.currency)}`,
      )
    }
  }
  if (totalAllocated !== input.expectedShareMinor) {
    throw new ReturnShareControlError(
      'NEG_RETURN_SHARE_DETECTED',
      input.mutation ?? 'mixed',
      `Allocated total ${fromMinor(totalAllocated, input.currency)} does not equal expected share ${fromMinor(input.expectedShareMinor, input.currency)}`,
    )
  }
  if (totalAllocated > input.returnTotalMinor) {
    throw new ReturnShareControlError(
      'NEG_RETURN_SHARE_DETECTED',
      input.mutation ?? 'mixed',
      `Allocated total ${fromMinor(totalAllocated, input.currency)} exceeds return total ${fromMinor(input.returnTotalMinor, input.currency)}`,
    )
  }
}
