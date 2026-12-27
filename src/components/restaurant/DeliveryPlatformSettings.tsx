'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from '@/components/ui/toast'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Switch, SwitchThumb } from '@ui-sdk/react/switch'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import { ChevronDown } from 'lucide-react'
import { useDeliveryPlatformAccess } from '@/hooks/usePermission'
import { useRealtimeData, useUnsavedChangesWarning, type RealtimeRefreshContext } from '@/hooks'
import {
  DeliveryPlatformBranchTable,
  type DeliveryPlatformBranchRow,
} from './DeliveryPlatformBranchTable'

// ==================== DELIVERY PLATFORM SETTINGS (STATION 5.8, 023 T022) ====================
//
// The owner surface of the platform catalogue: create a platform, rename it,
// deactivate it, add a branch to it, and change the terms of the branches it
// already has. Every read and every control stands on
// `useDeliveryPlatformAccess().configure`: the surface reads nothing, renders
// nothing, and keeps no commercial value in memory or on screen without it.
// A lost revision race keeps the owner's rows on screen, locks them, and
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
  branches: DeliveryPlatformBranchRow[]
}

interface Catalogue {
  branches: Array<{ id: string; name: string }>
  platforms: PlatformState[]
}

/** One platform as the server accepted it — the baseline every edit compares against. */
interface PlatformSnapshot {
  name: string
  active: boolean
  revision: number
  branches: PlatformBranchRow[]
}

/** A branch the owner is adding to a platform that has no row for it yet. */
interface PendingBranchAdd {
  branchId: string
  commissionPercent: string
}

type PlatformStatus = { kind: 'rate' } | { kind: 'conflict' } | { kind: 'saveFailed' } | { kind: 'duplicate' } | null

function snapshotOf(platform: PlatformState): PlatformSnapshot {
  return {
    name: platform.name,
    active: platform.active,
    revision: platform.revision,
    branches: platform.branches.map((branch) => ({
      branchId: branch.branchId,
      enabled: branch.enabled,
      commissionPercent: branch.commissionPercent,
      revision: branch.revision,
    })),
  }
}

function withBranchNames(
  platform: PlatformState,
  names: Map<string, string>,
): PlatformState {
  return {
    ...platform,
    branches: platform.branches.map((row) => ({
      ...row,
      branchName: names.get(row.branchId) ?? row.branchId,
    })),
  }
}

