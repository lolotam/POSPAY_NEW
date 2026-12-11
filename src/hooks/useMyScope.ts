'use client'

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'

/**
 * The branch scope of the caller, as the client learns it (station 1.9c, part
 * C, R-C1, R-C3).
 *
 * The server owns the rule: `GET /api/my/scope` answers the mode and the
 * branch ids of the caller and nothing else. This hook reads it once per
 * session, shares the answer with every component that asks for it, and reads
 * it again when the person navigates or comes back to the tab, so a grant that
 * changed while the page was open is picked up. The 403 of the API stays the
 * guard: hiding a screen is UX only.
 */

export type MyScope = { mode: 'company' } | { mode: 'scoped'; branchIds: string[] }

type Listener = (scope: MyScope | null) => void

/** The answer of the last read, shared by every hook instance. */
let cached: MyScope | null = null
/** The path the cache was read at, so a navigation reads it again. */
let cachedAt: string | null = null
let inflight: Promise<MyScope | null> | null = null
const listeners = new Set<Listener>()

function notify(): void {
  for (const listener of listeners) listener(cached)
}

async function readScope(path: string): Promise<MyScope | null> {
  if (inflight) return inflight

  inflight = (async () => {
    try {
      const response = await fetch('/api/my/scope', { cache: 'no-store' })
      if (!response.ok) return null
      const body = (await response.json()) as { mode?: unknown; branchIds?: unknown }
      if (body.mode === 'company') return { mode: 'company' } as MyScope
      if (body.mode === 'scoped' && Array.isArray(body.branchIds)) {
        return { mode: 'scoped', branchIds: body.branchIds.map(String) } as MyScope
      }
      return null
    } catch {
      return null
    } finally {
      inflight = null
    }
  })()

  const scope = await inflight
  cached = scope
  cachedAt = path
  notify()
  return scope
}

/** Reads the scope again, whatever the cache holds. */
export function refreshMyScope(path = cachedAt ?? '/'): Promise<MyScope | null> {
  return readScope(path)
}

/** Test-only: forget the shared answer. */
export function __resetMyScopeCacheForTests(): void {
  cached = null
  cachedAt = null
  inflight = null
  listeners.clear()
}

export interface UseMyScopeResult {
  /** The scope of the caller, or null while it is unknown. */
  scope: MyScope | null
  /** True while the first answer is still on its way. */
  loading: boolean
}

export function useMyScope(): UseMyScopeResult {
  const pathname = usePathname()
  const [scope, setScope] = useState<MyScope | null>(cached)
  const [resolved, setResolved] = useState(cached !== null)

  useEffect(() => {
    const listener: Listener = (next) => {
      setScope(next)
      setResolved(true)
    }
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }, [])

  useEffect(() => {
    if (cached !== null && cachedAt === pathname) return

    let cancelled = false
    void readScope(pathname).then((next) => {
      if (cancelled) return
      setScope(next)
      setResolved(true)
    })
    return () => {
      cancelled = true
    }
  }, [pathname])

  useEffect(() => {
    const onFocus = () => {
      void refreshMyScope(pathname)
    }
    window.addEventListener('focus', onFocus)
    return () => {
      window.removeEventListener('focus', onFocus)
    }
  }, [pathname])

  return { scope: cached ?? scope, loading: !resolved && cached === null }
}
