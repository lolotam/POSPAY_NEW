'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from '@/components/ui/toast'
import { useDeliveryPlatformAccess } from '@/hooks/usePermission'
import { useRealtimeData, useUnsavedChangesWarning } from '@/hooks'
import {
  DeliveryPlatformBranchTable,
  type DeliveryPlatformBranchRow,
} from './DeliveryPlatformBranchTable'

// ==================== DELIVERY PLATFORM SETTINGS (STATION 5.8, 023 T022) ====================
//
// The owner surface of the platform catalogue. Every read and every control
// stands on `useDeliveryPlatformAccess().configure`: the surface reads
// nothing, renders nothing and keeps no commercial value on screen without
// it. A lost revision race keeps the owner's rows on screen, locks them, and
// waits for an explicit reload; a refused rate keeps the raw text exactly as
// it was typed (AC-004).

interface PlatformBranchRow {
  branchId: string
  enabled: boolean
  commissionPercent: string
  revision: number
}

interface PlatformState {
  id: string
  name: string
  active: boolean
  revision: number
  branches: PlatformBranchRow[]
}

interface Catalogue {
  branches: Array<{ id: string; name: string }>
  platforms: PlatformState[]
}

type PlatformStatus = { kind: 'rate' } | { kind: 'conflict' } | { kind: 'saveFailed' } | null

/** The rows as the server accepted them: the baseline every edit compares against. */
function rowsOf(platform: PlatformState): PlatformBranchRow[] {
  return platform.branches.map((branch) => ({ ...branch }))
}

