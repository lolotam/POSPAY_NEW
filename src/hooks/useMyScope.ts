'use client'

import { useEffect, useReducer } from 'react'
import { usePathname } from 'next/navigation'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import {
  SCOPE_CHANGED_EVENT,
  SCOPE_DISCONNECTED_EVENT,
  SCOPE_RECONNECTED_EVENT,
} from '@/lib/websocket/client'
import { bumpSharedReadContext } from '@/lib/client/shared-read'
import {
  dropCompanyScopedRealtimeRefreshes,
  flushPostponedRealtimeRefreshes,
  postponeAllRealtimeRefreshes,
} from '@/lib/client/realtime-refresh'

/**
 * The branch scope of the caller, as the client learns it (station 1.9c, part
 * C, R-C1, R-C3).
 *
 * The server owns the rule: `GET /api/my/scope` answers the mode and the
 * branch ids of the caller and nothing else. This hook caches the answer per
 * session user + tenant, ignores a response a newer request has superseded,
 * and fails closed (`null`) when revalidation fails.
 *
 * Two kinds of revalidation:
 *   - an invalidation signal (a navigation, an identity change, a WebSocket
 *     scope change, a lost connection) drops the cached answer before anything
 *     is read, so a guard unmounts its children and no request of a protected
 *     page can start while the new answer is on its way;
 *   - a background revalidation (the tab takes the focus again) keeps a cached
 *     `'company'` answer of the same identity and the same path on screen
 *     while the new one is read, so the form a person is filling in is not
 *     unmounted under their hands. The new answer still decides: anything but
 *     `'company'` (a narrowed scope, a failed read) fails closed at once.
 *
 * Hiding and guarding are UX only: the 403 of the API stays the guard.
 */

export type MyScope = { mode: 'company' } | { mode: 'scoped'; branchIds: string[] }

export interface UseMyScopeResult {
  /** The scope of the caller, or null while loading or on failure. */
  scope: MyScope | null
  /** True while the active scope request is still in flight. */
  loading: boolean
}

/** What one identity (session user + tenant) currently knows. */
interface ScopeEntry {
  /** The path the answer was read for: a move revalidates. */
  path: string
  scope: MyScope | null
  resolved: boolean
  revalidating: boolean
  /**
   * True while a background revalidation keeps the cached answer on screen:
   * the answer is the one of this identity and this path, it is company, and
   * no invalidation signal asked for it to be dropped.
   */
  keeping: boolean
  /** The generation of the request whose answer may still be applied. */
  generation: number
  inflight: {
    path: string
    generation: number
    promise: Promise<MyScope | null>
  } | null
}

interface Consumer {
  identityKey: string
  path: string
  notify: () => void
}

/** One entry per identity, so two identities never overwrite each other. */
const entries = new Map<string, ScopeEntry>()
const consumers = new Set<Consumer>()
let latestConsumer: Consumer | null = null
/** Generations never repeat, not even for an identity whose entry was dropped. */
let generationCounter = 0
let windowListenersAttached = false

function notify(): void {
  for (const consumer of consumers) consumer.notify()
}

function entryFor(identityKey: string): ScopeEntry {
  let entry = entries.get(identityKey)
  if (!entry) {
    entry = {
      path: '',
      scope: null,
      resolved: false,
      revalidating: false,
      keeping: false,
      generation: 0,
      inflight: null,
    }
    entries.set(identityKey, entry)
  }
  return entry
}

function isFresh(entry: ScopeEntry | undefined, path: string): boolean {
  return entry !== undefined && entry.resolved && !entry.revalidating && entry.path === path
}

/**
 * What a hook renders: the answer only when it was read for this identity and
 * this path and nothing is revalidating it, otherwise "unknown".
 */
function snapshotFor(identityKey: string, path: string): UseMyScopeResult {
  const entry = entries.get(identityKey)
  // A background revalidation keeps rendering the company answer it is
  // checking, so the children of a guard stay mounted.
  if (entry && entry.keeping && entry.path === path && entry.scope) {
    return { scope: entry.scope, loading: false }
  }
  if (!isFresh(entry, path)) return { scope: null, loading: true }
  return { scope: entry!.scope, loading: false }
}

