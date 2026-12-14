'use client'

import { useTranslations } from 'next-intl'
import { tradeInConditionKeys, enumLabel } from '../_components/dealership-labels'
import { useFormatting } from '@/hooks/useFormatting'

import { useState } from 'react'
import { useCurrency } from '@/hooks/useCurrency'
import { Plus, Pencil, Trash2 } from 'lucide-react'
import { TradeInFormModal } from '@/components/modals/TradeInFormModal'
import { PageLoading } from '@/components/ui/loading-spinner'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { toast } from '@/components/ui/toast'
import { usePaginatedData } from '@/hooks'
import { Pagination } from '@/components/ui/pagination'

interface TradeIn {
  id: string
  make: string
  model: string
  year: number | null
  vin: string | null
  mileage: number | null
  condition: string
  color: string | null
  appraisalValue: string | null
  tradeInAllowance: string | null
  status: string
  conditionNotes: string | null
  createdAt: string
}

const statusColors: Record<string, string> = {
  pending: 'bg-pp-warning-soft text-pp-warning',
  appraised: 'bg-pp-info-soft text-pp-info',
  accepted: 'bg-pp-success-soft text-pp-success',
  rejected: 'bg-pp-danger-soft text-pp-danger',
  completed: 'bg-pp-surface-2 text-pp-fg-soft',
}

const statusLabels = {
  added_to_inventory: 'tradeIns.addedToInventory',
  pending: 'shared.pending',
  appraised: 'tradeIns.appraised',
  accepted: 'tradeIns.accepted',
  rejected: 'tradeIns.rejected',
  completed: 'shared.completed',
} as const

