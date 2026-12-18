import { z } from 'zod'

export const excessMethods = ['cash', 'wamd', 'bank_transfer', 'credit'] as const
export type ExcessMethod = typeof excessMethods[number]
export const appointmentCheckoutSchema = z.strictObject({
  id: z.uuid(), version: z.number().int().positive(), depositVersion: z.number().int().positive().nullable(),
  excess: z.strictObject({ method: z.enum(excessMethods), amount: z.string().max(32) }).optional(),
})

export function planDepositCheckout(bill: bigint, available: bigint,
  choice: { method: ExcessMethod; amount: bigint } | undefined, allowed: readonly ExcessMethod[],
  options?: { deferred?: boolean }) {
  if (bill < BigInt(0) || available < BigInt(0)) throw new Error('DEPOSIT_CHECKOUT_BALANCE')
  const applied = bill < available ? bill : available
  const excess = available - applied
  if (excess > BigInt(0) && !choice) {
    // The deposit already waits for a refund: the excess is paid out with that
    // refund, so the till never asks how it should be paid.
    if (options?.deferred) return { applied, due: bill - applied, excess: BigInt(0), deferred: excess }
    throw new Error('DEPOSIT_EXCESS_REQUIRED')
  }
  if (choice && (excess === BigInt(0) || choice.amount !== excess)) throw new Error('DEPOSIT_EXCESS_CHANGED')
  if (choice && !allowed.includes(choice.method)) throw new Error('DEPOSIT_EXCESS_METHOD')
  return { applied, due: bill - applied, excess, deferred: BigInt(0) }
}