export interface UseMyScopeIdentity {
  userId?: string | null
  tenantId?: string | null
  tenantSlug?: string | null
}

function resolveIdentityKey(
  userId: string | null | undefined,
  tenantId: string | null | undefined,
  tenantSlug: string | null | undefined,
  pathname: string,
): string {
  const slugMatch = pathname.match(/^\/c\/([^/]+)/)
  const tenant = tenantId || tenantSlug || (slugMatch ? slugMatch[1] : '')
  return `${userId ?? ''}::${tenant}`
}

/**
 * The scope of the session, as it was read the last time.
 *
 * A scope that changes (it is narrowed, or the branches change) means that
 * nothing read under the old scope may be served any more.
 */
let lastKnownScope: MyScope | null = null

/** The scope as a key, to tell two scopes apart. */
function scopeKeyOf(scope: MyScope | null): string {
  if (!scope) return ''
  if (scope.mode === 'company') return 'company'
  return ['scoped', ...scope.branchIds].join(':')
}

async function requestScope(): Promise<MyScope | null> {
  try {
    const response = await fetch('/api/my/scope', { cache: 'no-store' })
    if (!response.ok) return null
    const body = (await response.json()) as { mode?: unknown; branchIds?: unknown }
    if (body.mode === 'company') return { mode: 'company' }
    if (body.mode === 'scoped' && Array.isArray(body.branchIds)) {
      return { mode: 'scoped', branchIds: body.branchIds.map(String) }
    }
    return null
  } catch {
    return null
  }
}

/**
 * Reads the scope of an identity for a path.
 *
 * The cached answer is dropped before the request starts, so every consumer
 * re-renders as "loading" at once: a guard unmounts its children and no new
 * request of a protected page can start while the answer is on its way. An
 * answer a newer request (or an invalidation) has superseded is ignored.
 *
 * A background revalidation (`background`) keeps the cached answer on screen
 * while the new one is read, and only when that answer is the company scope of
 * this identity and this path. Anything else drops it first.
 */
function readScope(
  identityKey: string,
  path: string,
  force = false,
  background = false,
): Promise<MyScope | null> {
  const entry = entryFor(identityKey)
  const inflight = entry.inflight
  if (!force && inflight && inflight.path === path && inflight.generation === entry.generation) {
    return inflight.promise
  }

  const keep =
    background && entry.resolved && entry.path === path && entry.scope?.mode === 'company'

  const generation = ++generationCounter
  entry.path = path
  if (!keep) {
    entry.scope = null
    entry.resolved = false
  }
  entry.revalidating = true
  entry.keeping = keep
  entry.generation = generation
  entry.inflight = null
  notify()

  const promise = (async () => {
    const next = await requestScope()
    const current = entries.get(identityKey)
    if (!current || current.generation !== generation) return null
    // The scope changed: nothing read under the old scope may be served.
    // A refresh that waits for its window is not dropped: it waits for the
    // new scope and is asked once more, so a change that arrived before the
    // change of the scope is not lost.
    const scopeChanged =
      !!next && !!lastKnownScope && scopeKeyOf(next) !== scopeKeyOf(lastKnownScope)
    if (scopeChanged) {
      bumpSharedReadContext()
      postponeAllRealtimeRefreshes()
    }
    if (next) lastKnownScope = next
    current.scope = next
    current.resolved = true
    current.revalidating = false
    current.keeping = false
    current.inflight = null
    // The new scope is known: the surfaces that were waiting for a refresh
    // read again under it. The flush runs before the surfaces learn the new
    // scope, and only while the scope stays the company scope: a surface
    // that may not read under the new scope would ask the server for
    // something the server refuses.
    if (next?.mode === 'company') {
      flushPostponedRealtimeRefreshes()
    } else {
      dropCompanyScopedRealtimeRefreshes()
    }
    notify()
    return next
  })()

  entry.inflight = { path, generation, promise }
  return promise
}

