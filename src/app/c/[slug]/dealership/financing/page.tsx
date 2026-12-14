'use client'

import { useTranslations } from 'next-intl'
import { enumLabel } from '../_components/dealership-labels'
import { useFormatting } from '@/hooks/useFormatting'

import { useState } from 'react'
import { Plus, Pencil, Trash2, Building2 } from 'lucide-react'
import { FinancingOptionFormModal } from '@/components/modals/FinancingOptionFormModal'
import { PageLoading } from '@/components/ui/loading-spinner'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { toast } from '@/components/ui/toast'
import { usePaginatedData } from '@/hooks'
import { Pagination } from '@/components/ui/pagination'

interface FinancingOption {
  id: string
  lenderName: string
  contactInfo: string | null
  loanType: string
  minAmount: string | null
  maxAmount: string | null
  minTermMonths: number | null
  maxTermMonths: number | null
  interestRateMin: string | null
  interestRateMax: string | null
  isActive: boolean
  notes: string | null
  createdAt: string
}

const loanTypeLabels = {
  new: 'financing.legacyNewVehicle',
  used: 'financing.legacyUsedVehicle',
  new_vehicle: 'financing.newVehicle',
  used_vehicle: 'financing.usedVehicle',
  refinance: 'financing.refinance',
  lease: 'financing.lease',
  balloon: 'financing.balloon',
} as const

export default function FinancingOptionsPage() {
  const t = useTranslations('dealership')
  const formatting = useFormatting()
  // Modal states
  const [showFormModal, setShowFormModal] = useState(false)
  const [editingItem, setEditingItem] = useState<FinancingOption | null>(null)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)

  const {
    data: options,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<FinancingOption>({
    endpoint: '/api/financing-options',
    entityType: 'financing-option',
    storageKey: 'financing-options-page-size',
  })

  async function handleDelete() {
    if (!deleteId) return
    setDeleting(true)
    try {
      const res = await fetch(`/api/financing-options/${deleteId}`, { method: 'DELETE' })
      if (res.ok) {
        refresh()
        toast.success(t('financing.financingOptionDeleted'))
      } else {
        toast.error(t('financing.failedToDeleteFinancingOption'))
      }
    } catch (error) {
      console.error('Error deleting financing option:', error)
      toast.error(t('financing.errorDeletingFinancingOption'))
    } finally {
      setDeleting(false)
      setDeleteId(null)
    }
  }

  function handleEdit(item: FinancingOption) {
    setEditingItem(item)
    setShowFormModal(true)
  }

  function handleAdd() {
    setEditingItem(null)
    setShowFormModal(true)
  }

  if (loading && options.length === 0) {
    return <PageLoading text={t('financing.loadingFinancingOptions')} />
  }

  return (
    <ListPageLayout
      module={t('shared.module')}
      moduleHref="/dealership/inventory"
      title={t('financing.title')}
      actionContent={
        <button
          onClick={handleAdd}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
        >
          <Plus size={16} />
          {t('financing.addLender')}
        </button>
      }
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('financing.lenderName')}
    >
      {/* Table */}
      <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto mx-4">
        <table className="w-full text-xs sm:text-sm">
          <caption className="sr-only">{t('financing.financingOptionsList')}</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('financing.lender')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('financing.loanType')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('financing.rateRange')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('financing.termRange')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('financing.amountRange')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.status')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {options.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-pp-fg-muted">
                  {search ? t('financing.noFinancingOptionsMatchYourSearch') : t('financing.noFinancingOptionsYetAddYourFirst')}
                </td>
              </tr>
            ) : (
              options.map((opt) => (
                <tr key={opt.id} className="border-t border-pp-border hover:bg-pp-surface-2">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <Building2 size={16} className="text-pp-fg-muted flex-shrink-0" />
                      <div>
                        <div className="font-medium text-pp-fg">{opt.lenderName}</div>
                        {opt.contactInfo && (
                          <div className="text-xs text-pp-fg-muted"><bdi>{opt.contactInfo}</bdi></div>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-pp-fg-soft">
                    {opt.loanType && enumLabel(t, loanTypeLabels, opt.loanType)}
                  </td>
                  <td className="px-4 py-3 text-pp-fg-muted tabular-nums">
                    {opt.interestRateMin && opt.interestRateMax
                      ? t('financing.range', { min: formatting.formatPercent(opt.interestRateMin, { minimumFractionDigits: 1, maximumFractionDigits: 1 }), max: formatting.formatPercent(opt.interestRateMax, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) })
                      : opt.interestRateMin
                        ? t('financing.from', { min: formatting.formatPercent(opt.interestRateMin, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) })
                        : opt.interestRateMax
                          ? t('financing.upTo', { max: formatting.formatPercent(opt.interestRateMax, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) })
                          : '-'}
                  </td>
                  <td className="px-4 py-3 text-pp-fg-muted tabular-nums">
                    {opt.minTermMonths && opt.maxTermMonths
                      ? t('financing.termRangeMonths', { min: formatting.formatCount(opt.minTermMonths), max: formatting.formatCount(opt.maxTermMonths) })
                      : opt.maxTermMonths
                        ? t('financing.upToMonths', { count: opt.maxTermMonths, max: formatting.formatCount(opt.maxTermMonths) })
                        : '-'}
                  </td>
                  <td className="px-4 py-3 text-pp-fg-muted tabular-nums">
                    {opt.minAmount && opt.maxAmount
                      ? t('financing.range', { min: formatting.formatMoney(opt.minAmount, { symbol: false }), max: formatting.formatMoney(opt.maxAmount, { symbol: false }) })
                      : opt.maxAmount
                        ? t('financing.upTo', { max: formatting.formatMoney(opt.maxAmount, { symbol: false }) })
                        : '-'}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                      opt.isActive
                        ? 'bg-pp-success-soft text-pp-success'
                        : 'bg-pp-surface-2 text-pp-fg-muted'
                    }`}>
                      {opt.isActive ? t('shared.active') : t('shared.inactive')}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-end">
                    <button
                      onClick={() => handleEdit(opt)}
                      aria-label={t('shared.editNamed', { name: opt.lenderName })}
                      className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-accent hover:bg-pp-accent-soft rounded"
                    >
                      <Pencil size={18} />
                    </button>
                    <button
                      onClick={() => setDeleteId(opt.id)}
                      aria-label={t('shared.deleteNamed', { name: opt.lenderName })}
                      className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-danger hover:bg-pp-danger-soft rounded ms-2"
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
      <FinancingOptionFormModal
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
        title={t('financing.deleteFinancingOption')}
        message={t('financing.areYouSureYouWantToDelete')}
        confirmText={t('shared.delete')}
        variant="danger"
        processing={deleting}
      />
    </ListPageLayout>
  )
}
