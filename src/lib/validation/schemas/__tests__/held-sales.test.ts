import { createHeldSaleSchema } from '../held-sales'

it('accepts an ordinary cart but refuses to hold a persisted restaurant order or line', () => {
  const item = {
    itemId: '11111111-1111-4111-8111-111111111111',
    name: 'Tea',
    quantity: 1,
    unitPrice: '1.250',
    total: '1.250',
  }
  const sale = { cartItems: [item], subtotal: '1.250' }

  expect(createHeldSaleSchema.safeParse(sale).success).toBe(true)
  expect(createHeldSaleSchema.safeParse({
    ...sale,
    restaurantOrderId: '22222222-2222-4222-8222-222222222222',
  }).success).toBe(false)
  expect(createHeldSaleSchema.safeParse({
    ...sale,
    cartItems: [{ ...item, restaurantOrderItemId: '33333333-3333-4333-8333-333333333333' }],
  }).success).toBe(false)
})