export function DeliveryPlatformSettings() {
  const t = useTranslations('settings')
  const access = useDeliveryPlatformAccess()
  const [branches, setBranches] = useState<Array<{ id: string; name: string }>>([])
  const [platforms, setPlatforms] = useState<PlatformState[]>([])
  /** The platform state the server last accepted, per platform id. */
  const savedRef = useRef<Map<string, PlatformSnapshot>>(new Map())
  const [newName, setNewName] = useState('')
  const [creating, setCreating] = useState(false)
  const [loading, setLoading] = useState(false)
  const [readFailed, setReadFailed] = useState(false)
  const [savingId, setSavingId] = useState<string | null>(null)
  const [conflictedIds, setConflictedIds] = useState<Set<string>>(new Set())
  const [status, setStatus] = useState<PlatformStatus>(null)
  // Only explicit reloads and access loss invalidate pending writes.
  const pollRef = useRef(0)
  const refreshingRef = useRef(false)
  const loadGenRef = useRef(0)
  /** True while the surface carries unsaved edits or a locked 409 conflict. */
  const surfaceDirtyRef = useRef(false)
  /** A pending add row per platform: a branch the platform has no row for yet. */
  const [pendingAdds, setPendingAdds] = useState<Record<string, PendingBranchAdd | null>>({})
  const configureRef = useRef(false)
  configureRef.current = access.configure

  const applyCatalogue = useCallback((data: Catalogue) => {
    const names = new Map(data.branches.map((branch) => [branch.id, branch.name]))
    savedRef.current = new Map()
    setBranches(data.branches)
    setPlatforms(data.platforms.map((platform) => {
      const snapshot = snapshotOf(platform)
      savedRef.current.set(platform.id, snapshot)
      return {
        ...platform,
        branches: snapshot.branches.map((row) => ({
          ...row,
          branchName: names.get(row.branchId) ?? row.branchId,
        })),
      }
    }))
    setPendingAdds({})
    setConflictedIds(new Set())
    // An accepted catalogue is the newest truth: the obsolete 409 alert and
    // its row lock are cleared with it (R5 finding 2).
    setStatus(null)
  }, [])

  const clearCatalogue = useCallback(() => {
    loadGenRef.current += 1
    savedRef.current = new Map()
    setPlatforms([])
    setBranches([])
    setPendingAdds({})
    setConflictedIds(new Set())
    setStatus(null)
    setCreating(false)
    setSavingId(null)
    setNewName('')
    setReadFailed(false)
    refreshingRef.current = false
    setLoading(false)
  }, [])

  // Check the request generation first so an older denial cannot clear a newer session.
  const clearIfDenied = useCallback((response: Response) => {
    if (response.status !== 401 && response.status !== 403) return false
    clearCatalogue()
    setReadFailed(true)
    return true
  }, [clearCatalogue])

  const reload = useCallback(async (context?: RealtimeRefreshContext) => {
    if (!configureRef.current) return
    const polling = context?.source === 'poll'
    if (polling && refreshingRef.current) return
    if (!polling) {
      clearCatalogue()
      refreshingRef.current = true
      setLoading(true)
    }
    const generation = loadGenRef.current
    const poll = ++pollRef.current
    const startedDirty = surfaceDirtyRef.current
    const current = () => configureRef.current && generation === loadGenRef.current
    // A poll may discover revoked access, but must never replace a draft,
    // a conflict or the result of a write that started after the poll.
    const canApply = () => current() && (!polling || (poll === pollRef.current && !startedDirty && !surfaceDirtyRef.current))
    try {
      const response = await fetch('/api/restaurant/delivery-platforms', { cache: 'no-store' })
      if (!current() || (polling && poll !== pollRef.current)) return
      if (clearIfDenied(response)) return
      if (!canApply()) return
      if (!response.ok) {
        setReadFailed(true)
        return
      }
      const data = await response.json() as Catalogue
      if (!canApply()) return
      setReadFailed(false)
      applyCatalogue(data)
    } catch {
      if (canApply()) setReadFailed(true)
    } finally {
      if (!polling && generation === loadGenRef.current) {
        refreshingRef.current = false
        setLoading(false)
      }
    }
  }, [applyCatalogue, clearCatalogue, clearIfDenied])

  // Realtime refresh: a change of the company settings asks for the
  // catalogue again (the forced path above, never a guarded no-op).
  const { refresh } = useRealtimeData(reload, {
    entityType: 'settings',
    refreshOnMount: false,
    mountRead: true,
  })

  useEffect(() => {
    if (access.configure) void refresh()
  }, [access.configure, refresh])

  useEffect(() => {
    if (!access.configure) clearCatalogue()
  }, [access.configure, clearCatalogue])

  function isEditLocked(platformId: string): boolean {
    return savingId === platformId || conflictedIds.has(platformId)
  }

  function editPlatform(platformId: string, patch: Partial<Pick<PlatformState, 'name' | 'active'>>): void {
    if (isEditLocked(platformId)) return
    setPlatforms((previous) => previous.map((platform) => (
      platform.id !== platformId ? platform : { ...platform, ...patch }
    )))
  }

  function editRow(platformId: string, branchId: string, patch: Partial<DeliveryPlatformBranchRow>): void {
    if (isEditLocked(platformId)) return
    setPlatforms((previous) => previous.map((platform) => (
      platform.id !== platformId ? platform : {
        ...platform,
        branches: platform.branches.map((row) => (
          row.branchId !== branchId ? row : { ...row, ...patch }
        )),
      }
    )))
  }

  function editPendingAdd(platformId: string, patch: Partial<PendingBranchAdd>): void {
    if (isEditLocked(platformId)) return
    setPendingAdds((previous) => ({
      ...previous,
      [platformId]: { branchId: '', commissionPercent: '', ...previous[platformId], ...patch },
    }))
  }

  function addPendingRow(platformId: string): void {
    if (isEditLocked(platformId)) return
    const pending = pendingAdds[platformId]
    if (!pending?.branchId || !pending.commissionPercent) return
    const branchName = branches.find((branch) => branch.id === pending.branchId)?.name ?? pending.branchId
    setPlatforms((previous) => previous.map((platform) => (
      platform.id !== platformId ? platform : {
        ...platform,
        branches: [...platform.branches, {
          branchId: pending.branchId,
          branchName,
          enabled: true,
          commissionPercent: pending.commissionPercent,
          // Revision 0 marks an add intent: the service inserts the row when
          // the branch has none and conflicts when it already has one.
          revision: 0,
        }],
      }
    )))
    setPendingAdds((previous) => ({ ...previous, [platformId]: null }))
    setStatus(null)
  }

  function hasUnsaved(): boolean {
    for (const platform of platforms) {
      const baseline = savedRef.current.get(platform.id)
      if (!baseline) return platform.branches.length > 0
      if (baseline.name !== platform.name || baseline.active !== platform.active
        || baseline.revision !== platform.revision) return true
      const savedByBranch = new Map(baseline.branches.map((row) => [row.branchId, row]))
      for (const row of platform.branches) {
        const savedRow = savedByBranch.get(row.branchId)
        if (!savedRow || savedRow.enabled !== row.enabled
          || savedRow.commissionPercent !== row.commissionPercent) return true
      }
    }
    return Object.values(pendingAdds).some((pending) => pending !== null)
  }

  const dirty = hasUnsaved() || newName.trim().length > 0
  useUnsavedChangesWarning(dirty, t('deliveryPlatforms.unsavedChangesWarning'))
  surfaceDirtyRef.current = dirty || conflictedIds.size > 0 || creating || savingId !== null

  async function createPlatform(): Promise<void> {
    const name = newName.trim()
    if (!name || creating || refreshingRef.current) return
    pollRef.current += 1
    setCreating(true)
    setStatus(null)
    const generation = loadGenRef.current
    try {
      const response = await fetch('/api/restaurant/delivery-platforms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, active: true, branches: [] }),
      })
      // The capability or a newer reload moved while the create was on its
      // way: the answer is dropped whole, before or after the body is read.
      if (!configureRef.current || generation !== loadGenRef.current) return
      if (clearIfDenied(response)) return
      if (response.ok) {
        const created = await response.json() as PlatformState
        if (!configureRef.current || generation !== loadGenRef.current) return
        const names = new Map(branches.map((branch) => [branch.id, branch.name]))
        const snapshot = snapshotOf(created)
        savedRef.current.set(created.id, snapshot)
        setPlatforms((previous) => [...previous, withBranchNames(created, names)])
        setNewName('')
        toast.success(t('deliveryPlatforms.created'))
        return
      }
      const body = await response.json().catch(() => null) as { code?: string } | null
      if (!configureRef.current || generation !== loadGenRef.current) return
      if (body?.code === 'PLATFORM_ALREADY_EXISTS') setStatus({ kind: 'duplicate' })
      else if (body?.code === 'PLATFORM_RATE_INVALID') setStatus({ kind: 'rate' })
      else setStatus({ kind: 'saveFailed' })
    } catch {
      if (configureRef.current && generation === loadGenRef.current) setStatus({ kind: 'saveFailed' })
    } finally {
      if (generation === loadGenRef.current) setCreating(false)
    }
  }

  async function savePlatform(platform: PlatformState): Promise<void> {
    if (savingId || conflictedIds.has(platform.id)) return
    const baseline = savedRef.current.get(platform.id)
    if (!baseline) return
    const savedByBranch = new Map(baseline.branches.map((row) => [row.branchId, row]))
    const branchWrites = platform.branches
      .filter((row) => {
        const savedRow = savedByBranch.get(row.branchId)
        return !savedRow || savedRow.enabled !== row.enabled
          || savedRow.commissionPercent !== row.commissionPercent
      })
      .map((row) => ({
        branchId: row.branchId,
        // Revision 0 is an add intent the service resolves against the table.
        expectedRevision: row.revision,
        enabled: row.enabled,
        commissionPercent: row.commissionPercent,
      }))
    const nameChanged = baseline.name !== platform.name
    const activeChanged = baseline.active !== platform.active
    if (!nameChanged && !activeChanged && branchWrites.length === 0) return
    pollRef.current += 1
    setSavingId(platform.id)
    setStatus(null)
    const generation = loadGenRef.current
    try {
      const response = await fetch(`/api/restaurant/delivery-platforms/${platform.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedRevision: platform.revision,
          ...(nameChanged && { name: platform.name }),
          ...(activeChanged && { active: platform.active }),
          ...(branchWrites.length > 0 && { branches: branchWrites }),
        }),
      })
      // The capability or a newer reload moved while the save was on its
      // way: the answer — success, 409, error — is dropped whole, before or
      // after the body is read.
      if (!configureRef.current || generation !== loadGenRef.current) return
      if (clearIfDenied(response)) return
      if (response.ok) {
        const accepted = await response.json() as PlatformState
        if (!configureRef.current || generation !== loadGenRef.current) return
        const names = new Map(branches.map((branch) => [branch.id, branch.name]))
        const snapshot = snapshotOf(accepted)
        savedRef.current.set(accepted.id, snapshot)
        setPlatforms((previous) => previous.map((item) => (
          item.id !== accepted.id ? item : withBranchNames(accepted, names)
        )))
        // addPendingRow clears submitted entries. The remaining draft was never sent.
        toast.success(t('deliveryPlatforms.saved'))
        return
      }
      const body = await response.json().catch(() => null) as { code?: string } | null
      if (!configureRef.current || generation !== loadGenRef.current) return
      if (response.status === 409 && body?.code === 'CONFLICT') {
        setConflictedIds((previous) => new Set(previous).add(platform.id))
        setStatus({ kind: 'conflict' })
        return
      }
      if (body?.code === 'PLATFORM_ALREADY_EXISTS') {
        setStatus({ kind: 'duplicate' })
        return
      }
      if (body?.code === 'PLATFORM_RATE_INVALID') {
        setStatus({ kind: 'rate' })
        return
      }
      setStatus({ kind: 'saveFailed' })
    } catch {
      if (configureRef.current && generation === loadGenRef.current) setStatus({ kind: 'saveFailed' })
    } finally {
      if (generation === loadGenRef.current) setSavingId(null)
    }
  }

  // The capability gates the whole surface: no read, no rows and no rate
  // text ever render without it (T017).
  if (!access.configure) {
    return <p className="text-sm text-pp-fg-muted">{t('deliveryPlatforms.accessDenied')}</p>
  }

  return (
    <div className="space-y-4" data-testid="delivery-platform-settings">
      <div className="flex items-end gap-2">
        <div className="flex-1">
          <Input
            type="text"
            aria-label={t('deliveryPlatforms.namePlaceholder')}
            placeholder={t('deliveryPlatforms.namePlaceholder')}
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            className="w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg"
          />
        </div>
        <Button
          type="button"
          onClick={() => void createPlatform()}
          disabled={loading || creating || newName.trim().length === 0}
          className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm font-medium rounded border border-pp-border disabled:opacity-50"
        >
          {t('deliveryPlatforms.create')}
        </Button>
      </div>
      {loading && platforms.length === 0 && (
        <div role="status" className="text-sm text-pp-fg-muted">
          {t('deliveryPlatforms.loading')}
        </div>
      )}
      {readFailed && (
        <div className="space-y-2">
          <div role="alert" className="text-sm text-pp-danger">
            {t('deliveryPlatforms.loadFailed')}
          </div>
          <Button
            type="button"
            onClick={() => void reload()}
            className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm font-medium rounded border border-pp-border"
          >
            {t('deliveryPlatforms.retry')}
          </Button>
        </div>
      )}
      {status && (
        <div role="alert" className="text-sm text-pp-danger">
          {status.kind === 'rate' && t('deliveryPlatforms.rateInvalid')}
          {status.kind === 'conflict' && t('deliveryPlatforms.conflict')}
          {status.kind === 'duplicate' && t('deliveryPlatforms.duplicate')}
          {status.kind === 'saveFailed' && t('deliveryPlatforms.saveFailed')}
        </div>
      )}
      {platforms.map((platform) => {
        const conflicted = conflictedIds.has(platform.id)
        const locked = isEditLocked(platform.id)
        // AC-002: a branch is excluded only from the platforms it is already
        // configured on — including this platform's own disabled rows — so
        // branch A can carry Talabat AND Deliveroo at the same time.
        const unlinked = branches.filter((branch) => !platform.branches.some((row) => row.branchId === branch.id))
        const pending = pendingAdds[platform.id] ?? null
        return (
          <div key={platform.id} className="rounded border border-pp-border p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <Input
                type="text"
                aria-label={t('deliveryPlatforms.namePlaceholder')}
                value={platform.name}
                disabled={locked}
                onChange={(event) => {
                  setStatus(null)
                  editPlatform(platform.id, { name: event.target.value })
                }}
                className="flex-1 min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg font-semibold"
              />
              <label className="flex items-center gap-2 cursor-pointer">
                <span className="text-xs text-pp-fg-soft">{t('deliveryPlatforms.active')}</span>
                <Switch
                  aria-label={`${platform.name} ${t('deliveryPlatforms.active')}`}
                  checked={platform.active}
                  disabled={locked}
                  onCheckedChange={(checked) => {
                    setStatus(null)
                    editPlatform(platform.id, { active: checked === true })
                  }}
                >
                  <SwitchThumb />
                </Switch>
              </label>
              <div className="flex items-center gap-2">
                {conflicted && (
                  <Button
                    type="button"
                    onClick={() => void reload()}
                    className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm font-medium rounded border border-pp-border"
                  >
                    {t('deliveryPlatforms.reload')}
                  </Button>
                )}
                <Button
                  type="button"
                  onClick={() => void savePlatform(platform)}
                  disabled={savingId !== null || conflicted}
                  className="min-h-[44px] xl:min-h-0 flex items-center px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {t('deliveryPlatforms.save', { name: platform.name })}
                </Button>
              </div>
            </div>
            <DeliveryPlatformBranchTable
              platformName={platform.name}
              rows={platform.branches}
              locked={locked}
              onToggle={(branchId, enabled) => {
                setStatus(null)
                editRow(platform.id, branchId, { enabled })
              }}
              onRateChange={(branchId, raw) => {
                setStatus(null)
                editRow(platform.id, branchId, { commissionPercent: raw })
              }}
            />
            {unlinked.length > 0 && (
              <div className="flex items-end gap-2">
                {/* The branch chooser is the mandatory SDK Select (T003) — the
                    accessible name of the trigger is the sr-only SelectLabel,
                    the options are the stable branch ids, and choosing one
                    fills the pending add row; adding it resets the chooser. */}
                <Select
                  items={unlinked.map((branch) => ({ value: branch.id, label: branch.name }))}
                  value={pending?.branchId ?? null}
                  disabled={locked}
                  onValueChange={(next) => {
                    if (typeof next === 'string') editPendingAdd(platform.id, { branchId: next })
                  }}
                >
                  <SelectLabel className="sr-only">{t('deliveryPlatforms.chooseBranch')}</SelectLabel>
                  <SelectTrigger className="flex-1 inline-flex items-center justify-between gap-2 rounded border border-pp-border px-3 py-2 text-sm bg-pp-surface text-pp-fg min-h-[44px] xl:min-h-0">
                    <SelectValue placeholder={t('deliveryPlatforms.chooseBranch')} />
                    <ChevronDown size={16} className="shrink-0 opacity-60" aria-hidden="true" />
                  </SelectTrigger>
                  <SelectContent className="z-50 max-h-64 overflow-auto rounded border border-pp-border bg-pp-surface shadow-lg">
                    {unlinked.map((branch) => (
                      <SelectItem
                        key={branch.id}
                        value={branch.id}
                        className="flex items-center px-3 py-1.5 text-sm data-highlighted:bg-pp-surface-2 min-h-[44px] xl:min-h-0"
                      >
                        {branch.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  aria-label={t('deliveryPlatforms.commissionPercentField')}
                  placeholder={t('deliveryPlatforms.commissionPercentField')}
                  value={pending?.commissionPercent ?? ''}
                  disabled={locked}
                  onChange={(event) => editPendingAdd(platform.id, { commissionPercent: event.target.value })}
                  className="w-28 min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg"
                />
                <Button
                  type="button"
                  onClick={() => addPendingRow(platform.id)}
                  disabled={locked || !pending?.branchId || !pending?.commissionPercent}
                  className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm font-medium rounded border border-pp-border disabled:opacity-50"
                >
                  {t('deliveryPlatforms.addBranch')}
                </Button>
              </div>
            )}
            {conflicted && (
              <p className="text-xs text-pp-fg-muted">{t('deliveryPlatforms.conflictHint')}</p>
            )}
          </div>
        )
      })}
    </div>
  )
}
