'use client'

import { useState, useEffect, useCallback } from 'react'
import { Loader2, Plus, Edit2, Save, X, Database, HardDrive, Users } from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { formatCurrencyWithSymbol } from '@/lib/utils/currency'
import { Badge } from '@/components/pospay/Badge'
import { Card, CardHeader, CardTitle } from '@/components/pospay/Card'
import { cn } from '@/lib/utils'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'

interface PricingTier {
  id: string
  name: string
  displayName: string
  priceMonthly: string | null
  priceYearly: string | null
  currency: string
  maxUsers: number | null
  maxSalesMonthly: number | null
  maxDatabaseBytes: number | null
  maxFileStorageBytes: number | null
  features: Record<string, unknown>
  isActive: boolean
  sortOrder: number
  subscriberCount?: number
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

const tableHeadClass =
  'bg-pp-surface-2 px-4 py-2 text-start text-pp-2xs font-semibold uppercase text-pp-fg-muted md:text-pp-xs'
const tableCellClass = 'px-4 py-3 text-start text-pp-fg-soft'

export default function PricingPage() {
  const [tiers, setTiers] = useState<PricingTier[]>([])
  const [loading, setLoading] = useState(true)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editData, setEditData] = useState<Record<string, unknown>>({})
  const [showForm, setShowForm] = useState(false)
  const [saving, setSaving] = useState(false)

  const [formData, setFormData] = useState({
    name: '',
    displayName: '',
    priceMonthly: '',
    priceYearly: '',
    maxDatabaseGB: '',
    maxFileStorageGB: '',
    sortOrder: 0,
  })

  const fetchTiers = useCallback(async () => {
    try {
      const res = await fetch('/api/sys-control/pricing-tiers')
      if (res.ok) {
        const data = await res.json()
        setTiers(data)
      }
    } catch (error) {
      console.error('Failed to fetch pricing tiers:', error)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchTiers()
  }, [fetchTiers])

  const handleCreate = async () => {
    if (!formData.name || !formData.displayName) {
      alert('Name and display name are required')
      return
    }

    setSaving(true)
    try {
      const res = await fetch('/api/sys-control/pricing-tiers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...formData,
          priceMonthly: formData.priceMonthly ? parseFloat(formData.priceMonthly) : null,
          priceYearly: formData.priceYearly ? parseFloat(formData.priceYearly) : (formData.priceMonthly ? parseFloat(formData.priceMonthly) * 10 : null),
          currency: PLATFORM_BILLING_CURRENCY,
          maxUsers: null,
          maxSalesMonthly: null,
          maxDatabaseBytes: gbToBytes(formData.maxDatabaseGB),
          maxFileStorageBytes: gbToBytes(formData.maxFileStorageGB),
        }),
      })

