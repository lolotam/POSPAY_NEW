'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useSession } from 'next-auth/react'
import { useRealtimeData, type RealtimeRefreshContext } from './useRealtimeData'
import { sharedRead } from '@/lib/client/shared-read'
import type { Permission } from '@/lib/auth/roles'
import type { RestaurantOrderType } from '@/lib/pos/restaurant-order-type-policy'

/**
 * The eight server capabilities of the delivery platforms. Only an object
 * that carries all of them as booleans — and nothing else — is trusted; any
 * other answer fails closed.
 */
const DELIVERY_PLATFORM_ACCESS_KEYS = [
  'configure',
  'takeOrders',
  'settle',
  'prepare',
  'cancelSubmitted',
  'refund',
  'void',
  'viewCommercialReports',
] as const

function trustedDeliveryPlatformAccess(value: unknown): Record<string, boolean> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  for (const key of DELIVERY_PLATFORM_ACCESS_KEYS) {
    if (typeof record[key] !== 'boolean') return null
  }
  for (const key of Object.keys(record)) {
    if (!(DELIVERY_PLATFORM_ACCESS_KEYS as readonly string[]).includes(key)) return null
  }
  return record as Record<string, boolean>
}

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

type FetchPermissionsFn = (context?: RealtimeRefreshContext) => Promise<void>

/**
 * The mounted reads of the effective permissions, grouped by identity.
 *
 * A manual refresh asked for by one surface is fanned out to every mounted
 * surface of the same membership: sharedRead still makes one request for the
 * same context, and a 503 marks every one of them stale so no gate keeps an
 * old grant open. A surface unregisters when it unmounts or its identity
 * changes. No other source is fanned out.
 */
const mountedReadsByIdentity = new Map<string, Set<FetchPermissionsFn>>()

