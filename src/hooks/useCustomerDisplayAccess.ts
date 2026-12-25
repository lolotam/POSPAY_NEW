'use client'

import type { RestaurantOrderType } from '@/lib/pos/restaurant-order-type-policy'
import {
  hasResolvedPermission,
  useResolvedPermissionState,
} from './usePermission'

export type CustomerDisplayAccess = {
  pending: boolean
  canManage: boolean
  canRecordPickup: boolean
  allowedOrderTypes: readonly RestaurantOrderType[]
}

/**
 * Fail-closed customer display access for the current membership. It reads
 * existing effective state only; management and pickup are independent.
 */
export function useCustomerDisplayAccess(
  orderType?: RestaurantOrderType,
): CustomerDisplayAccess {
  const {
    pending,
    permissions,
    allowedOrderTypes,
    canRecordRestaurantPickup,
  } = useResolvedPermissionState()
  const orderTypeAllowed =
    typeof orderType === 'string' &&
    (allowedOrderTypes as readonly string[]).includes(orderType)
  return {
    pending,
    canManage: hasResolvedPermission(permissions, 'manageRestaurantOrders'),
    canRecordPickup:
      canRecordRestaurantPickup &&
      hasResolvedPermission(permissions, 'takeRestaurantOrders') &&
      orderTypeAllowed,
    allowedOrderTypes,
  }
}
