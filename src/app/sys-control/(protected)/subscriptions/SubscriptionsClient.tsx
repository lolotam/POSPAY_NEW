'use client'
import { adminError, adminLabelOrText } from '@/app/sys-control/translations'
import { useFormatting } from '@/hooks/useFormatting'

import { useTranslations } from 'next-intl'
import { useState, useEffect, useCallback } from 'react'
import {
  Loader2, Building2, CheckCircle, Clock, AlertCircle, XCircle,
  Database, HardDrive, Settings, Save, Lock, Unlock, CalendarClock, CalendarDays, List,
} from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Badge } from '@/components/pospay/Badge'
import { Card } from '@/components/pospay/Card'
import { PageTabs, type PageTabItem } from '@/components/pospay/PageTabs'
import { Modal } from '@/components/ui/modal'
import { cn } from '@/lib/utils'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'

interface Subscription {
  id: string
  tenantId: string
  status: 'trial' | 'active' | 'past_due' | 'cancelled' | 'locked'
  currentPeriodStart: string | null
  currentPeriodEnd: string | null
  trialEndsAt: string | null
  billingCycle: string | null
  subscribedPriceYearly: string | null
  priceLockedAt: string | null
  createdAt: string
  tenant: {
    id: string
    name: string
    slug: string
    businessType: string
    lockedReason: string | null
    deletionScheduledAt: string | null
    fileStorageCapOverrideBytes: number | null
  } | null
  plan?: {
    id: string
    name: string
    displayName: string
    priceYearly: string
    currency: string
    fileStorageCapBytes: number
  } | null
  billingAccount: {
    id: string
    email: string
    fullName: string
  } | null
  usage?: {
    storageBytes: number
    fileStorageBytes: number
  } | null
}

function bytesToGB(bytes: number): string {
  if (!bytes) return ''
  return (bytes / (1024 * 1024 * 1024)).toFixed(2).replace(/\.?0+$/, '')
}

const tableHeadClass =
  'bg-pp-surface-2 px-4 py-2 text-start text-pp-2xs font-semibold uppercase text-pp-fg-muted md:text-pp-xs'
const tableCellClass = 'px-4 py-3 text-start text-pp-fg-soft'
const iconButtonClass = 'min-h-[44px] min-w-[44px]'

function StorageMiniBar({ used, limit, className = '' }: { used: number; limit: number | null; className?: string }) {
  const t = useTranslations('sysControl')
  const formatting = useFormatting()
  if (!limit) return <span className="text-pp-xs text-pp-fg-muted">{t('noLimit')}</span>
  const percent = Math.min((used / limit) * 100, 100)
  const isWarning = percent >= 80
  const isCritical = percent >= 95

  return (
    <div className={cn('flex items-center gap-2', className)}>
      <div className="flex-1 h-2 bg-pp-surface-3 rounded-full overflow-hidden min-w-[60px]">
        <div
          className={cn(
            'h-full rounded-full',
            isCritical ? 'bg-pp-danger' : isWarning ? 'bg-pp-warning' : 'bg-pp-info'
          )}
          style={{ width: `${percent}%` }}
        />
      </div>
      <span className={cn(
        'whitespace-nowrap text-pp-xs font-medium',
        isCritical ? 'text-pp-danger' : isWarning ? 'text-pp-warning' : 'text-pp-fg-muted'
      )}>
        {formatting.formatPercent(percent, { maximumFractionDigits: 0 })}
      </span>
    </div>
  )
}

// A locked or cancelled subscription locks the company, so both offer Unlock
const isCompanyLocked = (status: string) => status === 'locked' || status === 'cancelled'

