'use client'

import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { useDebouncedValue } from './useDebounce'
import { useRealtimeData } from './useRealtimeData'
import type { EntityType } from '@/lib/websocket/events'

export const STALE_REQUEST_RECOVERY_MS = 15_000
export const FINAL_ATTEMPT_TIMEOUT_MS = 30_000
const MAX_STALE_RECOVERIES = 2

interface FetchDataOptions {
  /** A stale-recovery replacement continues the current attempt chain. */
  replacement?: boolean
}

interface PaginationInfo {
  page: number
  pageSize: number
  total: number
  totalPages: number
}

interface UsePaginatedDataOptions {
  /** API endpoint to fetch data from */
  endpoint: string
  /** Entity type for WebSocket updates */
  entityType: EntityType | EntityType[]
  /** Default page size (default: 25) */
  defaultPageSize?: number
  /** localStorage key for persisting page size */
  storageKey?: string
  /** Additional query parameters */
  additionalParams?: Record<string, string>
  /** Whether to enable real-time updates (default: true) */
  realtimeEnabled?: boolean
  /**
   * Whether the query runs at all (default: true).
   *
   * A query that is off sends no request and keeps its last answer, so a
   * screen that reads the same number from the query it already runs does not
   * pay for a second request (fix round 1, P2-2).
   */
  enabled?: boolean
  /** Search debounce delay in ms (default: 300) */
  searchDebounce?: number
}

interface UsePaginatedDataReturn<T> {
  /** The fetched data */
  data: T[]
  /** Pagination information */
  pagination: PaginationInfo
  /** Loading state */
  loading: boolean
  /** Error message if any */
  error: string | null
  /** Current search term */
  search: string
  /** Update search term */
  setSearch: (search: string) => void
  /** Update current page */
  setPage: (page: number) => void
  /** Update page size */
  setPageSize: (pageSize: number) => void
  /** Update additional params (e.g., filters) */
  setAdditionalParams: (params: Record<string, string>) => void
  /**
   * Manually trigger a refresh.
   *
   * The promise of the read is returned, so a caller that awaits the refresh
   * (a screen that closes a dialog and frees its own `processing` flag once the
   * list behind it is new) keeps waiting for the list, exactly as it did before
   * the `enabled` option existed (fix round 2, P2-3).
   */
  refresh: () => Promise<void>
  /** Whether real-time updates are active */
  isRealtime: boolean
}


/**
 * Hook for paginated data fetching with search, real-time updates, and localStorage persistence
 *
 * @example
 * const {
 *   data,
 *   pagination,
 *   loading,
 *   search,
 *   setSearch,
 *   setPage,
 *   setPageSize,
 *   refresh,
 *   isRealtime,
 * } = usePaginatedData<Customer>({
 *   endpoint: '/api/customers',
 *   entityType: 'customer',
 *   storageKey: 'customers-page-size',
 * })
 */
