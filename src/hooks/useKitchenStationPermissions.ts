'use client'

import { useSession } from 'next-auth/react'
import { useEffectivePermissions } from './useEffectivePermissions'

export function useKitchenStationPermissions() {
  const { status, data } = useSession()
  const { loading, stale, permissions, refresh } = useEffectivePermissions(true)
  const pending = status === 'loading' || loading || stale || !permissions
  const ready = !pending && status === 'authenticated' && !!data?.user?.id && !!data.user.tenantId
  const configure = ready && permissions?.manageKitchenStations === true
  const take = ready && permissions?.takeRestaurantOrders === true
  const manage = ready && permissions?.manageRestaurantOrders === true
  return { pending, configure, take, manage, read: take || manage, refresh }
}