/** The identities a mounted hook reads, with the path each one is at. */
function mountedIdentities(): Map<string, string> {
  const mounted = new Map<string, string>()
  for (const consumer of consumers) mounted.set(consumer.identityKey, consumer.path)
  return mounted
}

function revalidateMounted(background = false): void {
  for (const [identityKey, path] of mountedIdentities()) {
    void readScope(identityKey, path, true, background)
  }
}

/**
 * Forgets every cached answer without reading it again: the connection the
 * answers were read over is gone, so a cached `'company'` may be stale and no
 * request can be trusted until the connection is back or polling takes over.
 * An answer still on its way was read before the loss and is superseded.
 */
export function dropMyScope(): void {
  for (const entry of entries.values()) {
    entry.path = ''
    entry.scope = null
    entry.resolved = false
    entry.revalidating = false
    entry.keeping = false
    entry.inflight = null
    entry.generation = ++generationCounter
  }
  notify()
}

/**
 * Drops every cached scope and, for each identity a hook is mounted for,
 * reads it again. Called when the WebSocket server narrows a connection's
 * scope or closes it with 4002.
 */
export function invalidateMyScope(): Promise<MyScope | null> | void {
  const mounted = mountedIdentities()
  // An answer nobody reads any more is forgotten: a later mount reads it again.
  for (const identityKey of [...entries.keys()]) {
    if (!mounted.has(identityKey)) entries.delete(identityKey)
  }

  let last: Promise<MyScope | null> | undefined
  for (const [identityKey, path] of mounted) {
    last = readScope(identityKey, path, true)
  }
  return last
}

/** Reads the scope again, dropping any cached value first. */
export function refreshMyScope(
  path = latestConsumer?.path ?? '/',
  identityKey = latestConsumer?.identityKey ?? '::',
): Promise<MyScope | null> {
  return readScope(identityKey, path, true)
}

/** Test-only: forget every shared answer and every mounted consumer. */
export function __resetMyScopeCacheForTests(): void {
  entries.clear()
  consumers.clear()
  latestConsumer = null
  generationCounter = 0
  lastKnownScope = null
}

function ensureWindowListeners(): void {
  if (typeof window === 'undefined' || windowListenersAttached) return
  // The tab takes the focus again: a background revalidation.
  window.addEventListener('focus', () => revalidateMounted(true))
  // The server narrowed the scope or closed the connection with 4002, and the
  // connection came back or polling took over: invalidation signals.
  window.addEventListener(SCOPE_CHANGED_EVENT, () => revalidateMounted(false))
  window.addEventListener(SCOPE_RECONNECTED_EVENT, () => revalidateMounted(false))
  // The connection was lost: nothing cached may be shown while it is down.
  window.addEventListener(SCOPE_DISCONNECTED_EVENT, () => dropMyScope())
  windowListenersAttached = true
}

export function useMyScope(identity?: UseMyScopeIdentity): UseMyScopeResult {
  const rawPathname = usePathname()
  const pathname = rawPathname ?? '/'
  const company = useCompanyOptional()

  const identityKey = resolveIdentityKey(
    identity?.userId ?? company?.userId,
    identity?.tenantId ?? company?.tenantId,
    identity?.tenantSlug ?? company?.tenantSlug,
    pathname,
  )

  // The answer is read from the shared cache while rendering, so a stale
  // 'company' can never be painted; this counter only schedules the re-render.
  const [, forceRender] = useReducer((renders: number) => renders + 1, 0)

  useEffect(() => {
    ensureWindowListeners()
    const consumer: Consumer = { identityKey, path: pathname, notify: forceRender }
    consumers.add(consumer)
    latestConsumer = consumer
    return () => {
      consumers.delete(consumer)
      if (latestConsumer === consumer) {
        latestConsumer = null
        for (const remaining of consumers) latestConsumer = remaining
      }
    }
  }, [identityKey, pathname])

  useEffect(() => {
    if (isFresh(entries.get(identityKey), pathname)) return
    void readScope(identityKey, pathname)
  }, [identityKey, pathname])

  return snapshotFor(identityKey, pathname)
}
