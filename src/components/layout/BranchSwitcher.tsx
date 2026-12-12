'use client'

import { useEffect, useMemo, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Building2, Check, ChevronDown } from 'lucide-react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { ALL_BRANCHES_VALUE, useSelectedBranch } from '@/hooks/useSelectedBranch'
import { useEffectivePermissions } from '@/hooks/useEffectivePermissions'
import { useMyScope } from '@/hooks/useMyScope'
import { sharedRead } from '@/lib/client/shared-read'
import { cn } from '@/lib/utils'

interface BranchOption {
  id: string
  name: string
  nameAr: string | null
  code: string
  isDefault: boolean
}

/**
 * The scope of the person as a key, to tell two scopes apart.
 *
 * The branches of a scoped person are not the branches of the company, so
 * the options of the list belong to the scope they were read for.
 */
function scopeKeyOf(scope: { mode: string; branchIds?: unknown } | null | undefined): string {
  if (!scope) return ''
  if (scope.mode === 'company') return 'company'
  const branchIds = Array.isArray(scope.branchIds) ? scope.branchIds.map(String) : []
  return ['scoped', ...branchIds].join(':')
}

/** The name of a branch in the language of the interface. */
function branchLabel(locale: string, branch: BranchOption): string {
  if (locale === 'ar' && branch.nameAr && branch.nameAr.trim().length > 0) {
    return branch.nameAr
  }
  return branch.name
}

/**
 * The branch switcher of the header (station 1.8, K1).
 *
 * The switcher is shown when the company has more than one active branch, and
 * it is never shown on the register screen. The choice is the one of the user
 * and is remembered per company, so the report pages read the branch the
 * user picked in the header.
 *
 * On a phone the trigger is the icon of the branch and the list; the name of
 * the branch is in the list of the options, so the bar of the header never
 * grows wider than the screen.
 *
 * The list of the branches is read only for the people who may read it: the
 * server asks for the reports permission or the register permission, and the
 * effective permissions of the person say which one they hold. The read
 * waits for them, because the role of the session alone does not tell: a
 * custom role may hold a permission the role does not, and a revoked one
 * takes it away.
 *
 * The server also filters the branches by the scope of the person. The scope
 * is part of the read: the options carry the scope they were read for, so a
 * branch the person may not use any more never stays on the screen, and the
 * list is read again under the new scope.
 */
export function BranchSwitcher({ className }: { className?: string }) {
  const company = useCompanyOptional()
  const locale = useLocale()
  const t = useTranslations('nav')
  const tenantId = company?.tenantId
  const userId = company?.userId
  const { value, setBranchId } = useSelectedBranch(tenantId)
  const { permissions, stale } = useEffectivePermissions()
  const { scope } = useMyScope({
    userId,
    tenantId,
    tenantSlug: company?.tenantSlug,
  })

  /**
   * The scope of the person is known: the server filters the branches by it,
   * so nothing is read and nothing is shown while it is not.
   */
  const scopeKnown = scope !== null

  // The effective permissions carry the grants and the revocations of the
  // company: the switcher is read by the people who read the reports or who
  // work on the register.
  //
  // A stale map (the refresh that follows a change of the settings failed)
  // may not open this read: the map may not carry the change, so the gate
  // fails closed until the map is read again.
  const permissionsLoaded = permissions !== null && !stale
  const canReadBranches =
    permissions && !stale
      ? permissions.managePOS === true || permissions.viewReports === true
      : false

  /**
   * The context the options on the screen belong to: the scope of the
   * person and the grants of the company. When it changes, the options of
   * the old context are not the options of this one.
   */
  const contextKey = [
    scopeKeyOf(scope),
    permissionsLoaded ? (canReadBranches ? 'allow' : 'deny') : 'unknown',
  ].join('|')

  /** The last read of the options, with the context it was made for. */
  const [read, setRead] = useState<{
    contextKey: string
    branches: BranchOption[]
    loaded: boolean
  }>({ contextKey, branches: [], loaded: false })

  // The options of another context are not the options of this one.
  const current =
    read.contextKey === contextKey ? read : { contextKey, branches: [] as BranchOption[], loaded: false }
  const branches = current.branches
  const loaded = current.loaded

  useEffect(() => {
    if (!tenantId) return
    // The scope of the person is not known yet: the branches are filtered by
    // it, so the options of the old scope may not be read and may not be
    // shown.
    if (!scopeKnown) return
    // The effective permissions are not read yet: the person may be one who
    // may read the branches, so the request waits for them.
    if (!permissionsLoaded) return
    // The person may not read the branches any more: nothing is asked.
    if (!canReadBranches) return

    let cancelled = false

    void (async () => {
      const result = await sharedRead<BranchOption[]>(
        { userId, tenantId },
        '/api/branches/options',
      )
      if (cancelled) return
      if (!result.ok || !Array.isArray(result.data)) return
      setRead({ contextKey, branches: result.data, loaded: true })
    })()

    return () => {
      cancelled = true
    }
  }, [tenantId, userId, scopeKnown, permissionsLoaded, canReadBranches, contextKey])

  const items = useMemo(
    () => [
      { value: ALL_BRANCHES_VALUE, label: t('allBranches') },
      ...branches.map((branch) => ({
        value: branch.id,
        label: branchLabel(locale, branch),
      })),
    ],
    [branches, locale, t]
  )

  // A branch that is not active any more (deactivated, or of another
  // company) cannot stay chosen: the stored value goes back to "all", so the
  // reports read every branch and not a branch that does not exist.
  useEffect(() => {
    if (!loaded || !tenantId) return
    if (value === ALL_BRANCHES_VALUE) return
    if (branches.some((branch) => branch.id === value)) return
    setBranchId(null)
  }, [branches, loaded, setBranchId, tenantId, value])

  // The scope of the person is not known yet: the switcher is not shown.
  if (!scopeKnown) return null
  // The person may not read the branches: the switcher is not shown.
  if (!canReadBranches) return null
  // One branch needs no switcher: the reports are already of that branch.
  if (!loaded || branches.length <= 1) return null

  return (
    <Select
      items={items}
      value={value}
      onValueChange={(next) => setBranchId(next === ALL_BRANCHES_VALUE ? null : next)}
    >
      <SelectTrigger
        aria-label={t('branchFilter')}
        className={cn(
          'flex min-h-[44px] max-w-[190px] items-center gap-[6px] rounded-pp-md border border-pp-border bg-pp-surface px-[10px] text-pp-sm text-pp-fg',
          'xl:min-h-[32px] xl:max-w-[220px]',
          className
        )}
      >
        <Building2 className="size-4 shrink-0 text-pp-fg-muted" aria-hidden="true" />
        {/* On a phone the trigger is the icon: the name of the branch is in
            the list of the options, so the header never scrolls sideways. */}
        <SelectValue className="hidden min-w-0 truncate sm:inline" />
        <ChevronDown className="size-4 shrink-0 text-pp-fg-muted" aria-hidden="true" />
      </SelectTrigger>
      <SelectContent className="max-w-[calc(100dvw-2rem)]">
        {items.map((item) => (
          <SelectItem
            key={item.value}
            value={item.value}
            label={item.label}
            className="flex min-h-[44px] items-center gap-[8px]"
          >
            <span className="flex-1 truncate">{item.label}</span>
            <SelectItemIndicator className="text-pp-accent">
              <Check className="size-4" aria-hidden="true" />
            </SelectItemIndicator>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
