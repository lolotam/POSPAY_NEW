'use client'

import { useState, useCallback, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { builtinReasonKey } from '@/components/modals/cancellation-reasons'
import { compareMoney, mulMoney, roundDecimal } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import Link from 'next/link'
import { useRouter, useParams } from 'next/navigation'
import { Home, ChevronRight, ClipboardCheck, Save, Play, Send, CheckCircle, ArrowLeft, Ban } from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useRealtimeData } from '@/hooks'
import { useFormatting } from '@/hooks/useFormatting'
import { toast } from '@/components/ui/toast'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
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


export default function StockTakeDetailPage() {
  const t = useTranslations('inventory')
  const tSales = useTranslations('sales')
  const tUi = useTranslations('ui')
  const tCommon = useTranslations('common')
  const tLayout = useTranslations('layout')
  const params = useParams()
  const id = params.id as string
  const router = useRouter()
  const { tenantSlug, currency } = useCompany()
  // The days and the money of the screen are the text of the shared
  // formatting layer: the language of the screen, the pattern of the company
  // and the currency of the company decide what a person reads.
  const formatting = useFormatting()

  const [stockTake, setStockTake] = useState<StockTakeDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [counts, setCounts] = useState<Record<string, string>>({})
  const [hasChanges, setHasChanges] = useState(false)
  const [showCancelModal, setShowCancelModal] = useState(false)

  const statusConfig: Record<string, { label: string; color: string; bg: string }> = {
    draft: { label: tUi('status.draft'), color: 'text-pp-danger', bg: 'bg-pp-danger-soft border-pp-danger' },
    in_progress: { label: tUi('status.inProgress'), color: 'text-pp-primary', bg: 'bg-pp-info-soft border-pp-primary' },
    pending_review: { label: t('common.statuses.pendingReview'), color: 'text-pp-warning', bg: 'bg-pp-warning-soft border-pp-warning' },
    completed: { label: tUi('status.completed'), color: 'text-pp-success', bg: 'bg-pp-success-soft border-pp-success' },
    cancelled: { label: tUi('status.cancelled'), color: 'text-pp-fg-muted', bg: 'bg-pp-surface-2 border-pp-border' },
  }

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
        toast.error(t('stockTakes.detail.notFound'))
        router.push(`/c/${tenantSlug}/stock-takes`)
      }
    } catch {
      toast.error(t('stockTakes.detail.loadError'))
    } finally {
      setLoading(false)
    }
  }, [id, router, tenantSlug, t])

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
      toast.error(t('stockTakes.detail.noCounts'))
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
        toast.success(t('stockTakes.detail.countsSaved'))
        setHasChanges(false)
        fetchStockTake()
      } else {
        const err = await res.json()
        toast.error(err.error || t('stockTakes.detail.saveFailed'))
      }
    } catch {
      toast.error(t('stockTakes.detail.saveError'))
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
        toast.success(t('stockTakes.detail.statusUpdated', { status: statusConfig[newStatus]?.label || newStatus }))
        fetchStockTake()
      } else {
        const err = await res.json()
        toast.error(err.error || t('stockTakes.detail.updateStatusFailed'))
      }
    } catch {
      toast.error(t('stockTakes.detail.updateStatusError'))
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
      // The count comes from the server; the sentence is written here so it
      // follows the language of the screen.
      toast.success(typeof result.adjustmentCount === 'number'
        ? t('stockTakes.detail.completed', { count: result.adjustmentCount })
        : result.message)
      fetchStockTake()
    } else {
      const err = await res.json()
      toast.error(err.error || t('stockTakes.detail.completeFailed'))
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
        toast.success(t('stockTakes.detail.cancelled'))
        setShowCancelModal(false)
        fetchStockTake()
      } else {
        const err = await res.json()
        toast.error(err.error || t('stockTakes.detail.cancelFailed'))
      }
    } catch {
      toast.error(t('stockTakes.detail.cancelError'))
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <PageLoading />
  if (!stockTake) return null

  const cancellationReasonKey = builtinReasonKey(stockTake.cancellationReason)

  const status = statusConfig[stockTake.status] || statusConfig.draft
  const isEditable = ['draft', 'in_progress'].includes(stockTake.status)
  const progress = stockTake.totalItems > 0 ? Math.round((stockTake.itemsCounted / stockTake.totalItems) * 100) : 0

  return (
    <div className="space-y-4 p-4 max-w-7xl mx-auto">
      {/* Breadcrumb */}
      <div className="text-sm text-pp-fg-muted flex items-center gap-2">
        <Link href={`/c/${tenantSlug}/dashboard`} aria-label={tLayout('listPage.dashboard')} className="hover:text-pp-primary inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0"><Home size={14} /></Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <Link href={`/c/${tenantSlug}/stock-takes`} className="hover:text-pp-primary inline-flex items-center min-h-[44px] xl:min-h-0">{t('stockTakes.list.title')}</Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <span><bdi dir="ltr">{stockTake.countNo}</bdi></span>
      </div>

      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Button
            variant="ghost"
            onClick={() => router.push(`/c/${tenantSlug}/stock-takes`)}
            aria-label={t('stockTakes.detail.backLabel')}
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
            <p className="text-sm text-pp-fg-muted">{stockTake.warehouseName} &bull; {stockTake.countType} {t('stockTakes.detail.countWord')}</p>
          </div>
        </div>
        <div className="flex items-center gap-2" />

      </div>

      {/* Progress Bar */}
      <div className="bg-pp-surface rounded border border-pp-border p-4">
        <div className="flex items-center justify-between mb-2">
          <span className="text-sm font-medium text-pp-fg-soft">{t('stockTakes.detail.countingProgress')}</span>
          <span className="text-sm text-pp-fg-muted">{t('stockTakes.detail.progressItems', { counted: formatting.formatCount(stockTake.itemsCounted), total: formatting.formatCount(stockTake.totalItems), progress })}</span>
        </div>
        <div className="w-full bg-pp-surface-3 rounded-full h-2">
          <div className="bg-pp-info h-2 rounded-full transition-all" style={{ width: `${progress}%` }} />
        </div>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 mt-3 text-xs text-pp-fg-muted">
          {stockTake.varianceCount > 0 && (
            <span className="text-pp-warning">
              {t('stockTakes.detail.varianceSummary', { count: stockTake.varianceCount, countText: String(stockTake.varianceCount) })} &bull; <bdi>{formatting.formatMoney(stockTake.totalVarianceValue, { symbol: true, currency })}</bdi> {t('stockTakes.detail.varianceValue')}
            </span>
          )}
          {stockTake.startedAt && <span>{t('stockTakes.detail.started')} {formatting.formatCivilDate(stockTake.startedAt)}</span>}
          {stockTake.completedAt && <span>{t('stockTakes.detail.completed')} {formatting.formatCivilDate(stockTake.completedAt)}</span>}
        </div>
      </div>

      {/* Items Table */}
      <div className="bg-pp-surface rounded border border-pp-border">
        <div className="overflow-x-auto list-container-xl">
          <table className="w-full text-xs md:text-sm">
            <thead className="table-sticky-header bg-pp-surface-2">
              <tr className="border-b border-pp-border">
                <th className="text-start px-4 py-3 text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase">{t('common.item')}</th>
                <th className="text-start px-4 py-3 text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase">{t('common.sku')}</th>
                <th className="text-start px-4 py-3 text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase">{t('stockTakes.detail.columnBin')}</th>
                <th className="text-end px-4 py-3 text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase">{t('common.expected')}</th>
                <th className="text-end px-4 py-3 text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase w-32">{t('stockTakes.detail.columnCounted')}</th>
                <th className="text-end px-4 py-3 text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase">{t('common.variance')}</th>
                <th className="text-end px-4 py-3 text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase">{t('stockTakes.detail.columnCostPrice')}</th>
                <th className="text-end px-4 py-3 text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase">{t('common.value')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pp-border">
              {stockTake.items.map((item) => {
                const countVal = counts[item.id] ?? (item.countedQuantity || '')
                const expectedQty = parseFloat(item.expectedQuantity)
                const countedQty = countVal !== '' ? parseFloat(countVal) : null
                // The difference of two floats is written at the three decimals of the
                // column, so no float noise reaches the money module.
                const variance = countedQty !== null ? Number((countedQty - expectedQty).toFixed(3)) : null
                const costPrice = parseFloat(item.costPrice || '0')
                // The value of a variance is money. The server multiplies the
                // difference of the quantity by the cost of the item, and it
                // writes the cost at the decimals of the currency before it
                // multiplies it. The screen multiplies it the same way, so
                // the screen and the server read one number.
                // A count that has not been edited shows the value the record
                // carries: it is what was posted, whatever the rule was when
                // it was written.
                const varianceValue =
                  variance !== null && item.varianceValue !== null && countVal === item.countedQuantity
                    ? moneyText(item.varianceValue, currency)
                    : variance !== null
                    ? mulMoney(variance, moneyText(item.costPrice || '0', currency), currency)
                    : null
                // The quantity of the row is written at the scale of the
                // column of the quantity, which is the scale the server
                // stores it at.
                const varianceText = variance !== null ? roundDecimal(variance, 3) : null
                const varianceIsPositive = variance !== null && variance > 0
                const varianceIsNegative = variance !== null && variance < 0

                return (
                  <tr key={item.id} className={`${varianceIsPositive || varianceIsNegative ? 'bg-pp-warning-soft/50' : ''}`}>
                    <td className="px-4 py-2 text-[12px] md:text-sm whitespace-nowrap font-medium text-pp-fg">{item.itemName}</td>
                    <td className="px-4 py-2 text-[12px] md:text-sm whitespace-nowrap text-pp-fg-muted">{item.itemSku ? <bdi dir="ltr">{item.itemSku}</bdi> : '-'}</td>
                    <td className="px-4 py-2 text-[12px] md:text-sm whitespace-nowrap text-pp-fg-muted">{item.binLocation ? <bdi dir="ltr">{item.binLocation}</bdi> : '-'}</td>
                    <td className="px-4 py-2 text-end text-[12px] md:text-sm whitespace-nowrap text-pp-fg-soft">{formatting.formatQuantity(item.expectedQuantity)}</td>
                    <td className="px-4 py-2 text-end text-[12px] md:text-sm whitespace-nowrap">
                      {isEditable ? (
                        <Input
                          type="number"
                          min="0"
                          step="1"
                          value={countVal}
                          onChange={(e) => handleCountChange(item.id, e.target.value)}
                          aria-label={t('stockTakes.detail.countedQtyLabel', { name: item.itemName })}
                          className="h-auto min-h-[44px] xl:min-h-0 w-24 text-end border-pp-border rounded px-2 py-1 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-primary dark:bg-pp-surface placeholder:text-pp-fg-muted"
                          placeholder="--"
                        />
                      ) : (
                        <span className="text-pp-fg">{item.countedQuantity !== null ? formatting.formatQuantity(item.countedQuantity) : '--'}</span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-end text-[12px] md:text-sm whitespace-nowrap">
                      {varianceText !== null ? (
                        <span className={varianceIsNegative ? 'text-pp-danger' : varianceIsPositive ? 'text-pp-success' : 'text-pp-fg-muted'}>
                          {varianceIsPositive ? '+' : ''}{formatting.formatQuantity(varianceText)}
                        </span>
                      ) : (
                        <span className="text-pp-fg-muted">--</span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-end text-[12px] md:text-sm whitespace-nowrap text-pp-fg-soft">
                      {costPrice > 0 ? formatting.formatMoney(item.costPrice, { symbol: true, currency }) : <span className="text-pp-fg-muted">--</span>}
                    </td>
                    <td className="px-4 py-2 text-end text-[12px] md:text-sm whitespace-nowrap">
                      {varianceValue !== null ? (
                        <span className={compareMoney(varianceValue, '0', currency) > 0 ? 'text-pp-success' : compareMoney(varianceValue, '0', currency) < 0 ? 'text-pp-danger' : 'text-pp-fg-muted'}>
                          {formatting.formatMoney(varianceValue, { symbol: true, currency })}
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
          <h3 className="text-sm font-semibold text-pp-danger mb-1">{t('stockTakes.detail.cancellationReason')}</h3>
          <p className="text-sm text-pp-danger">{cancellationReasonKey ? tSales(cancellationReasonKey) : stockTake.cancellationReason}</p>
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
            label: t('stockTakes.detail.saveCounts'),
            icon: <Save size={14} />,
            variant: 'primary',
            loading: saving,
            onClick: handleSaveCounts,
          })
        }
        if (stockTake.status === 'draft') {
          a.push({
            key: 'start',
            label: t('stockTakes.detail.startCounting'),
            icon: <Play size={14} />,
            variant: 'primary',
            loading: saving,
            onClick: () => handleStatusChange('in_progress'),
          })
        }
        if (stockTake.status === 'in_progress') {
          a.push({
            key: 'submit',
            label: t('stockTakes.detail.submitForReview'),
            icon: <Send size={14} />,
            variant: 'warning',
            onClick: () => handleStatusChange('pending_review'),
            confirmation: {
              title: t('stockTakes.detail.confirmSubmitTitle'),
              message: t('stockTakes.detail.confirmSubmitMessage'),
              variant: 'warning',
            },
          })
        }
        if (['draft', 'in_progress'].includes(stockTake.status)) {
          a.push({
            key: 'cancel',
            label: tCommon('cancel'),
            icon: <Ban size={14} />,
            variant: 'danger',
            onClick: () => setShowCancelModal(true),
          })
        }
        if (stockTake.status === 'pending_review') {
          a.push({
            key: 'complete',
            label: t('stockTakes.detail.approveReconcile'),
            icon: <CheckCircle size={14} />,
            variant: 'success',
            onClick: handleComplete,
            confirmation: {
              title: t('stockTakes.detail.confirmApproveTitle'),
              message: t('stockTakes.detail.confirmApproveMessage'),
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
        title={t('stockTakes.detail.cancelTitle')}
        itemName={t('stockTakes.detail.cancelItemName', { countNo: stockTake.countNo })}
        builtinSet="stock_take"

        processing={saving}
      />
    </div>
  )
}
