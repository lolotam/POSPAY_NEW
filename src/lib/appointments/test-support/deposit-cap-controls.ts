/**
 * Test-support-only controls for `NEG-REMAINING-CAP` (016 T031).
 *
 * Strictly outside production code: zero runtime switches, zero production imports.
 * Defines the four independent deduction mutations (`applied`, `credited`,
 * `refunded`, `reserved`) where gross `collected` principal is substituted for
 * remaining principal by dropping exactly one deduction term at a time.
 */

import { depositBalance, requireDepositClaim, type DepositTotals } from '../deposits/balance'
import type { DepositSource } from '../deposits/liability'

export const DEPOSIT_CAP_DEDUCTIONS = ['applied', 'credited', 'refunded', 'reserved'] as const
export type DepositCapDeduction = (typeof DEPOSIT_CAP_DEDUCTIONS)[number]

export type DepositCapMutationManifestEntry = {
  id: `NEG-REMAINING-CAP:${DepositCapDeduction}`
  controlId: 'NEG-REMAINING-CAP'
  deduction: DepositCapDeduction
  columnName: 'applied' | 'credited' | 'refunded' | 'refund_reserved'
  eventKind: 'apply' | 'credit' | 'refund' | null
  mutatedFormula: string
  description: string
}

export const DEPOSIT_CAP_MUTATION_MANIFEST: readonly DepositCapMutationManifestEntry[] = [
  {
    id: 'NEG-REMAINING-CAP:applied',
    controlId: 'NEG-REMAINING-CAP',
    deduction: 'applied',
    columnName: 'applied',
    eventKind: 'apply',
    mutatedFormula: 'collected - refunded - credited - refundReserved (drops applied)',
    description: 'Substitutes gross collected principal for remaining balance by omitting applied amount.',
  },
  {
    id: 'NEG-REMAINING-CAP:credited',
    controlId: 'NEG-REMAINING-CAP',
    deduction: 'credited',
    columnName: 'credited',
    eventKind: 'credit',
    mutatedFormula: 'collected - applied - refunded - refundReserved (drops credited)',
    description: 'Substitutes gross collected principal for remaining balance by omitting credited amount.',
  },
  {
    id: 'NEG-REMAINING-CAP:refunded',
    controlId: 'NEG-REMAINING-CAP',
    deduction: 'refunded',
    columnName: 'refunded',
    eventKind: 'refund',
    mutatedFormula: 'collected - applied - credited - refundReserved (drops refunded)',
    description: 'Substitutes gross collected principal for remaining balance by omitting refunded amount.',
  },
  {
    id: 'NEG-REMAINING-CAP:reserved',
    controlId: 'NEG-REMAINING-CAP',
    deduction: 'reserved',
    columnName: 'refund_reserved',
    eventKind: null,
    mutatedFormula: 'collected - applied - refunded - credited (drops refundReserved)',
    description: 'Substitutes gross collected principal for free balance by omitting reserved refund amount.',
  },
] as const

const ZERO = BigInt(0)
let activeDeductionMutation: DepositCapDeduction | null = null

export function setActiveDepositCapMutation(deduction: DepositCapDeduction | null): void {
  activeDeductionMutation = deduction
}

export function getActiveDepositCapMutation(): DepositCapDeduction | null {
  return activeDeductionMutation
}

export function resetDepositCapControls(): void {
  activeDeductionMutation = null
}

export function getDepositCapManifestEntry(deduction: DepositCapDeduction): DepositCapMutationManifestEntry {
  const entry = DEPOSIT_CAP_MUTATION_MANIFEST.find(item => item.deduction === deduction)
  if (!entry) throw new Error(`Unknown deposit cap deduction mutation: ${deduction}`)
  return entry
}

export async function withDepositCapMutation<T>(
  deduction: DepositCapDeduction,
  run: (entry: DepositCapMutationManifestEntry) => Promise<T>,
): Promise<T> {
  const previous = activeDeductionMutation
  setActiveDepositCapMutation(deduction)
  try {
    return await run(getDepositCapManifestEntry(deduction))
  } finally {
    setActiveDepositCapMutation(previous)
  }
}

/**
 * Computes the mutated totals by zeroing out only the selected deduction so
 * gross `collected` principal is substituted for the true remaining principal.
 */
export function applyDepositCapMutation(
  totals: DepositTotals,
  mutation: DepositCapDeduction | null = activeDeductionMutation,
): DepositTotals {
  if (!mutation) return { ...totals }
  return {
    collected: totals.collected,
    applied: mutation === 'applied' ? ZERO : totals.applied,
    credited: mutation === 'credited' ? ZERO : totals.credited,
    refunded: mutation === 'refunded' ? ZERO : totals.refunded,
    refundReserved: mutation === 'reserved' ? ZERO : totals.refundReserved,
  }
}

/**
 * Recomputes a deposit liability view using the active `NEG-REMAINING-CAP`
 * deduction mutation so test-only spies can feed the mutated `free` balance
 * into a real production writer without adding any runtime switch to prod code.
 */
export function mutateDepositLiabilityView<
  T extends {
    collected: bigint
    applied: bigint
    credited: bigint
    refunded: bigint
    reserved: bigint
    remaining: bigint
    free: bigint
    sources: DepositSource[]
  },
>(liability: T, mutation: DepositCapDeduction | null = activeDeductionMutation): T {
  const mutatedTotals = applyDepositCapMutation(
    {
      collected: liability.collected,
      applied: liability.applied,
      credited: liability.credited,
      refunded: liability.refunded,
      refundReserved: liability.reserved,
    },
    mutation,
  )
  const mutatedBalance = depositBalance(mutatedTotals)
  const sources: DepositSource[] = mutation === 'reserved'
    ? liability.sources.map(source => ({
        ...source,
        spendable: source.spendable + source.reserved,
        reserved: ZERO,
      }))
    : liability.sources
  return {
    ...liability,
    collected: mutatedTotals.collected,
    applied: mutatedTotals.applied,
    credited: mutatedTotals.credited,
    refunded: mutatedTotals.refunded,
    reserved: mutatedTotals.refundReserved,
    remaining: mutatedBalance.remaining,
    free: mutatedBalance.free,
    sources,
  }
}

/**
 * Evaluates a candidate claim against both the true remaining balance and the
 * active `NEG-REMAINING-CAP` mutated balance (strictly test-support only).
 */
export function evaluateDepositCapMutation(
  totals: DepositTotals,
  claimMinor: bigint,
  mutation: DepositCapDeduction | null = activeDeductionMutation,
) {
  const realBalance = depositBalance(totals)
  const mutatedTotals = applyDepositCapMutation(totals, mutation)
  const mutatedBalance = depositBalance(mutatedTotals)
  let realRejected = false
  try {
    requireDepositClaim(realBalance, claimMinor)
  } catch (error) {
    realRejected = error instanceof Error && error.message === 'DEPOSIT_REMAINING_CAP'
  }
  let mutatedAllowed = true
  try {
    requireDepositClaim(mutatedBalance, claimMinor)
  } catch {
    mutatedAllowed = false
  }
  return {
    mutation,
    realFree: realBalance.free,
    mutatedFree: mutatedBalance.free,
    overClaimMinor: claimMinor - realBalance.free,
    realRejected,
    mutatedAllowed,
  }
}
