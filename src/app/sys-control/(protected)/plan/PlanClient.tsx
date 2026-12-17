'use client'
import { adminError } from '@/app/sys-control/translations'
import { useFormatting } from '@/hooks/useFormatting'

import { useTranslations } from 'next-intl'
import { useState, useEffect, useCallback } from 'react'
import { Loader2, Save, HardDrive, Tag, History } from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Badge } from '@/components/pospay/Badge'
import { Card, CardHeader, CardTitle } from '@/components/pospay/Card'
import { cn } from '@/lib/utils'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'

interface SubscriptionPlan {
  id: string
  priceYearly: string
  currency: string
  fileStorageCapBytes: number
  version: number
  updatedAt: string
}

interface PlanHistoryRow {
  id: string
  planId: string
  field: string
  oldValue: string | null
  newValue: string
  changedBy: string | null
  changedAt: string
}

const BYTES_PER_GB = 1024 ** 3

function bytesToGbString(bytes: number): string {
  const gb = bytes / BYTES_PER_GB
  return Number.isInteger(gb) ? String(gb) : gb.toFixed(2).replace(/\.?0+$/, '')
}

const tableHeadClass =
  'bg-pp-surface-2 px-4 py-2 text-start text-pp-2xs font-semibold uppercase text-pp-fg-muted md:text-pp-xs'
const tableCellClass = 'px-4 py-3 text-start text-pp-fg-soft'

