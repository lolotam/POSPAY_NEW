'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { guestBoard } from '@/lib/restaurant/customer-display/contracts'

export const SNAPSHOT_URL = '/api/customer-display/snapshot'
export const POLL_INTERVAL_MS = 2000
export const REQUEST_TIMEOUT_MS = 10000
export const FRESHNESS_DEADLINE_MS = 30000

/**
 * One screen state at a time. A confirmed board survives unconfirmed
 * refreshes only as a warning until the 30-second freshness cutoff clears it
 * (FR-056, plan §9.8); a confirmed 401 refusal clears it at once and stops
 * polling while the display is unpaired (FR-057).
 */
export type CustomerDisplayPhase =
  | { kind: 'loading'; authorizationGeneration: number }
  | { kind: 'pairing'; revoked: boolean; authorizationGeneration: number }
  | { kind: 'unavailable'; authorizationGeneration: number }
  | { kind: 'reconnecting'; authorizationGeneration: number }
  | {
      kind: 'board'
      preparing: readonly string[]
      ready: readonly string[]
      announcements: readonly string[]
      cursor: string
      warning: boolean
      confirmedAt: number
      snapshotVersion: number
      authorizationGeneration: number
    }

/**
 * Owns the guest display snapshot lifecycle: the only network traffic is the
 * private, no-store GET of `/api/customer-display/snapshot`, carrying the
 * opaque cursor only as a request header (never a query parameter, hash,
 * Web Storage entry or cookie write) and never a staff Authorization header.
 */