export default function SubscriptionsPage() {
  const t = useTranslations('sysControl')
  const formatting = useFormatting()

  function formatBytes(bytes: number): string {
    if (!bytes || bytes === 0) return t('storageB', { number: formatting.formatCount(0) })
    const k = 1024
    const units = ['storageB', 'storageKb', 'storageMb', 'storageInGb', 'storageTb'] as const
    const i = Math.floor(Math.log(bytes) / Math.log(k))
    return t(units[i], { number: formatting.formatQuantity(bytes / Math.pow(k, i), { maximumFractionDigits: 2 }) })
  }

  const SUBSCRIPTION_FILTER_TABS: PageTabItem[] = [
    { value: 'all', label: t('all'), icon: List },
    { value: 'trial', label: t('free'), icon: Clock },
    { value: 'active', label: t('active'), icon: CheckCircle },
    { value: 'past_due', label: t('pastDue'), icon: AlertCircle },
    { value: 'locked', label: t('locked'), icon: Lock },
    { value: 'cancelled', label: t('cancelled'), icon: XCircle },
  ]

  const PERIOD_MODE_TABS: PageTabItem[] = [
    { value: 'adjust', label: t('addRemoveMonths'), icon: CalendarClock },
    { value: 'exact', label: t('setExactDate'), icon: CalendarDays },
  ]
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<'all' | 'trial' | 'active' | 'past_due' | 'cancelled' | 'locked'>('all')
  const [locking, setLocking] = useState<string | null>(null)
  const [overrideModal, setOverrideModal] = useState<Subscription | null>(null)
  const [periodModal, setPeriodModal] = useState<Subscription | null>(null)
  const [periodMode, setPeriodMode] = useState<'adjust' | 'exact'>('adjust')
  const [periodMonths, setPeriodMonths] = useState(1)
  const [periodDate, setPeriodDate] = useState('')
  const [periodReason, setPeriodReason] = useState('')
  const [savingPeriod, setSavingPeriod] = useState(false)
  const [overrideData, setOverrideData] = useState({ fileGB: '' })
  const [savingOverride, setSavingOverride] = useState(false)

  const fetchSubscriptions = useCallback(async () => {
    try {
      const res = await fetch(`/api/sys-control/subscriptions?status=${filter}&includeUsage=true`)
      if (res.ok) {
        const data = await res.json()
        setSubscriptions(data)
      }
    } catch (error) {
      console.error('Failed to fetch subscriptions:', error)
    } finally {
      setLoading(false)
    }
  }, [filter])

  useEffect(() => {
    fetchSubscriptions()
  }, [fetchSubscriptions])

  const openPeriodModal = (sub: Subscription) => {
    setPeriodModal(sub)
    setPeriodMode('adjust')
    setPeriodMonths(1)
    setPeriodReason('')
    // Default the date picker to current end date
    const endDate = sub.status === 'trial' && sub.trialEndsAt
      ? sub.trialEndsAt
      : sub.currentPeriodEnd
    setPeriodDate(endDate ? new Date(endDate).toISOString().split('T')[0] : '')
  }

  const getPreviewDate = () => {
    if (!periodModal) return null
    if (periodMode === 'exact') {
      return periodDate ? new Date(periodDate) : null
    }
    const currentEnd = periodModal.currentPeriodEnd
      ? new Date(periodModal.currentPeriodEnd)
      : new Date()
    const base = new Date(Math.max(currentEnd.getTime(), Date.now()))
    base.setMonth(base.getMonth() + periodMonths)
    return base
  }

  const savePeriod = async () => {
    if (!periodModal) return
    setSavingPeriod(true)
    try {
      const payload: Record<string, unknown> = {}
      if (periodMode === 'exact') {
        payload.setEndDate = periodDate
      } else {
        payload.adjustMonths = periodMonths
      }
      if (periodReason) payload.reason = periodReason

      const res = await fetch(`/api/sys-control/subscriptions/${periodModal.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

      if (res.ok) {
        setPeriodModal(null)
        fetchSubscriptions()
      } else {
        const data = await res.json()
        alert(adminError(t, data, 'failedToUpdatePeriod'))
      }
    } catch (error) {
      console.error('Failed to update period:', error)
      alert(t('failedToUpdatePeriod'))
    } finally {
      setSavingPeriod(false)
    }
  }

  const openOverrideModal = (sub: Subscription) => {
    setOverrideModal(sub)
    setOverrideData({
      fileGB: sub.tenant?.fileStorageCapOverrideBytes != null
        ? bytesToGB(sub.tenant.fileStorageCapOverrideBytes)
        : '',
    })
  }

  const saveOverride = async () => {
    if (!overrideModal) return
    setSavingOverride(true)
    try {
      const trimmed = overrideData.fileGB.trim()
      const fileStorageCapGb = trimmed === '' ? null : Number(trimmed)
      const res = await fetch(`/api/sys-control/companies/${overrideModal.tenantId}/storage-cap`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileStorageCapGb }),
      })

      if (res.ok) {
        setOverrideModal(null)
        fetchSubscriptions()
      } else {
        const data = await res.json()
        alert(adminError(t, data, 'failedToSaveOverride'))
      }
    } catch (error) {
      console.error('Failed to save override:', error)
      alert(t('failedToSaveOverride'))
    } finally {
      setSavingOverride(false)
    }
  }

  const toggleLock = async (subscriptionId: string, tenantId: string, isLocked: boolean) => {
    if (!confirm(isLocked
      ? t('unlockThisCompanyItWillBeReactivatedForOne')
      : t('lockThisCompanyUsersWillBeUnableToAccess')
    )) return

    setLocking(subscriptionId)
    try {
      const res = await fetch(`/api/sys-control/subscriptions/${subscriptionId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isLocked
          ? { unlock: true }
          : { lock: true, lockReason: 'admin_action' }
        ),
      })

      if (res.ok) {
        fetchSubscriptions()
      } else {
        const data = await res.json()
        alert(adminError(t, data, 'failedToUpdateSubscription'))
      }
    } catch (error) {
      console.error('Failed to toggle lock:', error)
      alert(t('failedToUpdateSubscription'))
    } finally {
      setLocking(null)
    }
  }

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'active':
        return (
          <Badge tone="success">
            <CheckCircle className="size-[12px]" aria-hidden="true" />
            {t('active')}
          </Badge>
        )
      case 'trial':
        return (
          <Badge tone="success">
            <Clock className="size-[12px]" aria-hidden="true" />
            {t('free')}
          </Badge>
        )
      case 'past_due':
        return (
          <Badge tone="warning">
            <AlertCircle className="size-[12px]" aria-hidden="true" />
            {t('pastDue')}
          </Badge>
        )
      case 'cancelled':
        return (
          <Badge tone="danger">
            <XCircle className="size-[12px]" aria-hidden="true" />
            {t('cancelled')}
          </Badge>
        )
      case 'locked':
        return (
          <Badge tone="danger">
            <Lock className="size-[12px]" aria-hidden="true" />
            {t('locked')}
          </Badge>
        )
      default:
        return null
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-pp-2xl font-semibold text-pp-fg">{t('subscriptions')}</h1>
          <p className="mt-1 text-pp-md text-pp-fg-muted">{t('manageCompanySubscriptionsAndStorageOverrides')}</p>
        </div>
      </div>

      {/* Filters */}
      <PageTabs
        tabs={SUBSCRIPTION_FILTER_TABS}
        ariaLabel={t('subscriptionStatusFilter')}
        className="flex-wrap"
        value={filter}
        onValueChange={(value) => setFilter(value as 'all' | 'trial' | 'active' | 'past_due' | 'cancelled' | 'locked')}
      />

      {/* Subscriptions Table */}
      <Card className="overflow-hidden p-0">
        {loading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="size-[32px] animate-spin text-pp-fg-muted" aria-hidden="true" />
          </div>
        ) : subscriptions.length === 0 ? (
          <div className="py-12 text-center text-pp-md text-pp-fg-muted">
            {t('noSubscriptionsFound')}
          </div>
        ) : (
          <div role="region" aria-label={t('subscriptions')} tabIndex={0} className="relative overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-pp-accent">
            <table className="w-full">
            <thead>
              <tr>
                <th className={tableHeadClass}>{t('company')}</th>
                <th className={tableHeadClass}>{t('owner')}</th>
                <th className={tableHeadClass}>{t('plan')}</th>
                <th className={tableHeadClass}>{t('dbStorage')}</th>
                <th className={tableHeadClass}>{t('fileStorage')}</th>
                <th className={tableHeadClass}>{t('statusLabel')}</th>
                <th className={tableHeadClass}>{t('expires')}</th>
                <th className={cn(tableHeadClass, 'text-end')}>{t('actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pp-border">
              {subscriptions.map((sub) => {
                const fileLimit = sub.tenant?.fileStorageCapOverrideBytes ?? sub.plan?.fileStorageCapBytes ?? null
                const dbUsed = sub.usage?.storageBytes || 0
                const fileUsed = sub.usage?.fileStorageBytes || 0
                const filePercent = fileLimit ? (fileUsed / fileLimit) * 100 : 0
                const isNearLimit = filePercent >= 80
                // The current plan price is what is due now; the snapshot is what was paid for.
                const currentPriceYearly = sub.plan?.priceYearly || null
                const paidSnapshot = sub.subscribedPriceYearly || null
                const currency = sub.plan?.currency || PLATFORM_BILLING_CURRENCY

                return (
                  <tr
                    key={sub.id}
                    className={cn(
                      'transition-colors hover:bg-pp-surface-2',
                      isNearLimit ? 'bg-pp-warning-soft/50' : ''
                    )}
                  >
                    <td className={tableCellClass}>
                      <div className="flex items-center gap-3">
                        <div className={cn(
                          'flex h-10 w-10 items-center justify-center rounded-pp-md',
                          isNearLimit ? 'bg-pp-warning-soft' : 'bg-pp-surface-2'
                        )}>
                          <Building2 className={cn(
                            'size-[20px]',
                            isNearLimit ? 'text-pp-warning' : 'text-pp-fg-muted'
                          )} aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <p className="font-medium text-pp-fg">{sub.tenant?.name || t('unknown')}</p>
                          <p className="text-pp-xs text-pp-fg-muted"><bdi dir="ltr">{sub.tenant?.slug}</bdi></p>
                        </div>
                      </div>
                    </td>
                    <td className={tableCellClass}>
                      <div>
                        <p className="text-pp-fg">{sub.billingAccount?.fullName}</p>
                        <p className="text-pp-xs text-pp-fg-muted">
                          <bdi dir="ltr">{sub.billingAccount?.email}</bdi>
                        </p>
                      </div>
                    </td>
                    <td className={tableCellClass}>
                      <p className="text-pp-fg">{sub.plan?.name === 'standard' ? t('standard') : sub.plan?.displayName || t('standard')}</p>
                      <p className="text-pp-xs text-pp-fg-muted tabular-nums">
                        {sub.status === 'trial'
                          ? t('freeTrial')
                          : currentPriceYearly
                            ? t('yearlyAmount', { amount: formatting.formatMoney(currentPriceYearly, { currency, symbol: true }) })
                            : ''}
                      </p>
                      {paidSnapshot && (
                        <p className="text-pp-xs text-pp-fg-muted tabular-nums">
                          {t('paid')} {formatting.formatMoney(paidSnapshot, { currency: currency, symbol: true })}
                        </p>
                      )}
                    </td>
                    <td className={tableCellClass}>
                      <div className="min-w-[100px]">
                        <div className="flex items-center gap-1 text-pp-xs text-pp-fg-muted">
                          <Database className="size-[12px]" aria-hidden="true" />
                          {formatBytes(dbUsed)}
                        </div>
                      </div>
                    </td>
                    <td className={tableCellClass}>
                      <div className="min-w-[120px]">
                        <div className="mb-1 flex items-center gap-1 text-pp-xs text-pp-fg-muted">
                          <HardDrive className="size-[12px]" aria-hidden="true" />
                          {formatBytes(fileUsed)} / {fileLimit !== null ? formatBytes(fileLimit) : '∞'}
                        </div>
                        <StorageMiniBar used={fileUsed} limit={fileLimit} />
                        {sub.tenant?.fileStorageCapOverrideBytes != null && (
                          <p className="mt-0.5 text-pp-2xs text-pp-info">{t('overrideActive')}</p>
                        )}
                      </div>
                    </td>
                    <td className={tableCellClass}>
                      {getStatusBadge(sub.status)}
                    </td>
                    <td className={tableCellClass}>
                      <p className="text-pp-fg-soft">
                        {sub.status === 'trial' && sub.trialEndsAt
                          ? formatting.formatCivilDate(sub.trialEndsAt)
                          : sub.currentPeriodEnd
                          ? formatting.formatCivilDate(sub.currentPeriodEnd)
                          : '-'}
                      </p>
                    </td>
                    <td className={cn(tableCellClass, 'text-end')}>
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          data-variant="ghost"
                          aria-label={t('storageOverride')}
                          title={t('storageOverride')}
                          className={cn(iconButtonClass, 'text-pp-fg-soft hover:text-pp-fg')}
                          onClick={() => openOverrideModal(sub)}
                        >
                          <Settings className="size-[16px]" aria-hidden="true" />
                        </Button>
                        <Button
                          data-variant="ghost"
                          aria-label={isCompanyLocked(sub.status) ? t('unlockCompany') : t('lockCompany')}
                          title={isCompanyLocked(sub.status) ? t('unlockCompany') : t('lockCompany')}
                          disabled={locking === sub.id}
                          className={cn(
                            iconButtonClass,
                            isCompanyLocked(sub.status)
                              ? 'text-pp-success hover:bg-pp-success-soft'
                              : 'text-pp-danger hover:bg-pp-danger-soft'
                          )}
                          onClick={() => { void toggleLock(sub.id, sub.tenantId, isCompanyLocked(sub.status)) }}
                        >
                          {locking === sub.id ? (
                            <Loader2 className="size-[16px] animate-spin" aria-hidden="true" />
                          ) : isCompanyLocked(sub.status) ? (
                            <Unlock className="size-[16px]" aria-hidden="true" />
                          ) : (
                            <Lock className="size-[16px]" aria-hidden="true" />
                          )}
                        </Button>
                        <Button
                          data-variant="ghost"
                          aria-label={t('managePeriod')}
                          title={t('managePeriod')}
                          className={cn(iconButtonClass, 'text-pp-info hover:text-pp-fg')}
                          onClick={() => openPeriodModal(sub)}
                        >
                          <CalendarClock className="size-[16px]" aria-hidden="true" />
                        </Button>
                      </div>
                      {sub.status === 'locked' && sub.tenant?.lockedReason && (
                        <p className="mt-1 text-pp-xs text-pp-danger">
                          {t('reason')} {adminLabelOrText(t, sub.tenant.lockedReason)}
                          {sub.tenant.deletionScheduledAt && (
                            <> {t('deletion')} {formatting.formatCivilDate(sub.tenant.deletionScheduledAt)}</>
                          )}
                        </p>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          </div>
        )}
      </Card>

      {/* Storage Override Modal */}
      {overrideModal && (
        <Modal
          isOpen
          onClose={() => setOverrideModal(null)}
          title={t('storageOverride')}
          size="sm"
          closeOnBackdrop
          footer={
            <div className="flex flex-wrap gap-2">
              <Button
                data-variant="primary"
                disabled={savingOverride}
                className="min-h-[44px] flex-1"
                onClick={() => { void saveOverride() }}
              >
                {savingOverride ? (
                  <Loader2 className="size-[16px] animate-spin" aria-hidden="true" />
                ) : (
                  <Save className="size-[16px]" aria-hidden="true" />
                )}
                {t('saveOverride')}
              </Button>
              <Button
                data-variant="secondary"
                className="min-h-[44px]"
                onClick={() => setOverrideModal(null)}
              >
                {t('cancel')}
              </Button>
            </div>
          }
        >
          <div className="space-y-4">
            <div>
              <p className="text-pp-sm text-pp-fg-soft">
                {t.rich('overrideStorageFor', { company: overrideModal.tenant?.name ?? '', name: (chunks) => <strong>{chunks}</strong> })}
              </p>
              {overrideModal.plan && (
                <p className="mt-2 text-pp-xs text-pp-fg-muted">
                  {t('planDefaultFiles')} {formatBytes(overrideModal.plan.fileStorageCapBytes)}
                </p>
              )}
            </div>

            <div className="space-y-4">
              <div>
                <label htmlFor="override-file-gb" className="mb-1 block text-pp-sm font-medium text-pp-fg-soft">
                  <HardDrive className="me-1 inline size-[16px]" aria-hidden="true" />
                  {t('fileStorageOverrideGb')}
                </label>
                <Input
                  id="override-file-gb"
                  name="overrideFileStorageGB"
                  type="number"
                  step="0.1"
                  value={overrideData.fileGB}
                  onChange={(e) => setOverrideData({ fileGB: e.target.value })}
                  placeholder={t('leaveBlankForPlanDefault')}
                  className="min-h-[44px]"
                />
              </div>
            </div>
          </div>
        </Modal>
      )}

      {/* Manage Period Modal */}
      {periodModal && (
        <Modal
          isOpen
          onClose={() => setPeriodModal(null)}
          title={t('managePeriod')}
          size="sm"
          closeOnBackdrop
          footer={
            <div className="flex flex-wrap gap-2">
              <Button
                data-variant="primary"
                disabled={savingPeriod || (periodMode === 'adjust' && periodMonths === 0) || (periodMode === 'exact' && !periodDate)}
                className="min-h-[44px] flex-1"
                onClick={() => { void savePeriod() }}
              >
                {savingPeriod ? (
                  <Loader2 className="size-[16px] animate-spin" aria-hidden="true" />
                ) : (
                  <CalendarClock className="size-[16px]" aria-hidden="true" />
                )}
                {t('updatePeriod')}
              </Button>
              <Button
                data-variant="secondary"
                className="min-h-[44px]"
                onClick={() => setPeriodModal(null)}
              >
                {t('cancel')}
              </Button>
            </div>
          }
        >
          <div className="space-y-4">
            <div>
              <p className="text-pp-sm text-pp-fg-soft">
                {t.rich('adjustPeriodFor', { company: periodModal.tenant?.name ?? '', name: (chunks) => <strong>{chunks}</strong> })}
              </p>
              <p className="mt-1 text-pp-xs text-pp-fg-muted">
                {t('currentEnd')} {periodModal.currentPeriodEnd
                  ? formatting.formatCivilDate(periodModal.currentPeriodEnd)
                  : t('notSetLabel')}
              </p>
            </div>

            {/* Mode Tabs */}
            <PageTabs
              tabs={PERIOD_MODE_TABS}
              ariaLabel={t('periodMode')}
              className="flex-wrap"
              value={periodMode}
              onValueChange={(value) => setPeriodMode(value as 'adjust' | 'exact')}
              panels={{
                adjust: (
                  <div className="mt-1">
                    <div>
                      <label htmlFor="period-months" className="mb-1 block text-pp-sm font-medium text-pp-fg-soft">
                        {t('monthsToAddRemove')}
                      </label>
                      <div className="flex items-center gap-2">
                        <Button
                          data-variant="secondary"
                          data-size="sm"
                          aria-label={t('decreaseMonths')}
                          disabled={periodMonths <= -12}
                          className="min-h-[44px] min-w-[44px]"
                          onClick={() => setPeriodMonths(prev => prev - 1)}
                        >
                          -
                        </Button>
                        <Input
                          id="period-months"
                          name="periodMonths"
                          type="number"
                          value={String(periodMonths)}
                          onChange={(e) => setPeriodMonths(parseInt(e.target.value) || 0)}
                          className="min-h-[44px] flex-1 text-center"
                        />
                        <Button
                          data-variant="secondary"
                          data-size="sm"
                          aria-label={t('increaseMonths')}
                          disabled={periodMonths >= 36}
                          className="min-h-[44px] min-w-[44px]"
                          onClick={() => setPeriodMonths(prev => prev + 1)}
                        >
                          +
                        </Button>
                      </div>
                      <div className="mt-2 flex gap-2">
                        {[1, 3, 6, 12].map(m => (
                          <Button
                            key={m}
                            data-variant={periodMonths === m ? 'accent' : 'secondary'}
                            data-size="sm"
                            className="min-h-[44px] flex-1"
                            onClick={() => setPeriodMonths(m)}
                          >
                            {t('addMonths', { count: m, number: formatting.formatCount(m) })}
                          </Button>
                        ))}
                      </div>
                    </div>
                  </div>
                ),
                exact: (
                  <div className="mt-1">
                    <div>
                      <label htmlFor="period-date" className="mb-1 block text-pp-sm font-medium text-pp-fg-soft">
                        {t('newEndDate')}
                      </label>
                      <Input
                        id="period-date"
                        name="periodDate"
                        type="date"
                        value={periodDate}
                        min={new Date().toISOString().split('T')[0]}
                        onChange={(e) => setPeriodDate(e.target.value)}
                        className="min-h-[44px]"
                      />
                    </div>
                  </div>
                ),
              }}
            />

            <div>
              <label htmlFor="period-reason" className="mb-1 block text-pp-sm font-medium text-pp-fg-soft">
                {t('reasonOptional')}
              </label>
              <Input
                id="period-reason"
                name="periodReason"
                type="text"
                value={periodReason}
                onChange={(e) => setPeriodReason(e.target.value)}
                placeholder={t('eGCustomerRequestedExtension')}
                className="min-h-[44px]"
              />
            </div>

            {/* Preview */}
            {(() => {
              const previewDate = getPreviewDate()
              return previewDate ? (
                <div className="mt-4 p-3 bg-pp-info-soft border border-pp-border rounded-pp-md">
                  <p className="text-pp-sm text-pp-info">
                    {t('newEndDateLabel')} <strong>{formatting.formatCivilDate(previewDate)}</strong>
                  </p>
                </div>
              ) : null
            })()}
          </div>
        </Modal>
      )}
    </div>
  )
}
