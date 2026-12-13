import { addMoney, subMoney, sumMoney } from '@/lib/money'
import { returnReceiptSummary } from '../presentation-total'
import { computeReturnAmount } from '../return-amount'

it('presents the return of a taxed, discounted sale with the same sign as its line totals', () => {
  const currency = 'KWD'
  const result = computeReturnAmount({
    originalTotal: '9.450',
    originalSubtotal: '10.000',
    originalDiscount: '1.000',
    originalLines: [{
      itemId: 'item-1',
      itemName: 'Coffee',
      unitPrice: '10.000',
      quantity: '1',
      total: '10.000',
      discount: '0.000',
      taxAmount: '0.450',
    }],
    existingReturns: [],
    existingReturnLines: [],
    cartLines: [{ itemId: 'item-1', unitPrice: '10.000', quantity: -1 }],
    currency,
  })
  if (!result.ok) throw new Error(result.error.message)

  const { subtotal, discount, tax, total, lines } = result.amount
  const summary = returnReceiptSummary({ subtotal, discountAmount: discount, taxAmount: tax, total }, currency)
  expect(lines[0].expanded.quantity).toBe(-1)
  expect(summary).toEqual({
    subtotal: '-10.000',
    discountAmount: '-1.000',
    taxAmount: '-0.450',
    total: '-9.450',
    changeAmount: '0.000',
  })

  const lineSubtotal = sumMoney(lines.map(({ expanded }) => expanded.total), currency)
  expect(lineSubtotal).toBe(summary.subtotal)
  // The discount reduces the refund magnitude, so subtract its displayed value.
  expect(subMoney(addMoney(lineSubtotal, summary.taxAmount, currency), summary.discountAmount, currency))
    .toBe(summary.total)
  expect(returnReceiptSummary(summary, currency)).toEqual(summary)
})
