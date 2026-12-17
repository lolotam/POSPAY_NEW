import { includedDeliveryFee } from '../included-delivery-fee'

const sale = {
  subtotal: '2.500',
  discountAmount: '0.250',
  taxBreakdown: [
    { amount: '0.200', includedInPrice: true },
    { amount: '0.100', includedInPrice: false },
  ],
  tipAmount: '0.150',
  restaurantLoyaltyReduction: '0.500',
  isReturn: false,
}
const order = { orderType: 'delivery', deliveryFee: '0.750' }

it.each([
  ['2.750', '0.750'],
  ['2.000', '0'],
  ['2.751', '0'],
  ['2.7501', '0'],
])('identifies the included fee from a saved total of %s', (total, fee) => {
  expect(includedDeliveryFee({ ...sale, total }, order, 'KWD')).toBe(fee)
})
