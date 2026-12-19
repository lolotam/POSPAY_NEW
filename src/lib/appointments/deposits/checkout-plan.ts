import { z } from 'zod'

export const excessMethods = ['cash', 'wamd', 'bank_transfer', 'credit'] as const
export type ExcessMethod = typeof excessMethods[number]
export const appointmentCheckoutSchema = z.strictObject({
  id: z.uuid(), version: z.number().int().positive(), depositVersion: z.number().int().positive().nullable(),
  excess: z.strictObject({ method: z.enum(excessMethods), amount: z.string().max(32) }).optional(),
})

export function planDepositCheckout(bill: bigint, available: bigint,
  choice: { method: ExcessMethod; amount: bigint } | undefined, allowed: readonly ExcessMethod[]) {
  if (bill < BigInt(0) || available < BigInt(0)) throw new Error('DEPOSIT_CHECKOUT_BALANCE')
  const applied = bill < available ? bill : available
  const excess = available - applied
  // Every excess is paid out with an explicit choice of the cashier: the till
  // never guesses how the money leaves the salon, and it never defers the
  // choice to a request that was opened for another money.
  if (excess > BigInt(0) && !choice) throw new Error('DEPOSIT_EXCESS_REQUIRED')
  if (choice && (excess === BigInt(0) || choice.amount !== excess)) throw new Error('DEPOSIT_EXCESS_CHANGED')
  if (choice && !allowed.includes(choice.method)) throw new Error('DEPOSIT_EXCESS_METHOD')
  return { applied, due: bill - applied, excess }
}
