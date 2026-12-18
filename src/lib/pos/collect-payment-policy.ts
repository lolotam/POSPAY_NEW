/**
 * Whether the person may take the money of a sale.
 *
 * The money is collected by the people who may create a sale: the permission
 * to open the register is not the permission to take the money. The owner of
 * the company decides whether the waiter collects (owner decision D1): that
 * decision is the grant of createSales, and the screen reads it with the
 * overrides of the company, so a waiter whose company took createSales from
 * the role of the waiter never sees the button of the payment.
 *
 * In a restaurant every sale of the company asks the permission of the order
 * taking as well, so the button of the payment follows it there.
 *
 * The rule lives here so the screen and the tests read the same one.
 */
export function canCollectPaymentFor(
  businessType: string,
  mayCreateSales: boolean,
  mayTakeRestaurantOrders: boolean,
): boolean {
  if (!mayCreateSales) return false
  return businessType !== 'restaurant' || mayTakeRestaurantOrders
}
