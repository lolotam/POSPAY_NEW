'use client'

import { useState, useCallback, useEffect } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import Link from 'next/link'
import { useRouter, useParams } from 'next/navigation'
import { Home, ChevronRight, ClipboardCheck, Save, Play, Send, CheckCircle, ArrowLeft, Ban } from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useRealtimeData } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatDate } from '@/lib/utils/date-format'
import { PageLoading } from '@/components/ui/loading-spinner'
import { DetailPageActions, type ActionConfig } from '@/components/ui/detail-page-actions'
import { CancellationReasonModal } from '@/components/modals'
import { DocumentCommentsAndActivity } from '@/components/ui/document-comments'

interface StockTakeItem {
  id: string
  itemId: string
  itemName: string
  itemSku: string | null
  binLocation: string | null
  expectedQuantity: string
  countedQuantity: string | null
  variance: string | null
  varianceValue: string | null
  costPrice: string
  countedBy: string | null
  countedAt: string | null
  notes: string | null
}

interface StockTakeDetail {
  id: string
  countNo: string
  warehouseId: string
  warehouseName: string | null
  status: string
  countType: string
  categoryName: string | null
  notes: string | null
  createdByName: string | null
  approvedBy: string | null
  approvedAt: string | null
  startedAt: string | null
  completedAt: string | null
  totalItems: number
  itemsCounted: number
  varianceCount: number
  totalVarianceValue: string
  cancellationReason: string | null
  createdAt: string
  updatedAt: string
  items: StockTakeItem[]
}

const statusConfig: Record<string, { label: string; color: string; bg: string }> = {
  draft: { label: 'Draft', color: 'text-pp-danger', bg: 'bg-pp-danger-soft border-pp-danger' },
  in_progress: { label: 'In Progress', color: 'text-pp-primary', bg: 'bg-pp-info-soft border-pp-primary' },
  pending_review: { label: 'Pending Review', color: 'text-pp-warning', bg: 'bg-pp-warning-soft border-pp-warning' },
  completed: { label: 'Completed', color: 'text-pp-success', bg: 'bg-pp-success-soft border-pp-success' },
  cancelled: { label: 'Cancelled', color: 'text-pp-fg-muted', bg: 'bg-pp-surface-2 border-pp-border' },
}

