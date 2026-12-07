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
import { cn } from '@/lib/utils'

interface BranchOption {
  id: string
  name: string
  nameAr: string | null
  code: string
  isDefault: boolean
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
 */
export function BranchSwitcher({ className }: { className?: string }) {
  const company = useCompanyOptional()
  const locale = useLocale()
  const t = useTranslations('nav')
  const tenantId = company?.tenantId
  const { value, setBranchId } = useSelectedBranch(tenantId)
  const [branches, setBranches] = useState<BranchOption[]>([])
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    if (!tenantId) return
    let cancelled = false

    async function loadBranches() {
      try {
        const res = await fetch('/api/branches/options')
        if (!res.ok) return
        const data = await res.json()
        if (!cancelled && Array.isArray(data)) {
          setBranches(data as BranchOption[])
          setLoaded(true)
        }
      } catch {
        // A failed request leaves the switcher hidden.
      }
    }

    void loadBranches()

    return () => {
      cancelled = true
    }
  }, [tenantId])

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