export function DeliveryPlatformSettings() {
  const t = useTranslations('settings')
  const access = useDeliveryPlatformAccess()
  const [branches, setBranches] = useState<Array<{ id: string; name: string }>>([])
  const [platforms, setPlatforms] = useState<PlatformState[]>([])
  /** The rows the server last accepted, per platform. */
  const savedRef = useRef<Map<string, PlatformBranchRow[]>>(new Map())
  const [loading, setLoading] = useState(false)
  const [readFailed, setReadFailed] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [savingId, setSavingId] = useState<string | null>(null)
  const [conflictedIds, setConflictedIds] = useState<Set<string>>(new Set())
  const [status, setStatus] = useState<PlatformStatus>(null)
  const loadedRef = useRef(false)
  const configureRef = useRef(false)
  configureRef.current = access.configure

  const load = useCallback(async () => {
    // No authority, no read: the catalogue and its rates never leave the
    // server without the owner capability (AC-082). The guard flips before
    // the await, so a mount read and the capability effect never double-fetch.
    if (!configureRef.current || loadedRef.current) return
    loadedRef.current = true
    setLoading(true)
    setReadFailed(false)
    setStatus(null)
    try {
      const response = await fetch('/api/restaurant/delivery-platforms', { cache: 'no-store' })
      if (!response.ok) {
        loadedRef.current = false
        setReadFailed(true)
        return
      }
      const data = await response.json() as Catalogue
      const branchNames = new Map(data.branches.map((branch) => [branch.id, branch.name]))
      savedRef.current = new Map()
      setBranches(data.branches)
      setPlatforms(data.platforms.map((platform) => {
        const rows = rowsOf(platform)
        savedRef.current.set(platform.id, rows.map((row) => ({ ...row })))
        return {
          ...platform,
          branches: rows.map((row) => ({
            ...row,
            branchName: branchNames.get(row.branchId) ?? row.branchId,
          })),
        }
      }))
      setConflictedIds(new Set())
      setLoaded(true)
    } catch {
      loadedRef.current = false
      setReadFailed(true)
    } finally {
      setLoading(false)
    }
  }, [])

  // The mount read runs through the realtime hook; a re-render that arrives
  // with the capability calls the same stable read again.
  const { refresh } = useRealtimeData(load as () => Promise<void>, {
    entityType: 'settings',
    refreshOnMount: false,
    mountRead: true,
  })
  void refresh

  const reload = useCallback(async () => {
    loadedRef.current = false
    setLoaded(false)
    await load()
  }, [load])

  useEffect(() => {
    if (!access.configure) return
    void load()
  }, [access.configure, load])

  // The capability is gone: the surface stops, drops its loaded state, and a
  // later capability reads the catalogue again from the server.
  useEffect(() => {
    if (access.configure) return
    loadedRef.current = false
    setLoaded(false)
    setConflictedIds(new Set())
  }, [access.configure])

  function branchNameOf(branchId: string): string {
    return branches.find((branch) => branch.id === branchId)?.name ?? branchId
  }

  function editRow(platformId: string, branchId: string, patch: Partial<PlatformBranchRow>): void {
    setPlatforms((previous) => previous.map((platform) => (
      platform.id !== platformId ? platform : {
        ...platform,
        branches: platform.branches.map((row) => (
          row.branchId !== branchId ? row : { ...row, ...patch }
        )),
      }
    )))
  }

  function hasUnsaved(): boolean {
    for (const platform of platforms) {
      const saved = savedRef.current.get(platform.id) ?? []
      const savedByBranch = new Map(saved.map((row) => [row.branchId, row]))
      for (const row of platform.branches) {
        const baseline = savedByBranch.get(row.branchId)
        if (!baseline || baseline.enabled !== row.enabled || baseline.commissionPercent !== row.commissionPercent) {
          return true
        }
      }
    }
    return false
  }

  useUnsavedChangesWarning(hasUnsaved, t('deliveryPlatforms.unsavedChangesWarning'))

  async function savePlatform(platform: PlatformState): Promise<void> {
    if (savingId || conflictedIds.has(platform.id)) return
    const saved = savedRef.current.get(platform.id) ?? []
    const savedByBranch = new Map(saved.map((row) => [row.branchId, row]))
    const changed = platform.branches.filter((row) => {
      const baseline = savedByBranch.get(row.branchId)
      return !baseline || baseline.enabled !== row.enabled || baseline.commissionPercent !== row.commissionPercent
    })
    if (changed.length === 0) return
    setSavingId(platform.id)
    setStatus(null)
    try {
      const response = await fetch(`/api/restaurant/delivery-platforms/${platform.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedRevision: platform.revision,
          branches: changed.map((row) => ({
            branchId: row.branchId,
            expectedRevision: row.revision,
            enabled: row.enabled,
            commissionPercent: row.commissionPercent,
          })),
        }),
      })
      if (response.ok) {
        const accepted = await response.json() as PlatformState
        const branchNames = new Map(branches.map((branch) => [branch.id, branch.name]))
        const acceptedRows = rowsOf(accepted)
        savedRef.current.set(accepted.id, acceptedRows.map((row) => ({ ...row })))
        setPlatforms((previous) => previous.map((item) => (
          item.id !== accepted.id ? item : {
            ...accepted,
            branches: acceptedRows.map((row) => ({
              ...row,
              branchName: branchNames.get(row.branchId) ?? row.branchId,
            })),
          }
        )))
        toast.success(t('deliveryPlatforms.saved'))
        return
      }
      const body = await response.json().catch(() => null) as { code?: string } | null
      if (response.status === 409 && body?.code === 'CONFLICT') {
        setConflictedIds((previous) => new Set(previous).add(platform.id))
        setStatus({ kind: 'conflict' })
        return
      }
      if (body?.code === 'PLATFORM_RATE_INVALID') {
        setStatus({ kind: 'rate' })
        return
      }
      setStatus({ kind: 'saveFailed' })
    } catch {
      setStatus({ kind: 'saveFailed' })
    } finally {
      setSavingId(null)
    }
  }

  // The capability gates the whole surface: no read, no rows and no rate
  // text ever render without it (T017).
  if (!access.configure) {
    return <p className="text-sm text-pp-fg-muted">{t('deliveryPlatforms.accessDenied')}</p>
  }

  const conflicted = (platform: PlatformState): boolean => conflictedIds.has(platform.id)
  const anyConflicted = conflictedIds.size > 0

  return (
    <div className="space-y-4" data-testid="delivery-platform-settings">
      {loading && platforms.length === 0 && !readFailed && (
        <div role="status" className="text-sm text-pp-fg-muted">
          {t('deliveryPlatforms.loading')}
        </div>
      )}
      {readFailed && platforms.length === 0 && (
        <div className="space-y-2">
          <div role="alert" className="text-sm text-pp-danger">
            {t('deliveryPlatforms.loadFailed')}
          </div>
          <button
            type="button"
            onClick={() => { loadedRef.current = false; setLoaded(false); void load() }}
            className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm font-medium rounded border border-pp-border"
          >
            {t('deliveryPlatforms.retry')}
          </button>
        </div>
      )}
      {status && (
        <div role="alert" className="text-sm text-pp-danger">
          {status.kind === 'rate' && t('deliveryPlatforms.rateInvalid')}
          {status.kind === 'conflict' && t('deliveryPlatforms.conflict')}
          {status.kind === 'saveFailed' && t('deliveryPlatforms.saveFailed')}
        </div>
      )}
      {platforms.map((platform) => (
        <div key={platform.id} className="rounded border border-pp-border p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-semibold text-pp-fg">
              {platform.name}
              {!platform.active && <span className="ms-2 text-xs text-pp-fg-muted">({t('deliveryPlatforms.inactive')})</span>}
            </h4>
            <div className="flex items-center gap-2">
              {conflicted(platform) && (
                <button
                  type="button"
                  onClick={() => { loadedRef.current = false; setLoaded(false); void reload() }}
                  className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm font-medium rounded border border-pp-border"
                >
                  {t('deliveryPlatforms.reload')}
                </button>
              )}
              <button
                type="button"
                onClick={() => void savePlatform(platform)}
                disabled={savingId === platform.id || conflicted(platform)}
                className="min-h-[44px] xl:min-h-0 flex items-center px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {t('deliveryPlatforms.save', { name: platform.name })}
              </button>
            </div>
          </div>
          <DeliveryPlatformBranchTable
            platformName={platform.name}
            rows={platform.branches}
            locked={conflicted(platform)}
            onToggle={(branchId, enabled) => {
              setStatus(null)
              editRow(platform.id, branchId, { enabled })
            }}
            onRateChange={(branchId, raw) => {
              setStatus(null)
              editRow(platform.id, branchId, { commissionPercent: raw })
            }}
          />
          {anyConflicted && conflicted(platform) && (
            <p className="text-xs text-pp-fg-muted">{t('deliveryPlatforms.conflictHint')}</p>
          )}
        </div>
      ))}
    </div>
  )
}
