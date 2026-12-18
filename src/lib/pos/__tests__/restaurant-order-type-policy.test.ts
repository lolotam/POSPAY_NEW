/** @jest-environment node */

import {
  RESTAURANT_ORDER_TYPES,
  allowedOrderTypesFor,
  canTakeOrderTypeFor,
} from '../restaurant-order-type-policy'
import { orderTypeEnum } from '@/lib/db/schema'
import { orderTypeValues } from '@/lib/validation/schemas/common'

/**
 * The order types a person of the restaurant may take.
 *
 * The permission to take restaurant orders is the gate: the cashier takes
 * every type, the waiter takes the orders of the tables and of the cars, and
 * a role that may not take a restaurant order takes none.
 */
describe('the order types a person may take', () => {
  it('gives every type to the owner, the manager, the cashier and the chef', () => {
    for (const role of ['owner', 'manager', 'cashier', 'chef']) {
      expect(allowedOrderTypesFor(role, true)).toEqual([...RESTAURANT_ORDER_TYPES])
    }
  })

  it('gives the tables and the cars to the waiter', () => {
    expect(allowedOrderTypesFor('waiter', true)).toEqual(['dine_in', 'drive_through'])
    expect(canTakeOrderTypeFor('waiter', true, 'dine_in')).toBe(true)
    expect(canTakeOrderTypeFor('waiter', true, 'drive_through')).toBe(true)
    expect(canTakeOrderTypeFor('waiter', true, 'takeaway')).toBe(false)
    expect(canTakeOrderTypeFor('waiter', true, 'delivery')).toBe(false)
  })

  it('gives no order type to a person who may not take a restaurant order', () => {
    expect(allowedOrderTypesFor('sales_manager', false)).toEqual([])
    expect(canTakeOrderTypeFor('sales_manager', false, 'takeaway')).toBe(false)
    expect(canTakeOrderTypeFor('technician', false, 'dine_in')).toBe(false)
  })

  it('gives every type to a role outside the restaurant when the company opens the permission to it', () => {
    // A company may grant the permission to take restaurant orders to a role
    // that is not a role of the restaurant. That role has no order of its own
    // to keep, so it takes every type.
    expect(allowedOrderTypesFor('pos_user', true)).toEqual([...RESTAURANT_ORDER_TYPES])
  })

  it('gives no order type to a role that cannot be read', () => {
    expect(allowedOrderTypesFor('', true)).toEqual([])
    expect(canTakeOrderTypeFor('', true, 'takeaway')).toBe(false)
    expect(allowedOrderTypesFor('not_a_role', true)).toEqual([...RESTAURANT_ORDER_TYPES])
  })

  it('names the order types of the database', () => {
    // The list of the code is the list of the enum of the database and of the
    // schema of the validation: a type the database does not know never
    // reaches a screen.
    expect([...RESTAURANT_ORDER_TYPES]).toEqual([...orderTypeEnum.enumValues])
    expect([...RESTAURANT_ORDER_TYPES]).toEqual([...orderTypeValues])
  })
})
