'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useSession } from 'next-auth/react'
import { useRealtimeData, type RealtimeRefreshContext } from './useRealtimeData'
import { sharedRead } from '@/lib/client/shared-read'
import type { Permission } from '@/lib/auth/roles'
import type { RestaurantOrderType } from '@/lib/pos/restaurant-order-type-policy'

/**
 * How long a failed refresh waits before it is asked once more.
 *
 * The failure of a refresh that follows a change of the settings leaves a
 * map of the grants that may not be the one of the server any more: the map
 * is marked stale and the read is asked once more after this delay. One
 * retry only: a server that keeps refusing does not get more requests.
 */
export const PERMISSION_REFRESH_RETRY_MS = 1500
/**
 * SEC-PERM-2: while the server answers 503 (the overrides of the company are
 * unknown), the read is retried at this pace until a map arrives, so the
 * screen picks the permissions up again as soon as the server recovers.
 */
export const PERMISSION_UNAVAILABLE_RETRY_MS = 5000

/**
 * Fetches and caches the current user's effective permissions from the server.
 *
 * The effective permissions carry the grants and the revocations of the
 * company, so they are the answer the screens ask for. Every component that
 * checks a permission asks for them: the read is shared, so the server is
 * asked once, and the surface reads them again when the company changes.
 *
 * The mount read happens here and not in the realtime hook, so there is one
 * read on mount and not two.
 *
 * The grants belong to one identity: the answer carries the identity it was
 * read for, so the grants of another one are never shown, and a read that
 * answers late may not bring its answer back.
 *
 * A failed read keeps the last known good map, so a permission that was
 * taken away does not come back through the defaults of the role. A failure
 * of a refresh that follows a change of the settings is worse: the map on
 * the screen may not be the one of the server any more, so it is marked
 * stale. A gate that opens an extra read (the list of the branches) treats
 * a stale map as a refusal and fails closed until the map is read again.
 */