function registerMountedRead(identity: string, fetchPermissions: FetchPermissionsFn): () => void {
  let reads = mountedReadsByIdentity.get(identity)
  if (!reads) {
    reads = new Set()
    mountedReadsByIdentity.set(identity, reads)
  }
  reads.add(fetchPermissions)
  return () => {
    const current = mountedReadsByIdentity.get(identity)
    if (!current) return
    current.delete(fetchPermissions)
    if (current.size === 0) mountedReadsByIdentity.delete(identity)
  }
}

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
export function useEffectivePermissions(failClosed = false) {
  const { data: session } = useSession()
  const sessionUser = session?.user
  const tenantId = sessionUser?.tenantId
  const userId = sessionUser?.id
  const role = typeof sessionUser?.role === 'string' ? sessionUser.role : ''
  const customRoleId = typeof sessionUser?.customRoleId === 'string' ? sessionUser.customRoleId : ''
  const accountId = typeof sessionUser?.accountId === 'string' ? sessionUser.accountId : ''
  const sessionVersion = typeof sessionUser?.sessionVersion === 'number' ? sessionUser.sessionVersion : null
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
  const fetchPermissionsRef = useRef<FetchPermissionsFn | null>(null)

  /**
   * The person, the company, the membership and the session the answer on
   * the screen belongs to.
   *
   * The role and the custom role are the membership: a custom role changes
   * the effective grants of the same person in the same company. The account
   * and the session version are bound too, so a membership moved to another
   * account or a session revoked and signed again is a new identity. No
   * credential (the session token) is ever part of the identity or of a key.
   */
  const identity = JSON.stringify([
    userId ?? null,
    tenantId ?? null,
    role,
    customRoleId,
    accountId,
    sessionVersion,
  ])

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
    /**
     * Whether the server allows the person to record the dedicated cashier
     * pickup (a derived capability of the effective role and permission, never
     * a configurable permission and never a role default). Only the boolean
     * of the server is kept: a missing or untrusted value stays null and
     * fails closed.
     */
    canRecordRestaurantPickup: boolean | null
    /** Server-computed branch delivery configuration capability. */
    canConfigureDelivery: boolean | null
    /** Server-computed single-order delivery exception capability. */
    canOverrideDelivery: boolean | null
    /**
     * The eight delivery platform capabilities of the server, kept only when
     * the answer carries all of them as booleans and nothing more; a missing
     * or untrusted object stays null and fails closed.
     */
    deliveryPlatformAccess: Record<string, boolean> | null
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
    canRecordRestaurantPickup: null,
    canConfigureDelivery: null,
    canOverrideDelivery: null,
    deliveryPlatformAccess: null,
    loading: true,
    stale: false,
    failed: false,
  })

  /**
   * The identity of the newest render: a late answer of another one is
   * dropped, and the retry and the ordering of the previous identity do not
   * carry over to the new one.
   */
  const identityRef = useRef(identity)
  useEffect(() => {
    if (identityRef.current === identity) return
    identityRef.current = identity
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current)
      retryTimerRef.current = null
    }
    retryUsedRef.current = false
    inRetryRef.current = false
    changeSinceRef.current = 0
    appliedAtRef.current = 0
  })

  // The grants of another identity are not the grants of this one.
  const isCurrent = read.identity === identity
  const permissions = isCurrent ? read.permissions : null
  const allowedOrderTypes = isCurrent ? read.allowedOrderTypes : null
  const canDispatchDelivery = isCurrent ? read.canDispatchDelivery : null
  const canRecordRestaurantPickup = isCurrent ? read.canRecordRestaurantPickup : null
  const canConfigureDelivery = isCurrent ? read.canConfigureDelivery : null
  const canOverrideDelivery = isCurrent ? read.canOverrideDelivery : null
  const deliveryPlatformAccess = isCurrent ? read.deliveryPlatformAccess : null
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
        canRecordRestaurantPickup: null,
        canConfigureDelivery: null,
        canOverrideDelivery: null,
        deliveryPlatformAccess: null,
        loading: false,
        stale: false,
        failed: false,
      })
      return
    }
    // A read that carries a change knows about it: no answer of a read that
    // started before the change may be applied after it.
    if (context?.fresh) {
      if (failClosed) {
        setRead(previous => previous.identity === identity ? { ...previous, stale: true } : previous)
      }
      const since = context.since ?? Date.now()
      changeSinceRef.current = Math.max(changeSinceRef.current, since)
    }
    const result = await sharedRead<{
      permissions?: Record<string, boolean>
      allowedOrderTypes?: readonly RestaurantOrderType[]
      canDispatchDelivery?: boolean
      canRecordRestaurantPickup?: unknown
      canConfigureDelivery?: boolean
      canOverrideDelivery?: boolean
      deliveryPlatformAccess?: unknown
    }>(
      { userId, tenantId },
      '/api/role-permissions/effective',
      // The read and its cached promise are bound to the membership as well
      // as to the person and the company, without changing the person of the
      // shared cache of the other surfaces or the URL of the read.
      { fresh: failClosed || context?.fresh, since: context?.since, keyPartition: identity },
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
      // Only the boolean of the server is trusted: a missing or untrusted
      // value stays null, so the pickup fails closed and no role default can
      // open it.
      const serverPickup = result.data.canRecordRestaurantPickup
      setRead({
        identity,
        permissions: result.data.permissions,
        allowedOrderTypes: result.data.allowedOrderTypes ?? null,
        canDispatchDelivery: result.data.canDispatchDelivery ?? null,
        canRecordRestaurantPickup: typeof serverPickup === 'boolean' ? serverPickup : null,
        canConfigureDelivery: result.data.canConfigureDelivery ?? null,
        canOverrideDelivery: result.data.canOverrideDelivery ?? null,
        deliveryPlatformAccess: trustedDeliveryPlatformAccess(result.data.deliveryPlatformAccess),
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
    // A 503 means the overrides of the company are unknown, whatever asked
    // for the read (an event, a poll or a manual refresh): the map may not be
    // the one of the server any more, so it is stale and the gates fail
    // closed. A failed refresh that follows a change of the settings is stale
    // for the same reason.
    const markStale = failedOnChange || unavailable
    setRead((previous) =>
      previous.identity === identity
        ? { ...previous, loading: false, stale: previous.stale || markStale || failClosed, failed: true }
        : {
            identity,
            permissions: null,
            allowedOrderTypes: null,
            canDispatchDelivery: null,
            canRecordRestaurantPickup: null,
            canConfigureDelivery: null,
            canOverrideDelivery: null,
            deliveryPlatformAccess: null,
            loading: false,
            stale: markStale || failClosed,
            failed: true,
          },
    )
    if (!markStale) return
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
  }, [tenantId, userId, identity, failClosed])

  useEffect(() => { fetchPermissionsRef.current = fetchPermissions })

  // A manual refresh is shared with the other mounted reads of the same
  // membership so every surface learns that the read went stale.
  useEffect(
    () => registerMountedRead(identity, fetchPermissions),
    [identity, fetchPermissions],
  )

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
    if (!tenantId) {
      loadedForRef.current = null
      return
    }
    const loadedFor = identity
    if (loadedForRef.current === loadedFor) return
    loadedForRef.current = loadedFor
    if (failClosed) changeSinceRef.current = appliedAtRef.current = 0
    void (async () => {
      await fetchPermissions()
    })()
  }, [tenantId, identity, failClosed, fetchPermissions])

  // Real-time updates when role permissions change. The mount read is not
  // repeated here: the read above is the one of the mount.
  useRealtimeData(fetchPermissions, {
    entityType: 'settings',
    refreshOnMount: false,
    mountRead: true,
  })

  /**
   * The public refresh of the surface.
   *
   * A manual refresh is fanned out to every mounted read of the same
   * identity. Every call carries the same context, so sharedRead shares the
   * one request (and the retry that follows a 503), and the older or
   * superseded answers stay dropped by the ordering of each read. Every
   * other source keeps its own path and is not duplicated.
   */
  const refresh = useCallback(async (context?: RealtimeRefreshContext) => {
    if (context?.source !== 'manual') {
      await fetchPermissions(context)
      return
    }
    const reads = mountedReadsByIdentity.get(identity)
    if (!reads || reads.size === 0) {
      await fetchPermissions(context)
      return
    }
    await Promise.all([...reads].map((read) => read(context)))
  }, [identity, fetchPermissions])

  const hasPermission = useCallback((permission: Permission): boolean => {
    if (!permissions) return false
    return permissions[permission] ?? false
  }, [permissions])

  return {
    permissions,
    allowedOrderTypes,
    canDispatchDelivery,
    canRecordRestaurantPickup,
    canConfigureDelivery,
    canOverrideDelivery,
    deliveryPlatformAccess,
    loading,
    hasPermission,
    refresh,
    stale,
    failed,
  }
}
