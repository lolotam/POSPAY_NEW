/** @jest-environment node */

import type { Session } from 'next-auth'
import {
  PERMISSION_CATEGORIES,
  PERMISSION_LABELS,
  ROLE_PERMISSIONS,
  hasPermission,
  registerPermissionOverrides,
  resetPermissionOverrides,
  sessionEffectiveRole,
} from '../roles'

/**
 * The roles of the restaurant take the orders.
 *
 * The permission of the order taking is the one of the cashier: the cashier
 * takes the orders of the restaurant, but never drives the station of the
 * kitchen.
 */
describe('the roles of the restaurant', () => {
  it('gives the cashier the order taking and never the kitchen station', () => {
    expect(ROLE_PERMISSIONS.takeRestaurantOrders).toContain('cashier')
    expect(ROLE_PERMISSIONS.manageRestaurantOrders).not.toContain('cashier')
    expect(hasPermission('cashier', 'takeRestaurantOrders')).toBe(true)
    expect(hasPermission('cashier', 'manageRestaurantOrders')).toBe(false)
  })

  it('gives the waiter the order taking and the kitchen station', () => {
    expect(hasPermission('waiter', 'takeRestaurantOrders')).toBe(true)
    expect(hasPermission('waiter', 'manageRestaurantOrders')).toBe(true)
  })

  it('gives the sales manager none of the two', () => {
    expect(hasPermission('sales_manager', 'takeRestaurantOrders')).toBe(false)
    expect(hasPermission('sales_manager', 'manageRestaurantOrders')).toBe(false)
    expect(ROLE_PERMISSIONS.takeRestaurantOrders).not.toContain('sales_manager')
  })

  it('names the new permission in the settings of the company', () => {
    expect(PERMISSION_LABELS.takeRestaurantOrders).toBeTruthy()
    expect(PERMISSION_CATEGORIES['Restaurant']).toContain('takeRestaurantOrders')
  })
})

/**
 * The role the decisions of a session are taken on.
 *
 * A person with a custom role is judged on the base role of that custom
 * role, the same way the permissions are judged. A custom role that cannot
 * be read fails closed: the answer is an empty role, never the role of the
 * membership.
 */
describe('the role the decisions of a session are taken on', () => {
  afterEach(() => resetPermissionOverrides())

  function session(user: Record<string, unknown>) {
    return { user } as unknown as Session
  }

  it('reads the role of the membership when the person carries no custom role', () => {
    expect(sessionEffectiveRole(session({ role: 'cashier' }))).toBe('cashier')
  })

  it('reads the base role of the custom role of the person', () => {
    registerPermissionOverrides({
      getPermissionOverride: () => undefined,
      getCustomRolePermission: () => undefined,
      getCustomRoleBaseRole: () => 'waiter',
    })
    expect(sessionEffectiveRole(session({
      role: 'cashier', customRoleId: 'role-1', tenantId: 'tenant-1',
    }))).toBe('waiter')
  })

  it('fails closed when the custom role of the person cannot be read', () => {
    registerPermissionOverrides({
      getPermissionOverride: () => undefined,
      getCustomRolePermission: () => undefined,
      getCustomRoleBaseRole: () => undefined,
    })
    expect(sessionEffectiveRole(session({
      role: 'cashier', customRoleId: 'role-1', tenantId: 'tenant-1',
    }))).toBe('')
  })

  it('fails closed when the custom role of the person has no company', () => {
    expect(sessionEffectiveRole(session({ role: 'cashier', customRoleId: 'role-1' }))).toBe('')
  })
})
