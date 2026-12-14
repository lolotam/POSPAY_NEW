'use client'

import { useEffect, useRef, useCallback, useState } from 'react'
import { useWebSocket, wsClient } from './useWebSocket'
import {
  cancelRealtimeRefresh,
  scheduleRealtimeRefresh,
  type RealtimeRefreshListener,
} from '@/lib/client/realtime-refresh'
import type { EntityType, DataChangeEvent } from '@/lib/websocket/events'

interface UseRealtimeDataOptions {
  reconcile?:boolean
  onKitchenCreation?:(event:DataChangeEvent)=>void
  /** Entity type to listen for (e.g., 'item', 'work-order') */
  entityType: EntityType | EntityType[]
  /** Whether realtime updates are enabled (default: true) */
  enabled?: boolean
  /** Specific IDs to filter events for (optional, receives all if not specified) */
  filterIds?: string[]
  /** Whether to refresh on initial mount (default: true) */
  refreshOnMount?: boolean
  /** Polling interval in ms when WebSocket is disconnected (default: 15000, set 0 to disable) */
  pollingInterval?: number
  /**
   * The key the refetches of this surface are gathered under. Two surfaces
   * with the same key share one window of 300 ms, so a burst of events ends
   * with one read. The default gathers them by the entity types.
   */
  coalesceKey?: string
  /**
   * True when the surface read its data at mount, even when the read was not
   * done by this hook. The first fallback poll then waits one whole interval,
   * because the page has just read its data.
   */
  mountRead?: boolean
  /**
   * True when the endpoint of the surface needs the company scope.
   *
   * The server refuses a company-only read to a branch-limited person, so
   * the refresh of such a surface is dropped when the scope is narrowed. A
   * surface whose endpoint stays readable under a narrowed scope says that
   * it does not, and its refresh is asked once more instead of being
   * dropped.
   *
   * A surface that says nothing is read as a company-only one: the hook
   * does not know the endpoint of the surface, so it fails closed.
   */
  requiresCompanyScope?: boolean
}

/** Why a surface is refreshed, and what the read has to carry. */
export interface RealtimeRefreshContext {
  /** What asked for the refresh. */
  source: 'mount' | 'event' | 'poll' | 'manual'
  /**
   * True when the read may not be served from a short cache: the answer has
   * to carry a change that just happened.
   */
  fresh: boolean
  /** The moment the change that asked for the read happened. */
  since?: number
}

/** The function that reads the data of a surface. */
export type RealtimeRefreshFn = (context?: RealtimeRefreshContext) => void | Promise<void>

/**
 * Hook for real-time data updates using WebSocket
 *
 * This hook provides real-time updates when WebSocket is connected.
 * Data is refreshed automatically when relevant WebSocket events are received.
 *
 * The events of a burst are gathered into one window of 300 ms, and the
 * window is shared by the surfaces that read the same thing, so a burst of
 * ten events ends with one read and not ten.
 *
 * @param fetchFn - Function to fetch/refresh data
 * @param options - Configuration options
 *
 * @example
 * const { refresh, isRealtime } = useRealtimeData(
 *   fetchItems,
 *   { entityType: 'item' }
 * )
 */