export function useEffectivePermissions() {
  const { data: session } = useSession()
  const tenantId = session?.user?.tenantId
  const userId = session?.user?.id
  /** The person and the company the permissions were read for. */
  const loadedForRef = useRef<string | null>(null)
  /**
   * The moment of the newest change the client knows of.
   *
   * A read that started before this moment does not carry the change, so its
   * answer may not be applied: a poll that joins a read that was already on
   * its way when the change arrived may not bring the old grants back.
   */
  const changeSinceRef = useRef(0)
  /**
   * The moment the answer on the screen was read.
   *
   * The answers are ordered by the moment their read started, not by the
   * moment they arrived: a read that started later knows more than a read
   * that started earlier, even when it answers first.
   */
  const appliedAtRef = useRef(0)
  /** The timer of the one retry a failed refresh asks for. */
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  /**
   * True when a retry was already asked for the failure at hand. A failure
   * that is asked once more does not ask once more again.
   */
  const retryUsedRef = useRef(false)
  /** True while the read that runs is the retry itself. */
  const inRetryRef = useRef(false)
  /**
   * The newest read of the map.
   *
   * The retry reads with the newest read of the map and not with the one
   * that was closed when the timer was set.
   */
  const fetchPermissionsRef = useRef<
    ((context?: RealtimeRefreshContext) => Promise<void>) | null
  >(null)

  /** The person and the company the answer on the screen belongs to. */
  const identity = [userId ?? '', tenantId ?? ''].join('::')

  /** The last answer of the server, with the identity it was read for. */
  const [read, setRead] = useState<{
    identity: string
    permissions: Record<string, boolean> | null
    /**
     * The order types the server says the person may take. They are the
     * answer of the server: the screen never decides them from the role of
     * the membership, because the role of a person with a custom role is
     * the base role of that custom role.
     */
    allowedOrderTypes: readonly RestaurantOrderType[] | null
    /**
     * Whether the server allows the role of the person to handle a delivery
     * (the dispatch of a driver), independent of takeRestaurantOrders.
     */
    canDispatchDelivery: boolean | null
    /** Server-computed branch delivery configuration capability. */
    canConfigureDelivery: boolean | null
    /** Server-computed single-order delivery exception capability. */
    canOverrideDelivery: boolean | null
    loading: boolean
    /**
     * True when the map on the screen may not be the one of the server: the
     * refresh that follows a change of the settings failed.
     */
    stale: boolean
    /**
     * True when the newest read failed, even while the last known good map is
     * retained on the screen. Sensitive delivery controls fail closed on it.
     */
    failed: boolean
  }>({
    identity,
    permissions: null,
    allowedOrderTypes: null,
    canDispatchDelivery: null,
    canConfigureDelivery: null,
    canOverrideDelivery: null,
    loading: true,
    stale: false,
    failed: false,
  })

  /** The identity of the newest render: a late answer of another one is dropped. */
  const identityRef = useRef(identity)
  useEffect(() => { identityRef.current = identity })

  // The grants of another identity are not the grants of this one.
  const isCurrent = read.identity === identity
  const permissions = isCurrent ? read.permissions : null
  const allowedOrderTypes = isCurrent ? read.allowedOrderTypes : null
  const canDispatchDelivery = isCurrent ? read.canDispatchDelivery : null
  const canConfigureDelivery = isCurrent ? read.canConfigureDelivery : null
  const canOverrideDelivery = isCurrent ? read.canOverrideDelivery : null
  const loading = isCurrent ? read.loading : true
  const stale = isCurrent ? read.stale : false
  const failed = isCurrent ? read.failed : false

  const fetchPermissions = useCallback(async (context?: RealtimeRefreshContext) => {
    if (!tenantId) {
      setRead({
        identity,
        permissions: null,
        allowedOrderTypes: null,
        canDispatchDelivery: null,
        canConfigureDelivery: null,
        canOverrideDelivery: null,
        loading: false,
        stale: false,
        failed: false,
      })
      return
    }
    // A read that carries a change knows about it: no answer of a read that
    // started before the change may be applied after it.
    if (context?.fresh) {
      const since = context.since ?? Date.now()
      changeSinceRef.current = Math.max(changeSinceRef.current, since)
    }
    const result = await sharedRead<{
      permissions?: Record<string, boolean>
      allowedOrderTypes?: readonly RestaurantOrderType[]
      canDispatchDelivery?: boolean
      canConfigureDelivery?: boolean
      canOverrideDelivery?: boolean
    }>(
      { userId, tenantId },
      '/api/role-permissions/effective',
      { fresh: context?.fresh, since: context?.since },
    )
    // The identity changed while the read was on its way: nothing of it may
    // be applied to the screen of the new identity.
    if (identityRef.current !== identity) return
    const startedAt = result.startedAt
    if (!result.superseded) {
      // The read started before the newest change: its answer does not carry
      // the change, so it may not be applied.
      if (startedAt < changeSinceRef.current) return
      // A read that started before the answer on the screen may not replace
      // it.
      if (startedAt < appliedAtRef.current) return
    }
    if (result.ok && result.data?.permissions) {
      appliedAtRef.current = Math.max(appliedAtRef.current, startedAt)
      // The map on the screen is the one of the server: it is not stale any
      // more, and the retry of a failure that came before it is not asked.
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current)
        retryTimerRef.current = null
      }
      retryUsedRef.current = false
      setRead({
        identity,
        permissions: result.data.permissions,
        allowedOrderTypes: result.data.allowedOrderTypes ?? null,
        canDispatchDelivery: result.data.canDispatchDelivery ?? null,
        canConfigureDelivery: result.data.canConfigureDelivery ?? null,
        canOverrideDelivery: result.data.canOverrideDelivery ?? null,
        loading: false,
        stale: false,
        failed: false,
      })
      return
    }
    // The read failed: the last known good map stays, so a permission that
    // was taken away does not come back through the defaults of the role.
    //
    // A failure of a refresh that follows a change of the settings is worse:
    // the map on the screen may not carry the change, so it is marked stale
    // and the gate that opens an extra read fails closed.
    const failedOnChange = context?.source === 'event'
    const unavailable = result.status === 503
    setRead((previous) =>
      previous.identity === identity
        ? { ...previous, loading: false, stale: previous.stale || failedOnChange, failed: true }
        : {
            identity,
            permissions: null,
            allowedOrderTypes: null,
            canDispatchDelivery: null,
            canConfigureDelivery: null,
            canOverrideDelivery: null,
            loading: false,
            stale: failedOnChange,
            failed: true,
          },
    )
    if (!failedOnChange && !unavailable) return
    // The retry of the failed read: one only, and not the retry itself. A 503
    // is retried until the server answers (one timer at a time).
    if (unavailable) {
      if (retryTimerRef.current) return
    } else {
      if (inRetryRef.current || retryUsedRef.current) return
      retryUsedRef.current = true
    }
    const since = context?.since ?? Date.now()
    retryTimerRef.current = setTimeout(() => {
      retryTimerRef.current = null
      inRetryRef.current = true
      const read = fetchPermissionsRef.current
      if (!read) return
      void read({ source: 'event', fresh: true, since }).finally(() => {
        inRetryRef.current = false
      })
    }, unavailable ? PERMISSION_UNAVAILABLE_RETRY_MS : PERMISSION_REFRESH_RETRY_MS)
  }, [tenantId, userId, identity])

  useEffect(() => { fetchPermissionsRef.current = fetchPermissions })

  // A surface that is gone does not wait for a retry any more.
  useEffect(() => () => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current)
      retryTimerRef.current = null
    }
  }, [])

  // Initial read: once for the company of the session, and again when the
  // company changes.
  useEffect(() => {
    if (!tenantId) return
    const loadedFor = [userId ?? '', tenantId].join('::')
    if (loadedForRef.current === loadedFor) return
    loadedForRef.current = loadedFor
    void (async () => {
      await fetchPermissions()
    })()
  }, [tenantId, userId, fetchPermissions])

  // Real-time updates when role permissions change. The mount read is not
  // repeated here: the read above is the one of the mount.
  useRealtimeData(fetchPermissions, {
    entityType: 'settings',
    refreshOnMount: false,
    mountRead: true,
  })

  const hasPermission = useCallback((permission: Permission): boolean => {
    if (!permissions) return false
    return permissions[permission] ?? false
  }, [permissions])

  return {
    permissions,
    allowedOrderTypes,
    canDispatchDelivery,
    canConfigureDelivery,
    canOverrideDelivery,
    loading,
    hasPermission,
    refresh: fetchPermissions,
    stale,
    failed,
  }
}
