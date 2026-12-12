'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useSession } from 'next-auth/react'
import { useRealtimeData, type RealtimeRefreshContext } from './useRealtimeData'
import { sharedRead } from '@/lib/client/shared-read'
import type { Permission } from '@/lib/auth/roles'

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

  /** The person and the company the answer on the screen belongs to. */
  const identity = [userId ?? '', tenantId ?? ''].join('::')

  /** The last answer of the server, with the identity it was read for. */
  const [read, setRead] = useState<{
    identity: string
    permissions: Record<string, boolean> | null
    loading: boolean
  }>({ identity, permissions: null, loading: true })

  // The grants of another identity are not the grants of this one.
  const isCurrent = read.identity === identity
  const permissions = isCurrent ? read.permissions : null
  const loading = isCurrent ? read.loading : true

  const fetchPermissions = useCallback(async (context?: RealtimeRefreshContext) => {
    if (!tenantId) {
      setRead({ identity, permissions: null, loading: false })
      return
    }
    // A read that carries a change knows about it: no answer of a read that
    // started before the change may be applied after it.
    if (context?.fresh) {
      const since = context.since ?? Date.now()
      changeSinceRef.current = Math.max(changeSinceRef.current, since)
    }
    const result = await sharedRead<{ permissions?: Record<string, boolean> }>(
      { userId, tenantId },
      '/api/role-permissions/effective',
      { fresh: context?.fresh, since: context?.since },
    )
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
      setRead({ identity, permissions: result.data.permissions, loading: false })
    } else {
      // The read failed: the last known good map stays, so a permission that
      // was taken away does not come back through the defaults of the role.
      setRead((previous) =>
        previous.identity === identity
          ? { ...previous, loading: false }
          : { identity, permissions: null, loading: false },
      )
    }
  }, [tenantId, userId, identity])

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

  return { permissions, loading, hasPermission, refresh: fetchPermissions }
}
