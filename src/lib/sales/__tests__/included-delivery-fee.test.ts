import { includedDeliveryFee } from '../included-delivery-fee'

it.each([
  ['0.750', '0.750'],
  [null, '0'],
  ['0.000', '0'],
  ['-0.750', '0'],
] as const)('reads a saved delivery fee of %s as %s', (deliveryFeeCharged, fee) => {
  expect(includedDeliveryFee({ deliveryFeeCharged })).toBe(fee)
})
