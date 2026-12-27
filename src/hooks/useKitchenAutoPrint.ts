'use client'

import { useEffect, useRef } from 'react'
import { useRealtimeData } from './useRealtimeData'

export const snapshotUrl = '/api/kitchen-orders?activeOnly=true&sortOrder=asc'
export const creationEvent = 'pospay:kitchen-created'
export type PrintCandidateContext = { stationId?: string; portionId?: string; routingVersion?: 0 | 1 }
type Candidate = (id: string, boundary: number, scope: string, current: () => boolean, target?: PrintCandidateContext) => Promise<void>
type Portion = {
  id: string
  stationId: string
  active?: boolean
  leftScreenAt?: string | null
  printedAt?: string | null
  deliveryRequired?: boolean
  handoffState?: string | null
  dispatchedAt?: string | null
}
type Row = { id: string; branchId: string; createdAt: string; active: boolean; routingVersion?: number; portions?: Portion[] }

function portionKey(batchId: string, portionId: string) {
  return batchId + ':' + portionId
}

function isEligiblePortion(p: Portion) {
  return !p.leftScreenAt && p.active !== false && !p.printedAt && !p.deliveryRequired &&
    (!p.handoffState || p.dispatchedAt != null)
}

// Full 5.0 active reconciliation catches missed creations, including settlement
// batches and late commits. Its cursor can reset without moving this boundary.
export function startObservation(branchId: string, print: Candidate, failed: (error?: unknown) => void, refreshed: () => void = () => {}, stationId?: string) {
  let stopped = false
  let scope = ''
  let boundary = 0
  let reading = false
  let generation = 0
  const initial = new Set<string>()
  const buffered = new Set<string>()
  const pending = new Set<string>()
  const url = stationId ? snapshotUrl + '&branchId=' + encodeURIComponent(branchId) + '&stationId=' + encodeURIComponent(stationId) : snapshotUrl
  const station = stationId?.toLowerCase()

  function resetBaseline() {
    generation++
    boundary = 0
    buffered.clear()
    initial.clear()
  }

  async function dispatchCandidate(key: string, id: string, target?: PrintCandidateContext) {
    if (stopped || !id || initial.has(key) || pending.has(key)) return
    if (!boundary) {
      // Full active reconciliation also recovers overflow.
      if (buffered.size < 1024) buffered.add(id)
      return
    }
    pending.add(key)
    const version = generation
    const current = () => !stopped && version === generation
    try {
      if (target) await print(id, boundary, scope, current, target)
      else await print(id, boundary, scope, current)
    } catch (error) {
      if (current()) failed(error ?? Error())
    } finally { pending.delete(key) }
  }

  function created(id: string) {
    return dispatchCandidate(id, id)
  }

  async function poll() {
    if (reading || stopped) return
    reading = true
    try {
      const response = await fetch(url, { cache: 'no-store' })
      if (response.status === 401 || response.status === 403) resetBaseline()
      if (!response.ok) throw Error()
      const rows: Row[] = await response.json()
      if (stopped) return
      const stamp = Date.parse(response.headers.get('X-Server-Time') ?? '')
      const nextScope = response.headers.get('X-Kitchen-Scope')
      if (!nextScope || (scope && nextScope !== scope)) resetBaseline()
      if (!nextScope || !Array.isArray(rows) || !Number.isFinite(stamp)) throw Error()
      const active = rows.filter(row => row.active && row.branchId === branchId)
      refreshed()
      if (!boundary || scope !== nextScope) {
        if (scope && scope !== nextScope) buffered.clear()
        generation++
        boundary = stamp
        scope = nextScope
        initial.clear()
        for (const row of active) {
          initial.add(row.id)
          if (Array.isArray(row.portions)) {
            for (const p of row.portions) initial.add(portionKey(row.id, p.id))
          }
        }
        const ids = Array.from(buffered)
        buffered.clear()
        for (const id of ids) await created(id)
      } else {
        const live = new Set<string>()
        for (const row of active) {
          live.add(row.id)
          if (Array.isArray(row.portions)) {
            for (const p of row.portions) {
              if (!p.leftScreenAt && p.active !== false) live.add(portionKey(row.id, p.id))
            }
          }
        }
        for (const key of initial) if (!live.has(key)) initial.delete(key)
        for (const row of active) {
          if (!(Date.parse(row.createdAt) > boundary)) continue
          if (row.routingVersion === 1 && Array.isArray(row.portions)) {
            const eligible = row.portions.filter(p => (!station || p.stationId.toLowerCase() === station) && isEligiblePortion(p))
              .sort((a, b) => a.stationId.localeCompare(b.stationId) || a.id.localeCompare(b.id))
            for (const p of eligible) {
              await dispatchCandidate(portionKey(row.id, p.id), row.id, { stationId: p.stationId, portionId: p.id, routingVersion: 1 })
            }
          } else {
            await created(row.id)
          }
        }
      }
    } catch {
      if (!stopped) failed()
    } finally { reading = false }
  }
  return { poll, created, stop() { stopped = true; buffered.clear() } }
}

export function useKitchenAutoPrint(identity: string, branchId: string, enabled: boolean, print: Candidate, failed: (error?: unknown) => void, refreshed: () => void, stationId?: string) {
  const observer = useRef<ReturnType<typeof startObservation> | null>(null)
  const handlers = useRef({ print, failed, refreshed })
  useEffect(() => { handlers.current = { print, failed, refreshed } })
  useRealtimeData(async () => { await observer.current?.poll() }, {
    entityType: 'kitchen-order', reconcile: true, requiresCompanyScope: false, enabled,
    refreshOnMount: false, coalesceKey: 'kitchen-print-' + identity + (stationId ? '-' + stationId : ''),
    onKitchenCreation: ({ id }) => { void observer.current?.created(id) },
  })
  useEffect(() => {
    if (!enabled) return
    const active = startObservation(branchId, (...args) => handlers.current.print(...args),
      error => handlers.current.failed(error), () => handlers.current.refreshed(), stationId)
    observer.current = active
    const onSend = (event: Event) => { void active.created((event as CustomEvent<string>).detail) }
    window.addEventListener(creationEvent, onSend)
    void active.poll()
    return () => {
      active.stop()
      observer.current = null
      window.removeEventListener(creationEvent, onSend)
    }
  }, [branchId, enabled, identity, stationId])
}