export default function TradeInsPage() {
  const t = useTranslations('dealership')
  const formatting = useFormatting()
  const { currency } = useCurrency()
  const [statusFilter, setStatusFilter] = useState<string>('all')

  // Modal states
  const [showFormModal, setShowFormModal] = useState(false)
  const [editingItem, setEditingItem] = useState<TradeIn | null>(null)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)

  const {
    data: tradeIns,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<TradeIn>({
    endpoint: '/api/trade-ins',
    entityType: 'trade-in',
    storageKey: 'trade-ins-page-size',
    additionalParams: {
      ...(statusFilter !== 'all' && { status: statusFilter }),
    },
  })

  async function handleDelete() {
    if (!deleteId) return
    setDeleting(true)
    try {
      const res = await fetch(`/api/trade-ins/${deleteId}`, { method: 'DELETE' })
      if (res.ok) {
        refresh()
        toast.success(t('tradeIns.tradeInValuationDeleted'))
      } else {
        toast.error(t('tradeIns.failedToDeleteTradeInValuation'))
      }
    } catch (error) {
      console.error('Error deleting trade-in:', error)
      toast.error(t('tradeIns.errorDeletingTradeInValuation'))
    } finally {
      setDeleting(false)
      setDeleteId(null)
    }
  }

  function handleEdit(item: TradeIn) {
    setEditingItem(item)
    setShowFormModal(true)
  }

  function handleAdd() {
    setEditingItem(null)
    setShowFormModal(true)
  }

  if (loading && tradeIns.length === 0) {
    return <PageLoading text={t('tradeIns.loadingTradeInValuations')} />
  }

  const statusTabs = [
    { key: 'all', label: t('shared.all') },
    { key: 'pending', label: t('shared.pending') },
    { key: 'appraised', label: t('tradeIns.appraised') },
    { key: 'accepted', label: t('tradeIns.accepted') },
    { key: 'rejected', label: t('tradeIns.rejected') },
  ]

  return (
    <ListPageLayout
      module={t('shared.module')}
      moduleHref="/dealership/inventory"
      title={t('tradeIns.title')}
      actionContent={
        <button
          onClick={handleAdd}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
        >
          <Plus size={16} />
          {t('tradeIns.newValuation')}
        </button>
      }
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('tradeIns.makeModelVin')}
    >
      {/* Filter Tabs */}
      <div className="px-4 pb-2">
        <div className="flex gap-1 border-b border-pp-border overflow-x-auto">
          {statusTabs.map((tab) => (
            <button
              key={tab.key}
              onClick={() => {
                setStatusFilter(tab.key)
                setPage(1)
              }}
              className={`min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium border-b-2 transition whitespace-nowrap ${
                statusFilter === tab.key
                  ? 'border-pp-accent text-pp-accent'
                  : 'border-transparent text-pp-fg-muted hover:text-pp-fg-soft'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto mx-4">
        <table className="w-full text-xs sm:text-sm">
          <caption className="sr-only">{t('tradeIns.tradeInValuationsList')}</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.vehicle')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.vin')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.mileage')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.condition')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('tradeIns.appraisalValue')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('tradeIns.tradeInAllowance')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.status')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {tradeIns.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-pp-fg-muted">
                  {search ? t('tradeIns.noTradeInsMatchYourSearch') : t('tradeIns.noTradeInValuationsYet')}
                </td>
              </tr>
            ) : (
              tradeIns.map((ti) => (
                <tr key={ti.id} className="border-t border-pp-border hover:bg-pp-surface-2">
                  <td className="px-4 py-3">
                    <div className="font-medium text-pp-fg">
                      {ti.make} {ti.model}
                    </div>
                    <div className="text-xs text-pp-fg-muted">
                      {ti.year || '-'}{ti.color ? ` - ${ti.color}` : ''}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-pp-fg-muted font-mono text-xs sm:text-sm">
                    {ti.vin ? <bdi dir="ltr">{`...${ti.vin.slice(-6)}`}</bdi> : '-'}
                  </td>
                  <td className="px-4 py-3 text-end text-pp-fg-muted tabular-nums">
                    {ti.mileage != null ? formatting.formatCount(ti.mileage) : '-'}
                  </td>
                  <td className="px-4 py-3">
                    <span className="capitalize text-pp-fg-soft">{ti.condition ? enumLabel(t, tradeInConditionKeys, ti.condition) : ti.condition}</span>
                  </td>
                  <td className="px-4 py-3 text-end font-medium text-pp-fg tabular-nums">
                    {ti.appraisalValue ? <bdi dir="ltr">{formatting.formatMoney(ti.appraisalValue, { currency, symbol: false })}</bdi> : '-'}
                  </td>
                  <td className="px-4 py-3 text-end font-medium text-pp-success tabular-nums">
                    {ti.tradeInAllowance ? <bdi dir="ltr">{formatting.formatMoney(ti.tradeInAllowance, { currency, symbol: false })}</bdi> : '-'}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${statusColors[ti.status] || 'bg-pp-surface-2 text-pp-fg-soft'}`}>
                      {enumLabel(t, statusLabels, ti.status)}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-end">
                    <button
                      onClick={() => handleEdit(ti)}
                      aria-label={t('tradeIns.editTradeInFor', { name: ti.make, model: ti.model })}
                      className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-accent hover:bg-pp-accent-soft rounded"
                    >
                      <Pencil size={18} />
                    </button>
                    <button
                      onClick={() => setDeleteId(ti.id)}
                      aria-label={t('tradeIns.deleteTradeInFor', { name: ti.make, model: ti.model })}
                      className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-danger hover:bg-pp-danger-soft rounded ms-2"
                    >
                      <Trash2 size={18} />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>

        <Pagination
          page={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          totalPages={pagination.totalPages}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          className="border-t border-pp-border px-4 pagination-sticky"
        />
      </div>

      {/* Form Modal */}
      <TradeInFormModal
        isOpen={showFormModal}
        onClose={() => {
          setShowFormModal(false)
          setEditingItem(null)
        }}
        onSuccess={refresh}
        editItem={editingItem}
      />

      {/* Delete Confirm */}
      <ConfirmModal
        isOpen={!!deleteId}
        onClose={() => setDeleteId(null)}
        onConfirm={handleDelete}
        title={t('tradeIns.deleteTradeInValuation')}
        message={t('tradeIns.areYouSureYouWantToDelete')}
        confirmText={t('shared.delete')}
        variant="danger"
        processing={deleting}
      />
    </ListPageLayout>
  )
}
