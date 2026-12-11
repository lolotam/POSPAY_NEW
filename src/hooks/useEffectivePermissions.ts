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
 */
export function useEffectivePermissions() {
  const { data: session } = useSession()
  const [permissions, setPermissions] = useState<Record<string, boolean> | null>(null)
  const [loading, setLoading] = useState(true)
  const tenantId = session?.user?.tenantId
  const userId = session?.user?.id
  /** The person and the company the permissions were read for. */
  const loadedForRef = useRef<string | null>(null)

  const fetchPermissions = useCallback(async (context?: RealtimeRefreshContext) => {
    if (!tenantId) return
    const result = await sharedRead<{ permissions?: Record<string, boolean> }>(
      { userId, tenantId },
      '/api/role-permissions/effective',
      { fresh: context?.fresh, since: context?.since },
    )
    if (result.ok && result.data?.permissions) {
      setPermissions(result.data.permissions)
    }
    setLoading(false)
  }, [tenantId, userId])

  // Initial read: once for the company of the session, and again when the
  // company changes.
  useEffect(() => {
    if (!tenantId) return
    const loadedFor = `${userId ?? ''}::${tenantId}`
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
