'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { useMyScope } from '@/hooks/useMyScope'
import { sharedRead } from '@/lib/client/shared-read'

export interface ModuleAccessEntry {
  moduleKey: string
  role: string
  isEnabled: boolean
}

/** What the client knows about the module table of the company. */
export type ModuleAccessStatus =
  /** The table was not read: nothing is known about the modules. */
  | 'unknown'
  /** The table was read: a module with no row is enabled. */
  | 'ready'
  /** The table may not be read: every module is closed. */
  | 'denied'

/** The answer of the last read of the table. */
interface ModuleAccessRead {
  status: ModuleAccessStatus
  entries: ModuleAccessEntry[]
}

/**
 * The module table of the company: the modules a role may open.
 *
 * The table is a company screen: the server refuses it to a branch-limited
 * person, so the client does not even ask for it (station 1.9c, part C). The
 * scope of the caller decides, and every consumer of the shell shares it,
 * so the table is read once for the shell, the sidebar and the workspace.
 *
 * Three states are told apart:
 *   - 'ready': the table was read. A module with no row is enabled, which
 *     is the default of the server;
 *   - 'denied': the scope forbids the read (a branch-limited person), the
 *     read was refused, or the scope itself could not be read. Every module
 *     is closed (fail closed);
 *   - 'unknown': the table is not read yet. Every module is closed as well,
 *     because nothing is known about the modules yet.
 *
 * The table belongs to one identity: the answer carries the identity it was
 * read for, so the table of another one is never shown.
 */
export function useModuleAccess() {
  const { data: session } = useSession()
  const company = useCompanyOptional()
  const { scope, loading: scopeLoading } = useMyScope({
    userId: session?.user?.id,
    tenantId: session?.user?.tenantId,
    tenantSlug: session?.user?.tenantSlug ?? company?.tenantSlug,
  })

  const userId = session?.user?.id ?? company?.userId ?? null
  const tenantId = session?.user?.tenantId ?? company?.tenantId ?? null
  const scopeMode = scope?.mode ?? null
  /** The person and the company the answer on the screen belongs to. */
  const identity = [userId ?? '', tenantId ?? ''].join('::')

  /** The last answer of the server, with the identity it was read for. */
  const [read, setRead] = useState<{ identity: string } & ModuleAccessRead>({
    identity,
    status: 'unknown',
    entries: [],
  })
  /**
   * The identity whose table is on its way. It is cleared when the read is
   * cancelled, so the next run asks for the table again instead of waiting
   * for an answer that will never be applied.
   */
  const requestedRef = useRef<string | null>(null)

  // The table of another identity is not the table of this one.
  const current: ModuleAccessRead =
    read.identity === identity ? read : { status: 'unknown', entries: [] }

  useEffect(() => {
    if (scopeMode === 'scoped') {
      // The server refuses the table for a branch-limited person: nothing is
      // asked, and every module is closed.
      requestedRef.current = null
      return
    }
    if (scopeMode !== 'company') return

    if (requestedRef.current === identity) return
    requestedRef.current = identity

    let cancelled = false
    void (async () => {
      const result = await sharedRead<ModuleAccessEntry[] | { data?: ModuleAccessEntry[] }>(
        { userId, tenantId },
        '/api/module-access',
      )
      if (cancelled) return
      if (!result.ok) {
        // A refusal is a closed table, not an empty one.
        setRead({ identity, status: 'denied', entries: [] })
        return
      }
      const body = result.data
      const rows = Array.isArray(body) ? body : body?.data ?? []
      setRead({ identity, status: 'ready', entries: rows })
    })()

    return () => {
      cancelled = true
      // The read of this run is not the current one any more: the next run
      // asks for the table again.
      requestedRef.current = null
    }
  }, [scopeMode, userId, tenantId, identity])

  // The scope decides the state of the table: a branch-limited person is
  // refused, and a scope that could not be read closes every module as well.
  // While the scope is read again, the table of the old scope may not be
  // shown: nothing is known about the modules yet.
  const status: ModuleAccessStatus =
    scopeMode === 'scoped'
      ? 'denied'
      : scope === null
        ? scopeLoading
          ? 'unknown'
          : 'denied'
        : current.status

  const entries = current.entries

  const isModuleEnabled = useCallback(
    (moduleKey: string, role?: string): boolean => {
      // The table was not read: nothing is enabled.
      if (status !== 'ready') return false
      if (!role) return true
      const entry = entries.find((e) => e.moduleKey === moduleKey && e.role === role)
      // No row means default enabled
      if (!entry) return true
      return entry.isEnabled
    },
    [entries, status]
  )

  return {
    isModuleEnabled,
    /** True when the table was read. */
    loaded: status === 'ready',
    /** True when the table may not be read. */
    loadError: status === 'denied',
    status,
  }
}
