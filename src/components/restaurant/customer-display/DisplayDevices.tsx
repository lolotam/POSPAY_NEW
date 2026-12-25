'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import { ChevronDown } from 'lucide-react'
import type { StaffDisplay } from '@/lib/restaurant/customer-display/contracts'

export type DisplayBranchOption = { id: string; label: string }

export type DisplayDeviceActions = {
  onPair: (display: StaffDisplay) => void
  onReassign: (display: StaffDisplay, targetBranchId: string) => void
  onRevoke: (display: StaffDisplay) => void
}

type DisplayDevicesProps = DisplayDeviceActions & {
  displays: StaffDisplay[]
  branchOptions: DisplayBranchOption[]
  publicationActive: boolean
  busyDeviceId: string | null
}

const buttonClass =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-pp-border px-4 text-sm font-medium text-pp-fg hover:bg-pp-surface-2 disabled:pointer-events-none disabled:opacity-50'

/**
 * A pending, active or expired display can receive a fresh one-time pairing
 * while publication is actually enabled; revocation is final.
 */
function pairable(display: StaffDisplay, publicationActive: boolean): boolean {
  return publicationActive && display.state !== 'revoked'
}

/** Revocation is final: a revoked display offers no further commands. */
function revokable(display: StaffDisplay): boolean {
  return display.state !== 'revoked'
}

export function DisplayDevices({
  displays,
  branchOptions,
  publicationActive,
  busyDeviceId,
  onPair,
  onReassign,
  onRevoke,
}: DisplayDevicesProps) {
  const t = useTranslations('restaurant.customerDisplay')
  const [targetByDisplay, setTargetByDisplay] = useState<Record<string, string>>({})

  if (displays.length === 0) {
    return <p className="text-sm text-pp-fg-soft">{t('noDevices')}</p>
  }

  return (
    <ul className="flex flex-col gap-4">
      {displays.map(display => {
        const destinations = branchOptions.filter(option => option.id !== display.branchId)
        const busy = busyDeviceId === display.id
        const targetBranchId = targetByDisplay[display.id] ?? null
        return (
          <li
            key={display.id}
            data-slot="display-device"
            className="flex flex-col gap-3 rounded-xl border border-pp-border p-4"
          >
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-medium text-pp-fg">{display.label}</h3>
              <span className="text-xs text-pp-fg-soft">{t(`states.${display.state}`)}</span>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {revokable(display) && destinations.length > 0 ? (
                <Select
                  items={destinations.map(option => ({ value: option.id, label: option.label }))}
                  value={targetBranchId}
                  disabled={busy}
                  onValueChange={value => {
                    if (value === null) return
                    setTargetByDisplay(previous => ({ ...previous, [display.id]: value }))
                  }}
                >
                  <SelectTrigger
                    aria-label={t('targetBranch')}
                    className="min-h-11 rounded-lg border border-pp-border bg-transparent px-3 text-sm"
                  >
                    <SelectValue placeholder={t('targetBranch')} />
                    <ChevronDown aria-hidden="true" className="size-[14px]" />
                  </SelectTrigger>
                  <SelectContent className="min-w-(--anchor-width) rounded-lg border border-pp-border bg-pp-surface-2 p-1">
                    {destinations.map(option => (
                      <SelectItem
                        key={option.id}
                        value={option.id}
                        className="min-h-11 rounded-md px-3 text-sm data-highlighted:bg-pp-surface-3"
                      >
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : null}
              <Button
                type="button"
                className={buttonClass}
                disabled={!pairable(display, publicationActive) || busy}
                onClick={() => onPair(display)}
              >
                {t('pairDisplay')}
              </Button>
              <Button
                type="button"
                className={buttonClass}
                disabled={!revokable(display) || targetBranchId === null || busy}
                onClick={() => {
                  if (targetBranchId === null) return
                  onReassign(display, targetBranchId)
                }}
              >
                {t('reassignDisplay')}
              </Button>
              <Button
                type="button"
                className={buttonClass}
                disabled={!revokable(display) || busy}
                onClick={() => onRevoke(display)}
              >
                {t('revokeDisplay')}
              </Button>
            </div>
          </li>
        )
      })}
    </ul>
  )
}