export default function PlanClient() {
  const t = useTranslations('sysControl')
  const formatting = useFormatting()

  function formatBytesAsGb(bytes: number): string {
    return `${formatting.formatQuantity(bytes / BYTES_PER_GB, { maximumFractionDigits: 2 })} ${t('gb')}`
  }

  function formatHistoryValue(field: string, value: string | null, currency: string): string {
    if (value === null) return '—'
    if (field === 'price_yearly') {
      return formatting.formatMoney(value, { currency, symbol: true })
    }
    if (field === 'file_storage_cap_bytes') {
      const parsed = Number(value)
      return Number.isFinite(parsed) ? formatBytesAsGb(parsed) : value
    }
    return value
  }

  function formatFieldLabel(field: string): string {
    if (field === 'price_yearly') return t('yearlyPrice')
    if (field === 'file_storage_cap_bytes') return t('defaultFileCap')
    return field
  }
  const [plan, setPlan] = useState<SubscriptionPlan | null>(null)
  const [history, setHistory] = useState<PlanHistoryRow[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [successMessage, setSuccessMessage] = useState<string | null>(null)

  const [priceYearly, setPriceYearly] = useState('')
  const [fileStorageCapGb, setFileStorageCapGb] = useState('')
  const [loadedPriceYearly, setLoadedPriceYearly] = useState('')
  const [loadedFileStorageCapGb, setLoadedFileStorageCapGb] = useState('')

  const fetchPlan = useCallback(async () => {
    setError(null)
    try {
      const res = await fetch('/api/sys-control/plan')
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        setError(adminError(t, data, 'failedToLoadPlan'))
        return
      }
      const data = await res.json() as { plan: SubscriptionPlan; history: PlanHistoryRow[] }
      const initialCapGb = bytesToGbString(data.plan.fileStorageCapBytes)
      setPlan(data.plan)
      setHistory(data.history || [])
      setPriceYearly(data.plan.priceYearly)
      setFileStorageCapGb(initialCapGb)
      setLoadedPriceYearly(data.plan.priceYearly)
      setLoadedFileStorageCapGb(initialCapGb)
    } catch {
      setError(t('failedToLoadPlan'))
    } finally {
      setLoading(false)
    }
  }, [t])

  useEffect(() => {
    void fetchPlan()
  }, [fetchPlan])

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setSuccessMessage(null)

    const trimmedPrice = priceYearly.trim()
    const trimmedCap = fileStorageCapGb.trim()
    const priceChanged = trimmedPrice !== loadedPriceYearly
    const capChanged = trimmedCap !== loadedFileStorageCapGb

    if (!priceChanged && !capChanged) {
      setSuccessMessage(t('noChangesToSave'))
      return
    }

    const payload: Record<string, unknown> = {}

    if (priceChanged) {
      if (!trimmedPrice) {
        setError(t('yearlyPriceIsRequired'))
        return
      }
      payload.priceYearly = trimmedPrice
    }

    if (capChanged) {
      const parsedCap = Number(trimmedCap)
      if (trimmedCap === '' || !Number.isFinite(parsedCap) || parsedCap < 0) {
        setError(t('defaultFileStorageCapMustBeANonNegative'))
        return
      }
      payload.fileStorageCapGb = parsedCap
    }

    if (plan) {
      payload.expectedVersion = plan.version
    }

    setSaving(true)
    try {
      const res = await fetch('/api/sys-control/plan', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

      const data = await res.json().catch(() => ({})) as { error?: string; code?: string }
      if (!res.ok) {
        if (res.status === 409 || data.code === 'PLAN_CHANGED') {
          setError(t('thePlanWasChangedBySomeoneElseReload'))
        } else {
          setError(adminError(t, data, 'failedToUpdatePlan'))
        }
        return
      }

      setSuccessMessage(t('planUpdatedSuccessfully'))
      await fetchPlan()
    } catch {
      setError(t('failedToUpdatePlan'))
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="size-[32px] animate-spin text-pp-fg-muted" aria-hidden="true" />
      </div>
    )
  }

  const currency = plan?.currency || PLATFORM_BILLING_CURRENCY

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-pp-2xl font-semibold text-pp-fg">
          {t('yearlySubscriptionPlan')}
        </h1>
        <p className="mt-1 text-pp-md text-pp-fg-muted">
          {t('manageTheSingleYearlyPlatformPrice')}{currency}{t('andDefaultPerCompanyFileStorageCap')}
        </p>
      </div>

      {plan && (
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-pp-sm text-pp-fg-muted">{t('currentYearlyPrice')}</p>
                <p className="mt-1 text-pp-2xl font-semibold tabular-nums text-pp-fg">
                  {formatting.formatMoney(plan.priceYearly, { currency: currency, symbol: true })}
                </p>
              </div>
              <Tag className="size-[20px] text-pp-fg-muted" aria-hidden="true" />
            </div>
          </Card>

          <Card>
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-pp-sm text-pp-fg-muted">{t('defaultFileStorageCap')}</p>
                <p className="mt-1 text-pp-2xl font-semibold tabular-nums text-pp-fg">
                  {formatBytesAsGb(plan.fileStorageCapBytes)}
                </p>
              </div>
              <HardDrive className="size-[20px] text-pp-fg-muted" aria-hidden="true" />
            </div>
          </Card>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{t('planSettings')}</CardTitle>
        </CardHeader>
        <form onSubmit={(e) => { void handleSave(e) }} className="space-y-4">
          {error && (
            <p role="alert" className="rounded-pp-md border border-pp-danger/30 bg-pp-danger-soft px-3 py-2 text-pp-sm text-pp-danger">
              {error}
            </p>
          )}
          {successMessage && (
            <p role="status" className="rounded-pp-md border border-pp-success/30 bg-pp-success-soft px-3 py-2 text-pp-sm text-pp-success">
              {successMessage}
            </p>
          )}

          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label htmlFor="plan-price-yearly" className="mb-1 block text-pp-sm font-medium text-pp-fg-soft">
                {t('yearlyPriceLabel')}{currency})
              </label>
              <Input
                id="plan-price-yearly"
                name="priceYearly"
                type="number"
                step="0.001"
                min="0.001"
                value={priceYearly}
                onChange={(e) => setPriceYearly(e.target.value)}
                placeholder="0.000"
                className="min-h-[44px]"
              />
            </div>

            <div>
              <label htmlFor="plan-file-cap-gb" className="mb-1 block text-pp-sm font-medium text-pp-fg-soft">
                {t('defaultFileStorageCapGb')}
              </label>
              <Input
                id="plan-file-cap-gb"
                name="fileStorageCapGb"
                type="number"
                step="any"
                min="0"
                value={fileStorageCapGb}
                onChange={(e) => setFileStorageCapGb(e.target.value)}
                placeholder="0"
                className="min-h-[44px]"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              data-variant="primary"
              disabled={saving}
              className="min-h-[44px]"
            >
              {saving ? (
                <Loader2 className="size-[16px] animate-spin" aria-hidden="true" />
              ) : (
                <Save className="size-[16px]" aria-hidden="true" />
              )}
              {t('savePlan')}
            </Button>
          </div>
        </form>
      </Card>

      <Card className="overflow-hidden p-0">
        <div className="flex items-center gap-2 border-b border-pp-border px-4 py-3">
          <History className="size-[16px] text-pp-fg-muted" aria-hidden="true" />
          <h2 className="text-pp-md font-semibold text-pp-fg">{t('changeHistory')}</h2>
        </div>

        {history.length === 0 ? (
          <p className="px-4 py-6 text-center text-pp-sm text-pp-fg-muted">
            {t('noPlanChangesRecordedYet')}
          </p>
        ) : (
          <div role="region" aria-label={t('planChangeHistory')} tabIndex={0} className="relative overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-pp-accent">
            <table className="w-full">
              <thead>
                <tr>
                  <th className={tableHeadClass}>{t('changedAt')}</th>
                  <th className={tableHeadClass}>{t('field')}</th>
                  <th className={cn(tableHeadClass, 'text-end')}>{t('previousValue')}</th>
                  <th className={cn(tableHeadClass, 'text-end')}>{t('newValue')}</th>
                  <th className={tableHeadClass}>{t('changedBy')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pp-border">
                {history.map((row) => (
                  <tr key={row.id} className="transition-colors hover:bg-pp-surface-2">
                    <td className={cn(tableCellClass, 'whitespace-nowrap text-pp-xs md:text-pp-sm')}>
                      {formatting.formatDateTime(row.changedAt)}
                    </td>
                    <td className={tableCellClass}>
                      <Badge tone={row.field === 'price_yearly' ? 'info' : 'neutral'}>
                        {formatFieldLabel(row.field)}
                      </Badge>
                    </td>
                    <td className={cn(tableCellClass, 'text-end tabular-nums')}>
                      {formatHistoryValue(row.field, row.oldValue, currency)}
                    </td>
                    <td className={cn(tableCellClass, 'text-end font-medium text-pp-fg tabular-nums')}>
                      {formatHistoryValue(row.field, row.newValue, currency)}
                    </td>
                    <td className={cn(tableCellClass, 'text-pp-xs text-pp-fg-muted')}>
                      {row.changedBy || t('system')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}