export function usePaginatedData<T>({
  endpoint,
  entityType,
  defaultPageSize = 25,
  storageKey,
  additionalParams = {},
  realtimeEnabled = true,
  searchDebounce = 300,
  enabled = true,
}: UsePaginatedDataOptions): UsePaginatedDataReturn<T> {
  // Initialize page size from localStorage or default
  const [pageSize, setPageSizeState] = useState(() => {
    if (typeof window !== 'undefined' && storageKey) {
      const stored = localStorage.getItem(storageKey)
      if (stored) {
        const parsed = parseInt(stored, 10)
        if (!isNaN(parsed) && parsed > 0) {
          return parsed
        }
      }
    }
    return defaultPageSize
  })

  const [page, setPage] = useState(1)
  const [search, setSearchState] = useState('')
  const [data, setData] = useState<T[]>([])
  const [pagination, setPagination] = useState<PaginationInfo>({
    page: 1,
    pageSize: defaultPageSize,
    total: 0,
    totalPages: 0,
  })
  // A query that is off from its very first render never loads anything, so
  // it is not loading either: a screen that reads `loading` of a query it
  // switched off would otherwise wait for a read that is never sent (fix
  // round 2, P2-3). A query that is on starts loading, exactly as before.
  const [loading, setLoading] = useState(enabled)
  const [error, setError] = useState<string | null>(null)
  const [dynamicParams, setDynamicParams] = useState<Record<string, string>>({})

  // Track the current request to ignore stale responses (instance-specific counter)
  const requestCounterRef = useRef(0)
  const currentRequestRef = useRef(0)
  const activeControllerRef = useRef<AbortController | null>(null)
  const activeStartedAtRef = useRef<number>(0)
  const activePromiseRef = useRef<Promise<void> | null>(null)
  const activeRecoveryCountRef = useRef(0)
  const activeWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastTerminalFailureAtRef = useRef<number | null>(null)
  const enabledRef = useRef(enabled)
  enabledRef.current = enabled
  const mountedRef = useRef(true)
  const realtimeQueuedRef = useRef(false)
  const fetchDataRef = useRef<(options?: FetchDataOptions) => Promise<void>>(() => Promise.resolve())
  const nextFetchIsBackgroundRef = useRef(false)
  const backgroundWaitableRef = useRef<Promise<void> | null>(null)

  // Debounce search
  const debouncedSearch = useDebouncedValue(search, searchDebounce)

  // Merge config additionalParams with dynamic params
  const mergedParams = useMemo(() => ({
    ...additionalParams,
    ...dynamicParams,
  }), [additionalParams, dynamicParams])

  // Memoize additionalParams to prevent infinite loops from object reference changes
  const additionalParamsKey = JSON.stringify(mergedParams)
  const stableAdditionalParams = useMemo(
    () => mergedParams,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [additionalParamsKey]
  )

  // Track if search changed to reset page
  const prevSearchRef = useRef(debouncedSearch)

  // Track if additionalParams changed to reset page
  const prevAdditionalParamsRef = useRef(additionalParamsKey)

  // Reset to page 1 when search changes
  useEffect(() => {
    if (prevSearchRef.current !== debouncedSearch) {
      setPage(1)
      prevSearchRef.current = debouncedSearch
    }
  }, [debouncedSearch])

  // Reset to page 1 when additionalParams change (e.g., filters)
  useEffect(() => {
    if (prevAdditionalParamsRef.current !== additionalParamsKey) {
      setPage(1)
      prevAdditionalParamsRef.current = additionalParamsKey
    }
  }, [additionalParamsKey])

  // Build query string
  const buildQueryString = useCallback(() => {
    const params = new URLSearchParams()
    params.set('page', String(page))
    params.set('pageSize', String(pageSize))
    if (debouncedSearch) {
      params.set('search', debouncedSearch)
    }
    // Add additional params
    Object.entries(stableAdditionalParams).forEach(([key, value]) => {
      if (value) {
        params.set(key, value)
      }
    })
    return params.toString()
  }, [page, pageSize, debouncedSearch, stableAdditionalParams])

  // Fetch data
  const fetchData = useCallback(async (options?: FetchDataOptions) => {
    // Increment request counter and capture it for this request
    const thisRequest = ++requestCounterRef.current
    currentRequestRef.current = thisRequest
    const isBackground = nextFetchIsBackgroundRef.current
    nextFetchIsBackgroundRef.current = false
    const isReplacement = options?.replacement === true
    if (!isReplacement) {
      activeRecoveryCountRef.current = 0
      lastTerminalFailureAtRef.current = null
    }
    const recoveryCount = activeRecoveryCountRef.current

    if (activeWatchdogRef.current !== null) {
      clearTimeout(activeWatchdogRef.current)
      activeWatchdogRef.current = null
    }
    activeControllerRef.current?.abort()
    activePromiseRef.current = null
    const controller = new AbortController()
    activeControllerRef.current = controller
    activeStartedAtRef.current = Date.now()

    let settled = false
    let onAbort: (() => void) | null = null
    let waitable: Promise<void> | null = null
    let watchdogId: ReturnType<typeof setTimeout> | null = null
    const run = (async () => {
      try {
        const queryString = buildQueryString()
        const url = `${endpoint}?${queryString}`

        const res = await fetch(url, { signal: controller.signal })

        // Check if this response is stale (a newer request was made)
        if (currentRequestRef.current !== thisRequest || controller.signal.aborted) {
          return // Ignore stale response
        }

        if (!res.ok) {
          let errorMessage = `Request failed (${res.status})`
          try {
            const errorBody = await res.json()
            if (errorBody.error) errorMessage = errorBody.error
            else if (errorBody.message) errorMessage = errorBody.message
          } catch {
            // Response body wasn't JSON
          }
          throw new Error(errorMessage)
        }

        const result = await res.json()

        // Double-check staleness after JSON parsing
        if (currentRequestRef.current !== thisRequest || controller.signal.aborted) {
          return // Ignore stale response
        }

        // Handle paginated response format { data, pagination }
        if (result.data && result.pagination) {
          setData(result.data)
          setPagination(result.pagination)
        } else if (Array.isArray(result)) {
          // Fallback for non-paginated response (backward compatibility)
          setData(result)
          setPagination({
            page: 1,
            pageSize: result.length,
            total: result.length,
            totalPages: 1,
          })
        } else {
          throw new Error('Unexpected response format')
        }
        // Keep a prior failure visible while retries are pending; only valid
        // fresh rows clear it.
        setError(null)
      } catch (err) {
        if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
          return
        }
        // Only set error if this is still the current request
        if (currentRequestRef.current === thisRequest) {
          console.error('Error fetching paginated data:', err)
          setError(err instanceof Error ? err.message : 'Failed to fetch data')
        }
      } finally {
        settled = true
        if (onAbort) controller.signal.removeEventListener('abort', onAbort)
        if (watchdogId !== null) {
          clearTimeout(watchdogId)
          if (activeWatchdogRef.current === watchdogId) {
            activeWatchdogRef.current = null
          }
        }
        // Only clear loading if this is still the current request
        if (currentRequestRef.current === thisRequest && !controller.signal.aborted) {
          setLoading(false)
        }
        const wasActiveController = activeControllerRef.current === controller
        if (wasActiveController) {
          activeControllerRef.current = null
          activeStartedAtRef.current = 0
        }
        if (waitable && activePromiseRef.current === waitable) {
          activePromiseRef.current = null
        }
        if (waitable && backgroundWaitableRef.current === waitable) {
          backgroundWaitableRef.current = null
        }
        if (
          wasActiveController &&
          realtimeQueuedRef.current &&
          enabledRef.current &&
          mountedRef.current &&
          !controller.signal.aborted
        ) {
          realtimeQueuedRef.current = false
          queueMicrotask(() => {
            if (!enabledRef.current || !mountedRef.current) return
            if (activeControllerRef.current) {
              realtimeQueuedRef.current = true
              return
            }
            nextFetchIsBackgroundRef.current = true
            void fetchDataRef.current()
          })
        }
      }
    })()
    const aborted = new Promise<void>((resolve) => {
      if (controller.signal.aborted) {
        resolve()
        return
      }
      onAbort = () => resolve()
      controller.signal.addEventListener('abort', onAbort, { once: true })
    })
    waitable = Promise.race([run, aborted])
    if (!settled) {
      activePromiseRef.current = waitable
      if (isBackground) backgroundWaitableRef.current = waitable
    }

    if (!settled && currentRequestRef.current === thisRequest && activeControllerRef.current === controller) {
      if (recoveryCount < MAX_STALE_RECOVERIES) {
        // The first two stalled reads are replaced on time. The timer also
        // guarantees the chain progresses when realtime/polling ticks cease.
        watchdogId = setTimeout(() => {
          const firedWatchdog = watchdogId
          watchdogId = null
          if (activeWatchdogRef.current === firedWatchdog) activeWatchdogRef.current = null
          if (!mountedRef.current || !enabledRef.current) return
          if (
            currentRequestRef.current !== thisRequest ||
            activeControllerRef.current !== controller ||
            controller.signal.aborted
          ) return
          realtimeQueuedRef.current = false
          activeRecoveryCountRef.current = recoveryCount + 1
          void fetchDataRef.current({ replacement: true })
        }, STALE_REQUEST_RECOVERY_MS)
      } else {
        // The protected final read gets one bounded window to finish. If it
        // wedges, report one genuine terminal error and release its waiter.
        watchdogId = setTimeout(() => {
          const firedWatchdog = watchdogId
          watchdogId = null
          if (activeWatchdogRef.current === firedWatchdog) activeWatchdogRef.current = null
          if (!mountedRef.current || !enabledRef.current) return
          if (
            currentRequestRef.current !== thisRequest ||
            activeControllerRef.current !== controller ||
            controller.signal.aborted
          ) return
          const terminalError = new Error('Request timed out')
          realtimeQueuedRef.current = false
          lastTerminalFailureAtRef.current = Date.now()
          console.error('Error fetching paginated data:', terminalError)
          setError(terminalError.message)
          setLoading(false)
          activeWatchdogRef.current = null
          activeControllerRef.current = null
          activeStartedAtRef.current = 0
          if (activePromiseRef.current === waitable) activePromiseRef.current = null
          if (backgroundWaitableRef.current === waitable) backgroundWaitableRef.current = null
          controller.abort()
        }, FINAL_ATTEMPT_TIMEOUT_MS)
      }
      activeWatchdogRef.current = watchdogId
    }

    let awaited: Promise<void> = waitable
    await awaited
    while (activePromiseRef.current && activePromiseRef.current !== awaited) {
      if (activePromiseRef.current === backgroundWaitableRef.current) break
      awaited = activePromiseRef.current
      await awaited
    }
  }, [endpoint, buildQueryString])
  fetchDataRef.current = fetchData

  // Initial fetch and fetch on dependencies change
  useEffect(() => {
    if (!enabled) {
      if (activeWatchdogRef.current !== null) {
        clearTimeout(activeWatchdogRef.current)
        activeWatchdogRef.current = null
      }
      activeControllerRef.current?.abort()
      activeControllerRef.current = null
      activeStartedAtRef.current = 0
      activePromiseRef.current = null
      backgroundWaitableRef.current = null
      activeRecoveryCountRef.current = 0
      lastTerminalFailureAtRef.current = null
      realtimeQueuedRef.current = false
      setLoading(false)
      return
    }
    setLoading(true)
    void fetchData()
  }, [fetchData, enabled])

  // Abort any in-flight request on unmount
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      realtimeQueuedRef.current = false
      if (activeWatchdogRef.current !== null) {
        clearTimeout(activeWatchdogRef.current)
        activeWatchdogRef.current = null
      }
      activeControllerRef.current?.abort()
      activeControllerRef.current = null
      activeStartedAtRef.current = 0
      activePromiseRef.current = null
      backgroundWaitableRef.current = null
      activeRecoveryCountRef.current = 0
      lastTerminalFailureAtRef.current = null
    }
  }, [])

  const realtimeRefresh = useCallback(() => {
    if (!enabledRef.current || !mountedRef.current) return
    if (activeControllerRef.current) {
      if (
        Date.now() - activeStartedAtRef.current < STALE_REQUEST_RECOVERY_MS ||
        activeRecoveryCountRef.current >= MAX_STALE_RECOVERIES
      ) {
        realtimeQueuedRef.current = true
        return
      }
      // In-flight request exceeded the stale recovery threshold; abort and replace it
      // so polling/realtime can recover even if the prior fetch/json never settles.
      // The recovery replaces the awaited read, so waiters on the wedged request follow
      // it until completion (and through any later recoveries) instead of resolving on
      // the abort. The final replacement is protected from polling starvation by a
      // bounded watchdog. Only a trailing coalesced refresh is marked background below.
      realtimeQueuedRef.current = false
      activeRecoveryCountRef.current += 1
      void fetchDataRef.current({ replacement: true })
      return
    }
    // A poll firing in the same tick after a terminal watchdog abort must not
    // immediately clear the observable failure before the caller sees it.
    if (lastTerminalFailureAtRef.current === Date.now()) return
    void fetchDataRef.current()
  }, [])

  // Real-time updates
  const { isRealtime } = useRealtimeData(realtimeRefresh, {
    entityType,
    enabled: realtimeEnabled && enabled,
    refreshOnMount: false, // We handle initial fetch above
  })

  // Persist page size to localStorage
  const setPageSize = useCallback((newSize: number) => {
    setPageSizeState(newSize)
    setPage(1) // Reset to first page when changing page size
    if (storageKey && typeof window !== 'undefined') {
      localStorage.setItem(storageKey, String(newSize))
    }
  }, [storageKey])

  // Search setter
  const setSearch = useCallback((newSearch: string) => {
    setSearchState(newSearch)
  }, [])

  // Additional params setter (for dynamic filters)
  const setAdditionalParams = useCallback((params: Record<string, string>) => {
    setDynamicParams(params)
  }, [])

  // A query that is off is never refreshed by hand either: it holds no answer
  // of its own that the screen does not already read from the query it runs.
  //
  // The promise of the read is returned (fix round 2, P2-3): `refresh` was the
  // read itself before the `enabled` option existed, and the callers that
  // `await` it — a collection dialog that closes when the list behind it is
  // new, a seeding button that frees its lock once the names it already has
  // are read — must keep waiting for the read.
  const refresh = useCallback(async (): Promise<void> => {
    if (!enabled) return
    await fetchData()
  }, [enabled, fetchData])

  return {
    data,
    pagination,
    loading,
    error,
    search,
    setSearch,
    setPage,
    setPageSize,
    setAdditionalParams,
    refresh,
    isRealtime,
  }
}
