/**
 * QA #226: a received quantity has at most three decimals (numeric(12,3)).
 * The check reads the decimal text, so a large exact value is accepted and a
 * finer value is refused.
 */
import { updateStockTransferSchema } from '@/lib/validation/schemas/stock'
const ok = (q: unknown) => updateStockTransferSchema.safeParse({ action: 'receive', receivedItems: [{ transferItemId: '11111111-1111-4111-8111-111111111111', receivedQuantity: q }] }).success
it('accepts up to three decimals and refuses finer values', () => {
  expect([ok(17000000.001), ok(0.062), ok(4), ok('3.5'), ok(0.5005), ok(0.5000000001)]).toEqual([true, true, true, true, false, false])
})
