'use client'

import { useState, useEffect, useCallback } from 'react'
import {
  Loader2, Building2, CheckCircle, Clock, AlertCircle, XCircle,
  Database, HardDrive, Settings, Save, Lock, Unlock, CalendarClock, CalendarDays, List,
} from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { formatCurrencyWithSymbol } from '@/lib/utils/currency'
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
  overrideDatabaseBytes: number | null
  overrideFileStorageBytes: number | null
  subscribedPriceMonthly: string | null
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
  } | null
  tier: {
    id: string
    name: string
    displayName: string
    priceMonthly: string
    maxDatabaseBytes: number | null
    maxFileStorageBytes: number | null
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


function formatBytes(bytes: number): string {
  if (!bytes || bytes === 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i]
}

function bytesToGB(bytes: number): string {
  if (!bytes) return ''
  return (bytes / (1024 * 1024 * 1024)).toFixed(2).replace(/\.?0+$/, '')
}

function gbToBytes(gb: string): number | null {
  if (!gb) return null
  return Math.round(parseFloat(gb) * 1024 * 1024 * 1024)
}

const SUBSCRIPTION_FILTER_TABS: PageTabItem[] = [
  { value: 'all', label: 'All', icon: List },
  { value: 'trial', label: 'Free', icon: Clock },
  { value: 'active', label: 'Active', icon: CheckCircle },
  { value: 'past_due', label: 'Past Due', icon: AlertCircle },
  { value: 'locked', label: 'Locked', icon: Lock },
  { value: 'cancelled', label: 'Cancelled', icon: XCircle },
]

const PERIOD_MODE_TABS: PageTabItem[] = [
  { value: 'adjust', label: 'Add/Remove Months', icon: CalendarClock },
  { value: 'exact', label: 'Set Exact Date', icon: CalendarDays },
]

const tableHeadClass =
  'bg-pp-surface-2 px-4 py-2 text-start text-pp-2xs font-semibold uppercase text-pp-fg-muted md:text-pp-xs'
const tableCellClass = 'px-4 py-3 text-start text-pp-fg-soft'
const iconButtonClass = 'min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0'

function StorageMiniBar({ used, limit, className = '' }: { used: number; limit: number | null; className?: string }) {
  if (!limit) return <span className="text-pp-xs text-pp-fg-muted">No limit</span>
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
        {percent.toFixed(0)}%
      </span>
    </div>
  )
}

// A locked or cancelled subscription locks the company, so both offer Unlock
const isCompanyLocked = (status: string) => status === 'locked' || status === 'cancelled'