export function useRealtimeData(
  fetchFn: RealtimeRefreshFn,
  options: UseRealtimeDataOptions
) {
  const {
    entityType,reconcile=false,onKitchenCreation,
    enabled = true,
    filterIds,
    refreshOnMount = true,
    pollingInterval,
    coalesceKey,
    mountRead,
    requiresCompanyScope,
  } = options

  const { isConnected } = useWebSocket()
  const observed=useRef(new Set<string>())
  const capture=useRef(onKitchenCreation)
  useEffect(()=>{capture.current=onKitchenCreation},[onKitchenCreation])
  useEffect(()=>{observed.current.clear()},[coalesceKey,enabled])
  const fetchFnRef = useRef(fetchFn)
  useEffect(() => { fetchFnRef.current = fetchFn })

  // Track if we're using realtime or polling
  const [isRealtime, setIsRealtime] = useState(false)

  // Initial fetch on mount
  useEffect(() => {
    if (refreshOnMount && enabled) {
      fetchFnRef.current({ source: 'mount', fresh: false })
    }
  }, [refreshOnMount, enabled])

  // Update realtime status based on connection
  useEffect(() => {
    setIsRealtime(enabled && isConnected)
  }, [enabled, isConnected])

  // Subscribe to data changes directly using useEffect (avoids rules-of-hooks violation)
  const entityTypes = Array.isArray(entityType) ? entityType : [entityType]
  const entityTypesKey = entityTypes.join(',')

  // The key the refetches of this surface are gathered under.
  const refreshKey = coalesceKey ?? ['realtime', entityTypesKey].join(':')

  // One listener for the whole life of the hook, so it can be forgotten
  // when the surface is gone.
  const listener = useCallback<RealtimeRefreshListener>((context) => {
    void fetchFnRef.current({ source: 'event', fresh: context.fresh, since: context.since })
  }, [])

  useEffect(() => {
    if (!enabled || !isConnected || !wsClient) return

    const handleDataChange = (event: DataChangeEvent) => {
      // Check if event type matches any of our entity types
      if (!entityTypes.includes(event.type)) return

      // If filter IDs are specified, only refresh for matching IDs
      if (filterIds && filterIds.length > 0) {
        if (!filterIds.includes(event.id)) {
          return
        }
      }

      if(event.type==='kitchen-order' && event.action==='created' && capture.current){
        const identity=event.tenantId+':'+event.id
        if(!observed.current.has(identity)){
          // Coalesce bursts only. The durable print check owns long-term deduplication.
          if (observed.current.size>=1024) {
            const oldest=observed.current.values().next().value
            if (oldest!==undefined) observed.current.delete(oldest)
          }
          observed.current.add(identity)
          capture.current(event)
        }
      }
      // The events of a burst are gathered into one window: the surfaces
      // that share the key are refreshed once, and the read carries the
      // change that arrived last.
      scheduleRealtimeRefresh(refreshKey, listener, Date.now(), {
        requiresCompanyScope: requiresCompanyScope ?? true,
      })
    }

    // Subscribe to all events and filter in the handler
    const unsubscribe = wsClient.onDataChange('*', handleDataChange)

    return () => {
      unsubscribe()
      cancelRealtimeRefresh(refreshKey, listener)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entityTypesKey, enabled, isConnected, filterIds, refreshKey, listener, requiresCompanyScope])

  // Polling fallback when WebSocket is disconnected
  useEffect(() => {
    if (!enabled || (isConnected && !reconcile)) return
    if(isConnected && reconcile)fetchFnRef.current({source:'poll',fresh:false})

    const interval = pollingInterval ?? 15000
    if (interval <= 0) return

    // After a successful mount the first fallback poll waits one whole
    // interval: the page has just read its data, so there is nothing to poll
    // for yet. Without a mount read the polls are staggered, so many pages
    // do not ask at the same moment.
    const initialDelay = reconcile || (mountRead ?? refreshOnMount) ? interval : Math.random() * 3000
    let timer: ReturnType<typeof setTimeout> | null = null
    let intervalId: ReturnType<typeof setInterval> | null = null
    let visible = !document.hidden

    const poll = () => {
      if (visible) fetchFnRef.current({ source: 'poll', fresh: false })
    }

    const handleVisibility = () => {
      visible = !document.hidden
      if (visible) poll()
    }

    document.addEventListener('visibilitychange', handleVisibility)

    timer = setTimeout(() => {
      timer = null
      poll()
      intervalId = setInterval(poll, interval)
    }, initialDelay)

    return () => {
      if (timer) clearTimeout(timer)
      if (intervalId) clearInterval(intervalId)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [enabled, isConnected, pollingInterval, refreshOnMount, mountRead,reconcile])

  const refresh = useCallback(() => {
    fetchFnRef.current({ source: 'manual', fresh: true, since: Date.now() })
  }, [])

  return {
    refresh,
    isRealtime,
    isConnected,
  }
}

/**
 * Hook for real-time data with multiple fetch functions
 *
 * @example
 * const { refreshAll, isRealtime } = useRealtimeDataMultiple(
 *   [fetchItems, fetchCategories],
 *   { entityType: ['item', 'category'] }
 * )
 */
export function useRealtimeDataMultiple(
  fetchFns: RealtimeRefreshFn[],
  options: UseRealtimeDataOptions
) {
  const {
    entityType,
    enabled = true,
    refreshOnMount = true,
    pollingInterval,
    coalesceKey,
    mountRead,
    requiresCompanyScope,
  } = options

  const { isConnected } = useWebSocket()
  const fetchFnsRef = useRef(fetchFns)
  useEffect(() => { fetchFnsRef.current = fetchFns })

  const [isRealtime, setIsRealtime] = useState(false)

  // Initial fetch on mount
  useEffect(() => {
    if (refreshOnMount && enabled) {
      fetchFnsRef.current.forEach((fn) => fn({ source: 'mount', fresh: false }))
    }
  }, [refreshOnMount, enabled])

  // Update realtime status
  useEffect(() => {
    setIsRealtime(enabled && isConnected)
  }, [enabled, isConnected])

  // Subscribe to data changes directly using useEffect
  const entityTypes = Array.isArray(entityType) ? entityType : [entityType]
  const entityTypesKey = entityTypes.join(',')

  // The key the refetches of this surface are gathered under.
  const refreshKey = coalesceKey ?? ['realtime', entityTypesKey].join(':')

  // One listener for the whole life of the hook.
  const listener = useCallback<RealtimeRefreshListener>(({ fresh, since }) => {
    fetchFnsRef.current.forEach((fn) => fn({ source: 'event', fresh, since }))
  }, [])

  useEffect(() => {
    if (!enabled || !isConnected || !wsClient) return

    const handleDataChange = (event: DataChangeEvent) => {
      if (!entityTypes.includes(event.type)) return

      scheduleRealtimeRefresh(refreshKey, listener, Date.now(), {
        requiresCompanyScope: requiresCompanyScope ?? true,
      })
    }

    const unsubscribe = wsClient.onDataChange('*', handleDataChange)

    return () => {
      unsubscribe()
      cancelRealtimeRefresh(refreshKey, listener)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entityTypesKey, enabled, isConnected, refreshKey, listener, requiresCompanyScope])

  // Polling fallback when WebSocket is disconnected
  useEffect(() => {
    if (!enabled || isConnected) return

    const interval = pollingInterval ?? 15000
    if (interval <= 0) return

    const initialDelay = (mountRead ?? refreshOnMount) ? interval : Math.random() * 3000
    let timer: ReturnType<typeof setTimeout> | null = null
    let intervalId: ReturnType<typeof setInterval> | null = null
    let visible = !document.hidden

    const pollAll = () => {
      if (visible) {
        fetchFnsRef.current.forEach((fn) => fn({ source: 'poll', fresh: false }))
      }
    }

    const handleVisibility = () => {
      visible = !document.hidden
      if (visible) pollAll()
    }

    document.addEventListener('visibilitychange', handleVisibility)

    timer = setTimeout(() => {
      timer = null
      pollAll()
      intervalId = setInterval(pollAll, interval)
    }, initialDelay)

    return () => {
      if (timer) clearTimeout(timer)
      if (intervalId) clearInterval(intervalId)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [enabled, isConnected, pollingInterval, refreshOnMount, mountRead])

  const refreshAll = useCallback(() => {
    fetchFnsRef.current.forEach((fn) =>
      fn({ source: 'manual', fresh: true, since: Date.now() })
    )
  }, [])

  return {
    refreshAll,
    isRealtime,
    isConnected,
  }
}

/**
 * Hook for watching a specific document (work order, estimate, etc.)
 * Includes presence awareness for collaborative editing
 *
 * @example
 * const { refresh, otherUsers } = useRealtimeDocument(
 *   'work-order',
 *   workOrderId,
 *   fetchWorkOrder
 * )
 */
export function useRealtimeDocument(
  resourceType: 'work-order' | 'estimate' | 'stock-transfer' | 'purchase' | 'purchase-order' | 'payment-entry' | 'employee-advance' | 'salary-slip' | 'payroll-run' | 'recurring-entry',
  resourceId: string | null,
  fetchFn: RealtimeRefreshFn,
  options: { enabled?: boolean; pollingInterval?: number } = {}
) {
  const { enabled = true, pollingInterval } = options
  const { isConnected } = useWebSocket()
  const fetchFnRef = useRef(fetchFn)
  useEffect(() => { fetchFnRef.current = fetchFn })

  const [isRealtime, setIsRealtime] = useState(false)
  const [otherUsers] = useState<
    Array<{ userId: string; userName: string; isEditing: boolean }>
  >([])

  // Initial fetch
  useEffect(() => {
    if (enabled && resourceId) {
      fetchFnRef.current({ source: 'mount', fresh: false })
    }
  }, [enabled, resourceId])

  // Update realtime status
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIsRealtime(enabled && isConnected && !!resourceId)
  }, [enabled, isConnected, resourceId])

  // Map resource type to WebSocket entity type for subscription
  const entityType = resourceType as EntityType

  // Debounce timer for coalescing rapid-fire events
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Subscribe to data changes using useEffect
  useEffect(() => {
    if (!enabled || !isConnected || !resourceId || !wsClient) return

    const handleDataChange = (event: DataChangeEvent) => {
      if (event.type === entityType && event.id === resourceId) {
        // Debounce: coalesce rapid-fire events into a single refresh
        if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current)
        debounceTimerRef.current = setTimeout(() => {
          debounceTimerRef.current = null
          fetchFnRef.current({ source: 'event', fresh: true, since: Date.now() })
        }, 300)
      }
    }

    const unsubscribe = wsClient.onDataChange(entityType, handleDataChange)

    return () => {
      unsubscribe()
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current)
        debounceTimerRef.current = null
      }
    }
  }, [entityType, resourceId, enabled, isConnected])

  // Polling fallback when WebSocket is disconnected
  useEffect(() => {
    if (!enabled || isConnected || !resourceId) return

    const interval = pollingInterval ?? 15000
    if (interval <= 0) return

    const initialDelay = Math.random() * 3000
    let timer: ReturnType<typeof setTimeout> | null = null
    let intervalId: ReturnType<typeof setInterval> | null = null
    let visible = !document.hidden

    const poll = () => {
      if (visible) fetchFnRef.current({ source: 'poll', fresh: false })
    }

    const handleVisibility = () => {
      visible = !document.hidden
      if (visible) poll()
    }

    document.addEventListener('visibilitychange', handleVisibility)

    timer = setTimeout(() => {
      timer = null
      poll()
      intervalId = setInterval(poll, interval)
    }, initialDelay)

    return () => {
      if (timer) clearTimeout(timer)
      if (intervalId) clearInterval(intervalId)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [enabled, isConnected, resourceId, pollingInterval])

  const refresh = useCallback(() => {
    fetchFnRef.current({ source: 'manual', fresh: true, since: Date.now() })
  }, [])

  return {
    refresh,
    otherUsers,
    isRealtime,
    isConnected,
  }
}