      if (res.ok) {
        setShowForm(false)
        setFormData({
          name: '',
          displayName: '',
          priceMonthly: '',
          priceYearly: '',
          maxDatabaseGB: '',
          maxFileStorageGB: '',
          sortOrder: 0,
        })
        fetchTiers()
      } else {
        const data = await res.json()
        alert(data.error || 'Failed to create tier')
      }
    } catch (error) {
      console.error('Failed to create tier:', error)
      alert('Failed to create tier')
    } finally {
      setSaving(false)
    }
  }

  const startEditing = (tier: PricingTier) => {
    setEditingId(tier.id)
    setEditData({
      displayName: tier.displayName,
      priceMonthly: tier.priceMonthly || '',
      priceYearly: tier.priceYearly || '',
      maxDatabaseGB: tier.maxDatabaseBytes ? bytesToGB(tier.maxDatabaseBytes) : '',
      maxFileStorageGB: tier.maxFileStorageBytes ? bytesToGB(tier.maxFileStorageBytes) : '',
      sortOrder: tier.sortOrder,
      isActive: tier.isActive,
    })
  }

  const cancelEditing = () => {
    setEditingId(null)
    setEditData({})
  }

  const handleUpdate = async (id: string) => {
    setSaving(true)
    try {
      const res = await fetch(`/api/sys-control/pricing-tiers/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: editData.displayName,
          priceMonthly: editData.priceMonthly ? parseFloat(String(editData.priceMonthly)) : null,
          priceYearly: editData.priceYearly ? parseFloat(String(editData.priceYearly)) : null,
          currency: PLATFORM_BILLING_CURRENCY,
          maxDatabaseBytes: editData.maxDatabaseGB ? gbToBytes(String(editData.maxDatabaseGB)) : null,
          maxFileStorageBytes: editData.maxFileStorageGB ? gbToBytes(String(editData.maxFileStorageGB)) : null,
          sortOrder: editData.sortOrder,
          isActive: editData.isActive,
        }),
      })

      if (res.ok) {
        setEditingId(null)
        setEditData({})
        fetchTiers()
      } else {
        const data = await res.json()
        alert(data.error || 'Failed to update tier')
      }
    } catch (error) {
      console.error('Failed to update tier:', error)
      alert('Failed to update tier')
    } finally {
      setSaving(false)
    }
  }

  const handleToggleActive = async (tier: PricingTier) => {
    setSaving(true)
    try {
      const res = await fetch(`/api/sys-control/pricing-tiers/${tier.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: !tier.isActive }),
      })

      if (res.ok) {
        fetchTiers()
      } else {
        const data = await res.json()
        alert(data.error || 'Failed to update tier')
      }
    } catch (error) {
      console.error('Failed to update tier:', error)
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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-pp-2xl font-semibold text-pp-fg">
            Pricing Tiers
          </h1>
          <p className="mt-1 text-pp-md text-pp-fg-muted">Manage subscription plans and storage limits (all prices in {PLATFORM_BILLING_CURRENCY})</p>
        </div>
        <Button
          data-variant="primary"
          className="min-h-[44px] xl:min-h-0"
          onClick={() => setShowForm(true)}
        >
          <Plus className="size-[16px]" aria-hidden="true" />
          Add Tier
        </Button>
      </div>

      {/* Create Form */}
      {showForm && (
        <Card>
          <CardHeader>
            <CardTitle>Create New Pricing Tier</CardTitle>
          </CardHeader>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <div>
              <label htmlFor="tier-name" className="mb-1 block text-pp-sm font-medium text-pp-fg-soft">
                Internal Name *
              </label>
              <Input
                id="tier-name"
                name="name"
                type="text"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value.toLowerCase().replace(/\s/g, '_') })}
                placeholder="e.g., starter"
                className="min-h-[44px] xl:min-h-0"
              />
            </div>
            <div>
              <label htmlFor="tier-display-name" className="mb-1 block text-pp-sm font-medium text-pp-fg-soft">
                Display Name *
              </label>
              <Input
                id="tier-display-name"
                name="displayName"
                type="text"
                value={formData.displayName}
                onChange={(e) => setFormData({ ...formData, displayName: e.target.value })}
                placeholder="e.g., Starter Plan"
                className="min-h-[44px] xl:min-h-0"
              />
            </div>
            <div>
              <label htmlFor="tier-sort-order" className="mb-1 block text-pp-sm font-medium text-pp-fg-soft">
                Sort Order
              </label>
              <Input
                id="tier-sort-order"
                name="sortOrder"
                type="number"
                value={String(formData.sortOrder)}
                onChange={(e) => setFormData({ ...formData, sortOrder: parseInt(e.target.value) || 0 })}
                className="min-h-[44px] xl:min-h-0"
              />
            </div>
            <div />
            <div>
              <label htmlFor="tier-price-monthly" className="mb-1 block text-pp-sm font-medium text-pp-fg-soft">
                Monthly Price ({PLATFORM_BILLING_CURRENCY})
              </label>
              <Input
                id="tier-price-monthly"
                name="priceMonthly"
                type="number"
                step="0.001"
                value={formData.priceMonthly}
                onChange={(e) => setFormData({ ...formData, priceMonthly: e.target.value })}
                placeholder="Leave blank for custom"
                className="min-h-[44px] xl:min-h-0"
              />
            </div>
            <div>
              <label htmlFor="tier-price-yearly" className="mb-1 block text-pp-sm font-medium text-pp-fg-soft">
                Yearly Price ({PLATFORM_BILLING_CURRENCY})
              </label>
              <Input
                id="tier-price-yearly"
                name="priceYearly"
                type="number"
                step="0.001"
                value={formData.priceYearly}
                onChange={(e) => setFormData({ ...formData, priceYearly: e.target.value })}
                placeholder="Auto or blank for custom"
                className="min-h-[44px] xl:min-h-0"
              />
            </div>
            <div>
              <label htmlFor="tier-max-database-gb" className="mb-1 block text-pp-sm font-medium text-pp-fg-soft">
                DB Storage (GB)
              </label>
              <Input
                id="tier-max-database-gb"
                name="maxDatabaseGB"
                type="number"
                step="0.1"
                value={formData.maxDatabaseGB}
                onChange={(e) => setFormData({ ...formData, maxDatabaseGB: e.target.value })}
                placeholder="e.g., 3"
                className="min-h-[44px] xl:min-h-0"
              />
            </div>
            <div>
              <label htmlFor="tier-max-file-storage-gb" className="mb-1 block text-pp-sm font-medium text-pp-fg-soft">
                File Storage (GB)
              </label>
              <Input
                id="tier-max-file-storage-gb"
                name="maxFileStorageGB"
                type="number"
                step="0.1"
                value={formData.maxFileStorageGB}
                onChange={(e) => setFormData({ ...formData, maxFileStorageGB: e.target.value })}
                placeholder="e.g., 2"
                className="min-h-[44px] xl:min-h-0"
              />
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              data-variant="primary"
              disabled={saving}
              className="min-h-[44px] xl:min-h-0"
              onClick={() => { void handleCreate() }}
            >
              {saving ? (
                <Loader2 className="size-[16px] animate-spin" aria-hidden="true" />
              ) : (
                <Plus className="size-[16px]" aria-hidden="true" />
              )}
              Create Tier
            </Button>
            <Button
              data-variant="secondary"
              className="min-h-[44px] xl:min-h-0"
              onClick={() => setShowForm(false)}
            >
              Cancel
            </Button>
          </div>
        </Card>
      )}

      {/* Tiers Table */}
      <Card className="overflow-hidden p-0">
        <div role="region" aria-label="Pricing tiers" tabIndex={0} className="relative overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-pp-accent">
        <table className="w-full">
          <thead>
            <tr>
              <th className={tableHeadClass}>Plan</th>
              <th className={cn(tableHeadClass, 'text-end')}>Monthly ({PLATFORM_BILLING_CURRENCY})</th>
              <th className={cn(tableHeadClass, 'text-end')}>Yearly ({PLATFORM_BILLING_CURRENCY})</th>
              <th className={tableHeadClass}>DB Storage</th>
              <th className={tableHeadClass}>File Storage</th>
              <th className={cn(tableHeadClass, 'text-end')}>Subscribers</th>
              <th className={tableHeadClass}>Status</th>
              <th className={cn(tableHeadClass, 'text-end')}>Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-pp-border">
            {tiers.map((tier) => (
              <tr key={tier.id} className={cn('transition-colors hover:bg-pp-surface-2', !tier.isActive ? 'opacity-50' : '')}>
                {editingId === tier.id ? (
                  // Edit Mode
                  <>
                    <td className={cn(tableCellClass, 'min-w-[160px]')}>
                      <Input
                        aria-label="Display Name"
                        type="text"
                        value={String(editData.displayName || '')}
                        onChange={(e) => setEditData({ ...editData, displayName: e.target.value })}
                        className="w-full min-h-[44px] xl:min-h-0"
                      />
                      <p className="mt-1 text-pp-xs text-pp-fg-muted">{tier.name}</p>
                    </td>
                    <td className={cn(tableCellClass, 'text-end')}>
                      <Input
                        aria-label="Monthly Price"
                        type="number"
                        step="0.001"
                        value={String(editData.priceMonthly || '')}
                        onChange={(e) => setEditData({ ...editData, priceMonthly: e.target.value })}
                        className="w-28 min-h-[44px] xl:min-h-0"
                      />
                    </td>
                    <td className={cn(tableCellClass, 'text-end')}>
                      <Input
                        aria-label="Yearly Price"
                        type="number"
                        step="0.001"
                        value={String(editData.priceYearly || '')}
                        onChange={(e) => setEditData({ ...editData, priceYearly: e.target.value })}
                        className="w-28 min-h-[44px] xl:min-h-0"
                      />
                    </td>
                    <td className={tableCellClass}>
                      <div className="flex items-center gap-1">
                        <Input
                          aria-label="DB Storage"
                          type="number"
                          step="0.1"
                          value={String(editData.maxDatabaseGB || '')}
                          onChange={(e) => setEditData({ ...editData, maxDatabaseGB: e.target.value })}
                          placeholder="GB"
                          className="w-20 min-h-[44px] xl:min-h-0"
                        />
                        <span className="text-pp-xs text-pp-fg-muted">GB</span>
                      </div>
                    </td>
                    <td className={tableCellClass}>
                      <div className="flex items-center gap-1">
                        <Input
                          aria-label="File Storage"
                          type="number"
                          step="0.1"
                          value={String(editData.maxFileStorageGB || '')}
                          onChange={(e) => setEditData({ ...editData, maxFileStorageGB: e.target.value })}
                          placeholder="GB"
                          className="w-20 min-h-[44px] xl:min-h-0"
                        />
                        <span className="text-pp-xs text-pp-fg-muted">GB</span>
                      </div>
                    </td>
                    <td className={cn(tableCellClass, 'text-end')}>
                      <div className="flex items-center justify-end gap-1.5">
                        <Users className="size-[16px] text-pp-fg-muted" aria-hidden="true" />
                        <span className="font-medium text-pp-fg tabular-nums">{tier.subscriberCount ?? 0}</span>
                      </div>
                    </td>
                    <td className={tableCellClass}>
                      <select
                        aria-label="Status"
                        value={editData.isActive ? 'active' : 'inactive'}
                        onChange={(e) => setEditData({ ...editData, isActive: e.target.value === 'active' })}
                        className="min-h-[44px] rounded-pp-md border border-pp-border bg-pp-surface px-2 py-1 text-pp-xs text-pp-fg md:text-pp-sm xl:min-h-0"
                      >
                        <option value="active">Active</option>
                        <option value="inactive">Inactive</option>
                      </select>
                    </td>
                    <td className={cn(tableCellClass, 'text-end')}>
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          data-variant="ghost"
                          aria-label="Save"
                          disabled={saving}
                          className="min-h-[44px] min-w-[44px] text-pp-success hover:bg-pp-success-soft xl:min-h-0 xl:min-w-0"
                          onClick={() => { void handleUpdate(tier.id) }}
                        >
                          {saving ? (
                            <Loader2 className="size-[16px] animate-spin" aria-hidden="true" />
                          ) : (
                            <Save className="size-[16px]" aria-hidden="true" />
                          )}
                        </Button>
                        <Button
                          data-variant="ghost"
                          aria-label="Cancel"
                          className="min-h-[44px] min-w-[44px] text-pp-fg-soft hover:bg-pp-surface-2 hover:text-pp-fg xl:min-h-0 xl:min-w-0"
                          onClick={cancelEditing}
                        >
                          <X className="size-[16px]" aria-hidden="true" />
                        </Button>
                      </div>
                    </td>
                  </>
                ) : (
                  // View Mode
                  <>
                    <td className={tableCellClass}>
                      <div>
                        <p className="font-medium text-pp-fg">{tier.displayName}</p>
                        <p className="text-pp-xs text-pp-fg-muted">{tier.name}</p>
                      </div>
                    </td>
                    <td className={cn(tableCellClass, 'text-end')}>
                      <p className="font-medium text-pp-fg tabular-nums">
                        {tier.priceMonthly != null ? formatCurrencyWithSymbol(Number(tier.priceMonthly), tier.currency) : <span className="text-pp-warning italic">Custom</span>}
                      </p>
                    </td>
                    <td className={cn(tableCellClass, 'text-end')}>
                      <p className="font-medium text-pp-fg tabular-nums">
                        {tier.priceYearly != null ? formatCurrencyWithSymbol(Number(tier.priceYearly), tier.currency) : <span className="text-pp-warning italic">Custom</span>}
                      </p>
                    </td>
                    <td className={tableCellClass}>
                      <div className="flex items-center gap-1.5">
                        <Database className="size-[16px] text-pp-info" aria-hidden="true" />
                        <span className="font-medium text-pp-fg">
                          {tier.maxDatabaseBytes ? formatBytes(tier.maxDatabaseBytes) : 'Unlimited'}
                        </span>
                      </div>
                    </td>
                    <td className={tableCellClass}>
                      <div className="flex items-center gap-1.5">
                        <HardDrive className="size-[16px] text-pp-success" aria-hidden="true" />
                        <span className="font-medium text-pp-fg">
                          {tier.maxFileStorageBytes ? formatBytes(tier.maxFileStorageBytes) : 'Unlimited'}
                        </span>
                      </div>
                    </td>
                    <td className={cn(tableCellClass, 'text-end')}>
                      <div className="flex items-center justify-end gap-1.5">
                        <Users className="size-[16px] text-pp-fg-muted" aria-hidden="true" />
                        <span className="font-medium text-pp-fg tabular-nums">{tier.subscriberCount ?? 0}</span>
                      </div>
                    </td>
                    <td className={tableCellClass}>
                      <Badge tone={tier.isActive ? 'success' : 'neutral'}>
                        {tier.isActive ? 'Active' : 'Inactive'}
                      </Badge>
                    </td>
                    <td className={cn(tableCellClass, 'text-end')}>
                      <div className="flex items-center justify-end gap-2">
                        <Button
                          data-variant="ghost"
                          aria-label="Edit"
                          title="Edit"
                          className="min-h-[44px] min-w-[44px] text-pp-fg-soft hover:bg-pp-surface-2 hover:text-pp-fg xl:min-h-0 xl:min-w-0"
                          onClick={() => startEditing(tier)}
                        >
                          <Edit2 className="size-[16px]" aria-hidden="true" />
                        </Button>
                        <Button
                          data-variant="secondary"
                          data-size="sm"
                          disabled={saving}
                          className="min-h-[44px] xl:min-h-0"
                          onClick={() => { void handleToggleActive(tier) }}
                        >
                          {tier.isActive ? 'Deactivate' : 'Activate'}
                        </Button>
                      </div>
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </Card>
    </div>
  )
}