export default function SubscriptionsPage() {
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
  const [overrideData, setOverrideData] = useState({ dbGB: '', fileGB: '' })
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
        alert(data.error || 'Failed to update period')
      }
    } catch (error) {
      console.error('Failed to update period:', error)
      alert('Failed to update period')
    } finally {
      setSavingPeriod(false)
    }
  }

  const openOverrideModal = (sub: Subscription) => {
    setOverrideModal(sub)
    setOverrideData({
      dbGB: sub.overrideDatabaseBytes ? bytesToGB(sub.overrideDatabaseBytes) : '',
      fileGB: sub.overrideFileStorageBytes ? bytesToGB(sub.overrideFileStorageBytes) : '',
    })
  }

  const saveOverride = async () => {
    if (!overrideModal) return
    setSavingOverride(true)
    try {
      const res = await fetch(`/api/sys-control/subscriptions/${overrideModal.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          overrideDatabaseBytes: gbToBytes(overrideData.dbGB),
          overrideFileStorageBytes: gbToBytes(overrideData.fileGB),
        }),
      })

      if (res.ok) {
        setOverrideModal(null)
        fetchSubscriptions()
      } else {
        const data = await res.json()
        alert(data.error || 'Failed to save override')
      }
    } catch (error) {
      console.error('Failed to save override:', error)
      alert('Failed to save override')
    } finally {
      setSavingOverride(false)
    }
  }

  const toggleLock = async (subscriptionId: string, tenantId: string, isLocked: boolean) => {
    if (!confirm(isLocked
      ? 'Unlock this company? It will be reactivated for one month.'
      : 'Lock this company? Users will be unable to access it.'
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
        alert(data.error || 'Failed to update subscription')
      }
    } catch (error) {
      console.error('Failed to toggle lock:', error)
      alert('Failed to update subscription')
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
            Active
          </Badge>
        )
      case 'trial':
        return (
          <Badge tone="success">
            <Clock className="size-[12px]" aria-hidden="true" />
            Free
          </Badge>
        )
      case 'past_due':
        return (
          <Badge tone="warning">
            <AlertCircle className="size-[12px]" aria-hidden="true" />
            Past Due
          </Badge>
        )
      case 'cancelled':
        return (
          <Badge tone="danger">
            <XCircle className="size-[12px]" aria-hidden="true" />
            Cancelled
          </Badge>
        )
      case 'locked':
        return (
          <Badge tone="danger">
            <Lock className="size-[12px]" aria-hidden="true" />
            Locked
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
          <h1 className="text-pp-2xl font-semibold text-pp-fg">Subscriptions</h1>
          <p className="mt-1 text-pp-md text-pp-fg-muted">Manage company subscriptions and storage overrides</p>
        </div>
      </div>

      {/* Filters */}
      <PageTabs
        tabs={SUBSCRIPTION_FILTER_TABS}
        ariaLabel="Subscription status filter"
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
            No subscriptions found
          </div>
        ) : (
          <div role="region" aria-label="Subscriptions" tabIndex={0} className="relative overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-pp-accent">
            <table className="w-full">
            <thead>
              <tr>
                <th className={tableHeadClass}>Company</th>
                <th className={tableHeadClass}>Owner</th>
                <th className={tableHeadClass}>Plan</th>
                <th className={tableHeadClass}>DB Storage</th>
                <th className={tableHeadClass}>File Storage</th>
                <th className={tableHeadClass}>Status</th>
                <th className={tableHeadClass}>Expires</th>
                <th className={cn(tableHeadClass, 'text-end')}>Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pp-border">
              {subscriptions.map((sub) => {
                const dbLimit = sub.overrideDatabaseBytes || sub.tier?.maxDatabaseBytes || null
                const fileLimit = sub.overrideFileStorageBytes || sub.tier?.maxFileStorageBytes || null
                const dbUsed = sub.usage?.storageBytes || 0
                const fileUsed = sub.usage?.fileStorageBytes || 0
                const dbPercent = dbLimit ? (dbUsed / dbLimit) * 100 : 0
                const filePercent = fileLimit ? (fileUsed / fileLimit) * 100 : 0
                const isNearLimit = dbPercent >= 80 || filePercent >= 80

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
                          <p className="font-medium text-pp-fg">{sub.tenant?.name || 'Unknown'}</p>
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
                      <p className="text-pp-fg">{sub.tier?.displayName || sub.tier?.name || 'N/A'}</p>
                      <p className="text-pp-xs text-pp-fg-muted tabular-nums">
                        {sub.subscribedPriceMonthly
                          ? `${formatCurrencyWithSymbol(Number(sub.subscribedPriceMonthly), PLATFORM_BILLING_CURRENCY)}/mo`
                          : sub.tier?.priceMonthly ? `${formatCurrencyWithSymbol(Number(sub.tier.priceMonthly), PLATFORM_BILLING_CURRENCY)}/mo` : ''}
                      </p>
                      {sub.subscribedPriceMonthly && sub.tier?.priceMonthly && Number(sub.subscribedPriceMonthly) !== Number(sub.tier.priceMonthly) && (
                        <Badge tone="warning" className="mt-1">Grandfathered</Badge>
                      )}
                    </td>
                    <td className={tableCellClass}>
                      <div className="min-w-[120px]">
                        <div className="mb-1 flex items-center gap-1 text-pp-xs text-pp-fg-muted">
                          <Database className="size-[12px]" aria-hidden="true" />
                          {formatBytes(dbUsed)} / {dbLimit ? formatBytes(dbLimit) : '∞'}
                        </div>
                        <StorageMiniBar used={dbUsed} limit={dbLimit} />
                        {sub.overrideDatabaseBytes && (
                          <p className="mt-0.5 text-pp-2xs text-pp-info">Override active</p>
                        )}
                      </div>
                    </td>
                    <td className={tableCellClass}>
                      <div className="min-w-[120px]">
                        <div className="mb-1 flex items-center gap-1 text-pp-xs text-pp-fg-muted">
                          <HardDrive className="size-[12px]" aria-hidden="true" />
                          {formatBytes(fileUsed)} / {fileLimit ? formatBytes(fileLimit) : '∞'}
                        </div>
                        <StorageMiniBar used={fileUsed} limit={fileLimit} />
                        {sub.overrideFileStorageBytes && (
                          <p className="mt-0.5 text-pp-2xs text-pp-info">Override active</p>
                        )}
                      </div>
                    </td>
                    <td className={tableCellClass}>
                      {getStatusBadge(sub.status)}
                    </td>
                    <td className={tableCellClass}>
                      <p className="text-pp-fg-soft">
                        {sub.status === 'trial' && sub.trialEndsAt
                          ? new Date(sub.trialEndsAt).toLocaleDateString()
                          : sub.currentPeriodEnd
                          ? new Date(sub.currentPeriodEnd).toLocaleDateString()
                          : '-'}
                      </p>
                    </td>
                    <td className={cn(tableCellClass, 'text-end')}>
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          data-variant="ghost"
                          aria-label="Storage Override"
                          title="Storage Override"
                          className={cn(iconButtonClass, 'text-pp-fg-soft hover:text-pp-fg')}
                          onClick={() => openOverrideModal(sub)}
                        >
                          <Settings className="size-[16px]" aria-hidden="true" />
                        </Button>
                        <Button
                          data-variant="ghost"
                          aria-label={isCompanyLocked(sub.status) ? 'Unlock Company' : 'Lock Company'}
                          title={isCompanyLocked(sub.status) ? 'Unlock Company' : 'Lock Company'}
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
                          aria-label="Manage Period"
                          title="Manage Period"
                          className={cn(iconButtonClass, 'text-pp-info hover:text-pp-fg')}
                          onClick={() => openPeriodModal(sub)}
                        >
                          <CalendarClock className="size-[16px]" aria-hidden="true" />
                        </Button>
                      </div>
                      {sub.status === 'locked' && sub.tenant?.lockedReason && (
                        <p className="mt-1 text-pp-xs text-pp-danger">
                          Reason: {sub.tenant.lockedReason.replace(/_/g, ' ')}
                          {sub.tenant.deletionScheduledAt && (
                            <> — Deletion: {new Date(sub.tenant.deletionScheduledAt).toLocaleDateString()}</>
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
          title="Storage Override"
          size="sm"
          closeOnBackdrop
          footer={
            <div className="flex flex-wrap gap-2">
              <Button
                data-variant="primary"
                disabled={savingOverride}
                className="min-h-[44px] flex-1 xl:min-h-0"
                onClick={() => { void saveOverride() }}
              >
                {savingOverride ? (
                  <Loader2 className="size-[16px] animate-spin" aria-hidden="true" />
                ) : (
                  <Save className="size-[16px]" aria-hidden="true" />
                )}
                Save Override
              </Button>
              <Button
                data-variant="secondary"
                className="min-h-[44px] xl:min-h-0"
                onClick={() => setOverrideModal(null)}
              >
                Cancel
              </Button>
            </div>
          }
        >
          <div className="space-y-4">
            <div>
              <p className="text-pp-sm text-pp-fg-soft">
                Override storage limits for <strong>{overrideModal.tenant?.name}</strong>.
                Leave blank to use the plan defaults.
              </p>
              {overrideModal.tier && (
                <p className="mt-2 text-pp-xs text-pp-fg-muted">
                  Plan defaults: DB {overrideModal.tier.maxDatabaseBytes ? formatBytes(overrideModal.tier.maxDatabaseBytes) : 'Unlimited'} / Files {overrideModal.tier.maxFileStorageBytes ? formatBytes(overrideModal.tier.maxFileStorageBytes) : 'Unlimited'}
                </p>
              )}
            </div>

            <div className="space-y-4">
              <div>
                <label htmlFor="override-db-gb" className="mb-1 block text-pp-sm font-medium text-pp-fg-soft">
                  <Database className="me-1 inline size-[16px]" aria-hidden="true" />
                  Database Storage Override (GB)
                </label>
                <Input
                  id="override-db-gb"
                  name="overrideDatabaseGB"
                  type="number"
                  step="0.1"
                  value={overrideData.dbGB}
                  onChange={(e) => setOverrideData({ ...overrideData, dbGB: e.target.value })}
                  placeholder="Leave blank for plan default"
                  className="min-h-[44px] xl:min-h-0"
                />
              </div>
              <div>
                <label htmlFor="override-file-gb" className="mb-1 block text-pp-sm font-medium text-pp-fg-soft">
                  <HardDrive className="me-1 inline size-[16px]" aria-hidden="true" />
                  File Storage Override (GB)
                </label>
                <Input
                  id="override-file-gb"
                  name="overrideFileStorageGB"
                  type="number"
                  step="0.1"
                  value={overrideData.fileGB}
                  onChange={(e) => setOverrideData({ ...overrideData, fileGB: e.target.value })}
                  placeholder="Leave blank for plan default"
                  className="min-h-[44px] xl:min-h-0"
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
          title="Manage Period"
          size="sm"
          closeOnBackdrop
          footer={
            <div className="flex flex-wrap gap-2">
              <Button
                data-variant="primary"
                disabled={savingPeriod || (periodMode === 'adjust' && periodMonths === 0) || (periodMode === 'exact' && !periodDate)}
                className="min-h-[44px] flex-1 xl:min-h-0"
                onClick={() => { void savePeriod() }}
              >
                {savingPeriod ? (
                  <Loader2 className="size-[16px] animate-spin" aria-hidden="true" />
                ) : (
                  <CalendarClock className="size-[16px]" aria-hidden="true" />
                )}
                Update Period
              </Button>
              <Button
                data-variant="secondary"
                className="min-h-[44px] xl:min-h-0"
                onClick={() => setPeriodModal(null)}
              >
                Cancel
              </Button>
            </div>
          }
        >
          <div className="space-y-4">
            <div>
              <p className="text-pp-sm text-pp-fg-soft">
                Adjust subscription period for <strong>{periodModal.tenant?.name}</strong>
              </p>
              <p className="mt-1 text-pp-xs text-pp-fg-muted">
                Current end: {periodModal.currentPeriodEnd
                  ? new Date(periodModal.currentPeriodEnd).toLocaleDateString()
                  : 'Not set'}
              </p>
            </div>

            {/* Mode Tabs */}
            <PageTabs
              tabs={PERIOD_MODE_TABS}
              ariaLabel="Period mode"
              className="flex-wrap"
              value={periodMode}
              onValueChange={(value) => setPeriodMode(value as 'adjust' | 'exact')}
              panels={{
                adjust: (
                  <div className="mt-1">
                    <div>
                      <label htmlFor="period-months" className="mb-1 block text-pp-sm font-medium text-pp-fg-soft">
                        Months to add/remove
                      </label>
                      <div className="flex items-center gap-2">
                        <Button
                          data-variant="secondary"
                          data-size="sm"
                          aria-label="Decrease months"
                          disabled={periodMonths <= -12}
                          className="min-h-[44px] min-w-[44px] xl:min-h-0"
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
                          className="min-h-[44px] flex-1 text-center xl:min-h-0"
                        />
                        <Button
                          data-variant="secondary"
                          data-size="sm"
                          aria-label="Increase months"
                          disabled={periodMonths >= 36}
                          className="min-h-[44px] min-w-[44px] xl:min-h-0"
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
                            className="min-h-[44px] flex-1 xl:min-h-0"
                            onClick={() => setPeriodMonths(m)}
                          >
                            +{m}mo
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
                        New end date
                      </label>
                      <Input
                        id="period-date"
                        name="periodDate"
                        type="date"
                        value={periodDate}
                        min={new Date().toISOString().split('T')[0]}
                        onChange={(e) => setPeriodDate(e.target.value)}
                        className="min-h-[44px] xl:min-h-0"
                      />
                    </div>
                  </div>
                ),
              }}
            />

            <div>
              <label htmlFor="period-reason" className="mb-1 block text-pp-sm font-medium text-pp-fg-soft">
                Reason (optional)
              </label>
              <Input
                id="period-reason"
                name="periodReason"
                type="text"
                value={periodReason}
                onChange={(e) => setPeriodReason(e.target.value)}
                placeholder="e.g. Customer requested extension"
                className="min-h-[44px] xl:min-h-0"
              />
            </div>

            {/* Preview */}
            {(() => {
              const previewDate = getPreviewDate()
              return previewDate ? (
                <div className="mt-4 p-3 bg-pp-info-soft border border-pp-border rounded-pp-md">
                  <p className="text-pp-sm text-pp-info">
                    New end date: <strong>{previewDate.toLocaleDateString()}</strong>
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