export function useCustomerDisplaySnapshot() {
  const [phase, setPhase] = useState<CustomerDisplayPhase>({
    kind: 'loading',
    authorizationGeneration: 0,
  })
  const phaseRef = useRef<CustomerDisplayPhase>(phase)
  const lastConfirmedAtRef = useRef(0)
  const cursorRef = useRef<string | null>(null)
  const requestSeqRef = useRef(0)
  const appliedSeqRef = useRef(0)
  const authGenerationRef = useRef(0)
  const snapshotVersionRef = useRef(0)
  const inFlightRef = useRef(false)
  const abortRef = useRef<AbortController | null>(null)
  const deadlineTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const timeoutTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const applyPhase = useCallback((next: CustomerDisplayPhase) => {
    phaseRef.current = next
    setPhase(next)
  }, [])

  const clearDeadlineTimer = useCallback(() => {
    if (deadlineTimerRef.current !== null) {
      clearTimeout(deadlineTimerRef.current)
      deadlineTimerRef.current = null
    }
  }, [])

  // A confirmed board that passed the 30-second deadline blanks its numbers
  // and waits for a fresh confirmation; the continuity cursor is dropped so
  // the next accepted snapshot is a silent baseline.
  const enforceFreshness = useCallback((): boolean => {
    const current = phaseRef.current
    if (
      current.kind === 'board' &&
      lastConfirmedAtRef.current > 0 &&
      Date.now() - lastConfirmedAtRef.current >= FRESHNESS_DEADLINE_MS
    ) {
      clearDeadlineTimer()
      cursorRef.current = null
      lastConfirmedAtRef.current = 0
      applyPhase({ kind: 'reconnecting', authorizationGeneration: authGenerationRef.current })
      return true
    }
    return false
  }, [applyPhase, clearDeadlineTimer])

  const scheduleDeadline = useCallback(
    (confirmedAt: number) => {
      clearDeadlineTimer()
      const remaining = Math.max(0, FRESHNESS_DEADLINE_MS - (Date.now() - confirmedAt))
      deadlineTimerRef.current = setTimeout(() => {
        enforceFreshness()
      }, remaining)
    },
    [clearDeadlineTimer, enforceFreshness],
  )

  // An unconfirmed refresh never extends the freshness deadline and never
  // regresses a confirmed board: it warns while the board is still fresh and
  // can only blank a screen that holds no confirmed numbers (AC-106). Once the
  // deadline has passed, the expired board transitions to reconnecting instead
  // of lingering as a stale warning.
  const markUnconfirmed = useCallback(() => {
    if (enforceFreshness()) return
    const current = phaseRef.current
    if (current.kind === 'board') {
      applyPhase({ ...current, announcements: [], warning: true })
    } else if (current.kind === 'loading' || current.kind === 'unavailable') {
      applyPhase({ kind: 'unavailable', authorizationGeneration: authGenerationRef.current })
    }
  }, [applyPhase, enforceFreshness])

  const fetchSnapshot = useCallback(
    async (options?: { force?: boolean }) => {
      if (inFlightRef.current && !options?.force) return
      if (options?.force && abortRef.current) {
        abortRef.current.abort()
        abortRef.current = null
        if (timeoutTimerRef.current !== null) {
          clearTimeout(timeoutTimerRef.current)
          timeoutTimerRef.current = null
        }
        inFlightRef.current = false
      }
      inFlightRef.current = true
      const seq = ++requestSeqRef.current
      const gen = authGenerationRef.current
      const sentCursor = cursorRef.current
      const controller = new AbortController()
      abortRef.current = controller
      timeoutTimerRef.current = setTimeout(() => {
        if (requestSeqRef.current === seq && authGenerationRef.current === gen) {
          controller.abort()
          inFlightRef.current = false
          abortRef.current = null
          timeoutTimerRef.current = null
          markUnconfirmed()
        }
      }, REQUEST_TIMEOUT_MS)

      const isCurrent = () =>
        !controller.signal.aborted &&
        requestSeqRef.current === seq &&
        seq >= appliedSeqRef.current &&
        authGenerationRef.current === gen

      try {
        const response = await fetch(SNAPSHOT_URL, {
          cache: 'no-store',
          credentials: 'same-origin',
          signal: controller.signal,
          ...(sentCursor !== null
            ? { headers: { 'x-customer-display-cursor': sentCursor } }
            : {}),
        })
        if (!isCurrent()) return
        if (response.status === 401) {
          appliedSeqRef.current = seq
          clearDeadlineTimer()
          cursorRef.current = null
          lastConfirmedAtRef.current = 0
          const wasConfirmed =
            phaseRef.current.kind === 'board' || phaseRef.current.kind === 'reconnecting'
          const nextGen = authGenerationRef.current + 1
          authGenerationRef.current = nextGen
          applyPhase({
            kind: 'pairing',
            revoked: wasConfirmed,
            authorizationGeneration: nextGen,
          })
          return
        }
        let body: unknown = null
        if (response.ok) body = await response.json().catch(() => null)
        if (!isCurrent()) return
        const parsed = response.ok ? guestBoard.safeParse(body) : null
        if (!parsed?.success) {
          markUnconfirmed()
          return
        }
        appliedSeqRef.current = seq
        const now = Date.now()
        const hadContinuity = sentCursor !== null
        // Only a refresh that carried a cursor can announce ready orders; a
        // first accepted snapshot or one after continuity loss is a silent
        // baseline.
        const announcements = hadContinuity ? parsed.data.announcements : []
        cursorRef.current = parsed.data.cursor
        lastConfirmedAtRef.current = now
        snapshotVersionRef.current += 1
        scheduleDeadline(now)
        applyPhase({
          kind: 'board',
          preparing: parsed.data.preparing,
          ready: parsed.data.ready,
          announcements,
          cursor: parsed.data.cursor,
          warning: false,
          confirmedAt: now,
          snapshotVersion: snapshotVersionRef.current,
          authorizationGeneration: gen,
        })
      } catch {
        if (!isCurrent()) return
        markUnconfirmed()
      } finally {
        if (requestSeqRef.current === seq && authGenerationRef.current === gen) {
          if (timeoutTimerRef.current !== null) {
            clearTimeout(timeoutTimerRef.current)
            timeoutTimerRef.current = null
          }
          inFlightRef.current = false
          abortRef.current = null
        }
      }
    },
    [applyPhase, clearDeadlineTimer, markUnconfirmed, scheduleDeadline],
  )

  // A 204 activation starts a new authorization generation: any late response
  // from the unpaired conversation is discarded, the cursor is reset and one
  // forced snapshot fetch decides what the screen shows next.
  const beginAfterActivation = useCallback(() => {
    clearDeadlineTimer()
    cursorRef.current = null
    lastConfirmedAtRef.current = 0
    const nextGen = authGenerationRef.current + 1
    authGenerationRef.current = nextGen
    applyPhase({ kind: 'loading', authorizationGeneration: nextGen })
    void fetchSnapshot({ force: true })
  }, [applyPhase, clearDeadlineTimer, fetchSnapshot])

  useEffect(() => {
    void fetchSnapshot()
    const poll = setInterval(() => {
      if (phaseRef.current.kind !== 'pairing') void fetchSnapshot()
    }, POLL_INTERVAL_MS)
    const freshness = setInterval(() => {
      enforceFreshness()
    }, 1000)
    const onResume = () => {
      // Clear stale numbers synchronously before any refresh can resolve.
      enforceFreshness()
      if (
        phaseRef.current.kind !== 'pairing' &&
        (typeof document === 'undefined' || document.visibilityState !== 'hidden')
      ) {
        void fetchSnapshot({ force: true })
      }
    }
    document.addEventListener('visibilitychange', onResume)
    window.addEventListener('focus', onResume)
    window.addEventListener('pageshow', onResume)
    window.addEventListener('online', onResume)
    return () => {
      clearInterval(poll)
      clearInterval(freshness)
      if (timeoutTimerRef.current !== null) {
        clearTimeout(timeoutTimerRef.current)
        timeoutTimerRef.current = null
      }
      if (deadlineTimerRef.current !== null) {
        clearTimeout(deadlineTimerRef.current)
        deadlineTimerRef.current = null
      }
      document.removeEventListener('visibilitychange', onResume)
      window.removeEventListener('focus', onResume)
      window.removeEventListener('pageshow', onResume)
      window.removeEventListener('online', onResume)
      requestSeqRef.current += 1
      abortRef.current?.abort()
      abortRef.current = null
      // A superseded or aborted request may never reach its own finally, so
      // the cleanup owns the in-flight slot: the next setup fetches at once
      // (React StrictMode runs setup, cleanup, setup in sequence).
      inFlightRef.current = false
    }
  }, [enforceFreshness, fetchSnapshot])

  return {
    phase,
    refresh: fetchSnapshot,
    beginAfterActivation,
    checkFreshness: enforceFreshness,
  }
}
