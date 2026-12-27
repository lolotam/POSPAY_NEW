'use client'

import { Input } from '@ui-sdk/react/input'
import { Field, FieldError } from '@ui-sdk/react/field'
import { Switch, SwitchThumb } from '@ui-sdk/react/switch'
import { useTranslations } from 'next-intl'

// ==================== DELIVERY PLATFORM BRANCH TABLE (STATION 5.8, 023 T022) ====================
//
// The branch rows of one platform: the exact commission percent the owner
// reads, the enabled switch of every branch, and nothing commercial beyond
// them. The rate keeps the raw text the owner typed — an invalid value stays
// on screen and travels to the server as it was written (AC-004).

export interface DeliveryPlatformBranchRow {
  branchId: string
  branchName: string
  enabled: boolean
  /** The exact text on screen: two decimals when it came from the server, raw while it is being edited. */
  commissionPercent: string
  revision: number
}

interface DeliveryPlatformBranchTableProps {
  platformName: string
  rows: DeliveryPlatformBranchRow[]
  /** A lost revision race: the rows stay on screen but nothing may be sent. */
  locked: boolean
  onToggle: (branchId: string, enabled: boolean) => void
  onRateChange: (branchId: string, raw: string) => void
}

export function DeliveryPlatformBranchTable({
  platformName,
  rows,
  locked,
  onToggle,
  onRateChange,
}: DeliveryPlatformBranchTableProps) {
  const t = useTranslations('settings')

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
      {rows.map((row) => {
        const inputDisabled = locked || !row.enabled
        return (
          <div key={row.branchId} className="rounded border border-pp-border p-3">
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-sm font-medium text-pp-fg">{row.branchName}</span>
              <label className="flex items-center gap-2 cursor-pointer">
                <span className="text-xs text-pp-fg-soft">{row.branchName}</span>
                <Switch
                  aria-label={`${platformName} ${row.branchName} ${t('deliveryPlatforms.enabled')}`}
                  checked={row.enabled}
                  disabled={locked}
                  onCheckedChange={(checked) => onToggle(row.branchId, checked === true)}
                >
                  <SwitchThumb />
                </Switch>
              </label>
            </div>
            <Field name={`platform-rate-${platformName}-${row.branchId}`}>
              <Input
                type="text"
                inputMode="decimal"
                dir="ltr"
                aria-label={`${platformName} ${row.branchName} ${t('deliveryPlatforms.commissionPercentField')}`}
                value={row.commissionPercent}
                disabled={inputDisabled}
                onChange={(event) => onRateChange(row.branchId, event.target.value)}
                className="w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg"
              />
              <FieldError />
            </Field>
          </div>
        )
      })}
    </div>
  )
}