export default function StockTakeDetailPage() {
  const params = useParams()
  const id = params.id as string
  const router = useRouter()
  const { tenantSlug, currency } = useCompany()

  const [stockTake, setStockTake] = useState<StockTakeDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [counts, setCounts] = useState<Record<string, string>>({})
  const [hasChanges, setHasChanges] = useState(false)
  const [showCancelModal, setShowCancelModal] = useState(false)

  const fetchStockTake = useCallback(async () => {
    try {
      const res = await fetch(`/api/stock-takes/${id}`)
      if (res.ok) {
        const data = await res.json()
        setStockTake(data)
        // Initialize count values
        const initial: Record<string, string> = {}
        for (const item of data.items) {
          if (item.countedQuantity !== null) {
            initial[item.id] = item.countedQuantity
          }
        }
        setCounts(initial)
      } else {
        toast.error('Stock take not found')
        router.push(`/c/${tenantSlug}/stock-takes`)
      }
    } catch {
      toast.error('Error loading stock take')
    } finally {
      setLoading(false)
    }
  }, [id, router, tenantSlug])

  useEffect(() => { fetchStockTake() }, [fetchStockTake])
  useRealtimeData(fetchStockTake, { entityType: 'stock-take' })

  function handleCountChange(itemId: string, value: string) {
    setCounts(prev => ({ ...prev, [itemId]: value }))
    setHasChanges(true)
  }

  async function handleSaveCounts() {
    const updates = Object.entries(counts)
      .filter(([, val]) => val !== '')
      .map(([itemId, val]) => ({
        itemId,
        countedQuantity: parseFloat(val),
      }))

    if (updates.length === 0) {
      toast.error('No counts to save')
      return
    }

    setSaving(true)
    try {
      const res = await fetch(`/api/stock-takes/${id}/items`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: updates }),
      })
      if (res.ok) {
        toast.success('Counts saved')
        setHasChanges(false)
        fetchStockTake()
      } else {
        const err = await res.json()
        toast.error(err.error || 'Failed to save counts')
      }
    } catch {
      toast.error('Error saving counts')
    } finally {
      setSaving(false)
    }
  }

  async function handleStatusChange(newStatus: string) {
    setSaving(true)
    try {
      const res = await fetch(`/api/stock-takes/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus }),
      })
      if (res.ok) {
        toast.success(`Status updated to ${statusConfig[newStatus]?.label || newStatus}`)
        fetchStockTake()
      } else {
        const err = await res.json()
        toast.error(err.error || 'Failed to update status')
      }
    } catch {
      toast.error('Error updating status')
    } finally {
      setSaving(false)
    }
  }

  async function handleComplete() {
    const res = await fetch(`/api/stock-takes/${id}/complete`, {
      method: 'POST',
    })
    if (res.ok) {
      const result = await res.json()
      toast.success(result.message)
      fetchStockTake()
    } else {
      const err = await res.json()
      toast.error(err.error || 'Failed to complete stock take')
    }
  }

  async function handleCancel(reason: string) {
    setSaving(true)
    try {
      const res = await fetch(`/api/stock-takes/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'cancelled', cancellationReason: reason }),
      })
      if (res.ok) {
        toast.success('Stock take cancelled')
        setShowCancelModal(false)
        fetchStockTake()
      } else {
        const err = await res.json()
        toast.error(err.error || 'Failed to cancel')
      }
    } catch {
      toast.error('Error cancelling stock take')
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <PageLoading />
  if (!stockTake) return null

  const status = statusConfig[stockTake.status] || statusConfig.draft
  const isEditable = ['draft', 'in_progress'].includes(stockTake.status)
  const progress = stockTake.totalItems > 0 ? Math.round((stockTake.itemsCounted / stockTake.totalItems) * 100) : 0

  return (
    <div className="space-y-4 p-4 max-w-7xl mx-auto">
      {/* Breadcrumb */}
      <div className="text-sm text-pp-fg-muted flex items-center gap-2">
        <Link href={`/c/${tenantSlug}/dashboard`} aria-label="Dashboard" className="hover:text-pp-primary inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0"><Home size={14} /></Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <Link href={`/c/${tenantSlug}/stock-takes`} className="hover:text-pp-primary inline-flex items-center min-h-[44px] xl:min-h-0">Stock Takes</Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <span><bdi dir="ltr">{stockTake.countNo}</bdi></span>
      </div>

      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Button
            variant="ghost"
            onClick={() => router.push(`/c/${tenantSlug}/stock-takes`)}
            aria-label="Back to stock takes"
            className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1 hover:bg-pp-surface-2 dark:hover:bg-pp-surface-2 rounded hover:text-pp-fg dark:hover:text-pp-fg"
          >
            <ArrowLeft size={18} className="text-pp-fg-muted rtl:-scale-x-100" />
          </Button>
          <div className="p-2 bg-pp-info-soft rounded">
            <ClipboardCheck size={20} className="text-pp-info" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-xl font-bold text-pp-fg"><bdi dir="ltr">{stockTake.countNo}</bdi></h1>
              <span className={`text-xs px-2 py-0.5 rounded-full border ${status.bg} ${status.color}`}>{status.label}</span>
            </div>
            <p className="text-sm text-pp-fg-muted">{stockTake.warehouseName} &bull; {stockTake.countType} count</p>
          </div>
        </div>
        <div className="flex items-center gap-2" />

      </div>

      {/* Progress Bar */}
      <div className="bg-pp-surface rounded border border-pp-border p-4">
        <div className="flex items-center justify-between mb-2">
          <span className="text-sm font-medium text-pp-fg-soft">Counting Progress</span>
          <span className="text-sm text-pp-fg-muted">{stockTake.itemsCounted} / {stockTake.totalItems} items ({progress}%)</span>
        </div>
        <div className="w-full bg-pp-surface-3 rounded-full h-2">
          <div className="bg-pp-info h-2 rounded-full transition-all" style={{ width: `${progress}%` }} />
        </div>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 mt-3 text-xs text-pp-fg-muted">
          {stockTake.varianceCount > 0 && (
            <span className="text-pp-warning">
              {stockTake.varianceCount} variance(s) &bull; <bdi>{displayMoney(parseFloat(stockTake.totalVarianceValue), currency, { symbol: true })}</bdi> value
            </span>
          )}
          {stockTake.startedAt && <span>Started: {formatDate(stockTake.startedAt)}</span>}
          {stockTake.completedAt && <span>Completed: {formatDate(stockTake.completedAt)}</span>}
        </div>
      </div>

      {/* Items Table */}
      <div className="bg-pp-surface rounded border border-pp-border">
        <div className="overflow-x-auto list-container-xl">
          <table className="w-full text-xs md:text-sm">
            <thead className="table-sticky-header bg-pp-surface-2">
              <tr className="border-b border-pp-border">
                <th className="text-start px-4 py-3 text-xs font-medium text-pp-fg-muted uppercase">Item</th>
                <th className="text-start px-4 py-3 text-xs font-medium text-pp-fg-muted uppercase">SKU</th>
                <th className="text-start px-4 py-3 text-xs font-medium text-pp-fg-muted uppercase">Bin</th>
                <th className="text-end px-4 py-3 text-xs font-medium text-pp-fg-muted uppercase">Expected</th>
                <th className="text-end px-4 py-3 text-xs font-medium text-pp-fg-muted uppercase w-32">Counted</th>
                <th className="text-end px-4 py-3 text-xs font-medium text-pp-fg-muted uppercase">Variance</th>
                <th className="text-end px-4 py-3 text-xs font-medium text-pp-fg-muted uppercase">Cost Price</th>
                <th className="text-end px-4 py-3 text-xs font-medium text-pp-fg-muted uppercase">Value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pp-border">
              {stockTake.items.map((item) => {
                const countVal = counts[item.id] ?? (item.countedQuantity || '')
                const expectedQty = parseFloat(item.expectedQuantity)
                const countedQty = countVal !== '' ? parseFloat(countVal) : null
                const variance = countedQty !== null ? countedQty - expectedQty : null
                const costPrice = parseFloat(item.costPrice || '0')
                const varianceValue = variance !== null ? variance * costPrice : null

                return (
                  <tr key={item.id} className={`${variance !== null && variance !== 0 ? 'bg-pp-warning-soft/50' : ''}`}>
                    <td className="px-4 py-2 font-medium text-pp-fg">{item.itemName}</td>
                    <td className="px-4 py-2 text-pp-fg-muted">{item.itemSku ? <bdi dir="ltr">{item.itemSku}</bdi> : '-'}</td>
                    <td className="px-4 py-2 text-pp-fg-muted">{item.binLocation ? <bdi dir="ltr">{item.binLocation}</bdi> : '-'}</td>
                    <td className="px-4 py-2 text-end text-pp-fg-soft">{expectedQty}</td>
                    <td className="px-4 py-2 text-end">
                      {isEditable ? (
                        <Input
                          type="number"
                          min="0"
                          step="1"
                          value={countVal}
                          onChange={(e) => handleCountChange(item.id, e.target.value)}
                          aria-label={`Counted quantity for ${item.itemName}`}
                          className="h-auto min-h-[44px] xl:min-h-0 w-24 text-end border-pp-border rounded px-2 py-1 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-primary dark:bg-pp-surface placeholder:text-pp-fg-muted"
                          placeholder="--"
                        />
                      ) : (
                        <span className="text-pp-fg">{item.countedQuantity !== null ? parseFloat(item.countedQuantity) : '--'}</span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-end">
                      {variance !== null ? (
                        <span className={variance > 0 ? 'text-pp-success' : variance < 0 ? 'text-pp-danger' : 'text-pp-fg-muted'}>
                          {variance > 0 ? '+' : ''}{variance}
                        </span>
                      ) : (
                        <span className="text-pp-fg-muted">--</span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-end text-pp-fg-soft">
                      {costPrice > 0 ? displayMoney(costPrice, currency, { symbol: true }) : <span className="text-pp-fg-muted">--</span>}
                    </td>
                    <td className="px-4 py-2 text-end">
                      {varianceValue !== null ? (
                        <span className={varianceValue > 0 ? 'text-pp-success' : varianceValue < 0 ? 'text-pp-danger' : 'text-pp-fg-muted'}>
                          {displayMoney(varianceValue, currency, { symbol: true })}
                        </span>
                      ) : (
                        <span className="text-pp-fg-muted">--</span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Cancellation Reason */}
      {stockTake.status === 'cancelled' && stockTake.cancellationReason && (
        <div className="bg-pp-danger-soft border border-pp-danger rounded p-4">
          <h3 className="text-sm font-semibold text-pp-danger mb-1">Cancellation Reason</h3>
          <p className="text-sm text-pp-danger">{stockTake.cancellationReason}</p>
        </div>
      )}

      {/* Comments & Activity */}
      <DocumentCommentsAndActivity
        documentType="stock_take"
        documentId={id}
        entityType="stock-take"
      />

      <DetailPageActions actions={(() => {
        const a: ActionConfig[] = []
        if (isEditable && hasChanges) {
          a.push({
            key: 'save',
            label: 'Save Counts',
            icon: <Save size={14} />,
            variant: 'primary',
            loading: saving,
            onClick: handleSaveCounts,
          })
        }
        if (stockTake.status === 'draft') {
          a.push({
            key: 'start',
            label: 'Start Counting',
            icon: <Play size={14} />,
            variant: 'primary',
            loading: saving,
            onClick: () => handleStatusChange('in_progress'),
          })
        }
        if (stockTake.status === 'in_progress') {
          a.push({
            key: 'submit',
            label: 'Submit for Review',
            icon: <Send size={14} />,
            variant: 'warning',
            onClick: () => handleStatusChange('pending_review'),
            confirmation: {
              title: 'Submit for Review',
              message: 'Submit this stock take for review? Make sure all counts have been recorded.',
              variant: 'warning',
            },
          })
        }
        if (['draft', 'in_progress'].includes(stockTake.status)) {
          a.push({
            key: 'cancel',
            label: 'Cancel',
            icon: <Ban size={14} />,
            variant: 'danger',
            onClick: () => setShowCancelModal(true),
          })
        }
        if (stockTake.status === 'pending_review') {
          a.push({
            key: 'complete',
            label: 'Approve & Reconcile',
            icon: <CheckCircle size={14} />,
            variant: 'success',
            onClick: handleComplete,
            confirmation: {
              title: 'Approve & Reconcile Stock',
              message: 'This will adjust stock levels for all items with variance. This action cannot be undone.',
              variant: 'success',
            },
          })
        }
        return a
      })()} />

      <CancellationReasonModal
        isOpen={showCancelModal}
        onClose={() => setShowCancelModal(false)}
        onConfirm={handleCancel}
        title="Cancel Stock Take"
        itemName={`Stock Take ${stockTake.countNo}`}
        processing={saving}
      />
    </div>
  )
}
